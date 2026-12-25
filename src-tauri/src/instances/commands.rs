//! Команды Tauri: версии и загрузчики, сборки, установка, Java, настройки.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;

use super::install::{
	self, EVENT_FINISHED, EVENT_JAVA_PROGRESS, EVENT_PROGRESS, InstallEvents, InstallFinished,
	InstallMode, InstallProgress, VersionChange,
};
use super::{Instance, InstancePatch, Loader};
use crate::download::Progress;
use crate::downloads::{Download, Target};
use crate::error::{AppError, ErrorCode};
use crate::java::{self, JavaInstall};
use crate::lang::Lang;
use crate::launcher::Launcher;
use crate::meta::model::VersionType;
use crate::meta::{GameVersions, Listed, LoaderKind, LoaderVersionEntry};
use crate::settings::{Settings, SettingsPatch};
use crate::sysmem::{self, SystemMemory};

pub const EVENT_CHANGED: &str = "instances-changed";

type L<'a> = State<'a, Arc<Launcher>>;

fn emit<T: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: T) {
	if let Err(err) = app.emit(event, payload) {
		log::warn!("не удалось отправить {event}: {err}");
	}
}

async fn emit_changed(app: &AppHandle, l: &Launcher) {
	emit(app, EVENT_CHANGED, l.instances.list().await);
	// Название или версия идущей сборки могли смениться.
	crate::presence::refresh(app);
}

pub(crate) struct TauriEvents(pub AppHandle);

impl InstallEvents for TauriEvents {
	fn progress(&self, progress: InstallProgress) {
		emit(&self.0, EVENT_PROGRESS, progress);
	}

	fn changed(&self, instances: Vec<Instance>) {
		emit(&self.0, EVENT_CHANGED, instances);
	}

	fn finished(&self, finished: InstallFinished) {
		emit(&self.0, EVENT_FINISHED, finished);
	}
}

#[tauri::command]
pub async fn minecraft_versions(
	l: L<'_>,
	kinds: Option<Vec<VersionType>>,
	refresh: Option<bool>,
) -> Result<GameVersions, AppError> {
	l.meta
		.game_versions(
			kinds.as_deref(),
			refresh.unwrap_or(false),
			&CancellationToken::new(),
		)
		.await
}

#[tauri::command]
pub async fn loader_game_versions(
	l: L<'_>,
	loader: LoaderKind,
) -> Result<Listed<String>, AppError> {
	l.meta
		.loader_game_versions(loader, &CancellationToken::new())
		.await
}

#[tauri::command]
pub async fn loader_versions(
	l: L<'_>,
	loader: LoaderKind,
	game_version: String,
) -> Result<Listed<LoaderVersionEntry>, AppError> {
	l.meta
		.loader_versions(loader, &game_version, &CancellationToken::new())
		.await
}

/// Версия игры есть в манифесте, загрузчик её поддерживает (и указанная версия загрузчика существует).
pub(crate) async fn check_version(
	l: &Launcher,
	game_version: &str,
	loader: &Loader,
) -> Result<(), AppError> {
	let cancel = CancellationToken::new();
	l.meta.find_version(game_version, &cancel).await?;
	if loader.kind == LoaderKind::Vanilla {
		return Ok(());
	}
	let versions = l
		.meta
		.loader_versions(loader.kind, game_version, &cancel)
		.await?
		.items;
	let ok = match &loader.version {
		None => !versions.is_empty(),
		Some(v) => versions.iter().any(|e| &e.id == v),
	};
	if ok {
		Ok(())
	} else {
		Err(AppError::coded(
			ErrorCode::LoaderNotFound,
			format!(
				"{} {} для Minecraft {game_version}",
				loader.kind.as_str(),
				loader.version.as_deref().unwrap_or("(любая)")
			),
		))
	}
}

#[tauri::command]
pub async fn instances_list(l: L<'_>) -> Result<Vec<Instance>, AppError> {
	Ok(l.instances.list().await)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn instance_create(
	app: AppHandle,
	l: L<'_>,
	name: String,
	game_version: String,
	loader: Loader,
	cover: Option<String>,
	group: Option<String>,
	cover_choice: Option<crate::covers::CoverChoice>,
) -> Result<Instance, AppError> {
	use crate::covers::CoverChoice;
	super::validate_name(&name)?;
	super::normalize_group(group.as_deref())?;
	let cover = match &cover_choice {
		Some(CoverChoice::Scene { cover }) => Some(cover.as_str()),
		_ => cover.as_deref(),
	};
	let cover = cover.map(super::InstanceCover::parse).transpose()?;
	if let Some(choice) = &cover_choice {
		if *choice == CoverChoice::Modpack {
			return Err(AppError::coded(ErrorCode::InvalidValue, "coverChoice"));
		}
		crate::covers::check_choice(&l.layout, choice)?;
	}
	check_version(&l, &game_version, &loader).await?;
	let mut instance = l
		.instances
		.create(&name, &game_version, loader, cover, group.as_deref())
		.await?;
	log::info!("создана сборка {} ({})", instance.id, instance.game_version);
	if let Some(choice @ CoverChoice::Custom { .. }) = cover_choice {
		// Черновик проверен выше; не встал (кэш убрали в эту секунду) — сборка остаётся со сценой.
		match crate::covers::commands::apply(&app, &l, &instance.id, choice).await {
			Ok(()) => instance = l.instances.get(&instance.id).await?,
			Err(err) => log::warn!(
				"сборка {}: своя картинка не встала: {:?} {:?}",
				instance.id,
				err.code,
				err.details
			),
		}
	}
	emit_changed(&app, &l).await;
	Ok(instance)
}

#[tauri::command]
pub async fn instance_update(
	app: AppHandle,
	l: L<'_>,
	id: String,
	patch: InstancePatch,
) -> Result<Instance, AppError> {
	let current = l.instances.get(&id).await?;
	let _content = if patch.changes_version(&current) {
		let game = patch
			.game_version
			.as_deref()
			.unwrap_or(&current.game_version);
		let loader = patch.loader.as_ref().unwrap_or(&current.loader);
		check_version(&l, game, loader).await?;
		// Под замком контента: установка мода или задача модпака не пересечётся со сменой версии.
		let guard = l.content_locks.lock(&id).await;
		if l.downloads.has_active_content(&id) || l.downloads.has_active_pack(&id) {
			return Err(AppError::coded(ErrorCode::InstanceBusy, id));
		}
		Some(guard)
	} else {
		None
	};
	if matches!(patch.custom_cover, Some(Some(_))) {
		return Err(AppError::coded(ErrorCode::InvalidValue, "customCover"));
	}
	let (cover_choice, remove_custom) = (patch.cover_choice.clone(), patch.custom_cover.is_some());
	// До записи остальных полей: пока сборку копируют, картинку не меняем.
	if (cover_choice.is_some() || remove_custom) && l.instances.is_copying(&id) {
		return Err(AppError::coded(ErrorCode::InstanceBusy, id));
	}
	let mut instance = l.instances.update(&id, patch).await?;
	if remove_custom {
		instance = crate::covers::remove_custom(&l.instances, &l.layout, &id).await?;
	}
	if let Some(choice) = cover_choice {
		let result = crate::covers::commands::apply(&app, &l, &id, choice).await;
		if result.is_err() {
			emit_changed(&app, &l).await;
		}
		result?;
		instance = l.instances.get(&id).await?;
	}
	emit_changed(&app, &l).await;
	Ok(instance)
}

/// Смена версии игры и (или) загрузчика: новая версия ставится задачей установки и
/// записывается в сборку только после успеха. Отмена или ошибка оставляют прежнюю версию.
#[tauri::command]
pub async fn instance_change_version(
	app: AppHandle,
	l: L<'_>,
	id: String,
	game_version: Option<String>,
	loader: Option<Loader>,
) -> Result<(), AppError> {
	let current = l.instances.get(&id).await?;
	let change = VersionChange {
		game_version: game_version.unwrap_or_else(|| current.game_version.clone()),
		loader: loader.unwrap_or_else(|| current.loader.clone()),
	};
	if change.is_same(&current) {
		return Ok(());
	}
	check_version(&l, &change.game_version, &change.loader).await?;
	log::info!(
		"сборка {id}: смена версии на {} {} {:?}",
		change.game_version,
		change.loader.kind.as_str(),
		change.loader.version
	);
	start_change(app, l.inner().clone(), &id, change).await?;
	Ok(())
}

/// `allow_permanent` — стереть насовсем: человек согласился после `trash_unavailable`.
#[tauri::command]
pub async fn instance_remove(
	app: AppHandle,
	l: L<'_>,
	id: String,
	allow_permanent: Option<bool>,
) -> Result<(), AppError> {
	let permanent = allow_permanent.unwrap_or(false);
	{
		// Под замком контента: задача контента либо уже видна, либо не найдёт сборку.
		let _content = l.content_locks.lock(&id).await;
		if l.downloads.has_active_content(&id) {
			return Err(AppError::coded(ErrorCode::InstanceBusy, id));
		}
		if !permanent {
			l.instances.check_bin(&id, crate::trash::room).await?;
		}
		l.watch.stop_if(&id);
		l.manual.forget(&id);
		if permanent {
			l.instances.remove(&id).await?;
		} else {
			l.instances.recycle(&id, crate::trash::recycle).await?;
		}
	}
	l.games.forget(&id);
	l.downloads.forget_instance(&id);
	log::info!("сборка {id} удалена из списка, насовсем: {permanent}");
	emit_changed(&app, &l).await;
	Ok(())
}

#[tauri::command]
pub async fn instance_duplicate(
	app: AppHandle,
	l: L<'_>,
	id: String,
	name: String,
) -> Result<Instance, AppError> {
	let instance = l.instances.duplicate(&id, &name).await?;
	crate::covers::allow_instance(&app, &l.layout, &instance.id);
	log::info!("сборка {id} скопирована в {}", instance.id);
	emit_changed(&app, &l).await;
	Ok(instance)
}

/// Переименовывает группу у всех её сборок (совпала с другой группой — объединяет).
/// Возвращает изменённые сборки.
#[tauri::command]
pub async fn instance_group_rename(
	app: AppHandle,
	l: L<'_>,
	from: String,
	to: String,
) -> Result<Vec<Instance>, AppError> {
	let to = super::normalize_group(Some(&to))?
		.ok_or_else(|| AppError::coded(ErrorCode::InvalidName, "group"))?;
	let (changed, error) = l.instances.set_group_of(&from, Some(to)).await;
	if !changed.is_empty() {
		emit_changed(&app, &l).await;
	}
	error.map_or(Ok(changed), Err)
}

/// Снимает группу у всех её сборок; сами сборки остаются. Возвращает изменённые сборки.
#[tauri::command]
pub async fn instance_group_remove(
	app: AppHandle,
	l: L<'_>,
	name: String,
) -> Result<Vec<Instance>, AppError> {
	let (changed, error) = l.instances.set_group_of(&name, None).await;
	if !changed.is_empty() {
		emit_changed(&app, &l).await;
	}
	error.map_or(Ok(changed), Err)
}

#[tauri::command]
pub async fn instance_install(
	app: AppHandle,
	l: L<'_>,
	id: String,
	mode: Option<InstallMode>,
) -> Result<(), AppError> {
	start_install(app, l.inner().clone(), &id, mode.unwrap_or_default()).await?;
	Ok(())
}

/// Начинает установку в фоне и возвращает id задачи в списке загрузок. Прерванная установка
/// модпака, обновление или перенос продолжаются вместо установки одной игры.
async fn start_install(
	app: AppHandle,
	l: Arc<Launcher>,
	id: &str,
	mode: InstallMode,
) -> Result<String, AppError> {
	if let Some(task_id) =
		crate::modpacks::commands::resume(app.clone(), l.clone(), id, mode).await?
	{
		return Ok(task_id);
	}
	let started = install::begin(&l, id, mode).await?;
	Ok(spawn_install(app, l, started))
}

async fn start_change(
	app: AppHandle,
	l: Arc<Launcher>,
	id: &str,
	change: VersionChange,
) -> Result<String, AppError> {
	let started = install::begin_change(&l, id, change).await?;
	Ok(spawn_install(app, l, started))
}

fn spawn_install(app: AppHandle, l: Arc<Launcher>, started: install::Started) -> String {
	let task_id = started.task_id.clone();
	let events: Arc<dyn InstallEvents> = Arc::new(TauriEvents(app));
	tauri::async_runtime::spawn(install::run(l, started, events));
	task_id
}

#[tauri::command]
pub async fn instance_install_cancel(l: L<'_>, id: String) -> Result<(), AppError> {
	if l.instances.cancel_task(&id) {
		log::info!("установка {id}: отмена");
	}
	Ok(())
}

/// Папка игры в проводнике; `sub` — подпапка, `select` — выделить файл.
#[tauri::command]
pub async fn instance_open_folder(
	app: AppHandle,
	l: L<'_>,
	id: String,
	sub: Option<String>,
	select: Option<String>,
) -> Result<(), AppError> {
	use tauri_plugin_opener::OpenerExt;
	l.instances.get(&id).await?;
	let game_dir = l.instances.game_dir(&id);
	let dir = match &sub {
		Some(sub) => crate::content::commands::sub_folder(&game_dir, sub)?,
		None => game_dir,
	};
	if let Some(file) = select {
		if !crate::fs_util::is_safe_file_name(&file) {
			return Err(AppError::coded(
				ErrorCode::InvalidValue,
				format!("select: {file}"),
			));
		}
		let path = dir.join(&file);
		if !path.exists() {
			return Err(AppError::coded(ErrorCode::FileNotFound, file));
		}
		return app
			.opener()
			.reveal_item_in_dir(&path)
			.map_err(|e| AppError::unknown(e.to_string()));
	}
	crate::app::open_dir(&app, &dir)
}

/// Всегда ищет заново («Найти снова») и обновляет кэш, которым пользуется запуск игры.
/// У скачанных нами Java — `updateAvailable` по индексу на диске (без ожидания сети).
#[tauri::command]
pub async fn java_list(l: L<'_>) -> Result<Vec<JavaInstall>, AppError> {
	let java_dir = l.layout.java_dir();
	let found = l.java_found.refresh(&java_dir).await;
	let mut chosen: Vec<String> = l.settings.get().java_paths.into_values().collect();
	chosen.extend(
		l.instances
			.list()
			.await
			.into_iter()
			.filter_map(|i| i.java_path),
	);
	let mut list = l
		.java_chosen
		.add_to(
			found,
			chosen,
			&java_dir,
			java::CHOSEN_WAIT,
			java::check_blocking,
		)
		.await;
	for java in list.iter_mut().filter(|j| j.managed) {
		java.update_available = java::runtime::home_of(&java.path, &java_dir)
			.and_then(|home| java::runtime::update_cached(&l.meta, &home));
	}
	java::runtime::refresh_index_soon(l.inner().clone());
	Ok(list)
}

#[tauri::command]
pub async fn java_check(l: L<'_>, path: String) -> Result<JavaInstall, AppError> {
	java::check(PathBuf::from(path), l.layout.java_dir()).await
}

/// Системное окно выбора Java; выбранное сразу проверяется.
#[tauri::command]
pub async fn java_pick_file(
	app: AppHandle,
	l: L<'_>,
	lang: Option<Lang>,
) -> Result<Option<JavaInstall>, AppError> {
	use tauri::Manager;
	use tauri_plugin_dialog::DialogExt;

	let mut dialog = app
		.dialog()
		.file()
		.set_title(java::pick_title(lang.unwrap_or_default()));
	if cfg!(windows) {
		dialog = dialog.add_filter("Java (java.exe, javaw.exe)", &["exe"]);
	}
	if let Some(dir) = java::pick_start_dir() {
		dialog = dialog.set_directory(dir);
	}
	if let Some(main) = app.get_webview_window(crate::MAIN_WINDOW) {
		dialog = dialog.set_parent(&main);
	}
	let (tx, rx) = tokio::sync::oneshot::channel();
	dialog.pick_file(move |file| {
		let _ = tx.send(file);
	});
	let Some(file) = rx.await.ok().flatten() else {
		return Ok(None);
	};
	let path = file
		.into_path()
		.map_err(|e| AppError::coded(ErrorCode::JavaInvalid, e.to_string()))?;
	java::check(path, l.layout.java_dir()).await.map(Some)
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaProgress {
	major: u32,
	percent: f32,
	bytes_done: u64,
	bytes_total: u64,
}

#[tauri::command]
pub async fn java_install(app: AppHandle, l: L<'_>, major: u32) -> Result<JavaInstall, AppError> {
	start_java(app, l.inner().clone(), major).1.await
}

/// Обновить скачанную нами Java этой мажорной версии (задача `java` в «Загрузках»).
/// Нашей Java этой версии нет — `java_not_found`, ею пользуется игра — `file_in_use`.
#[tauri::command]
pub async fn java_update(app: AppHandle, l: L<'_>, major: u32) -> Result<JavaInstall, AppError> {
	let Some((home, _)) = java::runtime::installed(&l.layout.java_dir(), major, None) else {
		return Err(AppError::coded(
			ErrorCode::JavaNotFound,
			format!("Java {major}"),
		));
	};
	if l.games.java_in_use(&home) {
		return Err(java::runtime::in_use_error(&home));
	}
	start_java(app, l.inner().clone(), major).1.await
}

/// Ставит загрузку Java в список загрузок и возвращает id задачи и саму загрузку
/// (её ждёт `java_install` или запускает в фоне `download_retry`).
fn start_java(
	app: AppHandle,
	l: Arc<Launcher>,
	major: u32,
) -> (
	String,
	impl std::future::Future<Output = Result<JavaInstall, AppError>> + Send + 'static,
) {
	static ATTEMPT: AtomicU64 = AtomicU64::new(0);
	let attempt = ATTEMPT.fetch_add(1, Ordering::Relaxed);
	let cancel = CancellationToken::new();
	// Повторный запрос той же версии заменяет прошлый: прошлый отменяется.
	if let Ok(mut installs) = l.java_installs.lock()
		&& let Some((_, previous)) = installs.insert(major, (attempt, cancel.clone()))
	{
		previous.cancel();
	}
	let task_id = l.downloads.begin(Target::Java { major }, cancel.clone());
	let downloads = l.downloads.clone();
	let tracked_id = task_id.clone();
	let progress = Progress::new(move |snap| {
		downloads.progress(&tracked_id, None, None, snap);
		let percent = if snap.bytes_total > 0 {
			snap.bytes_done as f32 * 100.0 / snap.bytes_total as f32
		} else {
			0.0
		};
		emit(
			&app,
			EVENT_JAVA_PROGRESS,
			JavaProgress {
				major,
				percent: percent.min(100.0),
				bytes_done: snap.bytes_done,
				bytes_total: snap.bytes_total,
			},
		);
	});
	let id = task_id.clone();
	let run = async move {
		let result = async {
			let _guard = tokio::select! {
				_ = cancel.cancelled() => return Err(AppError::new(ErrorCode::Cancelled)),
				g = l.java_lock.lock() => g,
			};
			// Наша Java этой версии уже есть — обновляем тот же компонент той же разрядности.
			let installed = java::runtime::installed(&l.layout.java_dir(), major, None);
			let arch = installed.as_ref().map_or_else(
				|| crate::meta::rules::Platform::current().arch.to_owned(),
				|(_, marker)| marker.arch().to_owned(),
			);
			let component = installed.map(|(_, marker)| marker.component);
			let in_use = |dir: &std::path::Path| l.games.java_in_use(dir);
			java::runtime::install(
				&l.meta,
				&l.dl,
				&l.layout.java_dir(),
				component.as_deref(),
				major,
				&arch,
				progress.clone(),
				&cancel,
				&in_use,
			)
			.await
		}
		.await;
		if let Ok(mut installs) = l.java_installs.lock()
			&& installs.get(&major).is_some_and(|(a, _)| *a == attempt)
		{
			installs.remove(&major);
		}
		if result.is_ok() {
			progress.flush();
		}
		l.downloads
			.finish(&id, result.as_ref().map(|_| ()).map_err(Clone::clone));
		let java = result?;
		l.java_found.invalidate().await;
		log::info!("Java {} скачана: {}", java.version, java.path);
		Ok(java)
	};
	(task_id, run)
}

#[tauri::command]
pub async fn java_install_cancel(l: L<'_>, major: u32) -> Result<(), AppError> {
	let token = l
		.java_installs
		.lock()
		.ok()
		.and_then(|i| i.get(&major).map(|(_, t)| t.clone()));
	if let Some(token) = token {
		log::info!("скачивание Java {major}: отмена");
		token.cancel();
	}
	Ok(())
}

#[tauri::command]
pub async fn settings_get(l: L<'_>) -> Result<Settings, AppError> {
	Ok(l.settings.get())
}

#[tauri::command]
pub async fn settings_update(
	app: AppHandle,
	l: L<'_>,
	patch: SettingsPatch,
) -> Result<Settings, AppError> {
	let settings = l.settings.update(patch)?;
	l.dl.set_source(settings.download_source);
	crate::presence::refresh(&app);
	Ok(settings)
}

#[tauri::command]
pub async fn system_memory() -> Result<SystemMemory, AppError> {
	Ok(sysmem::system_memory())
}

/// Список загрузок: идущие и последние завершённые, новые первыми.
#[tauri::command]
pub async fn downloads_list(l: L<'_>) -> Result<Vec<Download>, AppError> {
	Ok(l.downloads.list())
}

/// Отмена загрузки по id задачи (то же, что `instance_install_cancel` / `java_install_cancel`).
#[tauri::command]
pub async fn download_cancel(l: L<'_>, id: String) -> Result<(), AppError> {
	if l.downloads.cancel(&id) {
		log::info!("загрузка {id}: отмена");
	}
	Ok(())
}

/// Повтор завершённой задачи с теми же параметрами.
#[tauri::command]
pub async fn download_retry(app: AppHandle, l: L<'_>, id: String) -> Result<Download, AppError> {
	let failed = l
		.downloads
		.get(&id)
		.and_then(|t| t.warnings)
		.map(|w| w.failed.into_iter().map(|f| f.path).collect());
	let target = l
		.downloads
		.retry_target(&id)
		.ok_or_else(|| AppError::coded(ErrorCode::InvalidValue, format!("download: {id}")))?;
	let task_id = match target {
		Target::Instance {
			id,
			change: Some(change),
			..
		} => start_change(app, l.inner().clone(), &id, change).await?,
		Target::Instance {
			id,
			mode,
			change: None,
		} => start_install(app, l.inner().clone(), &id, mode).await?,
		Target::Content {
			instance_id,
			request,
			..
		} => match crate::content::commands::retry(app, l.inner().clone(), instance_id, request)
			.await?
		{
			Some(task) => task.id,
			None => {
				return Err(AppError::coded(ErrorCode::InvalidValue, "нечего обновлять"));
			}
		},
		Target::Pack {
			instance_id,
			request,
			..
		} => {
			crate::modpacks::commands::retry(app, l.inner().clone(), instance_id, request, failed)
				.await?
				.id
		}
		Target::Java { major } => {
			let (task_id, run) = start_java(app, l.inner().clone(), major);
			tauri::async_runtime::spawn(async move {
				if let Err(err) = run.await {
					log::warn!("повтор скачивания Java {major}: {:?}", err.code);
				}
			});
			task_id
		}
	};
	l.downloads
		.get(&task_id)
		.ok_or_else(|| AppError::unknown("задача пропала"))
}

/// Убирает из списка все завершённые загрузки.
#[tauri::command]
pub async fn downloads_clear(l: L<'_>) -> Result<(), AppError> {
	l.downloads.clear();
	Ok(())
}

/// Убирает из списка одну завершённую загрузку (идущую — нет).
#[tauri::command]
pub async fn download_dismiss(l: L<'_>, id: String) -> Result<(), AppError> {
	l.downloads.dismiss(&id);
	Ok(())
}

/// Показывает готовый файл задачи (`outputPath` экспорта) в проводнике. Путь берётся только из задачи.
#[tauri::command]
pub async fn download_reveal(app: AppHandle, l: L<'_>, id: String) -> Result<(), AppError> {
	use tauri_plugin_opener::OpenerExt;
	let path = l
		.downloads
		.get(&id)
		.and_then(|d| d.output_path)
		.map(PathBuf::from)
		.ok_or_else(|| AppError::coded(ErrorCode::FileNotFound, id))?;
	if !path.is_file() {
		return Err(AppError::coded(
			ErrorCode::FileNotFound,
			path.display().to_string(),
		));
	}
	app.opener()
		.reveal_item_in_dir(&path)
		.map_err(|e| AppError::unknown(e.to_string()))
}
