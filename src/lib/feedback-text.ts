import type { TFunction } from "i18next";
import { en } from "@/locales/en";
import { ru } from "@/locales/ru";

type Base<K> = K extends `${infer Name}_${"one" | "few" | "many" | "other"}` ? Name : K;

export type FeedbackTextKey =
	| `feedback.${Base<Extract<keyof typeof ru.feedback, string>>}`
	| `common.${"back" | "cancel" | "close" | "copy" | "copied" | "retry"}`;

type Vars = { count?: number } & Record<string, string | number>;

/** Тексты формы: в окнах — из i18n, на экране ошибки — прямо из словарей. */
export type FeedbackText = (key: FeedbackTextKey, vars?: Vars) => string;

export function i18nText(t: TFunction): FeedbackText {
	return (key, vars) => t(key as "feedback.title", vars ?? {});
}

export function dictionaryText(): FeedbackText {
	const lang = document.documentElement.lang === "en" ? "en" : "ru";
	const dict = lang === "en" ? en : ru;
	return (key, vars = {}) => {
		const [section, name] = key.split(".") as ["feedback" | "common", string];
		const texts = dict[section] as Record<string, unknown>;
		const plural =
			vars.count === undefined
				? undefined
				: (texts[`${name}_${new Intl.PluralRules(lang).select(vars.count)}`] ??
					texts[`${name}_other`]);
		const text = String(texts[name] ?? plural ?? name);
		return text.replace(/\{(\w+)\}/g, (whole, variable: string) => String(vars[variable] ?? whole));
	};
}
