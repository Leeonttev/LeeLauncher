import type { Instance } from "@/lib/api";

export type HomeSize = "s" | "m" | "l" | "xl";

type Metrics = {
	/** Между блоками. */
	gap: number;
	/** Отступ внутри блока. */
	padding: number;
	top: number;
	bottom: number;
	aside: number;
	heroHeight: number;
	/** Блок без сборок. */
	emptyHeight: number;
	cover: number;
	/** Ширина названия и меты рядом с обложкой. */
	text: number;
	columnGap: number;
	/** Столбец «Время игры»; 0 — его нет. */
	stats: number;
	worldCover: number;
	instanceRow: number;
	instanceCover: number;
	projectRow: number;
	projectIcon: 32 | 40;
	newsImage: number;
	newsMin: number;
	/** «Написать автору» и «Поддержать». */
	contact: number;
};

const M: Metrics = {
	gap: 16,
	padding: 20,
	top: 8,
	bottom: 20,
	aside: 340,
	heroHeight: 294,
	emptyHeight: 212,
	cover: 184,
	text: 206,
	columnGap: 32,
	stats: 0,
	worldCover: 40,
	instanceRow: 44,
	instanceCover: 36,
	projectRow: 48,
	projectIcon: 32,
	newsImage: 240,
	newsMin: 206,
	contact: 72,
};

const METRICS: Record<HomeSize, Metrics> = {
	s: {
		gap: 12,
		padding: 16,
		top: 4,
		bottom: 12,
		aside: 268,
		heroHeight: 256,
		emptyHeight: 184,
		cover: 160,
		text: 122,
		columnGap: 24,
		stats: 0,
		worldCover: 36,
		instanceRow: 38,
		instanceCover: 30,
		projectRow: 48,
		projectIcon: 32,
		newsImage: 112,
		newsMin: 184,
		contact: 44,
	},
	m: M,
	l: {
		...M,
		aside: 400,
		heroHeight: 312,
		cover: 208,
		text: 250,
		stats: 240,
		instanceRow: 48,
		instanceCover: 38,
		projectRow: 56,
		projectIcon: 40,
		newsImage: 200,
	},
	xl: {
		...M,
		aside: 560,
		heroHeight: 364,
		cover: 260,
		text: 300,
		stats: 240,
		instanceRow: 54,
		instanceCover: 42,
		projectRow: 56,
		projectIcon: 40,
	},
};

/** От обложки до текста. */
export const COVER_GAP = 16;
/** Заголовок блока: строка 24 и 8 под ней. */
const TITLE = 32;
/** Выше этого окна «Популярному» оставляем шесть рядов вместо трёх. */
const TALL_MAIN = 844;
/** Сколько пикселей ряд может добрать сверх своей высоты. */
const ROW_SLACK = 10;
/** Столбец «Популярного», когда оно занимает весь ряд. */
const PROJECT_COLUMN = 300;
/** Ряд миров и игр в блоке сборки: до четырёх. */
const SIDE_ROWS = 4;

export type Rect = { left: number; top: number; width: number; height: number };

export type HomeLayout = Omit<Metrics, "contact"> & {
	size: HomeSize;
	width: number;
	height: number;
	/** Обложка, текст и кнопки. */
	heroWidth: number;
	sideRow: number;
	hero: Rect;
	instances: (Rect & { visible: number; tail: "new" | "more" | null }) | null;
	news: Rect | null;
	popular: (Rect & { columns: number; rows: number; rowHeight: number }) | null;
	/** Есть всегда. */
	contact: Rect;
};

export type HomeInput = {
	/** Окно и видимая высота холста. */
	width: number;
	height: number;
	/** `null` — списка сборок нет, на его месте ошибка. */
	count: number | null;
	news: boolean;
	popular: boolean;
	/** Высота полосы над блоками; 0 — её нет. */
	bar: number;
};

/** Низкому окну — размеры поменьше, чтобы Главная не прокручивалась. */
function homeSize({ width, height, bar, count, news, popular }: HomeInput): HomeSize {
	const sizes: HomeSize[] = ["s", "m", "l", "xl"];
	let index = width < 1100 ? 0 : width < 1600 ? 1 : width < 2200 ? 2 : 3;
	for (; index > 0; index--) {
		const m = METRICS[sizes[index]];
		const above = bar && bar + m.gap;
		const hero = count === 0 ? m.emptyHeight : m.heroHeight;
		// Связь с автором встанет отдельной полосой под новостями.
		const contact = count || (news && popular) ? 0 : m.contact + m.gap;
		if (m.top + above + hero + m.gap + m.newsMin + contact + m.bottom <= height) break;
	}
	return sizes[index];
}

/** Все размеры целые: на дробных координатах пиксельные обложки размоются. */
export function homeLayout(input: HomeInput): HomeLayout {
	const size = homeSize(input);
	const m = METRICS[size];
	const { gap } = m;
	const contactStep = m.contact + gap;
	const count = input.count ?? 0;
	const width = input.width - 2 * (input.width < 1100 ? 16 : 24);
	const head = 2 * m.padding + TITLE;
	const heroHeight = input.count === 0 ? m.emptyHeight : m.heroHeight;
	const available = input.height - m.top - m.bottom - (input.bar && input.bar + gap);
	const asideLeft = width - m.aside;
	const leftWidth = asideLeft - gap;

	const popularMin = head + 2 * m.projectRow;
	const both = input.news && input.popular;
	const below = input.news ? m.newsMin : input.popular ? popularMin : 0;
	const lowerTop = heroHeight + gap;

	// Сборок нет, а внизу один блок: сбоку поставить нечего.
	const heroWide = count === 0 && !(both && input.count === 0);
	const hero = { left: 0, top: 0, width: heroWide ? width : leftWidth, height: heroHeight };

	// Правой колонки нет — полоса на всю ширину внизу.
	const contactWide = count === 0 && !both;
	let height = below
		? Math.max(available, lowerTop + below + (contactWide ? contactStep : 0))
		: heroHeight + contactStep;
	const lowerHeight = height - lowerTop - (contactWide ? contactStep : 0);

	let instances: HomeLayout["instances"] = null;
	if (count > 0) {
		const fresh = count < 4;
		const wanted = count + (fresh ? 1 : 0);
		const max = both
			? height - contactStep - gap - (head + (input.height >= TALL_MAIN ? 6 : 3) * m.projectRow)
			: Math.max(heroHeight, (below ? height : available) - contactStep);
		let own =
			head + Math.max(2, Math.min(wanted, Math.floor((max - head) / m.instanceRow))) * m.instanceRow;
		// Почти вровень с блоком слева — края совпадут; заметно ниже — место забирает «Популярное».
		if (both ? own < heroHeight && heroHeight - own <= m.instanceRow / 2 : own < heroHeight)
			own = heroHeight;
		if (!both) {
			// Под списком только связь с автором: она внизу колонки, список — до неё.
			if (below) own = height - contactStep;
			else height = own + contactStep;
		}
		const slots = Math.floor((own - head) / m.instanceRow);
		const fits = wanted <= slots;
		instances = {
			left: asideLeft,
			top: 0,
			width: m.aside,
			height: own,
			visible: fits ? count : slots - 1,
			tail: fits ? (fresh ? "new" : null) : "more",
		};
	}

	let news: Rect | null = null;
	let popularRect: Rect | null = null;
	if (both) {
		news = {
			left: 0,
			top: lowerTop,
			width: input.count === null ? leftWidth : hero.width,
			height: lowerHeight,
		};
		const top = instances ? instances.height + gap : input.count === null ? lowerTop : 0;
		popularRect = { left: asideLeft, top, width: m.aside, height: height - contactStep - top };
	} else {
		const rect = { left: 0, top: lowerTop, width: hero.width, height: lowerHeight };
		if (input.news) news = rect;
		else if (input.popular) popularRect = rect;
	}

	let popular: HomeLayout["popular"] = null;
	if (popularRect) {
		const free = popularRect.height - head;
		const rows = Math.max(1, Math.floor(free / m.projectRow));
		popular = {
			...popularRect,
			rows,
			rowHeight: Math.min(m.projectRow + ROW_SLACK, Math.max(m.projectRow, Math.floor(free / rows))),
			columns: both
				? 1
				: Math.max(1, Math.min(5, Math.floor((popularRect.width - 2 * m.padding) / PROJECT_COLUMN))),
		};
	}

	return {
		...m,
		size,
		width,
		height,
		heroWidth: m.cover + COVER_GAP + m.text,
		sideRow: Math.min(68, Math.max(48, Math.floor((m.heroHeight - 2 * m.padding - 28) / SIDE_ROWS))),
		hero,
		instances,
		news,
		popular,
		contact: {
			left: contactWide ? 0 : asideLeft,
			top: height - m.contact,
			width: contactWide ? width : m.aside,
			height: m.contact,
		},
	};
}

/** Под картинкой главной новости: 16 и ряд кнопок 32. */
const MAIN_FOOTER = 48;
const NEWS_GAP = 24;
/** Отступ над постами. */
const POSTS_TOP = 16;
/** Запись справа: название 20, дата 18, две строки описания и 4 до них. */
const SIDE_ITEM = 78;
const SIDE_GAP = 12;
/** Пост: название 20, дата 16, 2 до описания и поля наведения по 8. */
const POST_FRAME = 54;
const POST_GAP = 8;
export const NEWS_LINE = 18;
const POST_LINES_MAX = 8;
const THREE_COLUMNS_FROM = 1200;

export type NewsLayout = {
	/** Ширина половины: главная новость и записи рядом. */
	half: number;
	image: number;
	/** Строк описания рядом с картинкой. */
	lines: number;
	/** Записей справа. */
	side: number;
	/** `height` — всё место под посты: что не занял текст, уходит в промежутки. */
	posts: {
		columns: number;
		count: number;
		lines: number;
		image: number;
		gap: number;
		height: number | null;
	} | null;
	/** Блок занимает всю высоту; иначе он по содержимому. */
	fill: boolean;
};

/** `described` — сколько новостей с описанием, вместе с главной. */
export function newsLayout(layout: HomeLayout, rect: Rect, described: number): NewsLayout {
	const inner = rect.width - 2 * layout.padding;
	const half = Math.floor((inner - NEWS_GAP) / 2);
	const free = rect.height - 2 * layout.padding - TITLE;
	const imageMax = Math.min(free - MAIN_FOOTER, half - 196);
	const sideFor = (height: number) =>
		Math.min(described - 1, Math.floor((height + SIDE_GAP) / (SIDE_ITEM + SIDE_GAP)));

	let image = layout.size === "s" ? layout.newsImage : Math.min(layout.newsImage, imageMax);
	image = Math.max(72, Math.min(image, free - MAIN_FOOTER));
	const columns = rect.width >= THREE_COLUMNS_FROM ? 3 : 2;
	let lines = layout.stats ? 3 : 2;
	const rest = free - image - MAIN_FOOTER - NEWS_GAP;
	const row = (n: number) => POST_FRAME + n * NEWS_LINE;
	const rows = Math.max(0, Math.floor((rest + POST_GAP) / (row(lines) + POST_GAP)));
	const spare = Math.max(0, described - 1 - sideFor(image + MAIN_FOOTER));

	let posts: NewsLayout["posts"] = null;
	let fill: boolean;
	if (rows > 0 && spare > 0) {
		// Неполный ряд — только если он единственный.
		const full = Math.min(rows, Math.floor(spare / columns));
		const shown = Math.max(1, full);
		const enough = full === rows;
		let slack = rest - shown * row(lines) - (shown - 1) * POST_GAP;
		if (layout.size !== "s") {
			const cap = Math.min(enough ? 280 : 320, imageMax);
			const grow = Math.max(0, Math.min(slack, cap - image));
			// Выше картинка — справа могла бы встать ещё запись, а она уже в постах.
			image += grow;
			slack -= grow;
		}
		const more = Math.min((enough ? 4 : POST_LINES_MAX) - lines, Math.floor(slack / shown / NEWS_LINE));
		lines += more;
		slack -= more * shown * NEWS_LINE;
		// Осталось меньше ряда — низ вровень с соседом; больше — новостей мало, блок по содержимому.
		fill = enough || slack < row(2);
		posts = {
			columns,
			count: full ? full * columns : Math.min(spare, columns),
			lines,
			image: lines > 2 ? 88 : 72,
			gap: POST_GAP,
			height: fill ? free - image - MAIN_FOOTER - POSTS_TOP : null,
		};
	} else {
		if (layout.size !== "s") image = Math.max(image, Math.min(320, imageMax));
		// Места хватило бы, а новостей нет: блок по содержимому.
		fill = rows === 0;
	}

	return {
		half,
		image,
		lines: Math.max(1, Math.floor((image - 44) / NEWS_LINE)),
		side: posts ? Math.min(sideFor(image + MAIN_FOOTER), described - 1 - posts.count) : sideFor(free),
		posts,
		fill,
	};
}

export function hasPlayed(instances: Instance[]) {
	return instances.some((i) => i.playtime > 0 || i.lastPlayedAt);
}
