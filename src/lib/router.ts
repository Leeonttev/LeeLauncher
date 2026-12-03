import { useSyncExternalStore } from "react";

export type SectionPath = "/" | "/instances" | "/catalog" | "/skins" | "/settings";

export const SETTINGS_SECTIONS = ["appearance", "game", "java", "security", "advanced", "about"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type RoutePath =
	| SectionPath
	| `/instances/${string}`
	| `/catalog/${string}`
	| `/settings/${SettingsSection}`
	| "/whats-new";

const HISTORY_LIMIT = 50;

type Entry = { route: RoutePath; scroll: number };
type Move = "push" | "replace" | "back" | "forward";
export type HistoryState = { canBack: boolean; canForward: boolean };

let current: RoutePath = "/";
let back: Entry[] = [];
let forward: Entry[] = [];
let lastMove: Move = "push";
/** Прокрутка холста, к которой вернуться после шага назад/вперёд. */
let targetScroll = 0;
let readScroll: () => number = () => 0;
let historyState: HistoryState = { canBack: false, canForward: false };
/** Голый `/settings` открывает раздел, который смотрели последним. */
let lastSettingsSection: SettingsSection = "appearance";
const listeners = new Set<() => void>();

function sameAdjacent(entries: Entry[]): Entry[] {
	return entries.filter((entry, i) => i === 0 || entries[i - 1].route !== entry.route);
}

/** Шаг на тот же маршрут ничего бы не сделал: такие записи сверху стеков убираются. */
function normalize() {
	back = sameAdjacent(back).slice(-HISTORY_LIMIT);
	forward = sameAdjacent(forward).slice(-HISTORY_LIMIT);
	while (back.at(-1)?.route === current) back = back.slice(0, -1);
	while (forward.at(-1)?.route === current) forward = forward.slice(0, -1);
}

function emit() {
	normalize();
	const canBack = back.length > 0 || parentOf(current) !== null;
	const canForward = forward.length > 0;
	if (canBack !== historyState.canBack || canForward !== historyState.canForward)
		historyState = { canBack, canForward };
	for (const listener of listeners) listener();
}

function snapshot(): Entry {
	return { route: current, scroll: readScroll() };
}

function move(to: RoutePath, kind: Move, scroll = 0) {
	current = to;
	const section = settingsSectionOf(to);
	if (section) lastSettingsSection = section;
	lastMove = kind;
	targetScroll = scroll;
	emit();
}

export function navigate(to: RoutePath, options?: { replace?: boolean }) {
	to = resolve(to);
	if (to === current) return;
	if (!options?.replace) {
		back = [...back, snapshot()];
		forward = [];
	}
	move(to, options?.replace ? "replace" : "push");
}

/** Без истории со страницы сборки или проекта ведёт в её раздел; `fallback` — для остальных маршрутов. */
export function goBack(fallback?: RoutePath) {
	const previous = back.at(-1);
	if (previous) {
		back = back.slice(0, -1);
		forward = [...forward, snapshot()];
		move(previous.route, "back", previous.scroll);
		return;
	}
	const parent = parentOf(current);
	const target = parent ?? (fallback ? resolve(fallback) : null);
	if (!target || target === current) return;
	forward = [...forward, snapshot()];
	move(target, "back");
}

export function goForward() {
	const next = forward.at(-1);
	if (!next) return;
	forward = forward.slice(0, -1);
	back = [...back, snapshot()];
	move(next.route, "forward", next.scroll);
}

/** Маршрут пропал (сборку удалили): убрать его из истории. Текущий маршрут не трогается. */
export function forgetRoute(route: RoutePath) {
	const before = back.length + forward.length;
	back = back.filter((entry) => entry.route !== route);
	forward = forward.filter((entry) => entry.route !== route);
	if (back.length + forward.length !== before) emit();
}

/** Откуда брать прокрутку уходящей страницы (холст оболочки). */
export function setScrollReader(reader: (() => number) | null) {
	readScroll = reader ?? (() => 0);
}

/** Куда прокрутить холст новой страницы: после шага назад/вперёд — сохранённое место, иначе наверх. */
export function scrollForCurrentRoute(): number {
	return lastMove === "back" || lastMove === "forward" ? targetScroll : 0;
}

export function instancePath(id: string): RoutePath {
	return `/instances/${encodeURIComponent(id)}`;
}

export function projectPath(source: string, id: string): RoutePath {
	return `/catalog/${encodeURIComponent(source)}/${encodeURIComponent(id)}`;
}

export function settingsPath(section: SettingsSection = lastSettingsSection): RoutePath {
	return `/settings/${section}`;
}

export function settingsSectionOf(route: RoutePath): SettingsSection | null {
	if (!route.startsWith("/settings/")) return null;
	const section = route.slice("/settings/".length);
	return (SETTINGS_SECTIONS as readonly string[]).includes(section) ? (section as SettingsSection) : null;
}

/** `/settings` без раздела — последний открытый раздел. */
function resolve(route: RoutePath): RoutePath {
	return route === "/settings" ? settingsPath() : route;
}

/** Куда ведёт «Назад» без истории: со страницы сборки — в «Сборки», из «Что нового» — в настройки. */
function parentOf(route: RoutePath): RoutePath | null {
	if (route.startsWith("/instances/")) return "/instances";
	if (route.startsWith("/catalog/")) return "/catalog";
	if (route === "/whats-new") return settingsPath();
	return null;
}

/** Страница сборки относится к «Сборкам», проекта — к «Каталогу», разделы настроек и «Что нового» — к «Настройкам». */
export function sectionOf(route: RoutePath): SectionPath {
	if (route.startsWith("/instances/")) return "/instances";
	if (route.startsWith("/catalog/")) return "/catalog";
	if (route.startsWith("/settings") || route === "/whats-new") return "/settings";
	return route as SectionPath;
}

export function projectRouteOf(route: RoutePath): { source: string; id: string } | null {
	if (!route.startsWith("/catalog/")) return null;
	const [source, id] = route.slice("/catalog/".length).split("/");
	if (!source || !id) return null;
	return { source: decodeURIComponent(source), id: decodeURIComponent(id) };
}

export function instanceIdOf(route: RoutePath): string | null {
	if (!route.startsWith("/instances/")) return null;
	return decodeURIComponent(route.slice("/instances/".length));
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useRoute(): RoutePath {
	return useSyncExternalStore(subscribe, () => current);
}

export function useHistoryState(): HistoryState {
	return useSyncExternalStore(subscribe, () => historyState);
}

export function getRoute(): RoutePath {
	return current;
}
