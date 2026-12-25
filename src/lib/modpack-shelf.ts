import { useEffect, useState } from "react";
import { catalogApi, type Instance, type ProjectHit } from "@/lib/api";
import { DEFAULT_SOURCE, useSources, viewInfo, withDeadline, type CatalogSource } from "@/lib/catalog";

const HOUR = 60 * 60 * 1000;
/** С запасом: установленные отсеиваются. */
const LIMIT = 50;

type Cached = { source: CatalogSource; at: number; hits: ProjectHit[] };
let cache: Cached | null = null;

export type ModpackShelf = {
	/** Без ответа место уже занято, блок рисует скелетон. */
	hits: ProjectHit[] | null;
	/** Показать нечего: до следующего открытия страницы блока нет. */
	absent: boolean;
};

function fresh(source: CatalogSource): Cached | null {
	return cache?.source === source && Date.now() - cache.at < HOUR ? cache : null;
}

/** Популярные модпаки, которых ещё нет среди сборок. */
export function useModpackShelf(instances: Instance[]): ModpackShelf {
	const sources = useSources();
	const known = sources.status !== "loading";
	const all = viewInfo("all", sources);
	const source: CatalogSource = all.enabled && all.types.includes("modpack") ? "all" : DEFAULT_SOURCE;
	const [shown, setShown] = useState<ProjectHit[] | null>(() =>
		known ? (fresh(source)?.hits ?? null) : null,
	);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		if (!known) return;
		let alive = true;
		const ready = fresh(source);
		const request = ready
			? Promise.resolve(ready.hits)
			: withDeadline(
					catalogApi.search({ source, type: "modpack", sort: "downloads", limit: LIMIT }),
				).then((result) => {
					if (!result.offline) cache = { source, at: Date.now(), hits: result.hits };
					return result.hits;
				});
		request.then(
			(hits) => {
				if (alive) setShown(hits);
			},
			(err: unknown) => {
				console.error("catalog_search (модпаки)", err);
				if (alive) setFailed(true);
			},
		);
		return () => {
			alive = false;
		};
	}, [known, source]);

	const installed = new Set(instances.map((i) => i.modpack?.projectId));
	const hits =
		shown?.filter(
			(hit) => !installed.has(hit.id) && !hit.alsoOn.some((twin) => installed.has(twin.id)),
		) ?? null;
	if (!failed && hits?.length === 0) setFailed(true);
	return { hits, absent: failed };
}
