import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { changeCount, parseNotes } from "@/lib/changelog";
import { localizedNotes } from "@/lib/updates";

/** Короткий список — один столбец и пара блоков уже. */
const SHORT_ITEMS = 7;
/** У текста без групп пунктов не посчитать. */
const SHORT_CHARS = 400;

export function useUpdateNotes(notes: string | null) {
	const { i18n } = useTranslation();
	const language = i18n.language;
	return useMemo(() => {
		const text = localizedNotes(notes, language)?.trim();
		if (!text) return null;
		const parsed = parseNotes(text, language);
		const grouped = parsed.groups.some((group) => group.title);
		return {
			text,
			parsed: grouped ? parsed : null,
			short: grouped ? changeCount(parsed) <= SHORT_ITEMS : text.length <= SHORT_CHARS,
		};
	}, [notes, language]);
}

export type UpdateNotesData = NonNullable<ReturnType<typeof useUpdateNotes>>;
