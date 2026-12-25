import { instanceLayout, TILE_GAP } from "@/lib/instance-layout";

export { TILE_GAP };
/** Уже плитка не бывает. */
const TILE_COLUMN = 340;
const MAX_COLUMNS = 7;
export const TILE_HEIGHT = 120;
export const TILE_STEP = TILE_HEIGHT + TILE_GAP;

/** Панель: ряды 36, 36, 28 и отступы. */
export const TOOLBAR_HEIGHT = 136;
export const TOOLBAR_GAP = 8;
const TOOLBAR_PADDING = 12;

/** Больше CurseForge за раз не отдаёт. */
const MAX_PORTION = 50;
const MIN_PORTION = 20;

/** `wide` — подпись и значение, `values` — только значение, `narrow` — и сортировка значком. */
export type ToolbarMode = "wide" | "values" | "narrow";

export type CatalogLayout = {
	top: number;
	width: number;
	height: number;
	/** Высота области прокрутки. */
	area: number;
	columns: number;
	column: number;
	/** Целых рядов на экране. */
	rows: number;
	toolbar: ToolbarMode;
	/** Чипам и сообщению тесно. */
	tight: boolean;
};

export function catalogLayout(input: { width: number; height: number }): CatalogLayout {
	const { top, width, height } = instanceLayout(input);
	const area = height - TOOLBAR_HEIGHT - TOOLBAR_GAP;
	const columns = Math.max(
		1,
		Math.min(MAX_COLUMNS, Math.floor((width + TILE_GAP) / (TILE_COLUMN + TILE_GAP))),
	);
	const inner = width - 2 * TOOLBAR_PADDING;
	return {
		top,
		width,
		height,
		area,
		columns,
		column: Math.floor((width - TILE_GAP * (columns - 1)) / columns),
		rows: Math.max(1, Math.floor((area + TILE_GAP) / TILE_STEP)),
		toolbar: inner >= 1180 ? "wide" : inner >= 1000 ? "values" : "narrow",
		tight: width < 1100,
	};
}

/** Где стояла прокрутка: `opened` — плитка, с которой ушли на страницу проекта. */
export type ScrollView = { columns: number; area: number; opened: number | null };

/** То же место списка после смены размера окна: у открытой плитки или у первой видимой. */
export function reflowScroll(
	top: number,
	from: ScrollView | null,
	{ columns, area }: Pick<CatalogLayout, "columns" | "area">,
) {
	if (!from || (from.columns === columns && from.area === area)) return top;
	const row = Math.floor(top / TILE_STEP);
	const index = from.opened ?? row * from.columns;
	let offset = Math.floor(index / from.columns) * TILE_STEP - top;
	if (from.opened !== null) offset = Math.max(0, Math.min(offset, area - TILE_HEIGHT));
	return Math.max(0, Math.floor(index / columns) * TILE_STEP - offset);
}

/** Сколько проектов просить: экран и ещё два ряда. */
export function portionSize({ rows, columns }: Pick<CatalogLayout, "rows" | "columns">) {
	return Math.max(MIN_PORTION, Math.min(MAX_PORTION, (rows + 2) * columns));
}
