import { settingsSize, type SettingsSize } from "@/lib/settings-layout";

export type SkinScale = 4 | 5 | 6 | 8;

const FITTING: Record<SettingsSize, number> = { s: 232, m: 300, l: 380, xl: 520 };
const SIDE: Record<SettingsSize, number> = { s: 204, m: 264, l: 300, xl: 300 };
const CELL_GAP = 8;
const MIN_CELL = 132;
/** Строка поиска и отступ под ней. */
const SEARCH = 48;
/** Крупнее четырёх — только на больших окнах, и если все скины влезают без прокрутки. */
const LARGE: SkinScale[] = [8, 6, 5];

export type SkinsLayout = {
	size: SettingsSize;
	gutter: number;
	gap: number;
	top: number;
	bottom: number;
	/** Отступ внутри блоков. */
	padding: number;
	/** `0` — левой колонки нет: аккаунт один. */
	side: number;
	fitting: number;
	middle: number;
	/** Ширина списка внутри среднего блока. */
	inner: number;
	scale: SkinScale;
	columns: number;
	cell: number;
	/** Шаг ряда: ячейка и зазор. */
	row: number;
	cellGap: number;
};

/** `accounts` — сколько аккаунтов Microsoft, `count` — все скины аккаунта, до фильтра и поиска. */
export function skinsLayout(input: {
	width: number;
	height: number;
	accounts: number;
	count: number;
}): SkinsLayout {
	const size = settingsSize(input.width);
	const small = size === "s";
	const gutter = small ? 16 : 24;
	const gap = small ? 12 : 16;
	const top = small ? 4 : 8;
	const bottom = small ? 12 : 20;
	const padding = small ? 12 : 16;
	const side = input.accounts > 1 ? SIDE[size] : 0;
	const fitting = FITTING[size];
	const middle = input.width - 2 * gutter - (side ? side + gap : 0) - gap - fitting;
	const inner = middle - 2 * padding;
	const room = input.height - top - bottom - 2 * padding - SEARCH;
	const fits = (k: number) => {
		const columns = Math.floor((inner + CELL_GAP) / (28 * k + CELL_GAP));
		return Math.ceil(input.count / columns) * (32 * k + 72) - CELL_GAP <= room;
	};
	const scale = (size === "l" || size === "xl" ? LARGE.find(fits) : undefined) ?? 4;
	const columns = Math.max(1, Math.floor((inner + CELL_GAP) / (Math.max(MIN_CELL, 28 * scale) + CELL_GAP)));
	return {
		size,
		gutter,
		gap,
		top,
		bottom,
		padding,
		side,
		fitting,
		middle,
		inner,
		scale,
		columns,
		cell: Math.floor((inner - CELL_GAP * (columns - 1)) / columns),
		row: 32 * scale + 72,
		cellGap: CELL_GAP,
	};
}
