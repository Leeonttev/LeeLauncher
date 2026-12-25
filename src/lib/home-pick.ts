import { useSyncExternalStore } from "react";
import type { Instance } from "@/lib/api";
import { readStorage, writeStorage } from "@/lib/storage";

const KEY = "home-instance";

type HomePick = { id: string; at: number };

function load(): HomePick | null {
	const raw = readStorage(KEY);
	if (!raw) return null;
	try {
		const value: unknown = JSON.parse(raw);
		if (
			value &&
			typeof value === "object" &&
			"id" in value &&
			"at" in value &&
			typeof value.id === "string" &&
			typeof value.at === "number"
		)
			return { id: value.id, at: value.at };
	} catch {
		// Повреждённая запись — как будто выбора нет.
	}
	return null;
}

let pick = load();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Выбор на Главной: щелчок по сборке или её запуск. Конец игры выбор не меняет. */
export function setHomePick(id: string) {
	pick = { id, at: Date.now() };
	writeStorage(KEY, JSON.stringify(pick));
	for (const listener of listeners) listener();
}

export function useHomePick() {
	return useSyncExternalStore(subscribe, () => pick);
}

const createdAt = (instance: Instance) => Date.parse(instance.createdAt) || 0;

/** Созданная после выбора важнее него; выбранную удалили — первая из `recent` (недавние сверху). */
export function resolveHomePick(current: HomePick | null, recent: Instance[]): Instance | null {
	const chosen = current && recent.find((i) => i.id === current.id);
	if (!chosen) return recent[0] ?? null;
	return recent
		.filter((i) => createdAt(i) > current.at)
		.reduce((best, i) => (best === chosen || createdAt(i) > createdAt(best) ? i : best), chosen);
}
