import { useEffect, useRef, useState } from "react";
import { catalogApi, type ContentType, type Instance, type ProjectHit, type SearchParams } from "@/lib/api";
import { DEFAULT_SOURCE, instanceLoaders } from "@/lib/catalog";
import { findProjectItem, useInstanceContent } from "@/lib/content";
import { toAppError, type AppError } from "@/lib/errors";

const MINUTE = 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MONTH = 30 * 24 * HOUR;
/** Стрелками сборки листают быстро: запрос — когда остановились. */
const SETTLE = 400;
/** С запасом: установленные отсеиваются. */
const LIMIT = 50;

type Shown = {
	key: string;
	/** Для какой сборки показано: прежние проекты держатся до ответа для новой. */
	hero: Instance | null;
	type: ContentType;
	hits: ProjectHit[];
	at: number;
};

export type HomePopularState = {
	status: "loading" | "ready" | "empty" | "failed";
	hits: ProjectHit[];
	instance: Instance | null;
	type: ContentType;
	error: AppError | null;
	/** Показать нечего и раньше не было: блок не нужен. */
	absent: boolean;
};

const cache = new Map<string, { at: number; hits: ProjectHit[] }>();

function paramsFor(hero: Instance | null): { type: ContentType; params: SearchParams } {
	const type: ContentType = hero?.loader.kind === "vanilla" ? "resourcepack" : "mod";
	const base = { source: DEFAULT_SOURCE, type, sort: "downloads", limit: LIMIT } as const;
	if (!hero) return { type, params: base };
	const loaders = instanceLoaders(type, hero);
	return {
		type,
		params: {
			...base,
			gameVersions: [hero.gameVersion],
			loaders: loaders.length ? loaders : undefined,
			instanceId: hero.id,
		},
	};
}

function fromCache(key: string, hero: Instance | null, type: ContentType): Shown | null {
	const cached = cache.get(key);
	return cached ? { key, hero, type, ...cached } : null;
}

/** `ready` — выбранная сборка уже известна. */
export function useHomePopular(hero: Instance | null, ready: boolean): HomePopularState {
	const { type, params } = paramsFor(hero);
	const key = JSON.stringify(params);
	const [shown, setShown] = useState<Shown | null>(() => (ready ? fromCache(key, hero, type) : null));
	const [failure, setFailure] = useState<{ key: string; error: AppError } | null>(null);
	const [had, setHad] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const askedAt = useRef(0);

	if (ready && shown?.key !== key && cache.has(key)) setShown(fromCache(key, hero, type));

	useEffect(() => {
		if (!ready) return;
		const cached = cache.get(key);
		if (cached && Date.now() - cached.at < HOUR) return;
		let alive = true;
		const load = () => {
			askedAt.current = Date.now();
			catalogApi
				.search(JSON.parse(key) as SearchParams)
				.then((result) => {
					const at = Date.now();
					if (!result.offline) cache.set(key, { at, hits: result.hits });
					if (!alive) return;
					setFailure(null);
					setShown({ key, hero, type, hits: result.hits, at });
				})
				.catch((err: unknown) => {
					console.error("catalog_search (Главная)", err);
					if (alive && !cached) setFailure({ key, error: toAppError(err) });
				});
		};
		const timer = setTimeout(load, shown ? SETTLE : 0);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
		// `hero` и `type` входят в `key`; остальное перезапускать запрос не должно.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, ready, attempt]);

	const error = failure?.key === key ? failure.error : null;
	const failed = error !== null;
	useEffect(() => {
		if (!failed) return;
		const again = () => setAttempt((n) => n + 1);
		const onFocus = () => {
			if (Date.now() - askedAt.current >= MINUTE) again();
		};
		window.addEventListener("focus", onFocus);
		window.addEventListener("online", again);
		return () => {
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("online", again);
		};
	}, [failed]);
	const instance = error ? hero : (shown?.hero ?? null);
	const content = useInstanceContent(instance?.id ?? null);
	const at = shown?.at ?? 0;
	// Тот же проект мог быть поставлен из другого каталога: там у него свой id.
	const titles = new Set(
		content?.items.flatMap((item) => (item.project ? [item.project.title.toLowerCase()] : [])),
	);
	const candidates = error
		? []
		: (shown?.hits ?? []).filter(
				(hit) =>
					(!hit.install || hit.install.kind === "none") &&
					!findProjectItem(content, hit.id) &&
					!titles.has(hit.title.toLowerCase()),
			);
	const fresh = candidates.filter((h) => h.updatedAt > 0 && at - h.updatedAt < MONTH);
	const hits = [...fresh, ...candidates.filter((h) => !fresh.includes(h))];
	if (hits.length > 0 && !had) setHad(true);

	const status = error ? "failed" : !shown ? "loading" : hits.length ? "ready" : "empty";
	return {
		status,
		hits,
		instance: shown || error ? instance : hero,
		type: shown && !error ? shown.type : type,
		error,
		absent: !had && (status === "failed" || status === "empty"),
	};
}
