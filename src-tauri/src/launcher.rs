use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use crate::content::installed::ContentLocks;
use crate::content::swap::{self, Discard};
use crate::content::{Sources, curseforge, modrinth};
use crate::download::{self, Downloader};
use crate::downloads::Downloads;
use crate::error::AppError;
use crate::game::Games;
use crate::gamedata::watch::Watch;
use crate::instances::Instances;
use crate::java::{ChosenJavas, JavaCache};
use crate::meta::Meta;
use crate::paths::Layout;
use crate::settings::SettingsStore;

/// Общее состояние для сборок, Java и загрузок.
pub struct Launcher {
	pub layout: Layout,
	pub dl: Downloader,
	pub meta: Meta,
	pub settings: SettingsStore,
	pub instances: Instances,
	/// Установки идут по одной: у сборок общие файлы и процессоры Forge.
	pub install_lock: Mutex<()>,
	/// Одна загрузка Java за раз.
	pub java_lock: Mutex<()>,
	/// Отмена идущих `java_install`: мажорная версия → (номер попытки, токен).
	pub java_installs: std::sync::Mutex<HashMap<u32, (u64, CancellationToken)>>,
	/// Запущенные игры и их логи.
	pub games: Games,
	/// Найденные на компьютере Java (кэш поиска).
	pub java_found: JavaCache,
	/// Проверенные Java, выбранные вручную.
	pub java_chosen: ChosenJavas,
	/// Общий список загрузок (панель «Загрузки»).
	pub downloads: Arc<Downloads>,
	/// Каталоги контента (Modrinth, CurseForge — если в сборке есть ключ API).
	pub sources: Sources,
	/// Сеансы диалога «Скачайте вручную» (слежение за «Загрузками»).
	pub manual: crate::content::manual::Sessions,
	/// Замки и отметки контента сборок.
	pub content_locks: ContentLocks,
	/// Наблюдение за папками открытой сборки.
	pub watch: Watch,
	/// Разобранные модпаки (токены `modpack_inspect`).
	pub packs: crate::modpacks::PackCache,
	/// Новости Minecraft для Главной.
	pub news: crate::news::News,
	/// Последняя проверка обновления модпака сборки: id → (когда, результат).
	pub pack_updates: std::sync::Mutex<
		HashMap<String, (std::time::Instant, crate::modpacks::commands::ModpackUpdate)>,
	>,
	/// Отмена идущих `modpack_inspect`: requestId → (номер попытки, токен).
	pub pack_inspects: std::sync::Mutex<HashMap<String, (u64, CancellationToken)>>,
	/// Пути из `instance_export_pick_path`: путь → можно ли заменить существующий файл.
	pub export_paths: std::sync::Mutex<HashMap<std::path::PathBuf, bool>>,
	/// Недописанные файлы экспорта.
	pub export_tmp: Arc<crate::modpacks::tmp_log::TmpLog>,
}

impl Launcher {
	/// Игра запускается или идёт.
	pub fn game_running(&self) -> bool {
		self.instances.any_running() || !self.games.running().is_empty()
	}

	pub fn new(layout: Layout) -> Result<Arc<Self>, AppError> {
		let client =
			|r: reqwest::Result<reqwest::Client>| r.map_err(|e| AppError::unknown(e.to_string()));
		let key = curseforge::api_key();
		let mut dl = Downloader::new(
			download::build_clients(&curseforge::CDN_HOSTS)
				.map_err(|e| AppError::unknown(e.to_string()))?,
			download::CONCURRENCY,
		);
		let modrinth = modrinth::Modrinth::new(
			client(modrinth::build_client())?,
			modrinth::API_BASE,
			layout.cache_dir().join("modrinth-categories.json"),
		)?;
		let curseforge = match &key {
			None => {
				log::info!("CurseForge выключен: в сборке нет ключа API");
				None
			}
			Some(key) => {
				let made = curseforge::build_client(key).and_then(|c| {
					curseforge::CurseForge::new(
						c,
						curseforge::API_BASE,
						layout.cache_dir().join("curseforge-categories.json"),
					)
				});
				match (made, curseforge::key_header(key)) {
					(Ok(cf), Ok(value)) => {
						// CDN CurseForge требует ключ и для файлов.
						dl = dl.with_host_header(download::HostHeader {
							hosts: &curseforge::CDN_HOSTS,
							name: reqwest::header::HeaderName::from_static("x-api-key"),
							value,
						});
						Some(cf)
					}
					(Err(err), _) | (_, Err(err)) => {
						log::warn!("CurseForge выключен: {:?}", err.details);
						None
					}
				}
			}
		};
		let settings = SettingsStore::load(layout.settings_file());
		dl.set_source(settings.get().download_source);
		let instances = Instances::load(layout.clone());
		crate::meta::forget_mirrored_roots(
			&layout.cache_dir(),
			&[
				crate::meta::MANIFEST_CACHE,
				crate::java::runtime::INDEX_CACHE,
			],
		);
		let export_tmp = Arc::new(crate::modpacks::tmp_log::TmpLog::load(
			layout.export_tmp_file(),
		));
		spawn_cleanup(
			&layout,
			instances.take_leftovers(),
			content_leftovers(&layout.instances_dir(), &crate::trash::delete),
			instances.cover_files(),
			export_tmp.clone(),
		);
		let news =
			crate::news::News::new(client(crate::news::build_client())?, &layout.cache_dir())?;
		let running_file = layout.running_file();
		Ok(Arc::new(Self {
			meta: Meta::new(layout.clone(), dl.clone()),
			instances,
			settings,
			dl,
			layout,
			install_lock: Mutex::new(()),
			java_lock: Mutex::new(()),
			java_installs: std::sync::Mutex::new(HashMap::new()),
			games: Games::new(Some(running_file)),
			java_found: JavaCache::default(),
			java_chosen: ChosenJavas::default(),
			downloads: Arc::default(),
			sources: Sources::new(modrinth, curseforge),
			manual: Default::default(),
			content_locks: ContentLocks::default(),
			watch: Watch::default(),
			packs: Default::default(),
			news,
			pack_updates: Default::default(),
			pack_inspects: Default::default(),
			export_paths: Default::default(),
			export_tmp,
		}))
	}
}

/// Временные загрузки моложе этого не трогаем: это могут быть идущие загрузки.
const STALE_PARTS_AGE: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// Остатки прошлого запуска в сборках: `.content-tmp-*`, `saves/.world-tmp-*` и недокопированные
/// файлы. Список составляется до приёма команд: потом такие же создаёт идущая установка.
fn content_leftovers(instances_dir: &Path, discard: Discard) -> Vec<PathBuf> {
	let mut left = Vec::new();
	for dir in entries(instances_dir) {
		let game = dir.join("minecraft");
		let needed = swap::recover(&dir, &game, discard);
		let tmp = |path: &PathBuf, prefix: &str| {
			let name = path.file_name().unwrap_or_default();
			name.to_string_lossy().starts_with(prefix) && path.is_dir()
		};
		left.extend(
			entries(&dir)
				.filter(|p| tmp(p, crate::instances::CONTENT_TMP_PREFIX) && !needed.contains(p)),
		);
		let mut folders: Vec<_> = ["mods", "resourcepacks", "shaderpacks", "datapacks"]
			.map(|f| game.join(f))
			.into();
		for world in entries(&game.join("saves")) {
			if tmp(&world, crate::content::worlds::TMP_PREFIX) {
				left.push(world);
			} else {
				folders.push(world.join("datapacks"));
			}
		}
		left.extend(folders.iter().flat_map(|f| entries(f)).filter(|p| {
			p.to_string_lossy()
				.ends_with(crate::content::installed::IMPORT_TMP_SUFFIX)
		}));
	}
	left
}

fn entries(dir: &Path) -> impl Iterator<Item = PathBuf> + use<> {
	std::fs::read_dir(dir)
		.into_iter()
		.flatten()
		.flatten()
		.map(|e| e.path())
}

fn remove_content_leftovers(left: Vec<PathBuf>) {
	for path in left {
		let removed = if path.is_dir() {
			std::fs::remove_dir_all(&path)
		} else {
			std::fs::remove_file(&path)
		};
		match removed {
			Ok(()) => log::info!("дочищено: {}", path.display()),
			Err(err) => log::warn!("не удалось дочистить {}: {err}", path.display()),
		}
	}
}

/// Миниатюры скриншотов, которые не трогали дольше этого, удаляются.
const THUMBS_AGE: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 60 * 60);

/// Дочистка после прошлого запуска, в фоне.
fn spawn_cleanup(
	layout: &Layout,
	leftovers: Vec<crate::instances::Leftover>,
	content: Vec<PathBuf>,
	covers: Vec<(std::path::PathBuf, Vec<String>)>,
	export_tmp: Arc<crate::modpacks::tmp_log::TmpLog>,
) {
	let covers_cache = crate::covers::cache_dir(layout);
	let roots = [layout.meta_dir(), layout.java_dir()];
	let java_dir = layout.java_dir();
	let thumbs = layout.thumbs_dir();
	let instances_dir = layout.instances_dir();
	let cache_dir = layout.cache_dir();
	let packs_dir = cache_dir.join("modpacks");
	let spawned = std::thread::Builder::new()
		.name("cleanup".into())
		.spawn(move || {
			crate::instances::remove_leftovers(&instances_dir, leftovers, crate::trash::recycle);
			crate::java::runtime::cleanup(&java_dir);
			remove_content_leftovers(content);
			crate::modpacks::cleanup(&packs_dir, &instances_dir);
			crate::covers::cleanup(&covers_cache, covers);
			crate::news::remove_old_cache(&cache_dir);
			export_tmp.cleanup();
			let parts = download::remove_stale_parts(&roots, STALE_PARTS_AGE);
			if parts > 0 {
				log::info!("удалено старых временных файлов загрузок: {parts}");
			}
			let thumbs = crate::gamedata::remove_stale_thumbs(&thumbs, THUMBS_AGE);
			if thumbs > 0 {
				log::info!("удалено старых миниатюр скриншотов: {thumbs}");
			}
		});
	if let Err(err) = spawned {
		log::warn!("не удалось начать дочистку: {err}");
	}
}

#[cfg(test)]
mod tests {
	#[test]
	fn removes_content_tmp_only() {
		let dir = tempfile::tempdir().unwrap();
		let inst = dir.path().join("abc");
		let tmp = inst.join(".content-tmp-0a1b2c3d");
		std::fs::create_dir_all(&tmp).unwrap();
		std::fs::write(tmp.join("0"), b"x").unwrap();
		std::fs::create_dir_all(inst.join("minecraft/mods")).unwrap();
		std::fs::write(inst.join("instance.json"), b"{}").unwrap();
		let world_tmp = inst.join("minecraft/saves/.world-tmp-1");
		std::fs::create_dir_all(&world_tmp).unwrap();
		let packs = inst.join("minecraft/saves/World/datapacks");
		std::fs::create_dir_all(&packs).unwrap();
		let half = [
			packs.join("p.zip.import-tmp"),
			inst.join("minecraft/mods/m.jar.import-tmp"),
			crate::content::installed::import_tmp(&inst.join("minecraft/mods/m.jar")),
		];
		half.iter().for_each(|f| std::fs::write(f, b"x").unwrap());
		std::fs::write(inst.join("minecraft/mods/m.jar"), b"x").unwrap();
		let left = super::content_leftovers(dir.path(), &|_| panic!("убирать нечего"));
		// Установка, начатая после запуска.
		let started = [
			inst.join(".content-tmp-1"),
			inst.join("minecraft/saves/.world-tmp-2"),
		];
		started
			.iter()
			.for_each(|d| std::fs::create_dir_all(d).unwrap());
		// Тот же мод, что не докопировался в прошлый раз.
		let copying = crate::content::installed::import_tmp(&inst.join("minecraft/mods/m.jar"));
		std::fs::write(&copying, b"x").unwrap();
		super::remove_content_leftovers(left);
		assert!(started.iter().all(|d| d.is_dir()) && copying.is_file());
		assert!(!tmp.exists() && !world_tmp.exists());
		assert!(half.iter().all(|f| !f.exists()));
		assert!(inst.join("minecraft/mods/m.jar").is_file());
		assert!(inst.join("minecraft/saves/World").is_dir());
		assert!(inst.join("minecraft/mods").is_dir() && inst.join("instance.json").is_file());
	}
}
