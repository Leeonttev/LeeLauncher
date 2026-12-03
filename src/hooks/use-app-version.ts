import { useSyncExternalStore } from "react";
import { appInfo } from "@/lib/api";

export type AppVersionState =
	{ status: "loading" } | { status: "ready"; version: string } | { status: "error" };

let state: AppVersionState = { status: "loading" };
let requested = false;
const listeners = new Set<() => void>();

function set(next: AppVersionState) {
	state = next;
	for (const listener of listeners) listener();
}

/** Версия не меняется до перезапуска: спрашиваем ядро один раз на всё окно. */
export function loadAppVersion(): Promise<AppVersionState> {
	if (!requested) {
		requested = true;
		appInfo
			.version()
			.then((version) => set({ status: "ready", version }))
			.catch(() => set({ status: "error" }));
	}
	if (state.status !== "loading") return Promise.resolve(state);
	return new Promise((done) => {
		const listener = () => {
			if (state.status === "loading") return;
			listeners.delete(listener);
			done(state);
		};
		listeners.add(listener);
	});
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	void loadAppVersion();
	return () => listeners.delete(listener);
}

export function useAppVersion(): AppVersionState {
	return useSyncExternalStore(subscribe, () => state);
}
