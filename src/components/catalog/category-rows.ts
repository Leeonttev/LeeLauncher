import type { CategoryTag } from "@/lib/api";

function orderCategories(items: CategoryTag[]) {
	const rank = (tag: CategoryTag) => (tag.header === "categories" ? 0 : 1);
	return [...items].sort((a, b) => rank(a) - rank(b));
}

export type CategoryRow = { tag: CategoryTag; parent: CategoryTag | null };

export function categoryRows(items: CategoryTag[]): CategoryRow[] {
	const slugs = new Set(items.map((tag) => tag.slug));
	const roots = orderCategories(items.filter((tag) => !tag.parent || !slugs.has(tag.parent)));
	return roots.flatMap((root) => [
		{ tag: root, parent: null },
		...items.filter((tag) => tag.parent === root.slug).map((tag) => ({ tag, parent: root })),
	]);
}

/** По показанным названиям; у найденной подкатегории виден и родитель. */
export function findCategories(rows: CategoryRow[], query: string, labelOf: (slug: string) => string) {
	const text = query.trim().toLowerCase();
	if (!text) return rows;
	const found = rows.filter((row) => labelOf(row.tag.slug).toLowerCase().includes(text));
	const keep = new Set(found.flatMap((row) => [row.tag.slug, ...(row.parent ? [row.parent.slug] : [])]));
	return rows.filter((row) => keep.has(row.tag.slug));
}
