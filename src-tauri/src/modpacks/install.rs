//! Установка и обновление модпаков, перенос из других лаунчеров. Одна задача на всё:
//! игра (до 60 %), файлы модпака (до 95 %), `overrides` или копирование папок.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tokio_util::sync::CancellationToken;

use super::launchers::{Candidate, Category, ImportItem};
use super::mrpack::{self, Index, OverridePolicy};
use super::pending::{self, Mark, PendingWork, Unfinished};
use super::{
	ModpackLink, PackAction, PackOrigin, PackRequest, PackState, PackTask, Picked, Requirements,
	invalid,
};
use crate::content::manual::ManualFile;
use crate::content::{self, ProjectType, Side, SourceKind, VersionFilter};
use crate::download::{Job, Progress, Verify};
use crate::downloads::{FailedFile, Target, Warnings};
use crate::error::{AppError, ErrorCode};
use crate::fs_util;
use crate::instances::install::{
	InstallEvents, InstallFinished, InstallMode, InstallResult, InstallStage, Reporter, Tracked,
	install_files,
};
use crate::instances::{InstallState, Installed, Instance, Loader};
use crate::launcher::Launcher;
use crate::meta::LoaderKind;

/// Опознание в каталоге — не дольше этого (без сети не ждём).
const IDENTIFY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);
/// Папки контента: файлы модпака в них при обновлении удаляются, даже если пользователь их менял.
const CONTENT_FOLDERS: [&str; 4] = ["mods/", "resourcepacks/", "shaderpacks/", "datapacks/"];
/// Файлы модпака качаются одновременно не больше этого.
const PACK_CONCURRENCY: usize = 8;
/// Доли общего процента: игра и загрузчик, моды модпака (дальше `overrides`).
const GAME_END: f32 = 60.0;
const FILES_END: f32 = 95.0;

/// Формат архива модпака.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PackFormat {
	/// `.mrpack`: `overrides/`, поверх — `client-overrides/`.
	Mrpack,
	/// CurseForge `.zip`: папка из поля `overrides` манифеста.
	Curseforge { overrides: String },
}

/// Разобранный модпак; архив лежит в `meta/cache/modpacks/<sha1>.mrpack`.
#[derive(Debug, Clone)]
pub struct Prepared {
	/// sha1 архива: `token` в командах.
	pub token: String,
	pub archive: PathBuf,
	pub index: Index,
	pub link: ModpackLink,
	pub requirements: Requirements,
	pub format: PackFormat,
	/// CurseForge: файлы «только с сайта», не найденные на Modrinth.
	pub manual: Vec<crate::content::manual::ManualFile>,
	/// Пути необязательных среди `manual`.
	pub manual_optional: Vec<String>,
	/// CurseForge: файлы, которые не удалось даже узнать (пойдут в `warnings.failed`).
	pub unresolved: Vec<FailedFile>,
	/// Путь → (название, иконка) из каталога (CurseForge).
	pub titles: HashMap<String, (String, Option<String>)>,
}

impl Prepared {
	/// Папки архива, которые распаковываются в папку игры (по порядку, следующая поверх).
	pub fn override_prefixes(&self) -> Vec<String> {
		match &self.format {
			PackFormat::Mrpack => vec!["overrides/".into(), "client-overrides/".into()],
			PackFormat::Curseforge { overrides } => vec![format!("{overrides}/")],
		}
	}

	/// Откуда можно качать файлы модпака.
	pub fn allowed_hosts(&self) -> &'static [&'static str] {
		match self.format {
			PackFormat::Mrpack => &mrpack::ALLOWED_HOSTS,
			PackFormat::Curseforge { .. } => &super::curseforge::ALLOWED_HOSTS,
		}
	}

	/// Необязательные по умолчанию: все, кроме невыбранных в прошлый раз (и ручные необязательные).
	pub fn default_optional(&self, old: &PackState) -> Vec<String> {
		let mut list = default_optional(&self.index, old);
		list.extend(
			self.manual_optional
				.iter()
				.filter(|p| !old.excluded.contains(p))
				.cloned(),
		);
		list
	}

	/// Ручные файлы, которые ставятся при таком выборе необязательных.
	pub fn manual_for(&self, optional: &[String]) -> Vec<crate::content::manual::ManualFile> {
		self.manual
			.iter()
			.filter(|f| {
				let path = f.dest_key().unwrap_or_default();
				!self.manual_optional.contains(&path) || optional.contains(&path)
			})
			.cloned()
			.collect()
	}
}

/// Архив прочитан: индекс `.mrpack` или манифест CurseForge (его ещё надо разложить через API).
enum ReadPack {
	Mrpack(Index),
	Curseforge(super::curseforge::Manifest),
}

fn read_pack_sync(archive: &Path) -> Result<ReadPack, AppError> {
	match mrpack::read_index(archive) {
		Ok(index) => Ok(ReadPack::Mrpack(index)),
		Err(err) if err.code == ErrorCode::CurseforgeUnsupported => Ok(ReadPack::Curseforge(
			super::curseforge::read_manifest(archive)?,
		)),
		Err(err) => Err(err),
	}
}

/// Разобранное содержимое архива.
struct PackContent {
	index: Index,
	requirements: Requirements,
	format: PackFormat,
	converted: super::curseforge::Converted,
}

/// Индекс архива; модпак CurseForge раскладывается через API.
async fn pack_content(
	l: &Launcher,
	read: ReadPack,
	cancel: &CancellationToken,
) -> Result<PackContent, AppError> {
	match read {
		ReadPack::Mrpack(index) => Ok(PackContent {
			requirements: index.requirements()?,
			index,
			format: PackFormat::Mrpack,
			converted: Default::default(),
		}),
		ReadPack::Curseforge(manifest) => {
			if !l.sources.enabled(SourceKind::Curseforge) {
				return Err(super::curseforge::disabled(manifest.display_name()));
			}
			let cf = l.sources.get(SourceKind::Curseforge);
			let modrinth = l.sources.get(SourceKind::Modrinth);
			let mut converted = cancellable(
				cancel,
				super::curseforge::convert(cf.as_ref(), Some(modrinth.as_ref()), &manifest),
			)
			.await?;
			let mut index = converted
				.index
				.take()
				.ok_or_else(|| invalid("пустой манифест"))?;
			index.validate()?;
			Ok(PackContent {
				requirements: manifest.requirements()?,
				index,
				format: PackFormat::Curseforge {
					overrides: manifest.overrides_prefix().trim_end_matches('/').to_owned(),
				},
				converted,
			})
		}
	}
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
	pub source: SourceKind,
	pub project_id: String,
	pub version_id: String,
	pub title: String,
	pub icon_url: Option<String>,
}

/// Необязательный файл модпака (выбор до установки).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalFile {
	pub path: String,
	pub size: u64,
	pub title: Option<String>,
	pub icon_url: Option<String>,
	/// `null` — не контент (`config/…` и т. п.).
	#[serde(rename = "type")]
	pub project_type: Option<ProjectType>,
}

/// Модпак до установки (`modpack_inspect`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
	pub token: String,
	pub name: String,
	pub version_number: String,
	pub summary: Option<String>,
	pub game_version: String,
	pub loader: Loader,
	/// Опознан в каталоге (по версии или по sha1 файла) — сборка будет получать обновления.
	pub project: Option<ProjectInfo>,
	/// Модов (`mods/*.jar`) по умолчанию.
	pub mods: usize,
	/// Байт скачать по умолчанию.
	pub download_bytes: u64,
	/// Java для этой версии игры; `null` — не узнать без сети.
	pub java_major: Option<u32>,
	pub optional: Vec<OptionalFile>,
	/// Файлов «только с сайта» при выборе по умолчанию (после установки — ждущие сборки).
	pub manual_count: usize,
}

fn join_error(err: tokio::task::JoinError) -> AppError {
	AppError::unknown(err.to_string())
}

/// Запрос, который можно бросить при отмене (запросы каталога: файлов они не пишут).
async fn cancellable<T>(
	cancel: &CancellationToken,
	fut: impl std::future::Future<Output = Result<T, AppError>>,
) -> Result<T, AppError> {
	tokio::select! {
		_ = cancel.cancelled() => Err(AppError::new(ErrorCode::Cancelled)),
		r = fut => r,
	}
}

fn check_cancel(cancel: &CancellationToken) -> Result<(), AppError> {
	if cancel.is_cancelled() {
		Err(AppError::new(ErrorCode::Cancelled))
	} else {
		Ok(())
	}
}

/// Тип файла модпака по папке; `None` — не контент.
fn type_of(path: &str) -> Option<ProjectType> {
	let (dir, name) = path.split_once('/')?;
	match dir {
		"mods" if !name.contains('/') && name.to_ascii_lowercase().ends_with(".jar") => {
			Some(ProjectType::Mod)
		}
		"resourcepacks" => Some(ProjectType::Resourcepack),
		"shaderpacks" => Some(ProjectType::Shader),
		"datapacks" => Some(ProjectType::Datapack),
		_ => None,
	}
}

/// Откуда модпак для `modpack_inspect`.
#[derive(Debug, Clone)]
pub enum InspectSource {
	Catalog {
		source: SourceKind,
		project_id: String,
		version_id: Option<String>,
	},
	File(PathBuf),
}

pub fn origin_of(source: SourceKind) -> PackOrigin {
	match source {
		SourceKind::Modrinth => PackOrigin::Modrinth,
		SourceKind::Curseforge => PackOrigin::Curseforge,
	}
}

pub fn source_of(origin: PackOrigin) -> Option<SourceKind> {
	match origin {
		PackOrigin::Modrinth => Some(SourceKind::Modrinth),
		PackOrigin::Curseforge => Some(SourceKind::Curseforge),
		PackOrigin::File => None,
	}
}

/// Кладёт архив в кэш и разбирает; файл с диска ещё и пробует опознать в каталоге.
pub async fn prepare(
	l: &Launcher,
	source: &InspectSource,
	progress: Arc<Progress>,
	cancel: &CancellationToken,
) -> Result<Prepared, AppError> {
	let prepared = match source {
		InspectSource::Catalog {
			source,
			project_id,
			version_id,
		} => {
			prepare_catalog(
				l,
				*source,
				project_id,
				version_id.as_deref(),
				progress,
				cancel,
			)
			.await?
		}
		InspectSource::File(path) => prepare_file(l, path, cancel).await?,
	};
	check_cancel(cancel)?;
	l.packs.put(prepared.clone());
	Ok(prepared)
}

/// Недокопированный в кэш архив: `<sha1>.mrpack.tmp` (старые дочищает [`super::cleanup`]).
pub const TMP_SUFFIX: &str = ".mrpack.tmp";

/// Копия файла кусками с проверкой отмены (отмена — `Interrupted`).
fn copy_cancellable(src: &Path, dst: &Path, cancel: &CancellationToken) -> std::io::Result<()> {
	use std::io::{Read, Write};
	let mut from = std::fs::File::open(src)?;
	let mut to = std::fs::File::create(dst)?;
	let mut buf = vec![0u8; 1024 * 1024];
	loop {
		if cancel.is_cancelled() {
			return Err(std::io::Error::from(std::io::ErrorKind::Interrupted));
		}
		let n = from.read(&mut buf)?;
		if n == 0 {
			break;
		}
		to.write_all(&buf[..n])?;
	}
	to.sync_all()
}

fn cache_path(l: &Launcher, sha1: &str) -> PathBuf {
	l.layout
		.cache_dir()
		.join("modpacks")
		.join(format!("{sha1}.mrpack"))
}

async fn read_pack(archive: &Path) -> Result<ReadPack, AppError> {
	let path = archive.to_path_buf();
	tokio::task::spawn_blocking(move || read_pack_sync(&path))
		.await
		.map_err(join_error)?
}

async fn prepare_catalog(
	l: &Launcher,
	source: SourceKind,
	project_id: &str,
	version_id: Option<&str>,
	progress: Arc<Progress>,
	cancel: &CancellationToken,
) -> Result<Prepared, AppError> {
	content::check_ref(project_id)?;
	let catalog = l.sources.get(source);
	let version = match version_id {
		Some(id) => {
			content::check_ref(id)?;
			cancellable(cancel, catalog.version(id)).await?
		}
		None => {
			let filter = VersionFilter::default();
			let versions =
				cancellable(cancel, catalog.project_versions(project_id, &filter)).await?;
			content::pick_best(&versions)
				.cloned()
				.ok_or_else(|| AppError::coded(ErrorCode::ContentNotFound, project_id.to_owned()))?
		}
	};
	content::check_ref(&version.id)?;
	if version.site_only {
		// Сам модпак скачать можно только на сайте: поставить его так нельзя.
		return Err(AppError::coded(
			ErrorCode::DistributionBlocked,
			version.page_url.clone().unwrap_or_default(),
		));
	}
	let file = version
		.primary_file()
		.ok_or_else(|| invalid(format!("у версии {} нет файлов", version.id)))?;
	if !fs_util::is_sha1_hex(&file.sha1) {
		return Err(invalid(format!("у файла {} нет sha1", file.file_name)));
	}
	let token = file.sha1.to_ascii_lowercase();
	let archive = cache_path(l, &token);
	let job = Job {
		url: file.url.clone(),
		path: archive.clone(),
		sha1: Some(token.clone()),
		size: (file.size > 0).then_some(file.size),
	};
	l.dl.files(vec![job], Verify::Hash, progress.clone(), cancel)
		.await?;
	progress.flush();
	check_cancel(cancel)?;
	let read = read_pack(&archive).await?;
	let content = pack_content(l, read, cancel).await?;
	let projects = catalog.projects(std::slice::from_ref(&version.project_id));
	let hit = match cancellable(cancel, projects).await {
		Err(err) if err.code == ErrorCode::Cancelled => return Err(err),
		Ok(hits) => hits.into_iter().next(),
		Err(err) => {
			log::warn!(
				"модпак {}: проект не получен: {:?}",
				version.project_id,
				err.code
			);
			None
		}
	};
	let index = content.index;
	Ok(Prepared {
		token,
		archive,
		requirements: content.requirements,
		link: ModpackLink {
			source: origin_of(source),
			project_id: Some(version.project_id.clone()),
			version_id: Some(version.id.clone()),
			title: hit
				.as_ref()
				.map(|h| h.title.clone())
				.filter(|t| !t.is_empty())
				.unwrap_or_else(|| index.name.clone()),
			version_number: version.version_number.clone(),
			icon_url: hit.and_then(|h| h.icon_url),
			installed_at: 0,
		},
		index,
		format: content.format,
		manual: content.converted.manual,
		manual_optional: content.converted.manual_optional,
		unresolved: content.converted.unresolved,
		titles: content.converted.titles,
	})
}

async fn prepare_file(
	l: &Launcher,
	path: &Path,
	cancel: &CancellationToken,
) -> Result<Prepared, AppError> {
	if !path.is_file() {
		return Err(AppError::coded(
			ErrorCode::FileNotFound,
			path.display().to_string(),
		));
	}
	let src = path.to_path_buf();
	let cache_dir = l.layout.cache_dir().join("modpacks");
	let token = cancel.clone();
	let (read, sha1, archive) = tokio::task::spawn_blocking(move || {
		let index = read_pack_sync(&src)?;
		check_cancel(&token)?;
		let sha1 = content::installed::sha1_file(&src)
			.map_err(|e| AppError::storage(format!("{}: {e}", src.display())))?;
		let archive = cache_dir.join(format!("{sha1}.mrpack"));
		if !archive.is_file() {
			let tmp = cache_dir.join(format!("{sha1}{TMP_SUFFIX}"));
			let copied = std::fs::create_dir_all(&cache_dir)
				.and_then(|()| copy_cancellable(&src, &tmp, &token))
				.and_then(|()| std::fs::rename(&tmp, &archive));
			if let Err(e) = copied {
				let _ = std::fs::remove_file(&tmp);
				check_cancel(&token)?;
				return Err(AppError::storage(format!("{}: {e}", archive.display())));
			}
		}
		Ok::<_, AppError>((index, sha1, archive))
	})
	.await
	.map_err(join_error)??;
	let token = sha1;
	let is_cf = matches!(read, ReadPack::Curseforge(_));
	let content = pack_content(l, read, cancel).await?;
	let index = content.index;
	let requirements = content.requirements;
	let mut link = ModpackLink {
		source: PackOrigin::File,
		project_id: None,
		version_id: None,
		title: Some(index.name.clone())
			.filter(|n| !n.trim().is_empty())
			.or_else(|| path.file_stem().map(|s| s.to_string_lossy().into_owned()))
			.unwrap_or_default(),
		version_number: index.version_id.clone(),
		icon_url: None,
		installed_at: 0,
	};
	// Архив есть в каталоге — сборку можно будет обновлять.
	let source = if is_cf {
		SourceKind::Curseforge
	} else {
		SourceKind::Modrinth
	};
	let catalog = l.sources.get(source);
	let fingerprint = if is_cf {
		let a = archive.clone();
		tokio::task::spawn_blocking(move || content::fingerprint::of_file(&a).ok())
			.await
			.map_err(join_error)?
	} else {
		None
	};
	let keys = [content::FileKey {
		sha1: token.clone(),
		fingerprint,
		project_id: None,
		channel: None,
	}];
	let identify = tokio::time::timeout(IDENTIFY_TIMEOUT, catalog.identify(&keys));
	match cancellable(cancel, async { Ok(identify.await) }).await? {
		Ok(Ok(found)) => {
			if let Some(version) = found.into_values().next() {
				link.source = origin_of(source);
				link.project_id = Some(version.project_id.clone());
				link.version_id = Some(version.id.clone());
				link.version_number = version.version_number.clone();
				let ids = [version.project_id];
				let projects = tokio::time::timeout(IDENTIFY_TIMEOUT, catalog.projects(&ids));
				if let Ok(Ok(hits)) = cancellable(cancel, async { Ok(projects.await) }).await?
					&& let Some(hit) = hits.into_iter().next()
				{
					link.title = hit.title;
					link.icon_url = hit.icon_url;
				}
			}
		}
		Ok(Err(err)) => log::info!("модпак с диска не опознан: {:?}", err.code),
		Err(_) => log::info!("модпак с диска не опознан: нет ответа"),
	}
	Ok(Prepared {
		token,
		archive,
		index,
		link,
		requirements,
		format: content.format,
		manual: content.converted.manual,
		manual_optional: content.converted.manual_optional,
		unresolved: content.converted.unresolved,
		titles: content.converted.titles,
	})
}

/// Модпак по токену из `modpack_inspect` (после перезапуска — из кэша на диске, как файл).
pub async fn by_token(l: &Launcher, token: &str) -> Result<Prepared, AppError> {
	if let Some(p) = l.packs.get(token) {
		return Ok(p);
	}
	if !fs_util::is_sha1_hex(token) {
		return Err(AppError::coded(
			ErrorCode::InvalidValue,
			format!("token: {token}"),
		));
	}
	let archive = cache_path(l, &token.to_ascii_lowercase());
	if !archive.is_file() {
		return Err(AppError::coded(
			ErrorCode::FileNotFound,
			format!("token: {token}"),
		));
	}
	prepare(
		l,
		&InspectSource::File(archive),
		Progress::silent(),
		&CancellationToken::new(),
	)
	.await
}

/// Описание для диалога установки.
pub async fn preview(
	l: &Launcher,
	p: &Prepared,
	cancel: &CancellationToken,
) -> Result<Preview, AppError> {
	let (chosen, _) = p.index.select(None);
	let optional_files: Vec<&mrpack::IndexFile> = p
		.index
		.files
		.iter()
		.filter(|f| f.client_side() == Side::Optional)
		.collect();
	// Названия необязательных файлов по sha1; без сети их не будет.
	let mut titles: HashMap<String, (String, Option<String>)> = p
		.index
		.files
		.iter()
		.filter_map(|f| Some((f.sha1()?.to_owned(), p.titles.get(&f.path)?.clone())))
		.collect();
	if !optional_files.is_empty() && p.format == PackFormat::Mrpack {
		let catalog = l.sources.get(SourceKind::Modrinth);
		let sha1s: Vec<String> = optional_files
			.iter()
			.filter_map(|f| f.sha1().map(str::to_owned))
			.collect();
		let keys = content::FileKey::of_sha1s(&sha1s);
		let identify = tokio::time::timeout(IDENTIFY_TIMEOUT, catalog.identify(&keys));
		if let Ok(Ok(found)) = cancellable(cancel, async { Ok(identify.await) }).await? {
			let mut ids: Vec<String> = found.values().map(|v| v.project_id.clone()).collect();
			ids.sort();
			ids.dedup();
			let projects = tokio::time::timeout(IDENTIFY_TIMEOUT, catalog.projects(&ids));
			if let Ok(Ok(hits)) = cancellable(cancel, async { Ok(projects.await) }).await? {
				let hits: HashMap<_, _> = hits.into_iter().map(|h| (h.id.clone(), h)).collect();
				for (sha1, version) in found {
					if let Some(hit) = hits.get(&version.project_id) {
						titles.insert(sha1, (hit.title.clone(), hit.icon_url.clone()));
					}
				}
			}
		}
	}
	let java_major = match l
		.meta
		.find_version(&p.requirements.game_version, cancel)
		.await
	{
		Ok(entry) => l
			.meta
			.version_info(&entry, cancel)
			.await
			.ok()
			.map(|i| i.java_major()),
		Err(_) => None,
	};
	check_cancel(cancel)?;
	Ok(Preview {
		token: p.token.clone(),
		name: p.index.name.clone(),
		version_number: p.link.version_number.clone(),
		summary: p.index.summary.clone(),
		game_version: p.requirements.game_version.clone(),
		loader: p.requirements.loader.clone(),
		project: match (
			source_of(p.link.source),
			&p.link.project_id,
			&p.link.version_id,
		) {
			(Some(source), Some(project), Some(version)) => Some(ProjectInfo {
				source,
				project_id: project.clone(),
				version_id: version.clone(),
				title: p.link.title.clone(),
				icon_url: p.link.icon_url.clone(),
			}),
			_ => None,
		},
		manual_count: p.manual.len(),
		mods: chosen
			.iter()
			.filter(|f| type_of(&f.path) == Some(ProjectType::Mod))
			.count(),
		download_bytes: chosen.iter().map(|f| f.file_size).sum(),
		java_major,
		optional: optional_files
			.into_iter()
			.map(|f| {
				let found = f.sha1().and_then(|s| titles.get(s));
				OptionalFile {
					path: f.path.clone(),
					size: f.file_size,
					title: found.map(|t| t.0.clone()),
					icon_url: found.and_then(|t| t.1.clone()),
					project_type: type_of(&f.path),
				}
			})
			.chain(p.manual.iter().filter_map(|f| {
				let path = f.dest_key().ok()?;
				p.manual_optional.contains(&path).then(|| OptionalFile {
					project_type: type_of(&path),
					path,
					size: f.size,
					title: Some(f.title.clone()),
					icon_url: f.icon_url.clone(),
				})
			}))
			.collect(),
	})
}

/// Проверяет версию игры и загрузчика. Версия загрузчика ищется как есть и как
/// `<версия игры>-<версия>`; не нашлась: `strict` — `loader_not_found`, иначе рекомендуемая.
pub async fn check_requirements(
	l: &Launcher,
	req: &mut Requirements,
	strict: bool,
) -> Result<(), AppError> {
	let cancel = CancellationToken::new();
	l.meta.find_version(&req.game_version, &cancel).await?;
	let kind = req.loader.kind;
	if kind == LoaderKind::Vanilla {
		req.loader.version = None;
		return Ok(());
	}
	let list = l
		.meta
		.loader_versions(kind, &req.game_version, &cancel)
		.await?
		.items;
	let not_found = |wanted: &str| {
		AppError::coded(
			ErrorCode::LoaderNotFound,
			format!(
				"{} {wanted} для Minecraft {}",
				kind.as_str(),
				req.game_version
			),
		)
	};
	if list.is_empty() {
		return Err(not_found("(любая)"));
	}
	if let Some(wanted) = req.loader.version.clone() {
		if list.iter().any(|v| v.id == wanted) {
			return Ok(());
		}
		let long = format!("{}-{wanted}", req.game_version);
		if list.iter().any(|v| v.id == long) {
			req.loader.version = Some(long);
		} else if strict {
			return Err(not_found(&wanted));
		} else {
			log::warn!(
				"{} {wanted} для {} нет, будет рекомендуемая",
				kind.as_str(),
				req.game_version
			);
			req.loader.version = None;
		}
	}
	Ok(())
}

/// Что изменит обновление (`modpack_update_preview`).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePreview {
	pub added: Vec<String>,
	pub updated: Vec<String>,
	pub removed: Vec<String>,
	/// Файлы контента не из модпака (останутся).
	pub user_files: usize,
	/// Файлы `overrides`, изменённые пользователем: заменятся (копия — в `backups/`).
	pub modified_overrides: Vec<String>,
	/// Размер копии сборки (если выбрать «Сначала сделать копию»).
	pub backup_bytes: u64,
}

/// Архив модпака: из кэша, а если его там нет — снова из каталога. Связь — записанная раньше:
/// без сети архив не опознать.
pub async fn locate(
	l: &Launcher,
	token: &str,
	link: &ModpackLink,
	progress: Arc<Progress>,
	cancel: &CancellationToken,
) -> Result<Prepared, AppError> {
	let mut prepared = if is_cached(l, token) {
		by_token(l, token).await?
	} else {
		let (Some(source), Some(project), Some(version)) =
			(source_of(link.source), &link.project_id, &link.version_id)
		else {
			return Err(archive_gone());
		};
		let source = InspectSource::Catalog {
			source,
			project_id: project.clone(),
			version_id: Some(version.clone()),
		};
		prepare(l, &source, progress, cancel).await?
	};
	prepared.link = link.clone();
	Ok(prepared)
}

fn is_cached(l: &Launcher, token: &str) -> bool {
	fs_util::is_sha1_hex(token) && cache_path(l, &token.to_ascii_lowercase()).is_file()
}

fn archive_gone() -> AppError {
	AppError::coded(ErrorCode::FileNotFound, pending::ARCHIVE_GONE)
}

fn version_mismatch() -> AppError {
	AppError::coded(ErrorCode::ContentIncompatible, pending::VERSION_MISMATCH)
}

/// Версия игры и загрузчик сборки подходят модпаку. `1.20.1-47.4.0` и `47.4.0` — одно и то же.
fn fits(instance: &Instance, req: &Requirements) -> bool {
	let version = |loader: &Loader| {
		loader
			.version
			.as_deref()
			.map(|v| super::loader_version(&req.game_version, v).unwrap_or_else(|_| v.to_owned()))
	};
	let same = match (version(&instance.loader), version(&req.loader)) {
		(Some(a), Some(b)) => a == b,
		_ => true,
	};
	instance.game_version == req.game_version && instance.loader.kind == req.loader.kind && same
}

/// Архив, из которого ставили сборку: сначала то, что человек выбрал сам (`picked`, последний —
/// в конце), потом самый свежий в кэше. Без выбора — только под версию игры и загрузчик сборки.
/// Имеющиеся файлы дополнение не трогает, поэтому другая сборка архива с тем же названием и
/// версией может только добавить недостающее. `false` — архив найден, но версии не те.
fn find_archive(
	packs_dir: &Path,
	instance: &Instance,
	picked: &[Picked],
) -> Option<(String, bool)> {
	let link = instance.modpack.as_ref()?;
	let from_file = link.source == PackOrigin::File;
	let mut best: Option<(bool, usize, std::time::SystemTime, String, bool)> = None;
	for entry in std::fs::read_dir(packs_dir).ok()?.flatten() {
		let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
		let Some(token) = name
			.strip_suffix(".mrpack")
			.filter(|t| fs_util::is_sha1_hex(t))
		else {
			continue;
		};
		let order = picked.iter().position(|p| p.token == token);
		// Модпак каталога без выбора человека скачивается снова.
		if order.is_none() && !from_file {
			continue;
		}
		let (title, version, req) = match read_pack_sync(&entry.path()) {
			Ok(ReadPack::Mrpack(index)) => {
				let req = index.requirements();
				(index.name, index.version_id, req)
			}
			Ok(ReadPack::Curseforge(m)) => {
				let req = m.requirements();
				(m.display_name(), m.version.unwrap_or_default(), req)
			}
			Err(_) => continue,
		};
		let same = if from_file {
			// Название пустое — сборку назвали по имени файла, в кэше оно не сохранилось.
			let named = title == link.title || (order.is_some() && title.trim().is_empty());
			named && version == link.version_number
		} else {
			// Каталог узнал файл; без сети — по названию и версии внутри архива.
			let known = order.and_then(|i| picked[i].version.as_ref());
			match known {
				Some(known) => *known == (link.source, link.version_id.clone()),
				None => {
					let version = version.trim();
					title.trim().eq_ignore_ascii_case(link.title.trim())
						&& !version.is_empty()
						&& link.version_number.contains(version)
				}
			}
		};
		if !same {
			continue;
		}
		let fit = req.is_ok_and(|r| fits(instance, &r));
		if order.is_none() && !fit {
			continue;
		}
		let time = entry
			.metadata()
			.and_then(|m| m.modified())
			.unwrap_or(std::time::UNIX_EPOCH);
		let candidate = (
			order.is_some(),
			order.unwrap_or(0),
			time,
			token.to_owned(),
			fit,
		);
		if best.as_ref().is_none_or(|b| *b < candidate) {
			best = Some(candidate);
		}
	}
	best.map(|(.., token, fit)| (token, fit))
}

pub fn task_info(action: PackAction, link: &ModpackLink) -> PackTask {
	PackTask {
		action,
		title: link.title.clone(),
		icon_url: link.icon_url.clone(),
		launcher: None,
	}
}

pub fn import_info(candidate: &Candidate) -> PackTask {
	PackTask {
		action: PackAction::Import,
		title: candidate.name.clone(),
		icon_url: candidate.icon.clone(),
		launcher: Some(candidate.launcher),
	}
}

pub async fn resolve_item(item: ImportItem) -> Result<Candidate, AppError> {
	tokio::task::spawn_blocking(move || {
		let mut c = super::launchers::resolve(&item)?;
		c.measure();
		Ok(c)
	})
	.await
	.map_err(join_error)?
}

/// Имя файла без версии: `sodium-fabric-0.5.8+mc1.20.1.jar` → `mods/sodium-fabric` (для пары
/// «удалён — добавлен» = «обновлён»).
fn stem(path: &str) -> String {
	let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
	let base: Vec<&str> = name
		.split(['-', '_', '+', ' '])
		.take_while(|p| {
			!p.trim_start_matches(['v', 'V'])
				.starts_with(|c: char| c.is_ascii_digit())
		})
		.collect();
	format!("{dir}/{}", base.join("-").to_ascii_lowercase())
}

/// Файлы индекса: что добавится, обновится и уберётся при переходе со старой версии на новую.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FilePlan {
	pub added: Vec<String>,
	pub updated: Vec<String>,
	pub removed: Vec<String>,
	/// Пары «старый путь → новый путь» среди `updated` (новая версия с другим именем файла).
	pub renamed: Vec<(String, String)>,
}

/// Сравнивает индексы (путь → sha1). Новая версия мода обычно с другим именем файла: пара
/// «убран — добавлен» с тем же началом имени ([`stem`]) считается обновлением (путь новой версии).
pub fn plan_files(old: &BTreeMap<String, String>, new: &BTreeMap<String, String>) -> FilePlan {
	let mut added: Vec<String> = new
		.keys()
		.filter(|p| !old.contains_key(*p))
		.cloned()
		.collect();
	let mut removed: Vec<String> = old
		.keys()
		.filter(|p| !new.contains_key(*p))
		.cloned()
		.collect();
	let mut updated: Vec<String> = new
		.iter()
		.filter(|(p, h)| old.get(*p).is_some_and(|o| o != *h))
		.map(|(p, _)| p.clone())
		.collect();
	let mut stems: HashMap<String, usize> = HashMap::new();
	for (i, p) in removed.iter().enumerate() {
		stems.entry(stem(p)).or_insert(i);
	}
	let mut paired = BTreeSet::new();
	let mut renamed = Vec::new();
	added.retain(|p| match stems.get(&stem(p)) {
		Some(i) if paired.insert(*i) => {
			updated.push(p.clone());
			renamed.push((removed[*i].clone(), p.clone()));
			false
		}
		_ => true,
	});
	let mut i = 0;
	removed.retain(|_| {
		let keep = !paired.contains(&i);
		i += 1;
		keep
	});
	updated.sort();
	renamed.sort();
	FilePlan {
		added,
		updated,
		removed,
		renamed,
	}
}

/// [`plan_files`] для показа, с теми же поблажками файлам игрока, что в [`plan_downloads`].
fn preview_plan(
	old: &BTreeMap<String, String>,
	new: &BTreeMap<String, String>,
	game_dir: &Path,
) -> FilePlan {
	let mut plan = plan_files(old, new);
	let kept = |p: &String| {
		mrpack::is_user_data(p) && fs_util::safe_join(game_dir, p).is_some_and(|f| f.exists())
	};
	plan.added.retain(|p| !kept(p));
	plan.updated.retain(|p| !kept(p));
	plan.removed.retain(|p| !mrpack::is_user_data(p));
	plan
}

/// Разница между установленным модпаком и новой версией.
pub async fn update_preview(
	l: &Launcher,
	instance: &Instance,
	prepared: &Prepared,
	optional: Option<Vec<String>>,
) -> Result<UpdatePreview, AppError> {
	let instance_dir = l.layout.instance_dir(&instance.id);
	let old = previous_state(l, instance, &instance_dir).await?;
	let optional = optional.unwrap_or_else(|| prepared.default_optional(&old));
	let (files, _) = prepared.index.select(Some(&optional));
	let new: BTreeMap<String, String> = files
		.iter()
		.filter_map(|f| Some((f.path.clone(), f.sha1()?.to_owned())))
		.collect();
	let game_dir = l.layout.game_dir(&instance.id);
	let FilePlan {
		added,
		updated,
		removed,
		..
	} = preview_plan(&old.files, &new, &game_dir);

	let archive = prepared.archive.clone();
	let prefixes = prepared.override_prefixes();
	let old_files = old.files.clone();
	let old_overrides = old.overrides.clone();
	let dir = instance_dir.clone();
	let (user_files, modified_overrides, backup_bytes) = tokio::task::spawn_blocking(move || {
		let prefix_refs: Vec<&str> = prefixes.iter().map(String::as_str).collect();
		let user = content::installed::scan(&game_dir)
			.iter()
			.filter(|f| !old_files.contains_key(&f.key) && !old_overrides.contains_key(&f.key))
			.count();
		let modified: Vec<String> = mrpack::override_paths(&archive, &prefix_refs)
			.into_iter()
			.filter(|rel| !mrpack::is_user_data(rel))
			.filter(|rel| {
				let Some(path) = fs_util::safe_join(&game_dir, rel) else {
					return false;
				};
				path.is_file()
					&& content::installed::sha1_file(&path)
						.is_ok_and(|h| old_overrides.get(rel) != Some(&h))
			})
			.collect();
		(user, modified, super::launchers::dir_size(&dir))
	})
	.await
	.map_err(join_error)?;
	Ok(UpdatePreview {
		added,
		updated,
		removed,
		user_files,
		modified_overrides,
		backup_bytes,
	})
}

/// Необязательные файлы для обновления по умолчанию: все, кроме невыбранных в прошлый раз.
pub fn default_optional(index: &Index, old: &PackState) -> Vec<String> {
	index
		.files
		.iter()
		.filter(|f| f.client_side() == Side::Optional)
		.map(|f| f.path.clone())
		.filter(|p| !old.excluded.contains(p))
		.collect()
}

/// Как класть файлы модпака.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Apply {
	Full,
	/// Повтор после предупреждений: только эти файлы индекса, `overrides` не трогать.
	Repair(BTreeSet<String>),
	/// Дополнить сборку, с которой уже играли: всё, что есть, остаётся как есть.
	Fill,
}

/// Что делает задача.
pub enum Work {
	Install {
		prepared: Prepared,
		optional: Vec<String>,
		how: Apply,
	},
	/// Продолжение прерванного: архив или папка ищутся уже в задаче.
	Resume {
		work: PendingWork,
		fill: bool,
		mode: InstallMode,
	},
	Update {
		prepared: Prepared,
		optional: Vec<String>,
		/// Сначала копия сборки с этим названием.
		backup: Option<String>,
		/// Повтор после предупреждений: только эти файлы индекса, `overrides` не трогать.
		only: Option<BTreeSet<String>>,
	},
	Import {
		candidate: Candidate,
		include: Vec<Category>,
		/// Повтор после предупреждений: только эти файлы.
		only: Option<BTreeSet<String>>,
	},
}

/// Начатая задача: сборка занята, строка в списке загрузок есть.
pub struct Started {
	pub instance_id: String,
	pub task_id: String,
	pub cancel: CancellationToken,
	/// Задача сама создала сборку: при отмене та удаляется, если в ней нет ничего чужого.
	/// У повтора и продолжения — всегда `false`.
	pub fresh: bool,
}

/// Начинает продолжение прерванной работы. `None` — продолжать нечего.
pub async fn begin_resume(
	l: &Launcher,
	id: &str,
	mode: InstallMode,
) -> Result<Option<(Started, Work)>, AppError> {
	let instance = l.instances.get(id).await?;
	if instance.install_state == InstallState::Installing {
		return Ok(None);
	}
	let dir = l.layout.instance_dir(id);
	let (work, fill) = match pending::read(&dir) {
		Mark::Work(work) => (work, false),
		Mark::None if !pending::is_suspected(&instance, &dir) => return Ok(None),
		Mark::None => (unknown_install(l, &instance).await?, true),
		// Отметка не читается: восстанавливаем, что можно, по следам в сборке.
		Mark::Broken => match (pending::guess(&instance, &dir), &instance.imported_from) {
			(Unfinished::Import, Some(from)) => {
				let item = ImportItem {
					path: from.path.clone(),
					launcher: from.launcher,
					profile: from.profile.clone(),
					game_version: None,
					loader: None,
				};
				let include = Category::ALL.to_vec();
				(PendingWork::Import { item, include }, false)
			}
			(Unfinished::Install, _) if instance.modpack.is_some() => {
				(unknown_install(l, &instance).await?, true)
			}
			_ => return Err(AppError::coded(ErrorCode::NotInstalled, pending::LOST)),
		},
	};
	let (request, info) = match &work {
		PendingWork::Install {
			token,
			link,
			optional,
		}
		| PendingWork::Update {
			token,
			link,
			optional,
		} => {
			if link.source == PackOrigin::File && !is_cached(l, token) {
				return Err(archive_gone());
			}
			let (token, optional) = (token.clone(), optional.clone());
			if matches!(work, PendingWork::Update { .. }) {
				(
					PackRequest::Update { token, optional },
					task_info(PackAction::Update, link),
				)
			} else {
				(
					PackRequest::Install { token, optional },
					task_info(PackAction::Install, link),
				)
			}
		}
		PendingWork::Import { item, include } => (
			PackRequest::Import {
				item: item.clone(),
				include: include.clone(),
			},
			import_info(&resolve_item(item.clone()).await?),
		),
	};
	log::info!("сборка {id}: продолжаем прерванное");
	let started = begin(l, id, request, info, false, Start::Resume).await?;
	Ok(Some((started, Work::Resume { work, fill, mode })))
}

/// Продолжение для «Повторить» из списка загрузок. `None` — докачка после предупреждений или
/// новое обновление. Ставить модпак с начала поверх законченной сборки нельзя.
pub async fn resume_for_retry(
	l: &Launcher,
	instance: &Instance,
	request: &PackRequest,
	repair: bool,
) -> Result<Option<(Started, Work)>, AppError> {
	let dir = l.layout.instance_dir(&instance.id);
	let install = matches!(request, PackRequest::Install { .. });
	if install && instance.modpack.is_none() {
		return Err(AppError::coded(
			ErrorCode::ModpackNotLinked,
			instance.id.clone(),
		));
	}
	let marked = pending::exists(&dir);
	if (marked || (install && !repair))
		&& let Some(resumed) = begin_resume(l, &instance.id, InstallMode::Install).await?
	{
		return Ok(Some(resumed));
	}
	if !repair && !matches!(request, PackRequest::Update { .. }) {
		return Err(AppError::coded(
			ErrorCode::InvalidValue,
			"установка уже закончена",
		));
	}
	Ok(None)
}

/// Можно ли обновлять: поверх незаконченной работы — нет. Исключение — обновление, цель которого
/// уже не узнать: новую версию выбирает человек.
pub fn update_start(l: &Launcher, instance: &Instance) -> Result<Start, AppError> {
	let dir = l.layout.instance_dir(&instance.id);
	match pending::read(&dir) {
		Mark::None => Ok(Start::Plain),
		Mark::Broken if pending::guess(instance, &dir) == Unfinished::Update => Ok(Start::Resume),
		_ => Err(AppError::coded(
			ErrorCode::NotInstalled,
			pending::NOT_FINISHED,
		)),
	}
}

/// Установка модпака, о которой осталась только связь. Выбор необязательных неизвестен — берутся
/// все; кладётся только недостающее.
async fn unknown_install(l: &Launcher, instance: &Instance) -> Result<PendingWork, AppError> {
	let link = instance
		.modpack
		.clone()
		.ok_or_else(|| AppError::coded(ErrorCode::ModpackNotLinked, instance.id.clone()))?;
	let dir = l.layout.cache_dir().join("modpacks");
	let wanted = instance.clone();
	let picked = l.packs.picked();
	let found = tokio::task::spawn_blocking(move || find_archive(&dir, &wanted, &picked))
		.await
		.map_err(join_error)?;
	let token = match found {
		Some((token, true)) => token,
		Some((_, false)) => return Err(version_mismatch()),
		None if link.source == PackOrigin::File => return Err(archive_gone()),
		None => String::new(),
	};
	Ok(PendingWork::Install {
		token,
		link,
		optional: Vec::new(),
	})
}

async fn resolve_resume(
	l: &Launcher,
	id: &str,
	work: PendingWork,
	fill: bool,
	progress: Arc<Progress>,
	cancel: &CancellationToken,
) -> Result<Work, AppError> {
	let (token, link, mut optional, update) = match work {
		PendingWork::Install {
			token,
			link,
			optional,
		} => (token, link, optional, false),
		PendingWork::Update {
			token,
			link,
			optional,
		} => (token, link, optional, true),
		PendingWork::Import { item, include } => {
			return Ok(Work::Import {
				candidate: resolve_item(item).await?,
				include,
				only: None,
			});
		}
	};
	let mut prepared = locate(l, &token, &link, progress, cancel).await?;
	check_requirements(l, &mut prepared.requirements, true).await?;
	if fill {
		// Моды для другой версии игры сборку бы сломали.
		if !fits(&l.instances.get(id).await?, &prepared.requirements) {
			return Err(version_mismatch());
		}
		optional = prepared.default_optional(&PackState::default());
	}
	Ok(if update {
		Work::Update {
			prepared,
			optional,
			backup: None,
			only: None,
		}
	} else {
		Work::Install {
			prepared,
			optional,
			how: if fill { Apply::Fill } else { Apply::Full },
		}
	})
}

/// Как начинается задача по отношению к отметке о незаконченной работе.
pub enum Start {
	/// Новая сборка: отметка пишется до начала.
	New(PendingWork),
	/// Законченная сборка: чужая незаконченная работа — отказ.
	Plain,
	/// Продолжение: отметка уже есть.
	Resume,
}

/// Занимает сборку и ставит задачу. Под замком контента: задачи контента не пересекутся с ней.
pub async fn begin(
	l: &Launcher,
	instance_id: &str,
	request: PackRequest,
	info: PackTask,
	fresh: bool,
	start: Start,
) -> Result<Started, AppError> {
	let _content = l.content_locks.lock(instance_id).await;
	if l.downloads.has_active_content(instance_id) {
		return Err(AppError::coded(
			ErrorCode::InstanceBusy,
			instance_id.to_owned(),
		));
	}
	let dir = l.layout.instance_dir(instance_id);
	if !matches!(start, Start::Resume) && pending::exists(&dir) {
		return Err(AppError::coded(
			ErrorCode::NotInstalled,
			pending::NOT_FINISHED,
		));
	}
	let cancel = l.instances.begin_task(instance_id)?;
	if let Start::New(mark) = start
		&& let Err(err) = pending::save(&dir, &mark)
	{
		l.instances.end_task(instance_id);
		return Err(err);
	}
	let task_id = l.downloads.begin(
		Target::Pack {
			instance_id: instance_id.to_owned(),
			request,
			info,
		},
		cancel.clone(),
	);
	Ok(Started {
		instance_id: instance_id.to_owned(),
		task_id,
		cancel,
		fresh,
	})
}

/// Откуда установка берёт файлы: всё остальное в папке игры — чужое.
enum OwnFiles {
	Pack(Box<Prepared>),
	Import(PathBuf),
}

impl OwnFiles {
	fn of(work: &Work) -> Option<Self> {
		match work {
			Work::Install { prepared, .. } => Some(Self::Pack(Box::new(prepared.clone()))),
			Work::Import { candidate, .. } => Some(Self::Import(candidate.game_dir.clone())),
			Work::Update { .. } | Work::Resume { .. } => None,
		}
	}

	/// В папке игры нет ничего, кроме файлов установки. Не прочиталось — считаем, что есть.
	fn cover(&self, game_dir: &Path) -> bool {
		let known: BTreeSet<String> = match self {
			Self::Pack(prepared) => {
				let prefixes = prepared.override_prefixes();
				let prefixes: Vec<&str> = prefixes.iter().map(String::as_str).collect();
				let index = prepared.index.files.iter().map(|f| f.path.to_lowercase());
				mrpack::override_paths(&prepared.archive, &prefixes)
					.iter()
					.map(|p| p.to_lowercase())
					.chain(index)
					.collect()
			}
			Self::Import(_) => BTreeSet::new(),
		};
		let mut stack = vec![String::new()];
		while let Some(dir) = stack.pop() {
			let entries = match std::fs::read_dir(game_dir.join(&dir)) {
				Ok(entries) => entries,
				Err(err) if dir.is_empty() && err.kind() == std::io::ErrorKind::NotFound => {
					return true;
				}
				Err(_) => return false,
			};
			for entry in entries {
				let Ok(entry) = entry else { return false };
				let Ok(kind) = entry.file_type() else {
					return false;
				};
				let name = entry.file_name().to_string_lossy().into_owned();
				let rel = format!("{dir}{name}");
				// Ресурсы старых версий игры кладёт установка игры.
				if kind.is_dir() && rel != "resources" {
					stack.push(format!("{rel}/"));
				} else if kind.is_file() {
					let temporary = name.ends_with(mrpack::PACK_TMP_SUFFIX)
						|| crate::download::is_part_name(&name);
					let own = match self {
						Self::Pack(_) => known.contains(&rel.to_lowercase()),
						Self::Import(from) => from.join(&rel).is_file(),
					};
					if !own && !temporary {
						return false;
					}
				} else if !kind.is_dir() {
					return false;
				}
			}
		}
		true
	}
}

/// Сборку можно удалить при отмене: в неё не играли и своего в неё не клали.
async fn only_own_files(l: &Launcher, id: &str, source: Option<OwnFiles>) -> bool {
	let played = l
		.instances
		.get(id)
		.await
		.map_or(true, |i| i.last_played_at.is_some());
	let Some(source) = source.filter(|_| !played) else {
		return false;
	};
	let dir = l.layout.game_dir(id);
	tokio::task::spawn_blocking(move || source.cover(&dir))
		.await
		.unwrap_or(false)
}

/// Задача целиком. `true` — готово.
pub async fn run(
	l: Arc<Launcher>,
	started: Started,
	work: Work,
	events: Arc<dyn InstallEvents>,
) -> bool {
	let Started {
		instance_id: id,
		task_id,
		cancel,
		fresh,
	} = started;
	events.changed(l.instances.list().await);
	let source = if fresh { OwnFiles::of(&work) } else { None };
	let result = work_run(&l, &id, &task_id, work, &events, &cancel).await;

	let finished = match &result {
		Ok(_) => InstallResult::Installed,
		Err(err) if err.code == ErrorCode::Cancelled => InstallResult::Cancelled,
		Err(_) => InstallResult::Failed,
	};
	match &result {
		Ok((failed, manual)) => log::info!(
			"модпак {id}: готово, не получилось файлов: {}, вручную: {}",
			failed.len(),
			manual.len()
		),
		Err(err) => log::warn!(
			"модпак {id}: {:?} {}",
			err.code,
			err.details.as_deref().unwrap_or("")
		),
	}
	if finished != InstallResult::Installed {
		let unfinished = pending::exists(&l.layout.instance_dir(&id));
		let _ = l
			.instances
			.modify(&id, |inst| {
				// Без отметки файлы модпака не тронуты, и прежняя сборка рабочая.
				inst.install_state = match (finished, inst.installed.is_some()) {
					_ if unfinished => InstallState::Failed,
					(InstallResult::Failed, true) if !fresh => InstallState::Installed,
					(InstallResult::Failed, _) => InstallState::Failed,
					(_, true) => InstallState::Installed,
					(_, false) => InstallState::NotInstalled,
				};
				Ok(())
			})
			.await;
	}
	l.instances.end_task(&id);
	let mut removed = false;
	if finished == InstallResult::Cancelled && fresh {
		// Как в `instance_remove`.
		let _content = l.content_locks.lock(&id).await;
		if l.downloads.has_active_content(&id) {
			log::warn!("модпак {id}: недоустановленная сборка не удалена: идёт установка контента");
		} else if !only_own_files(&l, &id, source).await {
			log::warn!("модпак {id}: недоустановленная сборка не удалена: в ней есть чужие файлы");
		} else {
			l.watch.stop_if(&id);
			match l.instances.remove(&id).await {
				Ok(()) => {
					removed = true;
					l.games.forget(&id);
				}
				Err(err) => log::warn!("модпак {id}: недоустановленная сборка не удалена: {err}"),
			}
		}
	}
	let download_result = match result {
		Ok((failed, manual)) => {
			if !failed.is_empty() || !manual.is_empty() {
				l.downloads.annotate(&task_id, |t| {
					t.warnings = Some(Warnings {
						failed,
						manual,
						unlinked: false,
					});
				});
			}
			Ok(())
		}
		Err(err) => Err(err),
	};
	l.downloads.finish(&task_id, download_result.clone());
	if removed {
		l.downloads.forget_instance(&id);
	}
	events.changed(l.instances.list().await);
	if !removed {
		events.finished(InstallFinished {
			instance_id: id,
			result: finished,
			error: download_result
				.err()
				.filter(|e| e.code != ErrorCode::Cancelled),
		});
	}
	finished == InstallResult::Installed
}

async fn work_run(
	l: &Arc<Launcher>,
	id: &str,
	task_id: &str,
	work: Work,
	events: &Arc<dyn InstallEvents>,
	cancel: &CancellationToken,
) -> Result<(Vec<FailedFile>, Vec<ManualFile>), AppError> {
	let reporter = Reporter::new(id.to_owned(), events.clone()).tracked(Tracked {
		downloads: l.downloads.clone(),
		task_id: task_id.to_owned(),
	});
	let instance_dir = l.layout.instance_dir(id);
	let game_dir = l.layout.game_dir(id);
	let mut manual: Vec<ManualFile> = Vec::new();
	let mut mode = InstallMode::Install;
	let work = match work {
		Work::Resume {
			work,
			fill,
			mode: wanted,
		} => {
			mode = wanted;
			let progress = reporter.stage(InstallStage::Metadata, 0.0, 0.0);
			resolve_resume(l, id, work, fill, progress, cancel).await?
		}
		other => other,
	};
	let ((installed, loader_version), failed) = match work {
		Work::Resume { .. } => return Err(AppError::unknown("продолжение не разобрано")),
		Work::Install {
			prepared,
			optional,
			how,
		} => {
			// Сборку могли отвязать, пока задача начиналась.
			if l.instances.get(id).await?.modpack.is_none() {
				return Err(AppError::coded(ErrorCode::ModpackNotLinked, id.to_owned()));
			}
			if how == Apply::Full {
				require_version(l, id, &prepared.requirements).await?;
			}
			let repair = matches!(how, Apply::Repair(_));
			if repair {
				check_repair(&l.instances.get(id).await?, &prepared)?;
			}
			let game = install_game(l, id, events, task_id, cancel, 0.0, None, mode).await?;
			// Повтор: прошлое состояние нужно, чтобы не перезаписать данные игрока.
			let old = if repair {
				load_state_async(&instance_dir).await?
			} else {
				None
			};
			let (state, failed) = apply_pack(
				l,
				&prepared,
				&optional,
				old.as_ref(),
				&how,
				&instance_dir,
				&game_dir,
				&reporter,
				cancel,
			)
			.await?;
			let state = merge_repaired(state, old);
			if finish_link(l, id, &prepared.link, repair).await? {
				super::save_state(&instance_dir, &state)?;
			}
			manual = save_manual(l, id, &prepared, &optional, repair).await;
			(game, failed)
		}
		Work::Update {
			prepared,
			optional,
			backup,
			only,
		} => {
			let repair = only.is_some();
			let current = l.instances.get(id).await?;
			// Отвязка могла проскочить между проверкой в `modpack_update` и началом задачи.
			if current.modpack.is_none() {
				return Err(AppError::coded(ErrorCode::ModpackNotLinked, id.to_owned()));
			}
			if repair {
				check_repair(&current, &prepared)?;
			}
			let mut start = 0.0;
			if let Some(name) = backup.filter(|_| !repair) {
				reporter.stage(InstallStage::Copying, 0.0, 10.0);
				let copy = l.instances.duplicate_while_busy(id, &name).await?;
				log::info!("модпак {id}: копия перед обновлением — {}", copy.id);
				events.changed(l.instances.list().await);
				start = 10.0;
			}
			let old = previous_state(l, &current, &instance_dir).await?;
			let req = prepared.requirements.clone();
			let switch = !repair
				&& (current.game_version != req.game_version || current.loader != req.loader);
			// Новая версия пишется в сборку только перед заменой файлов: до этого отмена ничего не портит.
			let target = switch.then_some(&req);
			let game = install_game(l, id, events, task_id, cancel, start, target, mode).await?;
			check_cancel(cancel)?;
			if !repair {
				pending::save(
					&instance_dir,
					&PendingWork::Update {
						token: prepared.token.clone(),
						link: prepared.link.clone(),
						optional: optional.clone(),
					},
				)?;
			}
			if switch {
				let (installed, loader_version) = game.clone();
				l.instances
					.modify(id, |inst| {
						inst.game_version = req.game_version.clone();
						inst.loader = req.loader.clone();
						if inst.loader.version.is_none() {
							inst.loader.version = loader_version;
						}
						inst.installed = Some(installed);
						inst.install_state = InstallState::Installed;
						Ok(())
					})
					.await?;
				log::info!(
					"модпак {id}: сборка переходит на {} {:?}",
					req.game_version,
					req.loader.kind
				);
			}
			let (state, failed) = apply_pack(
				l,
				&prepared,
				&optional,
				Some(&old),
				&only.map_or(Apply::Full, Apply::Repair),
				&instance_dir,
				&game_dir,
				&reporter,
				cancel,
			)
			.await?;
			let state = if repair {
				merge_repaired(state, Some(old))
			} else {
				state
			};
			if finish_link(l, id, &prepared.link, repair).await? {
				super::save_state(&instance_dir, &state)?;
			}
			manual = save_manual(l, id, &prepared, &optional, repair).await;
			(game, failed)
		}
		Work::Import {
			candidate,
			include,
			only,
		} => {
			if only.is_some() {
				check_import_repair(&l.instances.get(id).await?, &candidate)?;
			}
			let game = install_game(l, id, events, task_id, cancel, 0.0, None, mode).await?;
			let progress = reporter.stage(InstallStage::Copying, GAME_END, 99.0);
			let from = candidate.game_dir.clone();
			let to = game_dir.clone();
			let token = cancel.clone();
			let failed = tokio::task::spawn_blocking(move || {
				copy_selected(&from, &to, &include, only.as_ref(), &progress, &token)
			})
			.await
			.map_err(join_error)??;
			(game, failed)
		}
	};
	reporter.stage(InstallStage::Finishing, 99.0, 100.0);
	// До «установлена»: с оставшейся отметкой следующая установка перезаписала бы файлы игрока.
	pending::clear(&instance_dir)?;
	l.instances
		.modify(id, |inst| {
			inst.install_state = InstallState::Installed;
			inst.installed = Some(installed);
			if inst.loader.version.is_none() {
				inst.loader.version = loader_version;
			}
			Ok(())
		})
		.await?;
	Ok((failed, manual))
}

/// Повтор после предупреждений кладёт файлы той же версии модпака в неизменившуюся сборку.
pub fn check_repair(instance: &Instance, prepared: &Prepared) -> Result<(), AppError> {
	let version = |link: &ModpackLink| link.version_id.clone();
	let same_pack = match (
		instance.modpack.as_ref().and_then(version),
		version(&prepared.link),
	) {
		(Some(a), Some(b)) => a == b,
		_ => true,
	};
	if same_pack && fits(instance, &prepared.requirements) {
		Ok(())
	} else {
		Err(version_mismatch())
	}
}

/// То же для переноса. Другая версия того же загрузчика модам не мешает.
pub fn check_import_repair(instance: &Instance, candidate: &Candidate) -> Result<(), AppError> {
	let same_game = candidate
		.game_version
		.as_ref()
		.is_none_or(|v| *v == instance.game_version);
	let same_loader = candidate
		.loader
		.as_ref()
		.is_none_or(|l| l.kind == instance.loader.kind);
	if same_game && same_loader {
		Ok(())
	} else {
		Err(version_mismatch())
	}
}

/// Версия игры и загрузчик сборки — те, что нужны модпаку: их могли сменить, пока установка ждала.
async fn require_version(l: &Launcher, id: &str, req: &Requirements) -> Result<(), AppError> {
	let current = l.instances.get(id).await?;
	if fits(&current, req) {
		return Ok(());
	}
	l.instances
		.modify(id, |inst| {
			inst.game_version = req.game_version.clone();
			inst.loader = req.loader.clone();
			inst.installed = None;
			Ok(())
		})
		.await?;
	Ok(())
}

/// Ручные файлы модпака (при этом выборе необязательных) — в ждущие сборки.
async fn save_manual(
	l: &Launcher,
	id: &str,
	prepared: &Prepared,
	optional: &[String],
	repair: bool,
) -> Vec<ManualFile> {
	let mut manual = prepared.manual_for(optional);
	if manual.is_empty() {
		return manual;
	}
	let _guard = l.content_locks.lock(id).await;
	let dir = l.layout.instance_dir(id);
	if repair {
		// Новых ждущих повтор не добавляет: часть уже положили или убрали.
		let waiting = tokio::task::spawn_blocking(move || crate::content::manual::load(&dir))
			.await
			.unwrap_or_default();
		manual.retain(|f| waiting.iter().any(|w| w.sha1.eq_ignore_ascii_case(&f.sha1)));
		return manual;
	}
	let files = manual.clone();
	match tokio::task::spawn_blocking(move || crate::content::manual::add_waiting(&dir, &files))
		.await
	{
		Ok(Ok(_)) => {}
		Ok(Err(err)) => log::warn!("модпак {id}: ждущие файлы не записаны: {:?}", err.code),
		Err(err) => log::warn!("модпак {id}: ждущие файлы не записаны: {err}"),
	}
	manual
}

async fn load_state_async(instance_dir: &Path) -> Result<Option<PackState>, AppError> {
	let dir = instance_dir.to_path_buf();
	tokio::task::spawn_blocking(move || super::load_state(&dir))
		.await
		.map_err(join_error)?
}

/// Повтор добавляет только свои файлы: остальное — как в прошлый раз.
fn merge_repaired(state: PackState, old: Option<PackState>) -> PackState {
	match old {
		Some(mut old) => {
			old.files.extend(state.files);
			old
		}
		None => state,
	}
}

/// [`set_link`]; повтор связь не меняет.
async fn finish_link(
	l: &Launcher,
	id: &str,
	link: &ModpackLink,
	repair: bool,
) -> Result<bool, AppError> {
	if repair {
		Ok(l.instances.get(id).await?.modpack.is_some())
	} else {
		set_link(l, id, link).await
	}
}

/// Записывает версию модпака. Сборку успели отвязать — `false`, связь не возвращаем.
async fn set_link(l: &Launcher, id: &str, link: &ModpackLink) -> Result<bool, AppError> {
	let mut link = link.clone();
	link.installed_at = super::now_ms();
	let mut linked = false;
	l.instances
		.modify(id, |inst| {
			if inst.modpack.is_some() {
				inst.modpack = Some(link);
				linked = true;
			}
			Ok(())
		})
		.await?;
	if !linked {
		log::info!("модпак {id}: сборку отвязали во время задачи, связь не восстанавливается");
	}
	Ok(linked)
}

/// Игра и загрузчик (`start`–60 %), в общей очереди установок. В сборку не записывается.
/// `target` — поставить другие версию игры и загрузчик (обновление модпака на них).
#[allow(clippy::too_many_arguments)]
async fn install_game(
	l: &Arc<Launcher>,
	id: &str,
	events: &Arc<dyn InstallEvents>,
	task_id: &str,
	cancel: &CancellationToken,
	start: f32,
	target: Option<&Requirements>,
	mode: InstallMode,
) -> Result<(Installed, Option<String>), AppError> {
	let reporter = Reporter::new(id.to_owned(), events.clone())
		.tracked(Tracked {
			downloads: l.downloads.clone(),
			task_id: task_id.to_owned(),
		})
		.scaled(start, GAME_END);
	let _queue = match l.install_lock.try_lock() {
		Ok(guard) => guard,
		Err(_) => {
			reporter.stage(InstallStage::Queued, 0.0, 0.0);
			tokio::select! {
				_ = cancel.cancelled() => return Err(AppError::new(ErrorCode::Cancelled)),
				g = l.install_lock.lock() => g,
			}
		}
	};
	let mut instance = l.instances.get(id).await?;
	if let Some(req) = target {
		instance.game_version = req.game_version.clone();
		instance.loader = req.loader.clone();
		instance.installed = None;
	}
	install_files(l, &instance, mode, &reporter, cancel).await
}

/// Что модпак положил раньше. Без `modpack.json` (перенос) индекс берётся из архива версии.
async fn previous_state(
	l: &Launcher,
	instance: &Instance,
	instance_dir: &Path,
) -> Result<PackState, AppError> {
	let dir = instance_dir.to_path_buf();
	let stored = tokio::task::spawn_blocking(move || super::load_state(&dir))
		.await
		.map_err(join_error)??;
	if let Some(state) = stored {
		return Ok(state);
	}
	let link = instance.modpack.as_ref();
	let (Some(source), Some(project), Some(version)) = (
		link.and_then(|m| source_of(m.source)),
		link.and_then(|m| m.project_id.clone()),
		link.and_then(|m| m.version_id.clone()),
	) else {
		return Ok(PackState::default());
	};
	let old = prepare_catalog(
		l,
		source,
		&project,
		Some(&version),
		Progress::silent(),
		&CancellationToken::new(),
	)
	.await;
	match old {
		Ok(p) => Ok(PackState {
			files: p
				.index
				.files
				.iter()
				.filter_map(|f| Some((f.path.clone(), f.sha1()?.to_owned())))
				.collect(),
			..PackState::default()
		}),
		Err(err) => {
			log::warn!("прошлая версия модпака не получена: {:?}", err.code);
			Ok(PackState::default())
		}
	}
}

/// Что качать из индекса модпака.
#[derive(Debug, Default)]
struct PlannedDownloads {
	/// Для `modpack.json`: путь → sha1.
	files: BTreeMap<String, String>,
	/// Путь от папки игры, задание, sha512.
	jobs: Vec<(String, Job, Option<String>)>,
	/// Адрес не из разрешённых.
	failed: Vec<FailedFile>,
}

fn disabled_path(path: &Path) -> PathBuf {
	PathBuf::from(format!(
		"{}{}",
		path.display(),
		content::installed::DISABLED_SUFFIX
	))
}

/// Задания на файлы индекса. При обновлении файлы игрока не перезаписываются, а выключенный
/// мод остаётся выключенным и в новой версии.
#[cfg(test)]
fn plan_downloads(
	files: &[&mrpack::IndexFile],
	game_dir: &Path,
	old: Option<&PackState>,
) -> Result<PlannedDownloads, AppError> {
	plan_downloads_in(files, game_dir, old, &mrpack::ALLOWED_HOSTS)
}

/// [`plan_downloads`] с хостами формата модпака (`.mrpack` — свои, CurseForge — CDN CurseForge).
fn plan_downloads_in(
	files: &[&mrpack::IndexFile],
	game_dir: &Path,
	old: Option<&PackState>,
	hosts: &[&str],
) -> Result<PlannedDownloads, AppError> {
	let renamed_from: HashMap<String, String> = match old {
		Some(old) => {
			let new: BTreeMap<String, String> = files
				.iter()
				.filter_map(|f| Some((f.path.clone(), f.sha1()?.to_owned())))
				.collect();
			plan_files(&old.files, &new)
				.renamed
				.into_iter()
				.map(|(from, to)| (to, from))
				.collect()
		}
		None => HashMap::new(),
	};
	let mut planned = PlannedDownloads::default();
	for file in files {
		let sha1 = file.sha1().unwrap_or_default().to_owned();
		let path = fs_util::safe_join(game_dir, &file.path)
			.ok_or_else(|| invalid(format!("небезопасный путь: {}", file.path)))?;
		if let Some(old) = old
			&& mrpack::is_user_data(&file.path)
			&& path.exists()
		{
			if let Some(hash) = old.files.get(&file.path) {
				planned.files.insert(file.path.clone(), hash.clone());
			}
			continue;
		}
		planned.files.insert(file.path.clone(), sha1.clone());
		let Some(url) = file.allowed_url_in(hosts) else {
			planned.failed.push(FailedFile {
				path: file.path.clone(),
				error: AppError::coded(
					ErrorCode::DownloadFailed,
					format!("адрес не из разрешённых: {}", file.downloads.join(", ")),
				),
			});
			continue;
		};
		let disabled = disabled_path(&path);
		let was_disabled = if path.exists() {
			false
		} else if disabled.is_file() {
			true
		} else {
			renamed_from
				.get(&file.path)
				.and_then(|from| fs_util::safe_join(game_dir, from))
				.is_some_and(|from| !from.exists() && disabled_path(&from).is_file())
		};
		planned.jobs.push((
			file.path.clone(),
			Job {
				url: url.to_owned(),
				path: if was_disabled { disabled } else { path },
				sha1: Some(sha1),
				size: (file.file_size > 0).then_some(file.file_size),
			},
			file.sha512().map(str::to_owned),
		));
	}
	Ok(planned)
}

/// Убирает задания на файлы, которые уже есть (и выключенные), если `skip_present`, и возвращает
/// файлы `overrides`, которые класть не надо. Мод, вместо которого игрок поставил другую версию,
/// не возвращается.
fn keep_present(
	planned: &mut PlannedDownloads,
	prepared: &Prepared,
	game_dir: &Path,
	skip_present: bool,
) -> BTreeSet<String> {
	let prefixes = prepared.override_prefixes();
	let prefixes: Vec<&str> = prefixes.iter().map(String::as_str).collect();
	let overrides = mrpack::override_paths(&prepared.archive, &prefixes);
	let known: BTreeSet<&str> = prepared
		.index
		.files
		.iter()
		.map(|f| f.path.as_str())
		.chain(overrides.iter().map(String::as_str))
		.collect();
	let mut own = BTreeSet::new();
	for folder in CONTENT_FOLDERS {
		let Ok(entries) = std::fs::read_dir(game_dir.join(folder)) else {
			continue;
		};
		for entry in entries.flatten() {
			let name = entry.file_name().to_string_lossy().into_owned();
			let name = name
				.strip_suffix(content::installed::DISABLED_SUFFIX)
				.unwrap_or(&name);
			let rel = format!("{folder}{name}");
			if !known.contains(rel.as_str()) {
				own.insert(stem(&rel));
			}
		}
	}
	let present = |rel: &str| {
		fs_util::safe_join(game_dir, rel).is_some_and(|p| p.exists() || disabled_path(&p).exists())
	};
	let replaced = |rel: &str| {
		CONTENT_FOLDERS.iter().any(|f| rel.starts_with(f))
			&& !present(rel)
			&& own.contains(&stem(rel))
	};
	planned.files.retain(|rel, _| !replaced(rel));
	planned
		.jobs
		.retain(|(rel, ..)| !(skip_present && present(rel) || replaced(rel)));
	planned
		.failed
		.retain(|f| !(skip_present && present(&f.path) || replaced(&f.path)));
	overrides.into_iter().filter(|rel| replaced(rel)).collect()
}

/// Моды модпака (60–95 %), удаление лишнего при обновлении, `overrides` (95–99 %).
/// Возвращает состояние для `modpack.json` и файлы, которые не скачались.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn apply_pack(
	l: &Launcher,
	prepared: &Prepared,
	optional: &[String],
	old: Option<&PackState>,
	how: &Apply,
	instance_dir: &Path,
	game_dir: &Path,
	reporter: &Reporter,
	cancel: &CancellationToken,
) -> Result<(PackState, Vec<FailedFile>), AppError> {
	let progress = reporter.stage(InstallStage::ModpackFiles, GAME_END, FILES_END);
	let (mut files, excluded) = prepared.index.select(Some(optional));
	let only = match how {
		Apply::Repair(only) => Some(only),
		_ => None,
	};
	if let Some(only) = only {
		files.retain(|f| only.contains(&f.path));
	}
	let mut planned = plan_downloads_in(&files, game_dir, old, prepared.allowed_hosts())?;
	let all_blocked = *how == Apply::Full && planned.jobs.is_empty() && !planned.failed.is_empty();
	let fill = match how {
		Apply::Full => None,
		Apply::Fill => Some(keep_present(&mut planned, prepared, game_dir, true)),
		// Файл прошлой версии модпака на том же месте надо заменить.
		Apply::Repair(_) => Some(keep_present(&mut planned, prepared, game_dir, false)),
	};
	let id = instance_dir
		.file_name()
		.map(|n| n.to_string_lossy().into_owned())
		.unwrap_or_default();
	let keep_player = l
		.instances
		.get(&id)
		.await
		.map_or(true, |i| i.last_played_at.is_some());
	if keep_player {
		planned
			.jobs
			.retain(|(rel, job, _)| !(mrpack::is_user_data(rel) && job.path.exists()));
	}
	let backup_dir = instance_dir.join("backups").join(format!(
		"modpack-{}",
		chrono::Utc::now().format("%Y%m%d-%H%M%S")
	));
	let mut state = PackState {
		files: planned.files,
		excluded,
		..PackState::default()
	};
	let mut failed = planned.failed;
	let unresolved = prepared.unresolved.iter();
	failed.extend(
		unresolved
			.filter(|f| only.is_none_or(|o| o.contains(&f.path)))
			.cloned(),
	);
	let jobs = backup_changed(
		planned.jobs,
		old.map(|o| o.files.clone()).unwrap_or_default(),
		game_dir.to_path_buf(),
		backup_dir.clone(),
	)
	.await?;
	failed.extend(download_files(l, jobs, how, progress.clone(), cancel).await?);
	progress.flush();
	if all_blocked {
		return Err(failed.swap_remove(0).error);
	}
	if only.is_some() {
		return Ok((state, failed));
	}
	reporter.stage(InstallStage::Overrides, FILES_END, 99.0);
	let policy = OverridePolicy {
		// Файл мог перейти из списка модпака в `overrides`: он тоже не правка игрока.
		previous: old.map(|o| {
			let mut known = o.files.clone();
			known.extend(o.overrides.clone());
			known
		}),
		backup_dir: Some(backup_dir),
		keep_player,
		fill,
	};
	let archive = prepared.archive.clone();
	let dir = game_dir.to_path_buf();
	let token = cancel.clone();
	let prefixes = prepared.override_prefixes();
	let written = tokio::task::spawn_blocking(move || {
		let prefixes: Vec<&str> = prefixes.iter().map(String::as_str).collect();
		mrpack::extract_overrides(
			&archive,
			&prefixes,
			&dir,
			&policy,
			mrpack::Limits::DEFAULT,
			&token,
		)
	})
	.await
	.map_err(join_error)??;
	if !written.backed_up.is_empty() {
		log::info!(
			"модпак: перед заменой сохранены изменённые файлы: {}",
			written.backed_up.len()
		);
	}
	state.overrides = written.written;
	if let Some(old) = old {
		for path in &written.kept {
			if let Some(hash) = old.overrides.get(path) {
				state.overrides.insert(path.clone(), hash.clone());
			}
		}
		// Лишнее убирается, только когда всё новое уже на месте.
		let extra = |files: &BTreeMap<String, String>, new: &[&BTreeMap<String, String>]| {
			files
				.iter()
				.filter(|(p, _)| {
					!new.iter().any(|n| n.contains_key(*p)) && !mrpack::is_user_data(p)
				})
				.map(|(p, h)| (p.clone(), h.clone()))
				.collect::<Vec<_>>()
		};
		let stale = extra(&old.files, &[&state.files]);
		let stale_overrides = extra(&old.overrides, &[&state.files, &state.overrides]);
		let new_files: Vec<String> = state.files.keys().cloned().collect();
		let new_overrides: Vec<String> = state.overrides.keys().cloned().collect();
		let dir = game_dir.to_path_buf();
		tokio::task::spawn_blocking(move || {
			let placed = placed_files(&dir, &new_files, &new_overrides);
			remove_stale(&dir, &stale, true, &placed, trash_file)?;
			remove_stale(&dir, &stale_overrides, false, &placed, trash_file)
		})
		.await
		.map_err(join_error)??;
	}
	Ok((state, failed))
}

/// Копирует в `backup_dir` файлы, которые скачивание заменит, а модпак такими не клал (`old`).
async fn backup_changed(
	jobs: Vec<(String, Job, Option<String>)>,
	old: BTreeMap<String, String>,
	game_dir: PathBuf,
	backup_dir: PathBuf,
) -> Result<Vec<(String, Job, Option<String>)>, AppError> {
	tokio::task::spawn_blocking(move || {
		for (rel, job, _) in &jobs {
			if !job.path.is_file() {
				continue;
			}
			let sha1 = content::installed::sha1_file(&job.path)
				.map_err(|e| content::installed::io_error(&job.path, &e))?;
			if job.sha1.as_ref() == Some(&sha1) || old.get(rel) == Some(&sha1) {
				continue;
			}
			let rel = job
				.path
				.strip_prefix(&game_dir)
				.map(|p| p.to_string_lossy().into_owned())
				.unwrap_or_else(|_| rel.clone());
			mrpack::backup(&job.path, &backup_dir, &rel)?;
		}
		Ok(jobs)
	})
	.await
	.map_err(join_error)?
}

/// Сервер ответил, и файла там нет (или он другой): повтор не поможет.
fn is_gone(err: &crate::download::DownloadError) -> bool {
	use crate::download::DownloadError;
	match err {
		DownloadError::Http { status, .. } => {
			(400..500).contains(status) && !matches!(status, 408 | 429)
		}
		DownloadError::Hash { .. } => true,
		_ => false,
	}
}

/// Качает файлы по отдельности: ошибка одного не останавливает остальные. У [`Apply::Fill`]
/// в списке только недостающее, поэтому прощается только отсутствие файла на сервере, у
/// [`Apply::Repair`] ошибка — когда не вышло ничего и повтор ещё поможет.
async fn download_files(
	l: &Launcher,
	jobs: Vec<(String, Job, Option<String>)>,
	how: &Apply,
	progress: Arc<Progress>,
	cancel: &CancellationToken,
) -> Result<Vec<FailedFile>, AppError> {
	let total = jobs.len();
	progress.add_total(total as u64, jobs.iter().filter_map(|j| j.1.size).sum());
	let limit = Arc::new(tokio::sync::Semaphore::new(PACK_CONCURRENCY));
	let mut set = tokio::task::JoinSet::new();
	for (rel, job, sha512) in jobs {
		let dl = l.dl.clone();
		let progress = progress.clone();
		let cancel = cancel.clone();
		let limit = limit.clone();
		set.spawn(async move {
			let _permit = tokio::select! {
				_ = cancel.cancelled() => return (rel, false, Err(AppError::new(ErrorCode::Cancelled))),
				p = limit.acquire_owned() => p,
			};
			let mut gone = true;
			let result = match dl.file(&job, Verify::Hash, &progress, &cancel).await {
				Ok(_) => match sha512 {
					Some(expected) => check_sha512(job.path.clone(), expected).await,
					None => Ok(()),
				},
				Err(err) => {
					progress.file_done();
					gone = is_gone(&err);
					Err(AppError::from(err))
				}
			};
			(rel, gone, result)
		});
	}
	let mut failed = Vec::new();
	let mut broken = None;
	while let Some(joined) = set.join_next().await {
		let (rel, gone, result) =
			joined.unwrap_or_else(|e| (String::new(), false, Err(join_error(e))));
		if let Err(error) = result {
			if !gone {
				broken.get_or_insert_with(|| error.clone());
			}
			failed.push(FailedFile { path: rel, error });
		}
	}
	if cancel.is_cancelled() {
		return Err(AppError::new(ErrorCode::Cancelled));
	}
	let nothing = total > 0 && failed.len() == total;
	match (how, broken) {
		(Apply::Fill, Some(err)) => return Err(err),
		(Apply::Repair(_), Some(err)) if nothing => return Err(err),
		(Apply::Full, _) if nothing => return Err(failed.swap_remove(0).error),
		_ => {}
	}
	failed.sort_by(|a, b| a.path.cmp(&b.path));
	Ok(failed)
}

async fn check_sha512(path: PathBuf, expected: String) -> Result<(), AppError> {
	tokio::task::spawn_blocking(move || {
		let actual = super::export::sha512_file(&path)
			.map_err(|e| AppError::storage(format!("{}: {e}", path.display())))?;
		if actual.eq_ignore_ascii_case(&expected) {
			Ok(())
		} else {
			let _ = std::fs::remove_file(&path);
			Err(AppError::coded(
				ErrorCode::DownloadFailed,
				format!("{}: sha512 не совпал", path.display()),
			))
		}
	})
	.await
	.map_err(join_error)?
}

fn trash_file(path: &Path) -> Result<(), AppError> {
	crate::trash::delete(path).map_err(|e| content::installed::io_error(path, &e))
}

/// Настоящие пути файлов новой версии. В ней мог смениться только регистр имени (`Foo.jar` →
/// `foo.jar`): на Windows и macOS «лишний» старый файл — это и есть новый.
fn placed_files(game_dir: &Path, files: &[String], overrides: &[String]) -> HashSet<PathBuf> {
	let on = files
		.iter()
		.chain(overrides)
		.filter_map(|rel| fs_util::safe_join(game_dir, rel));
	// Файл из списка мог встать выключенным, `overrides` всегда кладутся включёнными.
	let off = files
		.iter()
		.filter_map(|rel| Some(disabled_path(&fs_util::safe_join(game_dir, rel)?)));
	on.chain(off)
		.filter_map(|p| p.canonicalize().ok())
		.collect()
}

/// Удаляет (`delete` — в корзину) файлы прошлой версии модпака и их выключенные копии. Файл,
/// изменённый пользователем (sha1 другой), остаётся — кроме папок контента, если `content_always`.
/// `placed` — файлы новой версии, их не трогаем.
fn remove_stale(
	game_dir: &Path,
	stale: &[(String, String)],
	content_always: bool,
	placed: &HashSet<PathBuf>,
	delete: impl Fn(&Path) -> Result<(), AppError>,
) -> Result<(), AppError> {
	for (rel, sha1) in stale {
		let Some(path) = fs_util::safe_join(game_dir, rel) else {
			continue;
		};
		let disabled = PathBuf::from(format!(
			"{}{}",
			path.display(),
			content::installed::DISABLED_SUFFIX
		));
		let content = content_always && CONTENT_FOLDERS.iter().any(|f| rel.starts_with(f));
		for file in [path, disabled] {
			if !file.is_file() || file.canonicalize().is_ok_and(|p| placed.contains(&p)) {
				continue;
			}
			let same = content::installed::sha1_file(&file).is_ok_and(|h| &h == sha1);
			if same || content {
				delete(&file)?;
			}
		}
	}
	Ok(())
}

/// Копия через временный файл: оборванная не останется под настоящим именем.
fn copy_whole(src: &Path, target: &Path) -> std::io::Result<()> {
	if let Some(dir) = target.parent() {
		std::fs::create_dir_all(dir)?;
	}
	let mut tmp = target.as_os_str().to_owned();
	tmp.push(mrpack::PACK_TMP_SUFFIX);
	let tmp = PathBuf::from(tmp);
	let copied = std::fs::copy(src, &tmp).and_then(|_| std::fs::rename(&tmp, target));
	if copied.is_err() {
		let _ = std::fs::remove_file(&tmp);
	}
	copied
}

/// Копирует выбранные категории папки игры. Что уже есть (и выключенное), остаётся как есть.
/// Возвращает то, что не скопировалось.
pub fn copy_selected(
	from: &Path,
	to: &Path,
	include: &[Category],
	only: Option<&BTreeSet<String>>,
	progress: &Progress,
	cancel: &CancellationToken,
) -> Result<Vec<FailedFile>, AppError> {
	let mut files = Vec::new();
	for (name, dir, category) in super::launchers::top_entries(from) {
		if !include.contains(&category) {
			continue;
		}
		if dir {
			let mut stack = vec![PathBuf::from(&name)];
			while let Some(rel) = stack.pop() {
				let Ok(list) = std::fs::read_dir(from.join(&rel)) else {
					continue;
				};
				for e in list.flatten() {
					let Ok(kind) = e.file_type() else { continue };
					let rel = rel.join(e.file_name());
					if kind.is_dir() {
						stack.push(rel);
					} else if kind.is_file() {
						files.push(rel);
					}
				}
			}
		} else {
			files.push(PathBuf::from(name));
		}
	}
	let shown = |rel: &Path| rel.to_string_lossy().replace('\\', "/");
	if let Some(only) = only {
		files.retain(|rel| only.contains(&shown(rel)));
	}
	let total = files.len();
	progress.add_total(total as u64, 0);
	let mut failed = Vec::new();
	for rel in files {
		if cancel.is_cancelled() {
			return Err(AppError::new(ErrorCode::Cancelled));
		}
		let target = to.join(&rel);
		let src = from.join(&rel);
		let present = target.exists() || disabled_path(&target).exists();
		let copied = if present {
			Ok(())
		} else {
			copy_whole(&src, &target)
		};
		if let Err(e) = copied {
			failed.push(FailedFile {
				path: shown(&rel),
				error: AppError::storage(format!("{}: {e}", src.display())),
			});
		}
		progress.file_done();
	}
	progress.flush();
	if total > 0 && failed.len() == total {
		return Err(failed.swap_remove(0).error);
	}
	Ok(failed)
}

/// Имя сборки: до 64 символов, без управляющих.
pub fn instance_name(name: &str) -> String {
	let clean: String = name.chars().filter(|c| !c.is_control()).take(64).collect();
	let clean = clean.trim();
	if clean.is_empty() {
		"Modpack".into()
	} else {
		clean.to_owned()
	}
}

/// Свободное название: занято — «{name} (2)», «{name} (3)»…
pub fn unique_name(name: &str, taken: &[Instance]) -> String {
	let busy = |n: &str| taken.iter().any(|i| i.name.eq_ignore_ascii_case(n));
	if !busy(name) {
		return name.to_owned();
	}
	(2..1000)
		.map(|n| {
			let suffix = format!(" ({n})");
			let base: String = name.chars().take(64 - suffix.chars().count()).collect();
			format!("{}{suffix}", base.trim_end())
		})
		.find(|n| !busy(n))
		.unwrap_or_else(|| name.to_owned())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn copies_categories_without_junk() {
		let dir = tempfile::tempdir().unwrap();
		let from = dir.path().join("from");
		for (rel, data) in [
			("mods/a.jar", "a"),
			("mods/sub/b.jar", "b"),
			("config/c.toml", "c"),
			("options.txt", "o"),
			("logs/latest.log", "l"),
			("screenshots/s.png", "s"),
		] {
			let p = from.join(rel);
			std::fs::create_dir_all(p.parent().unwrap()).unwrap();
			std::fs::write(p, data).unwrap();
		}
		let to = dir.path().join("to");
		let progress = Progress::silent();
		let include = [Category::Mods, Category::Options, Category::Config];
		let failed = copy_selected(
			&from,
			&to,
			&include,
			None,
			&progress,
			&CancellationToken::new(),
		)
		.unwrap();
		assert!(failed.is_empty());
		assert_eq!(std::fs::read(to.join("mods/sub/b.jar")).unwrap(), b"b");
		assert!(to.join("options.txt").is_file() && to.join("config/c.toml").is_file());
		assert!(!to.join("logs").exists() && !to.join("screenshots").exists());
		assert_eq!(progress.snapshot().files_done, 4);
		let cancel = CancellationToken::new();
		cancel.cancel();
		assert_eq!(
			copy_selected(&from, &to, &include, None, &progress, &cancel)
				.unwrap_err()
				.code,
			ErrorCode::Cancelled
		);
		assert_eq!(
			std::fs::read_dir(&from).unwrap().count(),
			5,
			"источник не тронут"
		);
	}

	#[test]
	fn removes_only_unmodified_or_content() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		let write = |rel: &str, data: &str| {
			let p = game.join(rel);
			std::fs::create_dir_all(p.parent().unwrap()).unwrap();
			std::fs::write(p, data).unwrap();
		};
		write("mods/old.jar.disabled", "user changed");
		write("config/x.toml", "abc");
		write("config/y.toml", "edited");
		let abc = "a9993e364706816aba3e25717850c26c9cd0d89d".to_owned();
		remove_stale(
			game,
			&[
				("mods/old.jar".into(), abc.clone()),
				("config/x.toml".into(), abc.clone()),
				("config/y.toml".into(), abc),
			],
			true,
			&HashSet::new(),
			// Не настоящая корзина: тест не должен класть файлы в корзину пользователя.
			|p| std::fs::remove_file(p).map_err(|e| AppError::storage(e.to_string())),
		)
		.unwrap();
		assert!(!game.join("mods/old.jar.disabled").exists());
		assert!(!game.join("config/x.toml").exists());
		assert!(game.join("config/y.toml").exists());
	}

	/// На диске, где `Foo.jar` и `foo.jar` — разные файлы, старый и правда лишний.
	#[test]
	fn renamed_by_case_is_not_stale() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		std::fs::create_dir_all(game.join("mods")).unwrap();
		std::fs::write(game.join("Probe"), b"").unwrap();
		let one_file = game.join("probe").exists();
		let sha1 = sha1_of(b"same");
		let list =
			|names: &[&str]| -> Vec<String> { names.iter().map(|n| format!("mods/{n}")).collect() };
		// Новый файл из списка (в том числе выключенный) или из `overrides`; старый — из любого.
		for (on_disk, files, overrides) in [
			("foo.jar", list(&["foo.jar"]), vec![]),
			("foo.jar.disabled", list(&["foo.jar"]), vec![]),
			("foo.jar", vec![], list(&["foo.jar"])),
		] {
			for content_always in [true, false] {
				let path = game.join("mods").join(on_disk);
				std::fs::write(&path, b"same").unwrap();
				std::fs::write(game.join("mods/gone.jar"), b"same").unwrap();
				let placed = placed_files(game, &files, &overrides);
				let stale = [
					("mods/Foo.jar".to_owned(), sha1.clone()),
					("mods/gone.jar".to_owned(), sha1.clone()),
				];
				remove_stale(game, &stale, content_always, &placed, |p| {
					std::fs::remove_file(p).map_err(|e| AppError::storage(e.to_string()))
				})
				.unwrap();
				assert!(path.exists(), "{on_disk}");
				assert!(!game.join("mods/gone.jar").exists());
				std::fs::remove_file(&path).unwrap();
			}
		}
		// Выключенная копия прежнего мода рядом с новым из `overrides` не нужна.
		std::fs::write(game.join("mods/foo.jar"), b"new").unwrap();
		std::fs::write(game.join("mods/Foo.jar.disabled"), b"same").unwrap();
		let placed = placed_files(game, &[], &list(&["foo.jar"]));
		remove_stale(game, &[("mods/Foo.jar".into(), sha1)], true, &placed, |p| {
			std::fs::remove_file(p).map_err(|e| AppError::storage(e.to_string()))
		})
		.unwrap();
		assert!(!game.join("mods/Foo.jar.disabled").exists());
		assert!(game.join("mods/foo.jar").exists());
		assert!(one_file || cfg!(not(windows)));
	}

	#[test]
	fn update_plan() {
		let map = |items: &[(&str, &str)]| -> BTreeMap<String, String> {
			items
				.iter()
				.map(|(p, h)| ((*p).to_owned(), (*h).to_owned()))
				.collect()
		};
		let old = map(&[
			("mods/sodium-fabric-0.5.8+mc1.20.1.jar", "1"),
			("mods/lithium-0.11.jar", "2"),
			("mods/gone-1.0.jar", "3"),
			("config/same.toml", "4"),
			("mods/rehashed.jar", "5"),
		]);
		let new = map(&[
			("mods/sodium-fabric-0.6.0+mc1.21.jar", "10"),
			("mods/lithium-0.11.jar", "2"),
			("config/same.toml", "4"),
			("mods/rehashed.jar", "50"),
			("mods/fresh-2.0.jar", "11"),
		]);
		let plan = plan_files(&old, &new);
		assert_eq!(plan.added, vec!["mods/fresh-2.0.jar"]);
		assert_eq!(
			plan.updated,
			vec!["mods/rehashed.jar", "mods/sodium-fabric-0.6.0+mc1.21.jar"]
		);
		assert_eq!(plan.removed, vec!["mods/gone-1.0.jar"]);
		assert_eq!(
			plan.renamed,
			vec![(
				"mods/sodium-fabric-0.5.8+mc1.20.1.jar".to_owned(),
				"mods/sodium-fabric-0.6.0+mc1.21.jar".to_owned()
			)]
		);
		assert_eq!(plan_files(&old, &old), FilePlan::default());
		// Откат на старую версию — та же разница в обратную сторону.
		let back = plan_files(&new, &old);
		assert_eq!(back.added, vec!["mods/gone-1.0.jar"]);
		assert_eq!(back.removed, vec!["mods/fresh-2.0.jar"]);
	}

	fn index_file(path: &str, sha1: &str) -> mrpack::IndexFile {
		mrpack::IndexFile {
			path: path.into(),
			hashes: BTreeMap::from([("sha1".to_owned(), sha1.to_owned())]),
			env: None,
			downloads: vec![format!("https://cdn.modrinth.com/data/x/{path}")],
			file_size: 1,
		}
	}

	fn write(game: &Path, rel: &str) {
		let p = game.join(rel);
		std::fs::create_dir_all(p.parent().unwrap()).unwrap();
		std::fs::write(p, b"x").unwrap();
	}

	#[test]
	fn user_data_in_index_kept_on_update() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		write(game, "options.txt");
		write(game, "saves/World/level.dat");
		let files = [
			index_file("options.txt", "1"),
			index_file("saves/World/level.dat", "2"),
			index_file("servers.dat", "3"),
			index_file("mods/a-1.0.jar", "4"),
		];
		let refs: Vec<&mrpack::IndexFile> = files.iter().collect();
		let jobs = |p: &PlannedDownloads| -> Vec<String> {
			p.jobs.iter().map(|(rel, _, _)| rel.clone()).collect()
		};
		// Первая установка: ставится всё.
		let first = plan_downloads(&refs, game, None).unwrap();
		assert_eq!(jobs(&first).len(), 4);
		// Обновление: уже лежащие файлы игрока не трогаются, отсутствующий `servers.dat` ставится.
		let old = PackState {
			files: BTreeMap::from([("options.txt".to_owned(), "0".to_owned())]),
			..PackState::default()
		};
		let update = plan_downloads(&refs, game, Some(&old)).unwrap();
		assert_eq!(jobs(&update), vec!["servers.dat", "mods/a-1.0.jar"]);
		assert_eq!(
			update.files.get("options.txt").map(String::as_str),
			Some("0")
		);
		assert!(!update.files.contains_key("saves/World/level.dat"));
	}

	#[test]
	fn disabled_mod_stays_disabled_after_rename() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		write(game, "mods/sodium-fabric-0.5.8.jar.disabled");
		write(game, "mods/iris-1.0.jar.disabled");
		write(game, "mods/lithium-0.11.jar");
		let old = PackState {
			files: BTreeMap::from([
				("mods/sodium-fabric-0.5.8.jar".to_owned(), "1".to_owned()),
				("mods/iris-1.0.jar".to_owned(), "2".to_owned()),
				("mods/lithium-0.11.jar".to_owned(), "3".to_owned()),
			]),
			..PackState::default()
		};
		let files = [
			index_file("mods/sodium-fabric-0.6.0.jar", "10"),
			index_file("mods/iris-1.0.jar", "20"),
			index_file("mods/lithium-0.12.jar", "30"),
			index_file("mods/fresh-1.0.jar", "40"),
		];
		let refs: Vec<&mrpack::IndexFile> = files.iter().collect();
		let planned = plan_downloads(&refs, game, Some(&old)).unwrap();
		let target = |rel: &str| {
			planned
				.jobs
				.iter()
				.find(|(r, _, _)| r == rel)
				.map(|(_, job, _)| job.path.clone())
				.unwrap()
		};
		let disabled = |rel: &str| disabled_path(&game.join(rel));
		// Новая версия с другим именем — выключена, как была старая.
		assert_eq!(
			target("mods/sodium-fabric-0.6.0.jar"),
			disabled("mods/sodium-fabric-0.6.0.jar")
		);
		// Тот же путь — тоже.
		assert_eq!(target("mods/iris-1.0.jar"), disabled("mods/iris-1.0.jar"));
		// Старая была включена — новая включена; нового мода раньше не было.
		assert_eq!(
			target("mods/lithium-0.12.jar"),
			game.join("mods/lithium-0.12.jar")
		);
		assert_eq!(
			target("mods/fresh-1.0.jar"),
			game.join("mods/fresh-1.0.jar")
		);
		// Без прошлого состояния (первая установка) пары нет.
		let fresh = plan_downloads(&refs[..1], game, None).unwrap();
		assert_eq!(
			fresh.jobs[0].1.path,
			game.join("mods/sodium-fabric-0.6.0.jar")
		);
	}

	#[test]
	fn copy_stops_on_cancel() {
		let dir = tempfile::tempdir().unwrap();
		let src = dir.path().join("a.mrpack");
		std::fs::write(&src, vec![1u8; 3 * 1024 * 1024]).unwrap();
		let dst = dir.path().join("b.mrpack.tmp");
		copy_cancellable(&src, &dst, &CancellationToken::new()).unwrap();
		assert_eq!(std::fs::metadata(&dst).unwrap().len(), 3 * 1024 * 1024);
		let cancel = CancellationToken::new();
		cancel.cancel();
		let err = copy_cancellable(&src, &dst, &cancel).unwrap_err();
		assert_eq!(err.kind(), std::io::ErrorKind::Interrupted);
	}

	#[test]
	fn types_of_pack_files() {
		assert_eq!(type_of("mods/a.jar"), Some(ProjectType::Mod));
		assert_eq!(type_of("mods/A.JAR"), Some(ProjectType::Mod));
		assert_eq!(type_of("mods/sub/a.jar"), None);
		assert_eq!(type_of("mods/a.txt"), None);
		assert_eq!(type_of("config/a.toml"), None);
		assert_eq!(type_of("options.txt"), None);
		assert_eq!(
			type_of("resourcepacks/a.zip"),
			Some(ProjectType::Resourcepack)
		);
		assert_eq!(type_of("shaderpacks/a.zip"), Some(ProjectType::Shader));
		assert_eq!(type_of("datapacks/a.zip"), Some(ProjectType::Datapack));
	}

	#[test]
	fn names_and_stems() {
		assert_eq!(instance_name("  Pack\n "), "Pack");
		assert_eq!(instance_name(""), "Modpack");
		assert_eq!(instance_name(&"я".repeat(80)).chars().count(), 64);
		assert_eq!(
			stem("mods/sodium-fabric-0.5.8+mc1.20.1.jar"),
			stem("mods/sodium-fabric-0.6.0+mc1.21.jar")
		);
		assert_ne!(stem("mods/sodium-0.5.jar"), stem("mods/iris-0.5.jar"));
		assert_eq!(stem("mods/fabric-api-0.92.jar"), "mods/fabric-api");
	}

	#[test]
	fn preview_skips_existing_user_data() {
		let dir = tempfile::tempdir().unwrap();
		let game = dir.path();
		std::fs::write(game.join("options.txt"), "mine").unwrap();
		let map = |items: &[(&str, &str)]| -> BTreeMap<String, String> {
			items
				.iter()
				.map(|(p, h)| ((*p).to_owned(), (*h).to_owned()))
				.collect()
		};
		let old = map(&[
			("options.txt", "1"),
			("Saves/w/level.dat", "1"),
			("mods/a.jar", "1"),
		]);
		let new = map(&[
			("options.txt", "2"),
			("servers.dat", "2"),
			("mods/a.jar", "2"),
		]);
		let plan = preview_plan(&old, &new, game);
		// `options.txt` есть — не обновится; `servers.dat` нет — добавится.
		assert_eq!(plan.updated, vec!["mods/a.jar".to_owned()]);
		assert_eq!(plan.added, vec!["servers.dat".to_owned()]);
		// Мир убран из модпака, но остаётся у игрока.
		assert!(plan.removed.is_empty());
	}

	const GAME: &str = "1.20.1";

	fn sha1_of(data: &[u8]) -> String {
		crate::download::to_hex(&<sha1::Sha1 as sha1::Digest>::digest(data))
	}

	/// Лаунчер во временной папке; список версий уже в кэше — сеть не нужна.
	fn launcher(root: &Path) -> Arc<Launcher> {
		let layout = crate::paths::Layout::new(root.to_path_buf());
		let l = Launcher::new(layout).unwrap();
		let manifest = serde_json::json!({
			"latest": { "release": GAME, "snapshot": GAME },
			"versions": [{
				"id": GAME, "type": "release", "url": "https://piston-meta.mojang.com/x.json",
				"time": "2023-06-12T13:25:51+00:00", "releaseTime": "2023-06-12T13:25:51+00:00",
				"sha1": "a".repeat(40), "complianceLevel": 1
			}]
		});
		let dir = l.layout.cache_dir();
		std::fs::create_dir_all(&dir).unwrap();
		std::fs::write(dir.join(crate::meta::MANIFEST_CACHE), manifest.to_string()).unwrap();
		l
	}

	/// Архив в кэше модпаков: моды по ссылке (`mods`) и `overrides`.
	fn pack(l: &Launcher, mods: &[(&str, &[u8])], overrides: &[(&str, &[u8])]) -> Prepared {
		use std::io::Write;
		let files: Vec<_> = mods
			.iter()
			.map(|(path, data)| {
				serde_json::json!({
					"path": path, "fileSize": data.len(), "hashes": { "sha1": sha1_of(data) },
					"downloads": ["https://cdn.modrinth.com/none.jar"]
				})
			})
			.collect();
		let index = serde_json::json!({
			"formatVersion": 1, "game": "minecraft", "name": "Pack", "versionId": "1.0",
			"files": files, "dependencies": { "minecraft": GAME }
		});
		let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
		let options = zip::write::SimpleFileOptions::default();
		zip.start_file(mrpack::INDEX_NAME, options).unwrap();
		zip.write_all(index.to_string().as_bytes()).unwrap();
		for (rel, data) in overrides {
			zip.start_file(format!("overrides/{rel}"), options).unwrap();
			zip.write_all(data).unwrap();
		}
		let bytes = zip.finish().unwrap().into_inner();
		let token = sha1_of(&bytes);
		let archive = cache_path(l, &token);
		std::fs::create_dir_all(archive.parent().unwrap()).unwrap();
		std::fs::write(&archive, bytes).unwrap();
		let index = mrpack::read_index(&archive).unwrap();
		let prepared = Prepared {
			token,
			archive,
			requirements: index.requirements().unwrap(),
			link: ModpackLink {
				source: PackOrigin::File,
				project_id: None,
				version_id: None,
				title: "Pack".into(),
				version_number: "1.0".into(),
				icon_url: None,
				installed_at: 0,
			},
			index,
			format: PackFormat::Mrpack,
			manual: Vec::new(),
			manual_optional: Vec::new(),
			unresolved: Vec::new(),
			titles: HashMap::new(),
		};
		l.packs.put(prepared.clone());
		prepared
	}

	async fn pack_instance(l: &Launcher, prepared: &Prepared) -> String {
		let req = &prepared.requirements;
		let id = l
			.instances
			.create("Pack", &req.game_version, req.loader.clone(), None, None)
			.await
			.unwrap()
			.id;
		let link = prepared.link.clone();
		l.instances
			.modify(&id, |i| {
				i.modpack = Some(link);
				Ok(())
			})
			.await
			.unwrap();
		id
	}

	struct Quiet;

	impl InstallEvents for Quiet {
		fn progress(&self, _: crate::instances::install::InstallProgress) {}
		fn changed(&self, _: Vec<Instance>) {}
		fn finished(&self, _: InstallFinished) {}
	}

	async fn apply(
		l: &Launcher,
		id: &str,
		work: Work,
	) -> Result<(PackState, Vec<FailedFile>), AppError> {
		let Work::Install {
			prepared,
			optional,
			how,
		} = work
		else {
			panic!("не установка");
		};
		apply_pack(
			l,
			&prepared,
			&optional,
			super::super::load_state(&l.layout.instance_dir(id))?.as_ref(),
			&how,
			&l.layout.instance_dir(id),
			&l.layout.game_dir(id),
			&Reporter::new(id.to_owned(), Arc::new(Quiet)),
			&CancellationToken::new(),
		)
		.await
	}

	async fn resumed(l: &Launcher, id: &str) -> Work {
		let (started, work) = begin_resume(l, id, InstallMode::Install)
			.await
			.unwrap()
			.unwrap();
		l.instances.end_task(&started.instance_id);
		let Work::Resume { work, fill, .. } = work else {
			panic!("не продолжение");
		};
		let cancel = CancellationToken::new();
		resolve_resume(l, id, work, fill, Progress::silent(), &cancel)
			.await
			.unwrap()
	}

	#[tokio::test]
	async fn install_interrupted_in_overrides_resumes() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let overrides: [(&str, &[u8]); 4] = [
			("config/a.toml", b"a"),
			("config/m.toml", b"m"),
			("options.txt", b"pack"),
			("servers.dat", b"list"),
		];
		let prepared = pack(&l, &[("mods/a.jar", b"mod")], &overrides);
		let id = pack_instance(&l, &prepared).await;
		let game = l.layout.game_dir(&id);
		// Мод уже скачан: ссылка нерабочая, поэтому повторное скачивание провалило бы тест.
		write(&game, "mods/a.jar");
		std::fs::write(game.join("mods/a.jar"), b"mod").unwrap();
		let mark = PendingWork::Install {
			token: prepared.token.clone(),
			link: prepared.link.clone(),
			optional: Vec::new(),
		};
		let request = PackRequest::Install {
			token: prepared.token.clone(),
			optional: Vec::new(),
		};
		let info = task_info(PackAction::Install, &prepared.link);
		begin(&l, &id, request, info, true, Start::New(mark))
			.await
			.unwrap();
		// Обрыв на втором файле: на его месте папка.
		std::fs::create_dir_all(game.join("config/m.toml/x")).unwrap();
		let work = Work::Install {
			prepared: prepared.clone(),
			optional: Vec::new(),
			how: Apply::Full,
		};
		assert!(apply(&l, &id, work).await.is_err());
		std::fs::remove_dir_all(game.join("config/m.toml")).unwrap();
		assert!(game.join("config/a.toml").is_file() && !game.join("servers.dat").exists());
		drop(l);

		let l = launcher(dir.path());
		l.packs.put(prepared.clone());
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.install_state, InstallState::Failed);
		assert_eq!(instance.unfinished, Some(pending::Unfinished::Install));
		assert_eq!(instance.pack_archive.as_ref(), Some(&prepared.token));
		let modified = l.instances.modify(&id, |_| Ok(())).await.unwrap();
		assert_eq!(modified.pack_archive.as_ref(), Some(&prepared.token));
		let file = l.layout.instance_dir(&id).join("instance.json");
		let json = std::fs::read_to_string(file).unwrap();
		assert!(!json.contains("packArchive") && !json.contains("unfinished"));
		// Голую игру поставить нельзя.
		let change = crate::instances::install::VersionChange {
			game_version: "1.21".into(),
			loader: instance.loader.clone(),
		};
		let plain = crate::instances::install::begin(&l, &id, InstallMode::Install).await;
		assert_eq!(plain.err().unwrap().code, ErrorCode::NotInstalled);
		let changed = crate::instances::install::begin_change(&l, &id, change).await;
		assert_eq!(changed.err().unwrap().code, ErrorCode::NotInstalled);

		let (state, failed) = apply(&l, &id, resumed(&l, &id).await).await.unwrap();
		assert!(failed.is_empty(), "{failed:?}");
		assert_eq!(state.overrides.len(), overrides.len());
		assert_eq!(state.files.len(), 1);
		for (rel, data) in overrides {
			assert_eq!(std::fs::read(game.join(rel)).unwrap(), data, "{rel}");
		}
		assert!(pending::exists(&l.layout.instance_dir(&id)));

		// Архива нет — понятная ошибка, сборка не становится установленной.
		std::fs::remove_file(&prepared.archive).unwrap();
		let err = begin_resume(&l, &id, InstallMode::Repair).await;
		let err = err.err().unwrap();
		assert_eq!(err.code, ErrorCode::FileNotFound);
		assert_eq!(err.details.as_deref(), Some(pending::ARCHIVE_GONE));
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.install_state, InstallState::Failed);
	}

	#[tokio::test]
	async fn failed_resume_keeps_mark() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(&l, &[], &[("config/a.toml", b"a")]);
		let id = pack_instance(&l, &prepared).await;
		l.instances
			.modify(&id, |i| {
				i.install_state = InstallState::Installed;
				i.installed = Some(Installed {
					version_id: GAME.into(),
					java_major: 17,
				});
				Ok(())
			})
			.await
			.unwrap();
		// Обновление прервано на замене файлов: сборка не «установлена», пока его не закончат.
		let instance_dir = l.layout.instance_dir(&id);
		let mark = PendingWork::Update {
			token: prepared.token.clone(),
			link: prepared.link.clone(),
			optional: Vec::new(),
		};
		pending::save(&instance_dir, &mark).unwrap();
		drop(l);
		let l = launcher(dir.path());
		l.packs.put(prepared.clone());
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.install_state, InstallState::Failed);
		assert_eq!(instance.unfinished, Some(pending::Unfinished::Update));
		assert_eq!(instance.pack_archive.as_ref(), Some(&prepared.token));

		let (started, work) = begin_resume(&l, &id, InstallMode::Install)
			.await
			.unwrap()
			.unwrap();
		started.cancel.cancel();
		assert!(!run(l.clone(), started, work, Arc::new(Quiet)).await);
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.install_state, InstallState::Failed);
		assert_eq!(pending::read(&instance_dir), Mark::Work(mark));
	}

	#[tokio::test]
	async fn old_broken_install_is_filled() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(
			&l,
			&[
				("mods/kept-1.0.jar", b"pack"),
				("mods/off-1.0.jar", b"pack"),
				("mods/newer-1.0.jar", b"pack"),
			],
			&[
				("config/a.toml", b"pack"),
				("mods/own-1.0.jar", b"pack"),
				("options.txt", b"pack"),
				("servers.dat", b"pack"),
			],
		);
		let id = pack_instance(&l, &prepared).await;
		let installed = |i: &mut Instance| {
			i.install_state = InstallState::Installed;
			i.installed = Some(Installed {
				version_id: GAME.into(),
				java_major: 17,
			});
			Ok(())
		};
		let instance = l.instances.modify(&id, installed).await.unwrap();
		assert_eq!(instance.unfinished, Some(pending::Unfinished::Suspected));
		assert_eq!(instance.install_state, InstallState::Installed);
		let game = l.layout.game_dir(&id);
		let own = [
			"mods/kept-1.0.jar",
			"mods/off-1.0.jar.disabled",
			"mods/newer-2.0.jar",
			"mods/own-1.1.jar",
			"config/a.toml",
			"options.txt",
		];
		for rel in own {
			write(&game, rel);
			std::fs::write(game.join(rel), b"player").unwrap();
		}

		let work = resumed(&l, &id).await;
		assert!(matches!(
			work,
			Work::Install {
				how: Apply::Fill,
				..
			}
		));
		let (state, failed) = apply(&l, &id, work).await.unwrap();
		assert!(failed.is_empty(), "{failed:?}");
		for rel in own {
			assert_eq!(std::fs::read(game.join(rel)).unwrap(), b"player", "{rel}");
		}
		assert_eq!(std::fs::read(game.join("servers.dat")).unwrap(), b"pack");
		for rel in ["mods/off-1.0.jar", "mods/newer-1.0.jar", "mods/own-1.0.jar"] {
			assert!(!game.join(rel).exists(), "{rel}");
		}
		assert_eq!(state.overrides["options.txt"], sha1_of(b"pack"));
		assert!(!state.files.contains_key("mods/newer-1.0.jar"));
		assert!(!l.layout.instance_dir(&id).join("backups").exists());

		// Архива нет: отказ сразу, сборка свободна и остаётся как была.
		std::fs::remove_file(&prepared.archive).unwrap();
		let err = begin_resume(&l, &id, InstallMode::Repair).await;
		let err = err.err().unwrap();
		assert_eq!(err.code, ErrorCode::FileNotFound);
		assert_eq!(err.details.as_deref(), Some(pending::ARCHIVE_GONE));
		assert!(l.downloads.list().iter().all(|d| d.error.is_none()));
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.install_state, InstallState::Installed);
		assert_eq!(instance.unfinished, Some(pending::Unfinished::Suspected));
		assert_eq!(instance.pack_archive, None);
		// Установка дошла до конца — подозрений нет.
		assert!(set_link(&l, &id, &prepared.link).await.unwrap());
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.unfinished, None);
	}

	#[tokio::test]
	async fn archive_choice_for_old_broken_install() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let old = pack(&l, &[], &[("config/a.toml", b"old")]);
		let new = pack(&l, &[], &[("config/a.toml", b"new")]);
		let packs = l.layout.cache_dir().join("modpacks");
		let touch = |p: &Prepared, secs: u64| {
			let time = std::time::SystemTime::now() - std::time::Duration::from_secs(secs);
			let file = std::fs::File::options().write(true).open(&p.archive);
			file.unwrap().set_modified(time).unwrap();
		};
		touch(&old, 7200);
		touch(&new, 3600);
		let id = pack_instance(&l, &old).await;
		let mut instance = l.instances.get(&id).await.unwrap();

		// Никто не выбирал — самый свежий; выбор человека важнее времени.
		let found = |i: &Instance| find_archive(&packs, i, &l.packs.picked()).map(|f| f.0);
		assert_eq!(found(&instance).as_ref(), Some(&new.token));
		l.packs.pick(&new);
		l.packs.pick(&old);
		assert_eq!(found(&instance).as_ref(), Some(&old.token));
		let mut other = old.clone();
		other.token = "f".repeat(40);
		l.packs.pick(&other);
		assert_eq!(found(&instance).as_ref(), Some(&old.token));
		l.packs.pick(&new);
		assert_eq!(found(&instance).as_ref(), Some(&new.token));

		// Сборку перевели на другую версию игры: сам архив не берётся, о выбранном скажем.
		instance.game_version = "1.21".into();
		assert_eq!(find_archive(&packs, &instance, &[]), None);
		let picked = find_archive(&packs, &instance, &l.packs.picked());
		assert_eq!(picked, Some((new.token.clone(), false)));
		// Другой модпак не подходит, даже если выбран.
		if let Some(link) = &mut instance.modpack {
			link.version_number = "2.0".into();
		}
		assert_eq!(found(&instance), None);
	}

	/// Отменяет первую установку; `before` — что появилось в папке игры к этому времени.
	async fn cancel_first(l: &Arc<Launcher>, before: impl Fn(&Path)) -> (String, bool) {
		let prepared = pack(
			l,
			&[("mods/a.jar", b"mod")],
			&[("saves/Demo/level.dat", b"world"), ("Config/a.toml", b"a")],
		);
		let id = pack_instance(l, &prepared).await;
		let token = prepared.token.clone();
		let mark = PendingWork::Install {
			token: token.clone(),
			link: prepared.link.clone(),
			optional: Vec::new(),
		};
		let request = PackRequest::Install {
			token,
			optional: Vec::new(),
		};
		let info = task_info(PackAction::Install, &prepared.link);
		let started = begin(l, &id, request, info, true, Start::New(mark))
			.await
			.unwrap();
		before(&l.layout.game_dir(&id));
		started.cancel.cancel();
		let work = Work::Install {
			prepared,
			optional: Vec::new(),
			how: Apply::Full,
		};
		assert!(!run(l.clone(), started, work, Arc::new(Quiet)).await);
		let removed = l.instances.get(&id).await.is_err();
		assert_eq!(removed, !l.layout.instance_dir(&id).exists());
		(id, removed)
	}

	#[tokio::test]
	async fn cancel_removes_only_clean_instance() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		// Файлы и мир самого модпака и недокачанное не мешают.
		let own = [
			"mods/a.jar",
			"mods/a.jar.part-0a1b2c3d",
			"saves/Demo/level.dat",
			"config/a.toml",
			"config/a.toml.pack-tmp",
			"resources/sound.ogg",
		];
		let (_, removed) = cancel_first(&l, |game| own.iter().for_each(|f| write(game, f))).await;
		assert!(removed);
		let (_, removed) = cancel_first(&l, |_| {}).await;
		assert!(removed);

		for foreign in [
			"saves/Мой мир/level.dat",
			"screenshots/1.png",
			"mods/mine.jar",
		] {
			let (id, removed) = cancel_first(&l, |game| write(game, foreign)).await;
			assert!(!removed, "{foreign}");
			assert!(l.layout.game_dir(&id).join(foreign).is_file());
			let instance = l.instances.get(&id).await.unwrap();
			assert_eq!(instance.install_state, InstallState::Failed);
			assert_eq!(instance.unfinished, Some(pending::Unfinished::Install));

			// Отмена продолжения сборку не удаляет.
			let (started, work) = begin_resume(&l, &id, InstallMode::Install)
				.await
				.unwrap()
				.unwrap();
			assert!(!started.fresh);
			started.cancel.cancel();
			assert!(!run(l.clone(), started, work, Arc::new(Quiet)).await);
			assert!(l.layout.game_dir(&id).join(foreign).is_file());
			let instance = l.instances.get(&id).await.unwrap();
			assert_eq!(instance.unfinished, Some(pending::Unfinished::Install));
		}
	}

	#[tokio::test]
	async fn played_or_not_from_source_is_kept() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(&l, &[], &[]);
		let id = pack_instance(&l, &prepared).await;
		let own = || Some(OwnFiles::Pack(Box::new(prepared.clone())));
		assert!(only_own_files(&l, &id, own()).await);
		assert!(!only_own_files(&l, &id, None).await);
		l.instances
			.modify(&id, |i| {
				i.last_played_at = Some("2026-01-01T00:00:00Z".into());
				Ok(())
			})
			.await
			.unwrap();
		assert!(!only_own_files(&l, &id, own()).await);

		// Перенос: своё — то, что есть в исходной папке.
		let from = dir.path().join("from");
		let to = dir.path().join("to");
		for root in [&from, &to] {
			write(root, "saves/World/level.dat");
		}
		assert!(OwnFiles::Import(from.clone()).cover(&to));
		write(&to, "saves/New/level.dat");
		assert!(!OwnFiles::Import(from).cover(&to));
	}

	fn install_mark(prepared: &Prepared) -> PendingWork {
		PendingWork::Install {
			token: prepared.token.clone(),
			link: prepared.link.clone(),
			optional: Vec::new(),
		}
	}

	fn install_request(prepared: &Prepared) -> PackRequest {
		PackRequest::Install {
			token: prepared.token.clone(),
			optional: Vec::new(),
		}
	}

	async fn played(l: &Launcher, id: &str) {
		l.instances
			.modify(id, |i| {
				i.install_state = InstallState::Installed;
				i.installed = Some(Installed {
					version_id: GAME.into(),
					java_major: 17,
				});
				i.last_played_at = Some("2026-01-01T00:00:00Z".into());
				Ok(())
			})
			.await
			.unwrap();
	}

	fn error_of<T>(result: Result<T, AppError>) -> (ErrorCode, String) {
		let err = result.err().expect("должна быть ошибка");
		(err.code, err.details.unwrap_or_default())
	}

	#[tokio::test]
	async fn old_retry_never_reinstalls_over_finished() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(&l, &[], &[("options.txt", b"pack")]);
		let id = pack_instance(&l, &prepared).await;
		let request = install_request(&prepared);
		let info = task_info(PackAction::Install, &prepared.link);
		let mark = Start::New(install_mark(&prepared));
		let started = begin(&l, &id, request.clone(), info, true, mark)
			.await
			.unwrap();
		l.instances.end_task(&id);
		l.downloads
			.finish(&started.task_id, Err(AppError::new(ErrorCode::Network)));

		// Отвязали и играют в обычную сборку: строки нет, старый запрос — отказ.
		pending::clear(&l.layout.instance_dir(&id)).unwrap();
		l.instances
			.modify(&id, |i| {
				i.modpack = None;
				Ok(())
			})
			.await
			.unwrap();
		l.downloads.forget_packs(&id);
		assert!(l.downloads.list().is_empty());
		played(&l, &id).await;
		let instance = l.instances.get(&id).await.unwrap();
		for repair in [false, true] {
			let result = resume_for_retry(&l, &instance, &request, repair).await;
			assert_eq!(error_of(result).0, ErrorCode::ModpackNotLinked);
		}

		// Установка дошла до конца: повторять с начала нечего, докачать — можно.
		let id = pack_instance(&l, &prepared).await;
		set_link(&l, &id, &prepared.link).await.unwrap();
		let instance = l.instances.get(&id).await.unwrap();
		let result = resume_for_retry(&l, &instance, &request, false).await;
		assert_eq!(error_of(result).0, ErrorCode::InvalidValue);
		let result = resume_for_retry(&l, &instance, &request, true).await;
		assert!(result.unwrap().is_none());
	}

	#[tokio::test]
	async fn full_install_spares_player_files() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(
			&l,
			&[("servers.dat", b"pack")],
			&[
				("options.txt", b"pack"),
				("saves/World/level.dat", b"pack"),
				("config/a.toml", b"pack"),
				("config/b.toml", b"pack"),
			],
		);
		let id = pack_instance(&l, &prepared).await;
		played(&l, &id).await;
		let game = l.layout.game_dir(&id);
		let own = ["servers.dat", "options.txt", "saves/World/level.dat"];
		for rel in own.iter().chain(&["config/a.toml"]) {
			write(&game, rel);
			std::fs::write(game.join(rel), b"player").unwrap();
		}
		let work = Work::Install {
			prepared,
			optional: Vec::new(),
			how: Apply::Full,
		};
		apply(&l, &id, work).await.unwrap();
		for rel in own {
			assert_eq!(std::fs::read(game.join(rel)).unwrap(), b"player", "{rel}");
		}
		assert_eq!(std::fs::read(game.join("config/a.toml")).unwrap(), b"pack");
		let backups = l.layout.instance_dir(&id).join("backups");
		let backup = std::fs::read_dir(backups).unwrap().next().unwrap();
		let backup = backup.unwrap().path();
		assert_eq!(
			std::fs::read(backup.join("config/a.toml")).unwrap(),
			b"player"
		);
		assert!(!backup.join("config/b.toml").exists());

		// То же для файлов по ссылкам: копируется только изменённое.
		let to = dir.path().join("copies");
		let mut jobs = Vec::new();
		for (rel, data) in [
			("mods/mine.jar", "mine"),
			("mods/old.jar", "old"),
			("mods/same.jar", "same"),
		] {
			write(&game, rel);
			std::fs::write(game.join(rel), data).unwrap();
			let job = Job {
				url: String::new(),
				path: game.join(rel),
				sha1: Some(sha1_of(b"same")),
				size: None,
			};
			jobs.push((rel.to_owned(), job, None));
		}
		let old = BTreeMap::from([("mods/old.jar".to_owned(), sha1_of(b"old"))]);
		backup_changed(jobs, old, game, to.clone()).await.unwrap();
		assert!(to.join("mods/mine.jar").is_file());
		assert!(!to.join("mods/old.jar").exists() && !to.join("mods/same.jar").exists());
	}

	#[tokio::test]
	async fn unreadable_mark_leaves_a_way_out() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(&l, &[], &[("config/a.toml", b"a")]);
		let fresh = pack_instance(&l, &prepared).await;
		let updated = pack_instance(&l, &prepared).await;
		played(&l, &updated).await;
		set_link(&l, &updated, &prepared.link).await.unwrap();
		for id in [&fresh, &updated] {
			let root = l.layout.instance_dir(id);
			pending::save(&root, &install_mark(&prepared)).unwrap();
			for entry in std::fs::read_dir(&root).unwrap().flatten() {
				if entry.file_name().to_string_lossy().contains("pending") {
					std::fs::write(entry.path(), b"\0\0").unwrap();
				}
			}
		}
		let count = |id: &str| {
			std::fs::read_dir(l.layout.instance_dir(id))
				.unwrap()
				.count()
		};
		let before = count(&updated);
		for _ in 0..3 {
			l.instances.list().await;
			let instance = l.instances.get(&updated).await.unwrap();
			// Не «установлена»: запуск закрыт.
			assert_eq!(instance.install_state, InstallState::Failed);
			assert_eq!(instance.unfinished, Some(Unfinished::Update));
		}
		assert_eq!(count(&updated), before);
		drop(l);

		let l = launcher(dir.path());
		l.packs.put(prepared.clone());
		// Установка: дополняется тем же архивом.
		let instance = l.instances.get(&fresh).await.unwrap();
		assert_eq!(instance.unfinished, Some(Unfinished::Install));
		assert!(matches!(
			resumed(&l, &fresh).await,
			Work::Install {
				how: Apply::Fill,
				..
			}
		));
		// Обновление: новую версию выбирает человек.
		let instance = l.instances.get(&updated).await.unwrap();
		assert_eq!(instance.unfinished, Some(Unfinished::Update));
		let result = begin_resume(&l, &updated, InstallMode::Repair).await;
		assert_eq!(
			error_of(result),
			(ErrorCode::NotInstalled, pending::LOST.to_owned())
		);
		assert!(matches!(update_start(&l, &instance), Ok(Start::Resume)));
		let instance = l.instances.get(&fresh).await.unwrap();
		assert!(update_start(&l, &instance).is_err());
	}

	#[tokio::test]
	async fn fill_forgives_only_missing_files() {
		use tokio::io::{AsyncReadExt, AsyncWriteExt};
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let port = listener.local_addr().unwrap().port();
		tokio::spawn(async move {
			while let Ok((mut sock, _)) = listener.accept().await {
				let mut buf = [0u8; 4096];
				let _ = sock.read(&mut buf).await;
				let head =
					"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
				let _ = sock.write_all(head.as_bytes()).await;
			}
		});
		let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
		let closed_port = closed.local_addr().unwrap().port();
		drop(closed);
		let run = async |port: u16, how: Apply| {
			let how = &how;
			let job = Job {
				url: format!("http://127.0.0.1:{port}/a.jar"),
				path: dir.path().join("a.jar"),
				sha1: Some("a".repeat(40)),
				size: None,
			};
			let jobs = vec![("mods/a.jar".to_owned(), job, None)];
			let cancel = CancellationToken::new();
			download_files(&l, jobs, how, Progress::silent(), &cancel).await
		};
		let failed = run(port, Apply::Fill).await.unwrap();
		assert_eq!(failed.len(), 1);
		assert_eq!(failed[0].path, "mods/a.jar");
		assert!(run(port, Apply::Full).await.is_err());
		assert!(run(closed_port, Apply::Fill).await.is_err());
	}

	#[tokio::test]
	async fn update_removes_old_files_last() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(
			&l,
			&[],
			&[("config/m.toml", b"m"), ("mods/moved.jar", b"new")],
		);
		let id = pack_instance(&l, &prepared).await;
		let game = l.layout.game_dir(&id);
		let instance_dir = l.layout.instance_dir(&id);
		for rel in ["mods/moved.jar", "mods/x-1.jar"] {
			write(&game, rel);
			std::fs::write(game.join(rel), b"old").unwrap();
		}
		let mut state = PackState {
			version: super::super::STATE_VERSION,
			files: ["mods/moved.jar", "mods/x-1.jar"]
				.map(|p| (p.to_owned(), sha1_of(b"old")))
				.into(),
			..PackState::default()
		};
		super::super::save_state(&instance_dir, &state).unwrap();
		let work = || Work::Install {
			prepared: prepared.clone(),
			optional: Vec::new(),
			how: Apply::Full,
		};
		// Обрыв на `overrides`: прежние моды на месте.
		std::fs::create_dir_all(game.join("config/m.toml/x")).unwrap();
		assert!(apply(&l, &id, work()).await.is_err());
		assert!(game.join("mods/x-1.jar").is_file() && game.join("mods/moved.jar").is_file());

		// Мод перешёл из списка в `overrides`: заменяется на месте и правкой игрока не считается.
		std::fs::remove_dir_all(game.join("config/m.toml")).unwrap();
		std::fs::write(game.join("mods/moved.jar"), b"old").unwrap();
		std::fs::remove_file(game.join("mods/x-1.jar")).unwrap();
		state.files.remove("mods/x-1.jar");
		super::super::save_state(&instance_dir, &state).unwrap();
		apply(&l, &id, work()).await.unwrap();
		assert_eq!(std::fs::read(game.join("mods/moved.jar")).unwrap(), b"new");
		assert!(!instance_dir.join("backups").exists());
	}

	#[tokio::test]
	async fn repair_touches_only_failed_files() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let mut prepared = pack(
			&l,
			&[
				("mods/removed-1.0.jar", b"1"),
				("mods/updated-1.0.jar", b"2"),
				("mods/lost-1.0.jar", b"3"),
				("mods/moved-1.0.jar", b"4"),
			],
			&[("config/a.toml", b"a")],
		);
		// Чужой адрес: файл попадает в предупреждения без сети.
		for file in &mut prepared.index.files {
			file.downloads = vec!["https://example.com/a.jar".into()];
		}
		let id = pack_instance(&l, &prepared).await;
		let game = l.layout.game_dir(&id);
		// Игрок удалил один мод и поставил другие версии двух других.
		write(&game, "mods/updated-2.0.jar");
		write(&game, "mods/moved-2.0.jar");
		let before = PackState {
			version: super::super::STATE_VERSION,
			files: prepared
				.index
				.files
				.iter()
				.map(|f| (f.path.clone(), f.sha1().unwrap().to_owned()))
				.collect(),
			overrides: BTreeMap::from([("config/a.toml".to_owned(), "x".to_owned())]),
			..PackState::default()
		};
		super::super::save_state(&l.layout.instance_dir(&id), &before).unwrap();
		let only: BTreeSet<String> = ["mods/lost-1.0.jar", "mods/moved-1.0.jar"]
			.map(String::from)
			.into();
		let work = Work::Install {
			prepared,
			optional: Vec::new(),
			how: Apply::Repair(only),
		};
		let (state, failed) = apply(&l, &id, work).await.unwrap();
		let failed: Vec<_> = failed.iter().map(|f| f.path.as_str()).collect();
		assert_eq!(failed, ["mods/lost-1.0.jar"]);
		assert!(!game.join("config").exists());
		let state = merge_repaired(state, Some(before.clone()));
		assert_eq!(state, before);
	}

	#[tokio::test]
	async fn repair_needs_same_version() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let mut prepared = pack(&l, &[("mods/a.jar", b"mod")], &[]);
		let id = pack_instance(&l, &prepared).await;
		played(&l, &id).await;
		let instance = l.instances.get(&id).await.unwrap();
		check_repair(&instance, &prepared).unwrap();
		l.instances
			.modify(&id, |i| {
				i.game_version = "1.21".into();
				Ok(())
			})
			.await
			.unwrap();
		let before = l.instances.get(&id).await.unwrap();
		let only = BTreeSet::from(["mods/a.jar".to_owned()]);
		let events: Arc<dyn InstallEvents> = Arc::new(Quiet);
		let install = Work::Install {
			prepared: prepared.clone(),
			optional: Vec::new(),
			how: Apply::Repair(only.clone()),
		};
		let update = Work::Update {
			prepared: prepared.clone(),
			optional: Vec::new(),
			backup: None,
			only: Some(only),
		};
		for work in [install, update] {
			let cancel = CancellationToken::new();
			let result = work_run(&l, &id, "none", work, &events, &cancel).await;
			let (code, details) = error_of(result);
			assert_eq!(code, ErrorCode::ContentIncompatible);
			assert_eq!(details, pending::VERSION_MISMATCH);
		}
		let after = l.instances.get(&id).await.unwrap();
		assert_eq!(after.game_version, before.game_version);
		assert_eq!(after.installed, before.installed);
		assert!(!pending::exists(&l.layout.instance_dir(&id)));

		// Модпак успели обновить: файлы прежней версии не возвращаются.
		let mut updated = instance;
		updated.modpack.as_mut().unwrap().version_id = Some("2".into());
		prepared.link.version_id = Some("1".into());
		assert!(check_repair(&updated, &prepared).is_err());
	}

	#[test]
	fn retry_remembers_failed_files() {
		let request = PackRequest::Install {
			token: "t".into(),
			optional: Vec::new(),
		};
		let set = |paths: &[&str]| -> BTreeSet<String> {
			paths.iter().map(|p| (*p).to_owned()).collect()
		};
		assert_eq!(request.clone().for_retry(None), (request.clone(), None));
		let (inner, only) = request.clone().for_retry(Some(set(&["a", "b"])));
		assert_eq!((&inner, &only), (&request, &Some(set(&["a", "b"]))));
		let repair = inner.limited(only.as_ref());
		// Повтор сорвался целиком — список прежний; остался один файл — только он.
		assert_eq!(
			repair.clone().for_retry(None),
			(request.clone(), Some(set(&["a", "b"])))
		);
		assert_eq!(
			repair.for_retry(Some(set(&["b"]))),
			(request, Some(set(&["b"])))
		);
	}

	#[test]
	fn import_repair_copies_only_failed() {
		let dir = tempfile::tempdir().unwrap();
		let (from, to) = (dir.path().join("from"), dir.path().join("to"));
		for rel in ["mods/removed.jar", "mods/sub/failed.jar", "options.txt"] {
			write(&from, rel);
		}
		let only = BTreeSet::from(["mods/sub/failed.jar".to_owned()]);
		let (progress, cancel) = (Progress::silent(), CancellationToken::new());
		copy_selected(&from, &to, &Category::ALL, Some(&only), &progress, &cancel).unwrap();
		assert!(to.join("mods/sub/failed.jar").is_file());
		assert!(!to.join("mods/removed.jar").exists() && !to.join("options.txt").exists());
	}

	#[tokio::test]
	async fn import_is_marked_from_creation() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let item = ImportItem {
			path: "prism".into(),
			launcher: super::super::launchers::LauncherKind::Prism,
			profile: None,
			game_version: None,
			loader: None,
		};
		let mark = PendingWork::Import {
			item,
			include: vec![Category::Mods],
		};
		let vanilla = || Loader {
			kind: LoaderKind::Vanilla,
			version: None,
		};
		let created = l
			.instances
			.create_with("Перенос", GAME, vanilla(), None, None, |_, dir| {
				pending::save(dir, &mark)?;
				assert!(!dir.join("instance.json").exists());
				Ok(())
			})
			.await
			.unwrap();
		// Лаунчер закрыли сразу после создания.
		drop(l);
		let l = launcher(dir.path());
		let instance = l.instances.get(&created.id).await.unwrap();
		assert_eq!(instance.unfinished, Some(Unfinished::Import));
		assert_eq!(instance.install_state, InstallState::Failed);
		assert_eq!(
			pending::read(&l.layout.instance_dir(&created.id)),
			Mark::Work(mark)
		);
		// Отметка не записалась — нет и сборки.
		let refuse = |_: &mut Instance, _: &Path| Err(AppError::storage("нет места"));
		let result = l
			.instances
			.create_with("Нет", GAME, vanilla(), None, None, refuse)
			.await;
		assert_eq!(error_of(result).0, ErrorCode::Storage);
		assert_eq!(l.instances.list().await.len(), 1);
		assert_eq!(
			std::fs::read_dir(l.layout.instances_dir()).unwrap().count(),
			1
		);
	}

	#[tokio::test]
	async fn blocked_link_does_not_stop_fill() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let mut prepared = pack(&l, &[("mods/a.jar", b"mod")], &[("servers.dat", b"pack")]);
		prepared.index.files[0].downloads = vec!["https://example.com/a.jar".into()];
		let id = pack_instance(&l, &prepared).await;
		let work = Work::Install {
			prepared,
			optional: Vec::new(),
			how: Apply::Fill,
		};
		let (_, failed) = apply(&l, &id, work).await.unwrap();
		assert_eq!(failed.len(), 1);
		assert!(l.layout.game_dir(&id).join("servers.dat").is_file());
	}

	#[tokio::test]
	async fn fill_needs_same_version() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(&l, &[], &[("config/a.toml", b"a")]);
		l.packs.pick(&prepared);
		let id = pack_instance(&l, &prepared).await;
		played(&l, &id).await;
		l.instances
			.modify(&id, |i| {
				i.game_version = "1.21".into();
				Ok(())
			})
			.await
			.unwrap();
		let expected = (
			ErrorCode::ContentIncompatible,
			pending::VERSION_MISMATCH.to_owned(),
		);
		let result = begin_resume(&l, &id, InstallMode::Repair).await;
		assert_eq!(error_of(result), expected);
		// Модпак каталога узнаётся только в задаче — отказ там же, до установки игры.
		let cancel = CancellationToken::new();
		let work = install_mark(&prepared);
		let result = resolve_resume(&l, &id, work, true, Progress::silent(), &cancel).await;
		assert_eq!(error_of(result), expected);
		let instance = l.instances.get(&id).await.unwrap();
		assert_eq!(instance.game_version, "1.21");
		assert_eq!(instance.install_state, InstallState::Installed);

		let mut instance = instance;
		let mut req = Requirements {
			game_version: "1.20.1".into(),
			loader: Loader {
				kind: LoaderKind::Forge,
				version: Some("47.4.0".into()),
			},
		};
		instance.game_version = req.game_version.clone();
		instance.loader = Loader {
			kind: LoaderKind::Forge,
			version: Some("1.20.1-47.4.0".into()),
		};
		assert!(fits(&instance, &req));
		req.loader.version = Some("47.3.0".into());
		assert!(!fits(&instance, &req));
	}

	#[tokio::test]
	async fn picked_file_replaces_site_only_archive() {
		let dir = tempfile::tempdir().unwrap();
		let l = launcher(dir.path());
		let prepared = pack(&l, &[], &[("config/a.toml", b"a")]);
		let id = pack_instance(&l, &prepared).await;
		let mut link = prepared.link.clone();
		link.source = PackOrigin::Curseforge;
		link.project_id = Some("10".into());
		link.version_id = Some("20".into());
		link.title = "PACK".into();
		link.version_number = "Pack-1.0.zip".into();
		let saved = link.clone();
		l.instances
			.modify(&id, |i| {
				i.modpack = Some(saved);
				Ok(())
			})
			.await
			.unwrap();
		let token = async || match unknown_install(&l, &l.instances.get(&id).await.unwrap()).await {
			Ok(PendingWork::Install { token, .. }) => token,
			_ => panic!("не установка"),
		};
		// Без выбора — скачивание.
		assert_eq!(token().await, "");
		// Выбран, но каталог его не узнал: по названию и версии.
		l.packs.pick(&prepared);
		assert_eq!(token().await, prepared.token);
		// Узнан как другая версия — не подходит, как та же — подходит.
		let mut known = prepared.clone();
		known.link = link;
		known.link.version_id = Some("21".into());
		l.packs.pick(&known);
		assert_eq!(token().await, "");
		known.link.version_id = Some("20".into());
		l.packs.pick(&known);
		assert_eq!(token().await, prepared.token);
	}

	#[tokio::test]
	async fn import_repeat_adds_only_missing() {
		let dir = tempfile::tempdir().unwrap();
		let (from, to) = (dir.path().join("from"), dir.path().join("to"));
		for (root, rel, data) in [
			(&from, "mods/a.jar", "source"),
			(&from, "mods/off.jar", "source"),
			(&from, "mods/new.jar", "source"),
			(&from, "options.txt", "source"),
			(&to, "mods/a.jar", "player"),
			(&to, "mods/off.jar.disabled", "player"),
			(&to, "options.txt", "player"),
		] {
			write(root, rel);
			std::fs::write(root.join(rel), data).unwrap();
		}
		let progress = Progress::silent();
		let cancel = CancellationToken::new();
		let failed = copy_selected(&from, &to, &Category::ALL, None, &progress, &cancel).unwrap();
		assert!(failed.is_empty());
		assert_eq!(std::fs::read(to.join("mods/a.jar")).unwrap(), b"player");
		assert_eq!(std::fs::read(to.join("options.txt")).unwrap(), b"player");
		assert_eq!(std::fs::read(to.join("mods/new.jar")).unwrap(), b"source");
		assert!(!to.join("mods/off.jar").exists());
		assert_eq!(std::fs::read_dir(to.join("mods")).unwrap().count(), 3);

		// Обычная задача поверх чужой незаконченной не начинается и её отметку не снимает.
		let l = launcher(&dir.path().join("data"));
		let prepared = pack(&l, &[], &[]);
		let id = pack_instance(&l, &prepared).await;
		let root = l.layout.instance_dir(&id);
		let mark = install_mark(&prepared);
		pending::save(&root, &mark).unwrap();
		let info = task_info(PackAction::Import, &prepared.link);
		let request = install_request(&prepared);
		let result = begin(&l, &id, request, info, false, Start::Plain).await;
		assert_eq!(
			error_of(result),
			(ErrorCode::NotInstalled, pending::NOT_FINISHED.to_owned())
		);
		assert_eq!(pending::read(&root), Mark::Work(mark));
	}
}
