import {
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
	type KeyboardEvent,
	type Ref,
	type RefObject,
} from "react";
import { IdleAnimation, SkinViewer, WalkingAnimation } from "skinview3d";
import mannequin from "@/assets/pixel/mannequin.png";
import { SkinFlat } from "@/components/skins/skin-flat";
import type { SkinModel } from "@/lib/api";
import { useAppearance } from "@/lib/appearance";
import { useInstances } from "@/lib/instances";
import { setSkinWalking, useSkins } from "@/lib/skins";

export type SkinStageHandle = { resetView: () => void };

const START_ROTATION = -0.45;
const YAW_STEP = (15 * Math.PI) / 180;
const PITCH_STEP = (10 * Math.PI) / 180;
const PITCH_LIMIT = (20 * Math.PI) / 180;
const ZOOM_STEP = 0.88;
const MIN_DISTANCE = 28;
/** При приближении фигура опускается, чтобы в кадре оказалась голова. */
const HEAD_HEIGHT = 12;
const RESET_MS = 240;
const CONTEXT_WAIT_MS = 5000;
const WALK_SPEED = 0.7;
/** В покое хватит 30 кадров; на мониторе 180 Гц иначе было бы 180. */
const IDLE_FPS = 30;
const MOTION_FPS = 60;
const MAX_FRAME_MS = 100;

/**
 * `loadSkin(url)` у skinview3d применяет картинку, даже если её уже сменили, поэтому грузим сами и отдаём готовую.
 * Ждём `decode()`, а не `onload`: WebKit после `onload` может ещё не раскодировать картинку, и первый
 * `drawImage` в холст skinview3d рисует пустоту — прозрачная текстура на непрозрачном слое выходит чёрной.
 */
async function loadTexture(src: string) {
	const image = new Image();
	image.src = src;
	await image.decode();
	return image;
}

function easeOut(t: number) {
	return 1 - (1 - t) ** 3;
}

/** Плоская фигура крупнее всего, что помещается: масштаб только целый. */
function useFlatScale(ref: RefObject<HTMLElement | null>, flat: boolean) {
	const [scale, setScale] = useState<4 | 5 | 6 | 8>(8);
	useEffect(() => {
		const node = ref.current;
		if (!node || !flat) return;
		const observer = new ResizeObserver(([entry]) => {
			const room = entry.contentRect.height / 32;
			setScale(room >= 8 ? 8 : room >= 6 ? 6 : room >= 5 ? 5 : 4);
		});
		observer.observe(node);
		return () => observer.disconnect();
	}, [ref, flat]);
	return scale;
}

/** Единственное место со `skinview3d`. Цикл кадров свой: у пакета он идёт с частотой монитора. */
export function SkinStage({
	ref,
	texture,
	model,
	cape,
	capeTurn,
	opacity = 1,
	maxHeight,
	side,
	ariaLabel,
	onEscape,
	onViewChange,
	onFlat,
}: {
	ref: Ref<SkinStageHandle>;
	/** `null` — манекен. */
	texture: string | null;
	model: SkinModel;
	cape: string | null;
	/** Растёт при выборе плаща: фигура один раз поворачивается спиной. */
	capeTurn: number;
	opacity?: number;
	maxHeight: number;
	/** Сторона плоской фигуры, когда 3D нет. */
	side: "front" | "back";
	ariaLabel: string;
	/** Esc на фигуре; без обработчика клавиша не перехватывается. */
	onEscape?: () => void;
	onViewChange: (changed: boolean) => void;
	onFlat: () => void;
}) {
	const { reduceMotion } = useAppearance();
	const { walking } = useSkins();
	const { processes } = useInstances();
	const gameRunning = Object.keys(processes).length > 0;
	const [hidden, setHidden] = useState(() => document.hidden);
	const [flat, setFlat] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const flatScale = useFlatScale(rootRef, flat);
	const hostRef = useRef<HTMLDivElement>(null);
	const viewerRef = useRef<SkinViewer | null>(null);
	const tweenRef = useRef<number | null>(null);
	const lastCapeTurn = useRef(capeTurn);
	const source = texture ?? mannequin;
	const paused = reduceMotion || gameRunning || hidden;

	useEffect(() => {
		const onChange = () => setHidden(document.hidden);
		document.addEventListener("visibilitychange", onChange);
		return () => document.removeEventListener("visibilitychange", onChange);
	}, []);

	useEffect(() => {
		if (flat) onFlat();
		// Сообщаем один раз: обратно в 3D дороги нет.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [flat]);

	const viewChangeRef = useRef(onViewChange);
	useEffect(() => {
		viewChangeRef.current = onViewChange;
	});

	/** В паузе кадров нет: всё, что меняет картинку, просит кадр само. */
	const requestRender = () => {
		const viewer = viewerRef.current;
		if (viewer?.renderPaused) viewer.render();
	};

	// Каждому входу свой canvas: на старом контекст потерян нарочно, а новый на нём не получить.
	useEffect(() => {
		const host = hostRef.current;
		if (!host || flat) return;
		const canvas = document.createElement("canvas");
		canvas.className = "absolute bottom-0 left-0 block";
		canvas.dataset.noSnow = "";
		host.append(canvas);
		const listeners = new AbortController();
		let viewer: SkinViewer;
		try {
			viewer = new SkinViewer({
				canvas,
				width: Math.max(1, Math.floor(host.clientWidth)),
				height: Math.max(1, Math.floor(host.clientHeight)),
				fov: 35,
				zoom: 0.92,
				pixelRatio: "match-device",
				renderPaused: true,
			});
		} catch (err) {
			console.error("Не удалось запустить 3D", err);
			canvas.remove();
			queueMicrotask(() => setFlat(true));
			return;
		}
		viewerRef.current = viewer;
		viewer.globalLight.intensity = 3;
		viewer.cameraLight.intensity = 0.6;
		viewer.playerWrapper.rotation.y = START_ROTATION;

		const controls = viewer.controls;
		controls.minPolarAngle = 1.2;
		controls.maxPolarAngle = 1.75;
		const maxDistance = viewer.camera.position.length();
		controls.maxDistance = maxDistance;
		controls.minDistance = MIN_DISTANCE;
		controls.saveState();
		// `start` — только от мыши и колеса, не от `reset()`.
		controls.addEventListener("start", () => viewChangeRef.current(true));
		controls.addEventListener("change", () => {
			const closeness = (maxDistance - viewer.camera.position.length()) / (maxDistance - MIN_DISTANCE);
			viewer.playerWrapper.position.y = -HEAD_HEIGHT * Math.min(1, Math.max(0, closeness));
			if (viewer.renderPaused && !viewer.disposed) viewer.render();
		});

		const observer = new ResizeObserver(() => {
			const width = Math.max(1, Math.floor(host.clientWidth));
			const height = Math.max(1, Math.floor(host.clientHeight));
			if (width === viewer.width && height === viewer.height) return;
			viewer.setSize(width, height);
			if (viewer.renderPaused) viewer.render();
		});
		observer.observe(host);

		let contextTimer: ReturnType<typeof setTimeout> | null = null;
		canvas.addEventListener(
			"webglcontextlost",
			() => {
				contextTimer = setTimeout(() => setFlat(true), CONTEXT_WAIT_MS);
			},
			{ signal: listeners.signal },
		);
		canvas.addEventListener(
			"webglcontextrestored",
			() => {
				if (contextTimer !== null) clearTimeout(contextTimer);
				contextTimer = null;
				if (viewer.renderPaused) viewer.render();
			},
			{ signal: listeners.signal },
		);

		return () => {
			observer.disconnect();
			listeners.abort();
			if (contextTimer !== null) clearTimeout(contextTimer);
			if (tweenRef.current !== null) cancelAnimationFrame(tweenRef.current);
			tweenRef.current = null;
			viewerRef.current = null;
			const renderer = viewer.renderer;
			viewer.dispose();
			// Контекст отдаём сразу, не дожидаясь сборки мусора: их число ограничено.
			renderer.forceContextLoss();
			canvas.remove();
		};
	}, [flat]);

	useEffect(() => {
		const viewer = viewerRef.current;
		if (!viewer) return;
		let stale = false;
		loadTexture(source)
			.then((image) => {
				if (stale || viewer.disposed) return;
				viewer.loadSkin(image, { model: model === "slim" ? "slim" : "default" });
				if (viewer.renderPaused) viewer.render();
				if (!reduceMotion)
					viewer.canvas.animate([{ opacity: 0.6 }, { opacity: 1 }], {
						duration: 120,
						easing: "cubic-bezier(0.22, 1, 0.36, 1)",
					});
			})
			.catch((err: unknown) => {
				if (stale) return;
				console.error("Не удалось загрузить скин на подиум", err);
				if (source === mannequin) return;
				void loadTexture(mannequin).then((image) => {
					if (stale || viewer.disposed) return;
					viewer.loadSkin(image, { model: "default" });
					if (viewer.renderPaused) viewer.render();
				});
			});
		return () => {
			stale = true;
		};
		// `reduceMotion` нужен только для вспышки и не должен перезагружать текстуру.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [source, model, flat]);

	useEffect(() => {
		const viewer = viewerRef.current;
		if (!viewer) return;
		if (!cape) {
			viewer.loadCape(null);
			viewer.render();
			return;
		}
		let stale = false;
		loadTexture(cape)
			.then((image) => {
				if (stale || viewer.disposed) return;
				viewer.loadCape(image);
				viewer.render();
			})
			.catch((err: unknown) => {
				if (!stale) console.error("Не удалось загрузить плащ на подиум", err);
			});
		return () => {
			stale = true;
		};
	}, [cape, flat]);

	useEffect(() => {
		const viewer = viewerRef.current;
		if (!viewer) return;
		if (reduceMotion) {
			viewer.animation = null;
		} else if (walking) {
			const walk = new WalkingAnimation();
			walk.speed = WALK_SPEED;
			viewer.animation = walk;
		} else {
			viewer.animation = new IdleAnimation();
		}
		if (viewer.renderPaused) viewer.render();
	}, [reduceMotion, walking, flat]);

	const fps = walking ? MOTION_FPS : IDLE_FPS;

	useEffect(() => {
		const viewer = viewerRef.current;
		if (!viewer) return;
		if (paused) {
			viewer.render();
			return;
		}
		const interval = 1000 / fps;
		let last = performance.now();
		const step = (now: number) => {
			frame = requestAnimationFrame(step);
			const elapsed = now - last;
			// Запас в 1 мс: кадр монитора приходит чуть раньше ровного интервала.
			if (elapsed < interval - 1) return;
			last = now;
			viewer.animation?.update(viewer.playerObject, Math.min(elapsed, MAX_FRAME_MS) / 1000);
			viewer.controls.update();
			viewer.render();
		};
		let frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	}, [paused, flat, fps]);

	/** Лишние полные обороты не докручиваем. */
	const turnTo = (viewer: SkinViewer, targetY: number) => {
		if (tweenRef.current !== null) cancelAnimationFrame(tweenRef.current);
		tweenRef.current = null;
		const rotation = viewer.playerWrapper.rotation;
		const from = {
			y: targetY + Math.atan2(Math.sin(rotation.y - targetY), Math.cos(rotation.y - targetY)),
			x: rotation.x,
		};
		if (reduceMotion || (from.y === targetY && from.x === 0)) {
			rotation.set(0, targetY, 0);
			viewer.render();
			return;
		}
		const start = performance.now();
		const step = (now: number) => {
			const progress = Math.min(1, (now - start) / RESET_MS);
			const eased = easeOut(progress);
			rotation.y = from.y + (targetY - from.y) * eased;
			rotation.x = from.x * (1 - eased);
			viewer.render();
			tweenRef.current = progress < 1 ? requestAnimationFrame(step) : null;
		};
		tweenRef.current = requestAnimationFrame(step);
	};

	useEffect(() => {
		if (capeTurn === lastCapeTurn.current) return;
		lastCapeTurn.current = capeTurn;
		const viewer = viewerRef.current;
		if (!viewer) return;
		turnTo(viewer, START_ROTATION + Math.PI);
		viewChangeRef.current(true);
		// Поворот — только на новый выбор плаща.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [capeTurn]);

	const resetView = () => {
		const viewer = viewerRef.current;
		if (!viewer) return;
		viewer.controls.reset();
		viewer.playerWrapper.position.y = 0;
		turnTo(viewer, START_ROTATION);
		viewChangeRef.current(false);
	};

	useImperativeHandle(ref, () => ({ resetView }));

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.code === "Escape" && onEscape) {
			event.preventDefault();
			onEscape();
			return;
		}
		const viewer = viewerRef.current;
		if (!viewer || event.ctrlKey || event.altKey || event.metaKey) return;
		const rotation = viewer.playerWrapper.rotation;
		const zoom = (factor: number) => {
			viewer.camera.position.multiplyScalar(factor);
			viewer.controls.update();
		};
		switch (event.code) {
			case "ArrowLeft":
				rotation.y -= YAW_STEP;
				break;
			case "ArrowRight":
				rotation.y += YAW_STEP;
				break;
			case "ArrowUp":
				rotation.x = Math.max(-PITCH_LIMIT, rotation.x - PITCH_STEP);
				break;
			case "ArrowDown":
				rotation.x = Math.min(PITCH_LIMIT, rotation.x + PITCH_STEP);
				break;
			case "Equal":
			case "NumpadAdd":
				zoom(ZOOM_STEP);
				break;
			case "Minus":
			case "NumpadSubtract":
				zoom(1 / ZOOM_STEP);
				break;
			case "Digit0":
			case "Numpad0":
			case "Home":
				resetView();
				event.preventDefault();
				requestRender();
				return;
			case "Space":
				if (reduceMotion) return;
				setSkinWalking(!walking);
				break;
			default:
				return;
		}
		if (event.code !== "Space") viewChangeRef.current(true);
		event.preventDefault();
		requestRender();
	};

	return (
		<div ref={rootRef} className="relative min-h-0 flex-1 select-none">
			{flat ? (
				<div
					role="img"
					aria-label={ariaLabel}
					className="flex h-full items-end justify-center overflow-clip"
					style={{ opacity }}
				>
					<SkinFlat
						texture={source}
						fallback={mannequin}
						model={model}
						scale={flatScale}
						side={side}
					/>
				</div>
			) : (
				<div
					ref={hostRef}
					role="img"
					tabIndex={0}
					aria-label={ariaLabel}
					data-skin-stage
					className="absolute inset-0 m-auto h-full cursor-grab rounded-lg focus-visible:-outline-offset-2 active:cursor-grabbing"
					style={{ opacity, maxHeight }}
					onKeyDown={onKeyDown}
					onDoubleClick={resetView}
				/>
			)}
		</div>
	);
}
