import { useSyncExternalStore } from "react";
import { discordApi, type DiscordStatus } from "@/lib/api";
import { updateSettings } from "@/lib/game-settings";

type Status = { status: "loading" } | { status: "ready"; value: DiscordStatus } | { status: "error" };

type DiscordStore = {
	discord: Status;
	saving: boolean;
	/** Статус только что включили: ядро ещё подключается, «Discord не запущен» не показываем. */
	checking: boolean;
};

let state: DiscordStore = { discord: { status: "loading" }, saving: false, checking: false };
const listeners = new Set<() => void>();
let users = 0;
let request = 0;

function set(next: Partial<DiscordStore>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function fetchStatus() {
	const seq = ++request;
	discordApi
		.status()
		.then((value) => seq === request && set({ discord: { status: "ready", value } }))
		.catch((err: unknown) => {
			console.warn("discord_status", err);
			if (seq === request) set({ discord: { status: "error" } });
		});
}

/** Событий о смене связи ядро не шлёт: статус спрашиваем при входе в настройки. */
function subscribe(listener: () => void) {
	listeners.add(listener);
	if (users++ === 0) fetchStatus();
	return () => {
		listeners.delete(listener);
		users--;
	};
}

export function useDiscordStatus(): DiscordStore {
	return useSyncExternalStore(subscribe, () => state);
}

/** Переключатель не отключается на время записи (пропал бы фокус) — повторный щелчок просто игнорируется. */
export async function saveDiscord(patch: { discordPresence?: boolean; discordShowInstance?: boolean }) {
	if (state.saving) return;
	const enabling = patch.discordPresence === true;
	set({ saving: true, checking: enabling || state.checking });
	const ok = await updateSettings(patch);
	set({ saving: false });
	if (!enabling) return;
	if (!ok) {
		set({ checking: false });
		return;
	}
	// Сразу после включения ядро ещё только подключается к Discord.
	setTimeout(() => {
		const seq = ++request;
		discordApi
			.status()
			.then((value) => seq === request && set({ discord: { status: "ready", value } }))
			.catch((err: unknown) => console.warn("discord_status", err))
			.finally(() => set({ checking: false }));
	}, 2000);
}
