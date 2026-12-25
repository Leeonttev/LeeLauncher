export type SettingsSize = "s" | "m" | "l" | "xl";

type Metrics = {
	gutter: number;
	gap: number;
	top: number;
	bottom: number;
	side: number;
	/** Отступ верхнего блока слева. */
	padding: number;
	title: number;
	/** Шаг пункта: плашка и 2 px до соседней. */
	item: number;
};

const M: Metrics = { gutter: 24, gap: 16, top: 8, bottom: 20, side: 264, padding: 12, title: 44, item: 42 };
const L: Metrics = { ...M, side: 300 };

const METRICS: Record<SettingsSize, Metrics> = {
	s: { gutter: 16, gap: 12, top: 4, bottom: 12, side: 204, padding: 8, title: 40, item: 38 },
	m: M,
	l: L,
	xl: L,
};

const ITEMS = 6;
/** Поле поиска и отступ под ним. */
const SEARCH = 48;
const MAX_COLUMN = 800;
const ROOMY_HEIGHT = 860;
/** Нижнему блоку слева досталось больше — он по содержимому, с логотипом. */
const LAUNCHER_FULL = 352;
/** Ниже этого строки блока стоят плотнее. */
const LAUNCHER_ROWS = 260;

export type SettingsLayout = Omit<Metrics, "bottom"> & {
	size: SettingsSize;
	width: number;
	height: number;
	upper: number;
	lower: number;
	/** Нижний блок слева по содержимому. */
	branded: boolean;
	/** Нижний блок слева низкий. */
	tight: boolean;
	/** Пояснения видны под подписями. */
	roomy: boolean;
	column: number;
	main: { left: number; width: number };
};

export function settingsSize(width: number): SettingsSize {
	return width < 1100 ? "s" : width < 1600 ? "m" : width < 2200 ? "l" : "xl";
}

/** `columns` — сколько столбцов блоков стоит справа. */
export function settingsLayout(input: { width: number; height: number; columns?: number }): SettingsLayout {
	const size = settingsSize(input.width);
	const { bottom, ...metrics } = METRICS[size];
	const { gutter, gap, top, side, padding, title, item } = metrics;
	const columns = input.columns ?? 2;
	const width = input.width - 2 * gutter;
	const height = input.height - top - bottom;
	const upper = 2 * padding + title + SEARCH + ITEMS * item;
	const lower = height - upper - gap;
	const main = { left: side + gap, width: width - side - gap };
	return {
		...metrics,
		size,
		width,
		height,
		upper,
		lower,
		branded: lower > LAUNCHER_FULL,
		tight: size === "s" || lower < LAUNCHER_ROWS,
		roomy: (size === "l" || size === "xl") && height >= ROOMY_HEIGHT,
		column: Math.min(MAX_COLUMN, Math.floor((main.width - gap * (columns - 1)) / columns)),
		main,
	};
}
