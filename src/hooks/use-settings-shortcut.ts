import { useEffect } from "react";
import { overlayOpen } from "@/hooks/use-create-shortcut";
import { isPrimaryMod } from "@/lib/platform";
import { navigate } from "@/lib/router";

/** Ctrl+, (⌘, на Mac) — настройки откуда угодно. По `event.code`: в русской раскладке на этой клавише «б». */
export function useSettingsShortcut() {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code !== "Comma" || !isPrimaryMod(event)) return;
			event.preventDefault();
			if (event.repeat || overlayOpen()) return;
			navigate("/settings");
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
}
