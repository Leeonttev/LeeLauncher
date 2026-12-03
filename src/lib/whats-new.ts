import { useSyncExternalStore } from "react";
import { loadAppVersion } from "@/hooks/use-app-version";
import { compareVersions } from "@/lib/changelog";
import { toAppError, type AppError } from "@/lib/errors";
import { readStorage, writeStorage } from "@/lib/storage";
import { checkForUpdatesNow } from "@/lib/updates";

const SEEN_KEY = "whats-new-seen";

export type UpdateCheck =
	| { status: "idle" | "checking" | "unavailable" }
	| { status: "latest"; at: number }
	| { status: "error"; error: AppError };

type WhatsNewStore = {
	/** Текущая версия, пока не узнали — `null`. */
	current: string | null;
	/** Последняя версия, чью страницу «Что нового» открывали. */
	seen: string | null;
	check: UpdateCheck;
};

let state: WhatsNewStore = { current: null, seen: readStorage(SEEN_KEY), check: { status: "idle" } };
const listeners = new Set<() => void>();
let started = false;

function set(next: Partial<WhatsNewStore>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useWhatsNew(): WhatsNewStore {
	return useSyncExternalStore(subscribe, () => state);
}

/** Новый пользователь: текущая версия записывается молча, точки нет. */
export function initWhatsNew() {
	if (started) return;
	started = true;
	void loadAppVersion().then((version) => {
		if (version.status !== "ready") return;
		set({ current: version.version });
		if (state.seen === null) markWhatsNewSeen();
	});
}

/** Текущая версия новее просмотренной. */
export function hasUnseen(store: Pick<WhatsNewStore, "current" | "seen">): boolean {
	if (!store.current || !store.seen) return false;
	return compareVersions(store.current, store.seen) > 0;
}

/** Версия вышла после `seen` и не новее текущей. */
export function isUnseenVersion(version: string, seen: string | null, current: string | null): boolean {
	if (!seen || !current) return false;
	return compareVersions(version, seen) > 0 && compareVersions(version, current) <= 0;
}

export function markWhatsNewSeen() {
	const { current, seen } = state;
	if (!current || (seen && compareVersions(seen, current) >= 0)) return;
	writeStorage(SEEN_KEY, current);
	set({ seen: current });
}

/** Ручная проверка обновлений: общая для «Что нового» и «О программе». */
export async function runUpdateCheck() {
	if (state.check.status === "checking") return;
	set({ check: { status: "checking" } });
	try {
		// Нашлось — открывается экран обновления.
		const result = await checkForUpdatesNow();
		set({ check: result === "latest" ? { status: "latest", at: Date.now() } : { status: "idle" } });
	} catch (err) {
		const error = toAppError(err);
		set({
			check:
				error.code === "update_unavailable" ? { status: "unavailable" } : { status: "error", error },
		});
	}
}
