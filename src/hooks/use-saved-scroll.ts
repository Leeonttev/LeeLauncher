import { useLayoutEffect, type RefObject } from "react";
import { savedScroll, saveScroll, type InstanceTab } from "@/lib/instance-page";

/** Раздел сборки открывается там, где его оставили. */
export function useSavedScroll(
	ref: RefObject<HTMLElement | null>,
	id: string,
	tab: InstanceTab,
	ready: boolean,
) {
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node || !ready) return;
		node.scrollTop = savedScroll(id, tab);
		const save = () => saveScroll(id, tab, node.scrollTop);
		node.addEventListener("scroll", save, { passive: true });
		return () => node.removeEventListener("scroll", save);
	}, [ref, id, tab, ready]);
}
