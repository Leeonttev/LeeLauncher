import type { Rect } from "@/lib/home";

type Size = "s" | "m" | "l" | "xl";

type Metrics = {
	gap: number;
	top: number;
	bottom: number;
	gutter: number;
	side: number;
	cover: number;
	button: 36 | 44;
	/** Шаг раздела: плашка и 2 px до соседней. */
	section: number;
};

const M: Metrics = {
	gap: 16,
	top: 8,
	bottom: 20,
	gutter: 24,
	side: 264,
	cover: 68,
	button: 44,
	section: 42,
};
const L: Metrics = { ...M, side: 300, cover: 80 };

const METRICS: Record<Size, Metrics> = {
	s: { gap: 12, top: 4, bottom: 12, gutter: 16, side: 204, cover: 52, button: 36, section: 38 },
	m: M,
	l: L,
	xl: L,
};

export const SIDE_PADDING = 12;
export const ACTIVITY_PADDING = 16;
export const PANEL_PADDING = 16;
export const SECTIONS = 5;
/** «‹ Сборки» и отступ под ней. */
const BACK = 36;
/** Над кнопками и под ними. */
export const SIDE_GAP = 16;

export type InstanceLayout = Omit<Metrics, "top" | "bottom" | "gutter" | "side"> & {
	size: Size;
	top: number;
	width: number;
	height: number;
	side: { width: number; upper: number; lower: number };
	main: Rect;
};

export function instanceLayout(input: { width: number; height: number }): InstanceLayout {
	const size: Size = input.width < 1100 ? "s" : input.width < 1600 ? "m" : input.width < 2200 ? "l" : "xl";
	const { gap, top, bottom, gutter, side, cover, button, section } = METRICS[size];
	const width = input.width - 2 * gutter;
	const height = input.height - top - bottom;
	const upper = 2 * SIDE_PADDING + BACK + cover + 2 * SIDE_GAP + button + SECTIONS * section;
	return {
		size,
		gap,
		cover,
		button,
		section,
		top,
		width,
		height,
		side: { width: side, upper, lower: height - upper - gap },
		main: { left: side + gap, top: 0, width: width - side - gap, height },
	};
}

export const TILE_GAP = 6;
export const GROUP_HEADER = 36;
export const GROUP_GAP = 18;
/** Панель поиска и отступ под ней. */
export const TOOLBAR = 44;
const TILE_COLUMN = 340;
const TILES = [64, 56, 48] as const;

export type TileLayout = { columns: number; column: number; tile: (typeof TILES)[number] };

function groupHeight(count: number, columns: number, tile: number) {
	return GROUP_HEADER + Math.ceil(count / columns) * (tile + TILE_GAP) - TILE_GAP;
}

/** Высота всего списка; `groups` — число файлов в группах. */
export function contentHeight(groups: number[], { columns, tile }: TileLayout) {
	const shown = groups.filter(Boolean);
	return shown.reduce((sum, n) => sum + groupHeight(n, columns, tile), 0) + (shown.length - 1) * GROUP_GAP;
}

/** Размер плиток — по всему контенту сборки: поиск и свёрнутые группы его не меняют. */
export function tileLayout(layout: InstanceLayout, groups: number[]): TileLayout {
	const { width, height } = layout.main;
	const columns = Math.max(1, Math.min(5, Math.floor((width + TILE_GAP) / (TILE_COLUMN + TILE_GAP))));
	const column = Math.floor((width - TILE_GAP * (columns - 1)) / columns);
	const large = layout.size === "l" || layout.size === "xl";
	const tile =
		TILES.find(
			(size) =>
				size === 48 ||
				// Запас в ряд: от одного нового мода плитки не уменьшатся.
				(large &&
					contentHeight(groups, { columns, column, tile: size }) + size + TILE_GAP <=
						height - TOOLBAR),
		) ?? 48;
	return { columns, column, tile };
}

const POPULAR_MIN = 160;
const POPULAR_HEAD = 2 * PANEL_PADDING + 32;
const POPULAR_ROW = 56;
const POPULAR_ROW_MAX = 64;
const POPULAR_ROWS = 8;
const POPULAR_COLUMN = 300;

export type PopularSlot = Rect & { columns: number; rows: number; rowHeight: number };

/** Место под «Популярное» ниже `used`; блок прижат к низу. */
export function popularSlot(layout: InstanceLayout, used: number): PopularSlot | null {
	const { width, height } = layout.main;
	const free = height - used - layout.gap;
	if (free < POPULAR_MIN) return null;
	const rows = Math.min(POPULAR_ROWS, Math.floor((free - POPULAR_HEAD) / POPULAR_ROW));
	const rowHeight = Math.min(POPULAR_ROW_MAX, Math.floor((free - POPULAR_HEAD) / rows));
	const own = POPULAR_HEAD + rows * rowHeight;
	return {
		left: 0,
		top: height - own,
		width,
		height: own,
		columns: Math.max(1, Math.min(5, Math.floor((width - 2 * PANEL_PADDING) / POPULAR_COLUMN))),
		rows,
		rowHeight,
	};
}

/** Список вырос: блок ужимается или уходит, но не растёт. */
export function shrinkPopular(slot: PopularSlot | null, layout: InstanceLayout, used: number) {
	if (!slot || slot.top >= used + layout.gap) return slot;
	return popularSlot(layout, used);
}

/** Проектов меньше, чем мест, — только целые ряды. */
export function trimPopular(slot: PopularSlot, count: number): PopularSlot {
	const rows = Math.min(slot.rows, Math.max(1, Math.floor(count / slot.columns)));
	const cut = (slot.rows - rows) * slot.rowHeight;
	return { ...slot, rows, top: slot.top + cut, height: slot.height - cut };
}
