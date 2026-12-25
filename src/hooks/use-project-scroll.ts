import { useLayoutEffect, type RefObject } from "react";
import { savedProjectScroll, saveProjectScroll, type ProjectTab } from "@/lib/catalog";

/** Столько ждём картинки описания, если человек ничего не делает. */
const RESTORE_LIMIT = 5000;
const USER_EVENTS = ["wheel", "pointerdown", "touchstart", "keydown"] as const;

/** Держит прокрутку на `top`, пока содержимое дорастает; действие человека отменяет. */
function restore(node: HTMLElement, top: number, onDone: () => void) {
	const apply = () => {
		node.scrollTop = top;
	};
	const sizes = new ResizeObserver(apply);
	const observe = () => {
		for (const child of node.children) sizes.observe(child);
	};
	const children = new MutationObserver(() => {
		observe();
		apply();
	});
	const stop = () => {
		clearTimeout(timer);
		sizes.disconnect();
		children.disconnect();
		for (const event of USER_EVENTS) window.removeEventListener(event, stop, true);
		onDone();
	};
	const timer = setTimeout(stop, RESTORE_LIMIT);
	for (const event of USER_EVENTS) window.addEventListener(event, stop, { capture: true, passive: true });
	apply();
	observe();
	children.observe(node, { childList: true });
	return stop;
}

/** Раздел проекта открывается там, где его оставили. */
export function useProjectScroll(
	ref: RefObject<HTMLElement | null>,
	id: string,
	tab: ProjectTab,
	ready = true,
) {
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node || !ready) return;
		const top = savedProjectScroll(id, tab);
		let restoring = top > 0;
		const stop = restoring
			? restore(node, top, () => {
					restoring = false;
				})
			: undefined;
		const save = () => {
			if (!restoring) saveProjectScroll(id, tab, node.scrollTop);
		};
		node.addEventListener("scroll", save, { passive: true });
		return () => {
			node.removeEventListener("scroll", save);
			stop?.();
		};
	}, [ref, id, tab, ready]);
}
