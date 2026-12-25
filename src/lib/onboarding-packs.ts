import { useCallback, useEffect, useState } from "react";
import { catalogApi, type ProjectHit } from "@/lib/api";
import { withDeadline } from "@/lib/catalog";

const LIMIT = 12;

type State = { status: "loading" | "ready" | "error"; hits: ProjectHit[] };

let cached: ProjectHit[] | null = null;

/** Популярные модпаки Modrinth для первого запуска. */
export function useStarterPacks() {
	const [state, setState] = useState<State>(() =>
		cached ? { status: "ready", hits: cached } : { status: "loading", hits: [] },
	);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		if (cached) return;
		let alive = true;
		withDeadline(
			catalogApi.search({ source: "modrinth", type: "modpack", sort: "downloads", limit: LIMIT }),
		).then(
			(result) => {
				if (result.hits.length) cached = result.hits;
				if (alive) setState({ status: result.hits.length ? "ready" : "error", hits: result.hits });
			},
			(err: unknown) => {
				console.error("catalog_search (первый запуск)", err);
				if (alive) setState({ status: "error", hits: [] });
			},
		);
		return () => {
			alive = false;
		};
	}, [attempt]);

	const retry = useCallback(() => {
		setState({ status: "loading", hits: [] });
		setAttempt((n) => n + 1);
	}, []);

	return { ...state, retry };
}
