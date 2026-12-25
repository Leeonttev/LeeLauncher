//! Отметка о незаконченной работе над файлами сборки: `instances/<id>/modpack-pending.json`.
//! Есть отметка — файлы сборки неполные или смешанные, и установка продолжается с неё.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::ModpackLink;
use super::launchers::{Category, ImportItem};
use crate::error::AppError;
use crate::fs_util;
use crate::instances::Instance;

pub const FILE_NAME: &str = "modpack-pending.json";
/// Вторая копия: переживает порчу первой.
const COPY_NAME: &str = "modpack-pending.copy.json";
/// Нечитаемая отметка, отложенная при запуске. Пока она есть, сборка считается незаконченной.
const BROKEN_NAME: &str = "modpack-pending.broken";
const VERSION: u32 = 1;

/// `details` у `file_not_found`: архива модпака больше нет, нужен тот же файл ещё раз.
pub const ARCHIVE_GONE: &str = "modpack_archive";
/// `details` у `not_installed`: сначала надо закончить прерванную установку модпака.
pub const NOT_FINISHED: &str = "modpack_pending";
/// `details` у `not_installed`: прервано обновление, но до какой версии — уже не узнать.
pub const LOST: &str = "modpack_pending_lost";
/// `details` у `content_incompatible`: версия игры или загрузчик сборки не те, что у модпака.
pub const VERSION_MISMATCH: &str = "modpack_version_mismatch";

/// Что продолжить.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
	tag = "action",
	rename_all = "snake_case",
	rename_all_fields = "camelCase"
)]
pub enum PendingWork {
	Install {
		/// sha1 архива.
		token: String,
		link: ModpackLink,
		optional: Vec<String>,
	},
	Update {
		token: String,
		link: ModpackLink,
		optional: Vec<String>,
	},
	Import {
		item: ImportItem,
		include: Vec<Category>,
	},
}

impl PendingWork {
	fn token(&self) -> Option<&str> {
		match self {
			Self::Install { token, .. } | Self::Update { token, .. } => Some(token),
			Self::Import { .. } => None,
		}
	}
}

#[derive(Serialize, Deserialize)]
struct PendingFile {
	version: u32,
	#[serde(flatten)]
	work: PendingWork,
}

/// Что не закончено (`Instance.unfinished`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Unfinished {
	Install,
	Update,
	Import,
	/// Отметки нет, но установка модпака не дошла до конца (прервана версией без отметок).
	Suspected,
}

fn storage(path: &Path, err: std::io::Error) -> AppError {
	AppError::storage(format!("{}: {err}", path.display()))
}

/// Что известно о незаконченной работе.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mark {
	None,
	Work(PendingWork),
	/// Отметка есть, но обе её копии не читаются.
	Broken,
}

/// `None` — файла нет, `Some(None)` — есть, но не читается.
fn read_one(path: &Path) -> Option<Option<PendingWork>> {
	match std::fs::read(path) {
		Ok(bytes) => Some(
			serde_json::from_slice::<PendingFile>(&bytes)
				.ok()
				.map(|f| f.work),
		),
		Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
		Err(_) => Some(None),
	}
}

/// Только читает: вызывается при каждом показе списка сборок.
pub fn read(instance_dir: &Path) -> Mark {
	let main = read_one(&instance_dir.join(FILE_NAME));
	if let Some(Some(work)) = main {
		return Mark::Work(work);
	}
	let copy = read_one(&instance_dir.join(COPY_NAME));
	let broken = instance_dir.join(BROKEN_NAME).exists();
	match copy {
		Some(Some(work)) => Mark::Work(work),
		None if main.is_none() && !broken => Mark::None,
		_ => Mark::Broken,
	}
}

/// Один раз при запуске: нечитаемая отметка откладывается, целая копия встаёт на её место.
pub fn heal(instance_dir: &Path) {
	let main = instance_dir.join(FILE_NAME);
	if !matches!(read_one(&main), Some(None)) {
		return;
	}
	let mark = read(instance_dir);
	let broken = instance_dir.join(BROKEN_NAME);
	let healed = std::fs::rename(&main, &broken)
		.map_err(|e| storage(&broken, e))
		.and_then(|()| match &mark {
			Mark::Work(work) => save(instance_dir, work),
			_ => Ok(()),
		});
	log::error!("{} повреждён, отложен: {healed:?}", main.display());
}

pub fn save(instance_dir: &Path, work: &PendingWork) -> Result<(), AppError> {
	let file = PendingFile {
		version: VERSION,
		work: work.clone(),
	};
	let json = serde_json::to_vec_pretty(&file).map_err(|e| AppError::storage(e.to_string()))?;
	for name in [COPY_NAME, FILE_NAME] {
		let path = instance_dir.join(name);
		fs_util::write_atomic(&path, &json).map_err(|e| storage(&path, e))?;
	}
	Ok(())
}

pub fn clear(instance_dir: &Path) -> Result<(), AppError> {
	for name in [COPY_NAME, BROKEN_NAME, FILE_NAME] {
		let path = instance_dir.join(name);
		match std::fs::remove_file(&path) {
			Err(err) if err.kind() != std::io::ErrorKind::NotFound => {
				return Err(storage(&path, err));
			}
			_ => {}
		}
	}
	Ok(())
}

pub fn exists(instance_dir: &Path) -> bool {
	read(instance_dir) != Mark::None
}

/// Вид работы по следам в сборке, когда сама отметка не читается.
pub fn guess(instance: &Instance, instance_dir: &Path) -> Unfinished {
	let updated = super::state_path(instance_dir).exists()
		|| instance
			.modpack
			.as_ref()
			.is_some_and(|m| m.installed_at > 0);
	if updated {
		Unfinished::Update
	} else if instance.imported_from.is_some() {
		Unfinished::Import
	} else {
		Unfinished::Install
	}
}

/// Связь записана при создании, а до конца установка не дошла: нет ни времени, ни `modpack.json`.
pub fn is_suspected(instance: &Instance, instance_dir: &Path) -> bool {
	instance
		.modpack
		.as_ref()
		.is_some_and(|m| m.installed_at == 0)
		&& instance.imported_from.is_none()
		&& !super::state_path(instance_dir).exists()
}

/// `Instance.unfinished` и `Instance.packArchive` (sha1 архива, которого ждёт отметка).
pub fn status(instance: &Instance, instance_dir: &Path) -> (Option<Unfinished>, Option<String>) {
	let work = match read(instance_dir) {
		Mark::Work(work) => work,
		Mark::None => {
			let suspected = is_suspected(instance, instance_dir);
			return (suspected.then_some(Unfinished::Suspected), None);
		}
		Mark::Broken => return (Some(guess(instance, instance_dir)), None),
	};
	let kind = match &work {
		PendingWork::Install { .. } => Unfinished::Install,
		PendingWork::Update { .. } => Unfinished::Update,
		PendingWork::Import { .. } => Unfinished::Import,
	};
	(Some(kind), work.token().map(str::to_ascii_lowercase))
}

/// sha1 архивов, которые ждут незаконченные установки. `None` — какая-то отметка не прочиталась.
pub fn waiting_archives(instances_dir: &Path) -> Option<Vec<String>> {
	let mut tokens = Vec::new();
	let entries = match std::fs::read_dir(instances_dir) {
		Ok(entries) => entries,
		Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Some(tokens),
		Err(_) => return None,
	};
	for entry in entries {
		match read(&entry.ok()?.path()) {
			Mark::Work(work) => tokens.extend(work.token().map(str::to_ascii_lowercase)),
			Mark::None => {}
			Mark::Broken => return None,
		}
	}
	Some(tokens)
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::modpacks::PackOrigin;

	fn link() -> ModpackLink {
		ModpackLink {
			source: PackOrigin::File,
			project_id: None,
			version_id: None,
			title: "Pack".into(),
			version_number: "1.0".into(),
			icon_url: None,
			installed_at: 0,
		}
	}

	#[test]
	fn round_trip() {
		let dir = tempfile::tempdir().unwrap();
		assert!(!exists(dir.path()));
		let install = PendingWork::Install {
			token: "a".repeat(40),
			link: link(),
			optional: vec!["mods/a.jar".into()],
		};
		let import = PendingWork::Import {
			item: ImportItem {
				path: "somewhere".into(),
				launcher: crate::modpacks::launchers::LauncherKind::Prism,
				profile: None,
				game_version: None,
				loader: None,
			},
			include: vec![Category::Mods, Category::Saves],
		};
		for work in [install, import] {
			save(dir.path(), &work).unwrap();
			assert!(exists(dir.path()));
			assert_eq!(read(dir.path()), Mark::Work(work));
		}
		clear(dir.path()).unwrap();
		clear(dir.path()).unwrap();
		assert!(!exists(dir.path()));
	}

	#[test]
	fn damaged_mark_keeps_its_sign() {
		let dir = tempfile::tempdir().unwrap();
		let root = dir.path();
		let work = PendingWork::Update {
			token: "a".repeat(40),
			link: link(),
			optional: Vec::new(),
		};
		let names = || {
			let mut list: Vec<_> = std::fs::read_dir(root)
				.unwrap()
				.map(|e| e.unwrap().file_name().into_string().unwrap())
				.collect();
			list.sort();
			list
		};
		// Испорчен первый файл: всё восстановлено из копии, чтение ничего не создаёт.
		save(root, &work).unwrap();
		std::fs::write(root.join(FILE_NAME), b"{").unwrap();
		for _ in 0..3 {
			assert_eq!(read(root), Mark::Work(work.clone()));
		}
		assert_eq!(names(), [COPY_NAME, FILE_NAME]);
		heal(root);
		heal(root);
		assert_eq!(read(root), Mark::Work(work));
		assert_eq!(names(), [BROKEN_NAME, COPY_NAME, FILE_NAME]);

		// Испорчены обе: признак остаётся и после откладывания.
		for name in [COPY_NAME, FILE_NAME] {
			std::fs::write(root.join(name), b"{").unwrap();
		}
		assert_eq!(read(root), Mark::Broken);
		heal(root);
		heal(root);
		assert_eq!(read(root), Mark::Broken);
		assert_eq!(names(), [BROKEN_NAME, COPY_NAME]);
		clear(root).unwrap();
		assert_eq!(read(root), Mark::None);
		assert!(names().is_empty());
	}
}
