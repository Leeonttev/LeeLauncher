import { useEffect, useLayoutEffect, useRef } from "react";
import { overlayOpen, typingTarget } from "@/hooks/use-create-shortcut";
import { isAltArrow, isBackShortcut, isForwardShortcut, isMac } from "@/lib/platform";

const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

/** «Назад» мастера: Alt+← и боковая кнопка мыши. Свой «назад» WebView2 при этом выключен. */
export function useStepBack(onBack: () => void) {
	const callback = useRef(onBack);
	useLayoutEffect(() => {
		callback.current = onBack;
	});
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const back = isBackShortcut(event) || event.key === "BrowserBack";
			if (!back && !isForwardShortcut(event) && event.key !== "BrowserForward") return;
			// В поле на Mac Option+стрелка — переход по словам.
			if (isMac && isAltArrow(event) && typingTarget(event.target)) return;
			event.preventDefault();
			// Radix ходит по плиткам стрелками и с Alt.
			event.stopPropagation();
			if (back && !event.repeat && !overlayOpen()) callback.current();
		};
		const onMouse = (event: MouseEvent) => {
			if (event.button !== MOUSE_BACK && event.button !== MOUSE_FORWARD) return;
			event.preventDefault();
			if (event.type === "mouseup" && event.button === MOUSE_BACK && !overlayOpen()) callback.current();
		};
		const mouseEvents = ["mousedown", "auxclick", "mouseup"] as const;
		window.addEventListener("keydown", onKeyDown, true);
		for (const name of mouseEvents) window.addEventListener(name, onMouse, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			for (const name of mouseEvents) window.removeEventListener(name, onMouse, true);
		};
	}, []);
}
