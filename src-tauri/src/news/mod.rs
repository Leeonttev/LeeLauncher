//! Новости Minecraft для Главной: список версий Mojang и описания из Minecraft Wiki. Сеть — только
//! по командам окна, ответы кэшируются на диске.

pub mod commands;
mod mojang;
mod text;
mod wiki;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use url::Url;

use crate::error::{AppError, ErrorCode};
use crate::fs_util;
use crate::lang::Lang;
use mojang::Entry;
use wiki::{Page, Revision};

/// Вики просит честно называть программу и адрес для связи.
const USER_AGENT: &str = concat!(
	"LeeLauncher/",
	env!("CARGO_PKG_VERSION"),
	" (https://github.com/leeonttev/LeeLauncher)"
);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// Срок одного запроса вместе с ответом.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
/// Сколько список ждёт вступлений вики.
const INTRO_WAIT: Duration = Duration::from_secs(8);

const LIST_LIMIT: usize = 4 * 1024 * 1024;
const WIKI_LIMIT: usize = 4 * 1024 * 1024;

const HOUR: Duration = Duration::from_secs(60 * 60);
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
const MONTH: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// Правку показываем, когда она столько провисела неоткаченной.
const TRUSTED_AFTER: Duration = Duration::from_secs(12 * 60 * 60);
/// Правка старше этого уже не «свежая»: страница успокоилась.
const SETTLED_AFTER: Duration = Duration::from_secs(4 * 24 * 60 * 60);
/// Сколько старых правок пробовать, если последняя не годится.
const TRIES: usize = 3;

/// Постов на Главной, если окно не просит больше.
const POSTS: usize = 3;
const MAX_POSTS: usize = 14;
/// Тестовых версий среди постов.
const MAX_TESTS: usize = 3;
/// Версий в одном запросе вступлений (у предрелиза два возможных названия, вики берёт 20).
const INTRO_BATCH: usize = 10;
/// Запросов вступлений за раз: дальше без описания подряд — хватит.
const INTRO_ROUNDS: usize = 6;
/// Страниц целиком в одном запросе.
const LOOK_BATCH: usize = 5;

/// После отказа без срока.
const REFUSED_PAUSE: Duration = Duration::from_secs(10 * 60);
const MAX_PAUSE: Duration = Duration::from_secs(6 * 60 * 60);
/// После обрыва: повторное открытие Главной не должно снова ждать весь срок.
const FAILED_PAUSE: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NewsKind {
	Release,
	Snapshot,
	Pre,
	Rc,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
	pub version: String,
	pub kind: NewsKind,
	pub title: String,
	/// Название обновления («Deep Freeze»).
	pub name: Option<String>,
	/// Unix, мс.
	pub date: u64,
	pub summary: Option<String>,
	/// О чём обновление, парой слов: его имя или первое нововведение.
	pub headline: Option<String>,
	/// Чей текст в `summary`.
	pub summary_source: Option<NewsSource>,
	pub image_url: Option<String>,
	/// Статья о версии на вики того же языка; есть вместе с `summary`.
	pub wiki_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsList {
	pub items: Vec<NewsItem>,
	/// Посты для Главной: версии, у которых есть описание.
	pub featured: Vec<String>,
	/// Не все описания успели прийти: повторный вызов даст больше.
	pub partial: bool,
	/// Все версии Java Edition на вики.
	pub all_versions_url: Option<String>,
	/// Unix, мс.
	pub saved_at: u64,
	pub offline: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsSource {
	pub name: &'static str,
	pub license: &'static str,
	pub license_url: &'static str,
}

const WIKI_SOURCE: NewsSource = NewsSource {
	name: "Minecraft Wiki",
	license: "CC BY-NC-SA 3.0",
	license_url: "https://creativecommons.org/licenses/by-nc-sa/3.0/",
};

/// Вступление из вики. `text: null` — подходящего описания не было.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Intro {
	/// Когда сверяли с вики, Unix, мс.
	checked: u64,
	title: Option<String>,
	text: Option<String>,
	name: Option<String>,
	revision: Option<Revision>,
	/// Первое нововведение этой правки.
	#[serde(default)]
	headline: Option<String>,
	/// Списки этой правки уже смотрели.
	#[serde(default)]
	looked: bool,
	/// Есть правка новее взятой, и она ещё может оказаться годной.
	#[serde(default)]
	pending: bool,
	/// Испорченные правки, найденные при разборе статьи.
	#[serde(default)]
	spoiled: Vec<u64>,
}

type Intros = HashMap<String, Intro>;

#[derive(Debug)]
enum Failure {
	/// Нет соединения или обрыв.
	Network,
	/// Сервер отказал или ответил не тем; пауза, если он её назвал.
	Refused(Option<Duration>),
}

fn now_ms() -> u64 {
	SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.map_or(0, |d| d.as_millis() as u64)
}

fn within(at: u64, now: u64, ttl: Duration) -> bool {
	at <= now && now - at < ttl.as_millis() as u64
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
	serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Кэш не записался — не беда: в следующий раз спросим снова.
fn write_json<T: Serialize>(path: &Path, value: &T) {
	let written = serde_json::to_vec(value)
		.map_err(std::io::Error::from)
		.and_then(|bytes| fs_util::write_atomic(path, &bytes));
	if let Err(err) = written {
		log::warn!("{}: {err}", path.display());
	}
}

pub fn build_client() -> reqwest::Result<reqwest::Client> {
	client_as(USER_AGENT)
}

fn client_as(agent: &str) -> reqwest::Result<reqwest::Client> {
	reqwest::Client::builder()
		.user_agent(agent)
		.connect_timeout(CONNECT_TIMEOUT)
		.timeout(REQUEST_TIMEOUT)
		.redirect(reqwest::redirect::Policy::none())
		.build()
}

/// Кэш прежних видов: с текстами Mojang и со статьями.
pub fn remove_old_cache(cache_dir: &Path) {
	for old in ["news", "news-2"].map(|name| cache_dir.join(name)) {
		if let Err(err) = std::fs::remove_dir_all(&old)
			&& err.kind() != std::io::ErrorKind::NotFound
		{
			log::warn!("{}: {err}", old.display());
		}
	}
}

pub struct News {
	client: reqwest::Client,
	dir: PathBuf,
	mojang: Url,
	wiki_ru: Url,
	wiki_en: Url,
	/// Один запрос к Mojang за раз; внутри — до какого момента не спрашивать после сбоя.
	mojang_gate: Mutex<Option<Instant>>,
	/// То же для каждой вики.
	ru_gate: Mutex<Option<Instant>>,
	en_gate: Mutex<Option<Instant>>,
	/// Время для проверок; `None` — настоящее.
	now: Option<u64>,
}

fn paused(until: &Option<Instant>) -> bool {
	until.is_some_and(|t| Instant::now() < t)
}

fn pause_after(failure: &Failure) -> Option<Instant> {
	let pause = match failure {
		Failure::Network => FAILED_PAUSE,
		Failure::Refused(None) => REFUSED_PAUSE,
		Failure::Refused(Some(asked)) => (*asked).clamp(FAILED_PAUSE, MAX_PAUSE),
	};
	Instant::now().checked_add(pause)
}

impl News {
	pub fn new(client: reqwest::Client, cache_dir: &Path) -> Result<Self, AppError> {
		Self::at(client, cache_dir, [mojang::BASE, wiki::RU, wiki::EN])
	}

	fn at(
		client: reqwest::Client,
		cache_dir: &Path,
		[mojang, wiki_ru, wiki_en]: [&str; 3],
	) -> Result<Self, AppError> {
		let base = |s: &str| Url::parse(s).map_err(|e| AppError::unknown(format!("{s}: {e}")));
		Ok(Self {
			client,
			dir: cache_dir.join("news-3"),
			mojang: base(mojang)?,
			wiki_ru: base(wiki_ru)?,
			wiki_en: base(wiki_en)?,
			mojang_gate: Mutex::new(None),
			ru_gate: Mutex::new(None),
			en_gate: Mutex::new(None),
			now: None,
		})
	}

	fn now(&self) -> u64 {
		self.now.unwrap_or_else(now_ms)
	}

	fn wiki(&self, lang: Lang) -> (&Url, &Mutex<Option<Instant>>) {
		match lang {
			Lang::Ru => (&self.wiki_ru, &self.ru_gate),
			Lang::En => (&self.wiki_en, &self.en_gate),
		}
	}

	async fn get(&self, url: Url, limit: usize) -> Result<Vec<u8>, Failure> {
		let shown = format!("{}{}", url.host_str().unwrap_or_default(), url.path());
		let network = |err: reqwest::Error| {
			log::info!("новости: {shown}: {}", err.without_url());
			Failure::Network
		};
		let mut response = self.client.get(url).send().await.map_err(network)?;
		let status = response.status();
		if !status.is_success() {
			log::info!("новости: {shown}: ответ {status}");
			let asked = response
				.headers()
				.get(reqwest::header::RETRY_AFTER)
				.and_then(|v| v.to_str().ok()?.trim().parse().ok())
				.map(Duration::from_secs);
			let brief = status.is_server_error().then_some(FAILED_PAUSE);
			return Err(Failure::Refused(asked.or(brief)));
		}
		let mut body = Vec::new();
		while let Some(chunk) = response.chunk().await.map_err(network)? {
			if body.len() + chunk.len() > limit {
				log::warn!("новости: {shown}: ответ больше {limit} байт");
				return Err(Failure::Refused(None));
			}
			body.extend_from_slice(&chunk);
		}
		Ok(body)
	}

	fn list_file(&self) -> PathBuf {
		self.dir.join("mojang-list.json")
	}

	fn saved_list(&self) -> Option<(Vec<Entry>, u64)> {
		let path = self.list_file();
		let at = std::fs::metadata(&path).ok()?.modified().ok()?;
		let at = at.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
		let entries: Vec<Entry> = read_json(&path)?;
		(!entries.is_empty()).then_some((entries, at))
	}

	/// Записи Mojang, когда сохранены и нет ли связи.
	async fn entries(&self) -> Result<(Vec<Entry>, u64, bool), AppError> {
		let mut gate = self.mojang_gate.lock().await;
		let saved = self.saved_list();
		let saved = match saved {
			Some((entries, at)) if within(at, now_ms(), HOUR) => return Ok((entries, at, false)),
			saved => saved,
		};
		let failure = if paused(&gate) {
			None
		} else {
			let url = self
				.mojang
				.join(mojang::LIST_PATH)
				.map_err(|e| AppError::unknown(e.to_string()))?;
			let answer = match self.get(url, LIST_LIMIT).await {
				Ok(bytes) => blocking(move || mojang::parse_list(&bytes))
					.await
					.ok_or(Failure::Refused(None)),
				Err(failure) => Err(failure),
			};
			match answer {
				Ok(entries) => {
					*gate = None;
					write_json(&self.list_file(), &entries);
					return Ok((entries, now_ms(), false));
				}
				Err(failure) => {
					*gate = pause_after(&failure);
					Some(failure)
				}
			}
		};
		match (saved, failure) {
			(Some((entries, at)), _) => Ok((entries, at, true)),
			(None, Some(Failure::Refused(_))) => Err(AppError::coded(
				ErrorCode::SourceUnavailable,
				"launchercontent.mojang.com",
			)),
			(None, _) => Err(AppError::new(ErrorCode::Network)),
		}
	}

	/// `count` — сколько постов отобрать в `featured`; `None` — три для блока.
	pub async fn list(&self, lang: Lang, count: Option<usize>) -> Result<NewsList, AppError> {
		let (entries, saved_at, offline) = self.entries().await?;
		let count = count.map(|c| c.clamp(1, MAX_POSTS));
		let (intros, partial) = self.posts(lang, &entries, count).await;
		let featured: Vec<String> = select(&entries, count, |e| has_text(&intros, e))
			.into_iter()
			.map(|e| e.version.clone())
			.collect();
		let items = entries
			.into_iter()
			.map(|e| {
				let intro = intros.get(&e.version);
				let summary = intro.and_then(|i| i.text.clone());
				let described = intro.filter(|i| i.text.is_some());
				let name = name_of(&e, intro);
				NewsItem {
					headline: name.clone().or_else(|| described?.headline.clone()),
					name,
					summary_source: described.map(|_| WIKI_SOURCE),
					wiki_url: described
						.and_then(|i| i.title.as_deref())
						.and_then(|title| wiki::page_url(lang, title)),
					summary,
					version: e.version,
					kind: e.kind,
					title: e.title,
					date: e.date,
					image_url: e.image_url,
				}
			})
			.collect();
		Ok(NewsList {
			items,
			featured,
			partial,
			all_versions_url: wiki::all_versions_url(lang),
			saved_at,
			offline,
		})
	}

	fn intros_file(&self, lang: Lang) -> PathBuf {
		self.dir.join(format!("{}-intros.json", code(lang)))
	}

	fn read_intros(&self, lang: Lang) -> Intros {
		read_json(&self.intros_file(lang)).unwrap_or_default()
	}

	/// Вступления, которых хватает на `count` постов: недостающие и устаревшие берутся с вики.
	/// `true` — успели не всё.
	async fn posts(&self, lang: Lang, entries: &[Entry], count: Option<usize>) -> (Intros, bool) {
		let (_, gate) = self.wiki(lang);
		let started = self.now();
		let update = async {
			let mut gate = gate.lock().await;
			let mut intros = self.read_intros(lang);
			// Второй раз — если в списках нашлась порча и нужна другая правка.
			for _ in 0..2 {
				self.load_intros(lang, &mut gate, &mut intros, entries, count)
					.await?;
				let spoiled = self
					.look_inside(lang, &mut gate, &mut intros, entries, count)
					.await?;
				if !spoiled {
					break;
				}
			}
			// Не вышло — остаётся сохранённое.
			Ok::<_, ()>(())
		};
		let late = tokio::time::timeout(INTRO_WAIT, update).await.is_err();
		let intros = self.read_intros(lang);
		if late {
			log::info!("новости: вики отвечает долго, не все описания успели");
			let answers = intros.values().any(|i| i.checked >= started);
			if !answers && let Ok(mut gate) = gate.try_lock() {
				*gate = pause_after(&Failure::Network);
			}
		}
		let unknown = self
			.hopeful(&intros, entries, count)
			.iter()
			.any(|e| !has_text(&intros, e));
		let partial = unknown || !not_looked(&intros, entries, count).is_empty();
		(intros, partial)
	}

	async fn load_intros(
		&self,
		lang: Lang,
		gate: &mut Option<Instant>,
		intros: &mut Intros,
		entries: &[Entry],
		count: Option<usize>,
	) -> Result<(), ()> {
		for _ in 0..INTRO_ROUNDS {
			// Непроверенные считаем годными: окажутся пустыми — следующий круг возьмёт другие.
			let stale: Vec<&Entry> = self
				.hopeful(intros, entries, count)
				.into_iter()
				.filter(|e| self.is_stale(intros, e))
				.take(INTRO_BATCH)
				.collect();
			if stale.is_empty() {
				break;
			}
			self.refresh(lang, gate, intros, &stale).await?;
		}
		Ok(())
	}

	/// Первые нововведения для постов без имени обновления. `true` — нашлась испорченная правка.
	async fn look_inside(
		&self,
		lang: Lang,
		gate: &mut Option<Instant>,
		intros: &mut Intros,
		entries: &[Entry],
		count: Option<usize>,
	) -> Result<bool, ()> {
		let mut spoiled = false;
		for batch in not_looked(intros, entries, count).chunks(LOOK_BATCH) {
			let ids: Vec<u64> = batch.iter().map(|(_, revision)| *revision).collect();
			let url = wiki::wikitext_url(self.wiki(lang).0, &ids);
			let mut found = self.ask(gate, url, wiki::parse_looks).await?;
			for (version, revision) in batch {
				let Some(intro) = intros.get_mut(version) else {
					continue;
				};
				// Правку успели скрыть — списков нет.
				let look = found.remove(revision).unwrap_or_default();
				if look.rude {
					log::info!("новости: {version}: правка {revision} испорчена");
					intro.spoiled.push(*revision);
					*intro = Intro {
						spoiled: std::mem::take(&mut intro.spoiled),
						..Intro::default()
					};
					spoiled = true;
				} else {
					intro.headline = look.headline;
					intro.looked = true;
				}
			}
			write_json(&self.intros_file(lang), intros);
		}
		Ok(spoiled)
	}

	fn hopeful<'a>(
		&self,
		intros: &Intros,
		entries: &'a [Entry],
		count: Option<usize>,
	) -> Vec<&'a Entry> {
		select(entries, count, |e| {
			has_text(intros, e) || self.is_stale(intros, e)
		})
	}

	fn is_stale(&self, intros: &Intros, entry: &Entry) -> bool {
		let Some(intro) = intros.get(&entry.version) else {
			return true;
		};
		let now = self.now();
		let ttl = match &intro.revision {
			Some(r) if intro.text.is_some() => {
				if intro.pending {
					TRUSTED_AFTER
				} else if within(r.at, now, SETTLED_AFTER) {
					DAY
				} else if within(entry.date, now, MONTH) {
					DAY * 3
				} else {
					MONTH
				}
			}
			// У старой версии страница уже вряд ли появится.
			_ if now.saturating_sub(entry.date) > MONTH.as_millis() as u64 => DAY * 3,
			_ => HOUR,
		};
		!within(intro.checked, now, ttl)
	}

	/// Сверяет версии с вики: последние правки — одним запросом, история — только если последняя
	/// ещё не проверена временем. Каждая готовая версия сразу пишется на диск.
	async fn refresh(
		&self,
		lang: Lang,
		gate: &mut Option<Instant>,
		intros: &mut Intros,
		entries: &[&Entry],
	) -> Result<(), ()> {
		if entries.is_empty() {
			return Ok(());
		}
		let titles: Vec<String> = entries
			.iter()
			.flat_map(|e| wiki::page_titles(lang, &e.version))
			.collect();
		let url = wiki::pages_url(self.wiki(lang).0, &titles);
		let pages = self.ask(gate, url, wiki::parse_pages).await?;
		for entry in entries {
			let page = pages.version(lang, &entry.version);
			let old = intros.get(&entry.version).cloned().unwrap_or_default();
			let mut intro = self.choose(lang, gate, page, old).await?;
			if let Some(page) = page.filter(|_| intro.text.is_some()) {
				intro.title = Some(page.title.clone());
			}
			intro.checked = self.now();
			intro.pending = page.is_some_and(|p| {
				intro.revision.is_some_and(|r| r.id != p.revision.id)
					&& within(p.revision.at, self.now(), SETTLED_AFTER)
			});
			intros.insert(entry.version.clone(), intro);
			write_json(&self.intros_file(lang), intros);
		}
		Ok(())
	}

	/// Самая новая правка, которая провисела [`TRUSTED_AFTER`], не откачена и похожа на описание
	/// версии. Нет такой — остаётся прежнее описание, если его правку не откатили.
	async fn choose(
		&self,
		lang: Lang,
		gate: &mut Option<Instant>,
		page: Option<&Page>,
		mut old: Intro,
	) -> Result<Intro, ()> {
		let Some(page) = page else {
			return Ok(old);
		};
		let same = |old: &Intro, r: &Revision| old.revision.is_some_and(|o| o.id == r.id);
		if same(&old, &page.revision) {
			return Ok(old);
		}
		let until = self.now().saturating_sub(TRUSTED_AFTER.as_millis() as u64);
		let latest = page.revision;
		if self.is_fit(&latest, &old) && self.is_sound(&page.title, &page.intro, &latest, &old) {
			return Ok(taken(page, latest, page.intro.clone(), old));
		}
		let base = self.wiki(lang).0;
		let url = wiki::history_url(base, &page.title, until);
		let history = self.ask(gate, url, wiki::parse_history).await?;
		if history.iter().any(|r| r.reverted && same(&old, r)) {
			old = Intro {
				spoiled: old.spoiled,
				..Intro::default()
			};
		}
		let fit: Vec<Revision> = history
			.into_iter()
			.filter(|r| r.id != latest.id && self.is_fit(r, &old))
			.take(TRIES)
			.collect();
		for revision in fit {
			if same(&old, &revision) {
				return Ok(old);
			}
			let url = wiki::intro_url(base, revision.id);
			let text = self.ask(gate, url, wiki::parse_intro).await?;
			if self.is_sound(&page.title, &text, &revision, &old) {
				return Ok(taken(page, revision, text, old));
			}
		}
		Ok(old)
	}

	fn is_fit(&self, revision: &Revision, old: &Intro) -> bool {
		!revision.reverted
			&& !old.spoiled.contains(&revision.id)
			&& revision.at <= self.now()
			&& !within(revision.at, self.now(), TRUSTED_AFTER)
	}

	/// Описание не испорчено. Резко усохшее принимаем, только если так оставили надолго.
	fn is_sound(&self, title: &str, text: &str, revision: &Revision, old: &Intro) -> bool {
		let settled = !within(revision.at, self.now(), SETTLED_AFTER);
		let shrunk = match (&old.text, &old.revision) {
			(Some(before), Some(r)) => {
				text.chars().count() * 3 < before.chars().count() || revision.size * 2 < r.size
			}
			_ => false,
		};
		let sound = wiki::is_intro_of(title, text) && !wiki::is_rude(text) && (settled || !shrunk);
		if !sound {
			log::info!("новости: {title}: правка {} не взята", revision.id);
		}
		sound
	}

	/// Запрос к вики и разбор. Ответ «не тот» — тоже отказ.
	async fn ask<T: Send + 'static>(
		&self,
		gate: &mut Option<Instant>,
		url: Option<Url>,
		parse: fn(&[u8]) -> Option<T>,
	) -> Result<T, ()> {
		let url = url.ok_or(())?;
		if paused(gate) {
			return Err(());
		}
		let answer = match self.get(url, WIKI_LIMIT).await {
			Ok(bytes) => blocking(move || parse(&bytes))
				.await
				.ok_or(Failure::Refused(None)),
			Err(failure) => Err(failure),
		};
		answer.map_err(|failure| *gate = pause_after(&failure))
	}
}

/// Разбор чужого текста — не в потоке async-задач.
async fn blocking<T: Send + 'static>(
	parse: impl FnOnce() -> Option<T> + Send + 'static,
) -> Option<T> {
	tokio::task::spawn_blocking(parse).await.ok().flatten()
}

fn code(lang: Lang) -> &'static str {
	match lang {
		Lang::Ru => "ru",
		Lang::En => "en",
	}
}

fn taken(page: &Page, revision: Revision, text: String, old: Intro) -> Intro {
	Intro {
		checked: 0,
		title: Some(page.title.clone()),
		name: wiki::update_name(&text),
		text: Some(text),
		revision: Some(revision),
		headline: None,
		looked: false,
		pending: false,
		spoiled: old.spoiled,
	}
}

fn has_text(intros: &Intros, entry: &Entry) -> bool {
	intros.get(&entry.version).is_some_and(|i| i.text.is_some())
}

fn name_of(entry: &Entry, intro: Option<&Intro>) -> Option<String> {
	intro
		.filter(|_| entry.kind == NewsKind::Release)?
		.name
		.clone()
}

/// Посты без имени обновления, чьи списки ещё не смотрели: версия и правка.
fn not_looked(intros: &Intros, entries: &[Entry], count: Option<usize>) -> Vec<(String, u64)> {
	select(entries, count, |e| has_text(intros, e))
		.into_iter()
		.filter_map(|e| {
			let intro = intros.get(&e.version).filter(|i| !i.looked)?;
			let named = name_of(e, Some(intro)).is_some();
			(!named).then_some((e.version.clone(), intro.revision?.id))
		})
		.collect()
}

/// Посты среди записей, прошедших `ok`. С `count` — по дате: до трёх тестовых версий новее
/// последнего релиза, остальное релизы. Без него — два релиза и ещё одна запись: свежая
/// тестовая, а нет её — третий релиз.
fn select(entries: &[Entry], count: Option<usize>, ok: impl Fn(&Entry) -> bool) -> Vec<&Entry> {
	let total = count.unwrap_or(POSTS);
	let max_tests = count.map_or(1, |c| MAX_TESTS.min(c - 1));
	let is_release = |e: &&Entry| e.kind == NewsKind::Release;
	let tests: Vec<&Entry> = entries
		.iter()
		.take_while(|e| !is_release(e))
		.filter(|e| ok(e))
		.take(max_tests)
		.collect();
	let releases = entries
		.iter()
		.filter(is_release)
		.filter(|e| ok(e))
		.take(total - tests.len());
	if count.is_some() {
		tests.into_iter().chain(releases).collect()
	} else {
		releases.chain(tests).collect()
	}
}

#[cfg(test)]
mod tests {
	use std::sync::{Arc, Mutex as StdMutex};

	use tokio::io::{AsyncReadExt, AsyncWriteExt};

	use super::*;

	type Answers = Arc<StdMutex<Vec<(&'static str, String, Vec<u8>)>>>;
	type Requests = Arc<StdMutex<Vec<String>>>;

	/// Сервер: в адресе есть все части (через `*`) → статус и тело. Первое подходящее, иначе 404.
	async fn server(answers: Answers) -> (String, Requests) {
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let base = format!("http://{}", listener.local_addr().unwrap());
		let requests = Requests::default();
		let log = requests.clone();
		tokio::spawn(async move {
			while let Ok((mut socket, _)) = listener.accept().await {
				let mut head = Vec::new();
				let mut buf = [0u8; 2048];
				while !head.windows(4).any(|w| w == b"\r\n\r\n") {
					match socket.read(&mut buf).await {
						Ok(n) if n > 0 => head.extend_from_slice(&buf[..n]),
						_ => break,
					}
				}
				let head = String::from_utf8_lossy(&head).into_owned();
				let path = head.split(' ').nth(1).unwrap_or_default().to_owned();
				let path = percent(&path);
				log.lock().unwrap().push(head);
				let found = answers
					.lock()
					.unwrap()
					.iter()
					.find_map(|(p, status, body)| {
						p.split('*')
							.all(|part| path.contains(part))
							.then(|| (status.clone(), body.clone()))
					});
				let (status, body) = found.unwrap_or(("404 Not Found".into(), Vec::new()));
				let head = format!(
					"HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
					body.len()
				);
				let _ = socket.write_all(head.as_bytes()).await;
				let _ = socket.write_all(&body).await;
			}
		});
		(base, requests)
	}

	fn ok(path: &'static str, body: Vec<u8>) -> (&'static str, String, Vec<u8>) {
		(path, "200 OK".into(), body)
	}

	fn percent(path: &str) -> String {
		url::form_urlencoded::parse(path.as_bytes())
			.map(|(k, v)| {
				if v.is_empty() {
					k.into_owned()
				} else {
					format!("{k}={v}")
				}
			})
			.collect::<Vec<_>>()
			.join("&")
	}

	/// Адрес вики — со своим началом, чтобы отличать языки.
	fn news(dir: &Path, base: &str) -> News {
		News::at(build_client().unwrap(), dir, [base; 3]).unwrap()
	}

	fn age(path: &Path, by: Duration) {
		let file = std::fs::File::options().write(true).open(path).unwrap();
		file.set_modified(SystemTime::now() - by).unwrap();
	}

	fn time(text: &str) -> u64 {
		crate::content::timestamp_ms(text)
	}

	fn json(value: serde_json::Value) -> Vec<u8> {
		serde_json::to_vec(&value).unwrap()
	}

	type Row = (u64, &'static str, u64, bool);

	/// История «26.4.1 (Java Edition)» на 24.12.2026: две правки 23 декабря откатили через четыре часа.
	const HISTORY_2641: [Row; 8] = [
		(1144911, "2026-12-24T00:26:54Z", 3251, false),
		(1144854, "2026-12-23T04:38:39Z", 3173, false),
		(1144846, "2026-12-23T01:35:26Z", 3275, true),
		(1144844, "2026-12-23T00:40:45Z", 3247, true),
		(1144803, "2026-12-22T04:37:12Z", 3173, false),
		(1144542, "2026-12-19T05:19:47Z", 2688, false),
		(1142723, "2026-12-10T13:35:54Z", 516, false),
		(1142722, "2026-12-10T13:35:05Z", 498, false),
	];
	/// «26.4 (Java Edition)» в день выхода: переписанное вступление откатили.
	const HISTORY_264: [Row; 4] = [
		(1142428, "2026-12-08T19:54:56Z", 166966, false),
		(1142390, "2026-12-08T18:34:33Z", 166716, false),
		(1142383, "2026-12-08T18:10:57Z", 166691, true),
		(1142214, "2026-12-08T16:00:33Z", 166941, false),
	];

	/// Вики в момент `now`: правки до него, метка отката — если откат уже был.
	struct Wiki {
		answers: Answers,
		title: &'static str,
		rows: Vec<Row>,
		texts: HashMap<u64, String>,
	}

	impl Wiki {
		fn new(answers: &Answers, title: &'static str, rows: &[Row]) -> Self {
			let name = title.trim_end_matches(" (Java Edition)");
			let texts = rows.iter().map(|r| {
				(
					r.0,
					format!("{name} — обновление для Java Edition, правка {}.", r.0),
				)
			});
			Self {
				answers: answers.clone(),
				title,
				rows: rows.to_vec(),
				texts: texts.collect(),
			}
		}

		fn at(&self, now: u64) {
			let until = now - TRUSTED_AFTER.as_millis() as u64;
			let past: Vec<Row> = self
				.rows
				.iter()
				.filter(|r| time(r.1) <= now)
				.copied()
				.collect();
			let row = |r: &Row| {
				// Плохую правку помечает только следующая хорошая.
				let undone = r.3 && past.iter().any(|o| o.0 > r.0 && !o.3);
				let tags: &[&str] = if undone {
					&["mobile edit", "mw-reverted"]
				} else {
					&[]
				};
				serde_json::json!({ "revid": r.0, "timestamp": r.1, "size": r.2, "tags": tags })
			};
			let page = |rows: Vec<serde_json::Value>, extract: &str| {
				json(serde_json::json!({ "query": { "pages": [
					{ "ns": 0, "title": self.title, "extract": extract, "revisions": rows }
				]}}))
			};
			let mut answers = vec![ok(mojang::LIST_PATH, mojang::tests::sample())];
			match past.first() {
				Some(latest) => {
					answers.push(ok(
						"prop=extracts",
						page(vec![row(latest)], &self.texts[&latest.0]),
					));
				}
				None => answers.push(ok(
					"prop=extracts",
					json(serde_json::json!({ "query": { "pages": [
						{ "title": self.title, "missing": true }
					]}})),
				)),
			}
			let old = past
				.iter()
				.filter(|r| time(r.1) <= until)
				.map(row)
				.collect();
			answers.push(ok("rvstart", page(old, "")));
			for r in &past {
				let html = format!("<div><p>{}</p></div>", self.texts[&r.0]);
				let path: &'static str = Box::leak(format!("oldid={}&", r.0).into_boxed_str());
				answers.push(ok(
					path,
					json(serde_json::json!({ "parse": { "text": html } })),
				));
				let path: &'static str = Box::leak(format!("revids={}", r.0).into_boxed_str());
				let content = serde_json::json!({ "revid": r.0, "slots": { "main": {
					"content": wiki::tests::WIKITEXT.replace("Сосулька", self.word(r.0))
				}}});
				answers.push(ok(path, page(vec![content], "")));
			}
			*self.answers.lock().unwrap() = answers;
		}

		/// Правка с текстом, где есть это слово, портит и списки.
		fn word(&self, id: u64) -> &str {
			if self.texts[&id].contains("порча списков") {
				"Мудак"
			} else {
				"Сосулька"
			}
		}
	}

	struct Stand {
		_dir: tempfile::TempDir,
		news: News,
		wiki: Wiki,
		requests: Requests,
	}

	impl Stand {
		async fn new(title: &'static str, rows: &[Row]) -> Self {
			let answers = Answers::default();
			let wiki = Wiki::new(&answers, title, rows);
			let (base, requests) = server(answers).await;
			let dir = tempfile::tempdir().unwrap();
			let news = news(dir.path(), &base);
			Self {
				_dir: dir,
				news,
				wiki,
				requests,
			}
		}

		/// Какую правку показываем в этот момент и сколько запросов ушло к вики.
		async fn shown(&mut self, version: &str, now: &str) -> (Option<u64>, usize) {
			let now = time(now);
			self.news.now = Some(now);
			self.wiki.at(now);
			self.requests.lock().unwrap().clear();
			let (entries, ..) = self.news.entries().await.unwrap();
			let entry = entries.into_iter().find(|e| e.version == version).unwrap();
			let (intros, _) = self.news.posts(Lang::Ru, &[entry], Some(1)).await;
			let count = self
				.requests
				.lock()
				.unwrap()
				.iter()
				.filter(|r| r.contains("api.php"))
				.count();
			let intro = intros.get(version).filter(|i| i.text.is_some());
			assert!(intro.is_none_or(|i| !i.text.as_ref().unwrap().contains('<')));
			(intro.and_then(|i| i.revision).map(|r| r.id), count)
		}
	}

	#[tokio::test]
	async fn reverted_edits_are_never_shown() {
		let mut s = Stand::new("26.4.1 (Java Edition)", &HISTORY_2641).await;
		// Страница ещё не создана, потом создана меньше 12 часов назад.
		assert_eq!(s.shown("26.4.1", "2026-12-10T13:00:00Z").await.0, None);
		assert_eq!(s.shown("26.4.1", "2026-12-10T20:00:00Z").await.0, None);
		let first = s.shown("26.4.1", "2026-12-11T02:00:00Z").await;
		assert_eq!(first, (Some(1142723), 2));
		// Свежая правка ждёт: на экране прежняя.
		assert_eq!(
			s.shown("26.4.1", "2026-12-19T06:00:00Z").await.0,
			Some(1142723)
		);
		assert_eq!(
			s.shown("26.4.1", "2026-12-20T18:00:00Z").await.0,
			Some(1144542)
		);
		// Плохая правка висит, ещё не откачена.
		assert_eq!(
			s.shown("26.4.1", "2026-12-23T02:00:00Z").await.0,
			Some(1144803)
		);
		// Откат свежий, сами правки помечены.
		assert_eq!(
			s.shown("26.4.1", "2026-12-24T03:00:00Z").await.0,
			Some(1144854)
		);
		assert_eq!(
			s.shown("26.4.1", "2026-12-25T18:00:00Z").await.0,
			Some(1144911)
		);
		// Дальше тишина: ни одного запроса в течение срока.
		assert_eq!(
			s.shown("26.4.1", "2026-12-26T03:00:00Z").await,
			(Some(1144911), 0)
		);
	}

	#[tokio::test]
	async fn rewritten_intro_is_skipped() {
		let mut s = Stand::new("26.4 (Java Edition)", &HISTORY_264).await;
		// Последняя — робот, 11 часов назад; откаченная старше 12 часов, но помечена.
		let got = s.shown("26.4", "2026-12-09T06:20:00Z").await;
		assert_eq!(got.0, Some(1142214));
		assert!(got.1 <= 4, "{} запросов", got.1);
	}

	#[tokio::test]
	async fn spoiled_revisions() {
		let mut s = Stand::new("26.4 (Java Edition)", &HISTORY_264).await;
		let texts = &mut s.wiki.texts;
		texts.insert(
			1142428,
			"26.4 — полная хуйня, а не обновление для Java Edition.".into(),
		);
		texts.insert(
			1142390,
			"Тут был Вася и написал длинный текст ни о чём.".into(),
		);
		assert_eq!(
			s.shown("26.4", "2026-12-10T12:00:00Z").await.0,
			Some(1142214)
		);

		// Порча только в списках: вступление той же правки тоже не показываем.
		let mut s = Stand::new("26.4 (Java Edition)", &HISTORY_264).await;
		let text = "26.4 — обновление для Java Edition, порча списков ниже.";
		s.wiki.texts.insert(1142428, text.into());
		assert_eq!(
			s.shown("26.4", "2026-12-10T12:00:00Z").await.0,
			Some(1142390)
		);

		// Ничего годного — описания нет, но уже показанное остаётся.
		let mut s = Stand::new("26.4 (Java Edition)", &HISTORY_264[..1]).await;
		s.wiki.texts.insert(1142428, "26.4".into());
		assert_eq!(s.shown("26.4", "2026-12-10T12:00:00Z").await.0, None);
	}

	#[tokio::test]
	async fn shrunk_text_waits() {
		let rows = [
			(20, "2026-12-10T00:00:00Z", 900, false),
			(10, "2026-12-01T00:00:00Z", 3000, false),
		];
		let mut s = Stand::new("26.4 (Java Edition)", &rows).await;
		assert_eq!(s.shown("26.4", "2026-12-05T00:00:00Z").await.0, Some(10));
		assert_eq!(s.shown("26.4", "2026-12-11T00:00:00Z").await.0, Some(10));
		assert_eq!(s.shown("26.4", "2026-12-15T00:00:00Z").await.0, Some(20));
	}

	#[tokio::test]
	async fn list_and_offline() {
		let mut s = Stand::new("26.4 (Java Edition)", &HISTORY_264).await;
		let now = time("2026-12-20T00:00:00Z");
		s.news.now = Some(now);
		s.wiki.texts.insert(
			1142428,
			"26.4, полный выпуск Deep Freeze, — это игровой дроп для Java Edition.".into(),
		);
		s.wiki.at(now);
		let list = s.news.list(Lang::Ru, None).await.unwrap();
		// У остальных описания нет: в посты они не попадают.
		assert_eq!(
			(list.featured.as_slice(), list.partial),
			(["26.4".to_owned()].as_slice(), false)
		);
		let item = |v: &str| list.items.iter().find(|i| i.version == v).unwrap();
		assert_eq!(item("26.4").name.as_deref(), Some("Deep Freeze"));
		assert_eq!(item("26.4").headline.as_deref(), Some("Deep Freeze"));
		assert_eq!(
			item("26.4").wiki_url.as_deref(),
			Some("https://ru.minecraft.wiki/w/26.4_(Java_Edition)")
		);
		assert!(item("26.4.1").wiki_url.is_none());
		assert!(item("26.4.1").summary.is_none() && item("26.4.1").summary_source.is_none());
		// Три версии — один запрос, вместо пустых — ещё один; повтор без сети, в том числе про «описания нет».
		s.news.list(Lang::Ru, None).await.unwrap();
		let seen = s.requests.lock().unwrap().clone();
		assert_eq!(seen.len(), 3, "{seen:?}");
		assert!(seen[1].contains(&format!("user-agent: {USER_AGENT}")));

		// Связи нет: старый список с отметкой и прежние описания.
		s.wiki.answers.lock().unwrap().clear();
		s.news.now = Some(now + MONTH.as_millis() as u64 * 2);
		age(&s.news.list_file(), HOUR * 2);
		let list = s.news.list(Lang::Ru, None).await.unwrap();
		assert!(list.offline);
		assert!(list.items.iter().any(|i| i.name.is_some()));
		let item = list.items.iter().find(|i| i.version == "26.4").unwrap();
		assert!(item.summary.is_some() && item.wiki_url.is_some());
		std::fs::remove_file(s.news.list_file()).unwrap();
		*s.news.mojang_gate.lock().await = None;
		let err = s.news.list(Lang::Ru, None).await.unwrap_err();
		assert_eq!(err.code, ErrorCode::SourceUnavailable);
	}

	#[tokio::test]
	async fn wiki_refusal_keeps_list() {
		let dir = tempfile::tempdir().unwrap();
		let answers = Answers::default();
		*answers.lock().unwrap() = vec![
			ok(mojang::LIST_PATH, mojang::tests::sample()),
			(
				"/api.php",
				"429 Too Many Requests\r\nRetry-After: 120".into(),
				b"wait".to_vec(),
			),
		];
		let (base, requests) = server(answers.clone()).await;
		let n = news(dir.path(), &base);
		let list = n.list(Lang::Ru, None).await.unwrap();
		assert_eq!(list.items.len(), 8);
		assert!(list.items.iter().all(|i| i.summary.is_none()));
		assert!(list.featured.is_empty() && list.partial);
		n.list(Lang::Ru, None).await.unwrap();
		assert_eq!(requests.lock().unwrap().len(), 2, "просили подождать");
		let until = n.ru_gate.lock().await.unwrap();
		let left = until - Instant::now();
		assert!(left > Duration::from_secs(100) && left <= Duration::from_secs(120));

		// Страница проверки браузера вместо ответа — тоже отказ.
		*n.ru_gate.lock().await = None;
		answers.lock().unwrap()[1] = ok("/api.php", b"<html>".to_vec());
		assert!(n.list(Lang::Ru, None).await.unwrap().partial);
		assert!(paused(&*n.ru_gate.lock().await));
	}

	/// Вики, где описана каждая страница, кроме `missing`; правка страницы — её номер в запросе.
	fn many_pages(missing: &[&str], versions: &[&str]) -> Answers {
		let mut pages = Vec::new();
		let mut answers = vec![ok(mojang::LIST_PATH, mojang::tests::sample())];
		let mut texts = Vec::new();
		for (i, version) in versions.iter().enumerate() {
			let title = wiki::page_titles(Lang::En, version).remove(0);
			if missing.contains(version) {
				pages.push(serde_json::json!({ "title": title, "missing": true }));
				continue;
			}
			let bare = title.trim_start_matches("Java Edition ");
			let name = if *version == "26.4" {
				"the release of Deep Freeze, "
			} else {
				""
			};
			pages.push(serde_json::json!({
				"title": title,
				"extract": format!("{bare}, {name}is a version of Minecraft: Java Edition."),
				"revisions": [{ "revid": i + 1, "timestamp": "2026-12-19T14:31:00Z", "size": 10 }]
			}));
			let content = format!("== Additions ==\n\'\'\'[[Icicle {i}]]\'\'\'\n");
			texts.push(serde_json::json!({ "title": title, "revisions": [
				{ "revid": i + 1, "slots": { "main": { "content": content } } }
			]}));
		}
		answers.push(ok(
			"prop=extracts",
			json(serde_json::json!({ "query": { "pages": pages } })),
		));
		answers.push(ok(
			"rvprop=ids|content",
			json(serde_json::json!({ "query": { "pages": texts } })),
		));
		Arc::new(StdMutex::new(answers))
	}

	const VERSIONS: [&str; 8] = [
		"26.4.1",
		"26.4.1-rc-4",
		"26.4",
		"26.4-pre-1",
		"26.4-snapshot-10",
		"26.4-snapshot-9",
		"26.3",
		"1.13",
	];

	#[tokio::test]
	async fn posts_skip_versions_without_text() {
		let answers = many_pages(&["26.4.1"], &VERSIONS);
		let (base, requests) = server(answers.clone()).await;
		let dir = tempfile::tempdir().unwrap();
		let mut n = news(dir.path(), &base);
		n.now = Some(time("2026-12-25T00:00:00Z"));
		let list = n.list(Lang::En, Some(14)).await.unwrap();
		assert_eq!(list.items.len(), 8, "список версий прежний");
		assert_eq!(list.featured, ["26.4", "26.3", "1.13"]);
		assert!(!list.partial);
		let item = |v: &str| list.items.iter().find(|i| i.version == v).unwrap();
		for version in &list.featured {
			assert!(item(version).summary.is_some());
		}
		assert_eq!(item("26.4").headline.as_deref(), Some("Deep Freeze"));
		assert_eq!(item("26.3").headline.as_deref(), Some("Icicle 6"));
		assert_eq!(item("26.3").name, None);
		assert!(item("26.4.1").summary_source.is_none());
		// Список, вступления одним запросом, разделы одним запросом.
		let count = || requests.lock().unwrap().len();
		assert_eq!(count(), 3);
		n.list(Lang::En, Some(14)).await.unwrap();
		n.list(Lang::En, None).await.unwrap();
		assert_eq!(count(), 3);

		assert_eq!(
			item("26.4").wiki_url.as_deref(),
			Some("https://minecraft.wiki/w/Java_Edition_26.4")
		);
		let json = serde_json::to_value(&list).unwrap();
		assert_eq!(
			json["allVersionsUrl"],
			wiki::all_versions_url(Lang::En).unwrap()
		);
		let kept = std::fs::read_dir(dir.path().join("news-3")).unwrap();
		for file in kept.flatten() {
			let text = std::fs::read_to_string(file.path()).unwrap();
			assert!(!text.contains("chips"), "{:?}", file.path());
		}
	}

	#[tokio::test]
	async fn headline_from_spoiled_page_drops_post() {
		let answers = many_pages(&[], &VERSIONS);
		let text = String::from_utf8(answers.lock().unwrap()[2].2.clone()).unwrap();
		answers.lock().unwrap()[2].2 = text.replace("Icicle 6", "Fuckers").into_bytes();
		let (base, _) = server(answers).await;
		let dir = tempfile::tempdir().unwrap();
		let mut n = news(dir.path(), &base);
		n.now = Some(time("2026-12-25T00:00:00Z"));
		let list = n.list(Lang::En, Some(14)).await.unwrap();
		assert_eq!(list.featured, ["26.4.1", "26.4", "1.13"]);
		assert!(list.partial);
	}

	#[test]
	fn old_cache_is_removed() {
		let dir = tempfile::tempdir().unwrap();
		let old = ["news", "news-2"].map(|name| dir.path().join(name));
		for dir in &old {
			std::fs::create_dir_all(dir).unwrap();
			std::fs::write(dir.join("26.4.json"), "{}").unwrap();
		}
		remove_old_cache(dir.path());
		assert!(old.iter().all(|dir| !dir.exists()));
		remove_old_cache(dir.path());
	}

	#[tokio::test]
	async fn body_limit() {
		let answers = Answers::default();
		answers.lock().unwrap().push(ok("/big", vec![b'x'; 5000]));
		let (base, _) = server(answers).await;
		let dir = tempfile::tempdir().unwrap();
		let n = news(dir.path(), &base);
		let url = Url::parse(&format!("{base}/big")).unwrap();
		assert!(n.get(url.clone(), 5000).await.is_ok());
		let failure = n.get(url, 4999).await.unwrap_err();
		assert!(matches!(failure, Failure::Refused(None)));
	}

	#[test]
	fn posts_order() {
		let mut entries = mojang::parse_list(&mojang::tests::sample()).unwrap();
		let pick = |entries: &[Entry], count, skip: &str| -> Vec<String> {
			select(entries, count, |e| e.version != skip)
				.into_iter()
				.map(|e| e.version.clone())
				.collect()
		};
		assert_eq!(pick(&entries, None, ""), ["26.4.1", "26.4", "26.3"]);
		// Тестовые старше последнего релиза не нужны.
		assert_eq!(
			pick(&entries, Some(14), ""),
			["26.4.1", "26.4", "26.3", "1.13"]
		);
		entries.drain(..3);
		assert_eq!(pick(&entries, None, ""), ["26.3", "1.13", "26.4-pre-1"]);
		assert_eq!(
			pick(&entries, None, "26.4-pre-1"),
			["26.3", "1.13", "26.4-snapshot-10"]
		);
		assert_eq!(pick(&entries, Some(1), ""), ["26.3"]);
		assert_eq!(pick(&entries, Some(2), ""), ["26.4-pre-1", "26.3"]);
		let mut more = entries[0].clone();
		more.version = "26.4-pre-2".into();
		entries.insert(0, more);
		assert_eq!(
			pick(&entries, Some(14), ""),
			[
				"26.4-pre-2",
				"26.4-pre-1",
				"26.4-snapshot-10",
				"26.3",
				"1.13"
			]
		);
		assert!(select(&[], Some(14), |_| true).is_empty());
	}

	/// Настоящие Mojang и вики. `LEELAUNCHER_NEWS_AGENT` — другое имя программы для проверки.
	#[tokio::test]
	#[ignore]
	async fn live_news() {
		let agent = std::env::var("LEELAUNCHER_NEWS_AGENT").unwrap_or(USER_AGENT.into());
		let dir = tempfile::tempdir().unwrap();
		let n = News::new(client_as(&agent).unwrap(), dir.path()).unwrap();
		for lang in [Lang::Ru, Lang::En] {
			let started = Instant::now();
			let list = n.list(lang, Some(MAX_POSTS)).await.unwrap();
			println!(
				"\n== {lang:?}: {:?}, не всё: {}",
				started.elapsed(),
				list.partial
			);
			assert!(list.items.len() > 400);
			assert!(list.featured.len() > POSTS);
			for version in &list.featured {
				let item = list.items.iter().find(|i| &i.version == version).unwrap();
				println!("{version}: {:?} {:?}", item.headline, item.wiki_url);
				assert!(item.summary.is_some() && item.wiki_url.is_some());
			}
			println!("{:?}", list.all_versions_url);
		}
		// Настоящая история: 23.12 в 14:00 откат ещё свежий, плохие правки помечены.
		let dir = tempfile::tempdir().unwrap();
		let mut n = News::new(client_as(&agent).unwrap(), dir.path()).unwrap();
		n.now = Some(time("2026-12-23T14:00:00Z"));
		n.list(Lang::Ru, None).await.unwrap();
		let revision = n.read_intros(Lang::Ru)["26.4.1"].revision.unwrap();
		assert_eq!(revision.id, 1144803);
	}
}
