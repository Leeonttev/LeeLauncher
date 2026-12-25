import type { Rect } from "@/lib/home";

type Size = "s" | "m" | "l" | "xl";

type Metrics = {
	gap: number;
	top: number;
	bottom: number;
	gutter: number;
	nav: number;
	/** Шаг пунктов слева: обычный и плотный, когда папкам не хватает высоты. */
	items: [number, number];
	rowMax: number;
	/** Столбцов модпаков; 0 — блока нет. */
	packs: number;
	state: number;
};

const M: Metrics = {
	gap: 16,
	top: 8,
	bottom: 20,
	gutter: 24,
	nav: 248,
	items: [42, 36],
	rowMax: 120,
	packs: 3,
	state: 164,
};

const METRICS: Record<Size, Metrics> = {
	s: { ...M, gap: 12, top: 4, bottom: 12, gutter: 16, nav: 204, items: [38, 34], packs: 0, state: 130 },
	m: M,
	l: { ...M, nav: 264, packs: 4 },
	xl: { ...M, nav: 264, packs: 5, rowMax: 144 },
};

export const NAV_PADDING = 12;
export const LIST_PADDING = 16;
/** Между столбцами строк: плашки выступают за текст, между ними остаётся просвет. */
export const COLUMN_GAP = 32;
/** Поиск 36, 16 под ним и поля блока. */
const LIST_HEAD = 84;
/** Заголовок, отступ над кнопками, две кнопки с зазором 8 и поля блока. */
const NAV_FRAME = 2 * NAV_PADDING + 44 + 12 + 80;
export const LOADER_GAP = 12;
const LOADER_SELECT = 36;
/** Столько папок видно целиком всегда. */
const FOLDERS_MIN = 3;
/** Сколько следующей папки видно под затуханием, в долях ряда. */
const FOLDER_PEEK = 0.7;
export const FOLDER_FADE = 24;

const ROW_MIN = 64;
const ROW_STEPS = [144, 120, 104, 96, 88, 80, 72, ROW_MIN];

/** Без сборок сверху один блок с приглашением, ниже модпаки. */
const EMPTY_MAX = 300;
const PACKS_MIN = 128;
const PACKS_HEAD = 2 * LIST_PADDING + 32;
const PACKS_TALL = 640;

export type InstancesLayout = {
	size: Size;
	gap: number;
	top: number;
	bottom: number;
	width: number;
	height: number;
	nav: Rect & {
		item: number;
		/** Высота списка папок: меньше их всех — он прокручивается. */
		folders: number;
		foldersScroll: boolean;
		/** Загрузчикам не хватило места: они в одном выпадающем списке. */
		compact: boolean;
	};
	list: Rect & {
		columns: number;
		row: number;
		cover: number;
		state: number;
		/** Папка отдельным столбцом, а не под названием. */
		folderColumn: boolean;
	};
	packs: (Rect & { columns: number; rows: number; row: number; icon: 40 | 48 | 80; lines: 1 | 2 }) | null;
};

export type InstancesInput = {
	/** Видимая область холста. */
	width: number;
	height: number;
	/** Всего, а не найдено: при вводе в поиск раскладка не меняется. */
	count: number;
	folders: number;
	loaders: number;
	packs: boolean;
};

function clamp(min: number, value: number, max: number) {
	return Math.max(min, Math.min(value, max));
}

function coverFor(row: number) {
	return row >= 136 ? 120 : row >= 112 ? 96 : row >= 88 ? 72 : row >= 72 ? 56 : 48;
}

/** Все размеры целые: на дробных координатах пиксельные обложки размоются. */
export function instancesLayout(input: InstancesInput): InstancesLayout {
	const size: Size = input.width < 1100 ? "s" : input.width < 1600 ? "m" : input.width < 2200 ? "l" : "xl";
	const m = METRICS[size];
	const { gap } = m;
	const width = input.width - 2 * m.gutter;
	const height = input.height - m.top - m.bottom;
	const listWidth = width - m.nav - gap;
	const inner = listWidth - 2 * LIST_PADDING;

	const columns = inner >= 2000 && input.count >= 9 ? 3 : inner >= 1400 ? 2 : 1;
	const rows = Math.max(1, Math.ceil(input.count / columns));
	const listHeight = (row: number) => LIST_HEAD + rows * row;

	const folderRows = input.folders ? input.folders + 1 : 0;
	/** «Все», подпись «Папки» и сами папки с «Без папки»; папок нет — пункт «Новая папка». */
	const navFor = (item: number, compact: boolean) => {
		const loaders =
			input.loaders > 1 ? LOADER_GAP + (compact ? LOADER_SELECT : (input.loaders + 1) * item) : 0;
		const all = folderRows * item;
		const peek = Math.round(item * FOLDER_PEEK);
		return {
			item,
			compact,
			peek,
			all,
			min: folderRows > FOLDERS_MIN ? FOLDERS_MIN * item + peek : all,
			rest: NAV_FRAME + 2 * item + loaders,
		};
	};
	const [normal, tight] = m.items;
	const listed = [navFor(normal, false), navFor(tight, false)];
	const selects = [navFor(normal, true), navFor(tight, true)];

	let tier = height;
	let packsHeight = 0;
	if (input.packs && m.packs && input.count === 0) {
		tier = Math.min(EMPTY_MAX, Math.floor(height * 0.42));
		packsHeight = height - tier - gap;
	} else if (input.packs && m.packs) {
		const limit = height - gap - PACKS_MIN;
		const nav = [...listed, ...selects].find((n) => n.rest + n.min <= limit);
		const row = ROW_STEPS.find((step) => step <= m.rowMax && listHeight(step) <= limit);
		if (nav && row) {
			tier = Math.max(nav.rest + nav.min, listHeight(row));
			packsHeight = height - tier - gap;
		}
	}

	// Сначала уплотняем ряды, потом прокручиваем папки, и только потом сворачиваем загрузчики.
	const fits = (n: (typeof listed)[number]) => n.rest + n.all <= tier;
	const nav =
		listed.find(fits) ??
		(listed[1].rest + listed[1].min <= tier ? listed[1] : (selects.find(fits) ?? selects[1]));
	const free = tier - nav.rest;
	const foldersScroll = nav.all > free;
	// Край режет ряд посередине: видно, что папки продолжаются.
	const folders = foldersScroll ? Math.floor((free - nav.peek) / nav.item) * nav.item + nav.peek : nav.all;
	const row = clamp(ROW_MIN, Math.floor((tier - LIST_HEAD) / rows), m.rowMax);

	let packs: InstancesLayout["packs"] = null;
	if (packsHeight) {
		const tall = packsHeight >= PACKS_TALL;
		const [min, max, most] = tall ? [104, 128, 6] : [60, 88, 5];
		const space = packsHeight - PACKS_HEAD;
		const packRows = clamp(1, Math.floor(space / min), most);
		const packRow = clamp(min, Math.floor(space / packRows), max);
		packs = {
			left: 0,
			top: tier + gap,
			width,
			height: packsHeight,
			columns: m.packs,
			rows: packRows,
			row: packRow,
			icon: tall ? 80 : packRow >= 68 ? 48 : 40,
			lines: tall ? 2 : 1,
		};
	}

	return {
		size,
		gap,
		top: m.top,
		bottom: m.bottom,
		width,
		height,
		nav: {
			left: 0,
			top: 0,
			width: m.nav,
			height: tier,
			item: nav.item,
			folders,
			foldersScroll,
			compact: nav.compact,
		},
		list: {
			left: m.nav + gap,
			top: 0,
			width: listWidth,
			height: tier,
			columns,
			row,
			cover: coverFor(row),
			state: m.state,
			folderColumn: columns === 1 && inner >= 900,
		},
		packs,
	};
}
