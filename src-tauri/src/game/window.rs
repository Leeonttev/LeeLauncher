//! Заголовок и значок окна игры: название сборки, ник и картинка сборки.
//! Windows — правка окна чужого процесса, macOS — аргументы `-Xdock:*`.

use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::imageops::{self, FilterType};
use image::{ImageFormat, RgbaImage};

use crate::covers::{self, CoverMode, CoverView, Focus};
use crate::instances::{Instance, InstanceCover};
use crate::paths::Layout;

pub const TITLE_MAX: usize = 80;
/// Сторона квадрата из пиксельной сцены: ровно ×1 и ×2 для значков 32 и 64.
const SCENE_SIDE: u32 = 32;
/// Своя картинка уменьшается до этого размера сразу после чтения.
const PICTURE_SIDE: u32 = 256;
/// Значок Dock на macOS.
pub const DOCK_ICON_SIDE: u32 = 256;

/// «main · leeonttev»; длинное название обрезается, ник остаётся целым.
pub fn title(name: &str, nick: &str) -> String {
	let name = clean(name);
	let name = if name.is_empty() {
		"Minecraft".to_owned()
	} else {
		name
	};
	let nick = clean(nick);
	if nick.is_empty() {
		return cut(&name, TITLE_MAX);
	}
	let tail = format!(" · {nick}");
	let room = TITLE_MAX.saturating_sub(tail.chars().count()).max(8);
	format!("{}{tail}", cut(&name, room))
}

/// Без управляющих символов и лишних пробелов: заголовок — одна строка.
fn clean(text: &str) -> String {
	text.split(|c: char| c.is_whitespace() || c.is_control())
		.filter(|w| !w.is_empty())
		.collect::<Vec<_>>()
		.join(" ")
}

fn cut(text: &str, max: usize) -> String {
	if text.chars().count() <= max {
		return text.to_owned();
	}
	let mut out: String = text.chars().take(max.saturating_sub(1)).collect();
	out.truncate(out.trim_end().len());
	out.push('…');
	out
}

/// Откуда брать картинку значка. Файлы читаются позже, не на пути запуска.
#[derive(Debug, Clone, PartialEq)]
pub enum IconInput {
	Scene(InstanceCover),
	Picture {
		path: PathBuf,
		/// Вид «Значок» — квадрат целиком; «Картинка» — квадрат по точке фокуса.
		icon: bool,
		focus: Focus,
		zoom: f64,
		fallback: InstanceCover,
	},
}

/// То, что сборка показывает в интерфейсе: своя картинка, иконка модпака или сцена.
pub fn icon_input(layout: &Layout, instance: &Instance) -> IconInput {
	let mut shown = instance.clone();
	covers::overlay(layout, &mut shown);
	let cover = match shown.cover_mode {
		CoverMode::Custom => shown.custom_cover.as_ref(),
		CoverMode::Modpack => shown.modpack_cover.as_ref(),
		CoverMode::Scene => None,
	};
	match cover {
		Some(c) if !c.missing => {
			let icon = c.view == CoverView::Icon;
			// У «Картинки» квадрат режется из уменьшенной копии: её хватает на 256.
			let path = if icon || c.small_path.is_empty() {
				&c.path
			} else {
				&c.small_path
			};
			IconInput::Picture {
				path: PathBuf::from(path),
				icon,
				focus: c.focus,
				zoom: c.zoom,
				fallback: shown.cover,
			}
		}
		_ => IconInput::Scene(shown.cover),
	}
}

/// Квадрат для значка. Пиксельная сцена увеличивается без сглаживания.
#[derive(Debug, Clone)]
pub enum Master {
	Pixel(RgbaImage),
	Smooth(RgbaImage),
}

pub fn master(input: &IconInput) -> Master {
	match input {
		IconInput::Scene(cover) => Master::Pixel(scene(*cover)),
		IconInput::Picture {
			path,
			icon,
			focus,
			zoom,
			fallback,
		} => match picture(path, *icon, *focus, *zoom) {
			Some(image) => Master::Smooth(image),
			None => Master::Pixel(scene(*fallback)),
		},
	}
}

macro_rules! scene_layers {
	($($variant:ident => $name:literal),* $(,)?) => {
		fn layers(cover: InstanceCover) -> (&'static [u8], &'static [u8]) {
			match cover {
				$(InstanceCover::$variant => (
					include_bytes!(concat!("../../../src/assets/pixel/cover-", $name, "-back.png")),
					include_bytes!(concat!("../../../src/assets/pixel/cover-", $name, "-front.png")),
				),)*
			}
		}
	};
}

scene_layers! {
	Meadow => "meadow",
	Forest => "forest",
	Peaks => "peaks",
	Ocean => "ocean",
	Desert => "desert",
	Sakura => "sakura",
	Village => "village",
	Castle => "castle",
	Caves => "caves",
	Volcano => "volcano",
	Cosmos => "cosmos",
}

/// Слои сцены вместе, квадрат по центру.
fn scene(cover: InstanceCover) -> RgbaImage {
	let (back, front) = layers(cover);
	let decode = |bytes: &[u8]| {
		image::load_from_memory_with_format(bytes, ImageFormat::Png)
			.ok()
			.map(|i| i.to_rgba8())
	};
	let Some(mut image) = decode(back) else {
		return RgbaImage::new(SCENE_SIDE, SCENE_SIDE);
	};
	if let Some(front) = decode(front) {
		imageops::overlay(&mut image, &front, 0, 0);
	}
	let side = SCENE_SIDE.min(image.width()).min(image.height()).max(1);
	let x = (image.width() - side) / 2;
	let y = (image.height() - side) / 2;
	imageops::crop_imm(&image, x, y, side, side).to_image()
}

fn picture(path: &Path, icon: bool, focus: Focus, zoom: f64) -> Option<RgbaImage> {
	let bytes = covers::process::read_file(path, covers::process::MAX_FILE_BYTES).ok()?;
	let format = covers::process::format_of(&bytes).ok()?;
	let image = covers::process::decode(&bytes, format).ok()?.to_rgba8();
	let (w, h) = image.dimensions();
	if w == 0 || h == 0 {
		return None;
	}
	let (x, y, cw, ch) = if icon {
		let side = w.min(h);
		((w - side) / 2, (h - side) / 2, side, side)
	} else {
		square_crop(w, h, focus, zoom)
	};
	let square = imageops::crop_imm(&image, x, y, cw, ch).to_image();
	let side = PICTURE_SIDE.min(cw.max(ch));
	Some(imageops::resize(&square, side, side, FilterType::Lanczos3))
}

/// Квадратный кадр как у интерфейса: видимая доля `min(1, 1 / R) / zoom`, начало `f · (1 − v)`.
pub fn square_crop(w: u32, h: u32, focus: Focus, zoom: f64) -> (u32, u32, u32, u32) {
	let zoom = if zoom.is_finite() {
		zoom.clamp(1.0, 3.0)
	} else {
		1.0
	};
	let unit = |v: f64| {
		if v.is_finite() {
			v.clamp(0.0, 1.0)
		} else {
			0.5
		}
	};
	let ratio = f64::from(w) / f64::from(h);
	let span = |part: f64, size: u32, f: f64| {
		let size_f = f64::from(size);
		let len = ((part / zoom) * size_f).round().clamp(1.0, size_f);
		let start = (unit(f) * (size_f - len)).round().clamp(0.0, size_f - len);
		(start as u32, len as u32)
	};
	let (x, cw) = span((1.0 / ratio).min(1.0), w, focus.x);
	let (y, ch) = span(ratio.min(1.0), h, focus.y);
	(x, y, cw, ch)
}

/// PNG значка стороной `size`.
pub fn icon_png(master: &Master, size: u32) -> Option<Vec<u8>> {
	let size = size.clamp(8, 512);
	let resized = match master {
		Master::Pixel(image) => {
			let filter = if size >= image.width() {
				FilterType::Nearest
			} else {
				FilterType::Triangle
			};
			imageops::resize(image, size, size, filter)
		}
		Master::Smooth(image) => imageops::resize(image, size, size, FilterType::Lanczos3),
	};
	let mut out = Vec::new();
	resized
		.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
		.ok()?;
	Some(out)
}

/// Значок Dock для macOS: `meta/cache/game-icons/<сборка>.png`.
pub fn write_dock_icon(layout: &Layout, instance_id: &str, input: &IconInput) -> Option<PathBuf> {
	let dir = layout.cache_dir().join("game-icons");
	let path = crate::fs_util::safe_join(&dir, &format!("{instance_id}.png"))?;
	let png = icon_png(&master(input), DOCK_ICON_SIDE)?;
	if let Err(err) =
		std::fs::create_dir_all(&dir).and_then(|()| crate::fs_util::write_atomic(&path, &png))
	{
		log::debug!("значок Dock {}: {err}", path.display());
		return None;
	}
	Some(path)
}

/// Поля читает только Windows.
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Branding {
	pub title: String,
	pub icon: IconInput,
}

/// Пока жив — окна игры получают заголовок и значок сборки.
pub struct Guard(tokio_util::sync::CancellationToken);

impl Drop for Guard {
	fn drop(&mut self) {
		self.0.cancel();
	}
}

/// Следит за окнами процесса `pid` и его потомков. Не Windows — ничего.
pub fn start(pid: u32, branding: Branding) -> Option<Guard> {
	imp::start(pid, branding)
}

#[cfg(windows)]
mod imp {
	use std::time::Duration;

	use tokio_util::sync::CancellationToken;
	use windows_sys::Win32::Foundation::{HWND, LPARAM};
	use windows_sys::Win32::UI::WindowsAndMessaging::{
		CreateIconFromResourceEx, DestroyIcon, EnumWindows, GetClassNameW, GetSystemMetrics,
		GetWindowTextW, GetWindowThreadProcessId, ICON_BIG, ICON_SMALL, IsWindowVisible,
		LR_DEFAULTCOLOR, SM_CXICON, SM_CXSMICON, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_GETICON,
		WM_SETICON, WM_SETTEXT,
	};

	use super::{Branding, Guard, icon_png, master};
	use crate::game::tree;

	const POLL: Duration = Duration::from_millis(750);
	/// Список процессов обновляется не каждый проход: окно уже найдено.
	const FAMILY_EVERY: u32 = 8;
	const SEND_TIMEOUT_MS: u32 = 1000;
	/// GLFW 3 (Minecraft 1.13+) и LWJGL 2 (старые версии).
	const CLASSES: [&str; 2] = ["GLFW30", "LWJGL"];

	pub fn start(pid: u32, branding: Branding) -> Option<Guard> {
		let stop = CancellationToken::new();
		let token = stop.clone();
		match std::thread::Builder::new()
			.name("game-window".to_owned())
			.spawn(move || run(pid, &branding, &token))
		{
			Ok(_) => Some(Guard(stop)),
			Err(err) => {
				log::debug!("окно игры {pid}: поток не запустился: {err}");
				None
			}
		}
	}

	/// HICON принадлежат лаунчеру: освобождаются после выхода игры.
	struct Icons {
		small: isize,
		big: isize,
	}

	impl Icons {
		fn build(branding: &Branding) -> Self {
			let master = master(&branding.icon);
			let make = |metric| {
				// SAFETY: обычный вызов WinAPI без указателей.
				let size = unsafe { GetSystemMetrics(metric) }.clamp(16, 256) as u32;
				let Some(png) = icon_png(&master, size) else {
					return 0;
				};
				// SAFETY: `png` — целый PNG, длина передана; 0x00030000 — версия формата значков.
				let icon = unsafe {
					CreateIconFromResourceEx(
						png.as_ptr(),
						png.len() as u32,
						1,
						0x0003_0000,
						size as i32,
						size as i32,
						LR_DEFAULTCOLOR,
					)
				};
				icon as isize
			};
			Self {
				small: make(SM_CXSMICON),
				big: make(SM_CXICON),
			}
		}
	}

	impl Drop for Icons {
		fn drop(&mut self) {
			for icon in [self.small, self.big] {
				if icon != 0 {
					// SAFETY: значок создан CreateIconFromResourceEx и освобождается один раз.
					unsafe {
						DestroyIcon(icon as _);
					}
				}
			}
		}
	}

	fn run(pid: u32, branding: &Branding, stop: &CancellationToken) {
		let title: Vec<u16> = branding.title.encode_utf16().chain([0]).collect();
		let mut icons: Option<Icons> = None;
		let mut family = Vec::new();
		let mut seen: Vec<isize> = Vec::new();
		let mut tick = 0u32;
		while !stop.is_cancelled() {
			if family.is_empty() || tick.is_multiple_of(FAMILY_EVERY) {
				family = tree::family(pid);
			}
			let windows = game_windows(&family);
			if windows.is_empty() {
				family.clear();
			}
			for hwnd in windows {
				if !seen.contains(&hwnd) {
					seen.push(hwnd);
					log::debug!("окно игры {pid}: найдено {hwnd:#x}");
				}
				set_title(hwnd as HWND, &title);
				let icons = icons.get_or_insert_with(|| Icons::build(branding));
				set_icons(hwnd as HWND, icons);
			}
			tick = tick.wrapping_add(1);
			std::thread::sleep(POLL);
		}
	}

	struct Search<'a> {
		family: &'a [u32],
		found: Vec<isize>,
	}

	unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> i32 {
		// SAFETY: `lparam` — указатель на `Search`, живущий всё время EnumWindows.
		let search = unsafe { &mut *(lparam as *mut Search) };
		let mut pid = 0u32;
		// SAFETY: окно из EnumWindows, указатель на локальное значение.
		unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
		// SAFETY: обычный вызов WinAPI.
		if !search.family.contains(&pid) || unsafe { IsWindowVisible(hwnd) } == 0 {
			return 1;
		}
		let mut class = [0u16; 64];
		// SAFETY: буфер на 64 символа, длина передана.
		let len = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) };
		let class = String::from_utf16_lossy(&class[..len.max(0) as usize]);
		if CLASSES.contains(&class.as_str()) {
			search.found.push(hwnd as isize);
		}
		1
	}

	/// Видимые окна игры (GLFW/LWJGL) у процессов из `family`.
	pub fn game_windows(family: &[u32]) -> Vec<isize> {
		let mut search = Search {
			family,
			found: Vec::new(),
		};
		// SAFETY: колбэк получает указатель на `search` и пользуется им только во время вызова.
		unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
		search.found
	}

	fn send(hwnd: HWND, msg: u32, wparam: usize, lparam: isize) -> Option<usize> {
		let mut result = 0usize;
		// SAFETY: окно может исчезнуть — тогда вызов просто вернёт 0; ждём не дольше секунды.
		let ok = unsafe {
			SendMessageTimeoutW(
				hwnd,
				msg,
				wparam,
				lparam,
				SMTO_ABORTIFHUNG,
				SEND_TIMEOUT_MS,
				&mut result,
			)
		};
		(ok != 0).then_some(result)
	}

	/// Minecraft сам меняет заголовок (вход в мир) — проверяем на каждом проходе.
	fn set_title(hwnd: HWND, title: &[u16]) {
		let mut buf = [0u16; 512];
		// SAFETY: буфер на 512 символов, длина передана; у чужого окна текст берётся без сообщения.
		let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
		let wanted = &title[..title.len() - 1];
		if &buf[..len.max(0) as usize] == wanted {
			return;
		}
		// WM_SETTEXT система переносит в чужой процесс сама.
		if send(hwnd, WM_SETTEXT, 0, title.as_ptr() as isize).is_none() {
			log::debug!("окно игры {:#x}: заголовок не поставился", hwnd as isize);
		}
	}

	fn set_icons(hwnd: HWND, icons: &Icons) {
		if icons.big == 0 {
			return;
		}
		if send(hwnd, WM_GETICON, ICON_BIG as usize, 0) == Some(icons.big as usize) {
			return;
		}
		send(hwnd, WM_SETICON, ICON_BIG as usize, icons.big);
		if icons.small != 0 {
			send(hwnd, WM_SETICON, ICON_SMALL as usize, icons.small);
		}
	}
}

#[cfg(not(windows))]
mod imp {
	use super::{Branding, Guard};

	pub fn start(_pid: u32, _branding: Branding) -> Option<Guard> {
		None
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn titles() {
		assert_eq!(title("main", "leeonttev"), "main · leeonttev");
		assert_eq!(title("  my\n\tpack  ", ""), "my pack");
		assert_eq!(title("", "Steve"), "Minecraft · Steve");
		let long = "Очень длинное название сборки ".repeat(10);
		let t = title(&long, "leeonttev");
		assert_eq!(t.chars().count(), TITLE_MAX);
		assert!(t.ends_with("… · leeonttev"));
		assert!(title(&long, "").chars().count() <= TITLE_MAX);
	}

	#[test]
	fn scenes_decode() {
		for cover in InstanceCover::ALL {
			let Master::Pixel(image) = master(&IconInput::Scene(cover)) else {
				panic!("сцена должна быть пиксельной");
			};
			assert_eq!(image.dimensions(), (SCENE_SIDE, SCENE_SIDE));
			// Пустая картинка — значит, слои не прочитались.
			assert!(image.pixels().any(|p| p.0[3] > 0), "{cover:?}");
			for size in [16, 20, 32, 48, 64] {
				let png = icon_png(&Master::Pixel(image.clone()), size).unwrap();
				let back = image::load_from_memory(&png).unwrap();
				assert_eq!((back.width(), back.height()), (size, size));
			}
		}
	}

	#[test]
	fn picture_icons() {
		let dir = tempfile::tempdir().unwrap();
		let wide = dir.path().join("wide.png");
		RgbaImage::from_pixel(400, 100, image::Rgba([10, 20, 30, 255]))
			.save(&wide)
			.unwrap();
		let input = |path: &Path, icon| IconInput::Picture {
			path: path.to_owned(),
			icon,
			focus: Focus { x: 1.0, y: 0.5 },
			zoom: 2.0,
			fallback: InstanceCover::Ocean,
		};
		let Master::Smooth(image) = master(&input(&wide, false)) else {
			panic!("своя картинка должна читаться");
		};
		assert_eq!(image.width(), image.height());
		assert_eq!(image.width(), 50);
		let png = icon_png(&Master::Smooth(image), 32).unwrap();
		assert_eq!(image::load_from_memory(&png).unwrap().width(), 32);

		let broken = dir.path().join("broken.png");
		std::fs::write(&broken, b"\x89PNG\r\n\x1a\nnot really").unwrap();
		assert!(matches!(master(&input(&broken, true)), Master::Pixel(_)));
		let gone = dir.path().join("gone.png");
		assert!(matches!(master(&input(&gone, false)), Master::Pixel(_)));
	}

	#[test]
	fn crop_follows_focus() {
		let center = Focus::default();
		assert_eq!(square_crop(400, 100, center, 1.0), (150, 0, 100, 100));
		assert_eq!(
			square_crop(400, 100, Focus { x: 1.0, y: 0.5 }, 1.0),
			(300, 0, 100, 100)
		);
		assert_eq!(square_crop(100, 400, center, 2.0), (25, 175, 50, 50));
		let (x, y, w, h) = square_crop(
			10,
			10,
			Focus {
				x: f64::NAN,
				y: 9.0,
			},
			f64::INFINITY,
		);
		assert_eq!((x, y, w, h), (0, 0, 10, 10));
	}
}
