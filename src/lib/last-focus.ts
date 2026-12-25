// Тост исчезает вместе со своей кнопкой: вернуть фокус на неё нельзя.
const LAYERS = "[role=menu],[role=listbox],[role=dialog],[role=alertdialog],[data-sonner-toaster]";

let last: HTMLElement | null = null;

// Меню к открытию окна уже закрыто, и фокус на body: помним, где он был до меню.
document.addEventListener("focusin", ({ target }) => {
	if (target instanceof HTMLElement && !target.closest(LAYERS)) last = target;
});

// Меню по правой кнопке: фокуса не было вовсе, берём первую кнопку того, на чём щёлкнули.
document.addEventListener("contextmenu", ({ target }) => {
	let node = target instanceof Element && !target.closest(LAYERS) ? target : null;
	while (node && node !== document.body) {
		const button = node.matches("button") ? node : node.querySelector("button");
		if (button instanceof HTMLElement) {
			last = button;
			return;
		}
		node = node.parentElement;
	}
});

/** Последний элемент с фокусом вне меню, окон и тостов. */
export function lastPageFocus(): HTMLElement | null {
	return last;
}
