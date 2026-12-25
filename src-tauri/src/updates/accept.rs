//! Отметка установщика «новую версию ещё не приняли». Пока она лежит рядом с программой,
//! оборванная установка возвращает прежнюю версию. Окно ожило — версия рабочая, отметка не нужна.

use std::io::{self, ErrorKind};
use std::path::Path;
use std::sync::Once;

/// Имя и содержимое (номер новой версии) задаёт установщик.
const PENDING: &str = "LeeLauncher.pending";

/// Удаляет отметку рядом с `exe`, если она поставлена на эту версию.
fn accept(exe: &Path, version: &str) -> io::Result<bool> {
	let mark = exe.with_file_name(PENDING);
	match std::fs::read_to_string(&mark) {
		Ok(text) if text.trim() == version => std::fs::remove_file(&mark).map(|()| true),
		Ok(_) => Ok(false),
		Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
		Err(e) => Err(e),
	}
}

/// Интерфейс нарисовал первый кадр. Повторные вызовы ничего не делают.
pub fn window_is_alive() {
	static DONE: Once = Once::new();
	if !cfg!(windows) || cfg!(debug_assertions) {
		return;
	}
	DONE.call_once(|| {
		match std::env::current_exe().and_then(|exe| accept(&exe, env!("CARGO_PKG_VERSION"))) {
			Ok(true) => log::info!("новая версия принята"),
			Ok(false) => {}
			Err(e) => log::warn!("отметка установщика не снята: {e}"),
		}
	});
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn removes_only_its_own_mark() {
		let dir = tempfile::tempdir().unwrap();
		let exe = dir.path().join("LeeLauncher.exe");
		let mark = dir.path().join(PENDING);
		let old = dir.path().join("LeeLauncher.exe.old");
		std::fs::write(&old, "old").unwrap();
		assert!(!accept(&exe, "1.2.3").unwrap());

		// Отметку ставили на другую версию: работает ещё прежняя.
		std::fs::write(&mark, "1.3.0").unwrap();
		assert!(!accept(&exe, "1.2.3").unwrap());
		assert!(mark.exists());

		std::fs::write(&mark, "1.2.3").unwrap();
		assert!(accept(&exe, "1.2.3").unwrap());
		assert!(!mark.exists() && old.exists());

		std::fs::create_dir(&mark).unwrap();
		assert!(accept(&exe, "1.2.3").is_err());
	}
}
