//! Сведения, которые человек может приложить к сообщению.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use super::redact::{self, Known, Redactor};
use super::{DETAILS_MAX, length};
use crate::error::AppError;
use crate::game::logs::{LogLine, Stream};
use crate::gamedata;
use crate::instances::Loader;
use crate::lang::Lang;
use crate::meta::LoaderKind;

const TAIL: usize = 200;
/// Длиннее — обрезается: иначе один стек займёт всё место.
const ENTRY_MAX: usize = 4_000;
/// Больше из окна не разбираем: в текст всё равно попадёт только начало.
const ERROR_RAW_MAX: usize = 100_000;
const FILE_TAIL: u64 = 512 * 1024;

pub struct Source {
	pub title: &'static str,
	pub entries: Vec<String>,
}

pub struct Game {
	pub version: String,
	pub loader: Loader,
}

pub fn build(
	game: Option<&Game>,
	lang: Lang,
	source: &Source,
	error: Option<&str>,
	mut known: Known,
) -> Result<String, AppError> {
	let mut head = format!(
		"Лаунчер: {}\nСистема: {}, {}\nЯзык: {}\n",
		env!("CARGO_PKG_VERSION"),
		system(),
		std::env::consts::ARCH,
		match lang {
			Lang::Ru => "ru",
			Lang::En => "en",
		}
	);
	if let Some(game) = game {
		head.push_str(&format!("Сборка: Minecraft {}", game.version));
		head.push_str(match game.loader.kind {
			LoaderKind::Vanilla => ", без загрузчика",
			LoaderKind::Fabric => ", Fabric",
			LoaderKind::Forge => ", Forge",
			LoaderKind::Neoforge => ", NeoForge",
			LoaderKind::Quilt => ", Quilt",
		});
		if let Some(version) = &game.loader.version {
			head.push_str(&format!(" {version}"));
		}
		head.push('\n');
	}
	for entry in &source.entries {
		known.learn(entry);
	}
	let redactor = Redactor::new(known).map_err(|e| AppError::unknown(e.to_string()))?;
	if let Some(error) = error {
		let raw: String = error.chars().take(ERROR_RAW_MAX).collect();
		let text = cut(redactor.line(&raw).trim().to_owned());
		if !text.is_empty() {
			head.push_str(&format!("Ошибка окна:\n{text}\n\n"));
		}
	}
	head.push_str(source.title);
	if source.entries.is_empty() {
		head.push_str(": пусто");
		return Ok(head);
	}
	head.push_str(", последние строки:");

	let mut left = DETAILS_MAX.saturating_sub(length(&head));
	let mut tail = Vec::new();
	for entry in source.entries.iter().rev().take(TAIL) {
		let text = cut(redactor.line(entry).trim_end().to_owned());
		let size = length(&text) + 1;
		if size > left {
			break;
		}
		left -= size;
		tail.push(text);
	}
	for text in tail.iter().rev() {
		head.push('\n');
		head.push_str(text);
	}
	Ok(head)
}

/// Обрезать можно только уже очищенное: половину токена вырезка не узнает.
fn cut(text: String) -> String {
	if length(&text) <= ENTRY_MAX {
		return text;
	}
	let mut size = 0;
	let mut out: String = text
		.chars()
		.take_while(|c| {
			size += c.len_utf16();
			size < ENTRY_MAX
		})
		.collect();
	out.push('…');
	out
}

/// Лог последнего запуска: из памяти, а если лаунчер перезапускали — `latest.log`.
pub fn game_log(live: &[LogLine], game_dir: &Path) -> Option<Source> {
	let entries = if live.is_empty() {
		let (path, kind) = gamedata::log_path(game_dir, "logs/latest.log").ok()?;
		entries(&gamedata::read_log(&path, kind).ok()?.lines)
	} else {
		entries(live)
	};
	(!entries.is_empty()).then_some(Source {
		title: "Лог игры",
		entries,
	})
}

/// Продолжение многострочного сообщения чата идёт отдельными строками без времени.
fn entries(lines: &[LogLine]) -> Vec<String> {
	let mut chat = false;
	let mut out = Vec::new();
	for line in lines {
		let text = line.format();
		if line.stream == Stream::Stderr || redact::starts_entry(&text) {
			chat = redact::is_chat(&text);
		} else if chat {
			continue;
		}
		out.push(text);
	}
	out
}

pub fn launcher_log(path: &Path) -> Source {
	Source {
		title: "Лог лаунчера",
		entries: read_tail(path).unwrap_or_default(),
	}
}

fn read_tail(path: &Path) -> std::io::Result<Vec<String>> {
	let mut file = std::fs::File::open(path)?;
	let start = file.metadata()?.len().saturating_sub(FILE_TAIL);
	file.seek(SeekFrom::Start(start))?;
	let mut bytes = Vec::new();
	file.take(FILE_TAIL).read_to_end(&mut bytes)?;
	Ok(String::from_utf8_lossy(&bytes)
		.lines()
		// Первая строка обрезана посередине.
		.skip(usize::from(start > 0))
		.map(str::to_owned)
		.collect())
}

#[cfg(windows)]
fn system() -> String {
	use winreg::RegKey;
	use winreg::enums::HKEY_LOCAL_MACHINE;

	let read = || -> std::io::Result<(String, String)> {
		let key = RegKey::predef(HKEY_LOCAL_MACHINE)
			.open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")?;
		let build: String = key.get_value("CurrentBuildNumber")?;
		Ok((build, key.get_value("DisplayVersion").unwrap_or_default()))
	};
	match read() {
		Ok((build, release)) => windows_name(&build, &release),
		Err(_) => "Windows".to_owned(),
	}
}

/// `ProductName` в реестре Windows 11 по-прежнему говорит «Windows 10».
#[cfg(any(windows, test))]
fn windows_name(build: &str, release: &str) -> String {
	let name = match build.parse::<u32>() {
		Ok(n) if n >= 22_000 => "Windows 11",
		_ => "Windows 10",
	};
	let space = if release.is_empty() { "" } else { " " };
	format!("{name}{space}{release} (сборка {build})")
}

#[cfg(target_os = "macos")]
fn system() -> String {
	let version = std::process::Command::new("/usr/bin/sw_vers")
		.arg("-productVersion")
		.output()
		.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
		.unwrap_or_default();
	format!("macOS {version}").trim_end().to_owned()
}

#[cfg(not(any(windows, target_os = "macos")))]
fn system() -> String {
	std::env::consts::OS.to_owned()
}

#[cfg(test)]
mod tests {
	use super::*;

	fn game() -> Game {
		Game {
			version: "1.21.1".into(),
			loader: Loader {
				kind: LoaderKind::Fabric,
				version: Some("0.16.14".into()),
			},
		}
	}

	fn source(entries: Vec<String>) -> Source {
		Source {
			title: "Лог игры",
			entries,
		}
	}

	#[test]
	fn names_versions_and_hides_nicks() {
		let entries = vec![
			"[12:00:00] [main/INFO]: Setting user: Somebody".to_owned(),
			"[12:00:01] [main/INFO]: hello Somebody\n".to_owned(),
		];
		let text = build(
			Some(&game()),
			Lang::Ru,
			&source(entries),
			None,
			Known::default(),
		)
		.unwrap();
		assert!(text.starts_with(&format!(
			"Лаунчер: {}\nСистема: ",
			env!("CARGO_PKG_VERSION")
		)));
		assert!(
			text.ends_with(
				"\nЯзык: ru\nСборка: Minecraft 1.21.1, Fabric 0.16.14\nЛог игры, последние строки:\n[12:00:00] [main/INFO]: Setting user: <ник>\n[12:00:01] [main/INFO]: hello <ник>"
			),
			"{text}"
		);
		let text = build(None, Lang::En, &source(Vec::new()), None, Known::default()).unwrap();
		assert!(text.ends_with("\nЯзык: en\nЛог игры: пусто"), "{text}");
	}

	#[test]
	fn keeps_the_end_within_the_limit() {
		let entries: Vec<String> = (0..1_000)
			.map(|i| format!("{i} {}", "слово ".repeat(30)))
			.collect();
		let text = build(
			Some(&game()),
			Lang::Ru,
			&source(entries),
			None,
			Known::default(),
		)
		.unwrap();
		assert!(length(&text) <= DETAILS_MAX && length(&text) > DETAILS_MAX - 400);
		assert!(text.lines().last().unwrap().starts_with("999 "));

		let short: Vec<String> = (0..1_000).map(|i| i.to_string()).collect();
		let text = build(None, Lang::Ru, &source(short), None, Known::default()).unwrap();
		assert_eq!(text.lines().count(), 4 + TAIL);

		let huge = vec!["слово ".repeat(5_000)];
		let text = build(None, Lang::Ru, &source(huge), None, Known::default()).unwrap();
		assert!(text.ends_with('…') && length(&text) < ENTRY_MAX + 300);
	}

	#[test]
	fn window_error_goes_before_the_log() {
		let log = source(vec!["Setting user: Somebody".to_owned()]);
		let with =
			|error, log: &Source| build(None, Lang::Ru, log, error, Known::default()).unwrap();
		let text = with(
			Some(
				" TypeError: x of Somebody\nrender@http://tauri.localhost/assets/index-a1.js:1:234\nat C:\\Users\\someone\\a.js, me@example.com\n",
			),
			&log,
		);
		assert!(
			text.ends_with(
				"\nЯзык: ru\nОшибка окна:\nTypeError: x of <ник>\nrender@http://tauri.localhost/assets/index-a1.js:1:234\nat C:\\Users\\<имя>\\a.js, <почта>\n\nЛог игры, последние строки:\nSetting user: <ник>"
			),
			"{text}"
		);
		let plain = with(None, &log);
		assert!(!plain.contains("Ошибка окна"));
		for empty in ["", " \n\t"] {
			assert_eq!(with(Some(empty), &log), plain);
		}
		let text = with(Some("boom"), &source(Vec::new()));
		assert!(
			text.ends_with("Ошибка окна:\nboom\n\nЛог игры: пусто"),
			"{text}"
		);
	}

	#[test]
	fn long_error_shortens_the_log_only() {
		let log = source(
			(0..1_000)
				.map(|i| format!("{i} {}", "слово ".repeat(30)))
				.collect(),
		);
		let error = format!("start {}", "я".repeat(ERROR_RAW_MAX * 2));
		let text = build(None, Lang::Ru, &log, Some(&error), Known::default()).unwrap();
		assert!(length(&text) <= DETAILS_MAX && length(&text) > DETAILS_MAX - 400);
		let (_, rest) = text.split_once("Ошибка окна:\n").unwrap();
		let (error, log) = rest.split_once("\n\n").unwrap();
		assert_eq!(length(error), ENTRY_MAX);
		assert!(error.starts_with("start ") && error.ends_with('…'));
		assert!(log.lines().last().unwrap().starts_with("999 "));
	}

	#[test]
	fn reads_game_log_without_chat() {
		let dir = tempfile::tempdir().unwrap();
		assert!(game_log(&[], dir.path()).is_none());
		std::fs::create_dir_all(dir.path().join("logs")).unwrap();
		std::fs::write(
			dir.path().join("logs/latest.log"),
			"[12:00:00] [main/INFO]: a\nstack\n[12:00:01] [main/INFO]: [CHAT] hi\nsecond\n[12:00:02] [main/INFO]: b\n",
		)
		.unwrap();
		let log = game_log(&[], dir.path()).unwrap();
		assert_eq!(log.entries.len(), 4);
		let text = build(None, Lang::Ru, &log, None, Known::default()).unwrap();
		assert!(!text.contains("hi") && !text.contains("second"), "{text}");
		assert!(text.contains("stack") && text.contains("[CHAT] <сообщение>"));

		let live = [LogLine::plain("live".into(), Stream::Stdout)];
		assert_eq!(game_log(&live, dir.path()).unwrap().entries, ["live"]);
	}

	#[test]
	fn live_log_hides_the_rest_of_a_message() {
		let lines: Vec<LogLine> = [
			"[12:00:00] [Render thread/INFO]: [CHAT] hi",
			"second",
			"[12:00:01] [Server thread/INFO]: [Not Secure] <Bob> hi",
			"third",
			"---- Minecraft Crash Report ----",
			"Time: now",
			"[12:00:02] [main/INFO]: a",
			"stdout line",
		]
		.into_iter()
		.map(|l| LogLine::plain(l.into(), Stream::Stdout))
		.collect();
		let log = game_log(&lines, Path::new("нет")).unwrap();
		let text = build(None, Lang::Ru, &log, None, Known::default()).unwrap();
		for hidden in ["hi", "second", "third", "Bob"] {
			assert!(!text.contains(hidden), "{hidden}: {text}");
		}
		for kept in ["Crash Report", "Time: now", "stdout line"] {
			assert!(text.contains(kept), "{kept}: {text}");
		}
	}

	#[test]
	fn forge_file_hides_the_rest_of_a_message() {
		let head = "[26Dec2026 12:00:00.123] [Render thread/INFO] [net.minecraft.Chat/]: ";
		let lines = [
			format!("{head}[CHAT] hi"),
			"second".into(),
			format!("{head}a"),
		]
		.map(|l| LogLine::plain(l, Stream::Stdout));
		assert_eq!(entries(&lines).len(), 2);
	}

	#[test]
	fn launcher_log_tail() {
		let dir = tempfile::tempdir().unwrap();
		let path = dir.path().join("x.log");
		assert!(launcher_log(&path).entries.is_empty());
		std::fs::write(&path, format!("{}\nlast\n", "x".repeat(FILE_TAIL as usize))).unwrap();
		assert_eq!(launcher_log(&path).entries, ["last"]);
	}

	#[test]
	fn windows_names() {
		assert_eq!(
			windows_name("26100", "24H2"),
			"Windows 11 24H2 (сборка 26100)"
		);
		assert_eq!(windows_name("19045", ""), "Windows 10 (сборка 19045)");
		assert!(!system().is_empty());
	}
}
