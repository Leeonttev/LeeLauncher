import { useEffect, useState } from "react";
import { catalogApi, type ContentSource, type ContentVersion, type Project } from "@/lib/api";
import { withDeadline } from "@/lib/catalog";
import type { AppError } from "@/lib/errors";

export type Loaded<T> =
	{ status: "loading" } | { status: "ready"; value: T } | { status: "error"; error: AppError };

export type DepKind = "required" | "optional";
/** Не больше стольких проектов одного вида. */
const DEPS_LIMIT = 12;

export type DepsState = { status: "loading" } | { status: "ready"; value: Project[] };

/** Одну зависимость спрашивают подпись под кнопкой и «Обзор» — запрос на проект один. Ошибки не кэшируются. */
const cache = new Map<string, Promise<Project | null>>();

function loadProject(id: string, source: ContentSource): Promise<Project | null> {
	const key = `${source}:${id}`;
	let promise = cache.get(key);
	if (!promise) {
		promise = withDeadline(catalogApi.project({ id, source })).catch(() => {
			cache.delete(key);
			return null;
		});
		cache.set(key, promise);
	}
	return promise;
}

function depIds(version: ContentVersion | undefined, kind: DepKind): string[] {
	if (!version) return [];
	const ids = version.dependencies.flatMap((d) => (d.kind === kind && d.projectId ? [d.projectId] : []));
	return [...new Set(ids)].slice(0, DEPS_LIMIT);
}

/** Не ответившие проекты пропускаются. */
export function useDeps(
	version: ContentVersion | undefined,
	source: ContentSource,
	kind: DepKind,
): DepsState {
	const key = depIds(version, kind).join(",");
	const [state, setState] = useState<{ key: string; value: Project[] }>({ key: "", value: [] });

	useEffect(() => {
		if (!key) return;
		let alive = true;
		void Promise.all(key.split(",").map((id) => loadProject(id, source))).then((list) => {
			if (alive) setState({ key, value: list.filter((p): p is Project => p !== null) });
		});
		return () => {
			alive = false;
		};
	}, [key, source]);

	if (!key) return { status: "ready", value: [] };
	return state.key === key ? { status: "ready", value: state.value } : { status: "loading" };
}
