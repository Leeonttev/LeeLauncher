import { useSyncExternalStore } from "react";
import { getRoute, navigate, settingsPath, type SettingsSection } from "@/lib/router";

type JumpFocus = "heading" | "field" | "none";

/** Адрес может не измениться (блок просят показать ещё раз), поэтому переход — отдельный сигнал. */
let seq = 0;
let pending: JumpFocus | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Меняется с каждым переходом к блоку. */
export function useSettingsJump(): number {
	return useSyncExternalStore(subscribe, () => seq);
}

/** Куда поставить фокус после перехода; `null` — переход не наш (вернулись «Назад»). */
export function takeJumpFocus(): JumpFocus | null {
	const focus = pending;
	pending = null;
	return focus;
}

/**
 * Открывает настройки, показывает блок и, если задан `focusId`, ставит фокус на поле, когда оно появится.
 * Страница появляется после ухода прежней, а поля Java — после поиска Java: ждём до 10 с.
 * `placeholder` — куда прокрутить без раздела, пока поля ещё нет.
 */
export function openSettings(
	section?: SettingsSection,
	focusId?: string,
	placeholder?: string,
	options?: { replace?: boolean; focus?: boolean },
) {
	const current = ++seq;
	const route = settingsPath(section);
	pending = section ? (focusId ? "field" : options?.focus === false ? "none" : "heading") : null;
	navigate(route, options);
	for (const listener of listeners) listener();
	if (!focusId) return;
	let tries = 0;
	let scrolled = false;
	const tick = () => {
		if (current !== seq || getRoute() !== route) return;
		const field = document.getElementById(focusId);
		if (field) {
			field.scrollIntoView({ block: "center" });
			field.focus({ preventScroll: true });
			return;
		}
		const near = placeholder && !section ? document.getElementById(placeholder) : null;
		if (near && !scrolled) {
			near.scrollIntoView({ block: "start" });
			scrolled = true;
		}
		if (++tries < 200) setTimeout(tick, 50);
	};
	setTimeout(tick, 0);
}

export function openWhatsNew() {
	navigate("/whats-new");
}
