import { useEffect, useRef } from "react";
import { openCreateInstanceDialog, type CreatePreset } from "@/lib/instances";
import { isPrimaryMod } from "@/lib/platform";

function typingTarget(target: EventTarget | null) {
	if (!(target instanceof HTMLElement)) return false;
	return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function overlayOpen() {
	return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'));
}

/** По `event.code`: в русской раскладке `key` другой. */
export function useCreateShortcut(enabled: boolean, preset?: CreatePreset) {
	const presetRef = useRef(preset);
	useEffect(() => {
		presetRef.current = preset;
	});
	useEffect(() => {
		if (!enabled) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code !== "KeyN" || !isPrimaryMod(event)) return;
			if (event.repeat || typingTarget(event.target) || overlayOpen()) return;
			event.preventDefault();
			openCreateInstanceDialog(document.activeElement as HTMLElement | null, presetRef.current);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [enabled]);
}

export { typingTarget };
