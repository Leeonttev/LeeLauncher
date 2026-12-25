import { useEffect, useRef } from "react";
import { appWindow } from "@/lib/api";
import { useAppearance } from "@/lib/appearance";
import { hasAnyProcess, subscribeInstances } from "@/lib/instances";
import { useWinter } from "@/lib/winter";

type Layer = {
	/** Снежинок на миллион px² окна. */
	density: number;
	radius: [number, number];
	alpha: { dark: number; light: number };
	/** px/с вниз. */
	speed: number;
	/** px вбок в обе стороны. */
	sway: number;
};

const LAYERS: Layer[] = [
	{ density: 30, radius: [1.2, 1.8], alpha: { dark: 0.32, light: 0.5 }, speed: 14, sway: 5 },
	{ density: 12, radius: [2.1, 2.9], alpha: { dark: 0.5, light: 0.7 }, speed: 24, sway: 9 },
];
const COLOR = { dark: "238 246 252", light: "156 196 226" };
/** Делится на 20 отрезков по целой секунде: шаги качания и падения совпадают. */
const SWAY_SECONDS = 20;
const FADE_MS = 320;
const RESIZE_MS = 200;
/** Больше картинке плитки не нужно: края снежинок и так мягкие. */
const MAX_PIXELS = 4_000_000;
/**
 * Снег медленный: на мониторе 180 Гц столько кадров рисовать незачем.
 * WebKit сдвиги шагами считает не на видеокарте, поэтому слоям нужен `will-change`: без него он перерисовывал бы картинку.
 */
const FPS = 30;
const steps = (seconds: number) => `steps(${Math.max(1, Math.round(seconds * FPS))})`;

/** Над ними снега нет: мешал бы читать и печатать. */
const CLEAR = '[data-slot="input-frame"], textarea, [data-no-snow]';

function drawTile(layer: Layer, width: number, height: number, theme: "dark" | "light") {
	const canvas = document.createElement("canvas");
	const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)));
	canvas.width = Math.round(width * scale);
	canvas.height = Math.round(height * scale);
	canvas.style.cssText = `display:block;width:${width}px;height:${height}px`;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("2d");
	context.scale(canvas.width / width, canvas.height / height);
	const color = COLOR[theme];
	const alpha = layer.alpha[theme];
	const [min, max] = layer.radius;
	for (let i = Math.round((layer.density * width * height) / 1e6); i > 0; i--) {
		const r = min + Math.random() * (max - min);
		const x = Math.random() * width;
		// Целиком внутри плитки: на стыке повторов снежинка не разрежется.
		const y = r + Math.random() * (height - 2 * r);
		const fill = context.createRadialGradient(x, y, 0, x, y, r);
		fill.addColorStop(0, `rgb(${color} / ${alpha})`);
		fill.addColorStop(0.55, `rgb(${color} / ${alpha})`);
		fill.addColorStop(1, `rgb(${color} / 0)`);
		context.fillStyle = fill;
		context.fillRect(x - r, y - r, 2 * r, 2 * r);
	}
	return canvas;
}

/** Плитка высотой в окно повторена дважды: сдвинулась на свою высоту — начинает сначала. */
function buildLayer(layer: Layer, size: { width: number; height: number }, theme: "dark" | "light") {
	const { height } = size;
	const width = size.width + 2 * layer.sway;
	const swayBox = document.createElement("div");
	swayBox.style.cssText = `position:absolute;top:0;left:${-layer.sway}px;will-change:transform`;
	const fallBox = document.createElement("div");
	fallBox.style.willChange = "transform";
	const tile = drawTile(layer, width, height, theme);
	const copy = tile.cloneNode() as HTMLCanvasElement;
	copy.getContext("2d")?.drawImage(tile, 0, 0);
	fallBox.append(tile, copy);
	swayBox.append(fallBox);

	const start = () => {
		// Целое число шагов: сдвиги всех слоёв приходятся на одни и те же кадры.
		const fall = Math.round((height / layer.speed) * FPS) / FPS;
		const points = 20;
		const swing = Array.from({ length: points + 1 }, (_, i) => ({
			transform: `translateX(${(layer.sway * Math.sin((2 * Math.PI * i) / points)).toFixed(3)}px)`,
			easing: steps(SWAY_SECONDS / points),
		}));
		return [
			fallBox.animate(
				{ transform: [`translateY(${-height}px)`, "translateY(0px)"] },
				{ duration: fall * 1000, iterations: Infinity, easing: steps(fall) },
			),
			swayBox.animate(swing, { duration: SWAY_SECONDS * 1000, iterations: Infinity }),
		];
	};
	return { element: swayBox, start };
}

/** Вырез над полями ввода и картинками, где снег мешает. */
function clearPath(host: HTMLElement): string {
	const root = host.parentElement;
	if (!root) return "none";
	const base = host.getBoundingClientRect();
	const holes: string[] = [];
	for (const element of root.querySelectorAll(CLEAR)) {
		// Вложенный вырез по правилу evenodd вернул бы снег.
		if (element.parentElement?.closest(CLEAR)) continue;
		const { left, top, width, height } = element.getBoundingClientRect();
		if (!width || !height || left >= base.right || top >= base.bottom) continue;
		const [x, y] = [Math.floor(left - base.left), Math.floor(top - base.top)];
		holes.push(`M${x} ${y}h${Math.ceil(width) + 1}v${Math.ceil(height) + 1}h${-Math.ceil(width) - 1}Z`);
	}
	if (!holes.length) return "none";
	return `path(evenodd, "M0 0H${base.width}V${base.height}H0Z${holes.join("")}")`;
}

/** Снег по видимой части окна. Возвращает уборку. */
function runSnow(host: HTMLElement, theme: "dark" | "light") {
	const stop = new AbortController();
	const { signal } = stop;
	let animations: Animation[] = [];
	let frame = 0;
	let resizeTimer: ReturnType<typeof setTimeout> | undefined;
	// Окно только что открыто, а фокус страница может получить лишь после щелчка.
	let focused = true;

	// Украшение не должно ничего сломать: любая ошибка просто убирает снег.
	const guard = (action: () => void) => () => {
		if (signal.aborted) return;
		try {
			action();
		} catch (err) {
			console.warn("снег", err);
			end();
		}
	};
	const end = () => {
		stop.abort();
		cancelAnimationFrame(frame);
		clearTimeout(resizeTimer);
		observer.disconnect();
		changes.disconnect();
		for (const animation of animations) animation.cancel();
		host.replaceChildren();
	};

	const sync = guard(() => {
		const moving = focused && !document.hidden && !hasAnyProcess();
		for (const animation of animations) {
			if (moving) animation.play();
			else animation.pause();
		}
	});
	const build = guard(() => {
		const size = { width: host.clientWidth, height: host.clientHeight };
		for (const animation of animations) animation.cancel();
		animations = [];
		if (!size.width || !size.height) return;
		const layers = LAYERS.map((layer) => buildLayer(layer, size, theme));
		host.replaceChildren(...layers.map(({ element }) => element));
		animations = layers.flatMap(({ start }) => start());
		sync();
	});
	let shape = "none";
	const cut = guard(() => {
		frame = 0;
		const next = clearPath(host);
		if (next === shape) return;
		shape = next;
		host.style.clipPath = next;
	});
	const cutSoon = () => {
		if (!frame && !signal.aborted) frame = requestAnimationFrame(cut);
	};

	let built = false;
	const observer = new ResizeObserver(() => {
		cutSoon();
		if (!built) {
			built = true;
			build();
			return;
		}
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(build, RESIZE_MS);
	});
	const changes = new MutationObserver(cutSoon);

	const setFocused = (next: boolean) => {
		focused = next;
		sync();
	};
	guard(() => {
		observer.observe(host);
		const main = host.parentElement?.querySelector("main");
		if (main) changes.observe(main, { childList: true, subtree: true });
		document.addEventListener("scroll", cutSoon, { capture: true, passive: true, signal });
		window.addEventListener("focus", () => setFocused(true), { signal });
		window.addEventListener("blur", () => setFocused(false), { signal });
		document.addEventListener("visibilitychange", sync, { signal });
		signal.addEventListener("abort", subscribeInstances(sync));
		// Фокус окна без фокуса страницы видит только оболочка.
		appWindow.onFocusChanged(setFocused).then(
			(unlisten) => (signal.aborted ? unlisten() : signal.addEventListener("abort", unlisten)),
			(err: unknown) => console.warn("фокус окна", err),
		);
		host.animate({ opacity: [0, 1] }, { duration: FADE_MS });
	})();
	return () => {
		if (!signal.aborted) end();
	};
}

/** Ждёт, пока уйдёт загрузочный экран. */
function afterSplash(start: () => void) {
	const splash = document.getElementById("splash");
	if (!splash) {
		start();
		return () => {};
	}
	const observer = new MutationObserver(() => {
		if (splash.isConnected) return;
		observer.disconnect();
		start();
	});
	observer.observe(document.body, { childList: true });
	return () => observer.disconnect();
}

/** Снег над страницей и полосой заголовка, но под диалогами, меню и тостами. */
export function WinterSnow() {
	const { active } = useWinter();
	const { reduceMotion, resolvedTheme } = useAppearance();
	const ref = useRef<HTMLDivElement>(null);
	const on = active && !reduceMotion;

	useEffect(() => {
		const host = ref.current;
		if (!on || !host) return;
		let end: (() => void) | undefined;
		const cancel = afterSplash(() => (end = runSnow(host, resolvedTheme)));
		return () => {
			cancel();
			end?.();
		};
	}, [on, resolvedTheme]);

	if (!on) return null;
	return (
		<div
			ref={ref}
			aria-hidden
			data-winter-snow
			className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
		/>
	);
}
