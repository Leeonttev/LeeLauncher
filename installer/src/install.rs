//! Установка с откатом (файлы, ярлыки, реестр) и удаление.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use crate::sys::{self, EXE, RegKey, RegValue, System, UNINSTALL_EXE};

static PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));
pub static WEBVIEW2: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/webview2.bin"));
pub const VERSION: &str = env!("APP_VERSION");

/// Место под лаунчер и запас на временные копии.
pub const NEED_BYTES: u64 = 200 * 1024 * 1024;

pub fn has_payload() -> bool {
	PAYLOAD.len() > 8
}

/// Распакованный лаунчер.
pub fn payload() -> io::Result<Vec<u8>> {
	if !has_payload() {
		return Err(io::Error::other("no payload"));
	}
	let size = u64::from_le_bytes(PAYLOAD[..8].try_into().unwrap()) as usize;
	let data = miniz_oxide::inflate::decompress_to_vec_with_limit(&PAYLOAD[8..], size)
		.map_err(|e| io::Error::other(format!("распаковка: {e:?}")))?;
	if data.len() != size {
		return Err(io::Error::other("распаковка: не тот размер"));
	}
	Ok(data)
}

/// Версия `x.y.z` как кортеж; лишнее после `-`/`+` не учитывается.
pub fn version_key(v: &str) -> (u64, u64, u64) {
	let core = v
		.trim()
		.trim_start_matches('v')
		.split(['-', '+'])
		.next()
		.unwrap_or("");
	let mut it = core.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
	(
		it.next().unwrap_or(0),
		it.next().unwrap_or(0),
		it.next().unwrap_or(0),
	)
}

#[derive(Debug, PartialEq, Eq)]
pub enum Placement {
	Ok(PathBuf),
	/// Папка с данными лаунчера или профилем WebView2.
	DataFolder,
	/// Нужны права администратора.
	NeedsAdmin,
	/// Корень диска.
	DriveRoot,
}

/// Проверяет выбранную пользователем папку. Чужая непустая папка получает `\LeeLauncher` в конце.
pub fn place(chosen: &Path, data: &[PathBuf], protected: &[PathBuf]) -> Placement {
	let norm = |p: &Path| p.to_string_lossy().trim_end_matches('\\').to_lowercase();
	if chosen.parent().is_none() || norm(chosen).len() <= 2 {
		return Placement::DriveRoot;
	}
	let mut dir = chosen.to_path_buf();
	let ours = dir.join(EXE).is_file();
	let empty = fs::read_dir(&dir)
		.map(|mut r| r.next().is_none())
		.unwrap_or(true);
	if !ours
		&& !empty
		&& !dir
			.file_name()
			.is_some_and(|n| n.eq_ignore_ascii_case(sys::PRODUCT))
	{
		dir.push(sys::PRODUCT);
	}
	let d = norm(&dir);
	for p in data {
		let p = norm(p);
		if d == p || d.starts_with(&format!("{p}\\")) {
			return Placement::DataFolder;
		}
	}
	for p in protected {
		let p = norm(p);
		if !p.is_empty() && (d == p || d.starts_with(&format!("{p}\\"))) {
			return Placement::NeedsAdmin;
		}
	}
	Placement::Ok(dir)
}

#[derive(Debug)]
pub enum InstallError {
	NoSpace(String),
	Io(String),
	/// Ярлыки или реестр.
	System(String),
}

impl InstallError {
	pub fn details(&self) -> &str {
		match self {
			InstallError::NoSpace(s) | InstallError::Io(s) | InstallError::System(s) => s,
		}
	}
}

fn io_err(what: &str, path: &Path, e: io::Error) -> InstallError {
	let text = format!("{what} {}: {e}", path.display());
	// ERROR_HANDLE_DISK_FULL, ERROR_DISK_FULL.
	if matches!(e.raw_os_error(), Some(39 | 112)) {
		InstallError::NoSpace(text)
	} else {
		InstallError::Io(text)
	}
}

/// Файлы, которые кладёт установщик: (имя, содержимое).
pub struct Files<'a> {
	pub launcher: &'a [u8],
	pub uninstaller: &'a [u8],
}

const NEW: &str = ".new";
const OLD: &str = ".old";
/// Копия от прежней принятой установки, которую тогда не дали удалить.
const STALE: &str = ".stale";
/// Отметка рядом с программой: новую версию ещё не приняли, рабочая — `.old`. Внутри номер
/// новой версии: по нему лаунчер снимает отметку сам, когда нормально открылся.
const PENDING: &str = "LeeLauncher.pending";

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
	let mut s = path.as_os_str().to_owned();
	s.push(suffix);
	PathBuf::from(s)
}

/// Повторяет действие, пока файл занят (антивирус, ещё не закрывшийся процесс), до секунды.
fn patient(mut f: impl FnMut() -> io::Result<()>) -> io::Result<()> {
	for _ in 0..10 {
		match f() {
			// ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION.
			Err(e) if matches!(e.raw_os_error(), Some(5 | 32 | 33)) => {
				std::thread::sleep(std::time::Duration::from_millis(100));
			}
			r => return r,
		}
	}
	f()
}

/// Что было до установки. Возвращённое убирается из списков, поэтому повторный откат
/// трогает только то, что не удалось вернуть в прошлый раз.
#[derive(Default)]
pub struct Undo {
	dir: PathBuf,
	/// Папки, которых не было, от вложенной к внешней.
	dirs: Vec<PathBuf>,
	/// Заменённые файлы: был ли прежний (он лежит рядом как `.old`).
	files: Vec<(&'static str, bool)>,
	/// Отметку `PENDING` поставила эта установка.
	marked: bool,
	/// Лишние `.old`, отложенные на время установки как `.stale`.
	stale: Vec<&'static str>,
	links: Vec<(PathBuf, Option<Vec<u8>>)>,
	keys: Vec<(&'static str, Option<RegKey>)>,
}

impl Undo {
	/// Папку установки создаёт эта установка.
	fn creates_dir(&self) -> bool {
		self.dirs.contains(&self.dir)
	}

	/// Лаунчер снял отметку: новую версию уже открыли, и она работает.
	pub fn accepted(&self) -> bool {
		self.marked && self.files.len() == 2 && !self.dir.join(PENDING).exists()
	}

	/// Версию, которой уже пользуются, не возвращает: тогда это то же, что `commit`.
	pub fn rollback(&mut self, system: &dyn System) -> Result<(), String> {
		if self.accepted() {
			std::mem::take(self).commit();
			return Ok(());
		}
		let mut errors = Vec::new();
		if !self.dir.as_os_str().is_empty() {
			discard_new(&self.dir);
		}
		let dir = &self.dir;
		self.files.retain(|(name, had)| {
			let target = dir.join(name);
			let result = if *had {
				put_back(&target)
			} else {
				patient(|| remove_if_exists(&target))
			};
			if let Err(e) = &result {
				errors.push(format!("{}: {e}", target.display()));
			}
			result.is_err()
		});
		if !dir.as_os_str().is_empty() {
			discard_new(dir);
		}
		if self.marked && self.files.is_empty() {
			let pending = dir.join(PENDING);
			match patient(|| remove_if_exists(&pending)) {
				Ok(()) => self.marked = false,
				Err(e) => errors.push(format!("{}: {e}", pending.display())),
			}
		}
		// Под отметкой `.old` считается рабочей версией, лишней копии там быть не должно.
		let marked = self.marked;
		self.stale.retain(|name| {
			if marked {
				return true;
			}
			let old = with_suffix(&dir.join(name), OLD);
			let result = fs::rename(with_suffix(&dir.join(name), STALE), &old);
			if let Err(e) = &result {
				errors.push(format!("{}: {e}", old.display()));
			}
			result.is_err()
		});
		self.links.retain(|(link, saved)| {
			let result = match saved {
				Some(data) if fs::read(link).is_ok_and(|now| now == *data) => Ok(()),
				Some(data) => patient(|| fs::write(link, data)),
				None => patient(|| remove_if_exists(link)),
			};
			if let Err(e) = &result {
				errors.push(format!("{}: {e}", link.display()));
			}
			result.is_err()
		});
		self.keys.retain(|(key, saved)| {
			let result = system.reg_restore(key, saved.as_ref());
			if let Err(e) = &result {
				errors.push(e.clone());
			}
			result.is_err()
		});
		if self.files.is_empty() {
			// Непустую папку Windows не удалит: в ней уже чужое.
			for d in self.dirs.drain(..) {
				let _ = fs::remove_dir(d);
			}
		}
		if errors.is_empty() {
			Ok(())
		} else {
			Err(errors.join("\n"))
		}
	}

	/// Убирает прежние копии после удачной установки. Занятую удалит перезагрузка.
	pub fn commit(self) {
		// С этого момента рабочая версия — новая.
		let _ = patient(|| remove_if_exists(&self.dir.join(PENDING)));
		for (name, _) in &self.files {
			for suffix in [OLD, STALE] {
				let old = with_suffix(&self.dir.join(name), suffix);
				if old.exists() && fs::remove_file(&old).is_err() {
					delete_on_reboot(&old);
				}
			}
		}
	}
}

/// Приводит папку в порядок после оборванной установки: программа на месте и это та версия,
/// которая работала. `missing_only` — вернуть только пропавшую программу.
pub fn recover(system: &dyn System, dir: &Path, missing_only: bool) -> io::Result<()> {
	let pending = dir.join(PENDING);
	let unaccepted = pending.exists();
	for name in [EXE, UNINSTALL_EXE] {
		let target = dir.join(name);
		let missing = !target.exists();
		if with_suffix(&target, OLD).exists() && (missing || (unaccepted && !missing_only)) {
			put_back(&target)?;
			if name == EXE {
				restore_version(system, dir);
			}
		}
	}
	if missing_only {
		return Ok(());
	}
	patient(|| remove_if_exists(&pending))?;
	for name in [EXE, UNINSTALL_EXE] {
		let target = dir.join(name);
		let (old, stale) = (with_suffix(&target, OLD), with_suffix(&target, STALE));
		if stale.exists() && !old.exists() {
			fs::rename(&stale, &old)?;
		}
	}
	Ok(())
}

/// Вернулась прежняя программа — и номер в «Установленных приложениях» её же.
fn restore_version(system: &dyn System, dir: &Path) {
	let Ok(Some(key)) = system.reg_read(sys::UNINSTALL_KEY) else {
		return;
	};
	let here = sys::reg_text(&key, "InstallLocation")
		.is_some_and(|l| Path::new(l.trim_matches('"')) == dir);
	if here && let Some(v) = system.file_version(&dir.join(EXE)) {
		// Не записалось — номер поправит следующая установка.
		let _ = system.reg_write(sys::UNINSTALL_KEY, &[("DisplayVersion", RegValue::Str(&v))]);
	}
}

fn remove_if_exists(path: &Path) -> io::Result<()> {
	match fs::remove_file(path) {
		Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
		r => r,
	}
}

/// Ставит `.old` на место `target`.
fn put_back(target: &Path) -> io::Result<()> {
	let old = with_suffix(target, OLD);
	if !old.exists() {
		return Err(io::ErrorKind::NotFound.into());
	}
	if patient(|| fs::rename(&old, target)).is_ok() {
		return Ok(());
	}
	// Запущенный файл заменить нельзя, но можно отодвинуть.
	let aside = with_suffix(target, NEW);
	fs::rename(target, &aside)?;
	fs::rename(&old, target).inspect_err(|_| {
		let _ = fs::rename(&aside, target);
	})
}

fn discard_new(dir: &Path) {
	for name in [EXE, UNINSTALL_EXE] {
		let _ = fs::remove_file(with_suffix(&dir.join(name), NEW));
	}
}

/// Ход установки.
pub enum Stage {
	/// Доля записанных файлов, 0..1.
	Copy(f32),
	/// Начались ярлыки (1) или реестр (2).
	Phase(usize),
}

/// Неудачная установка: всё уже возвращено как было, если нет `stuck`.
pub struct Failed {
	pub error: InstallError,
	pub stuck: Option<Stuck>,
}

/// Вернуть удалось не всё: что осталось и почему.
pub struct Stuck {
	pub undo: Box<Undo>,
	pub reason: String,
}

/// Ставит лаунчер. При любой ошибке сразу возвращает всё как было.
/// `pending` — остаток прошлого неудачного отката, он доделывается первым.
pub fn install(
	system: &dyn System,
	dir: &Path,
	files: &Files,
	shortcuts: Shortcuts,
	pending: Option<Box<Undo>>,
	on: &mut dyn FnMut(Stage),
) -> Result<Box<Undo>, Failed> {
	if let Some(mut undo) = pending
		&& let Err(reason) = undo.rollback(system)
	{
		return Err(Failed {
			error: InstallError::Io(reason.clone()),
			stuck: Some(Stuck { undo, reason }),
		});
	}
	let mut undo = Box::new(Undo {
		dir: dir.to_path_buf(),
		..Undo::default()
	});
	match apply(system, dir, files, shortcuts, &mut undo, on) {
		Ok(()) => Ok(undo),
		Err(error) => {
			let stuck = undo
				.rollback(system)
				.err()
				.map(|reason| Stuck { undo, reason });
			Err(Failed { error, stuck })
		}
	}
}

fn apply(
	system: &dyn System,
	dir: &Path,
	files: &Files,
	shortcuts: Shortcuts,
	undo: &mut Undo,
	on: &mut dyn FnMut(Stage),
) -> Result<(), InstallError> {
	recover(system, dir, false).map_err(|e| io_err("прежняя версия", dir, e))?;
	// Реестр запоминаем до изменений: не прочитался — ничего и не начинаем.
	let mut keys = Vec::new();
	for key in [sys::UNINSTALL_KEY, sys::PRODUCT_KEY, sys::PUBLISHER_KEY] {
		keys.push((key, system.reg_read(key).map_err(InstallError::System)?));
	}
	undo.dirs = dir
		.ancestors()
		.take_while(|d| !d.exists())
		.map(Path::to_path_buf)
		.collect();
	install_files(dir, files, undo, on)?;

	on(Stage::Phase(1));
	let target = dir.join(EXE);
	let wanted = [shortcuts.desktop, shortcuts.start_menu];
	for (link, _) in system
		.links()
		.into_iter()
		.zip(wanted)
		.filter(|(_, want)| *want)
	{
		let Some(link) = link else {
			continue;
		};
		let saved = match fs::read(&link) {
			Ok(data) => Some(data),
			Err(e) if e.kind() == io::ErrorKind::NotFound => None,
			// Прежний ярлык не прочитать, значит, и не вернуть: не трогаем его.
			Err(_) => continue,
		};
		undo.links.push((link.clone(), saved));
		system
			.create_link(&link, &target)
			.map_err(InstallError::System)?;
	}

	on(Stage::Phase(2));
	undo.keys = keys;
	apply_registry(system, dir, undo.creates_dir()).map_err(InstallError::System)
}

/// Кладёт файлы рядом как `.new`, затем меняет местами: прежние становятся `.old`.
fn install_files(
	dir: &Path,
	files: &Files,
	undo: &mut Undo,
	on: &mut dyn FnMut(Stage),
) -> Result<(), InstallError> {
	fs::create_dir_all(dir).map_err(|e| io_err("папка", dir, e))?;
	let items = [(EXE, files.launcher), (UNINSTALL_EXE, files.uninstaller)];
	let total: usize = items.iter().map(|(_, d)| d.len()).sum::<usize>().max(1);
	let mut done = 0usize;
	for (name, data) in items {
		let new = with_suffix(&dir.join(name), NEW);
		let mut write = || -> io::Result<()> {
			let mut f = fs::File::create(&new)?;
			for chunk in data.chunks(256 * 1024) {
				f.write_all(chunk)?;
				done += chunk.len();
				on(Stage::Copy(done as f32 / total as f32 * 0.9));
			}
			f.sync_all()
		};
		write().map_err(|e| io_err("запись", &new, e))?;
	}
	// Лишние копии откладываем, а не стираем, пока новая версия не принята.
	for (name, _) in items {
		let old = with_suffix(&dir.join(name), OLD);
		if old.exists() {
			let stale = with_suffix(&dir.join(name), STALE);
			patient(|| fs::rename(&old, &stale)).map_err(|e| io_err("замена", &old, e))?;
			undo.stale.push(name);
		}
	}
	let pending = dir.join(PENDING);
	undo.marked = true;
	fs::write(&pending, VERSION).map_err(|e| io_err("запись", &pending, e))?;
	for (name, _) in items {
		let target = dir.join(name);
		let new = with_suffix(&target, NEW);
		let old = with_suffix(&target, OLD);
		let had = target.exists();
		if had {
			patient(|| fs::rename(&target, &old)).map_err(|e| io_err("замена", &target, e))?;
		}
		undo.files.push((name, had));
		fs::rename(&new, &target).map_err(|e| io_err("замена", &target, e))?;
	}
	on(Stage::Copy(1.0));
	Ok(())
}

fn delete_on_reboot(path: &Path) {
	use windows::Win32::Storage::FileSystem::{MOVEFILE_DELAY_UNTIL_REBOOT, MoveFileExW};
	let w = windows::core::HSTRING::from(path.as_os_str());
	unsafe {
		let _ = MoveFileExW(&w, None, MOVEFILE_DELAY_UNTIL_REBOOT);
	}
}

/// Ярлыки, которые надо создать.
#[derive(Clone, Copy, Debug)]
pub struct Shortcuts {
	pub desktop: bool,
	pub start_menu: bool,
}

/// Какие ярлыки уже есть (при обновлении ставим те же).
pub fn current_shortcuts(system: &dyn System) -> Shortcuts {
	let [desktop, start_menu] = system.links().map(|l| l.is_some_and(|p| p.exists()));
	Shortcuts {
		desktop,
		start_menu,
	}
}

/// Запись в «Установленных приложениях» — тот же ключ, что у NSIS Tauri.
fn apply_registry(system: &dyn System, dir: &Path, created: bool) -> Result<(), String> {
	let exe = dir.join(EXE);
	let uninstall = dir.join(UNINSTALL_EXE);
	let size_kb = fs::metadata(&exe).map(|m| m.len() / 1024).unwrap_or(0)
		+ fs::metadata(&uninstall)
			.map(|m| m.len() / 1024)
			.unwrap_or(0);
	let icon = format!("\"{}\"", exe.display());
	let location = format!("\"{}\"", dir.display());
	let un = format!("\"{}\" --uninstall", uninstall.display());
	let quiet = format!("\"{}\" --uninstall --quiet", uninstall.display());
	system.reg_write(
		sys::UNINSTALL_KEY,
		&[
			("DisplayName", RegValue::Str(sys::PRODUCT)),
			("DisplayIcon", RegValue::Str(&icon)),
			("DisplayVersion", RegValue::Str(VERSION)),
			("Publisher", RegValue::Str(sys::PUBLISHER)),
			("InstallLocation", RegValue::Str(&location)),
			("UninstallString", RegValue::Str(&un)),
			("QuietUninstallString", RegValue::Str(&quiet)),
			("MainBinaryName", RegValue::Str(EXE)),
			("URLInfoAbout", RegValue::Str(sys::HOMEPAGE)),
			("HelpLink", RegValue::Str(sys::HOMEPAGE)),
			("NoModify", RegValue::Dword(1)),
			("NoRepair", RegValue::Dword(1)),
			("EstimatedSize", RegValue::Dword(size_kb as u32)),
		],
	)?;
	if created {
		system.reg_write(
			sys::UNINSTALL_KEY,
			&[(sys::CREATED_DIR_VALUE, RegValue::Dword(1))],
		)?;
	}
	let dir_s = dir.display().to_string();
	system.reg_write(sys::PRODUCT_KEY, &[("", RegValue::Str(&dir_s))])
}

/// Удаляет программу. Ярлыки и запись в «Установленных приложениях» убираются последними:
/// если файл занят, удаление можно повторить оттуда же.
/// `remove_dir` — убрать и опустевшую папку (только если её создал наш установщик).
pub fn uninstall(
	system: &dyn System,
	dir: &Path,
	keep_running_self: Option<&Path>,
	remove_dir: bool,
) -> Result<(), String> {
	remove_files(dir, keep_running_self)?;
	let target = dir.join(EXE);
	for link in system.links().into_iter().flatten() {
		if link.exists() && system.link_is_ours(&link, &target) {
			let _ = fs::remove_file(&link);
		}
	}
	system.reg_delete(sys::UNINSTALL_KEY);
	system.reg_delete(sys::PRODUCT_KEY);
	if remove_dir {
		let _ = fs::remove_dir(dir);
	}
	Ok(())
}

/// Файлы программы, чужие в папке остаются. Сначала лаунчер: пока он занят, `uninstall.exe`
/// нужен для повтора.
fn remove_files(dir: &Path, keep_running_self: Option<&Path>) -> Result<(), String> {
	let mut names = vec![PathBuf::from(EXE), PathBuf::from(PENDING)];
	for name in [EXE, UNINSTALL_EXE] {
		names.extend([OLD, NEW, STALE].map(|s| with_suffix(Path::new(name), s)));
	}
	names.push(PathBuf::from(UNINSTALL_EXE));
	for path in names.iter().map(|n| dir.join(n)) {
		if keep_running_self.is_some_and(|s| s == path) {
			continue;
		}
		patient(|| remove_if_exists(&path)).map_err(|e| format!("{}: {e}", path.display()))?;
	}
	Ok(())
}

/// Удаляет папку данных: сначала переименование, чтобы прерванное удаление не оставило
/// полусломанные данные под прежним именем.
pub fn remove_data_dir(dir: &Path) -> Result<(), String> {
	if !dir.exists() {
		return Ok(());
	}
	let stamp = std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map(|d| d.as_secs())
		.unwrap_or(0);
	let doomed = with_suffix(dir, &format!(".deleting-{stamp}"));
	fs::rename(dir, &doomed).map_err(|e| format!("{}: {e}", dir.display()))?;
	fs::remove_dir_all(&doomed).map_err(|e| format!("{}: {e}", doomed.display()))
}

/// Размер папки (для флажка «и мои данные»).
pub fn dir_size(dir: &Path) -> u64 {
	let mut total = 0u64;
	let mut stack = vec![dir.to_path_buf()];
	while let Some(d) = stack.pop() {
		let Ok(entries) = fs::read_dir(&d) else {
			continue;
		};
		for e in entries.flatten() {
			let Ok(meta) = e.metadata() else {
				continue;
			};
			if meta.is_dir() && !meta.file_type().is_symlink() {
				stack.push(e.path());
			} else {
				total += meta.len();
			}
		}
	}
	total
}

#[cfg(test)]
pub mod tests {
	use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};

	use super::*;

	fn files<'a>(a: &'a [u8], b: &'a [u8]) -> Files<'a> {
		Files {
			launcher: a,
			uninstaller: b,
		}
	}

	type State = (Vec<(PathBuf, Vec<u8>)>, Vec<Option<RegKey>>);

	/// Папка теста со своим реестром (отдельный файл, не реестр пользователя) и своими ярлыками.
	pub struct Pc {
		pub root: PathBuf,
		reg: sys::Registry,
		/// На какой записи в реестр отказать (отсчёт с нуля).
		fail_write: Option<usize>,
		writes: AtomicUsize,
		fail_link: bool,
		pub fail_restore: AtomicBool,
	}

	impl Pc {
		pub fn new(name: &str) -> Pc {
			use windows::Win32::System::Registry::{
				HKEY, KEY_ALL_ACCESS, REG_PROCESS_APPKEY, RegLoadAppKeyW,
			};
			let root = std::env::temp_dir().join(format!("ll-tx-{name}-{}", std::process::id()));
			let _ = fs::remove_dir_all(&root);
			fs::create_dir_all(root.join("links")).unwrap();
			let mut h = HKEY::default();
			let hive = windows::core::HSTRING::from(root.join("reg.dat").as_os_str());
			unsafe { RegLoadAppKeyW(&hive, &mut h, KEY_ALL_ACCESS.0, REG_PROCESS_APPKEY, None) }
				.ok()
				.unwrap();
			Pc {
				root,
				reg: sys::Registry(h.0 as isize),
				fail_write: None,
				writes: AtomicUsize::new(0),
				fail_link: false,
				fail_restore: AtomicBool::new(false),
			}
		}

		pub fn dir(&self) -> PathBuf {
			self.root.join("Programs").join("LeeLauncher")
		}

		pub fn install(
			&self,
			version: &str,
			pending: Option<Box<Undo>>,
		) -> Result<Box<Undo>, Failed> {
			let both = Shortcuts {
				desktop: true,
				start_menu: true,
			};
			let v = version.as_bytes();
			install(self, &self.dir(), &files(v, v), both, pending, &mut |_| {})
		}

		pub fn exe(&self) -> Vec<u8> {
			fs::read(self.dir().join(EXE)).unwrap()
		}

		/// Всё, что установка может изменить: файлы и ключи реестра.
		pub fn state(&self) -> State {
			let mut out = Vec::new();
			let mut stack = vec![self.root.clone()];
			while let Some(d) = stack.pop() {
				for e in fs::read_dir(d).unwrap().flatten() {
					let p = e.path();
					if p.is_dir() {
						out.push((p.clone(), Vec::new()));
						stack.push(p);
					} else if !e.file_name().to_string_lossy().starts_with("reg.dat") {
						out.push((p.clone(), fs::read(&p).unwrap()));
					}
				}
			}
			out.sort();
			let keys = [sys::UNINSTALL_KEY, sys::PRODUCT_KEY, sys::PUBLISHER_KEY]
				.map(|k| self.reg.read(k).unwrap());
			(out, keys.to_vec())
		}

		/// Прежняя установка со своими ярлыком, записью и данными игрока рядом.
		pub fn with_old(self) -> Pc {
			self.install("v1", None).ok().unwrap().commit();
			self.reg
				.write(
					sys::UNINSTALL_KEY,
					&[
						("DisplayVersion", RegValue::Str("0.0.1")),
						("Foreign", RegValue::Dword(7)),
					],
				)
				.unwrap();
			fs::write(self.root.join("links").join("desktop.lnk"), b"old link").unwrap();
			fs::remove_file(self.root.join("links").join("start.lnk")).unwrap();
			fs::create_dir_all(self.root.join("data")).unwrap();
			fs::write(self.root.join("data").join("world"), b"mine").unwrap();
			self.writes.store(0, Relaxed);
			self
		}
	}

	impl Drop for Pc {
		fn drop(&mut self) {
			use windows::Win32::System::Registry::{HKEY, RegCloseKey};
			unsafe {
				let _ = RegCloseKey(HKEY(self.reg.0 as *mut _));
			}
			let _ = fs::remove_dir_all(&self.root);
		}
	}

	impl System for Pc {
		fn link_is_ours(&self, link: &Path, target: &Path) -> bool {
			fs::read(link).is_ok_and(|d| d == target.to_string_lossy().as_bytes())
		}

		/// Вместо программ в тестах файлы, где записан только номер.
		fn file_version(&self, file: &Path) -> Option<String> {
			fs::read_to_string(file).ok()
		}

		fn reg_delete(&self, key: &str) {
			self.reg.delete(key);
		}

		fn links(&self) -> [Option<PathBuf>; 2] {
			["desktop.lnk", "start.lnk"].map(|n| Some(self.root.join("links").join(n)))
		}

		fn create_link(&self, link: &Path, target: &Path) -> Result<(), String> {
			if self.fail_link && link.ends_with("start.lnk") {
				return Err("link".into());
			}
			fs::write(link, target.to_string_lossy().as_bytes()).map_err(|e| e.to_string())
		}

		fn reg_read(&self, key: &str) -> Result<Option<RegKey>, String> {
			self.reg.read(key)
		}

		fn reg_write(&self, key: &str, values: &[(&str, RegValue)]) -> Result<(), String> {
			if self.fail_write == Some(self.writes.fetch_add(1, Relaxed)) {
				// Часть значений успела записаться.
				self.reg.write(key, &values[..values.len() / 2])?;
				return Err("registry".into());
			}
			self.reg.write(key, values)
		}

		fn reg_restore(&self, key: &str, saved: Option<&RegKey>) -> Result<(), String> {
			if self.fail_restore.load(Relaxed) {
				return Err("restore".into());
			}
			self.reg.restore(key, saved)
		}
	}

	#[test]
	fn failed_system_step_leaves_no_trace_of_a_fresh_install() {
		for (n, write) in [Some(0), Some(1), Some(2), None].into_iter().enumerate() {
			let mut pc = Pc::new(&format!("fresh{n}"));
			pc.fail_write = write;
			pc.fail_link = write.is_none();
			let before = pc.state();
			let f = pc.install("v1", None).err().unwrap();
			assert!(matches!(f.error, InstallError::System(_)) && f.stuck.is_none());
			assert_eq!(pc.state(), before);
		}
	}

	#[test]
	fn failed_system_step_keeps_the_old_version() {
		for (n, write) in [Some(0), Some(1), None].into_iter().enumerate() {
			let mut pc = Pc::new(&format!("old{n}")).with_old();
			pc.fail_write = write;
			pc.fail_link = write.is_none();
			let before = pc.state();
			let f = pc.install("v2", None).err().unwrap();
			assert!(f.stuck.is_none());
			assert_eq!(pc.state(), before);
			// Повтор кладёт файлы заново.
			pc.fail_write = None;
			pc.fail_link = false;
			let mut undo = pc.install("v2", None).ok().unwrap();
			assert_eq!(fs::read(pc.dir().join(EXE)).unwrap(), b"v2");
			// Отмена или неудачный пробный запуск; второй откат ничего не меняет.
			undo.rollback(&pc).unwrap();
			assert_eq!(pc.state(), before);
			undo.rollback(&pc).unwrap();
			assert_eq!(pc.state(), before);
		}
	}

	/// Файл держит другая программа.
	fn lock(path: &Path) -> fs::File {
		use std::os::windows::fs::OpenOptionsExt;
		fs::OpenOptions::new()
			.read(true)
			.share_mode(1)
			.open(path)
			.unwrap()
	}

	#[test]
	fn stuck_rollback_is_finished_later() {
		let pc = Pc::new("stuck").with_old();
		let before = pc.state();
		let mut undo = pc.install("v2", None).ok().unwrap();
		let locked = lock(&pc.dir().join(EXE));
		pc.fail_restore.store(true, Relaxed);
		let reason = undo.rollback(&pc).unwrap_err();
		assert!(reason.contains(EXE) && reason.contains("restore"));
		// Программа не пропала, прежняя копия цела, данные игрока на месте.
		assert_eq!(fs::read(pc.dir().join(EXE)).unwrap(), b"v2");
		assert_eq!(
			fs::read(pc.dir().join("LeeLauncher.exe.old")).unwrap(),
			b"v1"
		);
		assert_eq!(
			fs::read(pc.root.join("data").join("world")).unwrap(),
			b"mine"
		);
		// Пока не вернули прежнее, новая установка не начинается.
		let stuck = pc.install("v3", Some(undo)).err().unwrap().stuck.unwrap();
		drop(locked);
		pc.fail_restore.store(false, Relaxed);
		let mut undo = pc.install("v3", Some(stuck.undo)).ok().unwrap();
		assert_eq!(fs::read(pc.dir().join(EXE)).unwrap(), b"v3");
		undo.rollback(&pc).unwrap();
		assert_eq!(pc.state(), before);
	}

	#[test]
	fn commit_and_removal() {
		let pc = Pc::new("commit").with_old();
		let dir = pc.dir();
		let created = |pc: &Pc| {
			let key = pc.reg.read(sys::UNINSTALL_KEY).unwrap().unwrap();
			key.iter().any(|(n, ..)| *n == sys::CREATED_DIR_VALUE)
		};
		assert!(created(&pc));
		pc.install("v2", None).ok().unwrap().commit();
		assert!(created(&pc));
		assert!(!dir.join("LeeLauncher.exe.old").exists());
		assert!(!dir.join("uninstall.exe.old").exists());
		assert!(!dir.join(PENDING).exists());
		fs::write(dir.join("notes.txt"), b"mine").unwrap();
		uninstall(&pc, &dir, None, true).unwrap();
		assert!(!dir.join(EXE).exists() && !dir.join(UNINSTALL_EXE).exists());
		assert!(dir.join("notes.txt").exists());
		assert!(pc.reg.read(sys::UNINSTALL_KEY).unwrap().is_none());
		assert!(pc.links().iter().flatten().all(|l| !l.exists()));
		fs::remove_file(dir.join("notes.txt")).unwrap();
		// Папку, которую создавали не мы, оставляем даже пустой.
		uninstall(&pc, &dir, None, false).unwrap();
		assert!(dir.exists());
		uninstall(&pc, &dir, None, true).unwrap();
		assert!(!dir.exists());
	}

	#[test]
	fn busy_program_keeps_its_entry_and_uninstaller() {
		let pc = Pc::new("busy").with_old();
		let before = pc.state();
		let locked = lock(&pc.dir().join(EXE));
		assert!(uninstall(&pc, &pc.dir(), None, true).is_err());
		assert_eq!(pc.state(), before);
		drop(locked);
		uninstall(&pc, &pc.dir(), None, true).unwrap();
		assert!(!pc.dir().exists());
		assert!(pc.reg.read(sys::UNINSTALL_KEY).unwrap().is_none());
	}

	fn old(pc: &Pc, name: &str) -> PathBuf {
		with_suffix(&pc.dir().join(name), OLD)
	}

	#[test]
	fn interrupted_install_returns_the_working_version() {
		let pc = Pc::new("crash").with_old();
		// Процесс убили после замены файлов, до пробного запуска.
		drop(pc.install("v2", None).ok().unwrap());
		assert_eq!(pc.exe(), b"v2");
		let mut undo = pc.install("v3", None).ok().unwrap();
		assert_eq!(fs::read(old(&pc, EXE)).unwrap(), b"v1");
		undo.rollback(&pc).unwrap();
		assert_eq!(pc.exe(), b"v1");
		assert!(!old(&pc, EXE).exists() && !pc.dir().join(PENDING).exists());
	}

	fn shown_version(pc: &Pc) -> Option<String> {
		let key = pc.reg.read(sys::UNINSTALL_KEY).unwrap().unwrap();
		sys::reg_text(&key, "DisplayVersion")
	}

	#[test]
	fn version_in_installed_apps_follows_the_program() {
		let pc = Pc::new("version").with_old();
		drop(pc.install("v2", None).ok().unwrap());
		assert_eq!(shown_version(&pc).as_deref(), Some(VERSION));
		recover(&pc, &pc.dir(), false).unwrap();
		assert_eq!(shown_version(&pc).as_deref(), Some("v1"));
		// Запись о другой папке не наша.
		drop(pc.install("v2", None).ok().unwrap());
		let other = [("InstallLocation", RegValue::Str(r"C:\other"))];
		pc.reg.write(sys::UNINSTALL_KEY, &other).unwrap();
		recover(&pc, &pc.dir(), false).unwrap();
		assert_eq!(shown_version(&pc).as_deref(), Some(VERSION));
	}

	#[test]
	fn failed_recovery_keeps_the_mark() {
		let pc = Pc::new("mark").with_old();
		drop(pc.install("v2", None).ok().unwrap());
		let locked = lock(&old(&pc, EXE));
		for _ in 0..2 {
			assert!(pc.install("v3", None).is_err());
			assert!(pc.dir().join(PENDING).exists());
			assert_eq!(fs::read(old(&pc, EXE)).unwrap(), b"v1");
		}
		drop(locked);
		pc.install("v3", None).ok().unwrap().rollback(&pc).unwrap();
		assert_eq!(pc.exe(), b"v1");
	}

	#[test]
	fn leftover_copy_returns_only_after_the_mark_is_gone() {
		let pc = Pc::new("order").with_old();
		fs::write(old(&pc, EXE), b"v0").unwrap();
		let stale = with_suffix(&pc.dir().join(EXE), STALE);
		let mark = pc.dir().join(PENDING);

		// Оборвана установка, отметку не дают снять.
		drop(pc.install("v2", None).ok().unwrap());
		let locked = lock(&mark);
		assert!(recover(&pc, &pc.dir(), false).is_err());
		assert_eq!(pc.exe(), b"v1");
		assert!(!old(&pc, EXE).exists() && stale.exists());
		drop(locked);
		recover(&pc, &pc.dir(), false).unwrap();
		assert_eq!(pc.exe(), b"v1");
		assert_eq!(fs::read(old(&pc, EXE)).unwrap(), b"v0");

		// То же при откате: он сообщает об этом и доделывается позже.
		let mut undo = pc.install("v2", None).ok().unwrap();
		let locked = lock(&mark);
		assert!(undo.rollback(&pc).unwrap_err().contains(PENDING));
		assert_eq!(pc.exe(), b"v1");
		assert!(!old(&pc, EXE).exists() && stale.exists());
		drop(locked);
		undo.rollback(&pc).unwrap();
		assert_eq!(fs::read(old(&pc, EXE)).unwrap(), b"v0");
		assert!(!mark.exists() && !stale.exists());
	}

	#[test]
	fn used_version_is_not_rolled_back() {
		let pc = Pc::new("used").with_old();
		let mut undo = pc.install("v2", None).ok().unwrap();
		assert!(!undo.accepted());
		// Так делает лаунчер, когда нормально открылся.
		fs::remove_file(pc.dir().join(PENDING)).unwrap();
		assert!(undo.accepted());
		let after = pc.reg.read(sys::UNINSTALL_KEY).unwrap();
		undo.rollback(&pc).unwrap();
		undo.rollback(&pc).unwrap();
		assert_eq!(pc.exe(), b"v2");
		assert_eq!(pc.reg.read(sys::UNINSTALL_KEY).unwrap(), after);
		assert!(!old(&pc, EXE).exists());
		// И следующая установка считает рабочей её.
		pc.install("v3", None).ok().unwrap().rollback(&pc).unwrap();
		assert_eq!(pc.exe(), b"v2");
	}

	#[test]
	fn missing_program_is_returned_at_start() {
		let pc = Pc::new("missing").with_old();
		let dir = pc.dir();
		fs::rename(dir.join(EXE), old(&pc, EXE)).unwrap();
		fs::write(dir.join(PENDING), b"").unwrap();
		recover(&pc, &dir, true).unwrap();
		assert_eq!(pc.exe(), b"v1");
		// Непринятую версию при простом запуске установщика не трогаем.
		drop(pc.install("v2", None).ok().unwrap());
		recover(&pc, &dir, true).unwrap();
		assert_eq!(pc.exe(), b"v2");
	}

	#[test]
	fn leftover_copy_waits_until_the_new_version_is_accepted() {
		let pc = Pc::new("stale").with_old();
		// Принятая версия — v1, старую копию тогда не дали удалить.
		fs::write(old(&pc, EXE), b"v0").unwrap();
		let before = pc.state();
		let mut undo = pc.install("v2", None).ok().unwrap();
		assert_eq!(fs::read(old(&pc, EXE)).unwrap(), b"v1");
		undo.rollback(&pc).unwrap();
		assert_eq!(pc.state(), before);
		pc.install("v2", None).ok().unwrap().commit();
		assert_eq!(pc.exe(), b"v2");
		assert!(!old(&pc, EXE).exists());
		assert!(!with_suffix(&pc.dir().join(EXE), STALE).exists());
	}

	#[test]
	fn two_installers_do_not_lose_the_old_version() {
		let pc = Pc::new("two").with_old();
		let mut a = pc.install("v2", None).ok().unwrap();
		let mut b = pc.install("v3", None).ok().unwrap();
		b.rollback(&pc).unwrap();
		let _ = a.rollback(&pc);
		assert_eq!(pc.exe(), b"v1");
	}

	#[test]
	fn placement_rules() {
		let tmp = std::env::temp_dir().join(format!("ll-place-{}", std::process::id()));
		let _ = fs::remove_dir_all(&tmp);
		let data = vec![
			tmp.join("Roaming").join("LeeLauncher"),
			tmp.join("Local").join("LeeLauncher"),
		];
		let protected = vec![tmp.join("Program Files")];
		assert_eq!(
			place(Path::new("C:\\"), &data, &protected),
			Placement::DriveRoot
		);
		assert_eq!(place(&data[1], &data, &protected), Placement::DataFolder);
		assert_eq!(
			place(&data[0].join("x"), &data, &protected),
			Placement::DataFolder
		);
		assert_eq!(
			place(&tmp.join("Program Files").join("A"), &data, &protected),
			Placement::NeedsAdmin
		);
		// Чужая непустая папка — внутрь неё в «LeeLauncher».
		let other = tmp.join("Games");
		fs::create_dir_all(&other).unwrap();
		fs::write(other.join("x.txt"), b"x").unwrap();
		assert_eq!(
			place(&other, &data, &protected),
			Placement::Ok(other.join("LeeLauncher"))
		);
		let empty = tmp.join("Empty");
		fs::create_dir_all(&empty).unwrap();
		assert_eq!(
			place(&empty, &data, &protected),
			Placement::Ok(empty.clone())
		);
		let _ = fs::remove_dir_all(&tmp);
	}

	/// Собран с `LEELAUNCHER_PAYLOAD` — распакованный лаунчер совпадает с исходным файлом.
	#[test]
	fn payload_roundtrip() {
		let Some(path) = option_env!("LEELAUNCHER_PAYLOAD") else {
			return;
		};
		assert_eq!(payload().unwrap(), fs::read(path).unwrap());
	}

	#[test]
	fn compares_versions() {
		assert!(version_key("0.10.0") > version_key("0.9.9"));
		assert_eq!(version_key("v1.2.3-beta.1"), (1, 2, 3));
		assert_eq!(version_key(""), (0, 0, 0));
	}

	#[test]
	fn data_dir_removed_via_rename() {
		let tmp = std::env::temp_dir().join(format!("ll-data-{}", std::process::id()));
		let _ = fs::remove_dir_all(&tmp);
		fs::create_dir_all(tmp.join("a").join("b")).unwrap();
		fs::write(tmp.join("a").join("b").join("f"), vec![0u8; 1000]).unwrap();
		assert_eq!(dir_size(&tmp), 1000);
		remove_data_dir(&tmp).unwrap();
		assert!(!tmp.exists());
		assert!(remove_data_dir(&tmp).is_ok());
	}
}
