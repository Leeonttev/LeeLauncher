import { useEffect, type RefObject } from "react";
import { overlayOpen, typingTarget } from "@/hooks/use-create-shortcut";
import { ariaShortcut, isPrimaryMod, noModifiers } from "@/lib/platform";

export const ariaSearchShortcuts = `${ariaShortcut("F")} /`;

/** Ctrl+F и `/` ведут в поле поиска страницы. */
export function useSearchShortcut(ref: RefObject<HTMLInputElement | null>, enabled = true) {
	useEffect(() => {
		if (!enabled) return;
		const onKeyDown = (event: KeyboardEvent) => {
			const ctrlF = event.code === "KeyF" && isPrimaryMod(event);
			// По `event.code`: в русской раскладке на этой клавише точка.
			const slash =
				(event.code === "Slash" || event.code === "NumpadDivide") &&
				noModifiers(event) &&
				!event.shiftKey;
			if (!ctrlF && !slash) return;
			if (typingTarget(event.target) || overlayOpen() || !ref.current) return;
			event.preventDefault();
			ref.current.focus();
			ref.current.select();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [ref, enabled]);
}
