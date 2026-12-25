import {
	assetUrl,
	INSTANCE_COVERS,
	type CoverFocus,
	type CustomCover,
	type Instance,
	type InstanceCover,
} from "@/lib/api";

export { INSTANCE_COVERS, type InstanceCover };

/** `card` — карточка и мелкие места, `wide` — баннер Главной. */
export type CoverVariant = "card" | "wide";

/** Размер в пикселях арта (1×). Единственное место, где он задан. */
export const COVER_SIZE: Record<CoverVariant, { width: number; height: number }> = {
	card: { width: 100, height: 40 },
	wide: { width: 640, height: 60 },
};

type Layers = { back: string; front: string };

const files = import.meta.glob<string>("../assets/pixel/cover-*.png", {
	eager: true,
	import: "default",
});

function file(name: string): string {
	const url = files[`../assets/pixel/${name}.png`];
	if (!url) throw new Error(`Missing cover image ${name}`);
	return url;
}

const URLS = Object.fromEntries(
	INSTANCE_COVERS.map((scene) => [
		scene,
		{
			card: { back: file(`cover-${scene}-back`), front: file(`cover-${scene}-front`) },
			wide: { back: file(`cover-${scene}-wide-back`), front: file(`cover-${scene}-wide-front`) },
		},
	]),
) as Record<InstanceCover, Record<CoverVariant, Layers>>;

export function coverUrls(scene: InstanceCover, variant: CoverVariant): Layers {
	return URLS[scene][variant];
}

/** Цвет верхнего ряда сцены: им продолжается небо, когда квадрат выше картинки. */
export const COVER_SKY: Record<InstanceCover, string> = {
	castle: "#141a4a",
	caves: "#2a1f50",
	cosmos: "#0d0826",
	desert: "#ff8a5a",
	forest: "#2d5a6e",
	meadow: "#6ec0ff",
	ocean: "#22aee6",
	peaks: "#4f9fe6",
	sakura: "#8a7bd8",
	village: "#5aaef0",
	volcano: "#2a1028",
};

export function isCover(value: unknown): value is InstanceCover {
	return INSTANCE_COVERS.includes(value as InstanceCover);
}

/** Ядро всегда заполняет поле; запасной вариант — на случай неизвестного имени. */
export function coverOf(instance: Pick<Instance, "cover">): InstanceCover {
	return isCover(instance.cover) ? instance.cover : INSTANCE_COVERS[0];
}

/** Наименее занятая, при равенстве — первая по порядку. */
export function leastUsedCover(instances: Pick<Instance, "cover">[]): InstanceCover {
	const used = new Map<InstanceCover, number>();
	for (const instance of instances) {
		const cover = coverOf(instance);
		used.set(cover, (used.get(cover) ?? 0) + 1);
	}
	let best: InstanceCover = INSTANCE_COVERS[0];
	for (const cover of INSTANCE_COVERS) {
		if ((used.get(cover) ?? 0) < (used.get(best) ?? 0)) best = cover;
	}
	return best;
}

/** Что рисовать на месте обложки. Сцена есть всегда: она же запасная, если картинка не загрузилась. */
export type CoverArt =
	| { kind: "scene"; scene: InstanceCover }
	| {
			kind: "image";
			scene: InstanceCover;
			large: string;
			small: string;
			focus: CoverFocus;
			zoom: number;
	  }
	| { kind: "icon"; scene: InstanceCover; icon: string; blur: string | null };

type CoverSource = Pick<Instance, "cover" | "coverMode" | "customCover" | "modpackCover">;

export function customArt(cover: CustomCover, scene: InstanceCover): CoverArt {
	if (cover.missing || !cover.path) return { kind: "scene", scene };
	if (cover.view === "icon")
		return {
			kind: "icon",
			scene,
			icon: assetUrl(cover.path),
			blur: cover.blurPath ? assetUrl(cover.blurPath) : null,
		};
	return {
		kind: "image",
		scene,
		large: assetUrl(cover.path),
		small: assetUrl(cover.smallPath || cover.path),
		focus: cover.focus,
		zoom: cover.zoom,
	};
}

export function coverArt(instance: CoverSource): CoverArt {
	const scene = coverOf(instance);
	if (instance.coverMode === "custom" && instance.customCover)
		return customArt(instance.customCover, scene);
	if (instance.coverMode === "modpack" && instance.modpackCover)
		return customArt({ ...instance.modpackCover, view: "icon" }, scene);
	return { kind: "scene", scene };
}

/** Ключ для crossfade: смена картинки — новый ключ. */
export function artKey(art: CoverArt): string {
	if (art.kind === "image") return `image:${art.large}`;
	if (art.kind === "icon") return `icon:${art.icon}`;
	return `scene:${art.scene}`;
}

/**
 * Какая часть картинки видна в месте с пропорцией `ratio` (ширина / высота) при `object-fit: cover`,
 * `object-position` и `scale` вокруг точки фокуса. Доли 0–1 от картинки.
 */
export function visibleFrame(
	image: { width: number; height: number },
	ratio: number,
	focus: CoverFocus,
	zoom: number,
): { x: number; y: number; w: number; h: number } {
	const imageRatio = image.width / Math.max(1, image.height);
	const w = Math.min(1, ratio / imageRatio) / zoom;
	const h = Math.min(1, imageRatio / ratio) / zoom;
	return { x: focus.x * (1 - w), y: focus.y * (1 - h), w, h };
}

export function focusStyle(focus: CoverFocus, zoom: number) {
	const position = `${(focus.x * 100).toFixed(1)}% ${(focus.y * 100).toFixed(1)}%`;
	return { objectPosition: position, transformOrigin: position, scale: String(zoom) };
}

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];

export function isImagePath(path: string): boolean {
	const lower = path.toLowerCase();
	return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}
