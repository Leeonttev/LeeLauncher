import { useEffect } from "react";
import { typingTarget } from "@/hooks/use-create-shortcut";
import { isAltArrow, isBackShortcut, isForwardShortcut, isMac } from "@/lib/platform";
import { goBack, goForward } from "@/lib/router";

const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

/** Открыт диалог, меню, поповер или список: сочетания истории молчат. */
function overlayOpen() {
	return Boolean(
		document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'),
	);
}

function direction(event: KeyboardEvent): "back" | "forward" | null {
	if (event.code === "BrowserBack" || event.key === "BrowserBack") return "back";
	if (event.code === "BrowserForward" || event.key === "BrowserForward") return "forward";
	if (isBackShortcut(event)) return "back";
	if (isForwardShortcut(event)) return "forward";
	return null;
}

function step(to: "back" | "forward") {
	if (to === "back") goBack();
	else goForward();
}

/** «Назад»/«Вперёд» с клавиатуры и боковыми кнопками мыши — на всё окно. */
export function useHistoryNavigation() {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const to = direction(event);
			if (!to) return;
			// В поле на Mac Option+стрелка — переход по словам.
			if (isMac && isAltArrow(event) && typingTarget(event.target)) return;
			// Элемент уже забрал сочетание (ползунок Radix двигается стрелками и с Alt).
			const handled = event.defaultPrevented;
			// WebView2 по Alt+← и BrowserBack делает свой «назад».
			event.preventDefault();
			if (handled || event.repeat || overlayOpen()) return;
			step(to);
		};
		// Radix закрывает меню уже на pointerdown боковой кнопкой: слой смотрим при нажатии,
		// до его слушателя на document, иначе закрытие и шаг истории случатся одним жестом.
		const pressed = new Map<number, boolean>();
		const isSide = (button: number) => button === MOUSE_BACK || button === MOUSE_FORWARD;
		const onPointerDown = (event: PointerEvent) => {
			if (event.pointerType === "mouse" && isSide(event.button)) {
				pressed.set(event.button, overlayOpen());
			}
		};
		// Chromium листает свою историю на mouseup, если его не отменить.
		const onMouseDown = (event: MouseEvent) => {
			if (!isSide(event.button)) return;
			event.preventDefault();
			// Без pointerdown (кнопку нажали, держа другую) — смотрим хотя бы сейчас.
			if (!pressed.has(event.button)) pressed.set(event.button, overlayOpen());
		};
		const swallow = (event: MouseEvent) => {
			if (isSide(event.button)) event.preventDefault();
		};
		const onMouseUp = (event: MouseEvent) => {
			if (!isSide(event.button)) return;
			event.preventDefault();
			const blocked = pressed.get(event.button) ?? false;
			pressed.delete(event.button);
			if (blocked || overlayOpen()) return;
			step(event.button === MOUSE_BACK ? "back" : "forward");
		};
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("mousedown", onMouseDown, true);
		window.addEventListener("auxclick", swallow, true);
		window.addEventListener("mouseup", onMouseUp, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("mousedown", onMouseDown, true);
			window.removeEventListener("auxclick", swallow, true);
			window.removeEventListener("mouseup", onMouseUp, true);
		};
	}, []);
}
