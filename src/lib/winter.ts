import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "@/lib/storage";

/** Снежинка вместо искры и снег: 1 декабря — последний день февраля по местной дате. Первый кадр решает public/splash.js, условие там то же — менять вместе. */
const KEY = "winter";
const MONTHS = [11, 0, 1];

type Winter = {
	season: boolean;
	enabled: boolean;
};

const inSeason = () => MONTHS.includes(new Date().getMonth());

let state: Winter = { season: inSeason(), enabled: readStorage(KEY) !== "false" };
const listeners = new Set<() => void>();

function set(next: Partial<Winter>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function checkDate() {
	const season = inSeason();
	if (season !== state.season) set({ season });
}

let midnight: ReturnType<typeof setTimeout> | undefined;

/** Раз в сутки; после сна компьютера таймер опаздывает, поэтому дату сверяет и возврат в окно. */
function waitMidnight() {
	const now = new Date();
	const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
	midnight = setTimeout(() => {
		checkDate();
		waitMidnight();
	}, next.getTime() - now.getTime());
}

function subscribe(listener: () => void) {
	if (!listeners.size) {
		waitMidnight();
		window.addEventListener("focus", checkDate);
		document.addEventListener("visibilitychange", checkDate);
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size) return;
		clearTimeout(midnight);
		window.removeEventListener("focus", checkDate);
		document.removeEventListener("visibilitychange", checkDate);
	};
}

export const isWinterSeason = () => state.season;

export function useWinter() {
	const { season, enabled } = useSyncExternalStore(subscribe, () => state);
	return { season, enabled, active: season && enabled };
}

export function setWinterLook(enabled: boolean) {
	writeStorage(KEY, String(enabled));
	set({ enabled });
}
