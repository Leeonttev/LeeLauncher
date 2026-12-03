use super::*;
use crate::instances::{Instances, Loader};
use crate::meta::LoaderKind;

fn vanilla() -> Loader {
	Loader {
		kind: LoaderKind::Vanilla,
		version: None,
	}
}

fn setup() -> (tempfile::TempDir, Layout, Instances) {
	let dir = tempfile::tempdir().unwrap();
	let layout = Layout::new(dir.path().to_path_buf());
	let instances = Instances::load(layout.clone());
	(dir, layout, instances)
}

fn draft(layout: &Layout, width: u32, height: u32) -> CoverDraft {
	let bytes = process::tests::png(width, height, 255);
	prepare_bytes(layout, &bytes, Kind::Any, "закат.png").unwrap()
}

fn stored(layout: &Layout, id: &str) -> serde_json::Value {
	let text = std::fs::read(layout.instance_dir(id).join(crate::instances::FILE_NAME)).unwrap();
	serde_json::from_slice(&text).unwrap()
}

#[test]
fn draft_is_cached_and_expires() {
	let (_dir, layout, _) = setup();
	let a = draft(&layout, 1024, 1024);
	assert!(a.square && a.can_image && a.can_icon);
	assert!(a.image_path.is_some() && a.icon_path.is_some() && a.blur_path.is_some());
	let again = prepare_bytes(
		&layout,
		&process::tests::png(1024, 1024, 255),
		Kind::Any,
		"b.png",
	)
	.unwrap();
	assert_eq!(again.token, a.token);
	assert_eq!(again.file_name, "b.png");
	assert_eq!(load_draft(&layout, &a.token).unwrap().file_name, "b.png");

	std::fs::remove_file(cache_dir(&layout).join(&a.token).join("icon.png")).unwrap();
	let err = load_draft(&layout, &a.token).unwrap_err();
	assert_eq!(err.code, ErrorCode::CoverRejected);
	assert_eq!(err.details.as_deref(), Some("expired"));
	assert_eq!(
		load_draft(&layout, "../x").unwrap_err().details.as_deref(),
		Some("expired")
	);
}

#[test]
fn prepare_file_rejections() {
	let (dir, layout, _) = setup();
	let small = dir.path().join("small.png");
	std::fs::write(&small, process::tests::png(500, 300, 255)).unwrap();
	assert_eq!(
		prepare_file(&layout, &small)
			.unwrap_err()
			.details
			.as_deref(),
		Some("too_small")
	);
	let text = dir.path().join("x.png");
	std::fs::write(&text, b"hello").unwrap();
	assert_eq!(
		prepare_file(&layout, &text).unwrap_err().details.as_deref(),
		Some("format")
	);
	assert_eq!(
		prepare_file(&layout, &dir.path().join("none.png"))
			.unwrap_err()
			.code,
		ErrorCode::FileNotFound
	);
}

#[tokio::test]
async fn set_edit_reset() {
	let (_dir, layout, instances) = setup();
	let inst = instances
		.create("a", "1.20.1", vanilla(), None, None)
		.await
		.unwrap();
	assert_eq!(inst.cover_mode, CoverMode::Scene);
	let d = draft(&layout, 1920, 1080);
	let err = set_custom(
		&instances,
		&layout,
		&inst.id,
		d.clone(),
		CoverView::Icon,
		Focus::default(),
		1.0,
		CoverOrigin::File,
	)
	.await
	.unwrap_err();
	assert_eq!(err.details.as_deref(), Some("view"));

	let set = set_custom(
		&instances,
		&layout,
		&inst.id,
		d.clone(),
		CoverView::Image,
		Focus { x: 0.71, y: 0.56 },
		1.5,
		CoverOrigin::File,
	)
	.await
	.unwrap();
	assert_eq!(set.cover_mode, CoverMode::Custom);
	let cover = set.custom_cover.clone().unwrap();
	assert!(!cover.missing && cover.blur_path.is_none());
	assert!(Path::new(&cover.path).is_file() && Path::new(&cover.small_path).is_file());
	assert!(Path::new(&cover.path).starts_with(instance_cover_dir(&layout, &inst.id)));
	assert_eq!(cover.file_name, "закат.png");

	// В файле — ключ, без вычисляемых путей.
	let json = stored(&layout, &inst.id);
	assert_eq!(json["coverMode"], "custom");
	assert_eq!(json["customCover"]["key"], d.token[..12]);
	for field in COMPUTED_FIELDS {
		assert!(json["customCover"].get(field).is_none(), "{field}");
	}
	let reloaded = Instances::load(layout.clone());
	assert_eq!(
		reloaded
			.get(&inst.id)
			.await
			.unwrap()
			.custom_cover
			.unwrap()
			.path,
		cover.path
	);

	// Правка кадра без токена; выбор сцены картинку не стирает.
	let edited = apply_choice(
		&instances,
		&layout,
		&inst.id,
		CoverChoice::Custom {
			token: None,
			view: CoverView::Image,
			focus: Some(Focus { x: 0.2, y: 0.9 }),
			zoom: Some(2.0),
		},
	)
	.await
	.unwrap();
	assert_eq!(edited.custom_cover.unwrap().focus, Focus { x: 0.2, y: 0.9 });
	let bad = apply_choice(
		&instances,
		&layout,
		&inst.id,
		CoverChoice::Custom {
			token: None,
			view: CoverView::Image,
			focus: None,
			zoom: Some(4.0),
		},
	)
	.await
	.unwrap_err();
	assert_eq!(bad.code, ErrorCode::InvalidValue);
	let scene = apply_choice(
		&instances,
		&layout,
		&inst.id,
		CoverChoice::Scene {
			cover: "ocean".into(),
		},
	)
	.await
	.unwrap();
	assert_eq!(scene.cover_mode, CoverMode::Scene);
	assert!(scene.custom_cover.is_some());
	assert!(
		apply_choice(&instances, &layout, &inst.id, CoverChoice::Modpack)
			.await
			.is_err()
	);

	// Замена: прежние файлы удаляются.
	let other = draft(&layout, 1280, 720);
	let replaced = apply_choice(
		&instances,
		&layout,
		&inst.id,
		CoverChoice::Custom {
			token: Some(other.token.clone()),
			view: CoverView::Image,
			focus: None,
			zoom: None,
		},
	)
	.await
	.unwrap();
	assert_eq!(replaced.cover_mode, CoverMode::Custom);
	assert!(!Path::new(&cover.path).exists());

	// «Убрать картинку».
	let new_path = replaced.custom_cover.unwrap().path;
	let removed = remove_custom(&instances, &layout, &inst.id).await.unwrap();
	assert_eq!(removed.cover_mode, CoverMode::Scene);
	assert!(removed.custom_cover.is_none());
	assert!(!Path::new(&new_path).exists());
}

/// Сборку удалили между проверкой и записью: папка `cover/` заново не создаётся.
#[test]
fn removed_instance_gets_no_cover_dir() {
	let (_dir, layout, _) = setup();
	let d = draft(&layout, 1920, 1080);
	let id = "gone12345678";
	std::fs::create_dir_all(layout.instance_dir(id)).unwrap();
	std::fs::write(
		layout.instance_dir(id).join(crate::instances::FILE_NAME),
		b"{}",
	)
	.unwrap();
	let dir = layout.instance_dir(id);
	std::fs::remove_dir_all(&dir).unwrap();
	let err = install_files(&layout, id, &d, &d.token[..KEY_LEN]).unwrap_err();
	assert_eq!(err.code, ErrorCode::InstanceNotFound);
	assert!(!dir.exists());
}

#[tokio::test]
async fn missing_file_shows_scene() {
	let (_dir, layout, instances) = setup();
	let inst = instances
		.create("a", "1.20.1", vanilla(), None, None)
		.await
		.unwrap();
	let set = set_custom(
		&instances,
		&layout,
		&inst.id,
		draft(&layout, 1920, 1080),
		CoverView::Image,
		Focus::default(),
		1.0,
		CoverOrigin::File,
	)
	.await
	.unwrap();
	std::fs::remove_file(set.custom_cover.unwrap().path).unwrap();
	let shown = instances.get(&inst.id).await.unwrap();
	assert_eq!(shown.cover_mode, CoverMode::Scene);
	assert!(shown.custom_cover.unwrap().missing);
	assert_eq!(stored(&layout, &inst.id)["coverMode"], "custom");
}

#[tokio::test]
async fn duplicate_and_remove_carry_cover() {
	let (_dir, layout, instances) = setup();
	let inst = instances
		.create("a", "1.20.1", vanilla(), None, None)
		.await
		.unwrap();
	set_custom(
		&instances,
		&layout,
		&inst.id,
		draft(&layout, 1024, 1024),
		CoverView::Icon,
		Focus::default(),
		1.0,
		CoverOrigin::File,
	)
	.await
	.unwrap();
	let copy = instances.duplicate(&inst.id, "b").await.unwrap();
	assert_eq!(copy.cover_mode, CoverMode::Custom);
	let cover = copy.custom_cover.unwrap();
	assert!(!cover.missing && cover.blur_path.is_some());
	assert!(Path::new(&cover.path).starts_with(instance_cover_dir(&layout, &copy.id)));
	assert!(Path::new(&cover.path).is_file());

	instances.remove(&inst.id).await.unwrap();
	assert!(!instance_cover_dir(&layout, &inst.id).exists());
	// Копия от удаления исходной не зависит.
	assert!(Path::new(&cover.path).is_file());
}

#[tokio::test]
async fn modpack_cover_and_import() {
	let (_dir, layout, instances) = setup();
	let inst = instances
		.create("a", "1.20.1", vanilla(), None, None)
		.await
		.unwrap();
	let bytes = process::tests::png(64, 48, 255);
	let icon = prepare_bytes(&layout, &bytes, Kind::PackIcon, "icon.png").unwrap();
	assert!(icon.can_icon && !icon.can_image);
	let set = set_modpack_cover(
		&instances,
		&layout,
		&inst.id,
		icon,
		"https://cdn.modrinth.com/data/x/icon.png",
		true,
	)
	.await
	.unwrap();
	assert_eq!(set.cover_mode, CoverMode::Modpack);
	let cover = set.modpack_cover.unwrap();
	assert_eq!(cover.view, CoverView::Icon);
	assert!(cover.key.starts_with(MODPACK_PREFIX) && !cover.missing);

	use base64::Engine;
	let data = format!(
		"data:image/png;base64,{}",
		base64::engine::general_purpose::STANDARD.encode(process::tests::png(128, 128, 255))
	);
	let imported = import_icon(&instances, &layout, &inst.id, &data)
		.await
		.unwrap();
	let custom = imported.custom_cover.unwrap();
	assert_eq!(imported.cover_mode, CoverMode::Custom);
	assert_eq!(
		(custom.view, custom.origin),
		(CoverView::Icon, CoverOrigin::Import)
	);
	// Иконка модпака на месте.
	assert!(imported.modpack_cover.is_some());
}

#[test]
fn choice_from_json() {
	let c: CoverChoice = serde_json::from_value(serde_json::json!({
		"mode": "custom", "token": "a", "view": "image", "focus": { "x": 0.1, "y": 0.2 }, "zoom": 1.5
	}))
	.unwrap();
	assert!(matches!(c, CoverChoice::Custom { zoom: Some(_), .. }));
	let m: CoverChoice = serde_json::from_value(serde_json::json!({ "mode": "modpack" })).unwrap();
	assert_eq!(m, CoverChoice::Modpack);
	let s: CoverChoice =
		serde_json::from_value(serde_json::json!({ "mode": "scene", "cover": "ocean" })).unwrap();
	assert!(matches!(s, CoverChoice::Scene { .. }));
}

#[test]
fn icon_urls() {
	let ok = |u: &str| icon_url_allowed(&url::Url::parse(u).unwrap());
	assert!(ok("https://cdn.modrinth.com/data/abc/icon.png"));
	assert!(ok("https://media.forgecdn.net/avatars/1/2/x.png"));
	assert!(!ok("http://cdn.modrinth.com/data/abc/icon.png"));
	assert!(!ok("https://example.com/icon.png"));
	assert!(!ok("https://cdn.modrinth.com.evil.net/icon.png"));
}

#[tokio::test]
async fn fetch_rejects_foreign_host() {
	let err = fetch_icon("https://example.com/a.png").await.unwrap_err();
	assert_eq!(err.details.as_deref(), Some("url"));
	let err = fetch_icon("file:///C:/a.png").await.unwrap_err();
	assert_eq!(err.details.as_deref(), Some("url"));
}

#[tokio::test]
async fn cleanup_drafts_and_orphans() {
	let (_dir, layout, instances) = setup();
	let inst = instances
		.create("a", "1.20.1", vanilla(), None, None)
		.await
		.unwrap();
	let kept = set_custom(
		&instances,
		&layout,
		&inst.id,
		draft(&layout, 1920, 1080),
		CoverView::Image,
		Focus::default(),
		1.0,
		CoverOrigin::File,
	)
	.await
	.unwrap()
	.custom_cover
	.unwrap();
	let orphan = instance_cover_dir(&layout, &inst.id).join("aaaaaaaaaaaa.jpg");
	std::fs::write(&orphan, b"x").unwrap();
	cleanup_with(
		&cache_dir(&layout),
		instances.cover_files(),
		Duration::ZERO,
		Duration::ZERO,
	);
	assert!(!orphan.exists());
	assert!(Path::new(&kept.path).is_file() && Path::new(&kept.small_path).is_file());
	assert_eq!(std::fs::read_dir(cache_dir(&layout)).unwrap().count(), 0);
}
