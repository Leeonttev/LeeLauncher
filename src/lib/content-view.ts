import {
	external,
	type ContentItem,
	type ContentSource,
	type Instance,
	type InstanceSubfolder,
} from "@/lib/api";
import { openProject, SOURCE_NAMES } from "@/lib/catalog";
import { shortVersion } from "@/lib/content";
import { formatBytes } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { openInstanceFolder, statusOf, useInstances } from "@/lib/instances";
import { toast } from "@/lib/toast";

/** Почему установленное сейчас нельзя менять. */
export type ContentLock = "running" | "installing" | null;

export function useContentLock(instance: Instance): ContentLock {
	const status = statusOf(instance, useInstances());
	if (status === "running" || status === "launching") return "running";
	return status === "queued" || status === "installing" ? "installing" : null;
}

export function lockText(lock: ContentLock): string | null {
	if (!lock) return null;
	return lock === "running" ? i18n.t("content.gameRunning") : i18n.t("catalog.install.waitInstance");
}

export function itemName(item: ContentItem) {
	return item.project?.title ?? item.file;
}

export function itemKey(item: ContentItem) {
	return `${item.type}:${item.world ?? ""}:${item.file}`;
}

function itemFolder(item: ContentItem): InstanceSubfolder {
	switch (item.type) {
		case "mod":
			return "mods";
		case "resourcepack":
			return "resourcepacks";
		case "shader":
			return "shaderpacks";
		default:
			return item.world ? `saves/${item.world}/datapacks` : "datapacks";
	}
}

export function showInFolder(instanceId: string, item: ContentItem) {
	const file = item.enabled ? item.file : `${item.file}.disabled`;
	void openInstanceFolder(instanceId, itemFolder(item), file);
}

export function openSite(url: string) {
	external.open(url).catch((err: unknown) => {
		console.error("open-url", err);
		toast.error(i18n.t("common.openLinkFailed"));
	});
}

/** Страница проекта; источник выключен — его сайт, проекта нет — файл в папке. */
export function openItem(instanceId: string, item: ContentItem, sourceEnabled: boolean) {
	const { project } = item;
	if (project && sourceEnabled) openProject({ source: project.source, id: project.id }, item.type);
	else if (project?.url) openSite(project.url);
	else showInFolder(instanceId, item);
}

/** У файлов из остальных источников источник пишется в плитке. */
export function majoritySource(items: ContentItem[]): ContentSource | null {
	const counts = new Map<ContentSource, number>();
	for (const item of items)
		if (item.project) counts.set(item.project.source, (counts.get(item.project.source) ?? 0) + 1);
	let best: ContentSource | null = null;
	for (const [source, count] of counts) if (!best || count > (counts.get(best) ?? 0)) best = source;
	return best;
}

export function updateVia({ project, update }: ContentItem): string | null {
	if (!project || !update?.via) return null;
	return i18n.t("content.updateViaHint", {
		via: SOURCE_NAMES[update.via],
		source: SOURCE_NAMES[project.source],
	});
}

export function updateHint(item: ContentItem): string {
	const { update } = item;
	if (!update) return "";
	const text = i18n.t(update.siteOnly ? "content.updateSiteOnly" : "content.updateTo", {
		version: update.number,
	});
	return [text, updateVia(item)].filter(Boolean).join(". ");
}

/** Что стоит в плитке второй строкой, кроме версии. */
export function itemNotes(item: ContentItem, instance: Instance, majority: ContentSource | null): string[] {
	const { project } = item;
	const fromPack = Boolean(instance.modpack);
	const notes: string[] = [];
	if (!project)
		notes.push(fromPack && item.fromModpack ? formatBytes(item.size) : i18n.t("content.manual"));
	else if (majority && project.source !== majority) notes.push(SOURCE_NAMES[project.source]);
	if (item.world) notes.push(i18n.t("content.inWorld", { world: item.world }));
	if (project && fromPack && !item.fromModpack) notes.push(i18n.t("modpack.addedByYou"));
	return notes;
}

/** Полные сведения — подсказкой. */
export function itemHint(item: ContentItem): string {
	const { project } = item;
	return [
		project?.author,
		project?.versionNumber,
		item.file,
		`${project ? SOURCE_NAMES[project.source] : i18n.t("content.source.file")} · ${formatBytes(item.size)}`,
		updateVia(item),
	]
		.filter(Boolean)
		.join("\n");
}

export function itemVersion(item: ContentItem, game: string): string | null {
	return item.project ? shortVersion(item.project.versionNumber, game) : null;
}
