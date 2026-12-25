import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";

export type MainSize = { width: number; height: number };

function sizeOf(main: HTMLElement): MainSize {
	const { width, height } = main.getBoundingClientRect();
	return { width: Math.floor(width), height: Math.floor(height) };
}

/** Размер холста страницы, известен до первого кадра. `ref` — на любом элементе внутри него. */
export function useMainSize() {
	const [size, setSize] = useState<MainSize | null>(null);
	const observerRef = useRef<ResizeObserver | null>(null);
	const ref = useCallback((node: HTMLElement | null) => {
		observerRef.current?.disconnect();
		observerRef.current = null;
		const main = node?.closest("main");
		if (!main) return;
		const update = () =>
			setSize((old) => {
				const next = sizeOf(main);
				return old?.width === next.width && old.height === next.height ? old : next;
			});
		update();
		// Сразу, а не со следующего кадра: иначе раскладка отставала бы от окна.
		const observer = new ResizeObserver(() => flushSync(update));
		observer.observe(main);
		observerRef.current = observer;
	}, []);
	return [ref, size] as const;
}
