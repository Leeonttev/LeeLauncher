//! Удаление файлов пользователя (миры, скриншоты, моды) в корзину ОС, чтобы удаление можно было отменить.

use std::io;
use std::path::{Path, PathBuf};

use crate::content::installed::io_error;
use crate::error::{AppError, ErrorCode};

/// Для файлов, которые лаунчер заменяет сам: в корзину без окон, а если она недоступна —
/// насовсем. Когда удаляет человек — [`remove_files`].
pub fn delete(path: &Path) -> io::Result<()> {
	if !path.exists() {
		return Err(io::Error::new(
			io::ErrorKind::NotFound,
			format!("{}: нет такого файла", path.display()),
		));
	}
	// Такой длинный путь корзина не принимает вовсе.
	if cfg!(windows) && path.is_file() && path_len(&std::path::absolute(path)?) > MAX_PATH_LEN {
		return std::fs::remove_file(path);
	}
	platform_delete(path, true)
}

/// Удаляет файлы по просьбе человека: `recycle` — в корзину, `permanent` — мимо неё. Сначала
/// проверяются все: не поместятся или какой-то занят — ни один не тронут. Пропавшие пропускаются.
/// Удаляются по одному, прямо со своих мест, чтобы корзина вернула их туда же, поэтому при поздней
/// ошибке часть уже удалена.
pub fn remove_files(
	paths: &[PathBuf],
	permanent: bool,
	room: Room,
	recycle: impl Fn(&Path) -> io::Result<()>,
) -> Result<(), AppError> {
	let there = |path: &&PathBuf| !matches!(path.try_exists(), Ok(false));
	let paths: Vec<&PathBuf> = paths.iter().filter(there).collect();
	if !permanent {
		check_all(&paths, room)?;
	}
	for path in &paths {
		check_not_locked(path).map_err(|err| io_error(path, &err))?;
	}
	let mut first_error = None;
	for path in paths.into_iter().filter(there) {
		let deleted = if permanent {
			std::fs::remove_file(path)
		} else {
			recycle(path)
		};
		if let Err(err) = deleted {
			log::warn!("не удалось удалить {}: {err}", path.display());
			first_error.get_or_insert_with(|| io_error(path, &err));
		}
	}
	first_error.map_or(Ok(()), Err)
}

/// Длиннее этого (без завершающего нуля) путь в корзину не уходит: Windows стирает его.
pub const MAX_PATH_LEN: usize = 259;

/// Почему файл или папка не уйдёт в корзину, а сотрётся.
/// Все причины различает только Windows.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoRoom {
	NoBin,
	TooLarge,
	PathTooLong,
	Unknown,
}

impl NoRoom {
	pub fn code(self) -> &'static str {
		match self {
			Self::NoBin => "no_bin",
			Self::TooLarge => "too_large",
			Self::PathTooLong => "path_too_long",
			Self::Unknown => "unknown",
		}
	}
}

impl From<NoRoom> for AppError {
	fn from(why: NoRoom) -> Self {
		log::info!("в корзину не поместится: {}", why.code());
		Self::coded(ErrorCode::TrashUnavailable, why.code())
	}
}

/// Поместится ли в корзину тома, где лежит файл или папка, столько байтов.
pub type Room = fn(&Path, u64) -> Result<(), NoRoom>;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Folder {
	/// С округлением файлов до 4 КБ.
	pub bytes: u64,
	/// Самый длинный путь внутри папки, от неё.
	pub longest: usize,
}

/// Длина в знаках UTF-16, как считает Windows.
pub fn path_len(path: &Path) -> usize {
	path.to_string_lossy().encode_utf16().count()
}

fn on_disk(size: u64) -> u64 {
	size.div_ceil(4096).saturating_mul(4096)
}

/// Файл или папка. Не заходит по ссылкам внутри. Что-то не прочиталось — ошибка: размер неизвестен.
pub fn measure(path: &Path) -> io::Result<Folder> {
	let mut folder = Folder::default();
	let top = std::fs::metadata(path)?;
	if !top.is_dir() {
		folder.bytes = on_disk(top.len());
		return Ok(folder);
	}
	let mut stack = vec![(path.to_path_buf(), 0)];
	while let Some((dir, len)) = stack.pop() {
		for entry in std::fs::read_dir(&dir)? {
			let entry = entry?;
			let len = len + usize::from(len > 0) + path_len(Path::new(&entry.file_name()));
			folder.longest = folder.longest.max(len);
			let kind = entry.file_type()?;
			if kind.is_dir() {
				stack.push((entry.path(), len));
			} else if kind.is_file() {
				let size = entry.metadata()?.len();
				folder.bytes = folder.bytes.saturating_add(on_disk(size));
			}
		}
	}
	Ok(folder)
}

/// Уйдёт ли файл или папка в корзину под своим именем. Ничего не меняет.
pub fn check(path: &Path, room: Room) -> Result<(), NoRoom> {
	check_all(&[path], room)
}

/// [`check`] для всех вместе: переполненная корзина вытесняет то, что легло в неё первым.
fn check_all(paths: &[impl AsRef<Path>], room: Room) -> Result<(), NoRoom> {
	let mut bytes = 0u64;
	let mut all = Vec::with_capacity(paths.len());
	for path in paths {
		let absolute = std::path::absolute(path).map_err(|_| NoRoom::Unknown)?;
		let found = measure(&absolute).map_err(|_| NoRoom::Unknown)?;
		let inside = usize::from(found.longest > 0) + found.longest;
		if cfg!(windows) && path_len(&absolute) + inside > MAX_PATH_LEN {
			return Err(NoRoom::PathTooLong);
		}
		bytes = bytes.saturating_add(found.bytes);
		all.push(absolute);
	}
	all.iter().try_for_each(|path| room(path, bytes))
}

/// Только в корзину: если Windows стёрла бы файл или папку насовсем — ошибка, всё на месте.
pub fn recycle(path: &Path) -> io::Result<()> {
	check(path, room)
		.map_err(|why| io::Error::other(format!("{}: {}", path.display(), why.code())))?;
	platform_delete(path, false)
}

#[cfg(any(windows, test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Hive {
	User,
	Machine,
}

#[cfg(any(windows, test))]
#[derive(Debug, Clone)]
struct Volume {
	/// Несъёмный диск этого компьютера.
	fixed: bool,
	/// `{…}` из имени тома.
	guid: Option<String>,
	total: u64,
}

#[cfg(any(windows, test))]
const POLICIES: &str = r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer";
#[cfg(any(windows, test))]
const BIT_BUCKET: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume";

/// `read` — число из реестра: раздел, ключ, имя.
#[cfg(any(windows, test))]
fn room_on(
	volume: &Volume,
	bytes: u64,
	read: impl Fn(Hive, &str, &str) -> io::Result<Option<u32>>,
) -> Result<(), NoRoom> {
	if !volume.fixed {
		return Err(NoRoom::NoBin);
	}
	let guid = volume.guid.as_deref().ok_or(NoRoom::Unknown)?;
	let read = |hive, key: &str, name| read(hive, key, name).map_err(|_| NoRoom::Unknown);
	let mut limit = u64::MAX;
	for hive in [Hive::User, Hive::Machine] {
		if read(hive, POLICIES, "NoRecycleFiles")?.is_some_and(|v| v != 0) {
			return Err(NoRoom::NoBin);
		}
		if let Some(percent) = read(hive, POLICIES, "RecycleBinSize")? {
			limit = limit.min(volume.total / 100 * u64::from(percent.min(100)));
		}
	}
	let key = format!(r"{BIT_BUCKET}\{guid}");
	if read(Hive::User, &key, "NukeOnDelete")?.is_some_and(|v| v != 0) {
		return Err(NoRoom::NoBin);
	}
	// Объём корзины в реестре — в мегабайтах.
	let max = read(Hive::User, &key, "MaxCapacity")?.ok_or(NoRoom::Unknown)?;
	if bytes > limit.min(u64::from(max) << 20) {
		return Err(NoRoom::TooLarge);
	}
	Ok(())
}

#[cfg(windows)]
pub fn room(path: &Path, bytes: u64) -> Result<(), NoRoom> {
	use winreg::RegKey;
	use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

	let absent = |err: io::Error| match err.kind() {
		io::ErrorKind::NotFound => Ok(None),
		_ => Err(err),
	};
	let volume = volume_of(path).ok_or(NoRoom::Unknown)?;
	room_on(&volume, bytes, |hive, key, name| {
		let root = RegKey::predef(match hive {
			Hive::User => HKEY_CURRENT_USER,
			Hive::Machine => HKEY_LOCAL_MACHINE,
		});
		match root.open_subkey(key) {
			Ok(key) => key.get_value::<u32, _>(name).map(Some).or_else(absent),
			Err(err) => absent(err),
		}
	})
}

#[cfg(windows)]
fn volume_of(path: &Path) -> Option<Volume> {
	use std::os::windows::ffi::OsStrExt;
	use windows_sys::Win32::Storage::FileSystem::{
		GetDiskFreeSpaceExW, GetDriveTypeW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW,
	};
	const DRIVE_FIXED: u32 = 3;

	let real = path.canonicalize().ok()?;
	let wide: Vec<u16> = real.as_os_str().encode_wide().chain(Some(0)).collect();
	let mut root = vec![0u16; wide.len().max(260) + 1];
	let len = u32::try_from(root.len()).ok()?;
	// SAFETY: строка с нулём в конце, длина буфера верна.
	if unsafe { GetVolumePathNameW(wide.as_ptr(), root.as_mut_ptr(), len) } == 0 {
		return None;
	}
	// SAFETY: `root` заканчивается нулём.
	let fixed = unsafe { GetDriveTypeW(root.as_ptr()) } == DRIVE_FIXED;
	let mut name = [0u16; 64];
	// SAFETY: 64 знака хватает для `\\?\Volume{GUID}\`, буфер живёт до конца вызова.
	let named = unsafe { GetVolumeNameForVolumeMountPointW(root.as_ptr(), name.as_mut_ptr(), 64) };
	let guid = (named != 0)
		.then(|| String::from_utf16_lossy(&name))
		.and_then(|name| Some(name[name.find('{')?..=name.find('}')?].to_owned()));
	let mut total = 0u64;
	// SAFETY: `root` заканчивается нулём, указатель на `total` валиден.
	unsafe {
		GetDiskFreeSpaceExW(
			root.as_ptr(),
			std::ptr::null_mut(),
			&mut total,
			std::ptr::null_mut(),
		)
	};
	Some(Volume { fixed, guid, total })
}

/// Корзина точно есть на томе домашней папки; про остальные заранее не узнать.
#[cfg(target_os = "macos")]
pub fn room(path: &Path, _bytes: u64) -> Result<(), NoRoom> {
	use std::os::unix::fs::MetadataExt;
	let device = |p: &Path| std::fs::metadata(p).ok().map(|m| m.dev());
	let home = dirs::home_dir().and_then(|h| device(&h));
	if home.is_some() && home == device(path) {
		Ok(())
	} else {
		Err(NoRoom::Unknown)
	}
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn room(_path: &Path, _bytes: u64) -> Result<(), NoRoom> {
	Err(NoRoom::NoBin)
}

/// Файл занят другим процессом (игрой) — ошибка с кодом Windows 32, чтобы её узнал `io_error`.
#[cfg(windows)]
pub fn check_not_locked(path: &Path) -> io::Result<()> {
	use std::os::windows::fs::OpenOptionsExt;
	if path.is_dir() {
		return Ok(());
	}
	match std::fs::OpenOptions::new()
		.read(true)
		.share_mode(0)
		.open(path)
	{
		Err(err) if matches!(err.raw_os_error(), Some(32 | 33)) => Err(err),
		_ => Ok(()),
	}
}

#[cfg(not(windows))]
pub fn check_not_locked(_path: &Path) -> io::Result<()> {
	Ok(())
}

/// `_erase` на Windows не нужен: стирание вместо корзины исключает [`room`]. Предупреждение
/// `FOF_WANTNUKEWARNING` — системное окно, поэтому второй проверкой не служит.
#[cfg(windows)]
fn platform_delete(path: &Path, _erase: bool) -> io::Result<()> {
	use std::os::windows::ffi::OsStrExt;
	use windows_sys::Win32::UI::Shell::{
		FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW,
		SHFileOperationW,
	};

	check_not_locked(path)?;
	let absolute = std::path::absolute(path)?;
	// Список путей для SHFileOperationW заканчивается двумя нулями.
	let mut from: Vec<u16> = absolute.as_os_str().encode_wide().collect();
	if from.starts_with(&[b'\\' as u16, b'\\' as u16, b'?' as u16, b'\\' as u16]) {
		from.drain(..4);
	}
	from.extend([0, 0]);
	let mut op = SHFILEOPSTRUCTW {
		hwnd: std::ptr::null_mut(),
		wFunc: FO_DELETE,
		pFrom: from.as_ptr(),
		pTo: std::ptr::null(),
		fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16,
		fAnyOperationsAborted: 0,
		hNameMappings: std::ptr::null_mut(),
		lpszProgressTitle: std::ptr::null(),
	};
	// SAFETY: структура заполнена, строка `from` живёт до конца вызова и заканчивается двумя нулями.
	let code = unsafe { SHFileOperationW(&mut op) };
	// SHFileOperationW часто отдаёт обычный код Win32 (32 — файл занят): пробрасываем его.
	if matches!(code, 32 | 33) {
		return Err(io::Error::from_raw_os_error(code));
	}
	if code != 0 || op.fAnyOperationsAborted != 0 {
		return Err(io::Error::other(format!(
			"{}: не удалось удалить в корзину (код {code:#x})",
			absolute.display()
		)));
	}
	if path.exists() {
		return Err(io::Error::other(format!(
			"{}: файл остался на месте",
			absolute.display()
		)));
	}
	Ok(())
}

/// `erase` — стереть, если у тома нет корзины. Корзина Finder через NSFileManager: без AppleScript и запросов на автоматизацию.
#[cfg(target_os = "macos")]
fn platform_delete(path: &Path, erase: bool) -> io::Result<()> {
	use objc2_foundation::{NSFileManager, NSString, NSURL};

	/// NSFeatureUnsupportedError: у тома нет корзины (сетевой диск, флешка без `.Trashes`).
	const NO_TRASH: isize = 3328;
	const NO_SUCH_FILE: [isize; 2] = [4, 260];
	const NO_PERMISSION: [isize; 2] = [257, 513];

	let absolute = std::path::absolute(path)?;
	let url = NSURL::fileURLWithPath(&NSString::from_str(&absolute.to_string_lossy()));
	let manager = NSFileManager::defaultManager();
	match manager.trashItemAtURL_resultingItemURL_error(&url, None) {
		Ok(()) => Ok(()),
		Err(err) if err.code() == NO_TRASH && erase => remove(path),
		Err(err) => {
			let kind = match err.code() {
				code if NO_SUCH_FILE.contains(&code) => io::ErrorKind::NotFound,
				code if NO_PERMISSION.contains(&code) => io::ErrorKind::PermissionDenied,
				_ => io::ErrorKind::Other,
			};
			Err(io::Error::new(
				kind,
				format!(
					"{}: не удалось удалить в корзину ({}, код {})",
					absolute.display(),
					err.localizedDescription(),
					err.code()
				),
			))
		}
	}
}

#[cfg(not(any(windows, target_os = "macos")))]
fn platform_delete(path: &Path, erase: bool) -> io::Result<()> {
	if !erase {
		return Err(io::Error::other("корзины нет"));
	}
	remove(path)
}

#[cfg(not(windows))]
fn remove(path: &Path) -> io::Result<()> {
	if path.is_dir() {
		std::fs::remove_dir_all(path)
	} else {
		std::fs::remove_file(path)
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const MB: u64 = 1 << 20;

	#[test]
	fn room_by_registry() {
		let volume = Volume {
			fixed: true,
			guid: Some("{aa}".into()),
			total: 1000 * MB,
		};
		let bucket = format!(r"{BIT_BUCKET}\{{aa}}");
		let ask = |volume: &Volume, bytes: u64, values: &[(Hive, &str, &str, u32)]| {
			room_on(volume, bytes, |hive, key, name| {
				Ok(values
					.iter()
					.find(|v| (v.0, v.1, v.2) == (hive, key, name))
					.map(|v| v.3))
			})
		};
		let size = (Hive::User, bucket.as_str(), "MaxCapacity", 100);
		assert_eq!(ask(&volume, 100 * MB, &[size]), Ok(()));
		assert_eq!(ask(&volume, 100 * MB + 1, &[size]), Err(NoRoom::TooLarge));
		// О корзине этого тома ничего не известно.
		assert_eq!(ask(&volume, 1, &[]), Err(NoRoom::Unknown));
		let nuke = (Hive::User, bucket.as_str(), "NukeOnDelete", 1);
		assert_eq!(ask(&volume, 1, &[size, nuke]), Err(NoRoom::NoBin));
		for hive in [Hive::User, Hive::Machine] {
			let off = (hive, POLICIES, "NoRecycleFiles", 1);
			assert_eq!(ask(&volume, 1, &[size, off]), Err(NoRoom::NoBin));
			let percent = (hive, POLICIES, "RecycleBinSize", 5);
			assert_eq!(ask(&volume, 50 * MB, &[size, percent]), Ok(()));
			assert_eq!(
				ask(&volume, 51 * MB, &[size, percent]),
				Err(NoRoom::TooLarge)
			);
		}
		let network = Volume {
			fixed: false,
			..volume.clone()
		};
		assert_eq!(ask(&network, 1, &[size]), Err(NoRoom::NoBin));
		let nameless = Volume {
			guid: None,
			..volume.clone()
		};
		assert_eq!(ask(&nameless, 1, &[size]), Err(NoRoom::Unknown));
		let denied = room_on(&volume, 1, |_, _, _| Err(io::Error::other("нет доступа")));
		assert_eq!(denied, Err(NoRoom::Unknown));
	}

	#[test]
	fn files_are_checked_before_removal() {
		let dir = tempfile::tempdir().unwrap();
		let files: Vec<PathBuf> = ["a", "b", "none"].map(|n| dir.path().join(n)).to_vec();
		let put = || {
			for file in &files[..2] {
				std::fs::write(file, [0; 100]).unwrap();
			}
		};
		let left = || files.iter().filter(|f| f.exists()).count();
		put();
		// По одному поместились бы, вместе — нет.
		let small: Room = |_, bytes| match bytes {
			..=4096 => Ok(()),
			_ => Err(NoRoom::TooLarge),
		};
		let err = remove_files(&files, false, small, |_| panic!("не помещается")).unwrap_err();
		assert_eq!(err.code, ErrorCode::TrashUnavailable);
		assert_eq!(err.details.as_deref(), Some("too_large"));
		assert_eq!(left(), 2);

		let fits: Room = |_, bytes| match bytes {
			8192 => Ok(()),
			_ => Err(NoRoom::Unknown),
		};
		remove_files(&files, false, fits, |path| std::fs::remove_file(path)).unwrap();
		assert_eq!(left(), 0);

		// С согласия корзину не спрашиваем.
		put();
		let none: Room = |_, _| panic!("корзина не нужна");
		remove_files(&files, true, none, |_| panic!("не в корзину")).unwrap();
		assert_eq!(left(), 0);
		remove_files(&files, false, |_, _| Err(NoRoom::NoBin), |_| Ok(())).unwrap();
	}

	#[cfg(windows)]
	#[test]
	fn locked_file_keeps_the_rest() {
		use std::os::windows::fs::OpenOptionsExt;
		let dir = tempfile::tempdir().unwrap();
		let files = [dir.path().join("a"), dir.path().join("b")];
		for file in &files {
			std::fs::write(file, b"x").unwrap();
		}
		let _lock = std::fs::OpenOptions::new()
			.read(true)
			.share_mode(0)
			.open(&files[1])
			.unwrap();
		for permanent in [false, true] {
			let err = remove_files(&files, permanent, |_, _| Ok(()), |_| panic!("занят"));
			assert_eq!(err.unwrap_err().code, ErrorCode::FileInUse);
			assert!(files.iter().all(|f| f.exists()));
		}
	}

	/// Замена файла лаунчером не падает там, где корзина не примет путь. В корзину ничего не кладёт.
	#[cfg(windows)]
	#[test]
	fn replaces_file_with_long_path() {
		let dir = tempfile::tempdir().unwrap();
		let deep = dir.path().join("d".repeat(120)).join("e".repeat(120));
		std::fs::create_dir_all(&deep).unwrap();
		let file = deep.join("f".repeat(60));
		std::fs::write(&file, b"x").unwrap();
		assert_eq!(check(&file, |_, _| Ok(())), Err(NoRoom::PathTooLong));
		delete(&file).unwrap();
		assert!(!file.exists());
	}

	#[test]
	fn folder_check() {
		let dir = tempfile::tempdir().unwrap();
		std::fs::write(dir.path().join("a"), [0; 5000]).unwrap();
		let exact: Room = |_, bytes| match bytes {
			8192 => Ok(()),
			_ => Err(NoRoom::TooLarge),
		};
		assert_eq!(check(dir.path(), exact), Ok(()));
		std::fs::write(dir.path().join("b"), "b").unwrap();
		assert_eq!(check(dir.path(), exact), Err(NoRoom::TooLarge));
		let missing = dir.path().join("none");
		assert_eq!(check(&missing, |_, _| Ok(())), Err(NoRoom::Unknown));
	}

	/// Только читает: том временной папки определяется.
	#[cfg(windows)]
	#[test]
	fn finds_volume() {
		let dir = tempfile::tempdir().unwrap();
		let volume = volume_of(dir.path()).unwrap();
		assert!(volume.total > 0);
		let guid = volume.guid.unwrap();
		assert_eq!((guid.len(), guid.starts_with('{')), (38, true), "{guid}");
	}

	#[test]
	fn measures_folder() {
		let dir = tempfile::tempdir().unwrap();
		std::fs::create_dir_all(dir.path().join("мир/region")).unwrap();
		std::fs::write(dir.path().join("мир/region/r"), vec![0; 5000]).unwrap();
		std::fs::write(dir.path().join("a"), b"x").unwrap();
		let folder = measure(dir.path()).unwrap();
		assert_eq!((folder.bytes, folder.longest), (3 * 4096, 12));
		assert!(measure(&dir.path().join("none")).is_err());
	}

	#[cfg(windows)]
	#[test]
	fn locked_file_is_in_use() {
		use std::os::windows::fs::OpenOptionsExt;
		let dir = tempfile::tempdir().unwrap();
		let file = dir.path().join("mod.jar");
		std::fs::write(&file, b"x").unwrap();
		let lock = std::fs::OpenOptions::new()
			.read(true)
			.share_mode(0)
			.open(&file)
			.unwrap();
		// До корзины дело не доходит: занятый файл распознаётся заранее.
		let err = delete(&file).unwrap_err();
		assert_eq!(err.raw_os_error(), Some(32));
		let app = io_error(&file, &err);
		assert_eq!(app.code, ErrorCode::FileInUse);
		drop(lock);
		assert!(file.exists());
	}

	/// Кладёт файлы в настоящую корзину: `cargo test trash -- --ignored`.
	#[test]
	#[ignore]
	fn deletes_file_and_dir() {
		let dir = tempfile::tempdir().unwrap();
		let file = dir.path().join("a.txt");
		std::fs::write(&file, b"x").unwrap();
		delete(&file).unwrap();
		assert!(!file.exists());
		let sub = dir.path().join("Мир 1");
		std::fs::create_dir_all(sub.join("region")).unwrap();
		std::fs::write(sub.join("level.dat"), b"x").unwrap();
		delete(&sub).unwrap();
		assert!(!sub.exists());
		assert_eq!(
			delete(&dir.path().join("none")).unwrap_err().kind(),
			io::ErrorKind::NotFound
		);
	}
}
