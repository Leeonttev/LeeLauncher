import { useCallback } from "react";
import { markImageBroken, useBrokenImages } from "@/lib/news";

/** Адрес картинки, пока есть надежда её показать. */
export function useNewsImage(url: string | null) {
	const broken = useBrokenImages();
	const fail = useCallback(() => {
		if (url) markImageBroken(url);
	}, [url]);
	return { src: url && !broken.has(url) ? url : null, fail };
}
