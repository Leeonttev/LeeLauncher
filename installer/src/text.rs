//! Тексты установщика на двух языках.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
	Ru,
	En,
}

impl Lang {
	pub fn code(self) -> &'static str {
		match self {
			Lang::Ru => "ru",
			Lang::En => "en",
		}
	}

	/// Язык системы: ru/be/kk/uk/ky → русский, иначе английский.
	pub fn system() -> Lang {
		let id = unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() };
		// Основной язык — младшие 10 бит LANGID.
		match id & 0x3ff {
			0x19 | 0x23 | 0x3f | 0x22 | 0x40 => Lang::Ru,
			_ => Lang::En,
		}
	}
}

const TEXTS: &[(&str, &str, &str)] = &[
	("step.start", "Язык и папка", "Language and folder"),
	("step.existing", "Что сделать", "What to do"),
	("step.checks", "Проверка", "System check"),
	("step.webview", "WebView2", "WebView2"),
	("step.install", "Установка", "Install"),
	("step.test", "Пробный запуск", "Test run"),
	("step.done", "Готово", "Done"),
	("step.skipped", "есть", "ready"),
	("version", "Версия {v}", "Version {v}"),
	("common.next", "Далее", "Next"),
	("common.back", "Назад", "Back"),
	("common.cancel", "Отмена", "Cancel"),
	("common.close", "Закрыть", "Close"),
	("common.retry", "Повторить", "Try again"),
	("common.details", "Подробнее", "Details"),
	("common.copy", "Скопировать", "Copy"),
	("common.copied", "Скопировано", "Copied"),
	(
		"start.title",
		"Установка LeeLauncher",
		"Install LeeLauncher",
	),
	("start.language", "Язык", "Language"),
	("folder.label", "Папка", "Folder"),
	("folder.change", "Изменить…", "Change…"),
	(
		"folder.space",
		"Нужно {need}, свободно {free}. Права администратора не нужны",
		"Needs {need}, {free} free. No admin rights needed",
	),
	(
		"folder.need",
		"Нужно {need}. Права администратора не нужны",
		"Needs {need}. No admin rights required",
	),
	(
		"folder.desktop",
		"Ярлык на рабочем столе",
		"Desktop shortcut",
	),
	(
		"folder.startMenu",
		"Ярлык в меню «Пуск»",
		"Start menu shortcut",
	),
	(
		"folder.errData",
		"Здесь лежат данные лаунчера, выберите другую папку",
		"The launcher keeps its data here, choose another folder",
	),
	(
		"folder.errAdmin",
		"Нужны права администратора, выберите другую папку",
		"Admin rights needed, choose another folder",
	),
	(
		"folder.errRoot",
		"Выберите папку, а не весь диск",
		"Choose a folder, not a whole drive",
	),
	("checks.otherFolder", "Другая папка", "Other folder"),
	("checks.title", "Проверяем компьютер", "Checking your PC"),
	("checks.windows", "Windows", "Windows"),
	(
		"checks.windowsOk",
		"Windows {ver}, 64-бит",
		"Windows {ver}, 64-bit",
	),
	(
		"checks.windowsErr",
		"нужна 64-битная Windows 10 (1809) или новее",
		"needs 64-bit Windows 10 (1809) or later",
	),
	("checks.disk", "Место на диске", "Disk space"),
	(
		"checks.diskOk",
		"свободно {free}, нужно {need}",
		"{free} free, {need} needed",
	),
	(
		"checks.diskErr",
		"есть {free} из {need}",
		"{free} of {need}",
	),
	("checks.access", "Доступ к папке", "Folder access"),
	("checks.accessOk", "можно записывать", "writable"),
	("checks.accessErr", "нет доступа", "no access"),
	("checks.webview", "WebView2", "WebView2"),
	("checks.webviewOk", "версия {v}", "version {v}"),
	(
		"checks.webviewWarn",
		"не найден, поставим дальше",
		"not found, we’ll install it next",
	),
	("checks.closed", "LeeLauncher", "LeeLauncher"),
	("checks.closedOk", "закрыт", "closed"),
	("checks.closedErr", "открыт", "is open"),
	("checks.closeApp", "Закрыть его", "Close it"),
	("checks.net", "Интернет", "Internet"),
	("checks.netOk", "есть", "connected"),
	(
		"checks.netWarn",
		"нет, нужен для WebView2",
		"offline, WebView2 needs it",
	),
	("checks.checking", "проверяем", "checking"),
	("webview.title", "Нужен WebView2", "WebView2 is needed"),
	(
		"webview.text",
		"На нём работает окно лаунчера. Это бесплатный компонент Microsoft, в Windows 11 он обычно уже есть, а здесь его нет.",
		"The launcher window runs on it. It’s a free Microsoft component. Windows 11 usually has it, but this PC doesn’t.",
	),
	(
		"webview.size",
		"Скачаем около 130 МБ с серверов Microsoft",
		"We’ll download about 130 MB from Microsoft",
	),
	(
		"webview.time",
		"Обычно занимает 1–3 минуты",
		"Usually takes 1–3 minutes",
	),
	("webview.install", "Установить WebView2", "Install WebView2"),
	("webview.installing", "Устанавливаем…", "Installing…"),
	(
		"webview.runTitle",
		"Устанавливаем WebView2",
		"Installing WebView2",
	),
	(
		"webview.runText",
		"Работает установщик Microsoft, не выключайте компьютер",
		"Microsoft’s installer is running, keep your PC on",
	),
	(
		"webview.runLabel",
		"Скачивание и установка",
		"Downloading and installing",
	),
	("webview.elapsed", "прошло {time}", "{time} elapsed"),
	(
		"webview.usually",
		"Обычно 1–3 минуты",
		"Usually 1–3 minutes",
	),
	(
		"webview.waitTitle",
		"Дождитесь WebView2",
		"Wait for WebView2",
	),
	(
		"webview.waitText",
		"Установщик Microsoft уже работает, прервать его нельзя. После него окно можно закрыть.",
		"Microsoft’s installer is already running and can’t be stopped. You can close the window after it finishes.",
	),
	("webview.waitOk", "Понятно", "Got it"),
	("webview.errStep", "Установка WebView2", "WebView2 setup"),
	(
		"webview.errTitle",
		"WebView2 не установился",
		"WebView2 didn’t install",
	),
	(
		"webview.errText",
		"Файлы Microsoft не скачались. Проверьте интернет и повторите или возьмите WebView2 на сайте Microsoft.",
		"Microsoft’s files didn’t download. Check your connection and try again, or get WebView2 from Microsoft’s site.",
	),
	("webview.site", "Сайт Microsoft", "Microsoft website"),
	(
		"webview.done",
		"WebView2 установлен · {v}",
		"WebView2 installed · {v}",
	),
	("install.title", "Устанавливаем", "Installing"),
	("install.files", "Файлы программы", "Program files"),
	("install.shortcuts", "Ярлыки", "Shortcuts"),
	(
		"install.registry",
		"Запись в «Установленных приложениях»",
		"Entry in Installed apps",
	),
	("test.title", "Пробный запуск", "Test run"),
	(
		"test.text",
		"Открываем лаунчер незаметно, ваши данные не трогаем",
		"Opening the launcher in the background, your data stays untouched",
	),
	("test.starts", "Программа запускается", "The app starts"),
	("test.startsOk", "{t} с", "{t} s"),
	("test.webview", "WebView2 работает", "WebView2 works"),
	("test.render", "Окно рисуется", "The window renders"),
	(
		"done.title",
		"LeeLauncher установлен",
		"LeeLauncher is installed",
	),
	(
		"done.updated",
		"LeeLauncher обновлён до {v}",
		"LeeLauncher updated to {v}",
	),
	("done.version", "Версия", "Version"),
	(
		"done.both",
		"рабочий стол и меню «Пуск»",
		"desktop and Start menu",
	),
	("done.desktop", "рабочий стол", "desktop"),
	("done.startMenu", "меню «Пуск»", "Start menu"),
	("done.launch", "Запустить LeeLauncher", "Launch LeeLauncher"),
	(
		"err.copyTitle",
		"Файлы не записались",
		"The files weren’t written",
	),
	(
		"err.copyText",
		"Возможно, папку занял антивирус или другая программа.",
		"An antivirus or another app may be using the folder.",
	),
	("err.spaceTitle", "Не хватает места", "Not enough space"),
	(
		"err.spaceText",
		"На диске {drive} закончилось место. Освободите {need} и повторите.",
		"{drive} ran out of space. Free up {need} and try again.",
	),
	(
		"err.systemTitle",
		"Windows не дала закончить установку",
		"Windows didn’t let the setup finish",
	),
	(
		"err.systemText",
		"Не записались ярлыки или запись в «Установленных приложениях». Всё вернули как было, можно повторить.",
		"The shortcuts or the entry in Installed apps couldn’t be saved. Everything is back as it was, you can try again.",
	),
	(
		"err.rollbackTitle",
		"Не удалось вернуть всё как было",
		"Couldn’t put everything back",
	),
	(
		"err.rollbackText",
		"Сборки, миры и аккаунты не тронуты. Закройте LeeLauncher и повторите: установка начнётся заново.",
		"Your instances, worlds and accounts are untouched. Close LeeLauncher and try again: the setup will start over.",
	),
	(
		"err.testTitle",
		"Лаунчер не запустился",
		"The launcher didn’t start",
	),
	(
		"err.testText",
		"Файлы на месте, но окно не открылось. Повторите. Если не поможет, скопируйте подробности и отправьте автору.",
		"The files are in place, but the window didn’t open. Try again. If that doesn’t help, copy the details and send them to the author.",
	),
	("err.logs", "Папка логов", "Logs folder"),
	("err.finishAnyway", "Всё равно завершить", "Finish anyway"),
	(
		"err.wvTitle",
		"WebView2 не отвечает",
		"WebView2 isn’t responding",
	),
	(
		"err.wvText",
		"WebView2 установлен, но не запускается. Переустановите его.",
		"WebView2 is installed but won’t start. Reinstall it.",
	),
	(
		"err.wvReinstall",
		"Переустановить WebView2",
		"Reinstall WebView2",
	),
	(
		"err.payloadTitle",
		"В этом установщике нет лаунчера",
		"This installer has no launcher inside",
	),
	(
		"err.payloadText",
		"Файл повреждён или собран не полностью. Скачайте установщик заново.",
		"This installer is damaged or incomplete. Download it again.",
	),
	(
		"cancel.title",
		"Прервать установку?",
		"Stop the installation?",
	),
	(
		"cancel.text",
		"Скопированные файлы удалим. Начать заново можно в любой момент.",
		"Copied files will be removed. You can start again any time.",
	),
	("cancel.stop", "Прервать", "Stop"),
	("cancel.keep", "Продолжить", "Keep going"),
	(
		"existing.title",
		"LeeLauncher уже установлен",
		"LeeLauncher is already installed",
	),
	("existing.update", "Обновить до {new}", "Update to {new}"),
	(
		"existing.updateText",
		"Сборки, миры и аккаунты останутся",
		"Your instances, worlds and accounts will stay",
	),
	("existing.updateAction", "Обновить", "Update"),
	("existing.reinstall", "Переустановить", "Reinstall"),
	(
		"existing.reinstallText",
		"Заменим файлы, если что-то сломалось",
		"Replaces the files if something broke",
	),
	(
		"existing.downgrade",
		"Установить {new} вместо {old}",
		"Install {new} instead of {old}",
	),
	(
		"existing.downgradeText",
		"Более старая версия. Новые сборки могут не открыться",
		"An older version. Newer instances may not open",
	),
	("existing.downgradeAction", "Установить", "Install"),
	("existing.remove", "Удалить", "Uninstall"),
	(
		"existing.removeText",
		"Данные по вашему выбору",
		"Your data is up to you",
	),
	(
		"uninstall.title",
		"Удалить LeeLauncher?",
		"Uninstall LeeLauncher?",
	),
	(
		"uninstall.text",
		"Уберём программу и ярлыки",
		"Removes the app and its shortcuts",
	),
	(
		"uninstall.data",
		"Удалить и мои данные",
		"Also delete my data",
	),
	(
		"uninstall.dataSize",
		"Удалить и мои данные · {size}",
		"Also delete my data · {size}",
	),
	(
		"uninstall.dataHint",
		"Сборки, миры, скриншоты, скины, вход в аккаунты",
		"Instances, worlds, screenshots, skins, account sign-ins",
	),
	(
		"uninstall.warn",
		"Миры и сборки удалятся навсегда",
		"Worlds and instances will be gone for good",
	),
	("uninstall.action", "Удалить", "Uninstall"),
	("uninstall.actionAll", "Удалить всё", "Delete everything"),
	("uninstall.running", "Удаляем", "Uninstalling"),
	(
		"uninstall.done",
		"LeeLauncher удалён",
		"LeeLauncher is uninstalled",
	),
	(
		"uninstall.doneData",
		"Ваши данные остались в папке",
		"Your data is still in this folder",
	),
	(
		"uninstall.doneAll",
		"Программа и данные удалены",
		"The app and its data are removed",
	),
	("uninstall.openFolder", "Открыть папку", "Open folder"),
	(
		"uninstall.errStep",
		"Удаление LeeLauncher",
		"Uninstalling LeeLauncher",
	),
	(
		"uninstall.errTitle",
		"Не удалось удалить",
		"Couldn’t uninstall",
	),
	(
		"uninstall.errText",
		"Часть файлов занята другой программой. Закройте её и повторите.",
		"Some files are used by another app. Close it and try again.",
	),
	(
		"uninstall.errOpen",
		"LeeLauncher открыт. Закройте его и повторите.",
		"LeeLauncher is open. Close it and try again.",
	),
	("silent.title", "Обновляем до {v}", "Updating to {v}"),
	(
		"silent.text",
		"Лаунчер откроется сам",
		"The launcher will open by itself",
	),
	("silent.progress", "Заменяем файлы", "Replacing files"),
	("silent.errTitle", "Не удалось обновить", "Couldn’t update"),
	(
		"silent.errText",
		"Прежняя версия на месте. Попробуйте ещё раз",
		"The previous version is still here. Try again",
	),
	(
		"silent.errOpen",
		"LeeLauncher ещё открыт. Закройте его и повторите",
		"LeeLauncher is still open. Close it and try again",
	),
	(
		"silent.errBusy",
		"Открыт другой установщик LeeLauncher. Закройте его и повторите",
		"Another LeeLauncher installer is open. Close it and try again",
	),
	("silent.copy", "Скопировать подробности", "Copy details"),
	(
		"busy.text",
		"Другой установщик LeeLauncher ещё работает. Подождите минуту и запустите снова.",
		"Another LeeLauncher installer is still running. Wait a minute and start it again.",
	),
	(
		"shutdown.reason",
		"LeeLauncher устанавливается, это займёт меньше минуты",
		"LeeLauncher is being installed, it takes less than a minute",
	),
	(
		"silent.errRollback",
		"Прежнюю версию вернуть не удалось, данные не тронуты. Повторите или скачайте установщик заново",
		"The previous version couldn’t be restored, your data is untouched. Try again or download the installer",
	),
	("silent.openPrevious", "Открыть прежнюю", "Open previous"),
	(
		"folder.errSpace",
		"Нужно {need}, а свободно {free}",
		"{need} needed, only {free} free",
	),
	(
		"test.failedNote",
		"Пробный запуск не прошёл",
		"The test run failed",
	),
	("done.folder", "Папка", "Folder"),
	("done.shortcuts", "Ярлыки", "Shortcuts"),
	("existing.text", "Версия {old}", "Version {old}"),
	("size.kb", "{n} КБ", "{n} KB"),
	("size.mb", "{n} МБ", "{n} MB"),
	("size.gb", "{n} ГБ", "{n} GB"),
];

pub fn t(lang: Lang, key: &str) -> &'static str {
	match TEXTS.iter().find(|(k, _, _)| *k == key) {
		Some((_, ru, en)) => match lang {
			Lang::Ru => ru,
			Lang::En => en,
		},
		None => {
			debug_assert!(false, "нет текста {key}");
			""
		}
	}
}

/// Текст с подстановками `{имя}`.
pub fn tf(lang: Lang, key: &str, args: &[(&str, &str)]) -> String {
	let mut s = t(lang, key).to_owned();
	for (name, value) in args {
		s = s.replace(&format!("{{{name}}}"), value);
	}
	s
}

/// Размер для людей: «82 МБ», «1,4 ГБ».
pub fn size(lang: Lang, bytes: u64) -> String {
	const KB: f64 = 1024.0;
	let b = bytes as f64;
	let (key, value) = if b >= KB * KB * KB {
		("size.gb", b / (KB * KB * KB))
	} else if b >= KB * KB {
		("size.mb", b / (KB * KB))
	} else {
		("size.kb", (b / KB).max(1.0))
	};
	let mut n = if value >= 10.0 {
		format!("{value:.0}")
	} else {
		format!("{value:.1}")
	};
	if n.ends_with(".0") {
		n.truncate(n.len() - 2);
	}
	if lang == Lang::Ru {
		n = n.replace('.', ",");
	}
	tf(lang, key, &[("n", &n)])
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn every_key_has_both_languages() {
		for (key, ru, en) in TEXTS {
			assert!(!ru.is_empty() && !en.is_empty(), "{key}");
		}
		let mut keys: Vec<_> = TEXTS.iter().map(|(k, _, _)| *k).collect();
		keys.sort();
		keys.dedup();
		assert_eq!(keys.len(), TEXTS.len(), "повтор ключа");
	}

	#[test]
	fn every_key_is_used() {
		let code = concat!(
			include_str!("app.rs"),
			include_str!("main.rs"),
			include_str!("window.rs"),
			include_str!("ui.rs"),
			include_str!("text.rs")
		);
		for (key, _, _) in TEXTS {
			let quoted = format!("\"{key}\"");
			assert!(code.matches(&quoted).count() > 1, "не нужен {key}");
		}
	}

	#[test]
	fn formats_sizes() {
		assert_eq!(size(Lang::Ru, 1536 * 1024), "1,5 МБ");
		assert_eq!(size(Lang::En, 200 * 1024 * 1024), "200 MB");
		assert_eq!(size(Lang::Ru, 3 * 1024 * 1024 * 1024), "3 ГБ");
		assert_eq!(size(Lang::En, 10), "1 KB");
		assert_eq!(tf(Lang::Ru, "version", &[("v", "0.2.0")]), "Версия 0.2.0");
	}
}
