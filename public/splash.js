// Первый кадр загрузочного экрана и нажатия на нём: они гасятся, пропустить заставку нельзя. Дальше им управляет src/lib/splash.ts.
(function () {
	var splash = document.getElementById("splash");
	var navigation = performance.getEntriesByType("navigation")[0];
	// Перезагрузка страницы — не запуск лаунчера.
	if (navigation && navigation.type === "reload") {
		splash.remove();
		return;
	}

	// Зимой вместо искры снежинка: условие и ключ как в src/lib/winter.ts, контуры — как в components/brand/snowflake.tsx.
	function winter() {
		if ([11, 0, 1].indexOf(new Date().getMonth()) === -1) return false;
		try {
			return localStorage.getItem("leelauncher:winter") !== "false";
		} catch (e) {
			return true;
		}
	}
	if (winter()) {
		var parts = [
			"M45.79 17.24L45.79 40.28Q45.79 50 54.21 54.86L74.16 66.38M47.9 48.78L74.16 33.62M35.74 8.81L45.79 17.24L55.84 8.81M76.44 20.7L74.16 33.62L86.49 38.11M86.49 61.89L74.16 66.38L76.44 79.3",
			"M45.79 82.76L45.79 75.27C45.79 68.47 29.8 59.23 23.9 62.64L17.42 66.38M55.84 91.19L45.79 82.76L35.74 91.19M15.14 79.3L17.42 66.38L5.09 61.89",
			"M28.11 39.79L17.42 33.62M5.09 38.11L17.42 33.62L15.14 20.7",
		];
		splash.querySelector(".splash-spark").innerHTML =
			'<g class="flake" transform="scale(1.165)">' +
			parts
				.map(function (d, i) {
					return "<path" + (i ? "" : ' class="brand"') + ' d="' + d + '"/>';
				})
				.join("") +
			"</g>";
	}

	/** Окно не ответило за это время — начинаем и без ответа. */
	var SHOW_WAIT = 500;

	function run() {
		if (splash.dataset.startedAt) return;
		splash.dataset.startedAt = String(performance.now());
		splash.classList.add("run");
	}

	// Окно создаётся скрытым и показывается вместе с первым кадром. Ошибка — у окна пробного запуска нет прав.
	var shown = false;
	function show() {
		if (shown) return;
		shown = true;
		setTimeout(run, SHOW_WAIT);
		try {
			var tauri = window.__TAURI_INTERNALS__;
			tauri.invoke("plugin:window|show", { label: tauri.metadata.currentWindow.label }).then(run, run);
		} catch (e) {
			run();
		}
	}
	requestAnimationFrame(show);
	// WebKit может не рисовать кадры, пока окно скрыто.
	if (document.hidden) setTimeout(show, 100);

	/** Основной код так и не нарисовал ничего: говорим об этом. Пока он ещё грузится, ждём дольше. */
	var FAIL_AFTER = 12000;
	var FAIL_LIMIT = 30000;

	function closeWindow() {
		var tauri = window.__TAURI_INTERNALS__;
		tauri.invoke("plugin:window|close", { label: tauri.metadata.currentWindow.label });
	}
	function fail() {
		if (!splash.isConnected || document.getElementById("root").childElementCount) return;
		if (document.readyState !== "complete" && performance.now() < FAIL_LIMIT) {
			setTimeout(fail, 1000);
			return;
		}
		var ru = document.documentElement.lang !== "en";
		var box = document.createElement("div");
		var text = document.createElement("p");
		var close = document.createElement("button");
		box.className = "splash-fail";
		text.setAttribute("role", "alert");
		text.textContent = ru
			? "Лаунчер не загрузился. Закройте его и запустите снова. Если не поможет, переустановите: сборки и миры останутся."
			: "The launcher didn't load. Close it and start it again. If that doesn't help, reinstall it: your instances and worlds will stay.";
		close.type = "button";
		close.textContent = ru ? "Закрыть" : "Close";
		close.addEventListener("click", closeWindow);
		box.append(text, close);
		splash.removeAttribute("aria-hidden");
		splash.append(box);
		close.focus();
	}
	setTimeout(fail, FAIL_AFTER);

	// Щелчок не должен забирать фокус у экрана под заставкой.
	splash.addEventListener("mousedown", function (event) {
		event.preventDefault();
	});

	/** Нажатия вслед за нажатием на заставке — ещё та же серия, в интерфейс она попасть не должна. */
	var SERIES = 400;
	var PRESS_EVENTS = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"];
	var pressedAt = -SERIES;

	function onPress(event) {
		var now = performance.now();
		// Слой ловит нажатия сам, а за верх окно должно тащиться.
		if (splash.isConnected) {
			if (event.type === "pointerdown") pressedAt = now;
			return;
		}
		if (now - pressedAt >= SERIES) {
			PRESS_EVENTS.forEach(function (type) {
				window.removeEventListener(type, onPress, true);
			});
			return;
		}
		// Щелчок без мыши: Enter и пробел на кнопке, стрелки в списках, вызов из кода.
		if (event.type === "click" && event.detail === 0) return;
		if (event.type === "pointerdown") pressedAt = now;
		event.preventDefault();
		event.stopImmediatePropagation();
	}
	PRESS_EVENTS.forEach(function (type) {
		window.addEventListener(type, onPress, true);
	});

	var MODIFIERS = ["Control", "Alt", "AltGraph", "Shift", "Meta", "CapsLock", "NumLock"];
	/** Нажаты на заставке и ещё не отпущены: их повторы тоже гасятся. */
	var held = [];

	function onKey(event) {
		var open = splash.isConnected;
		if (event.type === "keydown" && !event.repeat) release(event.code);
		var blocked = open || held.indexOf(event.code) !== -1;
		if (event.type === "keyup") release(event.code);
		if (!open && !held.length) {
			window.removeEventListener("keydown", onKey, true);
			window.removeEventListener("keyup", onKey, true);
		}
		if (!blocked || MODIFIERS.indexOf(event.key) !== -1 || splash.querySelector(".splash-fail")) return;
		if (event.type === "keydown" && held.indexOf(event.code) === -1) held.push(event.code);
		event.stopImmediatePropagation();
		// Сочетания с Alt и Cmd — системные (Alt+F4, Cmd+Q), их не отменяем.
		if (!event.altKey && !event.metaKey) event.preventDefault();
	}
	function release(code) {
		held = held.filter(function (item) {
			return item !== code;
		});
	}
	window.addEventListener("keydown", onKey, true);
	window.addEventListener("keyup", onKey, true);
})();
