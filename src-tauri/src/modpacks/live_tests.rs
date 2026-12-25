//! Модпак из сети: `cargo test live_modpack -- --ignored --nocapture`. Без игры, старая версия
//! и обновление. Убранные файлы уходят в корзину Windows.

use std::sync::Arc;

use tokio_util::sync::CancellationToken;

use super::install::{self, InspectSource};
use super::pending::{PendingWork, Unfinished};
use crate::content::{SourceKind, VersionFilter};
use crate::download::Progress;
use crate::instances::Instance;
use crate::instances::install::{
	InstallEvents, InstallFinished, InstallProgress, InstallStage, Reporter,
};
use crate::launcher::Launcher;
use crate::paths::Layout;

struct Quiet;

impl InstallEvents for Quiet {
	fn progress(&self, _: InstallProgress) {}
	fn changed(&self, _: Vec<Instance>) {}
	fn finished(&self, _: InstallFinished) {}
}

/// Сообщает, что началась распаковка `overrides`.
struct AtOverrides(Arc<tokio::sync::Notify>);

impl InstallEvents for AtOverrides {
	fn progress(&self, p: InstallProgress) {
		if p.stage == InstallStage::Overrides {
			self.0.notify_one();
		}
	}
	fn changed(&self, _: Vec<Instance>) {}
	fn finished(&self, _: InstallFinished) {}
}

/// Fabulously Optimized: модпак Fabric с оптимизацией (несколько десятков модов, ~30 МБ).
const PROJECT: &str = "fabulously-optimized";

#[tokio::test(flavor = "multi_thread")]
#[ignore = "ходит в api.modrinth.com и качает несколько мегабайт"]
async fn live_modpack_install_and_update() {
	let dir = tempfile::tempdir().unwrap();
	let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
	let versions = l
		.sources
		.get(SourceKind::Modrinth)
		.project_versions(PROJECT, &VersionFilter::default())
		.await
		.unwrap();
	assert!(versions.len() >= 2, "у модпака меньше двух версий");
	let (newer, older) = (&versions[0], &versions[1]);
	println!(
		"версии: {} → {}",
		older.version_number, newer.version_number
	);

	let cancel = CancellationToken::new();
	let source = InspectSource::Catalog {
		source: crate::content::SourceKind::Modrinth,
		project_id: PROJECT.into(),
		version_id: Some(older.id.clone()),
	};
	let old = install::prepare(&l, &source, Progress::silent(), &cancel)
		.await
		.unwrap();
	let preview = install::preview(&l, &old, &cancel).await.unwrap();
	println!(
		"{} {}: {} {:?}, модов {}, {} байт, Java {:?}",
		preview.name,
		preview.version_number,
		preview.game_version,
		preview.loader.kind,
		preview.mods,
		preview.download_bytes,
		preview.java_major
	);
	assert!(preview.project.is_some() && preview.mods > 0);

	let instance = l
		.instances
		.create(
			"Live pack",
			&old.requirements.game_version,
			old.requirements.loader.clone(),
			None,
			None,
		)
		.await
		.unwrap();
	let events: Arc<dyn InstallEvents> = Arc::new(Quiet);
	let reporter = Reporter::new(instance.id.clone(), events);
	let instance_dir = l.layout.instance_dir(&instance.id);
	let game_dir = l.layout.game_dir(&instance.id);
	let optional = install::default_optional(&old.index, &super::PackState::default());
	let (state, failed) = install::apply_pack(
		&l,
		&old,
		&optional,
		None,
		&install::Apply::Full,
		&instance_dir,
		&game_dir,
		&reporter,
		&cancel,
	)
	.await
	.unwrap();
	assert!(failed.is_empty(), "{failed:?}");
	for (path, sha1) in &state.files {
		let file = game_dir.join(path);
		assert_eq!(
			&crate::content::installed::sha1_file(&file).unwrap(),
			sha1,
			"{path}"
		);
	}
	super::save_state(&instance_dir, &state).unwrap();
	let mut instance = l
		.instances
		.modify(&instance.id, |i| {
			i.modpack = Some(old.link.clone());
			Ok(())
		})
		.await
		.unwrap();
	println!(
		"поставлено файлов {}, overrides {}",
		state.files.len(),
		state.overrides.len()
	);
	std::fs::write(game_dir.join("mods/my-own.jar"), b"mine").unwrap();

	let source = InspectSource::Catalog {
		source: crate::content::SourceKind::Modrinth,
		project_id: PROJECT.into(),
		version_id: Some(newer.id.clone()),
	};
	let new = install::prepare(&l, &source, Progress::silent(), &cancel)
		.await
		.unwrap();
	let diff = install::update_preview(&l, &instance, &new, None)
		.await
		.unwrap();
	println!(
		"обновление: +{} ~{} -{}, своих файлов {}",
		diff.added.len(),
		diff.updated.len(),
		diff.removed.len(),
		diff.user_files
	);
	assert_eq!(diff.user_files, 1);
	instance = l.instances.get(&instance.id).await.unwrap();
	let optional = install::default_optional(&new.index, &state);
	let (next, failed) = install::apply_pack(
		&l,
		&new,
		&optional,
		Some(&state),
		&install::Apply::Full,
		&instance_dir,
		&game_dir,
		&reporter,
		&cancel,
	)
	.await
	.unwrap();
	assert!(failed.is_empty(), "{failed:?}");
	for path in state.files.keys().filter(|p| !next.files.contains_key(*p)) {
		assert!(!game_dir.join(path).exists(), "старый файл остался: {path}");
	}
	for path in next.files.keys() {
		assert!(game_dir.join(path).is_file(), "нет {path}");
	}
	assert!(
		game_dir.join("mods/my-own.jar").is_file(),
		"свой мод удалён"
	);
	let _ = instance;
}

/// Полная установка `.mrpack` с диска (`LEELAUNCHER_LIVE_PACK`) вместе с игрой; архив только читается.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "качает игру и файлы модпака, нужен путь к .mrpack"]
async fn live_pack_from_disk() {
	let Some(path) = std::env::var_os("LEELAUNCHER_LIVE_PACK").map(std::path::PathBuf::from) else {
		println!("LEELAUNCHER_LIVE_PACK не задана — пропуск");
		return;
	};
	let dir = tempfile::tempdir().unwrap();
	let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
	let cancel = CancellationToken::new();
	let mut pack = install::prepare(
		&l,
		&InspectSource::File(path.clone()),
		Progress::silent(),
		&cancel,
	)
	.await
	.unwrap();
	install::check_requirements(&l, &mut pack.requirements, true)
		.await
		.unwrap();
	let req = pack.requirements.clone();
	let index = super::mrpack::read_index(&path).unwrap();
	let optional = pack.default_optional(&super::PackState::default());
	let (chosen, _) = pack.index.select(Some(&optional));
	assert_eq!(chosen.len(), index.files.len(), "ставятся не все ссылки");

	let instance = l
		.instances
		.create("Live", &req.game_version, req.loader.clone(), None, None)
		.await
		.unwrap();
	let link = pack.link.clone();
	l.instances
		.modify(&instance.id, |i| {
			i.modpack = Some(link);
			Ok(())
		})
		.await
		.unwrap();
	let started = install::begin(
		&l,
		&instance.id,
		super::PackRequest::Install {
			token: pack.token.clone(),
			optional: optional.clone(),
		},
		super::PackTask {
			action: super::PackAction::Install,
			title: "Live".into(),
			icon_url: None,
			launcher: None,
		},
		true,
		install::Start::New(PendingWork::Install {
			token: pack.token.clone(),
			link: pack.link.clone(),
			optional: optional.clone(),
		}),
	)
	.await
	.unwrap();
	let work = install::Work::Install {
		prepared: pack,
		optional,
		how: install::Apply::Full,
	};
	// Лаунчер «закрылся» посреди `overrides`: задача брошена, сама она ничего не дописала.
	let time = std::time::Instant::now();
	let stop = started.cancel.clone();
	let reached = Arc::new(tokio::sync::Notify::new());
	let events = Arc::new(AtOverrides(reached.clone()));
	let task = tokio::spawn(install::run(l.clone(), started, work, events));
	reached.notified().await;
	tokio::time::sleep(std::time::Duration::from_secs(5)).await;
	task.abort();
	let _ = task.await;
	stop.cancel();
	tokio::time::sleep(std::time::Duration::from_secs(2)).await;
	drop(l);
	let instance_dir = dir.path().join("instances").join(&instance.id);
	assert!(super::load_state(&instance_dir).unwrap().is_none());
	println!("прервано через {} с", time.elapsed().as_secs());

	let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
	let broken = l.instances.get(&instance.id).await.unwrap();
	assert_eq!(broken.install_state, crate::instances::InstallState::Failed);
	assert_eq!(broken.unfinished, Some(Unfinished::Install));
	let time = std::time::Instant::now();
	let (started, work) = install::begin_resume(
		&l,
		&instance.id,
		crate::instances::install::InstallMode::Install,
	)
	.await
	.unwrap()
	.expect("продолжать нечего");
	let task_id = started.task_id.clone();
	let ok = install::run(l.clone(), started, work, Arc::new(Quiet)).await;
	let task = l.downloads.get(&task_id).unwrap();
	assert!(ok, "{:?}", task.error);
	assert!(task.warnings.is_none(), "{:?}", task.warnings);

	let instance = l.instances.get(&instance.id).await.unwrap();
	assert_eq!(
		instance.install_state,
		crate::instances::InstallState::Installed
	);
	assert_eq!(instance.unfinished, None);
	assert_eq!(instance.game_version, req.game_version);
	assert_eq!(instance.loader, req.loader);
	assert_eq!(index.requirements().unwrap(), req);
	let version_id = instance.installed.as_ref().unwrap().version_id.clone();
	assert!(l.layout.version_json(&version_id).is_file());
	assert!(l.layout.version_jar(&req.game_version).is_file());

	let game_dir = l.layout.game_dir(&instance.id);
	for file in &index.files {
		assert_eq!(
			crate::content::installed::sha1_file(&game_dir.join(&file.path)).unwrap(),
			file.hashes["sha1"],
			"{}",
			file.path
		);
	}
	let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
	let (mut count, mut bytes) = (0, 0);
	for i in 0..zip.len() {
		let mut entry = zip.by_index(i).unwrap();
		let name = entry.name().unwrap().into_owned();
		let Some(rel) = name.strip_prefix("overrides/").filter(|r| !r.is_empty()) else {
			continue;
		};
		if entry.is_dir() {
			continue;
		}
		let mut data = Vec::new();
		std::io::Read::read_to_end(&mut entry, &mut data).unwrap();
		assert!(
			std::fs::read(game_dir.join(rel)).unwrap() == data,
			"не совпал {rel}"
		);
		count += 1;
		bytes += data.len();
	}
	println!(
		"{} {:?} {:?}: ссылок {}, overrides {count} ({} МБ), установка {} с",
		req.game_version,
		req.loader.kind,
		req.loader.version,
		index.files.len(),
		bytes / 1024 / 1024,
		time.elapsed().as_secs()
	);
}

/// Маленький модпак CurseForge (только файлы модпака, без игры) — только с ключом API.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "ходит в api.curseforge.com, нужен ключ API"]
async fn live_curseforge_modpack() {
	if crate::content::curseforge::api_key().is_none() {
		println!("нет ключа CurseForge — пропуск");
		return;
	}
	let dir = tempfile::tempdir().unwrap();
	let l = Launcher::new(Layout::new(dir.path().to_path_buf())).unwrap();
	let cf = l.sources.get(SourceKind::Curseforge);
	let query: crate::content::SearchQuery = serde_json::from_value(serde_json::json!({
		"source": "curseforge", "type": "modpack", "gameVersions": ["1.20.1"],
		"loaders": ["fabric"], "sort": "downloads", "limit": 30
	}))
	.unwrap();
	let hits = cf.search(&query).await.unwrap().hits;
	// Самый маленький архив среди первых лучших версий.
	let mut best: Option<(String, crate::content::ContentVersion)> = None;
	for h in hits.iter().take(15) {
		let Ok(versions) = cf.project_versions(&h.id, &VersionFilter::default()).await else {
			continue;
		};
		if let Some(v) = crate::content::pick_best(&versions).filter(|v| !v.site_only)
			&& best
				.as_ref()
				.is_none_or(|(_, b)| v.files[0].size < b.files[0].size)
		{
			best = Some((h.title.clone(), v.clone()));
		}
	}
	let (title, version) = best.expect("нет модпака");
	println!(
		"модпак: {title} {} ({} байт)",
		version.version_number, version.files[0].size
	);
	let cancel = CancellationToken::new();
	let source = InspectSource::Catalog {
		source: SourceKind::Curseforge,
		project_id: version.project_id.clone(),
		version_id: Some(version.id.clone()),
	};
	let pack = install::prepare(&l, &source, Progress::silent(), &cancel)
		.await
		.unwrap();
	let preview = install::preview(&l, &pack, &cancel).await.unwrap();
	println!(
		"{}: {} {:?}, модов {}, {} байт, вручную {}, не узнано {}, необязательных {}",
		preview.name,
		preview.game_version,
		preview.loader,
		preview.mods,
		preview.download_bytes,
		preview.manual_count,
		pack.unresolved.len(),
		preview.optional.len()
	);
	assert!(preview.project.is_some());
	let instance = l
		.instances
		.create(
			"Live CF pack",
			&pack.requirements.game_version,
			pack.requirements.loader.clone(),
			None,
			None,
		)
		.await
		.unwrap();
	let events: Arc<dyn InstallEvents> = Arc::new(Quiet);
	let reporter = Reporter::new(instance.id.clone(), events);
	let instance_dir = l.layout.instance_dir(&instance.id);
	let game_dir = l.layout.game_dir(&instance.id);
	let optional = pack.default_optional(&super::PackState::default());
	let (state, failed) = install::apply_pack(
		&l,
		&pack,
		&optional,
		None,
		&install::Apply::Full,
		&instance_dir,
		&game_dir,
		&reporter,
		&cancel,
	)
	.await
	.unwrap();
	println!(
		"поставлено файлов {}, overrides {}, не скачалось {failed:?}",
		state.files.len(),
		state.overrides.len()
	);
	for (path, sha1) in &state.files {
		let file = game_dir.join(path);
		if file.is_file() {
			assert_eq!(
				&crate::content::installed::sha1_file(&file).unwrap(),
				sha1,
				"{path}"
			);
		}
	}
	assert!(!state.files.is_empty());
}
