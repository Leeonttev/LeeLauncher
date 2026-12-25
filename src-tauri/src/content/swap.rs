//! Замена файла контента: новый встаёт на место, потом уходит старый. Намерение записано на диск,
//! поэтому замену, оборванную посередине, доводит до конца следующий запуск.

use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::installed::{self, io_error, sha1_file, split_disabled};
use crate::error::AppError;
use crate::fs_util::{self, same_file};
use crate::instances::CONTENT_TMP_PREFIX;

const JOURNAL: &str = "replace.json";
const HELD: &str = "held";

/// Чем убирать старые файлы: в работе — [`crate::trash::delete`].
pub type Discard<'a> = &'a dyn Fn(&Path) -> io::Result<()>;

/// Пути — от папки игры.
#[derive(Debug, Serialize, Deserialize)]
struct Journal {
	new: Recorded,
	old: Vec<Recorded>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Recorded {
	path: String,
	sha1: String,
}

pub struct Swap<'a> {
	pub game_dir: &'a Path,
	/// Папка сборки: здесь лежат временные `.content-tmp-*`.
	pub instance_dir: &'a Path,
	pub discard: Discard<'a>,
}

impl Swap<'_> {
	/// Ставит `from` на место `target`, и только потом убирает `olds`. Не вышло — всё как было.
	pub fn replace(&self, from: &Path, target: &Path, olds: &[PathBuf]) -> Result<(), AppError> {
		let replaced = target.exists();
		let leaving = olds.iter().cloned().chain([target.to_path_buf()]).collect();
		let (unfinished, taken_over) = self.unfinished(leaving);
		let mut others: Vec<&Path> = Vec::new();
		// Недоубранные раньше — первыми: если откажет следующий, останется самая свежая версия.
		for old in unfinished.iter().chain(olds) {
			// `Mod.jar` и `mod.jar` на Windows и macOS — один файл.
			if old.exists() && !same_file(old, target) && !others.iter().any(|o| same_file(o, old))
			{
				others.push(old);
			}
		}
		for old in others.iter().copied().chain(replaced.then_some(target)) {
			crate::trash::check_not_locked(old).map_err(|e| io_error(old, &e))?;
		}
		if let Some(dir) = target.parent() {
			std::fs::create_dir_all(dir).map_err(|e| io_error(dir, &e))?;
		}
		if !replaced && others.is_empty() {
			return move_file(from, target).map_err(|e| io_error(target, &e));
		}
		let hold = self
			.instance_dir
			.join(format!("{CONTENT_TMP_PREFIX}{:08x}", rand::random::<u32>()));
		std::fs::create_dir_all(&hold).map_err(|e| io_error(&hold, &e))?;
		let result = self.replace_in(&hold, from, target, &others, replaced);
		if !matches!(result, Err((_, Hold::Keep))) {
			remove_hold(&hold);
		}
		result.map_err(|(err, _)| err)?;
		for hold in taken_over {
			match discard_held(&hold, self.discard) {
				Ok(()) => remove_hold(&hold),
				Err(err) => log::warn!("не удалось убрать {}: {err}", hold.display()),
			}
		}
		Ok(())
	}

	/// Незаконченные замены, чей новый файл теперь сам уходит (`leaving`): их старые файлы убирает
	/// эта замена, иначе по записи их уже не найти. Отдаёт старые файлы и папки замен.
	fn unfinished(&self, mut leaving: Vec<PathBuf>) -> (Vec<PathBuf>, Vec<PathBuf>) {
		let mut live: Vec<(PathBuf, Plan)> = holds(self.instance_dir)
			.filter_map(|hold| Some((Plan::read(&hold, self.game_dir).ok()?, hold)))
			.filter(|(plan, _)| intact(&plan.target, &plan.sha1).unwrap_or(false))
			.map(|(plan, hold)| (hold, plan))
			.collect();
		let (mut olds, mut taken) = (Vec::new(), Vec::new());
		while let Some(i) = live
			.iter()
			.position(|(_, plan)| leaving.iter().any(|l| same_file(l, &plan.target)))
		{
			let (hold, plan) = live.swap_remove(i);
			for (old, sha1) in plan.olds {
				if intact(&old, &sha1).unwrap_or(false) {
					leaving.push(old.clone());
					olds.insert(0, old);
				}
			}
			taken.push(hold);
		}
		(olds, taken)
	}

	fn replace_in(
		&self,
		hold: &Path,
		from: &Path,
		target: &Path,
		others: &[&Path],
		replaced: bool,
	) -> Result<(), (AppError, Hold)> {
		let drop_hold = |err| (err, Hold::Drop);
		if !others.is_empty() {
			self.write_journal(hold, from, target, others)
				.map_err(drop_hold)?;
		}
		let held = held_path(hold, target);
		if replaced {
			// Вторая ссылка, а не переименование: на месте мода всегда что-то есть.
			keep_copy(target, &held).map_err(|e| drop_hold(io_error(target, &e)))?;
		}
		let read_only = replaced && set_read_only(target, false);
		if let Err(err) = move_file(from, target) {
			if read_only {
				set_read_only(target, true);
			}
			return Err(drop_hold(io_error(target, &err)));
		}
		for old in others {
			let Err(err) = (self.discard)(old) else {
				continue;
			};
			if !split_disabled(&old.to_string_lossy()).1 {
				log::warn!("не удалось убрать {}: {err}", old.display());
				continue;
			}
			// Две включённые версии мода игра не запустит: возвращаем прежнюю.
			let back = if replaced {
				move_file(&held, target)
			} else {
				std::fs::remove_file(target)
			};
			let mut keep = Hold::Drop;
			match back {
				Ok(()) if read_only => {
					set_read_only(target, true);
				}
				Ok(()) => {}
				Err(e) => {
					log::warn!("не удалось вернуть {}: {e}", target.display());
					keep = Hold::Keep;
				}
			}
			return Err((io_error(old, &err), keep));
		}
		if replaced {
			if read_only {
				set_read_only(&held, true);
			}
			if let Err(err) = (self.discard)(&held) {
				log::warn!("не удалось убрать прежний {}: {err}", target.display());
			}
		}
		Ok(())
	}

	fn write_journal(
		&self,
		hold: &Path,
		from: &Path,
		target: &Path,
		others: &[&Path],
	) -> Result<(), AppError> {
		let record = |path: &Path, content: &Path| -> Result<Recorded, AppError> {
			let rel = path.strip_prefix(self.game_dir).unwrap_or(path);
			Ok(Recorded {
				path: fs_util::slashes(&rel.to_string_lossy()).into_owned(),
				sha1: sha1_file(content).map_err(|e| io_error(content, &e))?,
			})
		};
		let journal = Journal {
			new: record(target, from)?,
			old: others
				.iter()
				.map(|old| record(old, old))
				.collect::<Result<_, _>>()?,
		};
		let json = serde_json::to_vec(&journal).map_err(|e| AppError::storage(e.to_string()))?;
		let path = hold.join(JOURNAL);
		fs_util::write_atomic(&path, &json).map_err(|e| io_error(&path, &e))
	}
}

/// Нужна ли ещё временная папка замены.
enum Hold {
	Drop,
	/// Откат не удался: в ней прежний файл и запись, по которой замену закончит следующий запуск.
	Keep,
}

fn held_path(hold: &Path, target: &Path) -> PathBuf {
	hold.join(HELD).join(target.file_name().unwrap_or_default())
}

fn keep_copy(file: &Path, copy: &Path) -> io::Result<()> {
	if let Some(dir) = copy.parent() {
		std::fs::create_dir_all(dir)?;
	}
	std::fs::hard_link(file, copy).or_else(|_| std::fs::copy(file, copy).map(|_| ()))
}

/// Переименование поверх; папка контента бывает ссылкой на другой диск — тогда через копию рядом.
fn move_file(from: &Path, to: &Path) -> io::Result<()> {
	match std::fs::rename(from, to) {
		Err(err) if err.kind() == io::ErrorKind::CrossesDevices => {}
		other => return other,
	}
	let tmp = installed::import_tmp(to);
	let copied = std::fs::copy(from, &tmp).and_then(|_| {
		set_read_only(&tmp, false);
		std::fs::rename(&tmp, to)
	});
	if copied.is_err() {
		let _ = std::fs::remove_file(&tmp);
		return copied;
	}
	let _ = std::fs::remove_file(from);
	Ok(())
}

/// `true` — признак «только чтение» изменился. Файл с ним Windows не заменяет.
#[cfg(windows)]
#[allow(clippy::permissions_set_readonly_false)]
fn set_read_only(path: &Path, on: bool) -> bool {
	let Ok(mut permissions) = std::fs::metadata(path).map(|m| m.permissions()) else {
		return false;
	};
	if permissions.readonly() == on {
		return false;
	}
	permissions.set_readonly(on);
	std::fs::set_permissions(path, permissions).is_ok()
}

#[cfg(not(windows))]
fn set_read_only(_path: &Path, _on: bool) -> bool {
	false
}

/// Доводит до конца замены, оборванные в прошлый раз. Удаляется только старый файл, который с тех
/// пор не менялся, и только если новый стоит на месте. Отдаёт временные папки, которые ещё нужны.
pub fn recover(instance_dir: &Path, game_dir: &Path, discard: Discard) -> Vec<PathBuf> {
	holds(instance_dir)
		.filter(|hold| {
			let finished = match finish(hold, game_dir, discard) {
				// Запись не прочитать и в следующий раз: сохраняем в корзине прежний файл, и только.
				Err(Unfinished::Broken(why)) => {
					log::warn!("запись о замене повреждена, {}: {why}", hold.display());
					Ok(())
				}
				Err(Unfinished::Later(err)) => Err(err),
				Ok(()) => Ok(()),
			};
			let closed = finished.and_then(|()| discard_held(hold, discard));
			if let Err(err) = &closed {
				log::warn!("замена не закончена, {}: {err}", hold.display());
			}
			closed.is_err()
		})
		.collect()
}

/// Временные папки замен с записью.
fn holds(instance_dir: &Path) -> impl Iterator<Item = PathBuf> + use<> {
	std::fs::read_dir(instance_dir)
		.into_iter()
		.flatten()
		.flatten()
		.filter(|e| {
			e.file_name()
				.to_string_lossy()
				.starts_with(CONTENT_TMP_PREFIX)
		})
		.map(|e| e.path())
		.filter(|hold| hold.join(JOURNAL).is_file())
}

enum Unfinished {
	/// Запись испорчена: повторять бесполезно.
	Broken(String),
	Later(io::Error),
}

impl From<io::Error> for Unfinished {
	fn from(err: io::Error) -> Self {
		Self::Later(err)
	}
}

/// Запись о замене с проверенными путями.
struct Plan {
	target: PathBuf,
	sha1: String,
	olds: Vec<(PathBuf, String)>,
}

impl Plan {
	fn read(hold: &Path, game_dir: &Path) -> Result<Self, Unfinished> {
		let journal: Journal = serde_json::from_slice(&std::fs::read(hold.join(JOURNAL))?)
			.map_err(|e| Unfinished::Broken(e.to_string()))?;
		let locate = |file: Recorded| {
			let (key, enabled) = split_disabled(&file.path);
			installed::parse_key(key)
				.and_then(|_| installed::disk_path(game_dir, key, enabled))
				.map(|path| (path, file.sha1))
				.map_err(|_| Unfinished::Broken(format!("путь {}", file.path)))
		};
		let (target, sha1) = locate(journal.new)?;
		let olds = journal
			.old
			.into_iter()
			.map(locate)
			.collect::<Result<_, _>>()?;
		Ok(Self { target, sha1, olds })
	}
}

fn intact(path: &Path, sha1: &str) -> io::Result<bool> {
	Ok(path.is_file() && sha1_file(path)?.eq_ignore_ascii_case(sha1))
}

fn finish(hold: &Path, game_dir: &Path, discard: Discard) -> Result<(), Unfinished> {
	let plan = Plan::read(hold, game_dir)?;
	if !intact(&plan.target, &plan.sha1)? {
		return Ok(());
	}
	for (old, sha1) in &plan.olds {
		if !same_file(old, &plan.target) && intact(old, sha1)? {
			discard(old)?;
			log::info!("закончена прерванная замена: убран {}", old.display());
		}
	}
	Ok(())
}

/// Прежний файл из временной папки.
fn discard_held(hold: &Path, discard: Discard) -> io::Result<()> {
	let entries = match std::fs::read_dir(hold.join(HELD)) {
		Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
		other => other?,
	};
	for entry in entries {
		discard(&entry?.path())?;
	}
	Ok(())
}

/// Сначала запись: папка, удалённая наполовину, не должна выглядеть незаконченной заменой.
fn remove_hold(hold: &Path) {
	let removed = match std::fs::remove_file(hold.join(JOURNAL)) {
		Err(err) if err.kind() != io::ErrorKind::NotFound => Err(err),
		_ => std::fs::remove_dir_all(hold),
	};
	if let Err(err) = removed {
		log::warn!("не удалось убрать {}: {err}", hold.display());
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const REMOVE: Discard = &|p| std::fs::remove_file(p);
	const REFUSE: Discard = &|_| Err(io::Error::other("нет"));

	struct Fixture {
		dir: tempfile::TempDir,
	}

	impl Fixture {
		fn new() -> Self {
			let dir = tempfile::tempdir().unwrap();
			std::fs::create_dir_all(dir.path().join("game/mods")).unwrap();
			Self { dir }
		}
		fn game(&self) -> PathBuf {
			self.dir.path().join("game")
		}
		fn p(&self, name: &str) -> PathBuf {
			self.game().join("mods").join(name)
		}
		fn put(&self, name: &str, data: &str) {
			std::fs::write(self.p(name), data).unwrap();
		}
		fn read(&self, name: &str) -> String {
			std::fs::read_to_string(self.p(name)).unwrap()
		}
		fn from(&self) -> PathBuf {
			let path = self.dir.path().join("new");
			std::fs::write(&path, "new").unwrap();
			path
		}
		fn swap(
			&self,
			from: &Path,
			to: &str,
			olds: &[&str],
			discard: Discard,
		) -> Result<(), AppError> {
			let olds: Vec<_> = olds.iter().map(|o| self.p(o)).collect();
			Swap {
				game_dir: &self.game(),
				instance_dir: self.dir.path(),
				discard,
			}
			.replace(from, &self.p(to), &olds)
		}
		/// Лаунчер «упал», когда новый уже встал, а старый ещё не убран.
		fn crash(&self, to: &str, old: &str) {
			let from = self.from();
			let crashed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
				let _ = self.swap(&from, to, &[old], &|_| panic!("обрыв"));
			}));
			assert!(crashed.is_err());
			assert!(self.p(to).exists() && self.p(old).exists());
			assert_eq!(self.holds().len(), 1);
		}
		fn recover(&self, discard: Discard) -> usize {
			recover(self.dir.path(), &self.game(), discard).len()
		}
		fn holds(&self) -> Vec<PathBuf> {
			std::fs::read_dir(self.dir.path())
				.unwrap()
				.flatten()
				.filter(|e| {
					e.file_name()
						.to_string_lossy()
						.starts_with(CONTENT_TMP_PREFIX)
				})
				.map(|e| e.path())
				.collect()
		}
		fn names(&self) -> Vec<String> {
			let mut names: Vec<String> = std::fs::read_dir(self.game().join("mods"))
				.unwrap()
				.flatten()
				.map(|e| e.file_name().to_string_lossy().into_owned())
				.collect();
			names.sort();
			names
		}
	}

	#[test]
	fn failure_restores_everything() {
		let f = Fixture::new();
		f.put("a-1.jar", "old");
		let missing = f.dir.path().join("none");
		for to in ["a-2.jar", "a-1.jar"] {
			assert!(f.swap(&missing, to, &["a-1.jar"], REMOVE).is_err());
			assert_eq!(f.names(), ["a-1.jar"]);
			assert_eq!(f.read("a-1.jar"), "old");
		}
		// Старый не убрался: новый не остаётся вторым, прежний с тем же путём возвращается.
		assert!(f.swap(&f.from(), "a-2.jar", &["a-1.jar"], REFUSE).is_err());
		assert_eq!(f.names(), ["a-1.jar"]);
		f.put("a-2.jar", "was");
		assert!(f.swap(&f.from(), "a-2.jar", &["a-1.jar"], REFUSE).is_err());
		assert_eq!(f.read("a-2.jar"), "was");
		assert!(f.holds().is_empty());
	}

	#[test]
	fn old_goes_after_new_is_placed() {
		let f = Fixture::new();
		f.put("a-1.jar", "old");
		f.put("a-2.jar", "was");
		let count = std::cell::Cell::new(0);
		f.swap(
			&f.from(),
			"a-2.jar",
			&["a-1.jar", "a-2.jar", "a-1.jar"],
			&|path| {
				assert_eq!(f.read("a-2.jar"), "new");
				count.set(count.get() + 1);
				std::fs::remove_file(path)
			},
		)
		.unwrap();
		assert_eq!(count.get(), 2);
		assert_eq!(f.names(), ["a-2.jar"]);
		assert!(f.holds().is_empty());
	}

	#[test]
	fn interrupted_replacements_are_finished() {
		let f = Fixture::new();
		// «Обновить всё»: у каждого файла своя запись.
		f.put("a-1.jar", "old a");
		f.put("b-1.jar", "old b");
		f.crash("a-2.jar", "a-1.jar");
		let first = f.holds();
		std::fs::rename(&first[0], f.dir.path().join("aside")).unwrap();
		f.crash("b-2.jar", "b-1.jar");
		std::fs::rename(f.dir.path().join("aside"), &first[0]).unwrap();

		// Пока старый не убрать, запись остаётся.
		assert_eq!(f.recover(REFUSE), 2);
		assert_eq!(f.names().len(), 4);
		assert_eq!(f.recover(REMOVE), 0);
		assert_eq!(f.names(), ["a-2.jar", "b-2.jar"]);
	}

	#[test]
	fn recovery_leaves_changed_files() {
		let never: Discard = &|p| panic!("{}", p.display());
		// Человек заменил старый.
		let f = Fixture::new();
		f.put("a-1.jar", "old");
		f.crash("a-2.jar", "a-1.jar");
		f.put("a-1.jar", "mine");
		assert_eq!(f.recover(never), 0);
		assert_eq!(f.names(), ["a-1.jar", "a-2.jar"]);
		// Заменил или убрал новый: старый — единственный рабочий.
		for change in [Some("mine"), None] {
			let f = Fixture::new();
			f.put("a-1.jar", "old");
			f.crash("a-2.jar", "a-1.jar");
			match change {
				Some(data) => f.put("a-2.jar", data),
				None => std::fs::remove_file(f.p("a-2.jar")).unwrap(),
			}
			assert_eq!(f.recover(never), 0);
			assert_eq!(f.read("a-1.jar"), "old");
		}
	}

	#[test]
	fn broken_journal_keeps_mods_and_goes_away() {
		for spoil in [
			(|_| String::new()) as fn(&str) -> String,
			|good| good[..good.len() / 2].to_owned(),
			|good| good.replace("mods/a-1.jar", "../a-1.jar"),
			|good| good.replace("mods/a-1.jar", "config/a-1.jar"),
		] {
			let f = Fixture::new();
			f.put("a-1.jar", "old");
			f.put("a-2.jar", "was");
			f.crash("a-2.jar", "a-1.jar");
			let hold = f.holds().remove(0);
			let journal = hold.join(JOURNAL);
			let good = std::fs::read_to_string(&journal).unwrap();
			std::fs::write(&journal, spoil(&good)).unwrap();
			let held = hold.join(HELD).join("a-2.jar");
			// Корзина не приняла прежний файл — папка остаётся.
			assert_eq!(f.recover(REFUSE), 1);
			assert!(held.is_file());
			let discarded = std::cell::RefCell::new(Vec::new());
			let left = f.recover(&|p| {
				discarded.borrow_mut().push(p.to_path_buf());
				std::fs::remove_file(p)
			});
			assert_eq!(left, 0);
			assert_eq!(discarded.into_inner(), [held]);
			assert_eq!(f.names(), ["a-1.jar", "a-2.jar"]);
		}
	}

	#[test]
	fn next_replacement_finishes_the_previous() {
		// Следующая версия — под новым именем или под тем же, что недоделанная.
		for next in ["a-4.jar", "a-3.jar"] {
			let f = Fixture::new();
			f.put("a-1.jar", "v1");
			f.crash("a-2.jar", "a-1.jar");
			// Вторая недоделанная подряд, записанная без учёта первой.
			let first = f.holds().remove(0);
			let aside = f.dir.path().join("aside");
			std::fs::rename(&first, &aside).unwrap();
			f.crash("a-3.jar", "a-2.jar");
			std::fs::rename(&aside, &first).unwrap();
			f.put("b.jar", "other");

			// Старый снова не убрать: ничего не потеряно, записи живы.
			let from = f.dir.path().join("v4");
			std::fs::write(&from, "v4").unwrap();
			assert!(f.swap(&from, next, &["a-3.jar"], REFUSE).is_err());
			assert_eq!(f.names(), ["a-1.jar", "a-2.jar", "a-3.jar", "b.jar"]);
			assert_eq!(f.holds().len(), 2);

			std::fs::write(&from, "v4").unwrap();
			f.swap(&from, next, &["a-3.jar"], REMOVE).unwrap();
			assert_eq!(f.names(), [next, "b.jar"]);
			assert_eq!(f.read(next), "v4");
			assert!(f.holds().is_empty());
		}
	}

	#[test]
	fn next_replacement_leaves_changed_files() {
		let f = Fixture::new();
		f.put("a-1.jar", "old");
		f.crash("a-2.jar", "a-1.jar");
		f.put("a-1.jar", "mine");
		f.swap(&f.from(), "a-3.jar", &["a-2.jar"], REMOVE).unwrap();
		assert_eq!(f.names(), ["a-1.jar", "a-3.jar"]);
	}

	/// Регистр имени сменился: на Windows это тот же файл, и удалять его после замены нельзя.
	#[cfg(windows)]
	#[test]
	fn replace_with_other_case() {
		let f = Fixture::new();
		f.put("Mod.jar", "old");
		f.swap(&f.from(), "mod.jar", &["Mod.jar"], REMOVE).unwrap();
		assert_eq!(f.read("mod.jar"), "new");
	}

	#[cfg(windows)]
	#[test]
	fn read_only_file_is_replaced() {
		let f = Fixture::new();
		let read_only = |name: &str| {
			std::fs::metadata(f.p(name))
				.unwrap()
				.permissions()
				.readonly()
		};
		f.put("a.jar", "old");
		f.put("a-1.jar", "old");
		set_read_only(&f.p("a.jar"), true);
		// Сорвалось — признак возвращается вместе с файлом.
		let missing = f.dir.path().join("none");
		assert!(f.swap(&missing, "a.jar", &["a.jar"], REMOVE).is_err());
		assert!(read_only("a.jar"));
		assert!(f.swap(&f.from(), "a.jar", &["a-1.jar"], REFUSE).is_err());
		assert_eq!(f.read("a.jar"), "old");
		assert!(read_only("a.jar"));

		f.swap(&f.from(), "a.jar", &["a.jar"], REMOVE).unwrap();
		assert_eq!(f.read("a.jar"), "new");
		assert!(!read_only("a.jar"));
		assert!(f.holds().is_empty());
	}

	#[cfg(windows)]
	#[test]
	fn locked_old_file_stops_replace() {
		use std::os::windows::fs::OpenOptionsExt;
		let f = Fixture::new();
		f.put("a.jar", "old");
		let _lock = std::fs::OpenOptions::new()
			.read(true)
			.share_mode(0)
			.open(f.p("a.jar"))
			.unwrap();
		for target in ["a.jar", "b.jar"] {
			let err = f
				.swap(&f.from(), target, &["a.jar"], &|_| panic!("занят"))
				.unwrap_err();
			assert_eq!(err.code, crate::error::ErrorCode::FileInUse);
		}
		assert_eq!(f.names(), ["a.jar"]);
	}
}
