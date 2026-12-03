//! Свои картинки сборок и иконки модпаков: черновики в `meta/cache/covers/<token>/`,
//! у сборки — `instances/<id>/cover/`.

pub mod commands;
pub mod process;

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};

use crate::error::{AppError, ErrorCode};
use crate::fs_util;
use crate::instances::{Instance, InstanceCover, Instances};
use crate::paths::Layout;
use process::{Kind, Rejection};

/// Папка картинок внутри папки сборки (вне `minecraft/`: в игру и экспорт не попадает).
pub const DIR: &str = "cover";
const DRAFT_FILE: &str = "draft.json";
const KEY_LEN: usize = 12;
const MODPACK_PREFIX: &str = "modpack-";
/// Черновики, которые так и не применили.
const DRAFT_AGE: Duration = Duration::from_secs(24 * 60 * 60);
/// Файлы в `cover/` моложе этого не трогаем: может идти замена.
const ORPHAN_AGE: Duration = Duration::from_secs(60 * 60);
const ICON_HOSTS: &[&str] = &["cdn.modrinth.com", "media.forgecdn.net"];
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoverMode {
	#[default]
	Scene,
	Custom,
	Modpack,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoverView {
	Image,
	Icon,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoverOrigin {
	File,
	Import,
	Modpack,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Focus {
	pub x: f64,
	pub y: f64,
}

impl Default for Focus {
	fn default() -> Self {
		Self { x: 0.5, y: 0.5 }
	}
}

/// Картинка сборки. В `instance.json` — `key` (имена файлов в `cover/`), пути считаются при чтении.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCover {
	pub key: String,
	pub view: CoverView,
	pub can_image: bool,
	pub can_icon: bool,
	pub width: u32,
	pub height: u32,
	pub focus: Focus,
	pub zoom: f64,
	pub file_name: String,
	pub origin: CoverOrigin,
	/// Адрес иконки модпака: по нему видно, что иконка сменилась.
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub source_url: Option<String>,
	/// Абсолютные пути для asset protocol; в файл не пишутся.
	#[serde(default, skip_deserializing)]
	pub path: String,
	#[serde(default, skip_deserializing)]
	pub small_path: String,
	#[serde(default, skip_deserializing)]
	pub blur_path: Option<String>,
	#[serde(default, skip_deserializing)]
	pub missing: bool,
}

// NaN и бесконечности не сохраняются: `focus` и `zoom` проверяются при записи.
impl Eq for CustomCover {}

/// Поля, которые считаются при чтении и в `instance.json` не попадают.
pub const COMPUTED_FIELDS: [&str; 4] = ["path", "smallPath", "blurPath", "missing"];

/// Картинка прочитана и подготовлена, но ещё не принадлежит сборке.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverDraft {
	pub token: String,
	#[serde(default, skip_deserializing)]
	pub image_path: Option<String>,
	#[serde(default, skip_deserializing)]
	pub small_path: Option<String>,
	#[serde(default, skip_deserializing)]
	pub icon_path: Option<String>,
	#[serde(default, skip_deserializing)]
	pub blur_path: Option<String>,
	pub width: u32,
	pub height: u32,
	pub file_name: String,
	pub square: bool,
	pub can_image: bool,
	pub can_icon: bool,
	pub low_res: bool,
	pub animated: bool,
}

/// Что выбрать вместе с созданием или правкой сборки.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum CoverChoice {
	Scene {
		cover: String,
	},
	Custom {
		/// Нет — правка кадра текущей картинки.
		#[serde(default)]
		token: Option<String>,
		view: CoverView,
		#[serde(default)]
		focus: Option<Focus>,
		#[serde(default)]
		zoom: Option<f64>,
	},
	Modpack,
}

pub fn rejected(details: &str) -> AppError {
	AppError::coded(ErrorCode::CoverRejected, details)
}

impl From<Rejection> for AppError {
	fn from(r: Rejection) -> Self {
		rejected(r.details())
	}
}

pub fn cache_dir(layout: &Layout) -> PathBuf {
	layout.cache_dir().join("covers")
}

pub fn instance_cover_dir(layout: &Layout, id: &str) -> PathBuf {
	layout.instance_dir(id).join(DIR)
}

fn is_valid_key(key: &str) -> bool {
	!key.is_empty()
		&& key.len() <= 40
		&& key
			.bytes()
			.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

struct Names {
	image: String,
	small: String,
	icon: String,
	blur: String,
}

fn names(key: &str) -> Names {
	Names {
		image: format!("{key}.jpg"),
		small: format!("{key}-s.jpg"),
		icon: format!("{key}.png"),
		blur: format!("{key}-blur.jpg"),
	}
}

/// Файлы картинки с этим ключом, которые должны лежать в `cover/`.
fn files_of(cover: &CustomCover) -> Vec<String> {
	let n = names(&cover.key);
	let mut files = Vec::new();
	if cover.can_image {
		files.extend([n.image, n.small]);
	}
	if cover.can_icon {
		files.extend([n.icon, n.blur]);
	}
	files
}

fn path_string(path: &Path) -> String {
	path.display().to_string()
}

/// Заполняет пути по виду. `false` — файлов нет (удалили руками) или ключ испорчен.
pub fn resolve(dir: &Path, cover: &mut CustomCover) -> bool {
	let present = (|| {
		if !is_valid_key(&cover.key) {
			return None;
		}
		let n = names(&cover.key);
		let (main, small, blur) = match cover.view {
			CoverView::Image if cover.can_image => (n.image, n.small, None),
			CoverView::Icon if cover.can_icon => (n.icon.clone(), n.icon, Some(n.blur)),
			_ => return None,
		};
		let main = fs_util::safe_join(dir, &main)?;
		let small = fs_util::safe_join(dir, &small)?;
		let blur = match blur {
			Some(b) => Some(fs_util::safe_join(dir, &b)?),
			None => None,
		};
		let all_there =
			main.is_file() && small.is_file() && blur.as_ref().is_none_or(|b| b.is_file());
		if !all_there {
			return None;
		}
		cover.path = path_string(&main);
		cover.small_path = path_string(&small);
		cover.blur_path = blur.as_deref().map(path_string);
		Some(())
	})()
	.is_some();
	cover.missing = !present;
	if !present {
		cover.path.clear();
		cover.small_path.clear();
		cover.blur_path = None;
	}
	present
}

/// Ответ для интерфейса: пути, пропавшие файлы, режим без своей картинки — сцена.
pub fn overlay(layout: &Layout, instance: &mut Instance) {
	if instance.custom_cover.is_none() && instance.modpack_cover.is_none() {
		if instance.cover_mode != CoverMode::Scene {
			instance.cover_mode = CoverMode::Scene;
		}
		return;
	}
	let dir = instance_cover_dir(layout, &instance.id);
	let custom_ok = match instance.custom_cover.as_mut() {
		Some(c) => resolve(&dir, c),
		None => false,
	};
	if let Some(c) = instance.modpack_cover.as_mut()
		&& !resolve(&dir, c)
	{
		instance.modpack_cover = None;
	}
	let shown = match instance.cover_mode {
		CoverMode::Custom if !custom_ok => CoverMode::Scene,
		CoverMode::Modpack if instance.modpack_cover.is_none() => CoverMode::Scene,
		mode => mode,
	};
	instance.cover_mode = shown;
}

fn token_of(bytes: &[u8], kind: Kind) -> String {
	let mut hash = Sha1::new();
	hash.update(kind.tag());
	hash.update(bytes);
	crate::download::to_hex(&hash.finalize())
}

fn io_storage(path: &Path, err: std::io::Error) -> AppError {
	AppError::storage(format!("{}: {err}", path.display()))
}

fn fill_draft(dir: &Path, draft: &mut CoverDraft) -> bool {
	let file = |name: &str| {
		let path = dir.join(name);
		path.is_file().then(|| path_string(&path))
	};
	draft.image_path = None;
	draft.small_path = None;
	draft.icon_path = None;
	draft.blur_path = None;
	if draft.can_image {
		let (Some(image), Some(small)) = (file("image.jpg"), file("image-s.jpg")) else {
			return false;
		};
		draft.image_path = Some(image);
		draft.small_path = Some(small);
	}
	if draft.can_icon {
		let (Some(icon), Some(blur)) = (file("icon.png"), file("icon-blur.jpg")) else {
			return false;
		};
		draft.icon_path = Some(icon);
		draft.blur_path = Some(blur);
	}
	true
}

/// Черновик по токену. Нет (кэш убран) — `cover_rejected` / `expired`.
pub fn load_draft(layout: &Layout, token: &str) -> Result<CoverDraft, AppError> {
	let expired = || rejected("expired");
	if !fs_util::is_sha1_hex(token) {
		return Err(expired());
	}
	let dir = fs_util::safe_join(&cache_dir(layout), token).ok_or_else(expired)?;
	let text = std::fs::read(dir.join(DRAFT_FILE)).map_err(|_| expired())?;
	let mut draft: CoverDraft = serde_json::from_slice(&text).map_err(|_| expired())?;
	if draft.token != token || !fill_draft(&dir, &mut draft) {
		return Err(expired());
	}
	Ok(draft)
}

fn clean_file_name(name: &str) -> String {
	let name: String = name.chars().filter(|c| !c.is_control()).take(128).collect();
	if name.trim().is_empty() {
		"image".to_owned()
	} else {
		name
	}
}

/// Готовит картинку в кэш черновиков (блокирующая). Тот же файл второй раз берётся из кэша.
pub fn prepare_bytes(
	layout: &Layout,
	bytes: &[u8],
	kind: Kind,
	file_name: &str,
) -> Result<CoverDraft, AppError> {
	let token = token_of(bytes, kind);
	let dir = cache_dir(layout).join(&token);
	let file_name = clean_file_name(file_name);
	if let Ok(mut draft) = load_draft(layout, &token) {
		draft.file_name = file_name;
		// Перезапись ещё и отодвигает уборку черновика.
		write_draft(&dir, &draft)?;
		return Ok(draft);
	}
	let prepared = process::prepare(bytes, kind)?;
	std::fs::create_dir_all(&dir).map_err(|e| io_storage(&dir, e))?;
	let write = |name: &str, data: &[u8]| {
		let path = dir.join(name);
		fs_util::write_atomic(&path, data).map_err(|e| io_storage(&path, e))
	};
	if let Some((big, small)) = &prepared.image {
		write("image.jpg", big)?;
		write("image-s.jpg", small)?;
	}
	if let Some((icon, blur)) = &prepared.icon {
		write("icon.png", icon)?;
		write("icon-blur.jpg", blur)?;
	}
	let mut draft = CoverDraft {
		token,
		image_path: None,
		small_path: None,
		icon_path: None,
		blur_path: None,
		width: prepared.width,
		height: prepared.height,
		file_name,
		square: prepared.square,
		can_image: prepared.image.is_some(),
		can_icon: prepared.icon.is_some(),
		low_res: prepared.low_res,
		animated: prepared.animated,
	};
	write_draft(&dir, &draft)?;
	fill_draft(&dir, &mut draft);
	Ok(draft)
}

fn write_draft(dir: &Path, draft: &CoverDraft) -> Result<(), AppError> {
	let path = dir.join(DRAFT_FILE);
	let json = serde_json::to_vec(draft).map_err(|e| AppError::storage(e.to_string()))?;
	fs_util::write_atomic(&path, &json).map_err(|e| io_storage(&path, e))
}

/// Файл с диска: проверка и подготовка (блокирующая).
pub fn prepare_file(layout: &Layout, path: &Path) -> Result<CoverDraft, AppError> {
	if !path.exists() {
		return Err(AppError::coded(ErrorCode::FileNotFound, path_string(path)));
	}
	let bytes = process::read_file(path, process::MAX_FILE_BYTES)?;
	let name = path
		.file_name()
		.map(|n| n.to_string_lossy().into_owned())
		.unwrap_or_default();
	prepare_bytes(layout, &bytes, Kind::Any, &name)
}

fn check_frame(focus: Focus, zoom: f64) -> Result<(Focus, f64), AppError> {
	let unit = |v: f64| v.is_finite() && (0.0..=1.0).contains(&v);
	if !unit(focus.x) || !unit(focus.y) || !zoom.is_finite() || !(1.0..=3.0).contains(&zoom) {
		return Err(AppError::coded(ErrorCode::InvalidValue, "coverChoice"));
	}
	let round = |v: f64, step: f64| (v / step).round() * step;
	Ok((
		Focus {
			x: round(focus.x, 0.001),
			y: round(focus.y, 0.001),
		},
		round(zoom, 0.05).clamp(1.0, 3.0),
	))
}

fn check_view(view: CoverView, can_image: bool, can_icon: bool) -> Result<(), AppError> {
	let ok = match view {
		CoverView::Image => can_image,
		CoverView::Icon => can_icon,
	};
	if ok { Ok(()) } else { Err(rejected("view")) }
}

/// Копирует файлы черновика в `cover/` под ключом `key`. Возвращает файлы, которых раньше не было
/// (их удаляет откат).
fn install_files(
	layout: &Layout,
	id: &str,
	draft: &CoverDraft,
	key: &str,
) -> Result<Vec<PathBuf>, AppError> {
	let instance_dir = layout.instance_dir(id);
	// Сборку удалили, пока шла подготовка: папку заново не создаём.
	if !instance_dir.join(crate::instances::FILE_NAME).is_file() {
		return Err(AppError::coded(ErrorCode::InstanceNotFound, id));
	}
	let source = cache_dir(layout).join(&draft.token);
	let dir = instance_cover_dir(layout, id);
	// Не `create_dir_all`: если сборку удалили после проверки, папка сборки заново не появится.
	match std::fs::create_dir(&dir) {
		Ok(()) => {}
		Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
			return Err(AppError::coded(ErrorCode::InstanceNotFound, id));
		}
		Err(e) => return Err(io_storage(&dir, e)),
	}
	let n = names(key);
	let mut pairs = Vec::new();
	if draft.can_image {
		pairs.push(("image.jpg", n.image));
		pairs.push(("image-s.jpg", n.small));
	}
	if draft.can_icon {
		pairs.push(("icon.png", n.icon));
		pairs.push(("icon-blur.jpg", n.blur));
	}
	let mut created = Vec::new();
	for (from, to) in pairs {
		let target = fs_util::safe_join(&dir, &to).ok_or_else(|| rejected("expired"))?;
		let existed = target.is_file();
		let result = std::fs::read(source.join(from))
			.map_err(|_| rejected("expired"))
			.and_then(|bytes| {
				fs_util::write_atomic(&target, &bytes).map_err(|e| io_storage(&target, e))
			});
		if let Err(err) = result {
			remove_paths(&created);
			return Err(err);
		}
		if !existed {
			created.push(target);
		}
	}
	Ok(created)
}

fn remove_paths(paths: &[PathBuf]) {
	for path in paths {
		if let Err(err) = std::fs::remove_file(path)
			&& err.kind() != std::io::ErrorKind::NotFound
		{
			log::warn!("не удалось удалить {}: {err}", path.display());
		}
	}
}

/// Сборку копируют: смена картинки удалила бы файлы, которые копия ещё не забрала.
fn ensure_not_copying(instances: &Instances, id: &str) -> Result<(), AppError> {
	if instances.is_copying(id) {
		Err(AppError::coded(ErrorCode::InstanceBusy, id))
	} else {
		Ok(())
	}
}

/// Удаляет файлы прежней картинки (производные, исходник остаётся у человека — не в корзину).
/// Пока идёт копирование сборки, файлы остаются: их уберёт уборка при запуске.
fn remove_cover_files(instances: &Instances, layout: &Layout, id: &str, cover: &CustomCover) {
	if instances.is_copying(id) {
		return;
	}
	let dir = instance_cover_dir(layout, id);
	if !is_valid_key(&cover.key) {
		return;
	}
	let n = names(&cover.key);
	let paths: Vec<_> = [n.image, n.small, n.icon, n.blur]
		.iter()
		.filter_map(|name| fs_util::safe_join(&dir, name))
		.collect();
	remove_paths(&paths);
}

async fn blocking<T: Send + 'static>(
	f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
	tokio::task::spawn_blocking(f)
		.await
		.map_err(|e| AppError::unknown(e.to_string()))?
}

/// Ставит черновик своей картинкой сборки и включает режим `custom`.
#[allow(clippy::too_many_arguments)]
pub async fn set_custom(
	instances: &Instances,
	layout: &Layout,
	id: &str,
	draft: CoverDraft,
	view: CoverView,
	focus: Focus,
	zoom: f64,
	origin: CoverOrigin,
) -> Result<Instance, AppError> {
	ensure_not_copying(instances, id)?;
	let (focus, zoom) = check_frame(focus, zoom)?;
	check_view(view, draft.can_image, draft.can_icon)?;
	instances.get(id).await?;
	let key = draft.token[..KEY_LEN].to_owned();
	let created = {
		let (layout, id, draft, key) = (layout.clone(), id.to_owned(), draft.clone(), key.clone());
		blocking(move || install_files(&layout, &id, &draft, &key)).await?
	};
	let cover = CustomCover {
		key: key.clone(),
		view,
		can_image: draft.can_image,
		can_icon: draft.can_icon,
		width: draft.width,
		height: draft.height,
		focus,
		zoom,
		file_name: draft.file_name.clone(),
		origin,
		source_url: None,
		path: String::new(),
		small_path: String::new(),
		blur_path: None,
		missing: false,
	};
	let mut old = None;
	let result = instances
		.modify(id, |inst| {
			ensure_not_copying(instances, id)?;
			old = inst.custom_cover.replace(cover);
			inst.cover_mode = CoverMode::Custom;
			Ok(())
		})
		.await;
	match result {
		Ok(instance) => {
			if let Some(old) = old.filter(|o| o.key != key) {
				remove_cover_files(instances, layout, id, &old);
			}
			Ok(instance)
		}
		Err(err) => {
			remove_paths(&created);
			Err(err)
		}
	}
}

/// Ставит иконку модпака (`modpackCover`). `switch` — включить режим `modpack`, если сейчас сцена.
pub async fn set_modpack_cover(
	instances: &Instances,
	layout: &Layout,
	id: &str,
	draft: CoverDraft,
	url: &str,
	switch: bool,
) -> Result<Instance, AppError> {
	ensure_not_copying(instances, id)?;
	check_view(CoverView::Icon, false, draft.can_icon)?;
	instances.get(id).await?;
	let key = format!("{MODPACK_PREFIX}{}", &draft.token[..KEY_LEN]);
	let created = {
		let mut icon_only = draft.clone();
		icon_only.can_image = false;
		let (layout, id, key) = (layout.clone(), id.to_owned(), key.clone());
		blocking(move || install_files(&layout, &id, &icon_only, &key)).await?
	};
	let cover = CustomCover {
		key: key.clone(),
		view: CoverView::Icon,
		can_image: false,
		can_icon: true,
		width: draft.width,
		height: draft.height,
		focus: Focus::default(),
		zoom: 1.0,
		file_name: draft.file_name.clone(),
		origin: CoverOrigin::Modpack,
		source_url: Some(url.to_owned()),
		path: String::new(),
		small_path: String::new(),
		blur_path: None,
		missing: false,
	};
	let mut old = None;
	let result = instances
		.modify(id, |inst| {
			ensure_not_copying(instances, id)?;
			old = inst.modpack_cover.replace(cover);
			if switch && inst.cover_mode == CoverMode::Scene {
				inst.cover_mode = CoverMode::Modpack;
			}
			Ok(())
		})
		.await;
	match result {
		Ok(instance) => {
			if let Some(old) = old.filter(|o| o.key != key) {
				remove_cover_files(instances, layout, id, &old);
			}
			Ok(instance)
		}
		Err(err) => {
			remove_paths(&created);
			Err(err)
		}
	}
}

/// «Убрать картинку»: файлы удаляются, режим `custom` → сцена.
pub async fn remove_custom(
	instances: &Instances,
	layout: &Layout,
	id: &str,
) -> Result<Instance, AppError> {
	ensure_not_copying(instances, id)?;
	let mut old = None;
	let instance = instances
		.modify(id, |inst| {
			ensure_not_copying(instances, id)?;
			old = inst.custom_cover.take();
			if inst.cover_mode == CoverMode::Custom {
				inst.cover_mode = CoverMode::Scene;
			}
			Ok(())
		})
		.await?;
	if let Some(old) = old {
		remove_cover_files(instances, layout, id, &old);
	}
	Ok(instance)
}

/// Проверяет выбор до создания сборки: черновик на месте и вид подходит.
pub fn check_choice(layout: &Layout, choice: &CoverChoice) -> Result<(), AppError> {
	match choice {
		CoverChoice::Scene { cover } => InstanceCover::parse(cover).map(|_| ()),
		CoverChoice::Custom {
			token,
			view,
			focus,
			zoom,
		} => {
			check_frame(focus.unwrap_or_default(), zoom.unwrap_or(1.0))?;
			if let Some(token) = token {
				let draft = load_draft(layout, token)?;
				check_view(*view, draft.can_image, draft.can_icon)?;
			}
			Ok(())
		}
		CoverChoice::Modpack => Ok(()),
	}
}

/// Применяет выбор к существующей сборке. `modpack` без скачанной иконки — `invalid_value`
/// (иконку докачивает [`commands::ensure_modpack_cover`]).
pub async fn apply_choice(
	instances: &Instances,
	layout: &Layout,
	id: &str,
	choice: CoverChoice,
) -> Result<Instance, AppError> {
	ensure_not_copying(instances, id)?;
	match choice {
		CoverChoice::Scene { cover } => {
			let cover = InstanceCover::parse(&cover)?;
			instances
				.modify(id, |inst| {
					inst.cover = cover;
					inst.cover_mode = CoverMode::Scene;
					Ok(())
				})
				.await
		}
		CoverChoice::Custom {
			token: Some(token),
			view,
			focus,
			zoom,
		} => {
			let draft = {
				let (layout, token) = (layout.clone(), token.clone());
				blocking(move || load_draft(&layout, &token)).await?
			};
			set_custom(
				instances,
				layout,
				id,
				draft,
				view,
				focus.unwrap_or_default(),
				zoom.unwrap_or(1.0),
				CoverOrigin::File,
			)
			.await
		}
		CoverChoice::Custom {
			token: None,
			view,
			focus,
			zoom,
		} => {
			let (focus, zoom) = check_frame(focus.unwrap_or_default(), zoom.unwrap_or(1.0))?;
			let dir = instance_cover_dir(layout, id);
			instances
				.modify(id, |inst| {
					let cover = inst
						.custom_cover
						.as_mut()
						.ok_or_else(|| AppError::coded(ErrorCode::InvalidValue, "customCover"))?;
					check_view(view, cover.can_image, cover.can_icon)?;
					cover.view = view;
					cover.focus = focus;
					cover.zoom = zoom;
					if !resolve(&dir, &mut cover.clone()) {
						return Err(AppError::coded(ErrorCode::FileNotFound, "customCover"));
					}
					inst.cover_mode = CoverMode::Custom;
					Ok(())
				})
				.await
		}
		CoverChoice::Modpack => {
			instances
				.modify(id, |inst| {
					if inst.modpack_cover.is_none() {
						return Err(AppError::coded(ErrorCode::InvalidValue, "modpackCover"));
					}
					inst.cover_mode = CoverMode::Modpack;
					Ok(())
				})
				.await
		}
	}
}

/// Значок из другого лаунчера: `data:` URL картинки. Квадратная — «Значок», иначе «Картинка».
pub async fn import_icon(
	instances: &Instances,
	layout: &Layout,
	id: &str,
	data_url: &str,
) -> Result<Instance, AppError> {
	use base64::Engine;
	let bytes = data_url
		.split_once(";base64,")
		.and_then(|(_, b64)| base64::engine::general_purpose::STANDARD.decode(b64).ok())
		.ok_or_else(|| rejected("format"))?;
	let draft = {
		let layout = layout.clone();
		blocking(move || prepare_bytes(&layout, &bytes, Kind::Any, "icon")).await?
	};
	let view = if draft.can_icon {
		CoverView::Icon
	} else {
		CoverView::Image
	};
	set_custom(
		instances,
		layout,
		id,
		draft,
		view,
		Focus::default(),
		1.0,
		CoverOrigin::Import,
	)
	.await
}

/// Адрес иконки модпака: только `https` и CDN каталогов.
pub fn icon_url_allowed(url: &url::Url) -> bool {
	url.scheme() == "https"
		&& url
			.host_str()
			.is_some_and(|h| ICON_HOSTS.iter().any(|x| h.eq_ignore_ascii_case(x)))
}

fn client() -> Result<&'static reqwest::Client, AppError> {
	static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
	if let Some(client) = CLIENT.get() {
		return Ok(client);
	}
	let policy = reqwest::redirect::Policy::custom(|attempt| {
		if attempt.previous().len() >= 5 {
			attempt.error("слишком много перенаправлений")
		} else if !icon_url_allowed(attempt.url()) {
			attempt.error("перенаправление на чужой хост")
		} else {
			attempt.follow()
		}
	});
	let client = reqwest::Client::builder()
		.user_agent(crate::http::USER_AGENT)
		.connect_timeout(Duration::from_secs(10))
		.timeout(FETCH_TIMEOUT)
		.redirect(policy)
		.build()
		.map_err(|e| AppError::unknown(e.without_url().to_string()))?;
	Ok(CLIENT.get_or_init(|| client))
}

fn fetch_error(err: reqwest::Error) -> AppError {
	if err.is_redirect() {
		rejected("url")
	} else if err.is_timeout() {
		AppError::coded(ErrorCode::SourceUnavailable, "timeout")
	} else if err.is_connect() {
		AppError::coded(ErrorCode::Network, err.without_url().to_string())
	} else {
		AppError::coded(ErrorCode::SourceUnavailable, err.without_url().to_string())
	}
}

/// Скачивает иконку модпака (до 2 МБ, только разрешённые хосты, перенаправления проверяются).
pub async fn fetch_icon(url: &str) -> Result<Vec<u8>, AppError> {
	let parsed = url::Url::parse(url).map_err(|_| rejected("url"))?;
	if !icon_url_allowed(&parsed) {
		return Err(rejected("url"));
	}
	let mut response = client()?.get(parsed).send().await.map_err(fetch_error)?;
	if !response.status().is_success() {
		return Err(AppError::coded(
			ErrorCode::SourceUnavailable,
			response.status().as_u16().to_string(),
		));
	}
	if response
		.content_length()
		.is_some_and(|len| len > process::MAX_URL_BYTES)
	{
		return Err(Rejection::TooLarge.into());
	}
	let mut bytes = Vec::new();
	while let Some(chunk) = response.chunk().await.map_err(fetch_error)? {
		bytes.extend_from_slice(&chunk);
		if bytes.len() as u64 > process::MAX_URL_BYTES {
			return Err(Rejection::TooLarge.into());
		}
	}
	Ok(bytes)
}

/// Скачивает и готовит иконку модпака как черновик.
pub async fn prepare_url(layout: &Layout, url: &str) -> Result<CoverDraft, AppError> {
	let bytes = fetch_icon(url).await?;
	let name = url::Url::parse(url)
		.ok()
		.and_then(|u| u.path_segments()?.next_back().map(str::to_owned))
		.unwrap_or_default();
	let layout = layout.clone();
	blocking(move || prepare_bytes(&layout, &bytes, Kind::PackIcon, &name)).await
}

fn allowed_dirs() -> &'static Mutex<HashSet<PathBuf>> {
	static SET: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
	SET.get_or_init(Default::default)
}

/// Открывает папку asset protocol (один раз за запуск).
pub fn allow_dir(app: &tauri::AppHandle, dir: PathBuf) {
	use tauri::Manager;
	let fresh = allowed_dirs()
		.lock()
		.map(|mut set| set.insert(dir.clone()))
		.unwrap_or(true);
	if !fresh {
		return;
	}
	if let Err(err) = app.asset_protocol_scope().allow_directory(&dir, false) {
		log::warn!("asset protocol: {}: {err}", dir.display());
	}
}

/// Файлы картинок лежат прямо в `instances/<id>/cover`, рекурсия не нужна.
pub fn allow_instance(app: &tauri::AppHandle, layout: &Layout, id: &str) {
	allow_dir(app, instance_cover_dir(layout, id));
}

/// Папка одного черновика: файлы лежат прямо в ней (scope нерекурсивный, корень кэша не подходит).
pub fn allow_draft(app: &tauri::AppHandle, layout: &Layout, token: &str) {
	if let Some(dir) = fs_util::safe_join(&cache_dir(layout), token) {
		allow_dir(app, dir);
	}
}

/// Ключи картинок сборки: файлы с другими ключами в `cover/` — остатки прерванной замены.
pub fn keys_of(instance: &Instance) -> Vec<String> {
	instance
		.custom_cover
		.iter()
		.chain(instance.modpack_cover.iter())
		.flat_map(files_of)
		.collect()
}

fn older_than(path: &Path, age: Duration) -> bool {
	std::fs::metadata(path)
		.and_then(|m| m.modified())
		.ok()
		.and_then(|t| SystemTime::now().duration_since(t).ok())
		.is_some_and(|d| d >= age)
}

/// Уборка при запуске: старые черновики и файлы `cover/`, на которые сборка не ссылается.
pub fn cleanup(cache: &Path, instances: Vec<(PathBuf, Vec<String>)>) {
	cleanup_with(cache, instances, DRAFT_AGE, ORPHAN_AGE);
}

fn cleanup_with(
	cache: &Path,
	instances: Vec<(PathBuf, Vec<String>)>,
	draft_age: Duration,
	orphan_age: Duration,
) {
	if let Ok(entries) = std::fs::read_dir(cache) {
		for entry in entries.flatten() {
			let path = entry.path();
			let marker = path.join(DRAFT_FILE);
			let stamp = if marker.exists() {
				marker
			} else {
				path.clone()
			};
			if path.is_dir() && older_than(&stamp, draft_age) {
				match std::fs::remove_dir_all(&path) {
					Ok(()) => log::info!("удалён старый черновик обложки {}", path.display()),
					Err(err) => log::warn!("не удалось удалить {}: {err}", path.display()),
				}
			}
		}
	}
	for (dir, keep) in instances {
		let Ok(entries) = std::fs::read_dir(&dir) else {
			continue;
		};
		for entry in entries.flatten() {
			let name = entry.file_name().to_string_lossy().into_owned();
			let path = entry.path();
			if path.is_file() && !keep.contains(&name) && older_than(&path, orphan_age) {
				match std::fs::remove_file(&path) {
					Ok(()) => log::info!("дочищено: {}", path.display()),
					Err(err) => log::warn!("не удалось дочистить {}: {err}", path.display()),
				}
			}
		}
	}
}

#[cfg(test)]
mod tests;
