//! Состояние установщика, отрисовка экранов и действия.

use std::cmp::Ordering as Order;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::gfx::{Align, Rect, Weight};
use crate::install::{self, InstallError, Placement, Shortcuts, Stage, Stuck, Undo};
use crate::sys::{self, Existing};
use crate::text::{Lang, size, t, tf};
use crate::ui::{BUTTON_H, Row, Status, Ui, Variant};

pub const W: f32 = 760.0;
pub const H: f32 = 480.0;
pub const SILENT_W: f32 = 400.0;
pub const SILENT_H: f32 = 168.0;
/// Блок с шагами.
const SIDE: Rect = Rect::new(16.0, 16.0, 216.0, H - 32.0);
/// Сколько видна проверка без замечаний, прежде чем мастер пойдёт дальше сам.
/// Сколько тихое обновление ждёт другой установщик.
const OTHER_SETUP_WAIT: Duration = Duration::from_secs(30);
const READ_SECS: f64 = 0.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Step {
	/// Язык, папка и ярлыки или выбор «обновить / удалить».
	Start,
	Checks,
	WebView,
	Install,
	Test,
	Done,
}

const STEPS: [(Step, &str); 6] = [
	(Step::Start, "step.start"),
	(Step::Checks, "step.checks"),
	(Step::WebView, "step.webview"),
	(Step::Install, "step.install"),
	(Step::Test, "step.test"),
	(Step::Done, "step.done"),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
	Wizard,
	Uninstall,
	Silent,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Wv {
	Explain,
	Running(f64),
	Error(String),
	Done(String, f64),
}

#[derive(Clone, Debug)]
pub struct Failure {
	pub title: &'static str,
	pub text: String,
	pub details: String,
	/// Второе действие в подвале: id и текст.
	pub second: Option<(&'static str, &'static str)>,
	/// Чинит переустановка WebView2, а не повтор.
	pub webview: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Un {
	Confirm,
	Running(f32),
	Done,
	Error(String),
	/// Лаунчер открыт, удалять рано.
	Open,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Modal {
	Cancel,
	WaitWebView,
}

/// Сообщения от фоновых задач.
pub enum Event {
	/// Первое число — номер прогона проверок: ответы прошлого прогона не нужны.
	Check(u32, usize, Status, String),
	ChecksDone(u32),
	WebView(Result<String, String>),
	Progress(f32),
	Phase(usize, Status),
	Installed(Result<Box<Undo>, install::Failed>),
	Tested(Result<(u64, String), (i32, String)>),
	DataSize(u64),
	Uninstalled(Result<(), String>),
	SilentDone(Result<(), SilentError>),
}

/// Почему тихое обновление не вышло.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cause {
	/// Лаунчер не закрылся.
	Open,
	/// Работает другой установщик.
	Busy,
	Other,
}

/// Обновить не вышло; `stuck` — и прежнюю версию вернуть не удалось.
pub struct SilentError {
	cause: Cause,
	details: String,
	stuck: Option<Box<Undo>>,
}

struct FooterButton {
	id: &'static str,
	label: String,
	variant: Variant,
	enabled: bool,
	icon: Option<&'static str>,
	spin: bool,
}

pub type Send = Arc<dyn Fn(Event) + std::marker::Send + Sync>;

/// Запускает фоновую задачу; в режиме снимков задач нет.
pub type Spawner =
	Arc<dyn Fn(Box<dyn FnOnce(Send) + std::marker::Send>) + std::marker::Send + Sync>;

pub struct App {
	pub lang: Lang,
	pub mode: Mode,
	pub step: Step,
	pub step_at: f64,
	pub now: f64,
	pub existing: Option<Existing>,
	/// 0 — обновить/переустановить, 1 — удалить.
	pub choice: usize,
	pub dir: PathBuf,
	pub dir_error: Option<&'static str>,
	pub desktop: bool,
	pub start_menu: bool,

	pub free: Option<u64>,
	pub checks: Vec<(Status, String)>,
	pub checks_running: bool,
	pub need_webview: bool,
	pub webview: Option<String>,
	pub wv: Wv,
	pub progress: f32,
	pub phases: [Status; 3],
	pub test: [Status; 3],
	pub test_hint: [String; 3],
	pub failure: Option<Failure>,
	pub details_open: bool,
	pub copied_at: Option<f64>,
	pub modal: Option<Modal>,
	pub un: Un,
	pub delete_data: bool,
	pub data_size: Option<u64>,
	pub silent_error: Option<String>,
	pub silent_cause: Cause,
	pub relaunch_args: Vec<String>,
	pub relaunch: bool,
	pub close: bool,
	/// Держится тихим обновлением, пока оно меняет файлы. Мастер берёт свой в `main`.
	lock: Arc<Mutex<Option<sys::Lock>>>,
	/// Папку создал наш установщик: узнаём до первой попытки удаления.
	dir_created: Option<bool>,
	/// Идёт установка, пробный запуск или удаление.
	busy: bool,
	system: Arc<dyn sys::System>,
	/// Чем вернуть всё как было: установка не завершена или откат не удался.
	undo: Option<Box<Undo>>,
	/// Откат не удался, в системе осталась часть новой версии.
	pub stuck: bool,
	cancel: Arc<AtomicBool>,
	child: Arc<Mutex<Option<std::process::Child>>>,
	recheck_at: Option<f64>,
	checks_run: u32,
	/// Когда идти дальше самим: проверка прошла без замечаний.
	advance_at: Option<f64>,
	/// Сюда вернулись кнопкой «Назад»: сами дальше не идём.
	stay: bool,
	/// Завершили, хотя пробный запуск не прошёл.
	pub test_failed: bool,
	/// Прокрутка подробностей ошибки и её предел.
	scroll: f32,
	scroll_max: f32,
	/// Папка с данными лаунчера, её показываем после удаления.
	pub data_dir: PathBuf,
	spawn: Option<Spawner>,
	pub hwnd: isize,
}

impl App {
	pub fn new(mode: Mode, lang: Lang, spawn: Option<Spawner>) -> App {
		App {
			lang,
			mode,
			step: Step::Start,
			step_at: -1.0,
			now: 0.0,
			existing: None,
			choice: 0,
			dir: PathBuf::new(),
			dir_error: None,
			desktop: true,
			start_menu: true,

			free: None,
			checks: Vec::new(),
			checks_running: false,
			need_webview: false,
			webview: None,
			wv: Wv::Explain,
			progress: 0.0,
			phases: [Status::Waiting; 3],
			test: [Status::Waiting; 3],
			test_hint: Default::default(),
			failure: None,
			details_open: false,
			copied_at: None,
			modal: None,
			un: Un::Confirm,
			delete_data: false,
			data_size: None,
			silent_error: None,
			silent_cause: Cause::Other,
			lock: Arc::default(),
			dir_created: None,
			relaunch_args: Vec::new(),
			relaunch: true,
			close: false,
			busy: false,
			system: Arc::new(sys::User),
			undo: None,
			stuck: false,
			cancel: Arc::new(AtomicBool::new(false)),
			child: Arc::new(Mutex::new(None)),
			recheck_at: None,
			checks_run: 0,
			advance_at: None,
			stay: false,
			test_failed: false,
			scroll: 0.0,
			scroll_max: 0.0,
			data_dir: sys::data_dirs()[0].clone(),
			spawn,
			hwnd: 0,
		}
	}

	pub fn size(&self) -> (f32, f32) {
		match self.mode {
			Mode::Silent => (SILENT_W, SILENT_H),
			_ => (W, H),
		}
	}

	fn run(&self, job: impl FnOnce(Send) + std::marker::Send + 'static) {
		if let Some(spawn) = &self.spawn {
			spawn(Box::new(job));
		}
	}

	fn go(&mut self, step: Step) {
		self.step = step;
		self.step_at = self.now;
		self.failure = None;
		self.details_open = false;
		self.recheck_at = None;
		self.advance_at = None;
		self.stay = false;
		self.scroll = 0.0;
		// Вопрос «прервать?» не должен пережить то, что он прерывает.
		self.modal = None;
		match step {
			Step::Checks => self.start_checks(),
			Step::Install => self.start_install(),
			Step::Test => self.start_test(),
			Step::Start => self.refresh_free(),
			_ => {}
		}
	}

	pub fn refresh_free(&mut self) {
		if self.spawn.is_some() {
			self.free = sys::disk_free(&self.dir);
		}
	}

	pub fn update_mode(&self) -> bool {
		self.existing.is_some() && self.choice == 0
	}

	/// Первый шаг — выбор действия с прежней установкой.
	fn has_choice(&self) -> bool {
		self.existing.is_some()
	}

	// --- ввод ---

	pub fn click(&mut self, id: &str) {
		if self.close || !self.offered(id) {
			return;
		}
		match id {
			"win:min" => {}
			"win:close" | "esc" => self.escape(),
			"details" => {
				self.details_open = !self.details_open;
				self.scroll = 0.0;
			}
			"copy" => {
				if let Some(f) = &self.failure {
					sys::set_clipboard(None, &f.details);
				} else if let Wv::Error(d) = &self.wv {
					sys::set_clipboard(None, d);
				} else if let Some(e) = self.silent_error.clone().or_else(|| match &self.un {
					Un::Error(e) => Some(e.clone()),
					_ => None,
				}) {
					sys::set_clipboard(None, &e);
				}
				self.copied_at = Some(self.now);
			}
			"lang:0" => self.lang = Lang::Ru,
			"lang:1" => self.lang = Lang::En,
			"choice:0" => self.choice = 0,
			"choice:1" => self.choice = 1,
			"desktop" => self.desktop = !self.desktop,
			"startMenu" => self.start_menu = !self.start_menu,
			"change" => self.change_folder(),
			"deleteData" => self.delete_data = !self.delete_data,
			"wvSite" => sys::open(sys::WEBVIEW2_ABOUT_URL),
			"closeApp" => {
				let pids = sys::launcher_pids(&self.dir);
				sys::close_windows_of(&pids);
				self.recheck_at = Some(self.now + 1.0);
			}
			"otherFolder" => self.go(Step::Start),
			"logs" => sys::open(&sys::data_dirs()[0].join("logs").to_string_lossy()),
			"finishAnyway" => {
				self.finish_install();
				self.test_failed = true;
			}
			"wvReinstall" => {
				// Дальше установка пойдёт заново, а окно могут и закрыть.
				if self.rollback() {
					self.wv = Wv::Explain;
					self.go(Step::WebView);
				}
			}
			"modal:stay" => self.modal = None,
			"modal:stop" => self.abort(),
			"openFolder" => sys::open(&sys::data_dirs()[0].to_string_lossy()),
			"openPrevious" => {
				self.launch();
				self.close = true;
			}
			"back" => self.back(),
			"next" => self.next(),
			"cancel" => self.escape(),
			_ => {}
		}
	}

	/// Кнопка снизу или в вопросе действует, только пока она на экране.
	fn offered(&self, id: &str) -> bool {
		let footer = matches!(
			id,
			"next"
				| "cancel"
				| "back"
				| "finishAnyway"
				| "wvReinstall"
				| "wvSite"
				| "logs"
				| "openPrevious"
				| "openFolder"
				| "modal:stay"
				| "modal:stop"
		);
		!footer || self.buttons().iter().any(|b| b.id == id && b.enabled)
	}

	/// Идёт работа, которую нельзя обрывать выключением компьютера.
	pub fn writing(&self) -> bool {
		self.busy
	}

	/// Windows завершает сеанс: возвращаем всё как было, пока процесс жив.
	/// `wait` отдаёт следующее сообщение задачи или `None`, когда ждать больше нельзя.
	pub fn end_session(&mut self, mut wait: impl FnMut() -> Option<Event>) {
		self.relaunch = false;
		self.cancel.store(true, Ordering::SeqCst);
		self.kill_child();
		while self.busy {
			let Some(ev) = wait() else {
				break;
			};
			self.on_event(ev);
		}
		if let Some(undo) = self.undo.as_mut() {
			let _ = undo.rollback(self.system.as_ref());
		}
	}

	fn kill_child(&self) {
		if let Ok(mut child) = self.child.lock()
			&& let Some(c) = child.as_mut()
		{
			let _ = c.kill();
			let _ = c.wait();
		}
	}

	fn buttons(&self) -> Vec<FooterButton> {
		if self.mode == Mode::Silent {
			self.silent_buttons()
		} else if let Some(m) = self.modal {
			self.modal_buttons(m)
		} else {
			self.footer_buttons()
		}
	}

	/// Enter без фокуса: главная кнопка, если она есть. Удаление и отмена так не нажимаются.
	pub fn default_action(&mut self) {
		let main = self
			.buttons()
			.into_iter()
			.find(|b| b.variant == Variant::Primary && b.enabled);
		if let Some(b) = main {
			self.click(b.id);
		}
	}

	/// Куда встаёт фокус клавиатуры на новом экране.
	pub fn default_focus(&self) -> Option<String> {
		if self.mode == Mode::Uninstall && self.un == Un::Confirm {
			return Some("cancel".into());
		}
		if self.mode == Mode::Wizard
			&& self.step == Step::Start
			&& self.failure.is_none()
			&& self.has_choice()
		{
			return Some(format!("choice:{}", self.choice));
		}
		self.buttons()
			.into_iter()
			.find(|b| b.variant == Variant::Primary && b.enabled)
			.map(|b| b.id.to_owned())
	}

	/// Меняется вместе с экраном, но не с его мелкими состояниями.
	pub fn screen(&self) -> (u8, Step, u8, bool) {
		let state = match self.mode {
			Mode::Silent => self.silent_error.is_some() as u8,
			Mode::Uninstall => match self.un {
				Un::Confirm => 0,
				Un::Running(_) => 1,
				Un::Done => 2,
				Un::Error(_) | Un::Open => 3,
			},
			Mode::Wizard if self.failure.is_some() => 1,
			Mode::Wizard if self.step == Step::WebView => match self.wv {
				Wv::Explain => 2,
				Wv::Running(_) => 3,
				Wv::Error(_) => 4,
				Wv::Done(..) => 5,
			},
			Mode::Wizard => 0,
		};
		(self.mode as u8, self.step, state, self.modal.is_some())
	}

	/// Прокрутка подробностей ошибки.
	pub fn scroll(&mut self, by: f32) {
		self.scroll = (self.scroll + by).clamp(0.0, self.scroll_max);
	}

	pub fn escape(&mut self) {
		if self.modal.is_some() {
			self.modal = None;
			return;
		}
		match self.mode {
			// Закрыли окно с ошибкой — как «Открыть прежнюю».
			Mode::Silent if self.silent_error.is_some() => {
				let back = match self.undo.as_mut() {
					Some(undo) => undo.rollback(self.system.as_ref()).is_ok(),
					None => true,
				};
				if back && self.relaunch {
					self.launch();
				}
				self.close = true;
			}
			Mode::Silent => {}
			Mode::Uninstall => {
				if !matches!(self.un, Un::Running(_)) {
					self.close = true;
				}
			}
			Mode::Wizard => match self.step {
				Step::WebView if matches!(self.wv, Wv::Running(_)) => {
					self.modal = Some(Modal::WaitWebView)
				}
				Step::Install | Step::Test if self.failure.is_none() => {
					self.modal = Some(Modal::Cancel)
				}
				Step::Install | Step::Test => self.abort(),
				_ => self.close = true,
			},
		}
	}

	/// Стрелки на сегментах и вариантах.
	pub fn arrow(&mut self, focus: &str, forward: bool) -> Option<String> {
		if focus.starts_with("lang:") {
			self.lang = if forward { Lang::En } else { Lang::Ru };
			return Some(format!("lang:{}", if forward { 1 } else { 0 }));
		}
		if focus.starts_with("choice:") {
			self.choice = if forward { 1 } else { 0 };
			return Some(format!("choice:{}", self.choice));
		}
		None
	}

	fn change_folder(&mut self) {
		let owner = (self.hwnd != 0).then_some(windows::Win32::Foundation::HWND(self.hwnd as _));
		if let Some(chosen) = sys::pick_folder(owner, &self.dir) {
			let mut protected = sys::program_files();
			protected.retain(|p| !p.as_os_str().is_empty());
			match install::place(&chosen, &sys::data_dirs(), &protected) {
				Placement::Ok(dir) => {
					self.dir = dir;
					self.dir_error = None;
				}
				Placement::DataFolder => self.dir_error = Some("folder.errData"),
				Placement::NeedsAdmin => self.dir_error = Some("folder.errAdmin"),
				Placement::DriveRoot => self.dir_error = Some("folder.errRoot"),
			}
			self.refresh_free();
		}
	}

	fn back(&mut self) {
		match self.step {
			Step::Checks => self.go(Step::Start),
			Step::WebView if !matches!(self.wv, Wv::Running(_) | Wv::Done(..)) => {
				self.go(Step::Checks);
				// Иначе «Назад» сразу вернёт сюда же.
				self.stay = true;
			}
			_ => {}
		}
	}

	pub fn next_enabled(&self) -> bool {
		match self.step {
			Step::Start => self.has_choice() || self.dir_error.is_none(),
			Step::Checks => {
				!self.checks_running
					&& !self
						.checks
						.iter()
						.any(|(s, _)| *s == Status::Error || *s == Status::Running)
					&& !(self.need_webview
						&& self.checks.get(5).is_some_and(|(s, _)| *s != Status::Ok))
			}
			Step::WebView => !matches!(self.wv, Wv::Running(_) | Wv::Done(..)),
			Step::Install | Step::Test => self.failure.is_some(),
			_ => true,
		}
	}

	fn next(&mut self) {
		match self.mode {
			Mode::Uninstall => {
				match self.un {
					Un::Confirm => self.start_uninstall(),
					Un::Error(_) | Un::Open => self.start_uninstall(),
					Un::Done => self.close = true,
					_ => {}
				}
				return;
			}
			Mode::Silent => {
				self.start_silent();
				return;
			}
			Mode::Wizard => {}
		}
		if !self.next_enabled() {
			return;
		}
		match self.step {
			Step::Start => {
				if !install::has_payload()
					&& self.spawn.is_some()
					&& !(self.has_choice() && self.choice == 1)
				{
					self.failure = Some(Failure {
						title: "err.payloadTitle",
						text: t(self.lang, "err.payloadText").to_owned(),
						details: "payload".into(),
						second: None,
						webview: false,
					});
					return;
				}
				if self.has_choice()
					&& let Some(e) = &self.existing
				{
					self.dir = e.dir.clone();
					if self.choice == 1 {
						self.mode = Mode::Uninstall;
						self.un = Un::Confirm;
						self.start_data_size();
						return;
					}
				}
				self.go(Step::Checks);
			}
			Step::Checks => {
				if self.need_webview {
					self.wv = Wv::Explain;
					self.go(Step::WebView);
				} else {
					self.go(Step::Install);
				}
			}
			Step::WebView => self.start_webview(),
			Step::Install => self.go(Step::Install),
			Step::Test => self.go(Step::Test),
			Step::Done => {
				self.launch();
				self.close = true;
			}
		}
	}

	pub fn launch(&self) {
		let exe = self.dir.join(sys::EXE);
		let mut cmd = std::process::Command::new(&exe);
		if self.mode == Mode::Silent {
			cmd.args(&self.relaunch_args);
		} else {
			cmd.args(["--lang", self.lang.code()]);
		}
		cmd.current_dir(&self.dir);
		let _ = cmd.spawn();
	}

	/// Прервать установку: вернуть всё как было и закрыть окно.
	fn abort(&mut self) {
		self.modal = None;
		self.cancel.store(true, Ordering::SeqCst);
		self.kill_child();
		if !self.busy {
			self.leave();
		}
	}

	/// Откат перед закрытием. Не вышло — окно остаётся с ошибкой, второй раз закрывается.
	fn leave(&mut self) {
		let warned = self.stuck;
		if self.rollback() || warned {
			self.close = true;
		}
	}

	/// `false` — вернуть всё не удалось, на экране ошибка.
	fn rollback(&mut self) -> bool {
		let Some(mut undo) = self.undo.take() else {
			return true;
		};
		match undo.rollback(self.system.as_ref()) {
			Ok(()) => {
				self.stuck = false;
				true
			}
			Err(reason) => {
				self.show_stuck(undo, reason);
				false
			}
		}
	}

	fn show_stuck(&mut self, undo: Box<Undo>, details: String) {
		self.undo = Some(undo);
		self.stuck = true;
		self.modal = None;
		self.step = Step::Install;
		self.failure = Some(Failure {
			title: "err.rollbackTitle",
			text: t(self.lang, "err.rollbackText").into(),
			details,
			second: Some(("cancel", "common.close")),
			webview: false,
		});
	}

	// --- проверки ---

	fn start_checks(&mut self) {
		self.checks = vec![(Status::Waiting, String::new()); 5];
		self.checks_running = true;
		self.need_webview = false;
		self.checks_run += 1;
		let run = self.checks_run;
		let dir = self.dir.clone();
		let lang = self.lang;
		self.run(move |send| {
			let pause = Duration::from_millis(300);
			let row = |i: usize, s: Status, h: String| send(Event::Check(run, i, s, h));
			row(0, Status::Running, t(lang, "checks.checking").into());
			std::thread::sleep(pause);
			let (_, _, name) = sys::windows_version();
			if sys::windows_supported() {
				row(
					0,
					Status::Ok,
					tf(lang, "checks.windowsOk", &[("ver", name)]),
				);
			} else {
				row(0, Status::Error, t(lang, "checks.windowsErr").into());
			}
			row(1, Status::Running, t(lang, "checks.checking").into());
			std::thread::sleep(pause);
			let need = size(lang, install::NEED_BYTES);
			match sys::disk_free(&dir) {
				Some(free) if free >= install::NEED_BYTES => row(
					1,
					Status::Ok,
					tf(
						lang,
						"checks.diskOk",
						&[("free", &size(lang, free)), ("need", &need)],
					),
				),
				Some(free) => row(
					1,
					Status::Error,
					tf(
						lang,
						"checks.diskErr",
						&[("free", &size(lang, free)), ("need", &need)],
					),
				),
				None => row(1, Status::Error, t(lang, "checks.accessErr").into()),
			}
			row(2, Status::Running, t(lang, "checks.checking").into());
			std::thread::sleep(pause);
			if sys::can_write(&dir) {
				row(2, Status::Ok, t(lang, "checks.accessOk").into());
			} else {
				row(2, Status::Error, t(lang, "checks.accessErr").into());
			}
			row(3, Status::Running, t(lang, "checks.checking").into());
			std::thread::sleep(pause);
			match sys::webview2_version() {
				Some(v) => row(3, Status::Ok, tf(lang, "checks.webviewOk", &[("v", &v)])),
				None => row(3, Status::Warn, t(lang, "checks.webviewWarn").into()),
			}
			row(4, Status::Running, t(lang, "checks.checking").into());
			std::thread::sleep(pause);
			if sys::launcher_pids(&dir).is_empty() {
				row(4, Status::Ok, t(lang, "checks.closedOk").into());
			} else {
				row(4, Status::Error, t(lang, "checks.closedErr").into());
			}
			if sys::webview2_version().is_none() {
				row(5, Status::Running, t(lang, "checks.checking").into());
				std::thread::sleep(pause);
				if sys::network_ok() {
					row(5, Status::Ok, t(lang, "checks.netOk").into());
				} else {
					row(5, Status::Warn, t(lang, "checks.netWarn").into());
				}
			}
			send(Event::ChecksDone(run));
		});
	}

	/// Повторные проверки: лаунчер закрыт (раз в 2 с), сеть (раз в 5 с).
	pub fn tick(&mut self, now: f64) {
		self.now = now;
		if self.copied_at.is_some_and(|t| now - t > 1.5) {
			self.copied_at = None;
		}
		if let Wv::Done(_, at) = self.wv
			&& self.step == Step::WebView
			&& now - at > 0.6
		{
			self.wv = Wv::Explain;
			self.need_webview = false;
			self.go(Step::Install);
		}
		if self.step == Step::Checks && self.advance_at.is_some_and(|t| now >= t) {
			self.next();
			return;
		}
		let Some(at) = self.recheck_at else {
			return;
		};
		if now < at || self.step != Step::Checks || self.checks_running {
			return;
		}
		self.recheck_at = None;
		let run = self.checks_run;
		let dir = self.dir.clone();
		let lang = self.lang;
		let launcher = self.checks.get(4).is_some_and(|(s, _)| *s == Status::Error);
		let net = self.checks.get(5).is_some_and(|(s, _)| *s == Status::Warn);
		self.run(move |send| {
			if launcher {
				if sys::launcher_pids(&dir).is_empty() {
					send(Event::Check(
						run,
						4,
						Status::Ok,
						t(lang, "checks.closedOk").into(),
					));
				} else {
					send(Event::Check(
						run,
						4,
						Status::Error,
						t(lang, "checks.closedErr").into(),
					));
				}
			}
			if net {
				if sys::network_ok() {
					send(Event::Check(
						run,
						5,
						Status::Ok,
						t(lang, "checks.netOk").into(),
					));
				} else {
					send(Event::Check(
						run,
						5,
						Status::Warn,
						t(lang, "checks.netWarn").into(),
					));
				}
			}
		});
	}

	pub fn needs_tick(&self) -> bool {
		self.recheck_at.is_some()
			|| self.advance_at.is_some()
			|| self.copied_at.is_some()
			|| matches!(self.wv, Wv::Done(..) | Wv::Running(_))
	}

	/// Проверка закончилась или строка обновилась: ждать, проверить снова или идти дальше.
	fn checks_updated(&mut self) {
		if self.step != Step::Checks || self.checks_running {
			return;
		}
		if self.checks.iter().all(|(s, _)| *s == Status::Ok) {
			if !self.stay {
				self.advance_at = Some(self.now + READ_SECS);
			}
			return;
		}
		let launcher = self.checks.get(4).is_some_and(|(s, _)| *s == Status::Error);
		let net = self.checks.get(5).is_some_and(|(s, _)| *s == Status::Warn);
		if launcher {
			self.recheck_at = Some(self.now + 2.0);
		} else if net {
			self.recheck_at = Some(self.now + 5.0);
		}
	}

	// --- WebView2 ---

	fn start_webview(&mut self) {
		self.wv = Wv::Running(self.now);
		let exe = std::env::current_exe().ok();
		self.run(move |send| send(Event::WebView(install_webview(exe.as_deref()))));
	}

	// --- установка ---

	fn start_install(&mut self) {
		self.progress = 0.0;
		self.phases = [Status::Running, Status::Waiting, Status::Waiting];
		self.cancel.store(false, Ordering::SeqCst);
		self.stuck = false;
		self.busy = true;
		let dir = self.dir.clone();
		let system = self.system.clone();
		let pending = self.undo.take();
		let shortcuts = if self.update_mode() {
			let s = install::current_shortcuts(system.as_ref());
			(self.desktop, self.start_menu) = (s.desktop, s.start_menu);
			s
		} else {
			Shortcuts {
				desktop: self.desktop,
				start_menu: self.start_menu,
			}
		};
		self.run(move |send| {
			let result = install_all(system.as_ref(), &dir, shortcuts, pending, &send);
			send(Event::Installed(result));
		});
	}

	fn start_test(&mut self) {
		self.test = [Status::Running, Status::Waiting, Status::Waiting];
		self.test_hint = Default::default();
		self.busy = true;
		let dir = self.dir.clone();
		let lang = self.lang;
		let child = self.child.clone();
		self.run(move |send| send(Event::Tested(self_test(&dir, lang, &child))));
	}

	fn finish_install(&mut self) {
		if let Some(undo) = self.undo.take() {
			undo.commit();
		}
		self.go(Step::Done);
	}

	// --- удаление ---

	pub fn start_data_size(&mut self) {
		self.run(move |send| {
			let total: u64 = sys::data_dirs()
				.iter()
				.chain(sys::old_data_dirs().iter())
				.map(|d| install::dir_size(d))
				.sum();
			send(Event::DataSize(total));
		});
	}

	fn start_uninstall(&mut self) {
		if !sys::launcher_pids(&self.dir).is_empty() && self.spawn.is_some() {
			self.un = Un::Open;
			return;
		}
		self.un = Un::Running(0.0);
		self.busy = true;
		let ours = *self
			.dir_created
			.get_or_insert_with(|| self.spawn.is_some() && sys::install_dir_created());
		let dir = self.dir.clone();
		let data = self.delete_data;
		let system = self.system.clone();
		self.run(move |send| {
			let result = uninstall(system.as_ref(), &dir, data, ours);
			send(Event::Uninstalled(result));
		});
	}

	// --- тихое обновление ---

	pub fn start_silent(&mut self) {
		if self.busy {
			return;
		}
		self.busy = true;
		self.cancel.store(false, Ordering::SeqCst);
		self.progress = 0.0;
		self.silent_error = None;
		let dir = self.dir.clone();
		let child = self.child.clone();
		let system = self.system.clone();
		let pending = self.undo.take();
		let (lock, cancel) = (self.lock.clone(), self.cancel.clone());
		self.stuck = false;
		self.run(move |send| {
			let result = silent_update(
				system.as_ref(),
				&dir,
				pending,
				&send,
				&child,
				&lock,
				&cancel,
			);
			send(Event::SilentDone(result));
		});
	}

	pub fn on_event(&mut self, ev: Event) {
		match ev {
			Event::Check(run, i, s, h) => {
				if run != self.checks_run {
					return;
				}
				if self.checks.len() <= i {
					self.checks.resize(i + 1, (Status::Waiting, String::new()));
				}
				self.checks[i] = (s, h);
				if i == 3 {
					self.need_webview = s == Status::Warn;
				}
				self.checks_updated();
			}
			Event::ChecksDone(run) => {
				if run == self.checks_run {
					self.checks_running = false;
					self.checks_updated();
				}
			}
			Event::WebView(r) => match r {
				Ok(v) => {
					self.webview = Some(v.clone());
					self.wv = Wv::Done(v, self.now);
				}
				Err(d) => {
					self.modal = None;
					self.wv = Wv::Error(d);
				}
			},
			Event::Progress(p) => self.progress = p,
			Event::Phase(i, s) => {
				if i < 3 {
					self.phases[i] = s;
				}
			}
			Event::Installed(r) => {
				self.busy = false;
				let cancelled = self.cancel.load(Ordering::SeqCst);
				match r {
					Ok(undo) => {
						self.undo = Some(undo);
						if cancelled {
							self.leave();
						} else {
							self.go(Step::Test);
						}
					}
					Err(install::Failed {
						error,
						stuck: Some(Stuck { undo, reason }),
					}) => {
						let first = error.details();
						let details = if first == reason {
							reason
						} else {
							format!("{first}\n{reason}")
						};
						self.show_stuck(undo, details);
					}
					Err(_) if cancelled => self.close = true,
					Err(install::Failed { error, .. }) => {
						self.modal = None;
						let details = error.details().to_owned();
						let second = self
							.existing
							.is_none()
							.then_some(("otherFolder", "checks.otherFolder"));
						let drive = sys::drive_of(&self.dir);
						let need = size(self.lang, install::NEED_BYTES);
						let (title, text) = match error {
							InstallError::NoSpace(_) => ("err.spaceTitle", "err.spaceText"),
							InstallError::Io(_) => ("err.copyTitle", "err.copyText"),
							InstallError::System(_) => ("err.systemTitle", "err.systemText"),
						};
						self.failure = Some(Failure {
							title,
							text: tf(self.lang, text, &[("drive", &drive), ("need", &need)]),
							details,
							second,
							webview: false,
						});
					}
				}
			}
			Event::Tested(r) => {
				self.busy = false;
				if self.cancel.load(Ordering::SeqCst) {
					self.leave();
					return;
				}
				// Лаунчер уже открыли сами, и он работает: пробный запуск ничего не решает.
				if r.is_err() && self.undo.as_ref().is_some_and(|u| u.accepted()) {
					self.finish_install();
					return;
				}
				match r {
					Ok((ms, webview)) => {
						let secs = format!("{:.1}", ms as f64 / 1000.0);
						let secs = if self.lang == Lang::Ru {
							secs.replace('.', ",")
						} else {
							secs
						};
						self.test = [Status::Ok; 3];
						self.test_hint = [
							tf(self.lang, "test.startsOk", &[("t", &secs)]),
							tf(self.lang, "checks.webviewOk", &[("v", &webview)]),
							String::new(),
						];
						self.finish_install();
					}
					Err((code, details)) => {
						self.modal = None;
						self.test = [Status::Error, Status::Waiting, Status::Waiting];
						self.failure = Some(if code == 3 {
							Failure {
								title: "err.wvTitle",
								text: t(self.lang, "err.wvText").into(),
								details,
								second: None,
								webview: true,
							}
						} else {
							Failure {
								title: "err.testTitle",
								text: t(self.lang, "err.testText").into(),
								details,
								second: Some(("logs", "err.logs")),
								webview: false,
							}
						});
					}
				}
			}
			Event::DataSize(s) => self.data_size = Some(s),
			Event::Uninstalled(r) => {
				self.busy = false;
				self.un = match r {
					Ok(()) => Un::Done,
					Err(e) => Un::Error(e),
				}
			}
			Event::SilentDone(r) => {
				self.busy = false;
				self.silent_done(r);
			}
		}
	}

	fn silent_done(&mut self, r: Result<(), SilentError>) {
		match r {
			Ok(()) => {
				if self.relaunch {
					self.launch();
				}
				self.close = true;
			}
			Err(e) => {
				self.stuck = e.stuck.is_some();
				self.undo = e.stuck;
				self.silent_cause = e.cause;
				self.silent_error = Some(e.details);
				if !self.stuck {
					// Возвращать нечего, другому установщику не мешаем.
					self.lock.lock().unwrap().take();
				}
			}
		}
	}

	// --- отрисовка ---

	pub fn paint(&mut self, ui: &mut Ui) {
		self.now = ui.now;
		match self.mode {
			Mode::Silent => self.paint_silent(ui),
			_ => self.paint_main(ui),
		}
	}

	fn paint_main(&mut self, ui: &mut Ui) {
		let p = ui.p;
		ui.c.clear(p.background);
		ui.drag(Rect::new(0.0, 0.0, W, H));
		if self.mode == Mode::Wizard {
			ui.c.fill_round(SIDE, 14.0, p.panel);
			ui.c.lockup(34.0, 34.0, 20.0, p.brand, p.foreground);
			self.paint_steps(ui);
			ui.c.text(
				&tf(self.lang, "version", &[("v", install::VERSION)]),
				Rect::new(34.0, SIDE.bottom() - 24.0, SIDE.w - 36.0, 16.0),
				&ui.style(12.0, 16.0, Weight::Regular, p.muted_foreground),
			);
		} else {
			ui.c.lockup(24.0, 18.0, 20.0, p.brand, p.foreground);
		}

		// Содержимое шага: появляется с прозрачностью и сдвигом.
		let k = if ui.reduced || self.step_at < 0.0 {
			1.0
		} else {
			((self.now - self.step_at) / 0.2).clamp(0.0, 1.0) as f32
		};
		if k < 1.0 {
			ui.animating = true;
		}
		let ease = 1.0 - (1.0 - k) * (1.0 - k);
		ui.c.opacity = ease;
		ui.c.offset(0.0, 8.0 * (1.0 - ease));
		match self.mode {
			Mode::Uninstall => self.paint_uninstall(ui),
			_ => self.paint_step(ui),
		}
		ui.c.offset(0.0, -8.0 * (1.0 - ease));
		ui.c.opacity = 1.0;
		self.paint_footer(ui);
		ui.window_buttons(W);
		if let Some(m) = self.modal {
			self.paint_modal(ui, m);
		}
		window_edge(ui, W, H);
	}

	/// Начало содержимого и его ширина.
	fn area(&self) -> (f32, f32, f32) {
		if self.mode == Mode::Uninstall {
			(24.0, 72.0, W - 48.0)
		} else {
			(256.0, 52.0, W - 256.0 - 16.0)
		}
	}

	fn step_status(&self, step: Step) -> (Status, bool) {
		let skipped = step == Step::WebView
			&& self.step > Step::Checks
			&& !self.need_webview
			&& self.webview.is_none();
		let status = if step == self.step {
			if self.failure.is_some() || (step == Step::WebView && matches!(self.wv, Wv::Error(_)))
			{
				Status::Error
			} else {
				Status::Running
			}
		} else if step == Step::Test && self.test_failed {
			Status::Warn
		} else if step < self.step {
			Status::Ok
		} else {
			Status::Waiting
		};
		(status, skipped)
	}

	fn paint_steps(&self, ui: &mut Ui) {
		let p = ui.p;
		// Без лаунчера внутри дальше первого шага не уйти.
		let count = if self.step == Step::Start && self.failure.is_some() {
			1
		} else {
			STEPS.len()
		};
		for (i, (step, key)) in STEPS.iter().enumerate().take(count) {
			let row = Rect::new(SIDE.x + 8.0, 72.0 + i as f32 * 38.0, SIDE.w - 16.0, 36.0);
			let (status, skipped) = self.step_status(*step);
			if *step == self.step {
				ui.c.fill_round(row, 10.0, p.control);
			}
			let mark = Rect::new(row.x + 10.0, row.y + 10.0, 16.0, 16.0);
			match status {
				Status::Ok => {
					ui.c.icon("check", mark.x, mark.y, 16.0, p.primary_text, 0.0)
				}
				Status::Warn => ui.c.icon(
					"triangle-exclamation-point",
					mark.x,
					mark.y,
					16.0,
					p.warning,
					0.0,
				),
				Status::Error => {
					ui.c.icon("octagon-x", mark.x, mark.y, 16.0, p.destructive, 0.0)
				}
				_ => ui.c.text_mid(
					&(i + 1).to_string(),
					mark,
					&ui.style(13.0, 18.0, Weight::Medium, p.muted_foreground)
						.align(Align::Center),
				),
			}
			let (weight, color) = match status {
				Status::Running | Status::Error => (Weight::SemiBold, p.foreground),
				Status::Ok | Status::Warn => (Weight::Medium, p.foreground),
				_ => (Weight::Medium, p.muted_foreground),
			};
			let key = if *step == Step::Start && self.has_choice() {
				"step.existing"
			} else {
				key
			};
			let label = Rect::new(row.x + 36.0, row.y, row.w - 46.0, row.h);
			ui.c.text_mid(
				t(self.lang, key),
				label,
				&ui.style(14.0, 20.0, weight, color),
			);
			if skipped {
				ui.c.text_mid(
					t(self.lang, "step.skipped"),
					label,
					&ui.style(12.0, 16.0, Weight::Regular, p.muted_foreground)
						.align(Align::End),
				);
			}
		}
	}

	/// Заголовок и пояснение; возвращает верх содержимого под ними.
	fn title(&self, ui: &mut Ui, title: &str, text: &str) -> f32 {
		let p = ui.p;
		let (x, y, w) = self.area();
		ui.c.text(
			title,
			Rect::new(x, y, w, 30.0),
			&ui.style(24.0, 30.0, Weight::SemiBold, p.foreground),
		);
		let mut y = y + 30.0;
		if !text.is_empty() {
			y += 6.0
				+ ui.c.text(
					text,
					Rect::new(x, y + 6.0, w.min(440.0), 100.0),
					&ui.style(14.0, 20.0, Weight::Regular, p.muted_foreground)
						.wrap(),
				);
		}
		y + 20.0
	}

	fn error(&mut self, ui: &mut Ui, y: f32, title: &str, text: &str, details: Option<&str>) {
		let (x, _, w) = self.area();
		self.scroll_max = ui.error_block(
			x,
			y,
			w,
			t(self.lang, title),
			text,
			details,
			self.details_open,
			self.scroll,
			self.copied_at.is_some(),
		);
	}

	fn paint_step(&mut self, ui: &mut Ui) {
		let lang = self.lang;
		let (x, _, w) = self.area();
		if let Some(f) = self.failure.clone() {
			let title = match self.step {
				Step::Install => "install.title",
				Step::Test => "test.title",
				_ => "start.title",
			};
			let y = self.title(ui, t(lang, title), "");
			self.error(ui, y, f.title, &f.text, Some(&f.details));
			return;
		}
		let p = ui.p;
		match self.step {
			Step::Start if self.has_choice() => self.paint_existing(ui),
			Step::Start => self.paint_start(ui),
			Step::Checks => {
				let y = self.title(ui, t(lang, "checks.title"), "");
				let meta = [
					("app-window", "checks.windows"),
					("hard-drive", "checks.disk"),
					("folder", "checks.access"),
					("app-window", "checks.webview"),
					("power", "checks.closed"),
					("earth", "checks.net"),
				];
				let rows: Vec<Row> = meta
					.iter()
					.zip(&self.checks)
					.enumerate()
					.map(|(i, ((icon, key), (status, hint)))| Row {
						icon: Some(icon),
						title: t(lang, key),
						value: hint.clone(),
						status: Some(*status),
						action: match (i, status) {
							(1 | 2, Status::Error) if self.existing.is_none() => {
								Some(("otherFolder", t(lang, "checks.otherFolder")))
							}
							(4, Status::Error) => Some(("closeApp", t(lang, "checks.closeApp"))),
							_ => None,
						},
					})
					.collect();
				ui.list(x, y, w, 44.0, &rows);
			}
			Step::WebView => self.paint_webview(ui),
			Step::Install => {
				let y = self.title(ui, t(lang, "install.title"), "");
				ui.c.text(
					&percent(self.progress),
					Rect::new(x, y, 80.0, 20.0),
					&ui.style(14.0, 20.0, Weight::SemiBold, p.foreground)
						.tabular(),
				);
				let labels = ["install.files", "install.shortcuts", "install.registry"];
				let current = match self.phases.iter().position(|s| *s == Status::Running) {
					Some(0) => sys::EXE,
					Some(i) => t(lang, labels[i]),
					None => "",
				};
				ui.c.text_mid(
					current,
					Rect::new(x + 80.0, y, w - 80.0, 20.0),
					&ui.style(13.0, 18.0, Weight::Regular, p.muted_foreground)
						.align(Align::End),
				);
				ui.c.ticks(x, y + 28.0, w, self.progress, p.primary, p.track);
				let rows: Vec<Row> = labels
					.iter()
					.zip(self.phases)
					.map(|(key, s)| plain_row(t(lang, key), String::new(), Some(s)))
					.collect();
				ui.list(x, y + 60.0, w, 40.0, &rows);
			}
			Step::Test => {
				let y = self.title(ui, t(lang, "test.title"), t(lang, "test.text"));
				let labels = ["test.starts", "test.webview", "test.render"];
				let rows: Vec<Row> = labels
					.iter()
					.enumerate()
					.map(|(i, key)| {
						plain_row(t(lang, key), self.test_hint[i].clone(), Some(self.test[i]))
					})
					.collect();
				ui.list(x, y, w, 40.0, &rows);
			}
			Step::Done => {
				let title = if self.update_mode() {
					"done.updated"
				} else {
					"done.title"
				};
				let mut y = self.title(ui, &tf(lang, title, &[("v", install::VERSION)]), "");
				if self.test_failed {
					y -= 14.0;
					ui.c.icon(
						"triangle-exclamation-point",
						x,
						y + 2.0,
						16.0,
						p.warning,
						0.0,
					);
					ui.c.text(
						t(lang, "test.failedNote"),
						Rect::new(x + 24.0, y, w - 24.0, 20.0),
						&ui.style(14.0, 20.0, Weight::Regular, p.warning),
					);
					y += 40.0;
				}
				let style = ui.style(13.0, 18.0, Weight::Regular, p.muted_foreground);
				let dir = ui.fit_path(&self.dir.to_string_lossy(), &style, w - 110.0);
				let mut rows = vec![
					plain_row(t(lang, "done.version"), install::VERSION.to_owned(), None),
					plain_row(t(lang, "done.folder"), dir, None),
				];
				let shortcuts = match (self.desktop, self.start_menu) {
					(true, true) => Some("done.both"),
					(true, false) => Some("done.desktop"),
					(false, true) => Some("done.startMenu"),
					(false, false) => None,
				};
				if let Some(key) = shortcuts {
					rows.push(plain_row(
						t(lang, "done.shortcuts"),
						t(lang, key).to_owned(),
						None,
					));
				}
				ui.list(x, y, w, 44.0, &rows);
			}
		}
	}

	fn paint_existing(&self, ui: &mut Ui) {
		let lang = self.lang;
		let (x, _, w) = self.area();
		let Some(e) = &self.existing else {
			return;
		};
		let y = self.title(
			ui,
			t(lang, "existing.title"),
			&tf(lang, "existing.text", &[("old", &e.version)]),
		);
		let args = [("new", install::VERSION), ("old", e.version.as_str())];
		let (title, text) =
			match install::version_key(install::VERSION).cmp(&install::version_key(&e.version)) {
				Order::Greater => ("existing.update", "existing.updateText"),
				Order::Equal => ("existing.reinstall", "existing.reinstallText"),
				Order::Less => ("existing.downgrade", "existing.downgradeText"),
			};
		ui.choice(
			"choice:0",
			Rect::new(x, y, w, 72.0),
			&tf(lang, title, &args),
			t(lang, text),
			self.choice == 0,
		);
		ui.choice(
			"choice:1",
			Rect::new(x, y + 80.0, w, 72.0),
			t(lang, "existing.remove"),
			t(lang, "existing.removeText"),
			self.choice == 1,
		);
	}

	/// Язык, папка и ярлыки.
	fn paint_start(&self, ui: &mut Ui) {
		let p = ui.p;
		let lang = self.lang;
		let (x, _, w) = self.area();
		let mut y = self.title(ui, t(lang, "start.title"), "");
		ui.c.text_mid(
			t(lang, "start.language"),
			Rect::new(x, y, 200.0, 36.0),
			&ui.style(14.0, 20.0, Weight::Medium, p.foreground),
		);
		let selected = if lang == Lang::Ru { 0 } else { 1 };
		ui.segments("lang", x + w, y, &["Русский", "English"], selected);
		y += 56.0;
		ui.c.text(
			t(lang, "folder.label"),
			Rect::new(x, y, w, 18.0),
			&ui.style(13.0, 18.0, Weight::Medium, p.muted_foreground),
		);
		y += 26.0;
		let change = t(lang, "folder.change");
		let bw = ui.button_width(change, false);
		ui.path_field(
			Rect::new(x, y, w - bw - 8.0, 36.0),
			&self.dir.to_string_lossy(),
			self.dir_error.is_some(),
		);
		ui.button(
			"change",
			Rect::new(x + w - bw, y, bw, BUTTON_H),
			change,
			Variant::Control,
			true,
			None,
			false,
		);
		y += 44.0;
		let need = size(lang, install::NEED_BYTES);
		let (text, bad) = match (self.dir_error, self.free) {
			(Some(key), _) => (t(lang, key).to_owned(), true),
			(None, Some(free)) => {
				let bad = free < install::NEED_BYTES;
				let key = if bad {
					"folder.errSpace"
				} else {
					"folder.space"
				};
				let free = size(lang, free);
				(tf(lang, key, &[("need", &need), ("free", &free)]), bad)
			}
			(None, None) => (tf(lang, "folder.need", &[("need", &need)]), false),
		};
		let (dx, color) = if bad {
			ui.c.icon(
				"circle-exclamation-point",
				x,
				y + 2.0,
				14.0,
				p.destructive,
				0.0,
			);
			(20.0, p.destructive)
		} else {
			(0.0, p.muted_foreground)
		};
		y += ui.c.text(
			&text,
			Rect::new(x + dx, y, w - dx, 54.0),
			&ui.style(13.0, 18.0, Weight::Regular, color).wrap(),
		) + 16.0;
		ui.checkbox("desktop", x, y, t(lang, "folder.desktop"), self.desktop);
		ui.checkbox(
			"startMenu",
			x,
			y + 32.0,
			t(lang, "folder.startMenu"),
			self.start_menu,
		);
	}

	fn paint_webview(&mut self, ui: &mut Ui) {
		let p = ui.p;
		let lang = self.lang;
		let (x, _, w) = self.area();
		match self.wv.clone() {
			Wv::Explain => {
				let y = self.title(ui, t(lang, "webview.title"), t(lang, "webview.text"));
				for (i, (icon, key)) in [("download", "webview.size"), ("clock", "webview.time")]
					.into_iter()
					.enumerate()
				{
					let y = y + i as f32 * 32.0;
					ui.c.icon(icon, x, y + 1.0, 18.0, p.muted_foreground, 0.0);
					ui.c.text(
						t(lang, key),
						Rect::new(x + 30.0, y, w - 30.0, 20.0),
						&ui.style(14.0, 20.0, Weight::Regular, p.foreground),
					);
				}
			}
			Wv::Running(started) => {
				let y = self.title(ui, t(lang, "webview.runTitle"), t(lang, "webview.runText"));
				let small = ui.style(13.0, 18.0, Weight::Regular, p.muted_foreground);
				let secs = (self.now - started).max(0.0) as u64;
				let elapsed = tf(
					lang,
					"webview.elapsed",
					&[("time", &format!("{}:{:02}", secs / 60, secs % 60))],
				);
				let line = Rect::new(x, y, w, 20.0);
				ui.c.text(
					t(lang, "webview.runLabel"),
					line,
					&ui.style(14.0, 20.0, Weight::SemiBold, p.foreground),
				);
				ui.c.text_mid(&elapsed, line, &small.tabular().align(Align::End));
				ui.wait_line(x, y + 30.0, w);
				ui.c.text(
					t(lang, "webview.usually"),
					Rect::new(x, y + 44.0, w, 18.0),
					&small,
				);
				ui.animating = true;
			}
			Wv::Done(v, _) => {
				let y = self.title(ui, t(lang, "webview.runTitle"), "");
				ui.c.icon("circle-check", x, y + 1.0, 18.0, p.success, 0.0);
				ui.c.text(
					&tf(lang, "webview.done", &[("v", &v)]),
					Rect::new(x + 26.0, y, w - 26.0, 20.0),
					&ui.style(14.0, 20.0, Weight::Medium, p.foreground),
				);
			}
			Wv::Error(details) => {
				let y = self.title(ui, t(lang, "webview.errStep"), "");
				self.error(
					ui,
					y,
					"webview.errTitle",
					t(lang, "webview.errText"),
					Some(&details),
				);
			}
		}
	}

	fn paint_uninstall(&mut self, ui: &mut Ui) {
		let p = ui.p;
		let lang = self.lang;
		let (x, _, w) = self.area();
		match self.un.clone() {
			Un::Confirm => {
				let y = self.title(ui, t(lang, "uninstall.title"), t(lang, "uninstall.text"));
				let label = match self.data_size {
					Some(s) if s > 0 => tf(lang, "uninstall.dataSize", &[("size", &size(lang, s))]),
					_ => t(lang, "uninstall.data").to_owned(),
				};
				ui.check_tile(
					"deleteData",
					Rect::new(x, y, w, 66.0),
					&label,
					t(lang, "uninstall.dataHint"),
					self.delete_data,
				);
				if self.delete_data {
					let y = y + 80.0;
					ui.c.icon(
						"triangle-exclamation-point",
						x,
						y + 2.0,
						16.0,
						p.destructive,
						0.0,
					);
					ui.c.text(
						t(lang, "uninstall.warn"),
						Rect::new(x + 24.0, y, w - 24.0, 20.0),
						&ui.style(14.0, 20.0, Weight::Regular, p.destructive),
					);
				}
			}
			Un::Running(_) => {
				let y = self.title(ui, t(lang, "uninstall.running"), "");
				ui.wait_line(x, y, w);
			}
			Un::Done if self.delete_data => {
				self.title(ui, t(lang, "uninstall.done"), t(lang, "uninstall.doneAll"));
			}
			Un::Done => {
				let y = self.title(ui, t(lang, "uninstall.done"), t(lang, "uninstall.doneData"));
				ui.path_field(
					Rect::new(x, y, w, 36.0),
					&self.data_dir.to_string_lossy(),
					false,
				);
			}
			Un::Error(details) => {
				let y = self.title(ui, t(lang, "uninstall.errStep"), "");
				let text = t(lang, "uninstall.errText");
				self.error(ui, y, "uninstall.errTitle", text, Some(&details));
			}
			Un::Open => {
				let y = self.title(ui, t(lang, "uninstall.errStep"), "");
				let text = t(lang, "uninstall.errOpen");
				self.error(ui, y, "uninstall.errTitle", text, None);
			}
		}
	}

	fn footer_buttons(&self) -> Vec<FooterButton> {
		let lang = self.lang;
		let b = |id, key: &str, variant| button(lang, id, key, variant);
		let quiet = |id, key| b(id, key, Variant::Quiet);
		let main = |key| b("next", key, Variant::Primary);
		let retry = || FooterButton {
			icon: Some("rotate-cw"),
			..main("common.retry")
		};
		if self.mode == Mode::Uninstall {
			return match self.un {
				Un::Confirm => vec![
					quiet("cancel", "common.cancel"),
					b(
						"next",
						if self.delete_data {
							"uninstall.actionAll"
						} else {
							"uninstall.action"
						},
						Variant::Destructive,
					),
				],
				Un::Running(_) => vec![FooterButton {
					enabled: false,
					spin: true,
					..b("next", "uninstall.running", Variant::Destructive)
				}],
				Un::Done if self.delete_data => vec![main("common.close")],
				Un::Done => vec![
					quiet("openFolder", "uninstall.openFolder"),
					main("common.close"),
				],
				Un::Error(_) | Un::Open => vec![quiet("cancel", "common.close"), retry()],
			};
		}
		if let Some(f) = &self.failure {
			if self.step == Step::Start {
				return vec![b("cancel", "common.close", Variant::Primary)];
			}
			let mut out = Vec::new();
			if self.step == Step::Test {
				out.push(quiet("finishAnyway", "err.finishAnyway"));
			}
			if let Some((id, label)) = f.second {
				out.push(quiet(id, label));
			}
			out.push(if f.webview {
				b("wvReinstall", "err.wvReinstall", Variant::Primary)
			} else {
				retry()
			});
			return out;
		}
		match self.step {
			Step::Start => {
				let next = match &self.existing {
					Some(e) if self.choice == 0 => {
						match install::version_key(install::VERSION)
							.cmp(&install::version_key(&e.version))
						{
							Order::Greater => "existing.updateAction",
							Order::Equal => "existing.reinstall",
							Order::Less => "existing.downgradeAction",
						}
					}
					_ => "common.next",
				};
				vec![
					quiet("cancel", "common.cancel"),
					FooterButton {
						enabled: self.next_enabled(),
						..main(next)
					},
				]
			}
			Step::Checks
				if self
					.checks
					.first()
					.is_some_and(|(s, _)| *s == Status::Error) =>
			{
				// Старую Windows отсюда не исправить.
				vec![
					quiet("back", "common.back"),
					b("cancel", "common.close", Variant::Primary),
				]
			}
			Step::Checks => vec![
				quiet("back", "common.back"),
				FooterButton {
					enabled: self.next_enabled(),
					..main("common.next")
				},
			],
			Step::WebView => match self.wv {
				Wv::Explain => vec![quiet("back", "common.back"), main("webview.install")],
				Wv::Done(..) => Vec::new(),
				Wv::Running(_) => vec![FooterButton {
					enabled: false,
					spin: true,
					..main("webview.installing")
				}],
				Wv::Error(_) => vec![
					FooterButton {
						icon: Some("external-link"),
						..quiet("wvSite", "webview.site")
					},
					retry(),
				],
			},
			Step::Install | Step::Test => vec![quiet("cancel", "common.cancel")],
			Step::Done => vec![
				quiet("cancel", "common.close"),
				FooterButton {
					icon: Some("play"),
					..main("done.launch")
				},
			],
		}
	}

	fn paint_footer(&self, ui: &mut Ui) {
		paint_buttons(ui, W - 16.0, H - 52.0, &self.footer_buttons());
	}

	fn modal_buttons(&self, m: Modal) -> Vec<FooterButton> {
		match m {
			Modal::Cancel => vec![
				button(self.lang, "modal:stop", "cancel.stop", Variant::Destructive),
				button(self.lang, "modal:stay", "cancel.keep", Variant::Primary),
			],
			Modal::WaitWebView => vec![button(
				self.lang,
				"modal:stay",
				"webview.waitOk",
				Variant::Primary,
			)],
		}
	}

	fn silent_buttons(&self) -> Vec<FooterButton> {
		if self.silent_error.is_none() {
			return Vec::new();
		}
		vec![
			if self.stuck {
				button(self.lang, "cancel", "common.close", Variant::Quiet)
			} else {
				button(
					self.lang,
					"openPrevious",
					"silent.openPrevious",
					Variant::Quiet,
				)
			},
			FooterButton {
				icon: Some("rotate-cw"),
				..button(self.lang, "next", "common.retry", Variant::Primary)
			},
		]
	}

	fn paint_modal(&self, ui: &mut Ui, m: Modal) {
		let p = ui.p;
		let lang = self.lang;
		ui.modal(Rect::new(0.0, 0.0, W, H));
		ui.c.fill(Rect::new(0.0, 0.0, W, H), p.scrim);
		let (title, text) = match m {
			Modal::Cancel => ("cancel.title", "cancel.text"),
			Modal::WaitWebView => ("webview.waitTitle", "webview.waitText"),
		};
		let cw = 400.0;
		let body = ui
			.style(14.0, 20.0, Weight::Regular, p.muted_foreground)
			.wrap();
		let (_, th) = ui.c.g.measure(t(lang, text), &body, cw - 48.0);
		let ch = 24.0 + 24.0 + 8.0 + th + 24.0 + BUTTON_H + 24.0;
		let card = Rect::new((W - cw) / 2.0, ((H - ch) / 2.0).round(), cw, ch);
		ui.c.fill_round(card, 14.0, p.dialog);
		ui.c.text(
			t(lang, title),
			Rect::new(card.x + 24.0, card.y + 24.0, cw - 48.0, 24.0),
			&ui.style(18.0, 24.0, Weight::SemiBold, p.foreground),
		);
		ui.c.text(
			t(lang, text),
			Rect::new(card.x + 24.0, card.y + 56.0, cw - 48.0, th),
			&body,
		);
		paint_buttons(
			ui,
			card.right() - 24.0,
			card.bottom() - 24.0 - BUTTON_H,
			&self.modal_buttons(m),
		);
	}

	fn paint_silent(&mut self, ui: &mut Ui) {
		let p = ui.p;
		let lang = self.lang;
		let (w, h) = (SILENT_W, SILENT_H);
		ui.c.clear(p.background);
		ui.drag(Rect::new(0.0, 0.0, w, h));
		let small = ui.style(13.0, 18.0, Weight::Regular, p.muted_foreground);
		if self.silent_error.is_some() {
			ui.c.icon("octagon-x", 20.0, 20.0, 18.0, p.destructive, 0.0);
			ui.c.text(
				t(lang, "silent.errTitle"),
				Rect::new(46.0, 18.0, w - 66.0, 22.0),
				&ui.style(16.0, 22.0, Weight::SemiBold, p.destructive),
			);
			ui.c.text(
				t(
					lang,
					match self.silent_cause {
						Cause::Open => "silent.errOpen",
						Cause::Busy => "silent.errBusy",
						Cause::Other if self.stuck => "silent.errRollback",
						Cause::Other => "silent.errText",
					},
				),
				Rect::new(20.0, 46.0, w - 40.0, 36.0),
				&small.wrap(),
			);
			if self.silent_cause == Cause::Other {
				let (label, icon) = if self.copied_at.is_some() {
					("common.copied", "check")
				} else {
					("silent.copy", "copy")
				};
				ui.link("copy", 20.0, 90.0, t(lang, label), icon, p.primary_text);
			}
			paint_buttons(ui, w - 16.0, h - 52.0, &self.silent_buttons());
		} else {
			ui.c.spark(20.0, 20.0, 32.0, p.brand, p.foreground);
			ui.c.text(
				&tf(lang, "silent.title", &[("v", install::VERSION)]),
				Rect::new(64.0, 20.0, w - 84.0, 22.0),
				&ui.style(16.0, 22.0, Weight::SemiBold, p.foreground),
			);
			ui.c.text(
				t(lang, "silent.text"),
				Rect::new(64.0, 42.0, w - 84.0, 18.0),
				&small,
			);
			let line = Rect::new(20.0, 82.0, w - 40.0, 18.0);
			ui.c.text(t(lang, "silent.progress"), line, &small);
			ui.c.text(
				&percent(self.progress),
				line,
				&ui.style(13.0, 18.0, Weight::SemiBold, p.foreground)
					.tabular()
					.align(Align::End),
			);
			ui.c.ticks(20.0, 108.0, w - 40.0, self.progress, p.primary, p.track);
		}
		window_edge(ui, w, h);
	}
}

fn percent(v: f32) -> String {
	format!("{}%", (v * 100.0).round() as u32)
}

fn button(lang: Lang, id: &'static str, key: &str, variant: Variant) -> FooterButton {
	FooterButton {
		id,
		label: t(lang, key).to_owned(),
		variant,
		enabled: true,
		icon: None,
		spin: false,
	}
}

fn plain_row(title: &str, value: String, status: Option<Status>) -> Row<'_> {
	Row {
		icon: None,
		title,
		value,
		status,
		action: None,
	}
}

/// Кнопки в ряд, прижатые правым краем к `right`.
fn paint_buttons(ui: &mut Ui, right: f32, y: f32, buttons: &[FooterButton]) {
	let widths: Vec<f32> = buttons
		.iter()
		.map(|b| ui.button_width(&b.label, b.icon.is_some() || b.spin))
		.collect();
	let mut x = right - widths.iter().sum::<f32>() - 8.0 * (buttons.len() as f32 - 1.0);
	for (b, w) in buttons.iter().zip(widths) {
		ui.button(
			b.id,
			Rect::new(x, y, w, BUTTON_H),
			&b.label,
			b.variant,
			b.enabled,
			b.icon,
			b.spin,
		);
		x += w + 8.0;
	}
}

/// Windows 10 не обводит окно без рамки, и белое на белом теряется.
fn window_edge(ui: &Ui, w: f32, h: f32) {
	if ui.win10 {
		ui.c.stroke_round(Rect::new(0.0, 0.0, w, h), 0.0, 1.0, ui.p.window_edge);
	}
}

// --- фоновые задачи ---

fn uninstaller_bytes() -> Result<Vec<u8>, String> {
	let exe = std::env::current_exe().map_err(|e| e.to_string())?;
	std::fs::read(&exe).map_err(|e| format!("{}: {e}", exe.display()))
}

fn install_all(
	system: &dyn sys::System,
	dir: &Path,
	shortcuts: Shortcuts,
	pending: Option<Box<Undo>>,
	send: &Send,
) -> Result<Box<Undo>, install::Failed> {
	sys::com_init();
	let data = install::payload()
		.map_err(|e| e.to_string())
		.and_then(|l| Ok((l, uninstaller_bytes()?)));
	let (launcher, uninstaller) = match data {
		Ok(data) => data,
		Err(e) => {
			return Err(install::Failed {
				error: InstallError::Io(e.clone()),
				stuck: pending.map(|undo| Stuck { undo, reason: e }),
			});
		}
	};
	let files = install::Files {
		launcher: &launcher,
		uninstaller: &uninstaller,
	};
	let mut last = 0.0f32;
	let undo = install::install(system, dir, &files, shortcuts, pending, &mut |s| match s {
		Stage::Copy(p) => {
			if p - last >= 0.02 || p >= 1.0 {
				last = p;
				send(Event::Progress(p));
			}
		}
		Stage::Phase(i) => {
			send(Event::Phase(i - 1, Status::Ok));
			send(Event::Phase(i, Status::Running));
		}
	})?;
	send(Event::Phase(2, Status::Ok));
	Ok(undo)
}

/// Пробный запуск лаунчера: `Ok((мс, версия WebView2))` или `Err((код, подробности))`.
pub fn self_test(
	dir: &Path,
	lang: Lang,
	slot: &Arc<Mutex<Option<std::process::Child>>>,
) -> Result<(u64, String), (i32, String)> {
	use std::os::windows::process::CommandExt;
	const CREATE_NO_WINDOW: u32 = 0x0800_0000;
	let started = std::time::Instant::now();
	let child = std::process::Command::new(dir.join(sys::EXE))
		.args(["--self-test", "--lang", lang.code()])
		.current_dir(dir)
		.stdout(std::process::Stdio::piped())
		.stderr(std::process::Stdio::null())
		.creation_flags(CREATE_NO_WINDOW)
		.spawn()
		.map_err(|e| (1, format!("запуск: {e}")))?;
	let pid = child.id();
	let (code, out) = watch(child, slot, Duration::from_secs(60));
	let temp = std::env::temp_dir().join(format!("LeeLauncher-selftest-{pid}"));
	std::thread::spawn(move || {
		for _ in 0..20 {
			if !temp.exists() || std::fs::remove_dir_all(&temp).is_ok() {
				break;
			}
			std::thread::sleep(Duration::from_millis(500));
		}
	});
	let field = |name: &str| {
		out.lines()
			.find_map(|l| l.strip_prefix(&format!("{name}=")))
			.map(str::to_owned)
	};
	match code {
		Some(0) => Ok((
			field("ms")
				.and_then(|m| m.parse().ok())
				.unwrap_or(started.elapsed().as_millis() as u64),
			field("webview").unwrap_or_default(),
		)),
		code => {
			let code = code.unwrap_or(1);
			Err((code, format!("exit code {code}\n{}", out.trim())))
		}
	}
}

/// Вывод процесса, который читает отдельный поток: канал могут держать и его потомки.
struct Output {
	text: Arc<Mutex<Vec<u8>>>,
	done: std::sync::mpsc::Receiver<()>,
}

impl Output {
	fn read(mut from: impl std::io::Read + std::marker::Send + 'static) -> Output {
		let text = Arc::new(Mutex::new(Vec::new()));
		let (tx, done) = std::sync::mpsc::channel();
		let to = text.clone();
		std::thread::spawn(move || {
			let mut buf = [0u8; 4096];
			while let Ok(n) = from.read(&mut buf) {
				if n == 0 {
					break;
				}
				to.lock().unwrap().extend_from_slice(&buf[..n]);
			}
			let _ = tx.send(());
		});
		Output { text, done }
	}

	/// Ждёт конца вывода не дольше `limit` и отдаёт, что успело прийти.
	fn finish(self, limit: Duration) -> String {
		let _ = self.done.recv_timeout(limit);
		String::from_utf8_lossy(&self.text.lock().unwrap()).into_owned()
	}
}

/// Ждёт процесс не дольше `limit`, завершает его потомков и отдаёт код и вывод.
fn watch(
	mut child: std::process::Child,
	slot: &Arc<Mutex<Option<std::process::Child>>>,
	limit: Duration,
) -> (Option<i32>, String) {
	let started = std::time::Instant::now();
	let pid = child.id();
	let out = child.stdout.take().map(Output::read);
	*slot.lock().unwrap() = Some(child);
	// Процессы WebView2 лаунчера: их запоминаем, пока он жив, и завершаем после, иначе они
	// держат временную папку пробного запуска и канал вывода.
	let mut tree: Vec<(u32, u64)> = Vec::new();
	let code = loop {
		std::thread::sleep(Duration::from_millis(100));
		let mut guard = slot.lock().unwrap();
		let Some(c) = guard.as_mut() else {
			break None;
		};
		for p in sys::descendants(pid) {
			if !tree.contains(&p) {
				tree.push(p);
			}
		}
		match c.try_wait() {
			Ok(Some(status)) => break status.code(),
			Ok(None) if started.elapsed() > limit => {
				let _ = c.kill();
				break Some(2);
			}
			Ok(None) => {}
			Err(_) => break None,
		}
	};
	sys::kill_processes(&tree);
	slot.lock().unwrap().take();
	let out = out.map(|o| o.finish(Duration::from_secs(2)));
	(code, out.unwrap_or_default())
}

/// Ставит WebView2: офлайн-установщик рядом, иначе встроенный загрузчик, иначе скачанный.
fn install_webview(own_exe: Option<&Path>) -> Result<String, String> {
	let temp = std::env::temp_dir();
	let offline = own_exe
		.and_then(Path::parent)
		.map(|d| d.join("MicrosoftEdgeWebView2RuntimeInstallerX64.exe"))
		.filter(|p| p.is_file());
	let (exe, cleanup) = if let Some(p) = offline {
		(p, false)
	} else {
		let p = temp.join(format!(
			"MicrosoftEdgeWebview2Setup-{}.exe",
			std::process::id()
		));
		if !install::WEBVIEW2.is_empty() {
			std::fs::write(&p, install::WEBVIEW2).map_err(|e| e.to_string())?;
		} else {
			sys::download(sys::WEBVIEW2_BOOTSTRAPPER_URL, &p)?;
		}
		(p, true)
	};
	let status = std::process::Command::new(&exe)
		.args(["/silent", "/install"])
		.status()
		.map_err(|e| format!("{}: {e}", exe.display()));
	if cleanup {
		let _ = std::fs::remove_file(&exe);
	}
	let status = status?;
	if !status.success() {
		return Err(format!(
			"exit code {:#x}",
			status.code().unwrap_or(-1) as u32
		));
	}
	sys::webview2_version().ok_or_else(|| "WebView2 не найден после установки".to_owned())
}

fn uninstall(system: &dyn sys::System, dir: &Path, data: bool, ours: bool) -> Result<(), String> {
	sys::com_init();
	let me = std::env::current_exe().ok();
	install::uninstall(system, dir, me.as_deref(), ours)?;
	let mut errors = Vec::new();
	if data {
		for d in sys::data_dirs().into_iter().chain(sys::old_data_dirs()) {
			if let Err(e) = install::remove_data_dir(&d) {
				errors.push(e);
			}
		}
	}
	if errors.is_empty() {
		Ok(())
	} else {
		Err(errors.join("\n"))
	}
}

/// Тихое обновление из лаунчера: ждём его выхода, ставим, проверяем, при ошибке откатываем.
fn silent_update(
	system: &dyn sys::System,
	dir: &Path,
	pending: Option<Box<Undo>>,
	send: &Send,
	slot: &Arc<Mutex<Option<std::process::Child>>>,
	lock: &Mutex<Option<sys::Lock>>,
	cancel: &AtomicBool,
) -> Result<(), SilentError> {
	sys::com_init();
	if lock.lock().unwrap().is_none() {
		let Some(taken) = sys::Lock::wait(&sys::Lock::name(), OTHER_SETUP_WAIT) else {
			return Err(SilentError {
				cause: Cause::Busy,
				details: "другой установщик не закрылся".into(),
				stuck: pending,
			});
		};
		*lock.lock().unwrap() = Some(taken);
		sys::clean_self_test_dirs();
	}
	if !sys::wait_launcher_closed(dir, Duration::from_secs(15)) {
		sys::close_windows_of(&sys::launcher_pids(dir));
		if !sys::wait_launcher_closed(dir, Duration::from_secs(5)) {
			return Err(SilentError {
				cause: Cause::Open,
				details: "LeeLauncher.exe не закрылся".into(),
				stuck: pending,
			});
		}
	}
	let shortcuts = install::current_shortcuts(system);
	let installed = install_all(system, dir, shortcuts, pending, send);
	finish_silent(system, installed, || {
		if cancel.load(Ordering::SeqCst) {
			return Err((1, "сеанс Windows завершается".into()));
		}
		self_test(dir, Lang::system(), slot)
	})
}

/// Пробный запуск решает, остаётся новая версия или возвращается прежняя.
fn finish_silent(
	system: &dyn sys::System,
	installed: Result<Box<Undo>, install::Failed>,
	test: impl FnOnce() -> Result<(u64, String), (i32, String)>,
) -> Result<(), SilentError> {
	let mut undo = installed.map_err(|f| SilentError {
		cause: Cause::Other,
		details: match &f.stuck {
			Some(s) => format!("{}\n{}", f.error.details(), s.reason),
			None => f.error.details().to_owned(),
		},
		stuck: f.stuck.map(|s| s.undo),
	})?;
	let (code, details) = match test() {
		Err(e) if !undo.accepted() => e,
		_ => {
			undo.commit();
			return Ok(());
		}
	};
	let details = format!("self-test {code}: {details}");
	Err(match undo.rollback(system) {
		Ok(()) => SilentError {
			cause: Cause::Other,
			details,
			stuck: None,
		},
		Err(reason) => SilentError {
			cause: Cause::Other,
			details: format!("{details}\n{reason}"),
			stuck: Some(undo),
		},
	})
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::install::tests::Pc;
	use std::sync::atomic::AtomicU32;

	fn checked(statuses: [Status; 5]) -> App {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.dir = std::env::temp_dir().join("LeeLauncher-installer-test-none");
		a.go(Step::Checks);
		let run = a.checks_run;
		for (i, s) in statuses.into_iter().enumerate() {
			a.on_event(Event::Check(run, i, s, String::new()));
		}
		a.on_event(Event::ChecksDone(run));
		a
	}

	fn old_install() -> Existing {
		Existing {
			dir: PathBuf::from(r"C:\old"),
			version: "0.0.1".into(),
		}
	}

	#[test]
	fn clean_checks_go_on_after_a_pause() {
		let mut a = checked([Status::Ok; 5]);
		assert!(a.needs_tick());
		a.tick(READ_SECS - 0.1);
		assert_eq!(a.step, Step::Checks);
		a.tick(READ_SECS + 0.1);
		assert_eq!(a.step, Step::Install);
	}

	#[test]
	fn remarks_keep_the_checks_open() {
		use Status::{Error, Ok, Warn};
		for s in [[Ok, Ok, Ok, Warn, Ok], [Ok, Error, Ok, Ok, Ok]] {
			let mut a = checked(s);
			a.tick(60.0);
			assert_eq!(a.step, Step::Checks);
		}
	}

	#[test]
	fn closing_the_launcher_lets_checks_go_on() {
		let mut a = checked([
			Status::Ok,
			Status::Ok,
			Status::Ok,
			Status::Ok,
			Status::Error,
		]);
		assert!(!a.next_enabled());
		a.now = 10.0;
		a.on_event(Event::Check(a.checks_run, 4, Status::Ok, String::new()));
		a.tick(10.0 + READ_SECS + 0.1);
		assert_eq!(a.step, Step::Install);
	}

	#[test]
	fn answers_of_the_previous_run_are_ignored() {
		let mut a = checked([Status::Ok; 5]);
		let old = a.checks_run;
		a.click("back");
		assert_eq!(a.step, Step::Start);
		a.click("next");
		a.on_event(Event::Check(old, 0, Status::Ok, String::new()));
		a.on_event(Event::ChecksDone(old));
		assert!(a.checks_running);
		assert_eq!(a.checks[0].0, Status::Waiting);
		a.tick(60.0);
		assert_eq!(a.step, Step::Checks);
	}

	#[test]
	fn back_to_the_checks_does_not_go_on() {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.step = Step::WebView;
		a.click("back");
		assert_eq!(a.step, Step::Checks);
		let run = a.checks_run;
		for i in 0..5 {
			a.on_event(Event::Check(run, i, Status::Ok, String::new()));
		}
		a.on_event(Event::ChecksDone(run));
		a.tick(60.0);
		assert_eq!(a.step, Step::Checks);
		a.default_action();
		assert_eq!(a.step, Step::Install);
	}

	#[test]
	fn existing_install_keeps_its_folder() {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.existing = Some(old_install());
		a.default_action();
		assert_eq!((a.step, &a.dir), (Step::Checks, &old_install().dir));
		a.go(Step::Install);
		a.on_event(Event::Installed(Err(install::Failed {
			error: InstallError::NoSpace(String::new()),
			stuck: None,
		})));
		assert!(a.failure.as_ref().is_some_and(|f| f.second.is_none()));
	}

	#[test]
	fn enter_never_starts_uninstall() {
		let mut a = App::new(Mode::Uninstall, Lang::Ru, None);
		a.default_action();
		assert_eq!(a.un, Un::Confirm);
		assert_eq!(a.default_focus().as_deref(), Some("cancel"));
		a.click("next");
		assert!(matches!(a.un, Un::Running(_)));
	}

	#[test]
	fn broken_webview_is_reinstalled_instead_of_retry() {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.go(Step::Test);
		a.on_event(Event::Tested(Err((3, String::new()))));
		a.default_action();
		assert_eq!(a.step, Step::WebView);
	}

	#[test]
	fn question_closes_when_there_is_nothing_to_stop() {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.go(Step::Install);
		a.escape();
		a.on_event(Event::Installed(Ok(Box::default())));
		assert!(a.step == Step::Test && a.modal.is_none());
	}

	#[test]
	fn removing_from_the_wizard_keeps_data_by_default() {
		let mut a = App::new(Mode::Wizard, Lang::En, None);
		a.existing = Some(old_install());
		a.click("choice:1");
		a.click("next");
		assert_eq!(a.mode, Mode::Uninstall);
		assert_eq!(a.un, Un::Confirm);
		assert!(!a.delete_data);
	}

	#[test]
	fn enter_in_the_question_keeps_installing() {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.step = Step::Install;
		a.escape();
		assert_eq!(a.modal, Some(Modal::Cancel));
		a.default_action();
		assert!(a.modal.is_none() && !a.close);
	}

	fn installed(pc: &Arc<Pc>) -> App {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.system = pc.clone();
		a.dir = pc.dir();
		a.go(Step::Install);
		a.on_event(Event::Installed(Ok(pc.install("v2", None).ok().unwrap())));
		a.on_event(Event::Tested(Err((2, String::new()))));
		a
	}

	#[test]
	fn closing_after_a_failed_test_brings_the_old_version_back() {
		let pc = Arc::new(Pc::new("app-close").with_old());
		let before = pc.state();
		let mut a = installed(&pc);
		a.escape();
		assert!(a.close);
		assert_eq!(pc.state(), before);
		// Окно ещё живо и закрывают его снова.
		a.escape();
		assert_eq!(pc.state(), before);
	}

	#[test]
	fn closing_after_a_rolled_back_failure_changes_nothing() {
		let pc = Arc::new(Pc::new("app-failed").with_old());
		let before = pc.state();
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.system = pc.clone();
		a.dir = pc.dir();
		a.go(Step::Install);
		a.on_event(Event::Installed(Err(install::Failed {
			error: InstallError::System("registry".into()),
			stuck: None,
		})));
		a.escape();
		assert!(a.close);
		assert_eq!(pc.state(), before);
	}

	#[test]
	fn failed_rollback_is_shown_once() {
		let pc = Arc::new(Pc::new("app-stuck").with_old());
		let before = pc.state();
		let mut a = installed(&pc);
		pc.fail_restore.store(true, Ordering::Relaxed);
		a.escape();
		assert!(!a.close && a.stuck);
		assert_eq!(a.failure.as_ref().unwrap().title, "err.rollbackTitle");
		assert!(a.buttons().iter().all(|b| b.id != "finishAnyway"));
		a.escape();
		assert!(a.close);
		pc.fail_restore.store(false, Ordering::Relaxed);
		a.escape();
		assert_eq!(pc.state(), before);
	}

	#[test]
	fn finishing_anyway_keeps_the_new_version() {
		let pc = Arc::new(Pc::new("app-anyway").with_old());
		let mut a = installed(&pc);
		a.click("finishAnyway");
		a.escape();
		assert!(a.close);
		assert_eq!(pc.exe(), b"v2");
	}

	#[test]
	fn silent_update_returns_the_old_version() {
		let pc = Pc::new("silent").with_old();
		let before = pc.state();
		let bad = || Err((2, String::new()));
		let good = || Ok((1, String::new()));
		let e = finish_silent(&pc, pc.install("v2", None), bad)
			.err()
			.unwrap();
		assert!(e.stuck.is_none());
		assert_eq!(pc.state(), before);

		pc.fail_restore.store(true, Ordering::Relaxed);
		let e = finish_silent(&pc, pc.install("v2", None), bad)
			.err()
			.unwrap();
		assert!(e.stuck.is_some());
		pc.fail_restore.store(false, Ordering::Relaxed);
		assert!(finish_silent(&pc, pc.install("v3", e.stuck), good).is_ok());
		assert_eq!(pc.exe(), b"v3");
	}

	#[test]
	fn failed_silent_update_can_be_closed() {
		let mut a = App::new(Mode::Silent, Lang::Ru, None);
		a.relaunch = false;
		a.escape();
		assert!(!a.close);
		a.on_event(Event::SilentDone(Err(SilentError {
			cause: Cause::Other,
			details: "registry".into(),
			stuck: None,
		})));
		a.escape();
		assert!(a.close);
	}

	/// Задачи не выполняются, а только считаются.
	fn counted() -> (Spawner, Arc<AtomicU32>) {
		let n = Arc::new(AtomicU32::new(0));
		let count = n.clone();
		let spawn: Spawner = Arc::new(move |_| {
			count.fetch_add(1, Ordering::Relaxed);
		});
		(spawn, n)
	}

	#[test]
	fn double_retry_starts_one_silent_update() {
		let (spawn, n) = counted();
		let mut a = App::new(Mode::Silent, Lang::Ru, Some(spawn));
		a.relaunch = false;
		a.start_silent();
		// Пока идёт, кнопок нет, даже если щелчок пришёл с прошлого кадра.
		a.click("next");
		a.click("openPrevious");
		assert!(n.load(Ordering::Relaxed) == 1 && !a.close);
		a.on_event(Event::SilentDone(Err(SilentError {
			cause: Cause::Open,
			details: String::new(),
			stuck: None,
		})));
		assert!(!a.writing());
		a.click("next");
		a.click("next");
		a.click("openPrevious");
		assert!(n.load(Ordering::Relaxed) == 2 && !a.close);
	}

	#[test]
	fn hidden_buttons_do_nothing() {
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.go(Step::Install);
		a.click("finishAnyway");
		a.click("wvReinstall");
		a.click("modal:stop");
		assert!(a.step == Step::Install && !a.close);
		a.escape();
		a.click("cancel");
		assert!(a.modal.is_some());
	}

	#[test]
	fn end_of_session_rolls_back() {
		let pc = Arc::new(Pc::new("app-session").with_old());
		let before = pc.state();
		// Открыта ошибка пробного запуска.
		let mut a = installed(&pc);
		a.end_session(|| unreachable!());
		assert_eq!(pc.state(), before);

		// Установка ещё идёт: дожидаемся её и возвращаем прежнее.
		let mut a = App::new(Mode::Wizard, Lang::Ru, None);
		a.system = pc.clone();
		a.dir = pc.dir();
		a.go(Step::Install);
		assert!(a.writing());
		a.end_session(|| Some(Event::Installed(pc.install("v2", None))));
		assert_eq!(pc.state(), before);
	}

	#[test]
	fn output_held_by_someone_else_does_not_block() {
		use std::io::Write;
		let (from, mut to) = std::io::pipe().unwrap();
		to.write_all(b"ms=5\n").unwrap();
		let start = std::time::Instant::now();
		let out = Output::read(from).finish(Duration::from_millis(300));
		assert_eq!(out, "ms=5\n");
		assert!(start.elapsed() < Duration::from_secs(5));
		drop(to);
	}

	#[test]
	fn children_that_keep_the_output_are_stopped() {
		use std::os::windows::process::CommandExt;
		let child = std::process::Command::new("cmd")
			.raw_arg(
				"/c echo ms=7& start /b ping -n 60 127.0.0.1 & ping -n 2 127.0.0.1 >nul & exit 3",
			)
			.stdout(std::process::Stdio::piped())
			.creation_flags(0x0800_0000)
			.spawn()
			.unwrap();
		let start = std::time::Instant::now();
		let (code, out) = watch(child, &Arc::default(), Duration::from_secs(20));
		assert_eq!(code, Some(3));
		assert!(out.starts_with("ms=7"));
		assert!(start.elapsed() < Duration::from_secs(10));
	}

	#[test]
	fn version_opened_by_hand_stays() {
		let mark = |pc: &Pc| pc.dir().join("LeeLauncher.pending");
		// Открыли на экране ошибки, потом закрыли установщик.
		let pc = Arc::new(Pc::new("app-used").with_old());
		let mut a = installed(&pc);
		assert!(a.failure.is_some());
		std::fs::remove_file(mark(&pc)).unwrap();
		a.escape();
		assert!(a.close && !a.stuck);
		assert_eq!(pc.exe(), b"v2");

		// Открыли, пока шёл пробный запуск.
		let pc = Pc::new("silent-used").with_old();
		let done = finish_silent(&pc, pc.install("v2", None), || {
			std::fs::remove_file(mark(&pc)).unwrap();
			Err((2, String::new()))
		});
		assert!(done.is_ok());
		assert_eq!(pc.exe(), b"v2");
	}
}
