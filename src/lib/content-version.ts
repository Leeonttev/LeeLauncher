import { useSyncExternalStore } from "react";
import type { ContentItem, ContentVersion, Instance, VersionChannel } from "@/lib/api";
import { instanceLoaders } from "@/lib/catalog";
import { lastPageFocus } from "@/lib/last-focus";
import { LOADER_NAMES } from "@/lib/loaders";

type ContentVersionDialog = {
	open: boolean;
	session: number;
	instanceId: string | null;
	item: ContentItem | null;
	returnFocus: HTMLElement | null;
};

let state: ContentVersionDialog = {
	open: false,
	session: 0,
	instanceId: null,
	item: null,
	returnFocus: null,
};
const listeners = new Set<() => void>();

function set(next: ContentVersionDialog) {
	state = next;
	for (const listener of listeners) listener();
}

/** Окно «Другая версия» для установленного из каталога файла. */
export function openContentVersion(instanceId: string, item: ContentItem) {
	if (!item.project) return;
	set({ open: true, session: state.session + 1, instanceId, item, returnFocus: lastPageFocus() });
}

/** Содержимое остаётся до конца анимации закрытия. */
export function closeContentVersion() {
	if (state.open) set({ ...state, open: false });
}

export function restoreContentVersionFocus(event: Event) {
	if (!state.returnFocus?.isConnected) return;
	event.preventDefault();
	state.returnFocus.focus();
}

export function useContentVersionDialog(): ContentVersionDialog {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		() => state,
	);
}

/** «26.2 Fabric»; загрузчик важен только модам. */
export function targetName(instance: Instance, type: ContentItem["type"]): string {
	const loader =
		type === "mod" && instance.loader.kind !== "vanilla" ? LOADER_NAMES[instance.loader.kind] : null;
	return [instance.gameVersion, loader].filter(Boolean).join(" ");
}

type Compat = { gameVersions: string[]; loaders: string[] };

/** С чужим загрузчиком ядро версию не поставит; чужую версию игры человек вправе выбрать сам. */
export function fitsLoader(version: Compat, instance: Instance, type: ContentItem["type"]): boolean {
	if (type === "shader") return instance.loader.kind !== "vanilla";
	const wanted =
		type === "mod"
			? instanceLoaders(type, instance)
			: [type === "resourcepack" ? "minecraft" : "datapack"];
	return version.loaders.some((loader) => wanted.includes(loader));
}

export function fitsInstance(version: Compat, instance: Instance, type: ContentItem["type"]): boolean {
	return version.gameVersions.includes(instance.gameVersion) && fitsLoader(version, instance, type);
}

function newest(versions: ContentVersion[]): ContentVersion | null {
	return versions.reduce<ContentVersion | null>(
		(best, v) => (best && best.publishedAt >= v.publishedAt ? best : v),
		null,
	);
}

/** Новейшая стабильная; нет — новейшая из канала установленной, потом любая. */
export function pickVersion(
	versions: ContentVersion[],
	installed: VersionChannel | null,
): ContentVersion | null {
	const of = (channel: VersionChannel) => newest(versions.filter((v) => v.channel === channel));
	return of("release") ?? (installed && of(installed)) ?? newest(versions);
}
