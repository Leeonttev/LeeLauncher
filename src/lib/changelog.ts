import source from "../../CHANGELOG.md?raw";
import { localizedNotes } from "@/lib/updates";

export type ChangelogEntry = {
	version: string;
	/** `ГГГГ-ММ-ДД` из заголовка `## X.Y.Z — ГГГГ-ММ-ДД`; у старых разделов без даты — `null`. */
	date: string | null;
	/** Текст раздела целиком, с блоками `<!-- ru -->` и `<!-- en -->`. */
	notes: string;
};

export type ChangeGroupKind = "new" | "improved" | "fixed";

export type ChangeGroup = {
	/** Известная группа — своя иконка и перевод заголовка; `null` — заголовок как написан или его нет. */
	kind: ChangeGroupKind | null;
	title: string | null;
	items: string[];
};

export type ParsedNotes = {
	/** Первый абзац не-списком — главное в версии. */
	lead: string | null;
	groups: ChangeGroup[];
};

const HEADING =
	/^##[ \t]+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:[ \t]+[—–-][ \t]+(\d{4}-\d{2}-\d{2}))?[ \t]*$/;

const GROUP_KINDS: Record<string, ChangeGroupKind> = {
	новое: "new",
	new: "new",
	улучшено: "improved",
	improved: "improved",
	исправлено: "fixed",
	fixed: "fixed",
};

/**
 * Разделы `## X.Y.Z` (или `## X.Y.Z — ГГГГ-ММ-ДД`) от новых к старым. Текст до первого раздела
 * и заголовки другого вида (`## Прочее`) — часть предыдущего раздела или пропускаются.
 *
 * - `"# Что нового\n\n## 0.2.0 — 2026-11-25\n- a\n## 0.1.0\n- b"` → `[0.2.0 (2026-11-25): "- a", 0.1.0: "- b"]`
 * - `"## 0.1.0\n\n## 0.1.1\n- c"` → пустой раздел пропущен: `[0.1.1: "- c"]`
 * - `"## 1.0.0-beta.1\n- d\n## 0.10.0\n- e"` → `[1.0.0-beta.1, 0.10.0]` (числа, не строки)
 */
export function parseChangelog(text: string): ChangelogEntry[] {
	const entries: ChangelogEntry[] = [];
	let version: string | null = null;
	let date: string | null = null;
	let lines: string[] = [];
	const flush = () => {
		const notes = lines.join("\n").trim();
		if (version && notes) entries.push({ version, date, notes });
	};
	for (const line of text.split(/\r?\n/)) {
		const match = HEADING.exec(line);
		if (match) {
			flush();
			version = match[1];
			date = match[2] ?? null;
			lines = [];
		} else if (version) lines.push(line);
	}
	flush();
	return entries.sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * Блок языка: главная фраза (первый абзац не-списком) и группы `### Новое|Улучшено|Исправлено`.
 * Без групп — одна группа без заголовка. Строки-продолжения пункта склеиваются с ним.
 *
 * - `"Главное\n\n### Новое\n- a\n  дальше\n### Fixed\n- b"` → lead «Главное», `[new: «a дальше»], [fixed: «b»]`
 * - `"- a\n- b"` → без lead, `[null: «a», «b»]`
 */
export function parseNotes(notes: string, lang: string): ParsedNotes {
	const text = localizedNotes(notes, lang) ?? "";
	let lead: string | null = null;
	let leadOpen = false;
	const groups: ChangeGroup[] = [];
	let group: ChangeGroup | null = null;
	let item: number | null = null;

	const ensureGroup = () => {
		if (!group) {
			group = { kind: null, title: null, items: [] };
			groups.push(group);
		}
		return group;
	};

	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || /^<!--.*-->$/.test(line)) {
			leadOpen = false;
			if (!line) item = null;
			continue;
		}
		const heading = /^#{3,}\s+(.+)$/.exec(line);
		if (heading) {
			const title = heading[1].trim();
			group = { kind: GROUP_KINDS[title.toLowerCase()] ?? null, title, items: [] };
			groups.push(group);
			item = null;
			leadOpen = false;
			continue;
		}
		const bullet = /^[-*+]\s+(.*)$/.exec(line);
		if (bullet) {
			const target = ensureGroup();
			target.items.push(bullet[1].trim());
			item = target.items.length - 1;
			leadOpen = false;
			continue;
		}
		const current = group as ChangeGroup | null;
		if (item !== null && current) {
			current.items[item] = `${current.items[item]} ${line}`;
		} else if (!groups.length && (lead === null || leadOpen)) {
			lead = lead === null ? line : `${lead} ${line}`;
			leadOpen = true;
		} else {
			// Абзац среди пунктов — отдельный пункт, чтобы текст не пропал.
			const target = ensureGroup();
			target.items.push(line);
			item = target.items.length - 1;
		}
	}

	return { lead, groups: groups.filter((entry) => entry.items.length > 0) };
}

/** Число пунктов во всех группах. */
export function changeCount(parsed: ParsedNotes): number {
	return parsed.groups.reduce((sum, group) => sum + group.items.length, 0);
}

/** `ГГГГ-ММ-ДД` как местная дата: `new Date("2026-12-03")` — это UTC и западнее Гринвича дало бы 2 декабря. */
export function changelogDate(date: string | null): Date | null {
	if (!date) return null;
	const [y, m, d] = date.split("-").map((part) => Number.parseInt(part, 10));
	const value = new Date(y, m - 1, d);
	return Number.isNaN(value.getTime()) ? null : value;
}

/** Семантические версии: `0.10.0 > 0.9.0`, `1.0.0-beta < 1.0.0`. */
export function compareVersions(a: string, b: string): number {
	const [coreA, preA] = splitVersion(a);
	const [coreB, preB] = splitVersion(b);
	for (let i = 0; i < 3; i++) {
		const diff = (coreA[i] ?? 0) - (coreB[i] ?? 0);
		if (diff) return diff;
	}
	if (preA === preB) return 0;
	if (!preA) return 1;
	if (!preB) return -1;
	return preA.localeCompare(preB, "en", { numeric: true });
}

function splitVersion(version: string): [number[], string] {
	const [core, ...pre] = version.replace(/^v/, "").split("-");
	return [core.split(".").map((part) => Number.parseInt(part, 10) || 0), pre.join("-")];
}

const all = parseChangelog(source);

/** Версии не новее `current`; без известной версии — все. */
export function changelogUpTo(current: string | null): ChangelogEntry[] {
	if (!current) return all;
	return all.filter((entry) => compareVersions(entry.version, current) <= 0);
}
