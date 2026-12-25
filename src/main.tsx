import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isLanguageChosen, setLanguage } from "@/lib/i18n";
import { appApi } from "@/lib/api";
import { initCoreLanguage } from "@/lib/core-language";
import { initHeads } from "@/lib/heads";
import { isMac } from "@/lib/platform";
import { runSplash } from "@/lib/splash";
import App from "@/App";
import "@/index.css";

/** 0, если полоса лежит поверх содержимого (трекпад), иначе её ширина (мышь). */
function systemScrollbarWidth() {
	const probe = document.createElement("div");
	probe.style.cssText = "position:absolute;visibility:hidden;width:100px;overflow-y:scroll";
	document.body.append(probe);
	const width = probe.offsetWidth - probe.clientWidth;
	probe.remove();
	return width;
}

// На Mac полосы прокрутки системные (поверх содержимого), свои — только на других ОС.
if (isMac) {
	document.documentElement.dataset.os = "mac";
	document.documentElement.style.setProperty("--scrollbar-width", `${systemScrollbarWidth()}px`);
}

runSplash();
initHeads();

/** Язык из установщика ждём недолго: окно всё равно скрыто до первого кадра. */
const LAUNCH_LANG_WAIT = 1500;

async function applyLaunchLanguage() {
	if (isLanguageChosen()) return;
	try {
		const lang = await Promise.race([
			appApi.launchLang(),
			new Promise<null>((resolve) => setTimeout(() => resolve(null), LAUNCH_LANG_WAIT)),
		]);
		if (lang === "ru" || lang === "en") setLanguage(lang);
	} catch (err) {
		console.warn("app_launch_lang", err);
	}
}

// Рисуем после ответа, иначе первый кадр будет не на том языке.
void applyLaunchLanguage().then(() => {
	initCoreLanguage();
	createRoot(document.getElementById("root") as HTMLElement).render(
		<StrictMode>
			<App />
		</StrictMode>,
	);
});
