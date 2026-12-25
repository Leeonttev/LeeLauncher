import type { PointerEvent } from "react";

/** Полный текст в подсказке — только если на экране он обрезан. */
export function titleIfTruncated(event: PointerEvent<HTMLElement>) {
	const node = event.currentTarget;
	const cut = node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1;
	if (cut) node.title = node.textContent;
	else node.removeAttribute("title");
}
