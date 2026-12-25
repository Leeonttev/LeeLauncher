import { useSyncExternalStore } from "react";

/** Ступени стартовых экранов: до 1099, 1100–1599, от 1600. В классах — `min-[1100px]:` и `min-[1600px]:`. */
export type ScreenSize = "s" | "m" | "l";

function read(): ScreenSize {
	return window.innerWidth >= 1600 ? "l" : window.innerWidth >= 1100 ? "m" : "s";
}

function subscribe(listener: () => void) {
	window.addEventListener("resize", listener);
	return () => window.removeEventListener("resize", listener);
}

export function useScreenSize(): ScreenSize {
	return useSyncExternalStore(subscribe, read);
}
