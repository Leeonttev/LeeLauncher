//! Удаление сборки в корзину. Папка сразу уходит из списка (`.trash-<id>`), а в фоне получает
//! понятное имя «Название (id)» и отправляется в корзину. Восстановленная из корзины папка с таким
//! именем при следующем запуске снова становится сборкой.

use std::io;
use std::path::{Path, PathBuf};

use super::{FILE_NAME, TRASH_PREFIX, is_valid_id};
use crate::fs_util;
use crate::trash::{self, NoRoom, Room};

const NAME_CHARS: usize = 60;
/// Самое короткое название: длиннее не даёт путь.
const SHORT_NAME: &str = "MC";

pub type Delete = fn(&Path) -> io::Result<()>;

fn parked(instances_dir: &Path, id: &str) -> PathBuf {
	instances_dir.join(format!("{TRASH_PREFIX}{id}"))
}

/// Сколько знаков может быть в имени папки, чтобы самый длинный путь в ней принял Windows.
fn name_limit(instances_dir: &Path, longest: usize) -> usize {
	if !cfg!(windows) {
		return usize::MAX;
	}
	let root = std::path::absolute(instances_dir).unwrap_or_else(|_| instances_dir.to_path_buf());
	trash::MAX_PATH_LEN.saturating_sub(trash::path_len(&root) + 1 + longest + 1)
}

/// Имя папки в корзине, по нему человек узнаёт сборку. Не длиннее `limit` знаков UTF-16.
fn folder_name(name: &str, id: &str, limit: usize) -> String {
	let named = |name: &str| format!("{name} ({id})");
	let mut room = limit.saturating_sub(named("").len());
	let safe: String = name
		.chars()
		.map(|c| {
			if c.is_control() || r#"/\:*?"<>|"#.contains(c) {
				'_'
			} else {
				c
			}
		})
		.take(NAME_CHARS)
		.take_while(|c| {
			let fits = c.len_utf16() <= room;
			room = room.saturating_sub(c.len_utf16());
			fits
		})
		.collect();
	let safe = safe.trim().trim_start_matches('.').trim_start();
	let full = named(safe);
	if !safe.is_empty() && fs_util::is_safe_file_name(&full) {
		return full;
	}
	let plain = named("Minecraft");
	if plain.len() <= limit {
		plain
	} else {
		named(SHORT_NAME)
	}
}

/// Id из имени «Название (id)»: ровно такой, какой даёт сборкам лаунчер.
fn id_of(folder: &str) -> Option<&str> {
	let id = folder.strip_suffix(')')?.rsplit_once(" (")?.1;
	let own = id.len() == 12 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
	(own && !folder.starts_with('.')).then_some(id)
}

/// Id сборки, которая не дошла до корзины: по имени `.trash-<id>`.
pub fn unfinished_id(name: &str) -> Option<&str> {
	name.strip_prefix(TRASH_PREFIX).filter(|id| is_valid_id(id))
}

/// Уйдёт ли папка сборки в корзину. Ничего не меняет.
pub fn check(instances_dir: &Path, id: &str, room: Room) -> Result<(), NoRoom> {
	let dir = instances_dir.join(id);
	let folder = trash::measure(&dir).map_err(|_| NoRoom::Unknown)?;
	let limit = name_limit(instances_dir, folder.longest);
	if folder_name(SHORT_NAME, id, usize::MAX).len() > limit {
		return Err(NoRoom::PathTooLong);
	}
	room(&dir, folder.bytes)
}

/// Отправляет в корзину папку, убранную в `.trash-<id>`. Не вышло — папка возвращается под это
/// имя до следующего запуска. Другой отметки нет: «Название (id)» рядом со сборками — всегда
/// восстановленная человеком.
pub fn recycle(instances_dir: &Path, id: &str, delete: Delete) -> io::Result<()> {
	let parked = parked(instances_dir, id);
	if !parked.is_dir() {
		return Ok(());
	}
	let name = std::fs::read(parked.join(FILE_NAME))
		.ok()
		.and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
		.and_then(|v| v["name"].as_str().map(str::to_owned))
		.unwrap_or_default();
	let limit = name_limit(instances_dir, trash::measure(&parked)?.longest);
	let named = instances_dir.join(folder_name(&name, id, limit));
	std::fs::rename(&parked, &named)?;
	delete(&named).inspect_err(|_| {
		if named.is_dir()
			&& let Err(err) = std::fs::rename(&named, &parked)
		{
			log::warn!("{}: {err}", named.display());
		}
	})
}

/// Возвращает на место папки, восстановленные из корзины.
pub fn adopt_restored(instances_dir: &Path) {
	let Ok(entries) = std::fs::read_dir(instances_dir) else {
		return;
	};
	for entry in entries.flatten() {
		let name = entry.file_name().to_string_lossy().into_owned();
		let Some(id) = id_of(&name) else { continue };
		let target = instances_dir.join(id);
		if !entry.path().join(FILE_NAME).is_file()
			|| target.exists()
			|| parked(instances_dir, id).exists()
		{
			continue;
		}
		match std::fs::rename(entry.path(), &target) {
			Ok(()) => log::info!("сборка {id} восстановлена из корзины"),
			Err(err) => log::warn!("{}: {err}", entry.path().display()),
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const ID: &str = "0a1b2c3d4e5f";

	fn names(dir: &Path) -> Vec<String> {
		let mut list: Vec<_> = std::fs::read_dir(dir)
			.unwrap()
			.map(|e| e.unwrap().file_name().into_string().unwrap())
			.collect();
		list.sort();
		list
	}

	fn park(dir: &Path) {
		let parked = parked(dir, ID);
		std::fs::create_dir_all(parked.join("minecraft/saves/Мир")).unwrap();
		std::fs::write(parked.join(FILE_NAME), r#"{"name":"Моя: сборка"}"#).unwrap();
	}

	#[test]
	fn folder_names() {
		let name = |n: &str| folder_name(n, ID, usize::MAX);
		assert_eq!(name("Моя: сборка?"), format!("Моя_ сборка_ ({ID})"));
		for n in ["", "  ", "...", ". ", "CON.x"] {
			let folder = name(n);
			assert!(fs_util::is_safe_file_name(&folder), "{folder}");
			assert_eq!(id_of(&folder), Some(ID));
		}
		assert!(name(&"я".repeat(200)).chars().count() < 80);
		assert_eq!(unfinished_id(&format!(".trash-{ID}")), Some(ID));
		assert_eq!(unfinished_id(".trash-../x"), None);
	}

	#[test]
	fn only_own_ids_are_restored() {
		for name in [
			ID,
			"Моя (копия)",
			"Моя (копия2)",
			"Pack (1)",
			"Pack (backup)",
			"Pack (0a1b2c3d4e5)",
			"Pack (0a1b2c3d4e5f0)",
			"Pack (0a1b2c3d4e5g)",
			"Pack (0A1B2C3D4E5F)",
			".Pack (0a1b2c3d4e5f)",
		] {
			assert_eq!(id_of(name), None, "{name}");
		}
	}

	#[test]
	fn name_is_cut_to_fit_path() {
		let tail = format!(" ({ID})").len();
		assert_eq!(
			folder_name("Длинное название", ID, tail + 7),
			format!("Длинное ({ID})")
		);
		assert_eq!(folder_name("🎮🎮", ID, tail + 3), format!("🎮 ({ID})"));
		assert_eq!(folder_name("Сборка", ID, 3), format!("MC ({ID})"));
	}

	#[cfg(windows)]
	#[test]
	fn deep_files_shorten_the_name() {
		let dir = tempfile::tempdir().unwrap();
		let root = dir.path();
		let short = format!("MC ({ID})").len();
		// Место остаётся ровно под короткое имя и ещё четыре знака.
		let rest = trash::MAX_PATH_LEN - trash::path_len(root) - 1 - short - 4 - 1;
		let source = root.join(ID);
		std::fs::create_dir_all(source.join("d")).unwrap();
		std::fs::write(source.join(FILE_NAME), r#"{"name":"Название сборки"}"#).unwrap();
		let deep = "x".repeat(rest - 2);
		std::fs::write(source.join("d").join(&deep), b"x").unwrap();
		assert_eq!(check(root, ID, |_, _| Ok(())), Ok(()));
		assert_eq!(
			check(root, ID, |_, _| Err(NoRoom::TooLarge)),
			Err(NoRoom::TooLarge)
		);
		std::fs::write(source.join("d").join(format!("{deep}12345")), b"x").unwrap();
		assert_eq!(
			check(root, ID, |_, _| Ok(())),
			Err(NoRoom::PathTooLong),
			"даже с коротким именем"
		);
		std::fs::remove_file(source.join("d").join(format!("{deep}12345"))).unwrap();
		std::fs::rename(&source, parked(root, ID)).unwrap();
		recycle(root, ID, |p| {
			let name = p.file_name().unwrap().to_str().unwrap();
			assert_eq!(name, format!("Назван ({ID})"));
			let longest = trash::path_len(p) + 1 + trash::measure(p)?.longest;
			assert_eq!(longest, trash::MAX_PATH_LEN);
			std::fs::remove_dir_all(p)
		})
		.unwrap();
	}

	#[test]
	fn failed_recycle_is_kept_and_finished_later() {
		let dir = tempfile::tempdir().unwrap();
		let root = dir.path();
		park(root);
		let refuse: Delete = |_| Err(io::Error::other("корзина недоступна"));
		assert!(recycle(root, ID, refuse).is_err());
		assert_eq!(names(root), [format!(".trash-{ID}")]);
		// Не дошедшая до корзины папка — не восстановленная сборка.
		adopt_restored(root);
		assert!(parked(root, ID).join("minecraft/saves/Мир").is_dir());
		recycle(root, ID, |p| {
			assert!(p.to_string_lossy().contains("Моя_ сборка ("));
			std::fs::remove_dir_all(p)
		})
		.unwrap();
		assert!(names(root).is_empty());
		recycle(root, ID, |_| panic!("удалять нечего")).unwrap();
	}

	#[test]
	fn restored_folder_is_never_recycled_again() {
		let dir = tempfile::tempdir().unwrap();
		let root = dir.path().join("instances");
		std::fs::create_dir_all(&root).unwrap();
		park(&root);
		// Лаунчер закрылся сразу после корзины: следов рядом со сборками нет.
		recycle(&root, ID, |p| {
			let left = std::fs::read_dir(p.parent().unwrap())?.count();
			assert_eq!(left, 1);
			std::fs::rename(p, p.parent().unwrap().with_file_name("bin"))
		})
		.unwrap();
		let folder = format!("Моя_ сборка ({ID})");
		std::fs::rename(dir.path().join("bin"), root.join(&folder)).unwrap();
		adopt_restored(&root);
		assert_eq!(names(&root), [ID]);
		recycle(&root, ID, |_| panic!("восстановленная сборка")).unwrap();
		assert_eq!(names(&root), [ID]);
	}

	#[test]
	fn restored_folder_becomes_instance_again() {
		let dir = tempfile::tempdir().unwrap();
		let root = dir.path().join("instances");
		std::fs::create_dir_all(&root).unwrap();
		let folder = format!("Моя_ сборка ({ID})");
		std::fs::create_dir_all(root.join(&folder)).unwrap();
		adopt_restored(&root);
		assert_eq!(
			names(&root),
			std::slice::from_ref(&folder),
			"без instance.json не сборка"
		);
		std::fs::write(root.join(&folder).join(FILE_NAME), "{}").unwrap();
		std::fs::create_dir_all(root.join(ID)).unwrap();
		adopt_restored(&root);
		assert_eq!(names(&root).len(), 2, "id занят");
		std::fs::remove_dir(root.join(ID)).unwrap();
		adopt_restored(&root);
		assert_eq!(names(&root), [ID]);
	}

	/// Кладёт папку в настоящую корзину.
	#[test]
	#[ignore]
	fn recycles_for_real() {
		let dir = tempfile::tempdir().unwrap();
		park(dir.path());
		recycle(dir.path(), ID, crate::trash::recycle).unwrap();
		assert!(names(dir.path()).is_empty());
	}
}
