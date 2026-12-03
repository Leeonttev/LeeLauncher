//! Команды Tauri для своих картинок сборок.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};

use super::{CoverChoice, CoverDraft};
use crate::error::{AppError, ErrorCode};
use crate::lang::Lang;
use crate::launcher::Launcher;

type L<'a> = State<'a, Arc<Launcher>>;

/// Картинка с диска: без `path` — системное окно выбора (`null` — закрыли).
#[tauri::command]
pub async fn cover_prepare(
	app: AppHandle,
	l: L<'_>,
	path: Option<String>,
	lang: Option<Lang>,
) -> Result<Option<CoverDraft>, AppError> {
	let path = match path {
		Some(path) => PathBuf::from(path),
		None => match pick(&app, lang.unwrap_or_default()).await? {
			Some(path) => path,
			None => return Ok(None),
		},
	};
	let layout = l.layout.clone();
	let draft = tokio::task::spawn_blocking(move || super::prepare_file(&layout, &path))
		.await
		.map_err(|e| AppError::unknown(e.to_string()))??;
	super::allow_draft(&app, &l.layout, &draft.token);
	Ok(Some(draft))
}

/// Иконка модпака по адресу (сборки ещё нет): только CDN Modrinth и CurseForge.
#[tauri::command]
pub async fn cover_prepare_url(
	app: AppHandle,
	l: L<'_>,
	url: String,
) -> Result<CoverDraft, AppError> {
	let draft = super::prepare_url(&l.layout, &url).await?;
	super::allow_draft(&app, &l.layout, &draft.token);
	Ok(draft)
}

async fn pick(app: &AppHandle, lang: Lang) -> Result<Option<PathBuf>, AppError> {
	use tauri_plugin_dialog::DialogExt;
	let title =
		crate::modpacks::commands::dialog_title(lang, "Выберите картинку", "Choose an image");
	let filter = crate::modpacks::commands::dialog_title(lang, "Картинки", "Images");
	let mut dialog = app
		.dialog()
		.file()
		.set_title(title)
		.add_filter(filter, &["png", "jpg", "jpeg", "webp", "gif"]);
	if let Some(dir) = dirs::picture_dir()
		.filter(|d| d.is_dir())
		.or_else(|| dirs::download_dir().filter(|d| d.is_dir()))
	{
		dialog = dialog.set_directory(dir);
	}
	let dialog = crate::modpacks::commands::with_parent(app, dialog);
	let (tx, rx) = tokio::sync::oneshot::channel();
	dialog.pick_file(move |file| {
		let _ = tx.send(file);
	});
	let Some(file) = rx.await.ok().flatten() else {
		return Ok(None);
	};
	file.into_path()
		.map(Some)
		.map_err(|e| AppError::coded(ErrorCode::FileNotFound, e.to_string()))
}

/// Скачивает иконку модпака сборки, если её ещё нет или у модпака она сменилась.
/// `switch` — включить режим `modpack`, если сейчас сцена.
pub async fn ensure_modpack_cover(
	app: &AppHandle,
	l: &Launcher,
	id: &str,
	switch: bool,
) -> Result<(), AppError> {
	let instance = l.instances.get(id).await?;
	let Some(url) = instance.modpack.as_ref().and_then(|m| m.icon_url.clone()) else {
		return Err(AppError::coded(ErrorCode::InvalidValue, "modpackCover"));
	};
	let current = instance
		.modpack_cover
		.as_ref()
		.filter(|c| c.source_url.as_deref() == Some(url.as_str()));
	if current.is_some() {
		if switch {
			l.instances
				.modify(id, |inst| {
					if inst.cover_mode == super::CoverMode::Scene {
						inst.cover_mode = super::CoverMode::Modpack;
					}
					Ok(())
				})
				.await?;
		}
		return Ok(());
	}
	let draft = super::prepare_url(&l.layout, &url).await?;
	super::allow_instance(app, &l.layout, id);
	super::set_modpack_cover(&l.instances, &l.layout, id, draft, &url, switch).await?;
	Ok(())
}

/// Иконка модпака в фоне (установка и обновление модпака): ошибка — только в лог.
pub fn spawn_modpack_cover(app: AppHandle, l: Arc<Launcher>, id: String, switch: bool) {
	tauri::async_runtime::spawn(async move {
		match ensure_modpack_cover(&app, &l, &id, switch).await {
			Ok(()) => {
				use tauri::Emitter;
				let list = l.instances.list().await;
				if let Err(err) = app.emit(crate::instances::commands::EVENT_CHANGED, list) {
					log::warn!("не удалось отправить instances-changed: {err}");
				}
			}
			Err(err) => log::warn!(
				"сборка {id}: иконка модпака не скачалась: {:?} {:?}",
				err.code,
				err.details
			),
		}
	});
}

/// Выбор обложки для существующей сборки (`instance_update`, после создания).
pub async fn apply(
	app: &AppHandle,
	l: &Launcher,
	id: &str,
	choice: CoverChoice,
) -> Result<(), AppError> {
	super::allow_instance(app, &l.layout, id);
	if choice == CoverChoice::Modpack && l.instances.get(id).await?.modpack_cover.is_none() {
		// Сборка из модпака, поставленная до своих обложек: иконку докачиваем сейчас.
		ensure_modpack_cover(app, l, id, false).await?;
	}
	super::apply_choice(&l.instances, &l.layout, id, choice).await?;
	Ok(())
}
