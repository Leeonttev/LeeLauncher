import { useSyncExternalStore } from "react";
import type { AccountsStore } from "@/lib/accounts";
import { isLanguageChosen, setLanguage, systemLanguage } from "@/lib/i18n";
import type { InstancesStore } from "@/lib/instances";
import { navigate } from "@/lib/router";
import { readStorage, writeStorage } from "@/lib/storage";

export type OnboardingStep = 1 | 2 | 3;

/** `waiting` — ещё не знаем, новый ли это пользователь. */
export type OnboardingState =
	{ screen: "waiting" } | { screen: "wizard"; step: OnboardingStep } | { screen: "done" };

const KEY = "onboarding";
/** Списки не пришли за это время — открываем лаунчер. */
export const ONBOARDING_WAIT = 3000;

function load(): OnboardingState {
	const stored = readStorage(KEY);
	if (stored === "done") return { screen: "done" };
	if (stored === "1" || stored === "2" || stored === "3")
		return { screen: "wizard", step: Number(stored) as OnboardingStep };
	return { screen: "waiting" };
}

let state = load();
const listeners = new Set<() => void>();

function set(next: OnboardingState) {
	state = next;
	for (const listener of listeners) listener();
}

/** Отдельно язык больше не спрашиваем: не выбран — берём язык системы. */
function keepLanguage() {
	if (!isLanguageChosen()) setLanguage(systemLanguage());
}

export function decideOnboarding(accounts: AccountsStore, instances: InstancesStore) {
	if (state.screen !== "waiting") return;
	if (accounts.accounts.length || instances.instances.length) {
		writeStorage(KEY, "done");
		keepLanguage();
		set({ screen: "done" });
	} else if (accounts.status === "ready" && instances.status === "ready") {
		// Ключ появится с первым переходом: пустой список бывает и у старого игрока, если файл занят.
		set({ screen: "wizard", step: 1 });
	} else {
		const pending = [accounts.status, instances.status].some((s) => s === "idle" || s === "loading");
		if (!pending) openWithoutOnboarding();
	}
}

/** Список не прочитался или молчит: ключ не пишем, решим при следующем запуске. */
export function openWithoutOnboarding() {
	if (state.screen === "waiting") set({ screen: "done" });
}

export function setOnboardingStep(step: OnboardingStep) {
	keepLanguage();
	writeStorage(KEY, String(step));
	set({ screen: "wizard", step });
}

/** Мастер пройден или пропущен. `open` — куда выйти вместо Главной; мастера уже нет — просто выполняется. */
export function finishOnboarding(open?: () => void) {
	if (state.screen !== "wizard") {
		open?.();
		return;
	}
	keepLanguage();
	writeStorage(KEY, "done");
	if (open) open();
	else navigate("/", { replace: true });
	set({ screen: "done" });
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useOnboarding(): OnboardingState {
	return useSyncExternalStore(subscribe, () => state);
}
