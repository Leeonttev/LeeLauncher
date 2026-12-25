//! Снимки экранов в PNG без окна: Direct2D рисует в картинку WIC. Систему не меняет.

use std::path::{Path, PathBuf};

use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::Imaging::*;
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::core::{GUID, HSTRING, Result};

use crate::app::{App, Cause, Failure, Modal, Mode, Step, Un, Wv};
use crate::gfx::{Canvas, Gfx};
use crate::sys::Existing;
use crate::text::{Lang, size, tf};
use crate::theme::Palette;
use crate::ui::{Input, Status, Ui};

fn state(name: &str, lang: Lang) -> App {
	let mut a = App::new(Mode::Wizard, lang, None);
	a.dir = PathBuf::from(r"C:\Users\User\AppData\Local\Programs\LeeLauncher");
	a.data_dir = PathBuf::from(r"C:\Users\User\AppData\Roaming\LeeLauncher");
	a.free = Some(84 * 1024 * 1024 * 1024);
	let row = |s: Status, key: &str, args: &[(&str, &str)]| (s, tf(lang, key, args));
	let (free, need) = (size(lang, 84 << 30), size(lang, crate::install::NEED_BYTES));
	let disk = [("free", free.as_str()), ("need", need.as_str())];
	let failure = |title, text, details: &str, second| {
		Some(Failure {
			title,
			text: tf(lang, text, &[("drive", "C:"), ("need", &need)]),
			details: details.into(),
			second,
			webview: title == "err.wvTitle",
		})
	};
	let existing = |a: &App, version: &str| {
		Some(Existing {
			dir: a.dir.clone(),
			version: version.into(),
		})
	};
	match name {
		"existing" => a.existing = existing(&a, "0.0.9"),
		"existing-same" => a.existing = existing(&a, crate::install::VERSION),
		"existing-newer" => {
			a.existing = existing(&a, "99.0.0");
			a.choice = 1;
		}
		"start-error" => {
			a.dir = PathBuf::from(r"C:\Users\User\AppData\Local\LeeLauncher");
			a.dir_error = Some("folder.errData");
			a.start_menu = false;
		}
		"start-space" => a.free = Some(50 << 20),
		"start-error-admin" => {
			a.dir = PathBuf::from(
				r"C:\Program Files\Very Long Folder Name\Games\Minecraft\LeeLauncher",
			);
			a.dir_error = Some("folder.errAdmin");
		}
		"no-payload" => {
			a.failure = failure("err.payloadTitle", "err.payloadText", "payload", None);
		}
		"checks" => {
			a.step = Step::Checks;
			a.checks_running = true;
			a.checks = vec![
				row(Status::Ok, "checks.windowsOk", &[("ver", "11")]),
				row(Status::Ok, "checks.diskOk", &disk),
				row(Status::Running, "checks.checking", &[]),
				(Status::Waiting, String::new()),
				(Status::Waiting, String::new()),
			];
		}
		"checks-ok" => {
			a.step = Step::Checks;
			a.checks = vec![
				row(Status::Ok, "checks.windowsOk", &[("ver", "11")]),
				row(Status::Ok, "checks.diskOk", &disk),
				row(Status::Ok, "checks.accessOk", &[]),
				row(Status::Ok, "checks.webviewOk", &[("v", "131.0.2903.112")]),
				row(Status::Ok, "checks.closedOk", &[]),
			];
		}
		"checks-problems" => {
			a.step = Step::Checks;
			a.need_webview = true;
			a.checks = vec![
				row(Status::Ok, "checks.windowsOk", &[("ver", "10")]),
				row(Status::Ok, "checks.diskOk", &disk),
				row(Status::Ok, "checks.accessOk", &[]),
				row(Status::Warn, "checks.webviewWarn", &[]),
				row(Status::Error, "checks.closedErr", &[]),
				row(Status::Ok, "checks.netOk", &[]),
			];
		}
		"checks-errors" => {
			a.step = Step::Checks;
			a.need_webview = true;
			a.checks = vec![
				row(Status::Error, "checks.windowsErr", &[]),
				row(
					Status::Error,
					"checks.diskErr",
					&[("free", &size(lang, 150 << 20)), ("need", &need)],
				),
				row(Status::Error, "checks.accessErr", &[]),
				row(Status::Warn, "checks.webviewWarn", &[]),
				row(Status::Ok, "checks.closedOk", &[]),
				row(Status::Warn, "checks.netWarn", &[]),
			];
		}
		"webview" => {
			a.step = Step::WebView;
			a.need_webview = true;
		}
		"webview-running" => {
			a.step = Step::WebView;
			a.need_webview = true;
			a.wv = Wv::Running(-42.0);
		}
		"webview-wait" => {
			a.step = Step::WebView;
			a.need_webview = true;
			a.wv = Wv::Running(-42.0);
			a.modal = Some(Modal::WaitWebView);
		}
		"webview-done" => {
			a.step = Step::WebView;
			a.need_webview = true;
			a.wv = Wv::Done("131.0.2903.112".into(), 0.0);
		}
		"webview-error" => {
			a.step = Step::WebView;
			a.need_webview = true;
			a.wv = Wv::Error("exit code 0x80072ee7".into());
			a.details_open = true;
		}
		"install" => {
			a.step = Step::Install;
			a.progress = 0.42;
			a.phases = [Status::Running, Status::Waiting, Status::Waiting];
		}
		"install-error" => {
			a.step = Step::Install;
			a.failure = failure(
				"err.copyTitle",
				"err.copyText",
				r"C:\Users\User\AppData\Local\Programs\LeeLauncher\LeeLauncher.exe: Отказано в доступе. (os error 5)",
				Some(("otherFolder", "checks.otherFolder")),
			);
			a.details_open = true;
		}
		"install-system" => {
			a.step = Step::Install;
			a.failure = failure(
				"err.systemTitle",
				"err.systemText",
				"os error 5",
				Some(("otherFolder", "checks.otherFolder")),
			);
		}
		"install-rollback" => {
			a.step = Step::Install;
			a.stuck = true;
			a.failure = failure(
				"err.rollbackTitle",
				"err.rollbackText",
				r"C:\Users\User\AppData\Local\Programs\LeeLauncher\LeeLauncher.exe: Отказано в доступе. (os error 5)",
				Some(("cancel", "common.close")),
			);
			a.details_open = true;
		}
		"install-space" => {
			a.step = Step::Install;
			a.failure = failure(
				"err.spaceTitle",
				"err.spaceText",
				"os error 112",
				Some(("otherFolder", "checks.otherFolder")),
			);
		}
		"test" => {
			a.step = Step::Test;
			a.test = [Status::Ok, Status::Running, Status::Waiting];
			let secs = if lang == Lang::Ru { "1,8" } else { "1.8" };
			a.test_hint[0] = tf(lang, "test.startsOk", &[("t", secs)]);
		}
		"test-error" => {
			a.step = Step::Test;
			a.failure = failure(
				"err.testTitle",
				"err.testText",
				"exit code 2\nerror=timeout",
				Some(("logs", "err.logs")),
			);
		}
		"test-webview" => {
			a.step = Step::Test;
			a.failure = failure(
				"err.wvTitle",
				"err.wvText",
				&"exit code 3\n".repeat(9),
				None,
			);
			a.details_open = true;
		}
		"done" => a.step = Step::Done,
		"done-failed" => {
			a.step = Step::Done;
			a.test_failed = true;
		}
		"done-updated" => {
			a.step = Step::Done;
			a.existing = existing(&a, "0.0.9");
			a.desktop = false;
			a.start_menu = false;
		}
		"cancel" => {
			a.step = Step::Install;
			a.progress = 0.7;
			a.phases = [Status::Ok, Status::Running, Status::Waiting];
			a.modal = Some(Modal::Cancel);
		}
		"uninstall" | "uninstall-data" => {
			a.mode = Mode::Uninstall;
			a.data_size = Some(3_400_000_000);
			a.delete_data = name == "uninstall-data";
		}
		"uninstall-running" => {
			a.mode = Mode::Uninstall;
			a.un = Un::Running(0.0);
		}
		"uninstall-done" | "uninstall-done-all" => {
			a.mode = Mode::Uninstall;
			a.un = Un::Done;
			a.delete_data = name == "uninstall-done-all";
		}
		"uninstall-error" => {
			a.mode = Mode::Uninstall;
			a.un = Un::Error("LeeLauncher.exe: os error 32".into());
			a.details_open = true;
		}
		"uninstall-open" => {
			a.mode = Mode::Uninstall;
			a.un = Un::Open;
		}
		"silent" => {
			a.mode = Mode::Silent;
			a.progress = 0.64;
		}
		"silent-error" => {
			a.mode = Mode::Silent;
			a.silent_error = Some("self-test 2".into());
		}
		"silent-open" | "silent-busy" => {
			a.mode = Mode::Silent;
			a.silent_error = Some(String::new());
			a.silent_cause = if name == "silent-open" {
				Cause::Open
			} else {
				Cause::Busy
			};
		}
		"silent-rollback" => {
			a.mode = Mode::Silent;
			a.silent_error = Some("self-test 2".into());
			a.stuck = true;
		}
		_ => {}
	}
	a
}

const SCREENS: &[&str] = &[
	"start",
	"start-error",
	"start-error-admin",
	"start-space",
	"no-payload",
	"existing",
	"existing-same",
	"existing-newer",
	"checks",
	"checks-ok",
	"checks-problems",
	"checks-errors",
	"webview",
	"webview-running",
	"webview-wait",
	"webview-done",
	"webview-error",
	"install",
	"install-error",
	"install-space",
	"install-system",
	"install-rollback",
	"cancel",
	"test",
	"test-error",
	"test-webview",
	"done",
	"done-updated",
	"done-failed",
	"uninstall",
	"uninstall-data",
	"uninstall-running",
	"uninstall-done",
	"uninstall-done-all",
	"uninstall-error",
	"uninstall-open",
	"silent",
	"silent-error",
	"silent-rollback",
	"silent-open",
	"silent-busy",
];

/// Экран и элемент в фокусе клавиатуры.
const FOCUSED: &[(&str, &str)] = &[
	("start", "lang:0"),
	("start", "change"),
	("start", "desktop"),
	("start", "next"),
	("existing", "choice:0"),
	("existing", "choice:1"),
	("checks-problems", "closeApp"),
	("install-error", "copy"),
	("cancel", "modal:stay"),
	("done", "win:close"),
	("uninstall", "deleteData"),
	("silent-error", "next"),
];

#[derive(Clone, Copy, Default)]
struct View<'a> {
	dark: bool,
	scale: f32,
	focus: Option<&'a str>,
	win10: bool,
}

/// Рисует экран в файл и отдаёт порядок обхода клавишей Tab.
fn render(
	gfx: &Gfx,
	wic: &IWICImagingFactory,
	app: &mut App,
	view: View,
	out: &Path,
) -> Result<Vec<String>> {
	let scale = view.scale;
	let (w, h) = app.size();
	let (pw, ph) = ((w * scale).round() as u32, (h * scale).round() as u32);
	unsafe {
		let bitmap =
			wic.CreateBitmap(pw, ph, &GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad)?;
		let props = D2D1_RENDER_TARGET_PROPERTIES {
			pixelFormat: D2D1_PIXEL_FORMAT {
				format: windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
				alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
			},
			dpiX: 96.0 * scale,
			dpiY: 96.0 * scale,
			..Default::default()
		};
		let rt = gfx.d2d.CreateWicBitmapRenderTarget(&bitmap, &props)?;
		rt.BeginDraw();
		let input = Input {
			focus: view.focus.map(str::to_owned),
			focus_visible: view.focus.is_some(),
			..Default::default()
		};
		let mut ui = Ui {
			c: Canvas::new(&rt, gfx),
			p: Palette::get(view.dark),
			lang: app.lang,
			input: &input,
			now: 0.3,
			reduced: true,
			regions: Vec::new(),
			focusable: Vec::new(),
			animating: false,
			win10: view.win10,
		};
		app.paint(&mut ui);
		let focusable = std::mem::take(&mut ui.focusable);
		rt.EndDraw(None, None)?;

		let stream = wic.CreateStream()?;
		stream.InitializeFromFilename(&HSTRING::from(out.as_os_str()), 0x4000_0000)?;
		let encoder = wic.CreateEncoder(&GUID_ContainerFormatPng, std::ptr::null())?;
		encoder.Initialize(&stream, WICBitmapEncoderNoCache)?;
		let mut frame = None;
		encoder.CreateNewFrame(&mut frame, std::ptr::null_mut())?;
		let frame = frame.unwrap();
		frame.Initialize(None)?;
		frame.SetSize(pw, ph)?;
		let mut format: GUID = GUID_WICPixelFormat32bppBGRA;
		frame.SetPixelFormat(&mut format)?;
		frame.WriteSource(&bitmap, std::ptr::null())?;
		frame.Commit()?;
		encoder.Commit()?;
		Ok(focusable)
	}
}

/// Все экраны на двух языках и в двух темах, часть — в других масштабах, с фокусом и с краем
/// окна Windows 10.
pub fn run(dir: &Path) -> Result<Vec<PathBuf>> {
	crate::sys::com_init();
	std::fs::create_dir_all(dir).ok();
	let gfx = Gfx::new()?;
	let wic: IWICImagingFactory =
		unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)? };
	let mut out = Vec::new();
	let mut shot = |name: &str, lang: Lang, suffix: &str, view: View| -> Result<()> {
		for dark in [false, true] {
			let theme = if dark { "dark" } else { "light" };
			let path = dir.join(format!("{name}{suffix}-{theme}.png"));
			render(
				&gfx,
				&wic,
				&mut state(name, lang),
				View { dark, ..view },
				&path,
			)?;
			out.push(path);
		}
		Ok(())
	};
	let view = View {
		scale: 1.0,
		..Default::default()
	};
	for name in SCREENS {
		shot(name, Lang::Ru, "", view)?;
		shot(name, Lang::En, "-en", view)?;
		for (suffix, scale) in [("-125", 1.25), ("-150", 1.5)] {
			shot(name, Lang::Ru, suffix, View { scale, ..view })?;
		}
	}
	for (name, focus) in FOCUSED {
		let suffix = format!("-focus-{}", focus.replace(':', "-"));
		let focus = Some(*focus);
		shot(name, Lang::Ru, &suffix, View { focus, ..view })?;
	}
	for name in ["start", "silent"] {
		shot(
			name,
			Lang::Ru,
			"-win10",
			View {
				win10: true,
				..view
			},
		)?;
	}
	Ok(out)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn tab_goes_down_the_content_then_along_the_buttons() {
		crate::sys::com_init();
		let gfx = Gfx::new().unwrap();
		let wic: IWICImagingFactory =
			unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
				.unwrap();
		let path = std::env::temp_dir().join(format!("ll-preview-{}.png", std::process::id()));
		let view = View {
			scale: 1.0,
			..Default::default()
		};
		let order =
			|name: &str| render(&gfx, &wic, &mut state(name, Lang::Ru), view, &path).unwrap();
		assert_eq!(
			order("start"),
			[
				"lang:0",
				"change",
				"desktop",
				"startMenu",
				"cancel",
				"next",
				"win:min",
				"win:close"
			]
		);
		assert_eq!(
			order("existing"),
			["choice:0", "cancel", "next", "win:min", "win:close"]
		);
		assert_eq!(
			order("uninstall"),
			["deleteData", "cancel", "next", "win:min", "win:close"]
		);
		assert_eq!(order("cancel"), ["modal:stop", "modal:stay"]);
		assert_eq!(order("silent-error"), ["copy", "openPrevious", "next"]);
		let _ = std::fs::remove_file(&path);
	}
}
