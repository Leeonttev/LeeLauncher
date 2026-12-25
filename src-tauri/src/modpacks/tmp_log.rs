//! Незавершённые `*.mrpack.tmp`: пути помнятся на диске, чтобы убрать файлы после
//! аварийного закрытия лаунчера.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use crate::fs_util;

struct Record {
	path: PathBuf,
	/// Пишется сейчас; `false` — остался с прошлого запуска.
	active: bool,
}

pub struct TmpLog {
	file: PathBuf,
	records: Mutex<Vec<Record>>,
}

/// Только такие пути записываются и удаляются.
fn is_pack_tmp(path: &Path) -> bool {
	path.is_absolute()
		&& path
			.file_name()
			.is_some_and(|n| n.to_string_lossy().to_lowercase().ends_with(".mrpack.tmp"))
}

/// Удаляет остаток. `true` — запись больше не нужна.
fn remove_stale(path: &Path) -> bool {
	match std::fs::symlink_metadata(path) {
		Ok(meta) if !meta.is_file() || super::export::is_link(&meta) => true,
		Ok(_) => match std::fs::remove_file(path) {
			Ok(()) => {
				log::info!("удалён недописанный модпак {}", path.display());
				true
			}
			Err(err) => {
				log::warn!("не удалось удалить {}: {err}", path.display());
				false
			}
		},
		// Диск отключён — попробуем в другой раз.
		Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
			path.ancestors().last().is_none_or(Path::exists)
		}
		Err(_) => false,
	}
}

impl TmpLog {
	pub fn load(file: PathBuf) -> Self {
		let paths: Vec<PathBuf> = match std::fs::read(&file) {
			Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|err| {
				log::warn!("{} не разобран: {err}", file.display());
				Vec::new()
			}),
			Err(err) => {
				if err.kind() != std::io::ErrorKind::NotFound {
					log::warn!("{} не читается: {err}", file.display());
				}
				Vec::new()
			}
		};
		let records = paths
			.into_iter()
			.filter(|p| is_pack_tmp(p))
			.map(|path| Record {
				path,
				active: false,
			})
			.collect();
		Self {
			file,
			records: Mutex::new(records),
		}
	}

	fn lock(&self) -> MutexGuard<'_, Vec<Record>> {
		self.records.lock().unwrap_or_else(|e| e.into_inner())
	}

	fn save(&self, records: &[Record]) {
		let result = if records.is_empty() {
			match std::fs::remove_file(&self.file) {
				Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(err),
				_ => Ok(()),
			}
		} else {
			let paths: Vec<&Path> = records.iter().map(|r| r.path.as_path()).collect();
			serde_json::to_vec_pretty(&paths)
				.map_err(std::io::Error::other)
				.and_then(|json| fs_util::write_atomic(&self.file, &json))
		};
		if let Err(err) = result {
			log::warn!("не удалось записать {}: {err}", self.file.display());
		}
	}

	/// Перед созданием временного файла.
	pub fn begin(&self, path: &Path) {
		if !is_pack_tmp(path) {
			return;
		}
		let mut records = self.lock();
		records.retain(|r| !fs_util::same_path(&r.path, path));
		records.push(Record {
			path: path.to_path_buf(),
			active: true,
		});
		self.save(&records);
	}

	/// Временного файла больше нет.
	pub fn end(&self, path: &Path) {
		let mut records = self.lock();
		records.retain(|r| !fs_util::same_path(&r.path, path));
		self.save(&records);
	}

	/// Убирает файлы прошлого запуска. Под замком: новый экспорт в тот же путь подождёт.
	pub fn cleanup(&self) {
		let stale: Vec<PathBuf> = self
			.lock()
			.iter()
			.filter(|r| !r.active)
			.map(|r| r.path.clone())
			.collect();
		for path in stale {
			let mut records = self.lock();
			let Some(index) = records
				.iter()
				.position(|r| !r.active && fs_util::same_path(&r.path, &path))
			else {
				continue;
			};
			if remove_stale(&path) {
				records.remove(index);
				self.save(&records);
			}
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn removes_only_recorded_files() {
		let dir = tempfile::tempdir().unwrap();
		let file = dir.path().join("export-tmp.json");
		let left = dir.path().join("Pack.mrpack.tmp");
		let other = dir.path().join("Other.mrpack.tmp");
		for p in [&left, &other] {
			std::fs::write(p, "x").unwrap();
		}
		// Лаунчер закрылся, не дойдя до `end`.
		TmpLog::load(file.clone()).begin(&left);
		assert!(file.exists());

		let log = TmpLog::load(file.clone());
		log.cleanup();
		assert!(!left.exists() && other.exists());
		assert!(!file.exists(), "записей не осталось");
	}

	#[test]
	fn keeps_active_and_finished() {
		let dir = tempfile::tempdir().unwrap();
		let file = dir.path().join("export-tmp.json");
		let tmp = dir.path().join("Pack.mrpack.tmp");
		std::fs::write(&tmp, "x").unwrap();
		TmpLog::load(file.clone()).begin(&tmp);
		// Новый экспорт в тот же файл начался раньше уборки.
		let log = TmpLog::load(file.clone());
		log.begin(&tmp);
		log.cleanup();
		assert!(tmp.exists());
		log.end(&tmp);
		assert!(!file.exists());
		TmpLog::load(file).cleanup();
		assert!(tmp.exists());
	}

	#[test]
	fn foreign_paths_are_ignored() {
		let dir = tempfile::tempdir().unwrap();
		let file = dir.path().join("export-tmp.json");
		let doc = dir.path().join("doc.txt");
		let folder = dir.path().join("dir.mrpack.tmp");
		std::fs::write(&doc, "x").unwrap();
		std::fs::create_dir(&folder).unwrap();
		let list =
			serde_json::to_vec(&[doc.as_path(), &folder, Path::new("a.mrpack.tmp")]).unwrap();
		std::fs::write(&file, list).unwrap();
		TmpLog::load(file.clone()).cleanup();
		assert!(doc.exists() && folder.is_dir());

		std::fs::write(&file, "{oops").unwrap();
		TmpLog::load(file).cleanup();
	}

	#[cfg(unix)]
	#[test]
	fn links_are_not_removed() {
		let dir = tempfile::tempdir().unwrap();
		let target = dir.path().join("target");
		let link = dir.path().join("x.mrpack.tmp");
		std::fs::write(&target, "x").unwrap();
		std::os::unix::fs::symlink(&target, &link).unwrap();
		let file = dir.path().join("export-tmp.json");
		TmpLog::load(file.clone()).begin(&link);
		TmpLog::load(file).cleanup();
		assert!(link.exists() && target.exists());
	}
}
