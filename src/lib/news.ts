import { useEffect, useState, useSyncExternalStore } from "react";
import { external, newsApi, type NewsItem, type NewsList } from "@/lib/api";
import { toAppError, type AppError } from "@/lib/errors";
import { i18n, useLanguage, type Language } from "@/lib/i18n";
import { readStorage, writeStorage } from "@/lib/storage";
import { toast } from "@/lib/toast";

const SEEN_KEY = "news-seen";
/** Столько новостей помещается на Главной. */
const DESCRIBED = 14;
/** Первую фразу вступления убираем, только если после неё есть что читать. */
const MIN_REST = 80;

/** Ядро после сбоя вики молчит 15 с: раньше повтор ничего не даст. */
const PARTIAL_RETRY = 16_000;
/** Чаще вики не спрашиваем. */
const PARTIAL_PAUSE = 60_000;

type ListEntry = { list: NewsList | null; error: AppError | null; loading: boolean };

type NewsStore = {
	lists: Partial<Record<Language, ListEntry>>;
	/** Последний релиз, чью статью открывали. */
	seen: string | null;
	/** Картинки, которые не загрузились: место под них не занимаем, пока не ответит сеть. */
	broken: ReadonlySet<string>;
};

let state: NewsStore = { lists: {}, seen: readStorage(SEEN_KEY), broken: new Set() };
const listeners = new Set<() => void>();

function set(next: Partial<NewsStore>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

const EMPTY: ListEntry = { list: null, error: null, loading: false };

/** `true` — список получен. */
export async function loadNews(lang: Language): Promise<boolean> {
	const current = state.lists[lang] ?? EMPTY;
	if (current.loading) return false;
	const put = (entry: ListEntry) => set({ lists: { ...state.lists, [lang]: entry } });
	put({ ...current, loading: true });
	try {
		const list = await newsApi.list(lang, DESCRIBED);
		if (!list.offline && state.broken.size) set({ broken: new Set() });
		const shown = current.list;
		// Недополученный список не должен убирать посты, которые уже на экране.
		const poorer = shown && list.partial && list.featured.length < shown.featured.length;
		put({ list: poorer ? shown : list, error: null, loading: false });
		const latest = latestRelease(list);
		// Первый запуск: выпущенное раньше новым не считается.
		if (state.seen === null && latest) markSeen(latest.version);
		return true;
	} catch (err) {
		console.info("news_list", err);
		put({ list: current.list, error: toAppError(err), loading: false });
		return false;
	}
}

let retriedAt = 0;

/** Один повтор за вход, если вики успела отдать не всё. */
async function loadAll(lang: Language, signal: AbortSignal) {
	await loadNews(lang);
	if (signal.aborted || !state.lists[lang]?.list?.partial) return;
	await new Promise((resolve) => setTimeout(resolve, PARTIAL_RETRY));
	if (signal.aborted || Date.now() - retriedAt < PARTIAL_PAUSE) return;
	retriedAt = Date.now();
	await loadNews(lang);
}

/** Посты с описанием; главный — свежий релиз, остальные по порядку ядра. */
export function newsPosts(list: NewsList | null): NewsItem[] {
	if (!list) return [];
	const byVersion = new Map(list.items.map((item) => [item.version, item]));
	const posts = list.featured.flatMap((version) => byVersion.get(version) ?? []);
	const main = posts.find((item) => item.kind === "release") ?? posts[0];
	return main ? [main, ...posts.filter((item) => item !== main)] : [];
}

/** Список перечитывается при каждом входе: срок хранения знает ядро. */
export function useNews(): ListEntry & { seen: string | null } {
	const { resolvedLanguage: lang } = useLanguage();
	const store = useSyncExternalStore(subscribe, () => state);
	const [before] = useState(store.lists);
	useEffect(() => {
		const leave = new AbortController();
		void loadAll(lang, leave.signal);
		return () => leave.abort();
	}, [lang]);
	const entry = store.lists[lang];
	// Ошибка прошлого входа — уже не ответ: запрос идёт заново.
	if (entry?.error && entry.error === before[lang]?.error)
		return { ...entry, error: null, loading: true, seen: store.seen };
	// До эффекта записи нет: это загрузка, а не пустой список.
	return { ...(entry ?? { ...EMPTY, loading: true }), seen: store.seen };
}

function markSeen(version: string) {
	if (state.seen === version) return;
	set({ seen: version });
	writeStorage(SEEN_KEY, version);
}

export function latestRelease(list: NewsList | null): NewsItem | null {
	return list?.items.find((item) => item.kind === "release") ?? null;
}

/** «26.4 — Deep Freeze», без названия — «Minecraft 26.4.1», у тестовых — заголовок Mojang. */
export function newsTitle(item: NewsItem): string {
	if (item.kind !== "release") return item.title;
	return item.name ? `${item.version} — ${item.name}` : i18n.t("news.version", { version: item.version });
}

/** Заголовок новости, если он есть, иначе название версии. */
export function newsHeadline(item: NewsItem): string {
	return item.headline?.trim() || newsTitle(item);
}

export function markImageBroken(url: string) {
	set({ broken: new Set([...state.broken, url]) });
}

export function useBrokenImages(): ReadonlySet<string> {
	return useSyncExternalStore(subscribe, () => state.broken);
}

/** Точка после сокращения или инициала («2026 г.», «т. д.», «напр.») фразу не кончает. */
const ABBREVIATION =
	/(?:^|[^\p{L}\p{N}])(?:\p{L}|гг|др|пр|им|см|ср|напр|англ|рус|яп|ред|вер|верс|тыс|млн|vs|ver)$/iu;

/** Начало второй фразы; `null` — фраза одна. Точки внутри «26.4.1» пробела за собой не имеют. */
function secondSentence(text: string): number | null {
	for (const end of text.matchAll(/([.!?…])[»")]?\s+(?=[«"(]?[\p{Lu}\p{N}])/gu)) {
		if (end[1] === "." && ABBREVIATION.test(text.slice(0, end.index))) continue;
		return end.index + end[0].length;
	}
	return null;
}

/** Первая фраза вики повторяет версию и дату, они уже есть в заголовке. */
export function newsSummary({ summary }: NewsItem): string {
	const text = (summary ?? "").replace(/\s+/g, " ").trim();
	const start = secondSentence(text);
	if (start === null) return text;
	const rest = text.slice(start);
	return rest.length >= MIN_REST ? rest : text;
}

export const newsDate = (ms: number) => new Date(ms).toISOString();

const WIKI = ["https://ru.minecraft.wiki/", "https://minecraft.wiki/"];

/** Чужой адрес не открываем. */
export function wikiUrl(url: string | null | undefined): string | null {
	return url && WIKI.some((site) => url.startsWith(site)) ? url : null;
}

/** Статья открывается в браузере. */
export function openNews(item: NewsItem, list: NewsList | null) {
	const url = wikiUrl(item.wikiUrl);
	if (!url) return;
	openNewsLink(url);
	if (latestRelease(list)?.version === item.version) markSeen(item.version);
}

export function openNewsLink(url: string) {
	external.open(url).catch(() => toast.error(i18n.t("common.openLinkFailed")));
}
