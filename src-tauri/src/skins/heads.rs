//! Головы аккаунтов для интерфейса: скин по нику или uuid с открытых серверов Mojang, без токенов.
//! Из кэша отдаются сразу, сверяются в фоне. В игру ничего не подставляется.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use chrono::Utc;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{Notify, Semaphore};
use uuid::Uuid;

use super::mojang::{PAUSE_AFTER_429, pause_after_429, retry_after};
use super::profile::ProfileStore;
use super::textures::{self, Download, TEXTURES_BASE, TextureKind, Textures, key_from_url};
use super::{Skins, blocking, data_url};
use crate::accounts::{Account, AccountKind, Accounts};
use crate::error::AppError;
use crate::fs_util;

pub const EVENT_CHANGED: &str = "accounts-heads-changed";

const API_BASE: &str = "https://api.mojang.com";
const SESSION_BASE: &str = "https://sessionserver.mojang.com";
/// Найденное сверяем не чаще этого.
const FRESH: Duration = Duration::from_secs(6 * 60 * 60);
/// «Такого ника нет» помним дольше.
const FRESH_UNKNOWN: Duration = Duration::from_secs(24 * 60 * 60);
/// Срок всей проверки одного аккаунта.
const DEADLINE: Duration = Duration::from_secs(8);
/// Паузы между повторами; последняя — дальше всегда.
const RETRIES: [Duration; 6] = [
	Duration::from_secs(15),
	Duration::from_secs(30),
	Duration::from_secs(60),
	Duration::from_secs(120),
	Duration::from_secs(300),
	Duration::from_secs(600),
];
/// Интерфейс напомнил о головах: после прошлой попытки прошло хотя бы столько.
const MIN_GAP: Duration = Duration::from_secs(15);
/// Стандартный скин (Стив) на сервере текстур: для тех, у кого своего нет.
const DEFAULT_SKIN: &str = "31f477eb1a7beee631c2ca64d06f8f68fa93a3386d04452ab27f43acdf1b60cb";
const CONCURRENT: usize = 3;
const MAX_ANSWER: usize = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HeadState {
	Ready,
	/// В кэше пусто, первый запрос идёт.
	Loading,
	/// Такого игрока нет.
	Unknown,
	/// Игрок есть, но своего скина не ставил.
	Default,
	/// В кэше пусто, сервер не ответил; повтор будет сам.
	Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountHead {
	pub account_id: String,
	pub state: HeadState,
	pub key: Option<String>,
	/// `data:image/png;base64,…` — весь скин; у `Default` и `Unknown` — стандартный.
	pub texture: Option<String>,
}

/// Что ответил Mojang.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Found {
	Skin(String),
	Default,
	Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Record {
	/// Unix, мс.
	checked: u64,
	found: Found,
}

#[derive(Debug, Default)]
struct Cache {
	/// `None` — файл ещё не читали.
	records: Option<HashMap<String, Record>>,
	/// Проверка идёт или ждёт повтора. Аккаунт удалили — записи нет, и результат отбрасывается.
	busy: HashSet<String>,
	/// Последняя попытка не удалась.
	failed: HashSet<String>,
}

impl Cache {
	fn records(&mut self, path: &Path) -> &mut HashMap<String, Record> {
		self.records.get_or_insert_with(|| {
			std::fs::read(path)
				.ok()
				.and_then(|bytes| serde_json::from_slice(&bytes).ok())
				.unwrap_or_default()
		})
	}
}

/// Почему не узнали. Всё это не «ника нет».
#[derive(Debug, Default, PartialEq, Eq)]
struct Failure {
	/// 429: столько не спрашиваем ни о ком.
	pause: Option<Duration>,
}

struct Servers {
	api: String,
	session: String,
}

struct Inner {
	http: Client,
	servers: Servers,
	textures: Textures,
	/// Только текстуры голов.
	store: Arc<ProfileStore>,
	/// Сохранённые профили раздела «Скины».
	profiles: Arc<ProfileStore>,
	index: PathBuf,
	cache: Mutex<Cache>,
	paused_until: Mutex<Option<Instant>>,
	turns: Semaphore,
	/// Список аккаунтов читается и применяется под одним замком: старый не ляжет поверх нового.
	order: tokio::sync::Mutex<()>,
	/// Одну текстуру скачивает кто-то один.
	downloading: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
	default_tried: Mutex<Option<Instant>>,
	/// Будит проверки, которые ждут повтора.
	wake: Notify,
	deadline: Duration,
	retries: Vec<Duration>,
	min_gap: Duration,
}

type OnChange = Arc<dyn Fn(Vec<AccountHead>) + Send + Sync>;

/// Кладётся в состояние Tauri.
#[derive(Clone)]
pub struct Heads(Arc<Inner>);

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
	mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn now_ms() -> u64 {
	u64::try_from(Utc::now().timestamp_millis()).unwrap_or_default()
}

fn is_fresh(record: &Record, now: u64) -> bool {
	let ttl = match record.found {
		Found::Unknown => FRESH_UNKNOWN,
		_ => FRESH,
	};
	now.checked_sub(record.checked)
		.is_some_and(|age| u128::from(age) < ttl.as_millis())
}

impl Heads {
	pub fn load(cache_dir: &Path, skins: &Skins) -> Result<Self, AppError> {
		let http = textures::build_client().map_err(|err| AppError::unknown(err.to_string()))?;
		let servers = Servers {
			api: API_BASE.into(),
			session: SESSION_BASE.into(),
		};
		let textures = Textures::new(http.clone(), TEXTURES_BASE);
		Ok(Self(Arc::new(Inner::new(
			cache_dir,
			http,
			servers,
			textures,
			skins.store.clone(),
		))))
	}

	/// Головы из кэша; `ids` — чьи, без него — все. Устаревшее проверяется в фоне.
	pub async fn heads(
		&self,
		accounts: impl Future<Output = Vec<Account>>,
		ids: Option<&[String]>,
		on_change: OnChange,
	) -> Result<Vec<AccountHead>, AppError> {
		let order = self.0.order.lock().await;
		let accounts = accounts.await;
		let known: HashSet<String> = accounts.iter().map(|a| a.id.clone()).collect();
		let asked: Vec<Account> = accounts
			.into_iter()
			.filter(|a| ids.is_none_or(|ids| ids.contains(&a.id)))
			.collect();
		let inner = self.0.clone();
		let players = asked.clone();
		let (heads, stale): (Vec<AccountHead>, _) = blocking(move || {
			inner.retain(|id| known.contains(id));
			let stale: Vec<Account> = asked.iter().filter(|a| inner.begin(a)).cloned().collect();
			let heads = asked.iter().map(|a| inner.view(a)).collect();
			Ok((heads, stale))
		})
		.await?;
		drop(order);
		self.0.wake.notify_waiters();
		for account in stale {
			tokio::spawn(check(self.0.clone(), account, on_change.clone()));
		}
		let faceless = |h: &AccountHead| {
			matches!(h.state, HeadState::Default | HeadState::Unknown) && h.texture.is_none()
		};
		if heads.iter().any(faceless) && self.0.may_try_default() {
			tokio::spawn(fill_default(self.0.clone(), players, on_change));
		}
		Ok(heads)
	}

	/// Вызывать, когда аккаунта в списке уже нет.
	pub async fn forget(&self, account_id: &str) {
		let _order = self.0.order.lock().await;
		let (inner, id) = (self.0.clone(), account_id.to_owned());
		let done = blocking(move || {
			inner.retain(|known| known != id);
			Ok(())
		});
		if let Err(err) = done.await {
			log::warn!("головы: запись не убрана: {err}");
		}
	}
}

impl Inner {
	fn new(
		cache_dir: &Path,
		http: Client,
		servers: Servers,
		textures: Textures,
		profiles: Arc<ProfileStore>,
	) -> Self {
		let dir = cache_dir.join("heads");
		Self {
			http,
			servers,
			textures,
			store: Arc::new(ProfileStore::new(&dir)),
			profiles,
			index: dir.join("heads.json"),
			cache: Mutex::default(),
			paused_until: Mutex::default(),
			turns: Semaphore::new(CONCURRENT),
			order: tokio::sync::Mutex::default(),
			downloading: Mutex::default(),
			default_tried: Mutex::default(),
			wake: Notify::new(),
			deadline: DEADLINE,
			retries: RETRIES.to_vec(),
			min_gap: MIN_GAP,
		}
	}

	/// Кэш не записался — не беда: в следующий раз спросим снова.
	fn save(&self, records: &HashMap<String, Record>) {
		let written = serde_json::to_vec(records)
			.map_err(std::io::Error::from)
			.and_then(|bytes| fs_util::write_atomic(&self.index, &bytes));
		if let Err(err) = written {
			log::warn!("{}: {err}", self.index.display());
		}
	}

	fn retain(&self, keep: impl Fn(&str) -> bool) {
		let mut cache = locked(&self.cache);
		cache.busy.retain(|id| keep(id));
		cache.failed.retain(|id| keep(id));
		let idle = cache.busy.is_empty();
		let records = cache.records(&self.index);
		let before = records.len();
		records.retain(|id, _| keep(id));
		if records.len() != before {
			self.save(records);
		}
		// Иначе уберётся текстура, которую только что скачали, но ещё не записали.
		if idle {
			let used = records.values().filter_map(|r| match &r.found {
				Found::Skin(key) => Some(key.clone()),
				_ => None,
			});
			let used = used.chain([DEFAULT_SKIN.to_owned()]);
			self.store.keep_textures(&used.collect());
		}
	}

	/// Скин из раздела «Скины»: он известен точно, сеть не нужна.
	fn saved_profile(&self, account: &Account) -> Option<(String, Vec<u8>)> {
		if account.kind != AccountKind::Microsoft {
			return None;
		}
		let key = self.profiles.read(&account.id)?.skin?.key;
		let png = self.profiles.texture(&key)?;
		Some((key, png))
	}

	/// Пора ли проверять. `true` — аккаунт отмечен занятым.
	fn begin(&self, account: &Account) -> bool {
		if self.saved_profile(account).is_some() {
			return false;
		}
		let mut cache = locked(&self.cache);
		if cache.busy.contains(&account.id) {
			return false;
		}
		let fresh = cache
			.records(&self.index)
			.get(&account.id)
			.is_some_and(|record| {
				let whole = match &record.found {
					Found::Skin(key) => self.store.has_texture(key),
					_ => true,
				};
				whole && is_fresh(record, now_ms())
			});
		!fresh && cache.busy.insert(account.id.clone())
	}

	fn default_skin(&self) -> Option<(String, Vec<u8>)> {
		let png = self.store.texture(DEFAULT_SKIN)?;
		Some((DEFAULT_SKIN.to_owned(), png))
	}

	fn may_try_default(&self) -> bool {
		let mut tried = locked(&self.default_tried);
		let may = tried.is_none_or(|at| at.elapsed() >= self.min_gap);
		if may {
			*tried = Some(Instant::now());
		}
		may
	}

	/// Скачивает текстуру, если её ещё нет. `true` — она на диске.
	async fn download(&self, key: &str) -> bool {
		let turn = locked(&self.downloading)
			.entry(key.to_owned())
			.or_default()
			.clone();
		let _turn = turn.lock().await;
		let skin = Download {
			key: key.to_owned(),
			kind: TextureKind::Skin,
		};
		self.textures.ensure(&self.store, vec![skin]).await;
		self.store.has_texture(key)
	}

	async fn download_default(&self) -> bool {
		tokio::time::timeout(self.deadline, self.download(DEFAULT_SKIN))
			.await
			.unwrap_or(false)
	}

	/// Ждёт повтора. Пауза после 429 — всегда целиком, остальное обрывает напоминание интерфейса.
	async fn wait(&self, pause: Duration, tried_at: Instant) -> bool {
		if let Some(left) = self.pause_left() {
			tokio::time::sleep(left).await;
		}
		tokio::select! {
			() = tokio::time::sleep(pause.saturating_sub(tried_at.elapsed())) => false,
			() = self.wake.notified() => {
				tokio::time::sleep(self.min_gap.saturating_sub(tried_at.elapsed())).await;
				true
			}
		}
	}

	fn view(&self, account: &Account) -> AccountHead {
		let head = |state, skin: Option<(String, Vec<u8>)>| AccountHead {
			account_id: account.id.clone(),
			state,
			texture: skin.as_ref().map(|(_, png)| data_url(png)),
			key: skin.map(|(key, _)| key),
		};
		if let Some(skin) = self.saved_profile(account) {
			return head(HeadState::Ready, Some(skin));
		}
		let (found, failed) = {
			let mut cache = locked(&self.cache);
			let failed = cache.failed.contains(&account.id);
			let found = cache.records(&self.index).get(&account.id);
			(found.map(|record| record.found.clone()), failed)
		};
		let skin = match found {
			Some(Found::Default) => return head(HeadState::Default, self.default_skin()),
			Some(Found::Unknown) => return head(HeadState::Unknown, self.default_skin()),
			Some(Found::Skin(key)) => self.store.texture(&key).map(|png| (key, png)),
			None => None,
		};
		match skin {
			Some(skin) => head(HeadState::Ready, Some(skin)),
			None if failed => head(HeadState::Unavailable, None),
			None => head(HeadState::Loading, None),
		}
	}

	/// Записывает итог. `None` — аккаунт уже удалён.
	fn finish(&self, account: &Account, result: &Result<Found, Failure>) -> Option<()> {
		let mut cache = locked(&self.cache);
		if !cache.busy.contains(&account.id) {
			return None;
		}
		match result {
			Ok(found) => {
				cache.busy.remove(&account.id);
				cache.failed.remove(&account.id);
				let record = Record {
					checked: now_ms(),
					found: found.clone(),
				};
				let records = cache.records(&self.index);
				records.insert(account.id.clone(), record);
				self.save(records);
			}
			Err(_) => {
				cache.failed.insert(account.id.clone());
			}
		}
		Some(())
	}

	fn pause_left(&self) -> Option<Duration> {
		let until = (*locked(&self.paused_until))?;
		let left = until.saturating_duration_since(Instant::now());
		(!left.is_zero()).then_some(left)
	}

	async fn attempt(&self, account: &Account) -> Result<Found, Failure> {
		let _turn = self.turns.acquire().await.map_err(|_| Failure::default())?;
		if self.pause_left().is_some() {
			return Err(Failure::default());
		}
		let result = tokio::time::timeout(self.deadline, self.look_up(account))
			.await
			.unwrap_or_else(|_| Err(Failure::default()));
		if let Err(Failure { pause: Some(pause) }) = &result {
			*locked(&self.paused_until) = Instant::now().checked_add(*pause);
		}
		result
	}

	async fn look_up(&self, account: &Account) -> Result<Found, Failure> {
		let id = match account.kind {
			AccountKind::Microsoft => Uuid::parse_str(&account.uuid).ok(),
			AccountKind::Offline => self.player_id(&account.username).await?,
		};
		let Some(id) = id else {
			return Ok(Found::Unknown);
		};
		let path = format!("/session/minecraft/profile/{}", id.simple());
		let Some(body) = self.get(&self.servers.session, &path).await? else {
			return Ok(Found::Unknown);
		};
		let Some(key) = skin_key(&body, id)? else {
			return Ok(Found::Default);
		};
		if self.download(&key).await {
			Ok(Found::Skin(key))
		} else {
			Err(Failure::default())
		}
	}

	/// Ник → uuid игрока.
	async fn player_id(&self, nick: &str) -> Result<Option<Uuid>, Failure> {
		#[derive(Deserialize)]
		struct Player {
			id: Uuid,
		}
		let plain = |c: char| c.is_ascii_alphanumeric() || c == '_';
		if nick.is_empty() || !nick.chars().all(plain) {
			return Ok(None);
		}
		let path = format!("/users/profiles/minecraft/{nick}");
		let Some(body) = self.get(&self.servers.api, &path).await? else {
			return Ok(None);
		};
		serde_json::from_slice::<Player>(&body)
			.map(|player| Some(player.id))
			.map_err(|_| Failure::default())
	}

	/// `None` — такого игрока нет (204 или 404). Адрес в лог не пишется: в нём ник или uuid.
	async fn get(&self, base: &str, path: &str) -> Result<Option<Vec<u8>>, Failure> {
		let lost = |err: reqwest::Error| {
			log::info!("головы: {}", err.without_url());
			Failure::default()
		};
		let url = Url::parse(&format!("{base}{path}")).map_err(|_| Failure::default())?;
		let mut response = self.http.get(url).send().await.map_err(lost)?;
		match response.status() {
			StatusCode::OK => {}
			StatusCode::NO_CONTENT | StatusCode::NOT_FOUND => return Ok(None),
			StatusCode::TOO_MANY_REQUESTS => {
				let asked = retry_after(response.headers(), Utc::now());
				let pause = pause_after_429(asked, PAUSE_AFTER_429);
				log::info!(
					"головы: слишком много запросов, пауза {} с",
					pause.as_secs()
				);
				return Err(Failure { pause: Some(pause) });
			}
			status => {
				log::info!("головы: ответ {status}");
				return Err(Failure::default());
			}
		}
		let mut body = Vec::new();
		while let Some(chunk) = response.chunk().await.map_err(lost)? {
			body.extend_from_slice(&chunk);
			if body.len() > MAX_ANSWER {
				return Err(Failure::default());
			}
		}
		Ok(Some(body))
	}
}

/// Ключ скина из ответа `sessionserver`. `None` — своего скина у игрока нет.
fn skin_key(body: &[u8], id: Uuid) -> Result<Option<String>, Failure> {
	use base64::Engine;

	#[derive(Deserialize)]
	struct Profile {
		id: Uuid,
		#[serde(default)]
		properties: Vec<Property>,
	}
	#[derive(Deserialize)]
	struct Property {
		name: String,
		value: String,
	}
	#[derive(Deserialize)]
	struct Value {
		#[serde(default)]
		textures: HashMap<String, Texture>,
	}
	#[derive(Deserialize)]
	struct Texture {
		url: String,
	}

	let bad = || Failure::default();
	let profile: Profile = serde_json::from_slice(body).map_err(|_| bad())?;
	if profile.id != id {
		return Err(bad());
	}
	let Some(property) = profile.properties.iter().find(|p| p.name == "textures") else {
		return Ok(None);
	};
	let value = base64::prelude::BASE64_STANDARD
		.decode(&property.value)
		.map_err(|_| bad())?;
	let value: Value = serde_json::from_slice(&value).map_err(|_| bad())?;
	match value.textures.get("SKIN") {
		Some(skin) => key_from_url(&skin.url).map(Some).ok_or_else(bad),
		None => Ok(None),
	}
}

/// Проверяет аккаунт, при сбоях — снова после паузы, пока не узнает или аккаунт не удалят.
async fn check(inner: Arc<Inner>, account: Account, on_change: OnChange) {
	let mut tried = 0usize;
	loop {
		let result = inner.attempt(&account).await;
		let tried_at = Instant::now();
		if matches!(result, Ok(Found::Default | Found::Unknown)) {
			inner.download_default().await;
		}
		let failed = result.is_err();
		let (shared, player) = (inner.clone(), account.clone());
		let changed = blocking(move || {
			let before = shared.view(&player);
			Ok(shared.finish(&player, &result).and_then(|()| {
				let after = shared.view(&player);
				(before != after).then_some(after)
			}))
		})
		.await;
		if let Ok(Some(head)) = changed {
			on_change(vec![head]);
		}
		if !failed {
			return;
		}
		let last = inner.retries.len().saturating_sub(1);
		let pause = inner.retries.get(tried.min(last)).copied().unwrap_or(FRESH);
		let reminded = inner.wait(pause, tried_at).await;
		// Связь могла вернуться: паузы снова короткие.
		tried = if reminded { 0 } else { tried + 1 };
		if !locked(&inner.cache).busy.contains(&account.id) {
			return;
		}
	}
}

/// Докачивает стандартный скин, если в прошлый раз не вышло.
async fn fill_default(inner: Arc<Inner>, accounts: Vec<Account>, on_change: OnChange) {
	if !inner.download_default().await {
		return;
	}
	let heads = blocking(move || {
		let heads = accounts.iter().map(|a| inner.view(a));
		Ok(heads
			.filter(|h| h.key.as_deref() == Some(DEFAULT_SKIN))
			.collect::<Vec<_>>())
	});
	if let Ok(heads) = heads.await
		&& !heads.is_empty()
	{
		on_change(heads);
	}
}

/// Головы аккаунтов сразу из кэша; что изменится после проверки, придёт событием.
#[tauri::command]
pub async fn account_heads(
	app: AppHandle,
	accounts: State<'_, Accounts>,
	heads: State<'_, Heads>,
	ids: Option<Vec<String>>,
) -> Result<Vec<AccountHead>, AppError> {
	let on_change = move |changed: Vec<AccountHead>| {
		if let Err(err) = app.emit(EVENT_CHANGED, changed) {
			log::warn!("не удалось отправить {EVENT_CHANGED}: {err}");
		}
	};
	let list = async { accounts.state().await.accounts };
	heads.heads(list, ids.as_deref(), Arc::new(on_change)).await
}

#[cfg(test)]
mod tests {
	use base64::Engine;
	use tokio::io::{AsyncReadExt, AsyncWriteExt};
	use tokio::sync::mpsc;

	use super::super::SkinModel;
	use super::super::png::test_util;
	use super::super::profile::{StoredProfile, StoredSkin};
	use super::*;

	const NICK: &str = "Some_Player";
	const ID: &str = "11111111222243338444555555555555";

	#[derive(Clone)]
	enum Answer {
		Body(&'static str, Vec<u8>),
		Silence,
	}
	type Answers = Arc<Mutex<Vec<(&'static str, Answer)>>>;
	type Requests = Arc<Mutex<Vec<String>>>;

	fn ok(body: impl Into<Vec<u8>>) -> Answer {
		Answer::Body("200 OK", body.into())
	}

	async fn server(answers: Answers) -> (String, Requests) {
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let base = format!("http://{}", listener.local_addr().unwrap());
		let requests = Requests::default();
		let log = requests.clone();
		tokio::spawn(async move {
			while let Ok((mut socket, _)) = listener.accept().await {
				let (answers, log) = (answers.clone(), log.clone());
				tokio::spawn(async move {
					let mut head = Vec::new();
					let mut buf = [0u8; 2048];
					while !head.windows(4).any(|w| w == b"\r\n\r\n") {
						match socket.read(&mut buf).await {
							Ok(n) if n > 0 => head.extend_from_slice(&buf[..n]),
							_ => return,
						}
					}
					let head = String::from_utf8_lossy(&head).into_owned();
					let found = locked(&answers)
						.iter()
						.find(|(path, _)| head.contains(path))
						.map(|(_, answer)| answer.clone());
					locked(&log).push(head);
					let (status, body) = match found {
						Some(Answer::Body(status, body)) => (status, body),
						Some(Answer::Silence) => {
							tokio::time::sleep(Duration::from_secs(60)).await;
							return;
						}
						None => ("500 Internal Server Error", Vec::new()),
					};
					let head = format!(
						"HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
						body.len()
					);
					let _ = socket.write_all(head.as_bytes()).await;
					let _ = socket.write_all(&body).await;
				});
			}
		});
		(base, requests)
	}

	fn profile(url: Option<&str>) -> Vec<u8> {
		let textures = match url {
			Some(url) => serde_json::json!({ "SKIN": { "url": url } }),
			None => serde_json::json!({}),
		};
		let value = serde_json::json!({ "textures": textures }).to_string();
		let value = base64::prelude::BASE64_STANDARD.encode(value);
		serde_json::json!({ "id": ID, "name": NICK, "properties": [
			{ "name": "textures", "value": value }
		]})
		.to_string()
		.into_bytes()
	}

	fn player() -> Answer {
		ok(serde_json::json!({ "id": ID, "name": NICK }).to_string())
	}

	fn good() -> Vec<(&'static str, Answer)> {
		vec![
			("/users/profiles/minecraft/Some_Player ", player()),
			(
				"/session/minecraft/profile/11111111222243338444555555555555 ",
				ok(profile(Some(
					"http://textures.minecraft.net/texture/abc123",
				))),
			),
			("/texture/abc123 ", ok(test_util::skin(64, 64, 7))),
		]
	}

	fn account(id: &str, kind: AccountKind) -> Account {
		Account {
			id: id.into(),
			kind,
			username: NICK.into(),
			uuid: Uuid::parse_str(ID).unwrap().to_string(),
			added_at: String::new(),
			needs_relogin: false,
		}
	}

	struct Stand {
		dir: tempfile::TempDir,
		base: String,
		answers: Answers,
		requests: Requests,
		heads: Heads,
		sent: mpsc::UnboundedReceiver<Vec<AccountHead>>,
		on_change: OnChange,
	}

	impl Stand {
		async fn new(answers: Vec<(&'static str, Answer)>) -> Self {
			let answers: Answers = Arc::new(Mutex::new(answers));
			let (base, requests) = server(answers.clone()).await;
			let dir = tempfile::tempdir().unwrap();
			let (tx, sent) = mpsc::unbounded_channel();
			let heads = Self::open(dir.path(), &base);
			Self {
				dir,
				base,
				answers,
				requests,
				heads,
				sent,
				on_change: Arc::new(move |heads| {
					let _ = tx.send(heads);
				}),
			}
		}

		fn open(dir: &Path, base: &str) -> Heads {
			let http = textures::build_client().unwrap();
			let servers = Servers {
				api: base.into(),
				session: base.into(),
			};
			let textures = Textures::new(http.clone(), base);
			let profiles = Arc::new(ProfileStore::new(&dir.join("skins")));
			let mut inner = Inner::new(dir, http, servers, textures, profiles);
			inner.deadline = Duration::from_millis(400);
			inner.retries = vec![Duration::from_millis(50)];
			inner.min_gap = Duration::from_millis(300);
			Heads(Arc::new(inner))
		}

		/// Как после перезапуска лаунчера.
		fn reopen(&mut self) {
			self.heads = Self::open(self.dir.path(), &self.base);
		}

		async fn ask(&self, accounts: &[Account]) -> Vec<AccountHead> {
			self.heads
				.heads(
					std::future::ready(accounts.to_vec()),
					None,
					self.on_change.clone(),
				)
				.await
				.unwrap()
		}

		async fn event(&mut self) -> AccountHead {
			let event = tokio::time::timeout(Duration::from_secs(20), self.sent.recv());
			event.await.unwrap().unwrap().remove(0)
		}

		fn count(&self) -> usize {
			locked(&self.requests).len()
		}

		fn age(&self, by: Duration) {
			let mut cache = locked(&self.heads.0.cache);
			for record in cache.records.as_mut().unwrap().values_mut() {
				record.checked -= by.as_millis() as u64;
			}
		}

		fn set(&self, answers: Vec<(&'static str, Answer)>) {
			*locked(&self.answers) = answers;
		}
	}

	#[tokio::test]
	async fn offline_nick_is_found_and_cached() {
		let mut s = Stand::new(good()).await;
		let accounts = [account("a", AccountKind::Offline)];
		assert_eq!(s.ask(&accounts).await[0].state, HeadState::Loading);
		// Второй вызов новой проверки не начинает.
		s.ask(&accounts).await;
		let head = s.event().await;
		assert_eq!(
			(head.state, head.key.as_deref()),
			(HeadState::Ready, Some("abc123"))
		);
		assert!(
			head.texture
				.as_ref()
				.unwrap()
				.starts_with("data:image/png;base64,")
		);
		assert_eq!(s.count(), 3);
		for request in locked(&s.requests).iter() {
			assert!(!request.to_lowercase().contains("authorization"));
		}

		// После перезапуска и без сети — сразу и без запросов.
		s.set(vec![]);
		s.reopen();
		assert_eq!(s.ask(&accounts).await, std::slice::from_ref(&head));
		assert_eq!(s.count(), 3);

		// Устарело, сеть не отвечает: голова прежняя, событий нет, попытки идут.
		s.age(FRESH);
		assert_eq!(s.ask(&accounts).await, std::slice::from_ref(&head));
		while s.count() < 5 {
			tokio::time::sleep(Duration::from_millis(20)).await;
		}
		assert_eq!(s.ask(&accounts).await, [head]);
		assert!(s.sent.try_recv().is_err());

		// Сеть вернулась, скин другой.
		let mut answers = good();
		answers[1].1 = ok(profile(Some(
			"https://textures.minecraft.net/texture/def456",
		)));
		answers[2] = ("/texture/def456 ", ok(test_util::skin(64, 32, 9)));
		s.set(answers);
		assert_eq!(s.event().await.key.as_deref(), Some("def456"));
	}

	#[tokio::test]
	async fn missing_nick_is_remembered_for_a_day() {
		for status in ["404 Not Found", "204 No Content"] {
			let answer = Answer::Body(status, Vec::new());
			let steve = (DEFAULT_SKIN, ok(test_util::skin(64, 64, 5)));
			let mut s = Stand::new(vec![("/users/", answer), steve]).await;
			let accounts = [account("a", AccountKind::Offline)];
			s.ask(&accounts).await;
			let head = s.event().await;
			assert_eq!(head.state, HeadState::Unknown);
			assert_eq!(head.key.as_deref(), Some(DEFAULT_SKIN));
			assert!(head.texture.is_some());
			s.age(FRESH * 2);
			assert_eq!(s.ask(&accounts).await, [head]);
			assert_eq!(s.count(), 2);
			// Через сутки спрашиваем снова: ник мог появиться.
			s.set(good());
			s.age(FRESH_UNKNOWN);
			assert_eq!(s.ask(&accounts).await[0].state, HeadState::Unknown);
			assert_eq!(s.event().await.state, HeadState::Ready);
		}
	}

	#[tokio::test]
	async fn default_skin() {
		let mut answers = good();
		answers[1].1 = ok(profile(None));
		let mut s = Stand::new(answers).await;
		let accounts = [account("a", AccountKind::Offline)];
		s.ask(&accounts).await;
		let head = s.event().await;
		// Стандартный скин не скачался.
		assert_eq!((head.state, head.texture), (HeadState::Default, None));

		locked(&s.answers).push((DEFAULT_SKIN, ok(test_util::skin(64, 64, 5))));
		assert_eq!(s.ask(&accounts).await[0].key, None);
		let head = s.event().await;
		assert_eq!(head.state, HeadState::Default);
		assert_eq!(head.key.as_deref(), Some(DEFAULT_SKIN));
		let count = s.count();
		// Общий для всех: с последним аккаунтом не убирается, снова не качается.
		s.heads.forget("a").await;
		s.reopen();
		assert!(s.heads.0.default_skin().is_some());
		assert_eq!(s.count(), count);
	}

	#[tokio::test]
	async fn reminder_cuts_long_wait() {
		let mut s = Stand::new(vec![]).await;
		if let Some(inner) = Arc::get_mut(&mut s.heads.0) {
			inner.retries = vec![Duration::from_secs(3600)];
		}
		let accounts = [account("a", AccountKind::Offline)];
		s.ask(&accounts).await;
		assert_eq!(s.event().await.state, HeadState::Unavailable);
		tokio::time::sleep(Duration::from_millis(50)).await;
		s.set(good());
		let reminded = Instant::now();
		for _ in 0..5 {
			s.ask(&accounts).await;
		}
		assert_eq!(s.count(), 1, "не чаще min_gap");
		assert_eq!(s.event().await.state, HeadState::Ready);
		assert!(reminded.elapsed() > Duration::from_millis(100));
		assert_eq!(s.count(), 4);
	}

	#[tokio::test]
	async fn reminder_respects_429() {
		let limited = Answer::Body("429 Too Many Requests", Vec::new());
		let mut s = Stand::new(vec![("/users/", limited)]).await;
		let accounts = [account("a", AccountKind::Offline)];
		s.ask(&accounts).await;
		s.event().await;
		s.set(good());
		tokio::time::sleep(Duration::from_millis(400)).await;
		s.ask(&accounts).await;
		tokio::time::sleep(Duration::from_millis(400)).await;
		assert_eq!(s.count(), 1);
	}

	#[tokio::test]
	async fn too_many_requests_pause_everyone() {
		let limited = Answer::Body("429 Too Many Requests", Vec::new());
		let mut s = Stand::new(vec![("/users/", limited)]).await;
		s.ask(&[account("a", AccountKind::Offline)]).await;
		assert_eq!(s.event().await.state, HeadState::Unavailable);
		let two = [
			account("a", AccountKind::Offline),
			account("b", AccountKind::Microsoft),
		];
		s.ask(&two).await;
		let head = s.event().await;
		assert_eq!(
			(head.account_id.as_str(), head.state),
			("b", HeadState::Unavailable)
		);
		tokio::time::sleep(Duration::from_millis(200)).await;
		assert_eq!(s.count(), 1, "во время паузы запросов нет");
		assert!(s.heads.0.pause_left().unwrap() > Duration::from_secs(100));
	}

	#[tokio::test]
	async fn silence_is_not_a_missing_nick() {
		let mut s = Stand::new(vec![("/users/", Answer::Silence)]).await;
		let accounts = [account("a", AccountKind::Offline)];
		s.ask(&accounts).await;
		assert_eq!(s.event().await.state, HeadState::Unavailable);
		s.set(good());
		assert_eq!(s.event().await.state, HeadState::Ready, "повтор сам");
	}

	#[tokio::test]
	async fn broken_answers_are_failures() {
		let foreign = ok(profile(Some("https://evil.example/texture/abc123")));
		let mut other = profile(None);
		other = String::from_utf8(other)
			.unwrap()
			.replace(ID, &"2".repeat(32))
			.into();
		for (at, answer) in [
			(0, ok("<html>")),
			(1, ok("{}")),
			(1, foreign),
			(1, ok(other)),
			(1, ok(vec![b' '; MAX_ANSWER + 1])),
			(2, ok("не картинка")),
			(2, ok(test_util::skin(128, 128, 1))),
			(2, Answer::Body("404 Not Found", Vec::new())),
		] {
			let mut answers = good();
			answers[at].1 = answer;
			let mut s = Stand::new(answers).await;
			s.ask(&[account("a", AccountKind::Offline)]).await;
			let head = s.event().await;
			assert_eq!((head.state, head.key), (HeadState::Unavailable, None));
		}
	}

	#[tokio::test]
	async fn microsoft_by_uuid_or_saved_profile() {
		let mut s = Stand::new(good()).await;
		let accounts = [account("m", AccountKind::Microsoft)];
		s.ask(&accounts).await;
		assert_eq!(s.event().await.key.as_deref(), Some("abc123"));
		assert_eq!(s.count(), 2, "ник не спрашиваем");

		let profiles = &s.heads.0.profiles;
		profiles
			.write_texture("saved", &test_util::skin(64, 64, 3))
			.unwrap();
		let stored = StoredProfile {
			skin: Some(StoredSkin {
				key: "saved".into(),
				model: SkinModel::Slim,
				default: false,
			}),
			..Default::default()
		};
		profiles.write("m", &stored).unwrap();
		s.age(FRESH * 2);
		assert_eq!(s.ask(&accounts).await[0].key.as_deref(), Some("saved"));
		assert_eq!(s.count(), 2);
	}

	#[tokio::test]
	async fn removed_accounts_are_forgotten() {
		let mut s = Stand::new(good()).await;
		let accounts = [account("a", AccountKind::Offline)];
		s.ask(&accounts).await;
		s.event().await;
		let texture = s.dir.path().join("heads/textures/abc123.png");
		assert!(texture.is_file());
		s.heads.forget("a").await;
		assert!(!texture.exists());
		let index = std::fs::read_to_string(&s.heads.0.index).unwrap();
		assert_eq!(index, "{}");

		// Удалили во время проверки: результат не записывается, повторов нет.
		s.set(vec![("/users/", Answer::Silence)]);
		s.ask(&accounts).await;
		s.heads.forget("a").await;
		tokio::time::sleep(Duration::from_millis(700)).await;
		assert!(s.sent.try_recv().is_err());
		let before = s.count();
		tokio::time::sleep(Duration::from_millis(200)).await;
		assert_eq!(s.count(), before);
	}

	#[tokio::test]
	async fn late_old_list_keeps_new_account() {
		let s = Stand::new(vec![("/users/", Answer::Silence)]).await;
		let list = Mutex::new(vec![account("a", AccountKind::Offline)]);
		let slow = async {
			let old = locked(&list).clone();
			tokio::time::sleep(Duration::from_millis(100)).await;
			old
		};
		let fresh = async {
			tokio::time::sleep(Duration::from_millis(30)).await;
			locked(&list).push(account("b", AccountKind::Offline));
			let now = async { locked(&list).clone() };
			s.heads.heads(now, None, s.on_change.clone()).await
		};
		let (old, new) = tokio::join!(s.heads.heads(slow, None, s.on_change.clone()), fresh);
		assert_eq!((old.unwrap().len(), new.unwrap().len()), (1, 2));
		assert!(locked(&s.heads.0.cache).busy.contains("b"));
	}

	#[tokio::test]
	async fn only_asked_accounts() {
		let s = Stand::new(vec![]).await;
		let two = vec![
			account("a", AccountKind::Offline),
			account("b", AccountKind::Offline),
		];
		let ids = ["b".to_owned(), "нет".to_owned()];
		let heads = s
			.heads
			.heads(std::future::ready(two), Some(&ids), s.on_change.clone())
			.await;
		let heads = heads.unwrap();
		assert_eq!(heads.len(), 1);
		assert_eq!(heads[0].account_id, "b");
		assert!(!locked(&s.heads.0.cache).busy.contains("a"));
	}

	/// Настоящий Mojang.
	#[tokio::test]
	#[ignore]
	async fn live_heads() {
		let dir = tempfile::tempdir().unwrap();
		let skins = Skins::load(dir.path().join("skins")).unwrap();
		let heads = Heads::load(dir.path(), &skins).unwrap();
		let mut accounts = vec![
			account("known", AccountKind::Offline),
			account("missing", AccountKind::Offline),
		];
		accounts[0].username = "jeb_".into();
		accounts[1].username = "zz_no_such_q9".into();
		let (tx, mut sent) = mpsc::unbounded_channel();
		let started = Instant::now();
		let on_change: OnChange = Arc::new(move |heads| {
			let _ = tx.send(heads);
		});
		heads
			.heads(std::future::ready(accounts), None, on_change)
			.await
			.unwrap();
		for _ in 0..2 {
			let head = sent.recv().await.unwrap().remove(0);
			println!(
				"{:?} {} {:?}",
				started.elapsed(),
				head.account_id,
				head.state
			);
			let want = match head.account_id.as_str() {
				"known" => HeadState::Ready,
				_ => HeadState::Unknown,
			};
			assert_eq!(head.state, want);
			assert!(head.texture.is_some());
		}
	}
}
