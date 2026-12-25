import { instanceLayout, PANEL_PADDING, SIDE_PADDING, type InstanceLayout } from "@/lib/instance-layout";

export { PANEL_PADDING, SIDE_PADDING };
/** «‹ Каталог» и отступ под ней. */
const BACK = 36;
export const NOTE_HEIGHT = 36;
export const PICKER_HEIGHT = 36;
export const HEADING_GAP = 12;
export const PICKER_GAP = 6;
export const NOTE_GAP = 4;
export const CONTENT_PADDING = 20;
/** Обзор, Версии, Галерея. */
export const MAX_SECTIONS = 3;

export type ProjectLayout = InstanceLayout & {
	icon: 52 | 68 | 80;
	/** Ширина правого блока без отступов. */
	inner: number;
};

/** Колонки — как у страницы сборки, слева свои разделы, выбор сборки и подпись. */
export function projectLayout(
	input: { width: number; height: number },
	{ sections, picker }: { sections: number; picker: boolean },
): ProjectLayout {
	const base = instanceLayout(input);
	const upper =
		2 * SIDE_PADDING +
		BACK +
		base.cover +
		HEADING_GAP +
		(picker ? PICKER_HEIGHT + PICKER_GAP : 0) +
		base.button +
		NOTE_GAP +
		NOTE_HEIGHT +
		sections * base.section;
	return {
		...base,
		icon: base.size === "s" ? 52 : base.size === "m" ? 68 : 80,
		side: { width: base.side.width, upper, lower: base.height - upper - base.gap },
		inner: base.main.width - 2 * CONTENT_PADDING,
	};
}

export type OverviewLayout = {
	/** Мест в полосе снимков. */
	shots: number;
	/** Ширина правой колонки; 0 — её нет. */
	aside: number;
};

export const OVERVIEW_GAP = 40;
export const SHOT_GAP = 12;
/** Единственный снимок шире не нужен. */
export const SINGLE_SHOT = 480;

/** `short` — описание короткое: снимки крупнее, место внизу занимает «Что нового». */
export function overviewLayout(inner: number, short: boolean): OverviewLayout {
	if (inner < 900) return { shots: 3, aside: 0 };
	if (inner < 1400) return { shots: 4, aside: 280 };
	return { shots: short ? 3 : 5, aside: 400 };
}
