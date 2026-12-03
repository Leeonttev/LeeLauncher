import { createContext } from "react";

/** Слова поиска для подсветки совпадений в строках. Пусто — поиска нет. */
export const SettingsQueryContext = createContext<string[]>([]);

const LETTER = /[\p{L}\p{N}]/u;

/** Без регистра, «ё» = «е». Длина строки не меняется — индексы совпадений годятся для исходного текста. */
export function normalize(text: string): string {
	return text.toLowerCase().replace(/ё/g, "е");
}

/** Слова запроса; запрос короче двух знаков поиском не считается. */
export function queryWords(query: string): string[] {
	const trimmed = query.trim();
	if (trimmed.length < 2) return [];
	return normalize(trimmed)
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
}

function isWordStart(text: string, index: number) {
	return index === 0 || !LETTER.test(text[index - 1]);
}

/** Каждое слово запроса — начало какого-нибудь слова текста. */
export function matchesWords(texts: string[], words: string[]): boolean {
	if (!words.length) return false;
	const haystack = normalize(texts.join(" \n "));
	return words.every((word) => {
		let index = haystack.indexOf(word);
		while (index !== -1) {
			if (isWordStart(haystack, index)) return true;
			index = haystack.indexOf(word, index + 1);
		}
		return false;
	});
}

/** Куски текста для подсветки: `[начало, конец)` по возрастанию, без пересечений. */
export function highlightRanges(text: string, words: string[]): [number, number][] {
	if (!words.length) return [];
	const lower = normalize(text);
	const ranges: [number, number][] = [];
	for (const word of words) {
		let index = lower.indexOf(word);
		while (index !== -1) {
			if (isWordStart(lower, index)) ranges.push([index, index + word.length]);
			index = lower.indexOf(word, index + 1);
		}
	}
	ranges.sort((a, b) => a[0] - b[0]);
	const merged: [number, number][] = [];
	for (const range of ranges) {
		const last = merged.at(-1);
		if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
		else merged.push([...range]);
	}
	return merged;
}
