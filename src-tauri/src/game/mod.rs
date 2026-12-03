//! Запуск игры: подготовка (Java, память, classpath, аргументы), процесс, лог, время игры.

pub mod args;
pub mod commands;
#[cfg(test)]
mod live_tests;
pub mod logs;
mod options;
mod running;
pub mod server_packs;
mod tree;
pub mod window;

use std::collections::HashMap;
use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use self::args::LaunchContext;
use self::logs::{Buffer, LogLine, Parser, Stream};
use crate::accounts::{AccountKind, LaunchCredentials};
use crate::error::{AppError, ErrorCode};
use crate::instances::{GameWindow, InstallState, Instance, now_iso};
use crate::java::{self, JavaInstall};
use crate::launcher::Launcher;
use crate::meta::model::{AssetIndex, VersionInfo};
use crate::meta::rules::Platform;
use crate::paths::Layout;
use crate::settings::Memory;
use crate::sysmem;

pub const EVENT_PROCESS: &str = "instance-process";
pub const EVENT_LOG: &str = "instance-log";
/// Свой лог вывода игры в `<папка игры>/logs/` (у игры там свой `latest.log`): `launcher-output.log`,
/// у второй и следующих копий сборки — `launcher-output-<метка>.log`.
const OUTPUT_LOG_STEM: &str = "launcher-output";
/// Как часто отправлять накопленные строки лога в интерфейс.
const LOG_FLUSH: Duration = Duration::from_millis(100);
/// Сколько ждать конца вывода после выхода процесса (вывод могут держать его дочерние процессы).
const OUTPUT_DRAIN: Duration = Duration::from_secs(5);
/// Длиннее этого командная строка Windows (32 767 символов) уже не помещается: аргументы JVM
/// уходят в файл `@args` (Java 9+).
const COMMAND_LINE_LIMIT: usize = 30_000;
const ARGFILE: &str = "launch-args";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ProcessState {
	/// Идёт подготовка: аккаунт, Java, файлы.
	Starting,
	/// Процесс игры запущен.
	Running,
	Exited,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessEvent {
	pub instance_id: String,
	pub state: ProcessState,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub pid: Option<u32>,
	/// С какого аккаунта копия игры. Нет только у игр из старых записей `running.json`.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub account: Option<GameAccount>,
	/// Код выхода (`exited`). Нет — процесс не запустился или завершён без кода.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub exit_code: Option<i32>,
	/// `exited`: вылет — код не 0 и игру не останавливали из лаунчера.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub crashed: Option<bool>,
	/// `exited`: игру остановили из лаунчера (`instance_kill`).
	#[serde(skip_serializing_if = "Option::is_none")]
	pub killed: Option<bool>,
	/// `exited`: сколько шла игра, секунд.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub duration_secs: Option<u64>,
	/// `exited` без запуска процесса: почему не запустилась (та же ошибка, что вернула команда).
	#[serde(skip_serializing_if = "Option::is_none")]
	pub error: Option<AppError>,
}

impl ProcessEvent {
	fn new(instance_id: &str, state: ProcessState) -> Self {
		Self {
			instance_id: instance_id.to_owned(),
			state,
			pid: None,
			account: None,
			exit_code: None,
			crashed: None,
			killed: None,
			duration_secs: None,
			error: None,
		}
	}
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogBatch {
	pub instance_id: String,
	/// Копия игры: id аккаунта.
	pub account_id: String,
	pub lines: Vec<LogLine>,
}

/// Аккаунт, с которым запущена игра. Снимок на момент запуска: переименование, удаление
/// или смена активного аккаунта его не меняют.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameAccount {
	pub id: String,
	/// UUID игрока, с которым запущена игра (по нему голова и у удалённого аккаунта).
	pub uuid: String,
	pub username: String,
	pub kind: AccountKind,
}

impl GameAccount {
	/// Снимок записи аккаунта без сети: им копия занимается до проверки токена.
	pub fn from_account(account: &crate::accounts::Account) -> Self {
		Self {
			id: account.id.clone(),
			uuid: account.uuid.clone(),
			username: account.username.clone(),
			kind: account.kind,
		}
	}

	fn of(creds: &LaunchCredentials) -> Self {
		Self {
			id: creds.account_id.clone(),
			uuid: creds.uuid.clone(),
			username: creds.username.clone(),
			kind: creds.kind,
		}
	}
}

/// Запущенная игра для `instances_running`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningGame {
	pub instance_id: String,
	pub state: ProcessState,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub pid: Option<u32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub account: Option<GameAccount>,
	/// ISO 8601: начало запуска.
	pub started_at: String,
	/// Игру запустил прошлый экземпляр лаунчера: лога нет, за процессом следим по PID.
	#[serde(skip_serializing_if = "std::ops::Not::not")]
	pub recovered: bool,
	/// Путь к Java игры: пока она идёт, эту Java не обновляем.
	#[serde(skip)]
	pub java: Option<String>,
}

/// Куда запуск сообщает о себе (в приложении — события Tauri, в тестах — печать).
pub trait GameEvents: Send + Sync {
	fn process(&self, event: ProcessEvent);
	fn log(&self, batch: LogBatch);
	fn changed(&self, instances: Vec<Instance>);
	/// У серверов снят «принимать ресурспак автоматически» (уязвимый FreeType).
	fn server_packs_guarded(&self, _guarded: server_packs::Guarded) {}
}

/// Копия игры: id сборки + id аккаунта (у старых записей `running.json` без аккаунта — пусто).
type CopyKey = (String, String);

fn copy_key(id: &str, account_id: &str) -> CopyKey {
	(id.to_owned(), account_id.to_owned())
}

/// Id аккаунта копии; без аккаунта — пустая строка.
fn account_id_of(account: Option<&GameAccount>) -> &str {
	account.map_or("", |a| a.id.as_str())
}

/// Идущие копии сборки и начало их общего отрезка: время игры — объединение отрезков копий.
struct Session {
	copies: usize,
	since: chrono::DateTime<chrono::Utc>,
}

/// Запущенные игры и их логи; лежит в [`Launcher`].
pub struct Games {
	running: Mutex<HashMap<CopyKey, RunningGame>>,
	/// Лог последнего запуска каждой копии (живёт до перезапуска лаунчера).
	logs: Mutex<HashMap<CopyKey, Arc<Mutex<Buffer>>>>,
	/// Аккаунт последней запущенной копии сборки: её лог отдаётся без `accountId`.
	last: Mutex<HashMap<String, String>>,
	sessions: Mutex<HashMap<String, Session>>,
	/// `running.json`: чтобы найти игры после перезапуска лаунчера.
	file: running::RunningFile,
}

impl Default for Games {
	fn default() -> Self {
		Self::new(None)
	}
}

impl Games {
	pub fn new(file: Option<PathBuf>) -> Self {
		Self {
			running: Mutex::default(),
			logs: Mutex::default(),
			last: Mutex::default(),
			sessions: Mutex::default(),
			file: running::RunningFile::new(file),
		}
	}

	/// Идёт игра на Java из этой папки.
	pub fn java_in_use(&self, dir: &Path) -> bool {
		let dir = dir.to_string_lossy().to_lowercase();
		let dir = dir.trim_end_matches(['\\', '/']);
		self.running
			.lock()
			.map(|r| {
				r.values().any(|g| {
					g.java.as_deref().is_some_and(|java| {
						java.to_lowercase()
							.strip_prefix(dir)
							.is_some_and(|rest| rest.starts_with(['\\', '/']))
					})
				})
			})
			.unwrap_or(false)
	}

	/// Все копии всех игр, в порядке запуска.
	pub fn running(&self) -> Vec<RunningGame> {
		let mut games: Vec<_> = self
			.running
			.lock()
			.map(|r| r.values().cloned().collect())
			.unwrap_or_default();
		games.sort_by(|a, b| a.started_at.cmp(&b.started_at));
		games
	}

	fn set_running(&self, game: RunningGame) {
		if let Ok(mut running) = self.running.lock() {
			let key = copy_key(&game.instance_id, account_id_of(game.account.as_ref()));
			running.insert(key, game);
		}
	}

	fn clear_running(&self, id: &str, account_id: &str) {
		if let Ok(mut running) = self.running.lock() {
			running.remove(&copy_key(id, account_id));
		}
	}

	/// Метка файлов копии (свой лог вывода, файл аргументов). У единственной копии сборки её нет:
	/// имена файлов прежние. Иначе — ник (`[A-Za-z0-9_]`), а если такой ник уже у другой
	/// копии — ник и начало id аккаунта.
	fn copy_tag(&self, id: &str, account: &GameAccount) -> Option<String> {
		let clean = |s: &str| -> String {
			s.chars()
				.filter(|c| c.is_ascii_alphanumeric() || *c == '_')
				.collect()
		};
		let others: Vec<String> = self
			.running
			.lock()
			.map(|r| {
				r.values()
					.filter(|g| {
						g.instance_id == id && account_id_of(g.account.as_ref()) != account.id
					})
					.map(|g| clean(g.account.as_ref().map_or("", |a| a.username.as_str())))
					.collect()
			})
			.unwrap_or_default();
		if others.is_empty() {
			return None;
		}
		let short: String = clean(&account.id).chars().take(8).collect();
		let nick = clean(&account.username);
		Some(if nick.is_empty() {
			short
		} else if others.contains(&nick) {
			format!("{nick}-{short}")
		} else {
			nick
		})
	}

	/// Новый пустой буфер лога для запуска копии.
	fn new_log(&self, id: &str, account_id: &str) -> Arc<Mutex<Buffer>> {
		let buffer = Arc::new(Mutex::new(Buffer::default()));
		if let Ok(mut logs) = self.logs.lock() {
			logs.insert(copy_key(id, account_id), buffer.clone());
		}
		if let Ok(mut last) = self.last.lock() {
			last.insert(id.to_owned(), account_id.to_owned());
		}
		buffer
	}

	/// Лог последнего запуска копии; без аккаунта — последней запущенной копии сборки.
	pub fn log(&self, id: &str, account_id: Option<&str>) -> Vec<LogLine> {
		let account_id = match account_id {
			Some(a) => a.to_owned(),
			None => match self.last.lock().ok().and_then(|l| l.get(id).cloned()) {
				Some(a) => a,
				None => return Vec::new(),
			},
		};
		let buffer = self
			.logs
			.lock()
			.ok()
			.and_then(|l| l.get(&copy_key(id, &account_id)).cloned());
		buffer
			.and_then(|b| b.lock().ok().map(|b| b.lines()))
			.unwrap_or_default()
	}

	/// Забывает логи всех копий сборки.
	pub fn forget(&self, id: &str) {
		if let Ok(mut logs) = self.logs.lock() {
			logs.retain(|(i, _), _| i != id);
		}
		if let Ok(mut last) = self.last.lock() {
			last.remove(id);
		}
	}

	/// Копия начала идти с `since`.
	fn session_begin(&self, id: &str, since: chrono::DateTime<chrono::Utc>) {
		if let Ok(mut sessions) = self.sessions.lock() {
			let session = sessions
				.entry(id.to_owned())
				.or_insert(Session { copies: 0, since });
			session.copies += 1;
			session.since = session.since.min(since);
		}
	}

	/// Копия закончилась. Ушла последняя копия сборки — сколько секунд прибавить ко времени игры.
	fn session_end(&self, id: &str, now: chrono::DateTime<chrono::Utc>) -> Option<u64> {
		let mut sessions = self.sessions.lock().ok()?;
		let session = sessions.get_mut(id)?;
		session.copies = session.copies.saturating_sub(1);
		if session.copies > 0 {
			return None;
		}
		let since = session.since;
		sessions.remove(id);
		Some((now - since).num_seconds().max(0) as u64)
	}
}

/// Память для игры: своя у сборки → по умолчанию из настроек → автоматически
/// (512 МБ – рекомендуемый максимум для этого компьютера).
pub fn memory(own: Option<Memory>, default: Option<Memory>, total_mb: u64) -> Memory {
	own.or(default).unwrap_or_else(|| {
		let max_mb = sysmem::recommended_max_mb(total_mb);
		Memory {
			min_mb: 512.min(max_mb),
			max_mb,
		}
	})
}

fn missing(details: impl Into<String>) -> AppError {
	AppError::coded(ErrorCode::FilesMissing, details)
}

fn launch_failed(details: impl Into<String>) -> AppError {
	AppError::coded(ErrorCode::LaunchFailed, details)
}

/// Готовая команда запуска.
pub struct Plan {
	pub java: JavaInstall,
	pub args: args::Args,
	/// Все аргументы для лога (токен скрыт).
	pub masked: Vec<String>,
	pub game_dir: PathBuf,
	/// В описании версии уязвимый `lwjgl-freetype`.
	pub font_vulnerable: bool,
}

/// Файлы и пути для запуска — всё, что читается с диска.
struct DiskState {
	info: VersionInfo,
	classpath: Vec<PathBuf>,
	game_assets: PathBuf,
	log_config: Option<PathBuf>,
	/// Значок Dock на macOS (`icons/minecraft.icns` из ассетов), если он есть у версии.
	dock_icon: Option<PathBuf>,
}

fn read_version(
	layout: &Layout,
	instance: &Instance,
	version_id: &str,
) -> Result<VersionInfo, AppError> {
	crate::meta::check_id("версия", version_id)?;
	crate::meta::check_id("версия игры", &instance.game_version)?;
	let json_path = layout.version_json(version_id);
	let bytes =
		std::fs::read(&json_path).map_err(|e| missing(format!("{}: {e}", json_path.display())))?;
	let info: VersionInfo = serde_json::from_slice(&bytes)
		.map_err(|e| missing(format!("{}: {e}", json_path.display())))?;
	crate::meta::check_version_info(&info)?;
	Ok(info)
}

fn read_disk_state(
	layout: &Layout,
	instance: &Instance,
	version_id: &str,
	info: VersionInfo,
	platform: Platform,
) -> Result<DiskState, AppError> {
	let client = layout.version_jar(&instance.game_version);
	let classpath = args::classpath(&info, &layout.libraries_dir(), &client, platform)?;
	if let Some(absent) = classpath.iter().find(|p| !p.is_file()) {
		return Err(missing(format!("нет файла {}", absent.display())));
	}

	let index_path = layout.asset_index(&info.asset_index.id);
	let index: AssetIndex = std::fs::read(&index_path)
		.ok()
		.and_then(|b| serde_json::from_slice(&b).ok())
		.ok_or_else(|| missing(format!("индекс ассетов {}", index_path.display())))?;
	let game_dir = layout.game_dir(&instance.id);
	let game_assets = if index.map_to_resources {
		game_dir.join("resources")
	} else if index.is_virtual {
		layout.virtual_assets_dir(&info.asset_index.id)
	} else {
		layout.assets_dir()
	};

	let log_config = info
		.logging
		.as_ref()
		.and_then(|l| l.get("client"))
		.map(|c| layout.log_config(&c.file.id))
		.filter(|p| {
			let ok = p.is_file();
			if !ok {
				log::warn!("нет конфига логов {}, запускаем без него", p.display());
			}
			ok
		});

	for dir in [&game_dir, &layout.natives_dir(version_id)] {
		std::fs::create_dir_all(dir)
			.map_err(|e| AppError::storage(format!("{}: {e}", dir.display())))?;
	}
	// «Во весь экран» или свой размер окна — через `options.txt`; без настройки файл не трогаем.
	if let Some(window) = instance.resolution {
		let value = if window.is_fullscreen() {
			"true"
		} else {
			"false"
		};
		if let Err(err) = options::set(&game_dir, &[("fullscreen", value)]) {
			log::warn!("не удалось записать {}: {err}", options::FILE_NAME);
		}
	}
	let dock_icon = (platform.os == "osx")
		.then(|| index.objects.get("icons/minecraft.icns"))
		.flatten()
		.filter(|a| crate::fs_util::is_sha1_hex(&a.hash))
		.map(|a| layout.asset_object(&a.hash))
		.filter(|p| p.is_file());
	Ok(DiskState {
		info,
		classpath,
		game_assets,
		log_config,
		dock_icon,
	})
}

/// Подготовка запуска: Java, память, файлы, аргументы. Сеть нужна, только если описание версии
/// обновилось и его библиотек ещё нет на диске.
pub async fn prepare(
	l: &Launcher,
	instance: &Instance,
	credentials: &LaunchCredentials,
	world: Option<&str>,
	cancel: &CancellationToken,
) -> Result<Plan, AppError> {
	let installed = match (&instance.installed, instance.install_state) {
		(Some(installed), InstallState::Installed) => installed.clone(),
		_ => {
			return Err(AppError::coded(
				ErrorCode::NotInstalled,
				instance.id.clone(),
			));
		}
	};
	let major = installed.java_major;
	let settings = l.settings.get();
	let configured = settings.java_paths.get(&major.to_string()).cloned();
	let info = {
		let layout = l.layout.clone();
		let instance = instance.clone();
		let version_id = installed.version_id.clone();
		tokio::task::spawn_blocking(move || read_version(&layout, &instance, &version_id))
			.await
			.map_err(|e| AppError::unknown(e.to_string()))??
	};
	let arch = crate::meta::rules::required_java_arch(&info.libraries, Platform::current());
	let java = java::select(
		instance.java_path.as_deref(),
		configured.as_deref(),
		major,
		arch,
		&l.layout.java_dir(),
		&l.java_found,
	)
	.await?
	.ok_or_else(|| AppError::coded(ErrorCode::JavaNotFound, format!("Java {major}")))?;
	java::ensure_runnable_arch(&java.arch)?;
	let platform = Platform::with_arch(&java.arch);
	fetch_missing_libraries(l, &info, &installed.version_id, platform, cancel).await?;
	let font_vulnerable = crate::instances::fresh::has_vulnerable_freetype(
		info.libraries.iter().map(|lib| lib.name.as_str()),
	);

	let disk = {
		let layout = l.layout.clone();
		let instance = instance.clone();
		let version_id = installed.version_id.clone();
		tokio::task::spawn_blocking(move || {
			read_disk_state(&layout, &instance, &version_id, info, platform)
		})
		.await
		.map_err(|e| AppError::unknown(e.to_string()))??
	};

	// macOS: окно чужого процесса не переименовать, имя и значок Dock — аргументами JVM.
	let branded = platform.os == "osx" && settings.game_window_branding;
	let dock_name = branded.then(|| window::title(&instance.name, &credentials.username));
	let mut dock_icon = disk.dock_icon.clone();
	if branded {
		let layout = l.layout.clone();
		let id = instance.id.clone();
		let input = window::icon_input(&l.layout, instance);
		let made =
			tokio::task::spawn_blocking(move || window::write_dock_icon(&layout, &id, &input))
				.await
				.ok()
				.flatten();
		dock_icon = made.or(dock_icon);
	}

	let memory = memory(
		instance.memory,
		settings.default_memory,
		sysmem::system_memory().total_mb,
	);
	let user_args = instance
		.jvm_args
		.as_deref()
		.map(args::split_user_args)
		.unwrap_or_default();
	let layout = &l.layout;
	let game_dir = layout.game_dir(&instance.id);
	let client = layout.version_jar(&instance.game_version);
	let natives = layout.natives_dir(&installed.version_id);
	let assets_root = layout.assets_dir();
	let libraries = layout.libraries_dir();
	let ctx = LaunchContext {
		info: &disk.info,
		platform,
		credentials,
		version_name: &installed.version_id,
		client_jar: &client,
		classpath: &disk.classpath,
		game_dir: &game_dir,
		assets_root: &assets_root,
		game_assets: &disk.game_assets,
		libraries_dir: &libraries,
		natives_dir: &natives,
		log_config: disk.log_config.as_deref(),
		dock_icon: dock_icon.as_deref(),
		dock_name: dock_name.as_deref(),
		memory,
		resolution: instance.resolution.and_then(GameWindow::size),
		user_jvm_args: &user_args,
		security_jvm_args: java::mitigation_args(java.major, settings.java4shell_mitigation),
		quick_play_world: world,
	};
	let args = args::build(&ctx);
	let masked = args::masked(&args.all(), &credentials.access_token);
	Ok(Plan {
		java,
		args,
		masked,
		game_dir,
		font_vulnerable,
	})
}

/// Библиотеки из описания версии, которых нет на диске (Mojang обновила описание после установки),
/// докачиваются перед запуском. Нечего качать — сеть не нужна.
async fn fetch_missing_libraries(
	l: &Launcher,
	info: &VersionInfo,
	version_id: &str,
	platform: Platform,
	cancel: &CancellationToken,
) -> Result<(), AppError> {
	let (jobs, natives) = crate::instances::install::library_jobs(info, &l.layout, platform)?;
	let missing: Vec<_> = jobs.into_iter().filter(|j| !j.path.is_file()).collect();
	if missing.is_empty() {
		return Ok(());
	}
	log::info!(
		"запуск: докачиваем библиотеки ({}): {}",
		missing.len(),
		missing
			.iter()
			.filter_map(|j| j.path.file_name())
			.map(|n| n.to_string_lossy())
			.collect::<Vec<_>>()
			.join(", ")
	);
	let fetched: Vec<PathBuf> = missing.iter().map(|j| j.path.clone()).collect();
	l.dl.files(
		missing,
		crate::download::Verify::Size,
		crate::download::Progress::silent(),
		cancel,
	)
	.await
	.map_err(|err| match err {
		crate::download::DownloadError::Cancelled => AppError::new(ErrorCode::Cancelled),
		err if err.is_network() => AppError::coded(ErrorCode::Network, err.to_string()),
		err => AppError::from(err),
	})?;
	let natives: Vec<_> = natives
		.into_iter()
		.filter(|n| fetched.contains(&n.path))
		.collect();
	if natives.is_empty() {
		return Ok(());
	}
	let dir = l.layout.natives_dir(version_id);
	tokio::task::spawn_blocking(move || -> Result<(), AppError> {
		std::fs::create_dir_all(&dir)
			.map_err(|e| AppError::storage(format!("{}: {e}", dir.display())))?;
		for jar in &natives {
			crate::instances::install::extract_natives(&jar.path, &dir, &jar.exclude)
				.map_err(|e| AppError::storage(format!("natives {}: {e}", jar.path.display())))?;
		}
		Ok(())
	})
	.await
	.map_err(|e| AppError::unknown(e.to_string()))?
}

/// Снимает у серверов автоматическое принятие ресурспаков; запуск от ошибок не срывается.
async fn guard_server_packs(id: &str, game_dir: &Path, events: &dyn GameEvents) {
	let dir = game_dir.to_path_buf();
	let result = tokio::task::spawn_blocking(move || server_packs::guard(&dir))
		.await
		.unwrap_or_else(|e| Err(e.to_string()));
	match result {
		Ok(0) => {}
		Ok(servers) => {
			log::info!(
				"запуск {id}: у серверов ({servers}) снято автоматическое принятие ресурспаков"
			);
			events.server_packs_guarded(server_packs::Guarded {
				id: id.to_owned(),
				servers,
			});
		}
		Err(err) => log::warn!("запуск {id}: {} не изменён: {err}", server_packs::FILE_NAME),
	}
}

/// Длина командной строки Windows: аргументы через пробел, с кавычками.
fn command_line_len(program: &str, args: &[String]) -> usize {
	program.len() + 3 + args.iter().map(|a| a.len() + 3).sum::<usize>()
}

/// Имя файла копии: `<основа>.<расширение>` у единственной копии, `<основа>-<метка>.<расширение>` у остальных.
fn tagged(stem: &str, tag: Option<&str>, ext: &str) -> String {
	match tag {
		Some(tag) => format!("{stem}-{tag}.{ext}"),
		None => format!("{stem}.{ext}"),
	}
}

/// Запускает процесс игры без окна консоли; рабочая папка — папка игры сборки.
fn spawn(plan: &Plan, instance_dir: &Path, tag: Option<&str>) -> Result<Child, AppError> {
	let mut jvm = plan.args.jvm.clone();
	let all = plan.args.all();
	if command_line_len(&plan.java.path, &all) > COMMAND_LINE_LIMIT && plan.java.major >= 9 {
		// В файле только аргументы JVM: токена там нет.
		let path = instance_dir.join(tagged(ARGFILE, tag, "txt"));
		crate::fs_util::write_atomic(&path, args::argfile_text(&jvm).as_bytes())
			.map_err(|e| AppError::storage(format!("{}: {e}", path.display())))?;
		log::info!(
			"командная строка длинная, аргументы JVM — в {}",
			path.display()
		);
		jvm = vec![format!("@{}", path.display())];
	}
	let mut cmd = Command::new(&plan.java.path);
	cmd.args(&jvm)
		.arg(&plan.args.main_class)
		.args(&plan.args.game)
		.current_dir(&plan.game_dir)
		// Настройки Java задаются в сборке; эти переменные перекрыли бы их.
		.env_remove("_JAVA_OPTIONS")
		.env_remove("JAVA_TOOL_OPTIONS")
		.env_remove("JDK_JAVA_OPTIONS")
		.stdin(Stdio::null())
		.stdout(Stdio::piped())
		.stderr(Stdio::piped())
		// Игра живёт дольше лаунчера: при его закрытии процесс не трогаем.
		.kill_on_drop(false);
	#[cfg(windows)]
	{
		const CREATE_NO_WINDOW: u32 = 0x0800_0000;
		cmd.creation_flags(CREATE_NO_WINDOW);
	}
	cmd.spawn()
		.map_err(|e| launch_failed(format!("{}: {e}", plan.java.path)))
}

/// Свой лог вывода копии (`launcher-output[-<метка>].log`): прошлый переименовывается в `….prev.log`.
fn open_output_log(
	game_dir: &Path,
	tag: Option<&str>,
) -> Option<std::io::BufWriter<std::fs::File>> {
	let dir = game_dir.join("logs");
	let path = dir.join(tagged(OUTPUT_LOG_STEM, tag, "log"));
	let result = std::fs::create_dir_all(&dir).and_then(|_| {
		if path.is_file() {
			let _ = std::fs::rename(&path, dir.join(tagged(OUTPUT_LOG_STEM, tag, "prev.log")));
		}
		std::fs::File::create(&path)
	});
	match result {
		Ok(file) => Some(std::io::BufWriter::new(file)),
		Err(err) => {
			log::warn!("не удалось открыть {}: {err}", path.display());
			None
		}
	}
}

/// Запускает копию игры с аккаунта `account` (снимок записи без сети). Возвращается, как только
/// процесс запущен; дальше — события. Копия занимается до проверки токена (`credentials`), чтобы
/// двойной клик не запустил её дважды.
pub async fn launch<F, Fut>(
	l: Arc<Launcher>,
	id: String,
	account: GameAccount,
	world: Option<String>,
	events: Arc<dyn GameEvents>,
	credentials: F,
) -> Result<RunningGame, AppError>
where
	F: FnOnce() -> Fut,
	Fut: Future<Output = Result<LaunchCredentials, AppError>>,
{
	let instance = l.instances.get(&id).await?;
	let key = account.id.clone();
	let kill = l.instances.begin_run(&id, &key)?;
	if instance.install_state != InstallState::Installed || instance.installed.is_none() {
		l.instances.end_run(&id, &key);
		return Err(AppError::coded(ErrorCode::NotInstalled, id));
	}
	let started_at = now_iso();
	let starting = |account: &GameAccount, java: Option<String>| RunningGame {
		instance_id: id.clone(),
		state: ProcessState::Starting,
		pid: None,
		account: Some(account.clone()),
		started_at: started_at.clone(),
		recovered: false,
		java,
	};
	let mut account = account;
	l.games.set_running(starting(&account, None));
	let mut event = ProcessEvent::new(&id, ProcessState::Starting);
	event.account = Some(account.clone());
	events.process(event);

	let result = async {
		let creds = credentials().await?;
		// Ник мог обновиться вместе с токеном: ещё одно `starting` с тем же аккаунтом.
		let who = GameAccount::of(&creds);
		if who.id == key && who != account {
			account = who;
			l.games.set_running(starting(&account, None));
			let mut event = ProcessEvent::new(&id, ProcessState::Starting);
			event.account = Some(account.clone());
			events.process(event);
		}
		let plan = prepare(&l, &instance, &creds, world.as_deref(), &kill).await?;
		if plan.font_vulnerable && l.settings.get().protect_server_packs {
			guard_server_packs(&id, &plan.game_dir, events.as_ref()).await;
		}
		// Java выбрана: с этой минуты её не обновляем (`java_in_use`), хотя процесса ещё нет.
		l.games
			.set_running(starting(&account, Some(plan.java.path.clone())));
		log::info!(
			"запуск {id}: Minecraft {} {} {:?}, Java {} ({}), аккаунт {} ({})",
			instance.game_version,
			instance.loader.kind.as_str(),
			instance.loader.version,
			plan.java.version,
			plan.java.path,
			creds.username,
			creds.user_type,
		);
		log::debug!("запуск {id}: аргументы {:?}", plan.masked);
		// Остановили, пока шла подготовка, — процесс не запускаем.
		if kill.is_cancelled() {
			return Err(AppError {
				message: "Запуск отменён".to_owned(),
				..AppError::new(ErrorCode::Cancelled)
			});
		}
		let tag = l.games.copy_tag(&id, &account);
		let child = spawn(&plan, &l.layout.instance_dir(&id), tag.as_deref())?;
		Ok::<_, AppError>((plan, child, tag))
	}
	.await;

	let (plan, child, tag) = match result {
		Ok(ok) => ok,
		Err(err) => {
			log::warn!(
				"запуск {id}: {:?} {}",
				err.code,
				err.details.as_deref().unwrap_or("")
			);
			l.instances.end_run(&id, &key);
			l.games.clear_running(&id, &key);
			let mut event = ProcessEvent::new(&id, ProcessState::Exited);
			event.account = Some(account);
			event.error = Some(err.clone());
			events.process(event);
			return Err(err);
		}
	};
	let started = Instant::now();
	let since = chrono::Utc::now();
	let pid = child.id();
	log::info!("запуск {id}: процесс {pid:?}");
	let branding = pid.and_then(|pid| brand_window(&l, &instance, &account.username, pid));

	let buffer = l.games.new_log(&id, &key);
	let output = open_output_log(&plan.game_dir, tag.as_deref());
	if let Err(err) = l
		.instances
		.modify(&id, |i| {
			i.last_played_at = Some(now_iso());
			Ok(())
		})
		.await
	{
		log::warn!("запуск {id}: не удалось записать время запуска: {err}");
	}
	events.changed(l.instances.list().await);

	let game = RunningGame {
		instance_id: id.clone(),
		state: ProcessState::Running,
		pid,
		account: Some(account.clone()),
		started_at: started_at.clone(),
		recovered: false,
		java: Some(plan.java.path.clone()),
	};
	l.games.set_running(game.clone());
	if let Some(pid) = pid
		&& let Some(created) = tree::created(pid)
	{
		l.games.file.add(running::Record {
			instance_id: id.clone(),
			pid,
			created,
			started_at,
			java: Some(plan.java.path.clone()),
			account: Some(account.clone()),
		});
	}
	l.games.session_begin(&id, since);
	l.instances.run_started(&id, &key);
	let mut event = ProcessEvent::new(&id, ProcessState::Running);
	event.pid = pid;
	event.account = Some(account.clone());
	events.process(event);

	tokio::spawn(watch(Watch {
		l,
		id,
		child,
		kill,
		events,
		buffer,
		output,
		started,
		account: Some(account),
		branding,
	}));
	Ok(game)
}

/// Windows: заголовок и значок окна игры по сборке, пока идёт копия. Выключено настройкой — ничего.
fn brand_window(l: &Launcher, instance: &Instance, nick: &str, pid: u32) -> Option<window::Guard> {
	if !l.settings.get().game_window_branding {
		return None;
	}
	window::start(
		pid,
		window::Branding {
			title: window::title(&instance.name, nick),
			icon: window::icon_input(&l.layout, instance),
		},
	)
}

/// Предел строки вывода: без него бинарный мусор без переводов строки съел бы память.
const MAX_LINE_BYTES: usize = 32 * 1024;

/// Строка вывода без перевода строки в конце; обрезанная помечается многоточием.
fn finish_line(buf: &mut Vec<u8>, truncated: bool) -> String {
	while matches!(buf.last(), Some(b'\n' | b'\r')) {
		buf.pop();
	}
	let mut line = String::from_utf8_lossy(buf).into_owned();
	if truncated {
		line.push('…');
	}
	buf.clear();
	line
}

async fn read_stream<R: AsyncRead + Unpin>(
	reader: R,
	stream: Stream,
	tx: mpsc::Sender<(String, Stream)>,
) {
	let mut reader = BufReader::new(reader);
	let mut buf = Vec::new();
	let mut truncated = false;
	loop {
		let chunk = match reader.fill_buf().await {
			Ok(chunk) => chunk,
			Err(err) => {
				log::warn!("чтение вывода игры: {err}");
				break;
			}
		};
		if chunk.is_empty() {
			if !buf.is_empty() || truncated {
				let _ = tx.send((finish_line(&mut buf, truncated), stream)).await;
			}
			break;
		}
		let newline = chunk.iter().position(|&b| b == b'\n');
		let part = &chunk[..newline.unwrap_or(chunk.len())];
		let room = MAX_LINE_BYTES.saturating_sub(buf.len());
		if part.len() > room {
			truncated = true;
		}
		buf.extend_from_slice(&part[..part.len().min(room)]);
		let used = newline.map_or(chunk.len(), |i| i + 1);
		reader.consume(used);
		if newline.is_some() {
			let line = finish_line(&mut buf, truncated);
			truncated = false;
			if tx.send((line, stream)).await.is_err() {
				break;
			}
		}
	}
}

/// Принятые строки: в файл, в буфер, в очередь на отправку.
struct Sink {
	buffer: Arc<Mutex<Buffer>>,
	output: Option<std::io::BufWriter<std::fs::File>>,
	pending: Vec<LogLine>,
}

impl Sink {
	fn accept(&mut self, lines: Vec<LogLine>) {
		if lines.is_empty() {
			return;
		}
		if let Some(file) = self.output.as_mut() {
			let written = lines
				.iter()
				.try_for_each(|line| writeln!(file, "{}", line.format()));
			if let Err(err) = written {
				log::warn!("запись лога вывода игры: {err}");
				self.output = None;
			}
		}
		if let Ok(mut buffer) = self.buffer.lock() {
			for line in &lines {
				buffer.push(line.clone());
			}
		}
		self.pending.extend(lines);
	}

	fn flush(&mut self, id: &str, account_id: &str, events: &dyn GameEvents) {
		if let Some(file) = self.output.as_mut() {
			let _ = file.flush();
		}
		if !self.pending.is_empty() {
			events.log(LogBatch {
				instance_id: id.to_owned(),
				account_id: account_id.to_owned(),
				lines: std::mem::take(&mut self.pending),
			});
		}
	}
}

/// Собирает строки вывода и отправляет их пачками не чаще [`LOG_FLUSH`].
async fn collect(
	id: String,
	account_id: String,
	mut rx: mpsc::Receiver<(String, Stream)>,
	mut sink: Sink,
	events: Arc<dyn GameEvents>,
) {
	let mut parser = Parser::default();
	let mut tick = tokio::time::interval(LOG_FLUSH);
	tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
	loop {
		tokio::select! {
			message = rx.recv() => match message {
				Some((line, stream)) => sink.accept(parser.push(line, stream)),
				None => break,
			},
			_ = tick.tick() => sink.flush(&id, &account_id, events.as_ref()),
		}
	}
	sink.accept(parser.finish());
	sink.flush(&id, &account_id, events.as_ref());
}

struct Watch {
	l: Arc<Launcher>,
	id: String,
	child: Child,
	kill: CancellationToken,
	events: Arc<dyn GameEvents>,
	buffer: Arc<Mutex<Buffer>>,
	output: Option<std::io::BufWriter<std::fs::File>>,
	started: Instant,
	account: Option<GameAccount>,
	branding: Option<window::Guard>,
}

/// Следит за процессом: лог, остановка, выход. После выхода — время игры и события.
async fn watch(w: Watch) {
	let Watch {
		l,
		id,
		mut child,
		kill,
		events,
		buffer,
		output,
		started,
		account,
		branding,
	} = w;
	let (tx, rx) = mpsc::channel(1024);
	if let Some(stdout) = child.stdout.take() {
		tokio::spawn(read_stream(stdout, Stream::Stdout, tx.clone()));
	}
	if let Some(stderr) = child.stderr.take() {
		tokio::spawn(read_stream(stderr, Stream::Stderr, tx.clone()));
	}
	drop(tx);
	let sink = Sink {
		buffer,
		output,
		pending: Vec::new(),
	};
	let account_id = account_id_of(account.as_ref()).to_owned();
	let mut collector = tokio::spawn(collect(id.clone(), account_id, rx, sink, events.clone()));

	let mut killed = false;
	let status = loop {
		tokio::select! {
			status = child.wait() => break status,
			_ = kill.cancelled(), if !killed => {
				killed = true;
				log::info!("игра {id}: остановка");
				// Сначала потомки: запущенный процесс может быть заглушкой, а игра — её дочерним процессом.
				if let Some(pid) = child.id() {
					let stopped = tokio::task::spawn_blocking(move || tree::kill_descendants(pid))
						.await
						.unwrap_or(0);
					if stopped > 0 {
						log::info!("игра {id}: остановлено дочерних процессов: {stopped}");
					}
				}
				if let Err(err) = child.start_kill() {
					log::warn!("игра {id}: не удалось остановить: {err}");
				}
			}
		}
	};
	drop(branding);
	if tokio::time::timeout(OUTPUT_DRAIN, &mut collector)
		.await
		.is_err()
	{
		log::warn!("игра {id}: вывод не закрылся за {OUTPUT_DRAIN:?}");
	}

	let duration = started.elapsed().as_secs();
	let exit_code = match &status {
		Ok(status) => status.code(),
		Err(err) => {
			log::warn!("игра {id}: не удалось дождаться процесса: {err}");
			None
		}
	};
	finish(
		&l,
		&id,
		events.as_ref(),
		exit_code,
		killed,
		duration,
		account,
	)
	.await;
}

/// После выхода копии игры: время игры, копия свободна, события. Время игры прибавляется,
/// когда уходит последняя копия сборки, — за весь общий отрезок, а не по сумме копий.
async fn finish(
	l: &Launcher,
	id: &str,
	events: &dyn GameEvents,
	exit_code: Option<i32>,
	killed: bool,
	duration: u64,
	account: Option<GameAccount>,
) {
	let crashed = !killed && exit_code != Some(0);
	let key = account_id_of(account.as_ref()).to_owned();
	log::info!(
		"игра {id} ({key}): выход с кодом {exit_code:?} через {duration} с, остановлена из лаунчера: {killed}"
	);

	let played = l.games.session_end(id, chrono::Utc::now());
	if let Err(err) = l
		.instances
		.modify(id, |i| {
			if let Some(played) = played {
				i.playtime = i.playtime.saturating_add(played);
			}
			i.last_played_at = Some(now_iso());
			Ok(())
		})
		.await
	{
		log::warn!("игра {id}: не удалось записать время игры: {err}");
	}
	l.games.file.remove(id, &key);
	l.instances.end_run(id, &key);
	l.games.clear_running(id, &key);
	events.changed(l.instances.list().await);
	let mut event = ProcessEvent::new(id, ProcessState::Exited);
	event.exit_code = exit_code;
	event.crashed = Some(crashed);
	event.killed = Some(killed);
	event.duration_secs = Some(duration);
	event.account = account;
	events.process(event);
}

/// Как часто проверять игру, запущенную прошлым экземпляром лаунчера.
const RECOVERED_POLL: Duration = Duration::from_secs(2);

/// Секунды от начала запуска (ISO 8601) до сейчас.
fn seconds_since(started_at: &str) -> u64 {
	chrono::DateTime::parse_from_rfc3339(started_at)
		.map(|t| {
			(chrono::Utc::now() - t.with_timezone(&chrono::Utc))
				.num_seconds()
				.max(0) as u64
		})
		.unwrap_or(0)
}

/// Начало игры из `running.json`; не разобралось — сейчас.
fn parse_started(started_at: &str) -> chrono::DateTime<chrono::Utc> {
	chrono::DateTime::parse_from_rfc3339(started_at)
		.map(|t| t.with_timezone(&chrono::Utc))
		.unwrap_or_else(|_| chrono::Utc::now())
}

/// Копии игр из `running.json`, пережившие прошлый экземпляр лаунчера: снова считаются запущенными,
/// за ними следим по PID. Мёртвые записи убираются. Возвращает число найденных копий.
pub async fn recover(l: &Arc<Launcher>, events: Arc<dyn GameEvents>) -> usize {
	let mut alive: Vec<(running::Record, tree::Watched, CancellationToken)> = Vec::new();
	for record in l.games.file.load() {
		if alive.iter().any(|(r, ..)| {
			r.instance_id == record.instance_id && r.account_id() == record.account_id()
		}) {
			continue;
		}
		let Some(watched) = tree::Watched::open(record.pid, record.created) else {
			log::info!(
				"игра {} (процесс {}) уже закрыта",
				record.instance_id,
				record.pid
			);
			continue;
		};
		if l.instances.get(&record.instance_id).await.is_err() {
			continue;
		}
		let Ok(kill) = l
			.instances
			.begin_run(&record.instance_id, record.account_id())
		else {
			continue;
		};
		l.instances
			.run_started(&record.instance_id, record.account_id());
		log::info!(
			"игра {} (процесс {}) идёт с прошлого запуска лаунчера",
			record.instance_id,
			record.pid
		);
		l.games.set_running(RunningGame {
			instance_id: record.instance_id.clone(),
			state: ProcessState::Running,
			pid: Some(record.pid),
			account: record.account.clone(),
			started_at: record.started_at.clone(),
			recovered: true,
			java: record.java.clone(),
		});
		l.games
			.session_begin(&record.instance_id, parse_started(&record.started_at));
		alive.push((record, watched, kill));
	}
	l.games
		.file
		.replace(alive.iter().map(|(r, ..)| r.clone()).collect());
	let count = alive.len();
	for (record, watched, kill) in alive {
		tokio::spawn(watch_recovered(
			l.clone(),
			record,
			Arc::new(watched),
			kill,
			events.clone(),
		));
	}
	count
}

async fn watch_recovered(
	l: Arc<Launcher>,
	record: running::Record,
	watched: Arc<tree::Watched>,
	kill: CancellationToken,
	events: Arc<dyn GameEvents>,
) {
	let id = record.instance_id;
	let branding = match l.instances.get(&id).await {
		Ok(instance) => {
			let nick = record.account.as_ref().map_or("", |a| a.username.as_str());
			brand_window(&l, &instance, nick, record.pid)
		}
		Err(_) => None,
	};
	let mut killed = false;
	let exit_code = loop {
		if let Some(code) = watched.exit_code() {
			break code;
		}
		tokio::select! {
			_ = tokio::time::sleep(RECOVERED_POLL) => {}
			_ = kill.cancelled(), if !killed => {
				killed = true;
				log::info!("игра {id}: остановка (процесс {})", record.pid);
				let w = watched.clone();
				let _ = tokio::task::spawn_blocking(move || w.kill()).await;
			}
		}
	};
	drop(branding);
	let duration = seconds_since(&record.started_at);
	finish(
		&l,
		&id,
		events.as_ref(),
		exit_code,
		killed,
		duration,
		record.account,
	)
	.await;
}

#[cfg(test)]
mod tests {
	use super::*;

	#[tokio::test]
	async fn limits_long_lines() {
		let mut input = b"first\r\n".to_vec();
		input.extend(std::iter::repeat_n(b'x', MAX_LINE_BYTES * 3));
		input.extend_from_slice(b"\nlast");
		let (tx, mut rx) = mpsc::channel(16);
		read_stream(&input[..], Stream::Stdout, tx).await;
		let mut lines = Vec::new();
		while let Some((line, _)) = rx.recv().await {
			lines.push(line);
		}
		assert_eq!(lines.len(), 3);
		assert_eq!(lines[0], "first");
		assert_eq!(lines[1].len(), MAX_LINE_BYTES + '…'.len_utf8());
		assert!(lines[1].ends_with('…'));
		assert_eq!(lines[2], "last");
	}

	#[test]
	fn picks_memory() {
		let own = Memory {
			min_mb: 1024,
			max_mb: 6144,
		};
		let default = Memory {
			min_mb: 512,
			max_mb: 3072,
		};
		assert_eq!(memory(Some(own), Some(default), 16384), own);
		assert_eq!(memory(None, Some(default), 16384), default);
		assert_eq!(
			memory(None, None, 16384),
			Memory {
				min_mb: 512,
				max_mb: 4096
			}
		);
		assert_eq!(
			memory(None, None, 0),
			Memory {
				min_mb: 512,
				max_mb: 2048
			}
		);
	}

	#[test]
	fn process_event_shape() {
		let mut event = ProcessEvent::new("abc", ProcessState::Exited);
		event.exit_code = Some(-1);
		event.crashed = Some(true);
		event.duration_secs = Some(5);
		let json = serde_json::to_value(&event).unwrap();
		assert_eq!(json["instanceId"], "abc");
		assert_eq!(json["state"], "exited");
		assert_eq!(json["exitCode"], -1);
		assert_eq!(json["crashed"], true);
		assert_eq!(json["durationSecs"], 5);
		assert!(json.get("pid").is_none());
		assert!(json.get("error").is_none());
		assert!(json.get("account").is_none());

		event.account = Some(GameAccount {
			id: "acc".into(),
			uuid: "b50ad385-829d-3141-a216-7e7d7539ba7f".into(),
			username: "Steve".into(),
			kind: AccountKind::Offline,
		});
		let json = serde_json::to_value(&event).unwrap();
		assert_eq!(
			json["account"],
			serde_json::json!({
				"id": "acc",
				"uuid": "b50ad385-829d-3141-a216-7e7d7539ba7f",
				"username": "Steve",
				"kind": "offline"
			})
		);
	}

	#[test]
	fn command_line_length() {
		let args = vec!["a".repeat(10), "b b".into()];
		assert_eq!(command_line_len("java", &args), 7 + 13 + 6);
	}

	#[derive(Default)]
	struct Recorder(Mutex<Vec<ProcessEvent>>);

	impl GameEvents for Recorder {
		fn process(&self, event: ProcessEvent) {
			self.0.lock().unwrap().push(event);
		}
		fn log(&self, _: LogBatch) {}
		fn changed(&self, _: Vec<Instance>) {}
	}

	fn steve() -> LaunchCredentials {
		LaunchCredentials {
			account_id: "acc".into(),
			kind: AccountKind::Offline,
			username: "Steve".into(),
			uuid: "b50ad385-829d-3141-a216-7e7d7539ba7f".into(),
			access_token: "0".into(),
			user_type: "legacy",
		}
	}

	/// Сборка, которая считается установленной, но с Java по несуществующему пути:
	/// подготовка гарантированно падает и ничего не запускает.
	async fn broken_instance(l: &Launcher, root: &Path) -> String {
		let loader = crate::instances::Loader {
			kind: crate::meta::LoaderKind::Vanilla,
			version: None,
		};
		let instance = l
			.instances
			.create("test", "1.20.1", loader, None, None)
			.await
			.unwrap();
		let java = root.join("no-java").join("javaw.exe");
		l.instances
			.modify(&instance.id, |i| {
				i.install_state = InstallState::Installed;
				i.installed = Some(crate::instances::Installed {
					version_id: "1.20.1".into(),
					java_major: 17,
				});
				i.java_path = Some(java.to_string_lossy().into_owned());
				Ok(())
			})
			.await
			.unwrap();
		instance.id
	}

	fn launch_as(
		l: &Arc<Launcher>,
		id: &str,
		creds: LaunchCredentials,
		events: Arc<Recorder>,
	) -> impl Future<Output = Result<RunningGame, AppError>> {
		let account = GameAccount::of(&creds);
		launch(
			l.clone(),
			id.to_owned(),
			account,
			None,
			events,
			move || async move { Ok(creds) },
		)
	}

	fn alex() -> LaunchCredentials {
		LaunchCredentials {
			account_id: "acc2".into(),
			username: "Alex".into(),
			uuid: "6ab43178-89fd-3905-9d40-2d4f1b2c1c74".into(),
			..steve()
		}
	}

	#[tokio::test]
	async fn prepare_failure_reports_account() {
		let dir = tempfile::tempdir().unwrap();
		let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
		let id = broken_instance(&l, dir.path()).await;
		let recorder = Arc::new(Recorder::default());

		let err = launch_as(&l, &id, steve(), recorder.clone())
			.await
			.unwrap_err();

		let who = GameAccount::of(&steve());
		let events = recorder.0.lock().unwrap();
		let states: Vec<_> = events.iter().map(|e| e.state).collect();
		assert_eq!(states, [ProcessState::Starting, ProcessState::Exited]);
		// Аккаунт известен уже в первом `starting`.
		assert_eq!(events[0].account.as_ref(), Some(&who));
		assert_eq!(events[1].account.as_ref(), Some(&who));
		assert_eq!(events[1].error.as_ref().map(|e| e.code), Some(err.code));
		assert_ne!(err.code, ErrorCode::NoAccount);
		// Сборка свободна, в запущенных её нет.
		assert!(!l.instances.is_running(&id));
		assert!(l.games.running().is_empty());
	}

	#[tokio::test]
	async fn credential_failure_reports_account() {
		let dir = tempfile::tempdir().unwrap();
		let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
		let id = broken_instance(&l, dir.path()).await;
		let who = GameAccount::of(&steve());

		for code in [ErrorCode::NoAccount, ErrorCode::NeedsRelogin] {
			let recorder = Arc::new(Recorder::default());
			let err = launch(
				l.clone(),
				id.clone(),
				who.clone(),
				None,
				recorder.clone(),
				|| async move { Err(AppError::new(code)) },
			)
			.await
			.unwrap_err();
			assert_eq!(err.code, code);

			let events = recorder.0.lock().unwrap();
			let states: Vec<_> = events.iter().map(|e| e.state).collect();
			assert_eq!(states, [ProcessState::Starting, ProcessState::Exited]);
			assert_eq!(events[0].account.as_ref(), Some(&who));
			assert_eq!(events[1].account.as_ref(), Some(&who));
			assert_eq!(events[1].error.as_ref().map(|e| e.code), Some(code));
			assert!(!l.instances.is_running(&id));
		}
	}

	/// Ник обновился вместе с токеном: ещё одно `starting` с тем же аккаунтом.
	#[tokio::test]
	async fn renamed_account_repeats_starting() {
		let dir = tempfile::tempdir().unwrap();
		let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
		let id = broken_instance(&l, dir.path()).await;
		let recorder = Arc::new(Recorder::default());
		let old = GameAccount {
			username: "OldNick".into(),
			..GameAccount::of(&steve())
		};
		launch(
			l.clone(),
			id,
			old.clone(),
			None,
			recorder.clone(),
			|| async { Ok(steve()) },
		)
		.await
		.unwrap_err();
		let events = recorder.0.lock().unwrap();
		let accounts: Vec<_> = events
			.iter()
			.map(|e| (e.state, e.account.as_ref().unwrap().username.as_str()))
			.collect();
		assert_eq!(
			accounts,
			[
				(ProcessState::Starting, "OldNick"),
				(ProcessState::Starting, "Steve"),
				(ProcessState::Exited, "Steve")
			]
		);
	}

	/// Копии одной сборки: вторая ждёт, пока первая запустит процесс; тот же аккаунт дважды — нельзя;
	/// неудачная копия не трогает идущую.
	#[tokio::test]
	async fn copies_of_one_instance() {
		let dir = tempfile::tempdir().unwrap();
		let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
		let id = broken_instance(&l, dir.path()).await;

		// Первая копия (Alex) ещё запускается.
		let alex_kill = l.instances.begin_run(&id, "acc2").unwrap();
		let recorder = Arc::new(Recorder::default());
		let err = launch_as(&l, &id, steve(), recorder.clone())
			.await
			.unwrap_err();
		assert_eq!(err.code, ErrorCode::InstanceBusy);
		assert_eq!(err.details.as_deref(), Some("starting"));
		assert!(recorder.0.lock().unwrap().is_empty());

		// Alex запустил процесс — вторая копия (Steve) начинается, её ошибка не трогает Alex.
		l.instances.run_started(&id, "acc2");
		let err = launch_as(&l, &id, steve(), recorder.clone())
			.await
			.unwrap_err();
		assert_ne!(err.code, ErrorCode::InstanceBusy);
		{
			let events = recorder.0.lock().unwrap();
			let states: Vec<_> = events.iter().map(|e| e.state).collect();
			assert_eq!(states, [ProcessState::Starting, ProcessState::Exited]);
			assert!(
				events
					.iter()
					.all(|e| e.account.as_ref().unwrap().id == "acc")
			);
		}
		assert!(l.instances.is_running(&id));
		assert_eq!(l.instances.running_copies(), 1);

		// Alex второй раз — нельзя.
		let err = launch_as(&l, &id, alex(), Arc::new(Recorder::default()))
			.await
			.unwrap_err();
		assert_eq!(err.code, ErrorCode::AlreadyRunning);
		assert_eq!(err.details.as_deref(), Some("account"));
		// Установка и удаление заняты, пока идёт копия.
		assert_eq!(
			l.instances.begin_task(&id).unwrap_err().code,
			ErrorCode::InstanceBusy
		);

		// Остановка чужой копии не трогает Alex, своей — трогает.
		assert_eq!(l.instances.kill(&id, Some("acc")), 0);
		assert!(!alex_kill.is_cancelled());
		assert_eq!(l.instances.kill(&id, Some("acc2")), 1);
		assert!(alex_kill.is_cancelled());
		l.instances.end_run(&id, "acc2");
		assert!(!l.instances.is_running(&id));
	}

	#[test]
	fn log_per_copy() {
		let games = Games::default();
		assert!(games.log("a", None).is_empty());
		let line = |text: &str| LogLine::plain(text.into(), Stream::Stdout);
		games
			.new_log("a", "acc")
			.lock()
			.unwrap()
			.push(line("steve"));
		games
			.new_log("a", "acc2")
			.lock()
			.unwrap()
			.push(line("alex"));
		assert_eq!(games.log("a", Some("acc"))[0].text, "steve");
		assert_eq!(games.log("a", Some("acc2"))[0].text, "alex");
		// Без аккаунта — последняя запущенная копия.
		assert_eq!(games.log("a", None)[0].text, "alex");
		assert!(games.log("a", Some("other")).is_empty());
		games.forget("a");
		assert!(games.log("a", Some("acc")).is_empty());
		assert!(games.log("a", None).is_empty());
	}

	#[test]
	fn playtime_is_union_of_copies() {
		let games = Games::default();
		let t0 = chrono::Utc::now();
		let at = |s: i64| t0 + chrono::Duration::seconds(s);
		// Две копии по 60 с, перекрытие 30 с: 90 с, а не 120.
		games.session_begin("a", at(0));
		games.session_begin("a", at(30));
		assert_eq!(games.session_end("a", at(60)), None);
		assert_eq!(games.session_end("a", at(90)), Some(90));
		// Новая игра после — свой отрезок.
		games.session_begin("a", at(200));
		assert_eq!(games.session_end("a", at(210)), Some(10));
		// Копия, начавшаяся раньше (восстановленная), растягивает отрезок назад.
		games.session_begin("b", at(100));
		games.session_begin("b", at(40));
		assert_eq!(games.session_end("b", at(110)), None);
		assert_eq!(games.session_end("b", at(120)), Some(80));
		assert_eq!(games.session_end("b", at(130)), None);
	}

	#[test]
	fn copy_files_are_tagged() {
		let games = Games::default();
		let steve = GameAccount::of(&steve());
		let alex = GameAccount::of(&alex());
		let game = |account: &GameAccount| RunningGame {
			instance_id: "a".into(),
			state: ProcessState::Running,
			pid: None,
			account: Some(account.clone()),
			started_at: now_iso(),
			recovered: false,
			java: None,
		};
		// Единственная копия — прежние имена.
		games.set_running(game(&steve));
		assert_eq!(games.copy_tag("a", &steve), None);
		assert_eq!(tagged(OUTPUT_LOG_STEM, None, "log"), "launcher-output.log");
		assert_eq!(tagged(ARGFILE, None, "txt"), "launch-args.txt");
		// Вторая — по нику.
		assert_eq!(games.copy_tag("a", &alex).as_deref(), Some("Alex"));
		assert_eq!(
			tagged(OUTPUT_LOG_STEM, Some("Alex"), "prev.log"),
			"launcher-output-Alex.prev.log"
		);
		// Тот же ник у другой копии — с началом id аккаунта.
		let twin = GameAccount {
			id: "f00d-cafe-1234".into(),
			..steve.clone()
		};
		assert_eq!(
			games.copy_tag("a", &twin).as_deref(),
			Some("Steve-f00dcafe")
		);
		// Другая сборка не мешает.
		assert_eq!(games.copy_tag("b", &alex), None);
		games.clear_running("a", "acc");
		assert_eq!(games.copy_tag("a", &alex), None);
	}

	#[cfg(windows)]
	async fn wait_until(done: impl Fn() -> bool) {
		let deadline = Instant::now() + Duration::from_secs(15);
		while !done() && Instant::now() < deadline {
			tokio::time::sleep(Duration::from_millis(100)).await;
		}
	}

	/// Копии, пережившие лаунчер: находятся по `running.json`, останавливаются по одной деревом,
	/// после выхода последней пишется время игры (объединение) и убираются записи.
	#[cfg(windows)]
	#[tokio::test(flavor = "multi_thread")]
	async fn recovers_running_game() {
		use std::process::Command as StdCommand;

		let dir = tempfile::tempdir().unwrap();
		let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
		let loader = crate::instances::Loader {
			kind: crate::meta::LoaderKind::Vanilla,
			version: None,
		};
		let id = l
			.instances
			.create("test", "1.20.1", loader.clone(), None, None)
			.await
			.unwrap()
			.id;
		let gone = l
			.instances
			.create("gone", "1.20.1", loader, None, None)
			.await
			.unwrap()
			.id;

		let spawn_ping = || {
			StdCommand::new("cmd")
				.args(["/d", "/c", "ping -n 60 127.0.0.1"])
				.stdin(Stdio::null())
				.stdout(Stdio::null())
				.stderr(Stdio::null())
				.spawn()
				.unwrap()
		};
		let mut first = spawn_ping();
		let mut second = spawn_ping();
		let ago = |secs: i64| {
			(chrono::Utc::now() - chrono::Duration::seconds(secs))
				.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
		};
		let record =
			|instance_id: &str, pid: u32, created: u64, started: i64, creds: LaunchCredentials| {
				running::Record {
					instance_id: instance_id.into(),
					pid,
					created,
					started_at: ago(started),
					java: Some(r"C:\Data\java\java-runtime-delta\bin\javaw.exe".into()),
					account: Some(GameAccount::of(&creds)),
				}
			};
		let created_first = tree::created(first.id()).unwrap();
		let created_second = tree::created(second.id()).unwrap();
		// Третья запись — тот же PID с другим временем создания: это уже не наша игра.
		running::RunningFile::new(Some(l.layout.running_file())).replace(vec![
			record(&id, first.id(), created_first, 90, steve()),
			record(&id, second.id(), created_second, 60, alex()),
			record(&gone, first.id(), created_first + 1, 90, steve()),
		]);

		let recorder = Arc::new(Recorder::default());
		assert_eq!(recover(&l, recorder.clone()).await, 2);
		let games = l.games.running();
		assert_eq!(games.len(), 2);
		assert!(games.iter().all(|g| g.recovered && g.instance_id == id));
		// По порядку запуска: Steve раньше.
		assert_eq!(games[0].account.as_ref().unwrap().username, "Steve");
		assert_eq!(games[1].account.as_ref().unwrap().username, "Alex");
		let json = serde_json::to_value(&games[0]).unwrap();
		assert_eq!(json["recovered"], true);
		assert!(json.get("java").is_none());
		assert!(l.instances.is_running(&id));
		assert!(!l.instances.is_running(&gone));
		assert_eq!(l.instances.running_copies(), 2);
		assert_eq!(
			l.instances.begin_run(&id, "acc").unwrap_err().code,
			ErrorCode::AlreadyRunning
		);
		assert!(
			l.games
				.java_in_use(Path::new(r"c:\data\java\java-runtime-delta"))
		);
		assert!(!l.games.java_in_use(Path::new(r"C:\Data\java\java-runtime")));
		assert_eq!(l.games.file.load().len(), 2);

		// Остановка одной копии: вторая идёт, время игры ещё не записано.
		assert_eq!(l.instances.kill(&id, Some("acc")), 1);
		wait_until(|| l.instances.running_copies() < 2).await;
		assert_eq!(l.instances.running_copies(), 1);
		assert!(l.instances.is_running(&id));
		assert_eq!(l.games.running().len(), 1);
		assert_eq!(l.games.file.load().len(), 1);
		assert_eq!(l.games.file.load()[0].account_id(), "acc2");
		assert_eq!(l.instances.get(&id).await.unwrap().playtime, 0);
		let _ = first.wait();
		{
			let events = recorder.0.lock().unwrap();
			let exited = events.last().unwrap();
			assert_eq!(exited.state, ProcessState::Exited);
			assert_eq!(exited.killed, Some(true));
			assert_eq!(exited.account.as_ref().unwrap().id, "acc");
			assert!(exited.duration_secs.unwrap() >= 90);
		}

		// Без аккаунта — все оставшиеся копии.
		assert_eq!(l.instances.kill(&id, None), 1);
		wait_until(|| !l.instances.is_running(&id)).await;
		assert!(!l.instances.is_running(&id));
		assert!(l.games.running().is_empty());
		assert!(!l.layout.running_file().exists());
		let _ = second.wait();
		{
			let events = recorder.0.lock().unwrap();
			let exited = events.last().unwrap();
			assert_eq!(exited.account.as_ref().unwrap().id, "acc2");
			assert_eq!(exited.crashed, Some(false));
			assert!(exited.duration_secs.unwrap() >= 60);
		}
		// Отрезки 90 и 60 с перекрываются: время игры — около 90 с, не 150.
		let instance = l.instances.get(&id).await.unwrap();
		assert!(
			(90..140).contains(&instance.playtime),
			"{}",
			instance.playtime
		);
		assert!(instance.last_played_at.is_some());
	}

	#[test]
	fn seconds_since_start() {
		let t = (chrono::Utc::now() - chrono::Duration::seconds(30))
			.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
		assert!((29..=31).contains(&seconds_since(&t)));
		assert_eq!(seconds_since("not a date"), 0);
		let future = (chrono::Utc::now() + chrono::Duration::seconds(30))
			.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
		assert_eq!(seconds_since(&future), 0);
	}
}
