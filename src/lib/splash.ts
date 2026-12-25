/**
 * Загрузочный экран: искра прокатывается, за ней остаётся название, логотип улетает в шапку.
 * Разметка — index.html, первый кадр и качение — public/splash.{js,css}: они идут, пока разбирается этот код.
 * Здесь — конец: полёт в шапку и появление интерфейса, который уже нарисован под слоем.
 * О готовности и местах говорит DOM приложения: `data-screen`, `data-home`, `data-home-block`, `data-brand`.
 */

const IN_OUT = "cubic-bezier(0.65, 0, 0.35, 1)";
const OUT = "cubic-bezier(0.333, 1, 0.667, 1)";

/** Искра докатилась на 620-й миллисекунде, логотип чуть постоял. */
const ROLLED = 690;
/** Сборок нет дольше этого — открываем Главную со скелетонами. */
const DATA_LIMIT = 1000;
/** Интерфейс нарисован поздно — сборкам всё равно даём прийти. */
const DATA_GRACE = 300;
/** Шрифты и обложку готовой Главной ждём не дольше. */
const PAINT_LIMIT = 300;

const FLIGHT = 290;
/** Дальше — от начала полёта. */
const HEADER = { delay: 190, duration: 270 };
const BLOCK = { delay: 160, duration: 230, stagger: 45, rise: 22 };
/** Настоящий логотип чуть чётче прилетевшего: подмена растворением. */
const SWAP = 120;

/** Лететь некуда или место в шапке сдвинулось — слой растворяется. */
const FADE = 180;

/** Предохранитель: интерфейс нарисован, а слой всё ещё жив. Обычно он уходит за полторы секунды. */
const STUCK_AFTER = 4000;

/** `blank` — показывать ещё нечего, `crashed` — вместо приложения экран ошибки, `loading` — Главная без сборок. */
type Stage = "blank" | "crashed" | "loading" | "ready";

const frameOf = () => document.getElementById("root")?.firstElementChild ?? null;

function readStage(): Stage {
	const frame = frameOf();
	if (!frame) return "blank";
	const screen = frame.getAttribute("data-screen");
	if (screen === null) return "crashed";
	if (screen === "waiting") return "blank";
	return frame.querySelector('[data-home="loading"]') ? "loading" : "ready";
}

/** Логотип в шапке, который виден: полный или, в узком окне, одна искра. */
function headerLogo() {
	for (const logo of document.querySelectorAll<SVGSVGElement>("#root [data-brand] svg")) {
		const box = logo.getBoundingClientRect();
		if (box.width) return { logo, box };
	}
	return null;
}

/** Всё, что проявляется в шапке, кроме логотипа. */
function headerParts(frame: Element): Element[] {
	const header = frame.querySelector("header");
	if (!header) return [];
	const split = (element: Element): Element[] =>
		element.matches("[data-brand]")
			? []
			: element.querySelector("[data-brand]")
				? [...element.children].flatMap(split)
				: [element];
	return [...header.children].flatMap(split);
}

/** Блоки Главной поднимаются по одному, любой другой экран — целиком. */
function contentParts(frame: Element): Element[] {
	const blocks = [...frame.querySelectorAll("[data-home-block]")];
	if (blocks.length) return blocks;
	return [...frame.children].filter(
		(element) => !element.matches("header, [data-brand], [data-winter-snow]"),
	);
}

type Flight = {
	/** Настоящий логотип прячется, пока не прилетит этот. */
	hidden: Animation;
	last: Animation;
};

function fly(splash: HTMLElement, logo: HTMLElement): Flight | null {
	const frame = frameOf();
	const target = headerLogo();
	if (!frame || !target) return null;
	const from = logo.getBoundingClientRect();
	const scale = target.box.height / from.height;
	const small = target.box.width < (from.width * scale) / 2;

	const reveal = headerParts(frame).map((element) =>
		element.animate({ opacity: [0, 1] }, { ...HEADER, easing: OUT, fill: "backwards" }),
	);
	contentParts(frame).forEach((element, index) => {
		const { delay, duration, stagger, rise } = BLOCK;
		reveal.push(
			element.animate(
				{ opacity: [0, 1], transform: [`translateY(${rise}px)`, "translateY(0px)"] },
				{ delay: delay + index * stagger, duration, easing: OUT, fill: "backwards" },
			),
		);
	});
	const hidden = target.logo.animate({ opacity: [0, 0] }, { duration: FLIGHT });

	const { left, top } = target.box;
	logo.animate(
		{
			transform: [
				"translate(0px, 0px) scale(1)",
				`translate(${left - from.left}px, ${top - from.top}px) scale(${scale})`,
			],
		},
		{ duration: FLIGHT, easing: IN_OUT, fill: "forwards" },
	);
	if (small)
		logo.querySelector(".splash-word svg")?.animate(
			{ opacity: [1, 0] },
			{ duration: FLIGHT * 0.7, easing: IN_OUT, fill: "forwards" },
		);
	const swap = logo.animate({ opacity: [1, 0] }, { delay: FLIGHT, duration: SWAP, fill: "forwards" });

	// Интерфейс под слоем уже спрятан своими анимациями, фон у него тот же.
	splash.querySelector(".splash-back")?.remove();
	const end = (animation: Animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0);
	return { hidden, last: [swap, ...reveal].reduce((a, b) => (end(b) > end(a) ? b : a)) };
}

/** По таймеру, а не по кадрам: в скрытом окне кадров нет. */
function removeWhenStuck(splash: HTMLElement) {
	let since: number | null = null;
	const timer = setInterval(() => {
		if (!splash.isConnected) clearInterval(timer);
		else if (frameOf() && readStage() !== "blank") {
			since ??= performance.now();
			if (performance.now() - since > STUCK_AFTER) splash.remove();
		}
	}, 500);
}

/** Ошибка заставки не должна мешать лаунчеру: слой просто убирается. */
export function runSplash() {
	const splash = document.getElementById("splash");
	if (!splash) return;
	try {
		removeWhenStuck(splash);
		start(splash);
	} catch (err) {
		console.warn("splash", err);
		splash.remove();
	}
}

function start(splash: HTMLElement) {
	const logo = splash.querySelector<HTMLElement>(".splash-logo");
	if (!logo) {
		splash.remove();
		return;
	}
	const still = "reduceMotion" in document.documentElement.dataset;

	let drawnAt: number | null = null;
	let readyAt: number | null = null;
	let painted = false;
	let flight: Flight | null = null;
	let leaving = false;
	let size = "";

	const leave = (animation: Animation) => {
		animation.onfinish = () => splash.remove();
	};
	const fade = (duration: number) => {
		leaving = true;
		leave(splash.animate({ opacity: [1, 0] }, { duration, fill: "forwards" }));
	};
	const isPainted = (now: number) => {
		if (readyAt === null) {
			readyAt = now;
			const cover = document.querySelector<HTMLImageElement>("#root [data-home-block] img");
			void Promise.allSettled([document.fonts.ready, cover?.decode()]).then(() => (painted = true));
		}
		return painted || now - readyAt > PAINT_LIMIT;
	};

	const step = () => {
		if (!splash.isConnected || leaving) return;
		try {
			advance();
			requestAnimationFrame(step);
		} catch (err) {
			console.warn("splash", err);
			splash.remove();
		}
	};

	const advance = () => {
		const windowSize = `${window.innerWidth}x${window.innerHeight}`;

		if (flight) {
			// Окно изменилось — логотип уже не попадёт на место. Интерфейс дальше проявляется сам.
			if (windowSize !== size) {
				flight.hidden.finish();
				flight.last.onfinish = null;
				fade(FADE);
			}
			return;
		}

		const stage = readStage();
		if (stage === "crashed") {
			splash.remove();
			return;
		}
		if (stage !== "blank") splash.querySelector(".splash-fail")?.remove();
		const startedAt = Number(splash.dataset.startedAt);
		if (stage === "blank" || !startedAt) return;
		const now = performance.now();
		drawnAt ??= now;
		const elapsed = now - startedAt;
		if (stage === "loading") {
			if (elapsed <= DATA_LIMIT || now - drawnAt <= DATA_GRACE) return;
		} else if (!isPainted(now)) return;

		if (still) {
			fade(150);
			return;
		}
		if (elapsed < ROLLED) return;
		flight = fly(splash, logo);
		size = windowSize;
		if (flight) leave(flight.last);
		else fade(FADE);
	};
	step();
}
