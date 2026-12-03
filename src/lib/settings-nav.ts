import { getRoute, navigate, settingsPath, type SettingsSection } from "@/lib/router";

let focusSeq = 0;

/**
 * Открывает раздел настроек и, если задан `focusId`, ставит фокус на поле, когда оно появится.
 * Страница появляется после ухода прежней, а строки Java — после поиска Java: ждём до 10 с.
 * `placeholder` — куда прокрутить, пока поля ещё нет.
 */
export function openSettings(
	section?: SettingsSection,
	focusId?: string,
	placeholder?: string,
	options?: { replace?: boolean },
) {
	const seq = ++focusSeq;
	const route = settingsPath(section);
	navigate(route, options);
	if (!focusId) return;
	let tries = 0;
	let scrolled = false;
	const tick = () => {
		if (seq !== focusSeq || getRoute() !== route) return;
		const field = document.getElementById(focusId);
		if (field) {
			field.scrollIntoView({ block: "center" });
			field.focus({ preventScroll: true });
			return;
		}
		const near = placeholder ? document.getElementById(placeholder) : null;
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
