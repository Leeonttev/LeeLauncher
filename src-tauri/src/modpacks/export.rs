//! Экспорт в `.mrpack`: известное Modrinth — ссылками, остальное — в `overrides/`.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use super::launchers::{self, Category};
use super::mrpack::{self, Env, IndexFile};
use super::tmp_log::TmpLog;
use crate::content::installed;
use crate::content::{ContentVersion, FileKey, Side, SourceKind};
use crate::download::Progress;
use crate::downloads::FailedFile;
use crate::error::{AppError, ErrorCode};
use crate::instances::Instance;
use crate::launcher::Launcher;
use crate::meta::LoaderKind;

/// Опознание файлов и стороны проектов в каталоге — не дольше этого.
const CATALOG_TIMEOUT: Duration = Duration::from_secs(20);
/// Ссылки — только на CDN Modrinth.
const LINK_HOSTS: [&str; 1] = ["cdn.modrinth.com"];

/// Что экспортировать. У переноса из других лаунчеров свой набор ([`Category`]): там
/// неизвестное — настройки, а здесь отдельно, чтобы личное не ушло в модпак незаметно.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportCategory {
	Mods,
	/// Известные папки настроек ([`CONFIG_DIRS`]) и `options.<мод>.txt`.
	Config,
	Saves,
	Resourcepacks,
	Shaderpacks,
	Screenshots,
	Options,
	Servers,
	/// Всё остальное в корне папки игры.
	Other,
}

impl ExportCategory {
	pub const ALL: [Self; 9] = [
		Self::Mods,
		Self::Config,
		Self::Saves,
		Self::Resourcepacks,
		Self::Shaderpacks,
		Self::Screenshots,
		Self::Options,
		Self::Servers,
		Self::Other,
	];
}

/// Что отмечено по умолчанию (миры, скриншоты, серверы и неизвестное — личное).
pub const DEFAULT_INCLUDE: [ExportCategory; 5] = [
	ExportCategory::Mods,
	ExportCategory::Config,
	ExportCategory::Resourcepacks,
	ExportCategory::Shaderpacks,
	ExportCategory::Options,
];

/// Папки в корне игры, где моды держат настройки и данные сборки.
const CONFIG_DIRS: [&str; 12] = [
	"config",
	"defaultconfigs",
	"kubejs",
	"scripts",
	"groovy",
	"datapacks",
	"openloader",
	"global_packs",
	"global_data_packs",
	"global_resource_packs",
	"moonlight-global-datapacks",
	"patchouli_books",
];

/// Что выбрал человек.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportOptions {
	pub name: String,
	pub version: String,
	pub summary: Option<String>,
	pub include: Vec<ExportCategory>,
	/// Выключенные файлы (`*.disabled`) выбранных категорий кладутся в `overrides/` как есть.
	pub include_disabled: bool,
}

impl ExportOptions {
	/// Обрезает пробелы и проверяет поля.
	pub fn normalized(mut self) -> Result<Self, AppError> {
		self.name = self.name.trim().to_owned();
		self.version = self.version.trim().to_owned();
		self.summary = self
			.summary
			.map(|s| s.trim().to_owned())
			.filter(|s| !s.is_empty());
		let bad = |text: &str, max: usize| {
			text.is_empty() || text.chars().count() > max || text.chars().any(char::is_control)
		};
		if bad(&self.name, 64) {
			return Err(AppError::coded(ErrorCode::InvalidName, "name"));
		}
		if bad(&self.version, 32) {
			return Err(AppError::coded(ErrorCode::InvalidValue, "version"));
		}
		if let Some(summary) = &self.summary
			&& (summary.chars().count() > 256
				|| summary.chars().any(|c| c.is_control() && c != '\n'))
		{
			return Err(AppError::coded(ErrorCode::InvalidValue, "summary"));
		}
		self.include.sort();
		self.include.dedup();
		Ok(self)
	}
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInfo {
	pub category: ExportCategory,
	/// Включённые, войдут файлами в `overrides/`.
	pub files: usize,
	pub bytes: u64,
	/// Войдут ссылками на Modrinth (скачаются при установке).
	pub linked: usize,
	pub linked_bytes: u64,
	/// Выключенные: войдут, только если выбраны и категория, и выключенные файлы.
	pub disabled: usize,
	pub disabled_bytes: u64,
}

/// Контент, который войдёт файлом, а не ссылкой.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedFile {
	/// Путь от папки игры (`mods/x.jar`).
	pub path: String,
	pub size: u64,
	/// Откуда файл (`curseforge`); `null` — добавлен вручную.
	pub source: Option<SourceKind>,
}

/// Что войдёт в `.mrpack` (`instance_export_preview`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPreview {
	/// Только непустые категории.
	pub categories: Vec<CategoryInfo>,
	pub default_include: Vec<ExportCategory>,
	/// Контент (моды, паки, шейдеры), которого нет на Modrinth: войдёт файлами.
	pub embedded: Vec<EmbeddedFile>,
	/// Выключенные файлы всех категорий: по умолчанию не входят.
	pub disabled: usize,
	pub disabled_bytes: u64,
	/// Modrinth не ответил: всё войдёт файлами.
	pub offline: bool,
}

pub fn sha512_file(path: &Path) -> std::io::Result<String> {
	use sha2::Digest;
	let mut file = std::fs::File::open(path)?;
	let mut hasher = sha2::Sha512::new();
	let mut buf = vec![0u8; 256 * 1024];
	loop {
		let n = file.read(&mut buf)?;
		if n == 0 {
			break;
		}
		hasher.update(&buf[..n]);
	}
	Ok(crate::download::to_hex(&hasher.finalize()))
}

fn dependency_key(kind: LoaderKind) -> Option<&'static str> {
	match kind {
		LoaderKind::Vanilla => None,
		LoaderKind::Fabric => Some("fabric-loader"),
		LoaderKind::Quilt => Some("quilt-loader"),
		LoaderKind::Forge => Some("forge"),
		LoaderKind::Neoforge => Some("neoforge"),
	}
}

fn side_name(side: Side) -> Option<&'static str> {
	match side {
		Side::Required => Some("required"),
		Side::Optional => Some("optional"),
		Side::Unsupported => Some("unsupported"),
		Side::Unknown => None,
	}
}

/// `minecraft` + загрузчик. Версия Forge/NeoForge — без префикса версии игры (`1.20.1-47.2.0` → `47.2.0`).
fn dependencies(instance: &Instance) -> Result<BTreeMap<String, String>, AppError> {
	let mut deps = BTreeMap::new();
	deps.insert("minecraft".to_owned(), instance.game_version.clone());
	if let Some(key) = dependency_key(instance.loader.kind) {
		let version = instance
			.loader
			.version
			.as_deref()
			.ok_or_else(|| AppError::coded(ErrorCode::NotInstalled, instance.id.clone()))?;
		deps.insert(
			key.to_owned(),
			super::loader_version(&instance.game_version, version)?,
		);
	}
	Ok(deps)
}

/// Служебное на любой глубине: временные файлы, копии, замки, логи.
fn is_junk_name(name: &str, dir: bool) -> bool {
	let lower = name.to_ascii_lowercase();
	if lower.starts_with(crate::instances::CONTENT_TMP_PREFIX) || lower.starts_with(".world-tmp-") {
		return true;
	}
	if dir {
		return false;
	}
	lower.ends_with(".tmp")
		|| lower.contains(".part-")
		|| lower.ends_with(mrpack::PACK_TMP_SUFFIX)
		|| lower.ends_with(".import-tmp")
		|| lower.contains(".bak-")
		|| lower.ends_with(".log")
		|| matches!(
			lower.as_str(),
			"session.lock" | "desktop.ini" | "thumbs.db" | ".ds_store"
		)
}

/// Служебное лаунчера и личное в корне папки игры (сверх того, что отсекает [`launchers::category_of`]).
fn is_junk_top(name: &str, dir: bool) -> bool {
	let lower = name.to_ascii_lowercase();
	if dir {
		return lower == "cover"
			|| ["-cache", "_cache", ".cache", "-backup", "_backup"]
				.iter()
				.any(|end| lower.ends_with(end));
	}
	lower.ends_with(".bak")
		|| (lower.starts_with("launch-args") && lower.ends_with(".txt"))
		|| lower.starts_with("launcher-output")
		|| matches!(
			lower.as_str(),
			"manual.json"
				| "worlds.json"
				| "servers.dat_old"
				| "usercache.json"
				| "usernamecache.json"
				| "command_history.txt"
				| "shader_dump.txt"
				| "debug-profile.json"
		)
}

/// Пометка файлов входа In-Game Account Switcher: `accounts_v1.do_not_send_to_anyone`.
const DO_NOT_SEND: &str = "do_not_send_to_anyone";

/// Папки модов с данными входа и кэши чужих серверов: в корне игры и прямо в `config/`.
fn is_private_dir(lower: &str) -> bool {
	matches!(
		lower,
		"essential" | "server-resource-packs" | ".bobby" | ".voxy" | "distant_horizons_server_data"
	)
}

/// Данные входа по имени без расширения: `.ias/`, `ias.json`, `accounts.nbt`, `.sl_password`…
fn is_login_name(lower: &str) -> bool {
	let stem = lower
		.trim_start_matches('.')
		.split('.')
		.next()
		.unwrap_or_default();
	matches!(
		stem,
		"ias"
			| "iasx"
			| "iasp"
			| "iasms"
			| "reauth"
			| "accounts"
			| "account"
			| "microsoft_accounts"
			| "alts"
			| "alt_accounts"
			| "credentials"
			| "access_token"
			| "refresh_token"
			| "sl_password"
			| "tlauncher_profiles"
			| "tlauncherprofiles"
			| "realms_persistence"
	)
}

/// Не входит никогда, даже в [`ExportCategory::Other`]: данные входа и кэши серверов.
fn is_private(rel: &str, dir: bool, category: ExportCategory) -> bool {
	let lower = rel.to_lowercase();
	if lower.contains(DO_NOT_SEND) {
		return true;
	}
	let depth = lower.split('/').count();
	let name = lower.rsplit('/').next().unwrap_or_default();
	let near_root = depth == 1 || depth == 2 && lower.starts_with("config/");
	if dir && near_root && is_private_dir(name) {
		return true;
	}
	// В данных сборки `accounts.json` — обычный файл: глава квестов, скрипт.
	let checked = match category {
		ExportCategory::Other => true,
		ExportCategory::Config => lower == "config" || lower.starts_with("config/") && depth <= 3,
		_ => false,
	};
	checked && is_login_name(name)
}

/// Категория элемента корня папки игры; служебное и личное — `None`.
fn classify(name: &str, dir: bool, category: Category) -> Option<ExportCategory> {
	if is_junk_top(name, dir) {
		return None;
	}
	let lower = name.to_ascii_lowercase();
	let category = match category {
		Category::Mods => ExportCategory::Mods,
		Category::Saves => ExportCategory::Saves,
		Category::Resourcepacks => ExportCategory::Resourcepacks,
		Category::Shaderpacks => ExportCategory::Shaderpacks,
		Category::Screenshots => ExportCategory::Screenshots,
		Category::Options => ExportCategory::Options,
		Category::Servers => ExportCategory::Servers,
		Category::Config
			if (dir && CONFIG_DIRS.contains(&lower.as_str()))
				|| (!dir && lower.starts_with("options.") && lower.ends_with(".txt")) =>
		{
			ExportCategory::Config
		}
		Category::Config => ExportCategory::Other,
	};
	Some(category)
}

/// Настройки игры, в том числе заготовки модов (`config/yosbr/options.txt`).
fn is_game_options(rel: &str) -> bool {
	rel.rsplit('/')
		.next()
		.is_some_and(|n| n.eq_ignore_ascii_case("options.txt"))
}

/// `options.txt` без адреса последнего сервера.
fn without_last_server(data: &[u8]) -> Vec<u8> {
	const KEY: &[u8] = b"lastServer:";
	data.split_inclusive(|b| *b == b'\n')
		.filter(|line| {
			let line = line.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(line);
			!line
				.trim_ascii_start()
				.get(..KEY.len())
				.is_some_and(|k| k.eq_ignore_ascii_case(KEY))
		})
		.flatten()
		.copied()
		.collect()
}

/// Содержимое файла так, как оно попадёт в архив.
fn open_source(game_dir: &Path, rel: &str) -> std::io::Result<Box<dyn Read>> {
	let path = game_dir.join(rel);
	if is_game_options(rel) {
		let data = without_last_server(&std::fs::read(path)?);
		return Ok(Box::new(std::io::Cursor::new(data)));
	}
	Ok(Box::new(std::fs::File::open(path)?))
}

/// Ссылка, точка повторной обработки (junction, облачный файл): не идём внутрь и не читаем.
pub(super) fn is_link(meta: &std::fs::Metadata) -> bool {
	#[cfg(windows)]
	{
		use std::os::windows::fs::MetadataExt;
		const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
		if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
			return true;
		}
	}
	meta.file_type().is_symlink()
}

/// Файл папки игры, который войдёт в архив.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
	/// Путь от папки игры через `/`.
	rel: String,
	size: u64,
	category: ExportCategory,
	/// `*.disabled`.
	disabled: bool,
}

/// Файлы выбранных категорий без служебного.
fn scan(game_dir: &Path, include: &[ExportCategory], include_disabled: bool) -> Vec<Entry> {
	let mut out = Vec::new();
	for (top, dir, category) in launchers::top_entries(game_dir) {
		let Some(category) = classify(&top, dir, category).filter(|c| include.contains(c)) else {
			continue;
		};
		let mut stack = vec![top];
		while let Some(rel) = stack.pop() {
			let path = game_dir.join(&rel);
			let Ok(meta) = std::fs::symlink_metadata(&path) else {
				continue;
			};
			if is_link(&meta) {
				continue;
			}
			let name = rel.rsplit('/').next().unwrap_or_default();
			if is_junk_name(name, meta.is_dir()) || is_private(&rel, meta.is_dir(), category) {
				continue;
			}
			if meta.is_dir() {
				match std::fs::read_dir(&path) {
					Ok(list) => {
						for e in list.flatten() {
							stack.push(format!("{rel}/{}", e.file_name().to_string_lossy()));
						}
					}
					Err(err) => log::warn!("экспорт: папка {rel} не читается: {err}"),
				}
				continue;
			}
			let disabled = name.ends_with(installed::DISABLED_SUFFIX);
			if !meta.is_file() || (disabled && !include_disabled) {
				continue;
			}
			let size = if is_game_options(&rel) {
				std::fs::read(&path).map_or(meta.len(), |d| without_last_server(&d).len() as u64)
			} else {
				meta.len()
			};
			let Some(rel) = super::check_rel_path(&rel) else {
				log::info!("экспорт: путь {rel:?} не годится для модпака, пропущен");
				continue;
			};
			out.push(Entry {
				rel,
				size,
				category,
				disabled,
			});
		}
	}
	out.sort_by(|a, b| a.rel.cmp(&b.rel));
	out
}

/// Включённый файл контента из индекса сборки.
#[derive(Debug, Clone)]
struct ContentFile {
	key: String,
	sha1: String,
	size: u64,
	source: Option<SourceKind>,
}

/// Включённые файлы контента (без датапаков миров).
async fn content_files(l: &Launcher, instance: &Instance) -> Result<Vec<ContentFile>, AppError> {
	let _guard = l.content_locks.lock(&instance.id).await;
	let path = installed::index_path(&l.layout.instance_dir(&instance.id));
	let dir = l.layout.game_dir(&instance.id);
	tokio::task::spawn_blocking(move || {
		let mut index = installed::load_index(&path)?;
		let (items, changed) = installed::sync(&dir, &mut index);
		if changed {
			installed::save_index(&path, &index)?;
		}
		Ok(items
			.into_iter()
			.filter(|i| i.enabled && i.world.is_none())
			.map(|i| ContentFile {
				key: i.key,
				sha1: i.sha1.to_ascii_lowercase(),
				size: i.size,
				source: i.project.map(|p| p.source),
			})
			.collect())
	})
	.await
	.map_err(|e| AppError::unknown(e.to_string()))?
}

/// Ждёт запрос к каталогу не дольше [`CATALOG_TIMEOUT`]; отмена — `cancelled`, сбой и тайм-аут — `None`.
async fn ask<T>(
	cancel: &CancellationToken,
	what: &str,
	request: impl std::future::Future<Output = Result<T, AppError>>,
) -> Result<Option<T>, AppError> {
	tokio::select! {
		_ = cancel.cancelled() => Err(AppError::new(ErrorCode::Cancelled)),
		result = tokio::time::timeout(CATALOG_TIMEOUT, request) => match result {
			Ok(Ok(value)) => Ok(Some(value)),
			Ok(Err(err)) => {
				log::warn!("экспорт: {what}: {:?}", err.code);
				Ok(None)
			}
			Err(_) => {
				log::warn!("экспорт: {what}: каталог не ответил");
				Ok(None)
			}
		},
	}
}

/// sha1 → версия Modrinth. Без сети — `None`.
async fn identify(
	l: &Launcher,
	sha1s: Vec<String>,
	cancel: &CancellationToken,
) -> Result<Option<HashMap<String, ContentVersion>>, AppError> {
	if sha1s.is_empty() {
		return Ok(Some(HashMap::new()));
	}
	let catalog = l.sources.get(SourceKind::Modrinth);
	let keys = FileKey::of_sha1s(&sha1s);
	ask(cancel, "опознание", catalog.identify(&keys)).await
}

/// Ссылка для файла: адрес на CDN Modrinth и размер.
fn link_of(version: &ContentVersion, sha1: &str) -> Option<(String, u64)> {
	version
		.files
		.iter()
		.find(|f| f.sha1.eq_ignore_ascii_case(sha1))
		.filter(|f| mrpack::is_url_in(&f.url, &LINK_HOSTS))
		.map(|f| (f.url.clone(), f.size))
}

/// Ссылка в индексе: что ожидается от файла.
#[derive(Debug, Clone)]
struct Link {
	sha1: String,
	url: String,
	env: Option<Env>,
}

/// Контент из списка, который есть среди `entries`, с его ключом в нижнем регистре.
fn present<'a>(files: &'a [ContentFile], entries: &[Entry]) -> Vec<&'a ContentFile> {
	let paths: std::collections::HashSet<String> =
		entries.iter().map(|e| e.rel.to_lowercase()).collect();
	files
		.iter()
		.filter(|f| paths.contains(&f.key.to_lowercase()))
		.collect()
}

/// Итоги по категориям; `linked` — файлы-ссылки (путь в нижнем регистре → размер).
fn summarize(entries: &[Entry], linked: &HashMap<String, u64>) -> Vec<CategoryInfo> {
	let mut categories: BTreeMap<ExportCategory, CategoryInfo> = BTreeMap::new();
	for entry in entries {
		let info = categories
			.entry(entry.category)
			.or_insert_with(|| CategoryInfo {
				category: entry.category,
				files: 0,
				bytes: 0,
				linked: 0,
				linked_bytes: 0,
				disabled: 0,
				disabled_bytes: 0,
			});
		if entry.disabled {
			info.disabled += 1;
			info.disabled_bytes += entry.size;
		} else if let Some(size) = linked.get(&entry.rel.to_lowercase()) {
			info.linked += 1;
			info.linked_bytes += size;
		} else {
			info.files += 1;
			info.bytes += entry.size;
		}
	}
	categories.into_values().collect()
}

pub async fn preview(l: &Launcher, instance: &Instance) -> Result<ExportPreview, AppError> {
	let files = content_files(l, instance).await?;
	let game_dir = l.layout.game_dir(&instance.id);
	let entries = tokio::task::spawn_blocking(move || scan(&game_dir, &ExportCategory::ALL, true))
		.await
		.map_err(|e| AppError::unknown(e.to_string()))?;
	let content = present(&files, &entries);
	let cancel = CancellationToken::new();
	let found = identify(l, content.iter().map(|f| f.sha1.clone()).collect(), &cancel).await?;
	let offline = found.is_none();
	let found = found.unwrap_or_default();
	let linked: HashMap<String, u64> = content
		.iter()
		.filter_map(|f| {
			let (_, size) = link_of(found.get(&f.sha1)?, &f.sha1)?;
			Some((f.key.to_lowercase(), if size > 0 { size } else { f.size }))
		})
		.collect();
	let categories = summarize(&entries, &linked);
	let embedded = content
		.iter()
		.filter(|f| !linked.contains_key(&f.key.to_lowercase()))
		.map(|f| EmbeddedFile {
			path: f.key.clone(),
			size: f.size,
			source: f.source,
		})
		.collect();
	Ok(ExportPreview {
		disabled: categories.iter().map(|c| c.disabled).sum(),
		disabled_bytes: categories.iter().map(|c| c.disabled_bytes).sum(),
		categories,
		default_include: DEFAULT_INCLUDE.to_vec(),
		embedded,
		offline,
	})
}

/// Чем закончился экспорт.
#[derive(Debug)]
pub struct Exported {
	/// Файлы, которые не удалось прочитать (заняты, пропали): архив без них.
	pub failed: Vec<FailedFile>,
	/// Modrinth не ответил: весь контент вошёл файлами.
	pub unlinked: bool,
}

/// Собирает `.mrpack` в `dest` (через `<dest>.tmp`).
pub async fn export(
	l: &Launcher,
	instance: &Instance,
	options: &ExportOptions,
	dest: &Path,
	progress: Arc<Progress>,
	cancel: &CancellationToken,
) -> Result<Exported, AppError> {
	let deps = dependencies(instance)?;
	let files = content_files(l, instance).await?;
	let game_dir = l.layout.game_dir(&instance.id);
	let entries = {
		let game_dir = game_dir.clone();
		let include = options.include.clone();
		let disabled = options.include_disabled;
		tokio::task::spawn_blocking(move || scan(&game_dir, &include, disabled))
			.await
			.map_err(|e| AppError::unknown(e.to_string()))?
	};
	let content = present(&files, &entries);
	let found = identify(l, content.iter().map(|f| f.sha1.clone()).collect(), cancel).await?;
	let unlinked = found.is_none();
	let found = found.unwrap_or_default();
	let mut project_ids: Vec<String> = content
		.iter()
		.filter_map(|f| found.get(&f.sha1))
		.map(|v| v.project_id.clone())
		.collect();
	project_ids.sort();
	project_ids.dedup();
	let sides: HashMap<String, Side> = if project_ids.is_empty() {
		HashMap::new()
	} else {
		let catalog = l.sources.get(SourceKind::Modrinth);
		ask(cancel, "стороны проектов", catalog.projects(&project_ids))
			.await?
			.unwrap_or_default()
			.into_iter()
			.map(|h| (h.id, h.server_side))
			.collect()
	};
	let links: HashMap<String, Link> = content
		.iter()
		.filter_map(|f| {
			let version = found.get(&f.sha1)?;
			let (url, _) = link_of(version, &f.sha1)?;
			// Файл стоит у клиента — значит, клиенту нужен.
			let env = sides
				.get(&version.project_id)
				.and_then(|s| side_name(*s))
				.map(|server| Env {
					client: Some("required".into()),
					server: Some(server.into()),
				});
			Some((
				f.key.to_lowercase(),
				Link {
					sha1: f.sha1.clone(),
					url,
					env,
				},
			))
		})
		.collect();
	let meta = mrpack::Index {
		format_version: 1,
		game: "minecraft".into(),
		version_id: options.version.clone(),
		name: options.name.clone(),
		summary: options.summary.clone(),
		files: Vec::new(),
		dependencies: deps,
	};
	let dest = dest.to_path_buf();
	let cancel = cancel.clone();
	let log = l.export_tmp.clone();
	let failed = tokio::task::spawn_blocking(move || {
		write_pack(
			&game_dir, &dest, meta, entries, &links, &log, &progress, &cancel,
		)
	})
	.await
	.map_err(|e| AppError::unknown(e.to_string()))??;
	Ok(Exported { failed, unlinked })
}

/// Новый файл, на Windows сразу скрытый: недописанный архив на виду похож на сломанный.
fn create_hidden(path: &Path) -> std::io::Result<std::fs::File> {
	// Атрибут при открытии действует только на новый файл.
	let _ = std::fs::remove_file(path);
	let mut options = std::fs::OpenOptions::new();
	options.write(true).create(true).truncate(true);
	#[cfg(windows)]
	{
		use std::os::windows::fs::OpenOptionsExt;
		options.attributes(windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_HIDDEN);
	}
	options.open(path)
}

/// Временный файл архива: удаляется, если не дошли до переименования (ошибка, отмена, паника).
struct TmpFile<'a> {
	path: PathBuf,
	log: &'a TmpLog,
	renamed: bool,
}

impl<'a> TmpFile<'a> {
	fn create(path: PathBuf, log: &'a TmpLog) -> std::io::Result<(Self, std::fs::File)> {
		log.begin(&path);
		match create_hidden(&path) {
			Ok(file) => Ok((
				Self {
					path,
					log,
					renamed: false,
				},
				file,
			)),
			Err(err) => {
				log.end(&path);
				Err(err)
			}
		}
	}
}

impl Drop for TmpFile<'_> {
	fn drop(&mut self) {
		// Не удалился — запись остаётся, файл уберётся при следующем запуске.
		if self.renamed || std::fs::remove_file(&self.path).is_ok() {
			self.log.end(&self.path);
		}
	}
}

pub fn tmp_path(dest: &Path) -> PathBuf {
	let mut name = dest.as_os_str().to_owned();
	name.push(".tmp");
	PathBuf::from(name)
}

/// Уже сжатое не сжимаем ещё раз.
fn is_compressed(rel: &str) -> bool {
	let lower = rel.to_ascii_lowercase();
	[
		".jar", ".zip", ".png", ".jpg", ".jpeg", ".ogg", ".mrpack", ".gz", ".7z",
	]
	.iter()
	.any(|ext| lower.ends_with(ext))
}

const CHUNK: usize = 256 * 1024;

fn read_chunk(src: &mut dyn Read, buf: &mut [u8]) -> std::io::Result<usize> {
	loop {
		match src.read(buf) {
			Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
			result => return result,
		}
	}
}

struct Hashes {
	sha1: String,
	sha512: String,
	size: u64,
}

/// sha1 и sha512 файла; отмена проверяется между кусками.
fn hash_file(
	path: &Path,
	progress: &Progress,
	cancel: &CancellationToken,
) -> Result<std::io::Result<Hashes>, AppError> {
	use sha1::Digest as _;
	let mut file = match std::fs::File::open(path) {
		Ok(f) => f,
		Err(e) => return Ok(Err(e)),
	};
	let mut sha1 = sha1::Sha1::new();
	let mut sha512 = sha2::Sha512::new();
	let mut size = 0;
	let mut buf = vec![0u8; CHUNK];
	loop {
		if cancel.is_cancelled() {
			return Err(AppError::new(ErrorCode::Cancelled));
		}
		let n = match read_chunk(&mut file, &mut buf) {
			Ok(n) => n,
			Err(e) => return Ok(Err(e)),
		};
		if n == 0 {
			break;
		}
		sha1.update(&buf[..n]);
		sha2::Digest::update(&mut sha512, &buf[..n]);
		size += n as u64;
		progress.add_bytes(n as u64);
	}
	Ok(Ok(Hashes {
		sha1: crate::download::to_hex(&sha1.finalize()),
		sha512: crate::download::to_hex(&sha2::Digest::finalize(sha512)),
		size,
	}))
}

/// Кладёт файл в `overrides/`. `Ok(Err(_))` — не читается, в архиве от него ничего не осталось;
/// `Err` — отмена или ошибка записи архива.
#[allow(clippy::too_many_arguments)]
fn add_override(
	zip: &mut zip::ZipWriter<std::io::BufWriter<std::fs::File>>,
	out: &std::fs::File,
	tmp: &Path,
	game_dir: &Path,
	entry: &Entry,
	buf: &mut [u8],
	progress: &Progress,
	cancel: &CancellationToken,
) -> Result<std::io::Result<()>, AppError> {
	let zip_error = |e: zip::result::ZipError| match e {
		zip::result::ZipError::Io(e) => installed::io_error(tmp, &e),
		e => AppError::storage(format!("{}: {e}", tmp.display())),
	};
	// Первый кусок — до записи в архив: запертый файл открывается, но не читается.
	let first =
		open_source(game_dir, &entry.rel).and_then(|mut src| Ok((read_chunk(&mut src, buf)?, src)));
	let (mut n, mut src) = match first {
		Ok(first) => first,
		Err(err) => return Ok(Err(err)),
	};
	zip.start_file(
		format!("overrides/{}", entry.rel),
		zip_options(&entry.rel, entry.size),
	)
	.map_err(zip_error)?;
	while n > 0 {
		if cancel.is_cancelled() {
			return Err(AppError::new(ErrorCode::Cancelled));
		}
		zip.write_all(&buf[..n])
			.map_err(|e| installed::io_error(tmp, &e))?;
		progress.add_bytes(n as u64);
		n = match read_chunk(&mut src, buf) {
			Ok(n) => n,
			Err(err) => {
				// `abort_file` встаёт на начало записи, но хвост за собой не обрезает. У `out`
				// общая с архивом позиция в файле.
				zip.abort_file().map_err(zip_error)?;
				let mut out = out;
				out.stream_position()
					.and_then(|end| out.set_len(end))
					.map_err(|e| installed::io_error(tmp, &e))?;
				return Ok(Err(err));
			}
		};
	}
	Ok(Ok(()))
}

fn zip_options(rel: &str, size: u64) -> zip::write::SimpleFileOptions {
	let method = if is_compressed(rel) {
		zip::CompressionMethod::Stored
	} else {
		zip::CompressionMethod::Deflated
	};
	zip::write::SimpleFileOptions::default()
		.compression_method(method)
		.large_file(size >= u32::MAX as u64)
}

/// Файл обработан: непрочитанное (пропал, стал короче) тоже считается пройденным.
fn skip_rest(progress: &Progress, before: u64, size: u64) {
	let read = progress.snapshot().bytes_done.saturating_sub(before);
	progress.add_bytes(size.saturating_sub(read));
	progress.file_done();
}

#[allow(clippy::too_many_arguments)]
fn write_pack(
	game_dir: &Path,
	dest: &Path,
	mut index: mrpack::Index,
	entries: Vec<Entry>,
	links: &HashMap<String, Link>,
	log: &TmpLog,
	progress: &Progress,
	cancel: &CancellationToken,
) -> Result<Vec<FailedFile>, AppError> {
	let tmp = tmp_path(dest);
	let storage =
		|p: &Path, e: &dyn std::fmt::Display| AppError::storage(format!("{}: {e}", p.display()));
	let (linked, mut overrides): (Vec<Entry>, Vec<Entry>) = entries
		.into_iter()
		.partition(|e| links.contains_key(&e.rel.to_lowercase()));
	if linked.len() > mrpack::INDEX_MAX_FILES
		|| overrides.len() > mrpack::Limits::DEFAULT.files
		|| overrides.iter().map(|e| e.size).sum::<u64>() > mrpack::Limits::DEFAULT.bytes
	{
		return Err(AppError::coded(ErrorCode::InvalidValue, "too_large"));
	}
	let total: u64 = linked.iter().chain(&overrides).map(|e| e.size).sum();
	progress.add_total((linked.len() + overrides.len() + 1) as u64, total);
	let mut failed = Vec::new();

	// Ссылки: sha512 считается по самому файлу; файл изменился с опознания — идёт в overrides.
	for entry in linked {
		let path = game_dir.join(&entry.rel);
		let link = &links[&entry.rel.to_lowercase()];
		let before = progress.snapshot().bytes_done;
		match hash_file(&path, progress, cancel)? {
			Err(err) => {
				failed.push(FailedFile {
					path: entry.rel.clone(),
					error: installed::io_error(&path, &err),
				});
				skip_rest(progress, before, entry.size);
			}
			Ok(hashes) if hashes.sha1 != link.sha1 => {
				progress.add_total(0, entry.size);
				overrides.push(entry);
			}
			Ok(hashes) => {
				index.files.push(IndexFile {
					path: entry.rel,
					hashes: BTreeMap::from([
						("sha1".into(), hashes.sha1),
						("sha512".into(), hashes.sha512),
					]),
					env: link.env.clone(),
					downloads: vec![link.url.clone()],
					file_size: hashes.size,
				});
				progress.file_done();
			}
		}
	}
	index.files.sort_by(|a, b| a.path.cmp(&b.path));
	overrides.sort_by(|a, b| a.rel.cmp(&b.rel));

	if let Some(dir) = dest.parent() {
		let bytes: u64 = overrides.iter().map(|e| e.size).sum();
		super::ensure_space(dir, bytes.saturating_add(1024 * 1024))?;
	}

	let (mut guard, file) =
		TmpFile::create(tmp.clone(), log).map_err(|e| installed::io_error(&tmp, &e))?;
	let out = file
		.try_clone()
		.map_err(|e| installed::io_error(&tmp, &e))?;
	let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(file));
	zip.start_file(mrpack::INDEX_NAME, zip_options(mrpack::INDEX_NAME, 0))
		.map_err(|e| storage(&tmp, &e))?;
	let json = serde_json::to_vec_pretty(&index).map_err(|e| storage(&tmp, &e))?;
	zip.write_all(&json).map_err(|e| storage(&tmp, &e))?;
	progress.file_done();

	let mut buf = vec![0u8; CHUNK];
	for entry in &overrides {
		if cancel.is_cancelled() {
			return Err(AppError::new(ErrorCode::Cancelled));
		}
		let before = progress.snapshot().bytes_done;
		if let Err(err) = add_override(
			&mut zip, &out, &tmp, game_dir, entry, &mut buf, progress, cancel,
		)? {
			failed.push(FailedFile {
				path: entry.rel.clone(),
				error: installed::io_error(&game_dir.join(&entry.rel), &err),
			});
		}
		skip_rest(progress, before, entry.size);
	}
	let file = zip
		.finish()
		.map_err(|e| storage(&tmp, &e))?
		.into_inner()
		.map_err(|e| installed::io_error(&tmp, e.error()))?;
	file.sync_all().map_err(|e| installed::io_error(&tmp, &e))?;
	drop((file, out));
	// До переименования: сбой оставит прежний файл, а не невидимый новый.
	crate::fs_util::set_hidden(&tmp, false).map_err(|e| installed::io_error(&tmp, &e))?;
	std::fs::rename(&tmp, dest).map_err(|e| installed::io_error(dest, &e))?;
	guard.renamed = true;
	progress.flush();
	Ok(failed)
}

#[cfg(test)]
mod tests {
	use super::*;

	fn put(game: &Path, files: &[(&str, &str)]) {
		for (rel, data) in files {
			let p = game.join(rel);
			std::fs::create_dir_all(p.parent().unwrap()).unwrap();
			std::fs::write(p, data).unwrap();
		}
	}

	fn sha1_of(data: &str) -> String {
		crate::download::hex_sha1(data.as_bytes())
	}

	fn log_in(dir: &Path) -> TmpLog {
		TmpLog::load(dir.join("export-tmp.json"))
	}

	fn category_rels(game: &Path, category: ExportCategory) -> Vec<String> {
		scan(game, &[category], true)
			.into_iter()
			.map(|e| e.rel)
			.collect()
	}

	/// Упаковывает папку без ссылок; возвращает архив и пропущенные файлы.
	fn pack(dir: &Path, game: &Path, opts: &ExportOptions) -> (PathBuf, Vec<FailedFile>) {
		let dest = dir.join("out.mrpack");
		let progress = Progress::silent();
		let failed = write_pack(
			game,
			&dest,
			index_meta(opts),
			scan(game, &opts.include, opts.include_disabled),
			&HashMap::new(),
			&log_in(dir),
			&progress,
			&CancellationToken::new(),
		)
		.unwrap();
		let snap = progress.snapshot();
		assert_eq!(snap.files_done, snap.files_total);
		assert_eq!(snap.bytes_done, snap.bytes_total);
		assert!(!tmp_path(&dest).exists() && !dir.join("export-tmp.json").exists());
		(dest, failed)
	}

	/// Читает каждую запись целиком (сверяется CRC).
	fn read_all(archive: &Path) -> BTreeMap<String, Vec<u8>> {
		let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
		let mut out = BTreeMap::new();
		for i in 0..zip.len() {
			let mut entry = zip.by_index(i).unwrap();
			let mut data = Vec::new();
			entry.read_to_end(&mut data).unwrap();
			out.insert(entry.name().unwrap().into_owned(), data);
		}
		out
	}

	fn rels(entries: &[Entry]) -> Vec<&str> {
		entries.iter().map(|e| e.rel.as_str()).collect()
	}

	#[test]
	fn scan_skips_service_files() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		put(
			game,
			&[
				("mods/a.jar", "a"),
				("mods/b.jar.disabled", "b"),
				("mods/c.jar.part-1a2b3c4d", "c"),
				("config/x.toml", "x"),
				("config/sub/debug.log", "l"),
				("config/y.toml.tmp", "t"),
				("logs/latest.log", "l"),
				("crash-reports/c.txt", "c"),
				("natives/n.dll", "n"),
				("cover/image.jpg", "i"),
				("content.json", "{}"),
				("modpack.json", "{}"),
				("manual.json", "{}"),
				("worlds.json", "{}"),
				("instance.json", "{}"),
				("launch-args-Steve.txt", "-Xmx"),
				("launcher-output.log", "o"),
				("servers.dat", "s"),
				("servers.dat.bak-20261201", "s"),
				("options.txt", "o"),
				("usercache.json", "[]"),
				(".content-tmp-1/a.jar", "t"),
				("saves/W/level.dat", "w"),
				("saves/W/session.lock", "l"),
				("saves/.world-tmp-1/level.dat", "w"),
				("screenshots/s.png", "p"),
			],
		);
		let all = scan(game, &ExportCategory::ALL, false);
		assert_eq!(
			rels(&all),
			vec![
				"config/x.toml",
				"mods/a.jar",
				"options.txt",
				"saves/W/level.dat",
				"screenshots/s.png",
				"servers.dat",
			]
		);
		let with_disabled = scan(game, &[ExportCategory::Mods], true);
		assert_eq!(
			rels(&with_disabled),
			vec!["mods/a.jar", "mods/b.jar.disabled"]
		);
		assert_eq!(rels(&scan(game, &DEFAULT_INCLUDE, false)).len(), 3);
	}

	#[cfg(windows)]
	#[test]
	fn scan_does_not_follow_junctions() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		let outside = dir.path().join("outside");
		put(&outside, &[("secret.txt", "s")]);
		put(&game, &[("config/own.toml", "o")]);
		let made = std::process::Command::new("cmd")
			.args(["/C", "mklink", "/J"])
			.arg(game.join("config").join("link"))
			.arg(&outside)
			.output()
			.is_ok_and(|o| o.status.success());
		if !made {
			return;
		}
		assert_eq!(
			rels(&scan(&game, &ExportCategory::ALL, false)),
			vec!["config/own.toml"]
		);
	}

	fn options() -> ExportOptions {
		ExportOptions {
			name: "Pack".into(),
			version: "1.0".into(),
			summary: Some("Моя сборка".into()),
			include: vec![
				ExportCategory::Mods,
				ExportCategory::Config,
				ExportCategory::Resourcepacks,
			],
			include_disabled: false,
		}
	}

	fn index_meta(options: &ExportOptions) -> mrpack::Index {
		mrpack::Index {
			format_version: 1,
			game: "minecraft".into(),
			version_id: options.version.clone(),
			name: options.name.clone(),
			summary: options.summary.clone(),
			files: Vec::new(),
			dependencies: BTreeMap::from([
				("minecraft".into(), "1.20.1".into()),
				("fabric-loader".into(), "0.15.11".into()),
			]),
		}
	}

	#[test]
	fn writes_readable_pack() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		put(
			&game,
			&[
				("mods/linked.jar", "abc"),
				("mods/changed.jar", "new bytes"),
				("mods/curse.jar", "cf"),
				("mods/off.jar.disabled", "off"),
				("resourcepacks/pack.zip", "rp"),
				("config/a.toml", "cfg"),
				("saves/W/level.dat", "w"),
				("logs/latest.log", "l"),
			],
		);
		let opts = options();
		let entries = scan(&game, &opts.include, opts.include_disabled);
		let url = "https://cdn.modrinth.com/data/p/versions/v/linked.jar";
		let links = HashMap::from([
			(
				"mods/linked.jar".to_owned(),
				Link {
					sha1: sha1_of("abc"),
					url: url.into(),
					env: Some(Env {
						client: Some("required".into()),
						server: Some("unsupported".into()),
					}),
				},
			),
			// Опознан по старому содержимому: в архив идёт файлом.
			(
				"mods/changed.jar".to_owned(),
				Link {
					sha1: sha1_of("old bytes"),
					url: "https://cdn.modrinth.com/data/q/versions/w/changed.jar".into(),
					env: None,
				},
			),
			(
				"resourcepacks/pack.zip".to_owned(),
				Link {
					sha1: sha1_of("rp"),
					url: "https://cdn.modrinth.com/data/r/versions/x/pack.zip".into(),
					env: None,
				},
			),
		]);
		let dest = dir.path().join("out.mrpack");
		let progress = Progress::silent();
		let failed = write_pack(
			&game,
			&dest,
			index_meta(&opts),
			entries,
			&links,
			&log_in(dir.path()),
			&progress,
			&CancellationToken::new(),
		)
		.unwrap();
		assert!(failed.is_empty());
		let snap = progress.snapshot();
		assert_eq!(snap.files_done, snap.files_total);
		assert_eq!(snap.bytes_done, snap.bytes_total);
		assert!(!tmp_path(&dest).exists());

		let index = mrpack::read_index(&dest).unwrap();
		assert_eq!(index.name, "Pack");
		assert_eq!(index.summary.as_deref(), Some("Моя сборка"));
		assert_eq!(
			index
				.files
				.iter()
				.map(|f| f.path.as_str())
				.collect::<Vec<_>>(),
			vec!["mods/linked.jar", "resourcepacks/pack.zip"]
		);
		let linked = &index.files[0];
		assert_eq!(linked.downloads, vec![url]);
		assert_eq!(linked.file_size, 3);
		assert_eq!(
			linked.sha512().unwrap(),
			sha512_file(&game.join("mods/linked.jar")).unwrap()
		);
		assert_eq!(
			linked.env.as_ref().unwrap().server.as_deref(),
			Some("unsupported")
		);
		assert!(index.files[1].env.is_none());
		let req = index.requirements().unwrap();
		assert_eq!(req.loader.kind, LoaderKind::Fabric);
		assert_eq!(req.game_version, "1.20.1");
		assert_eq!(
			mrpack::override_paths(&dest, &["overrides/"]),
			vec!["config/a.toml", "mods/changed.jar", "mods/curse.jar"]
		);

		// Наш же импорт распаковывает overrides.
		let target = dir.path().join("imported");
		std::fs::create_dir_all(&target).unwrap();
		let result = mrpack::extract_overrides(
			&dest,
			&["overrides/"],
			&target,
			&mrpack::OverridePolicy::default(),
			mrpack::Limits::DEFAULT,
			&CancellationToken::new(),
		)
		.unwrap();
		assert_eq!(result.written.len(), 3);
		assert_eq!(
			std::fs::read_to_string(target.join("mods/curse.jar")).unwrap(),
			"cf"
		);
	}

	#[test]
	fn disabled_go_as_is_when_asked() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		put(
			&game,
			&[("mods/on.jar", "on"), ("mods/off.jar.disabled", "off")],
		);
		let mut opts = options();
		opts.include_disabled = true;
		let dest = dir.path().join("out.mrpack");
		write_pack(
			&game,
			&dest,
			index_meta(&opts),
			scan(&game, &opts.include, true),
			&HashMap::new(),
			&log_in(dir.path()),
			&Progress::silent(),
			&CancellationToken::new(),
		)
		.unwrap();
		assert_eq!(
			mrpack::override_paths(&dest, &["overrides/"]),
			vec!["mods/off.jar.disabled", "mods/on.jar"]
		);
	}

	#[test]
	fn cancel_removes_tmp_and_keeps_old_file() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		put(&game, &[("config/a.toml", "cfg")]);
		let dest = dir.path().join("out.mrpack");
		std::fs::write(&dest, "old").unwrap();
		let cancel = CancellationToken::new();
		cancel.cancel();
		let opts = options();
		let err = write_pack(
			&game,
			&dest,
			index_meta(&opts),
			scan(&game, &opts.include, false),
			&HashMap::new(),
			&log_in(dir.path()),
			&Progress::silent(),
			&cancel,
		)
		.unwrap_err();
		assert_eq!(err.code, ErrorCode::Cancelled);
		assert!(!tmp_path(&dest).exists());
		assert_eq!(std::fs::read_to_string(&dest).unwrap(), "old");
	}

	#[test]
	fn missing_file_is_a_warning() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		put(&game, &[("config/a.toml", "cfg"), ("config/b.toml", "b")]);
		let opts = options();
		let entries = scan(&game, &opts.include, false);
		std::fs::remove_file(game.join("config/b.toml")).unwrap();
		let dest = dir.path().join("out.mrpack");
		let failed = write_pack(
			&game,
			&dest,
			index_meta(&opts),
			entries,
			&HashMap::new(),
			&log_in(dir.path()),
			&Progress::silent(),
			&CancellationToken::new(),
		)
		.unwrap();
		assert_eq!(failed.len(), 1);
		assert_eq!(failed[0].path, "config/b.toml");
		assert_eq!(
			mrpack::override_paths(&dest, &["overrides/"]),
			vec!["config/a.toml"]
		);
	}

	#[test]
	fn options_are_checked() {
		let ok = options().normalized().unwrap();
		assert_eq!(
			ok.include,
			vec![
				ExportCategory::Mods,
				ExportCategory::Config,
				ExportCategory::Resourcepacks
			]
		);
		let mut empty = options();
		empty.name = "  ".into();
		assert_eq!(empty.normalized().unwrap_err().code, ErrorCode::InvalidName);
		let mut long = options();
		long.version = "1".repeat(33);
		assert_eq!(
			long.normalized().unwrap_err().details.as_deref(),
			Some("version")
		);
		let mut blank = options();
		blank.summary = Some("   ".into());
		assert_eq!(blank.normalized().unwrap().summary, None);
	}

	#[tokio::test]
	async fn loader_version_without_game_prefix() {
		let dir = tempfile::tempdir().unwrap();
		let l = Launcher::new(crate::paths::Layout::new(dir.path().to_path_buf())).unwrap();
		let loader = crate::instances::Loader {
			kind: LoaderKind::Forge,
			version: Some("1.20.1-47.2.0".into()),
		};
		let instance = l
			.instances
			.create("X", "1.20.1", loader, None, None)
			.await
			.unwrap();
		let deps = dependencies(&instance).unwrap();
		assert_eq!(deps["forge"], "47.2.0");
		assert_eq!(deps["minecraft"], "1.20.1");
	}

	#[test]
	fn disabled_only_category() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		put(
			&game,
			&[
				("mods/a.jar", "aa"),
				("mods/b.jar.disabled", "bbb"),
				("shaderpacks/one.zip.disabled", "1"),
				("shaderpacks/two.zip.disabled", "22"),
			],
		);
		let linked = HashMap::from([("mods/a.jar".to_owned(), 2)]);
		let info = summarize(&scan(&game, &ExportCategory::ALL, true), &linked);
		let expected = |category, linked, disabled, disabled_bytes| CategoryInfo {
			category,
			files: 0,
			bytes: 0,
			linked,
			linked_bytes: linked as u64 * 2,
			disabled,
			disabled_bytes,
		};
		assert_eq!(
			info,
			vec![
				expected(ExportCategory::Mods, 1, 1, 3),
				expected(ExportCategory::Shaderpacks, 0, 2, 3),
			]
		);

		let mut opts = options();
		opts.include = vec![ExportCategory::Shaderpacks];
		opts.include_disabled = true;
		let (dest, _) = pack(dir.path(), &game, &opts);
		// Категория модов снята: выключенные моды тоже не входят.
		assert_eq!(
			mrpack::override_paths(&dest, &["overrides/"]),
			vec![
				"shaderpacks/one.zip.disabled",
				"shaderpacks/two.zip.disabled"
			]
		);
		opts.include_disabled = false;
		let (dest, _) = pack(dir.path(), &game, &opts);
		assert!(mrpack::override_paths(&dest, &["overrides/"]).is_empty());
	}

	#[test]
	fn unknown_goes_to_other() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		put(
			game,
			&[
				("config/a.toml", "x"),
				("defaultconfigs/b.toml", "x"),
				("kubejs/data/accounts.json", "x"),
				("scripts/c.zs", "x"),
				("datapacks/d.zip", "x"),
				("options.amecsapi.txt", "x"),
				("options.txt", "x"),
				("journeymap/data/map.png", "x"),
				("notes.txt", "x"),
			],
		);
		assert_eq!(
			category_rels(game, ExportCategory::Config),
			vec![
				"config/a.toml",
				"datapacks/d.zip",
				"defaultconfigs/b.toml",
				"kubejs/data/accounts.json",
				"options.amecsapi.txt",
				"scripts/c.zs",
			]
		);
		assert_eq!(
			category_rels(game, ExportCategory::Options),
			vec!["options.txt"]
		);
		assert_eq!(
			category_rels(game, ExportCategory::Other),
			vec!["journeymap/data/map.png", "notes.txt"]
		);
		assert!(!DEFAULT_INCLUDE.contains(&ExportCategory::Other));
		assert_eq!(
			serde_json::to_value(ExportCategory::Other).unwrap(),
			"other"
		);
	}

	#[test]
	fn caches_and_copies_never_go() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		put(
			game,
			&[
				("some-cache/a", "x"),
				("Particular_Cache/a", "x"),
				("mod.cache/a", "x"),
				("mods_backup/a.jar", "x"),
				("config-backup/a", "x"),
				("options.txt.bak", "x"),
				("SHADER_DUMP.txt", "x"),
				("debug-profile.json", "x"),
				// Правило только для корня и только для окончания имени.
				("config/skin_cache/a", "x"),
				("config/a.toml.bak", "x"),
				("geocache/a", "x"),
				("cache_data/a", "x"),
				("backup_plans/a", "x"),
			],
		);
		assert_eq!(
			rels(&scan(game, &ExportCategory::ALL, true)),
			vec![
				"backup_plans/a",
				"cache_data/a",
				"config/a.toml.bak",
				"config/skin_cache/a",
				"geocache/a",
			]
		);
	}

	#[cfg(windows)]
	#[test]
	fn tmp_is_hidden_and_result_is_visible() {
		use std::os::windows::fs::MetadataExt;
		let hidden = |p: &Path| std::fs::metadata(p).unwrap().file_attributes() & 2 != 0;
		let dir = tempfile::tempdir().unwrap();
		let log = log_in(dir.path());
		let tmp = dir.path().join("out.mrpack.tmp");
		// Новый файл; поверх видимого остатка; поверх скрытого.
		for old in [None, Some(false), Some(true)] {
			if let Some(old) = old {
				std::fs::write(&tmp, "old").unwrap();
				crate::fs_util::set_hidden(&tmp, old).unwrap();
			}
			let (guard, file) = TmpFile::create(tmp.clone(), &log).unwrap();
			assert!(hidden(&tmp), "{old:?}");
			assert_eq!(file.metadata().unwrap().len(), 0);
			drop(file);
			drop(guard);
			assert!(!tmp.exists());
		}

		// Остаток прошлого запуска скрыт, но убирается.
		std::fs::write(&tmp, "x").unwrap();
		crate::fs_util::set_hidden(&tmp, true).unwrap();
		log.begin(&tmp);
		log_in(dir.path()).cleanup();
		assert!(!tmp.exists());

		// Готовый файл виден, даже если заменил скрытый.
		let game = dir.path().join("game");
		put(&game, &[("config/a.toml", "a")]);
		let dest = dir.path().join("out.mrpack");
		std::fs::write(&dest, "old").unwrap();
		for old in [false, true] {
			crate::fs_util::set_hidden(&dest, old).unwrap();
			pack(dir.path(), &game, &options());
			assert!(!hidden(&dest));
			assert_eq!(read_all(&dest).len(), 2);
		}
		assert!(crate::fs_util::set_hidden(&tmp, false).is_err());
	}

	#[test]
	fn private_data_never_goes() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		put(
			game,
			&[
				(".ias/accounts_v1.do_not_send_to_anyone", "x"),
				("_IAS_ACCOUNTS_DO_NOT_SEND_TO_ANYONE/accounts_v1.json", "x"),
				("config/ias.json", "x"),
				("config/.ReAuth.cfg", "x"),
				("config/mod/accounts.json", "x"),
				("config/essential/token.json", "x"),
				("essential/microsoft_accounts.json", "x"),
				("essential/config.toml", "x"),
				("meteor-client/accounts.nbt", "x"),
				("wurst/alts.encrypted_json", "x"),
				(".sl_password", "x"),
				("TlauncherProfiles.json", "x"),
				("tlauncher_profiles.json", "x"),
				("launcher_accounts.json", "x"),
				("server-resource-packs/abc", "x"),
				("downloads/log.json", "x"),
				(".bobby/play.example.net/r.0.0.mca", "x"),
				(".voxy/saves/x", "x"),
				("Distant_Horizons_server_data/s/d.sqlite", "x"),
				("realms_persistence.json", "x"),
				("config/ok.toml", "x"),
				("meteor-client/config.nbt", "x"),
			],
		);
		assert_eq!(
			rels(&scan(game, &ExportCategory::ALL, true)),
			vec!["config/ok.toml", "meteor-client/config.nbt"]
		);
	}

	#[test]
	fn last_server_is_removed() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		let text = "version:3465\r\nlastServer:play.example.net\r\nfov:0.5\r\n";
		let clean = "version:3465\r\nfov:0.5\r\n";
		put(
			&game,
			&[
				("options.txt", text),
				("config/yosbr/options.txt", "lastServer:x\nfov:1"),
			],
		);
		let mut opts = options();
		opts.include.push(ExportCategory::Options);
		let entries = scan(&game, &opts.include, false);
		assert_eq!(entries[1].rel, "options.txt");
		assert_eq!(entries[1].size, clean.len() as u64);
		let (dest, failed) = pack(dir.path(), &game, &opts);
		assert!(failed.is_empty());
		let files = read_all(&dest);
		assert_eq!(files["overrides/options.txt"], clean.as_bytes());
		assert_eq!(files["overrides/config/yosbr/options.txt"], b"fov:1");
		assert_eq!(
			std::fs::read_to_string(game.join("options.txt")).unwrap(),
			text
		);
	}

	/// Файл заперт целиком или с середины: он не входит, остальной архив цел.
	#[cfg(windows)]
	#[test]
	fn locked_file_is_a_warning() {
		use std::os::windows::io::AsRawHandle;
		use windows_sys::Win32::Storage::FileSystem::LockFile;
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path().join("game");
		put(&game, &[("config/a.toml", "a"), ("config/z.toml", "z")]);
		// Несжимаемое, чтобы недописанная запись успела попасть в файл.
		let mut seed = 1u32;
		let big: Vec<u8> = (0..CHUNK * 4)
			.map(|_| {
				seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
				(seed >> 24) as u8
			})
			.collect();
		for offset in [0, CHUNK as u32 * 2] {
			for last in [false, true] {
				let name = if last {
					"config/zz.bin"
				} else {
					"config/b.bin"
				};
				let path = game.join(name);
				std::fs::write(&path, &big).unwrap();
				let lock = std::fs::File::open(&path).unwrap();
				// SAFETY: дескриптор открыт до конца блока.
				let ok = unsafe { LockFile(lock.as_raw_handle(), offset, 0, 16, 0) };
				assert_ne!(ok, 0);
				let (dest, failed) = pack(dir.path(), &game, &options());
				assert_eq!(failed.len(), 1);
				assert_eq!(failed[0].path, name);
				assert_eq!(failed[0].error.code, ErrorCode::FileInUse);
				let files = read_all(&dest);
				assert_eq!(
					files.keys().map(String::as_str).collect::<Vec<_>>(),
					vec![
						mrpack::INDEX_NAME,
						"overrides/config/a.toml",
						"overrides/config/z.toml"
					]
				);
				assert_eq!(files["overrides/config/z.toml"], b"z");
				assert!(std::fs::metadata(&dest).unwrap().len() < 4096, "без хвоста");
				drop(lock);
				std::fs::remove_file(&path).unwrap();
			}
		}
	}

	#[tokio::test]
	async fn silent_catalog_is_reported() {
		let dir = tempfile::tempdir().unwrap();
		let mut l = Launcher::new(crate::paths::Layout::new(dir.path().join("data"))).unwrap();
		// Порт закрыт: каталог недоступен.
		let port = std::net::TcpListener::bind("127.0.0.1:0")
			.unwrap()
			.local_addr()
			.unwrap()
			.port();
		let modrinth = crate::content::modrinth::Modrinth::new(
			crate::content::modrinth::build_client().unwrap(),
			&format!("http://127.0.0.1:{port}/"),
			dir.path().join("tags.json"),
		)
		.unwrap();
		Arc::get_mut(&mut l).unwrap().sources = crate::content::Sources::new(modrinth, None);
		let loader = crate::instances::Loader {
			kind: LoaderKind::Vanilla,
			version: None,
		};
		let instance = l
			.instances
			.create("X", "1.20.1", loader, None, None)
			.await
			.unwrap();
		put(
			&l.layout.game_dir(&instance.id),
			&[("mods/a.jar", "a"), ("config/b.toml", "b")],
		);
		let mut opts = options();
		for (include, unlinked) in [
			(vec![ExportCategory::Mods], true),
			// Опознавать нечего — сеть не нужна.
			(vec![ExportCategory::Config], false),
		] {
			opts.include = include;
			let done = export(
				&l,
				&instance,
				&opts,
				&dir.path().join("x.mrpack"),
				Progress::silent(),
				&CancellationToken::new(),
			)
			.await
			.unwrap();
			assert_eq!(done.unlinked, unlinked);
			assert!(done.failed.is_empty());
		}
	}
}
