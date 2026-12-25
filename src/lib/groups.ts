import { useSyncExternalStore } from "react";
import type { Instance } from "@/lib/api";
import { errorText, type AppError } from "@/lib/errors";
import { i18n } from "@/lib/i18n";
import { readStorage, writeStorage } from "@/lib/storage";

/** Группа — подпись `Instance.group`: отдельного списка нет, пустых групп не бывает. */

export const GROUP_NAME_MAX = 32;

/** Как в ядре. */
export function normalizeGroupName(value: string): string {
	return value.trim().replace(/\s+/g, " ");
}

/** В символах, не в единицах UTF-16 — как считает ядро. */
export function groupNameLength(value: string): number {
	return [...value].length;
}

/** `""` — «Без группы». */
export function groupKey(name: string | null): string {
	return name ? normalizeGroupName(name).toLocaleLowerCase() : "";
}

export function listGroups(instances: Instance[], lang: string): string[] {
	const byKey = new Map<string, string>();
	for (const instance of instances) {
		if (!instance.group) continue;
		const key = groupKey(instance.group);
		if (!byKey.has(key)) byKey.set(key, instance.group);
	}
	const collator = new Intl.Collator(lang, { sensitivity: "base", numeric: true });
	return [...byKey.values()].sort(collator.compare);
}

/** Совпала без учёта регистра — берём написание существующей. */
export function findGroup(instances: Instance[], name: string): string | null {
	const key = groupKey(name);
	if (!key) return null;
	return instances.find((i) => i.group && groupKey(i.group) === key)?.group ?? null;
}

export function groupErrorText(error: AppError): string {
	if (error.code === "invalid_name" && error.details === "group") return i18n.t("groups.invalidName");
	return errorText(error);
}

/* Папка, открытая на странице «Сборки» */

/** `null` — все сборки, `none` — без папки. */
export type FolderPick = `g:${string}` | "none" | null;

const FOLDER_KEY = "instances-folder";
writeStorage("instances-collapsed", null);

function loadPick(): FolderPick {
	const value = readStorage(FOLDER_KEY);
	return value === "none" || value?.startsWith("g:") ? (value as FolderPick) : null;
}

export function folderPick(group: string | null): Exclude<FolderPick, null> {
	const key = groupKey(group);
	return key ? `g:${key}` : "none";
}

export function inFolder(instance: Instance, pick: FolderPick): boolean {
	return pick === null || folderPick(instance.group) === pick;
}

export type GroupsUi = {
	selected: FolderPick;
	/** Подсветка папки, в которую перенесли сборку. */
	flash: FolderPick;
};

let ui: GroupsUi = { selected: loadPick(), flash: null };
const uiListeners = new Set<() => void>();
let flashTimer: number | undefined;

function setUi(next: Partial<GroupsUi>) {
	ui = { ...ui, ...next };
	for (const listener of uiListeners) listener();
}

export function selectFolder(selected: FolderPick) {
	if (ui.selected === selected) return;
	setUi({ selected });
	writeStorage(FOLDER_KEY, selected);
}

/** Пока идёт переименование, папки со старым или новым именем может ещё не быть. */
let renaming = 0;

/** Выбор переезжает сразу: ядро шлёт `instances-changed` раньше ответа команды. `ok = false` — вернуть как было. */
export function beginGroupRename(from: string, to: string): (ok: boolean) => void {
	const before = folderPick(from);
	const after = folderPick(to);
	const moves = ui.selected === before;
	renaming++;
	if (moves) selectFolder(after);
	let done = false;
	return (ok) => {
		if (done) return;
		done = true;
		renaming--;
		if (!ok && moves && ui.selected === after) selectFolder(before);
	};
}

/** Папки не стало — показываем все сборки. */
export function checkSelectedFolder(instances: Instance[]) {
	const { selected } = ui;
	if (renaming > 0 || selected === null) return;
	const exists =
		selected === "none"
			? instances.some((i) => i.group)
			: instances.some((i) => folderPick(i.group) === selected);
	if (!exists) selectFolder(null);
}

export function flashFolder(pick: FolderPick) {
	clearTimeout(flashTimer);
	setUi({ flash: pick });
	flashTimer = window.setTimeout(() => setUi({ flash: null }), 600);
}

function subscribeUi(listener: () => void) {
	uiListeners.add(listener);
	return () => uiListeners.delete(listener);
}

export function useGroupsUi(): GroupsUi {
	return useSyncExternalStore(subscribeUi, () => ui);
}

export function getGroupsUi(): GroupsUi {
	return ui;
}

/** Регистрирует страница «Сборки»; `null` — страница не открыта. */
let visibilityProbe: ((instance: Instance) => boolean) | null = null;

export function setGroupVisibilityProbe(probe: ((instance: Instance) => boolean) | null) {
	visibilityProbe = probe;
}

export function getGroupVisibilityProbe() {
	return visibilityProbe;
}

/* Диалоги групп */

export type GroupDialogKind = "new" | "rename" | "delete";

export type GroupDialogs = {
	open: boolean;
	kind: GroupDialogKind | null;
	instanceId: string | null;
	group: string | null;
	/** Меняется при каждом открытии: содержимое диалога начинается заново. */
	session: number;
	returnFocus: HTMLElement | null;
};

let dialogs: GroupDialogs = {
	open: false,
	kind: null,
	instanceId: null,
	group: null,
	session: 0,
	returnFocus: null,
};
const dialogListeners = new Set<() => void>();

function setDialogs(next: GroupDialogs) {
	dialogs = next;
	for (const listener of dialogListeners) listener();
}

export function openGroupDialog(
	kind: GroupDialogKind,
	options: { instanceId?: string; group?: string; returnFocus?: HTMLElement | null },
) {
	setDialogs({
		open: true,
		kind,
		instanceId: options.instanceId ?? null,
		group: options.group ?? null,
		session: dialogs.session + 1,
		returnFocus: options.returnFocus ?? (document.activeElement as HTMLElement | null),
	});
}

export function closeGroupDialog() {
	setDialogs({ ...dialogs, open: false });
}

export function restoreGroupDialogFocus(event: Event) {
	const { returnFocus } = dialogs;
	// Переименованной или удалённой папки уже нет — фокус на открытую.
	const target = returnFocus?.isConnected
		? returnFocus
		: document.querySelector<HTMLElement>('[data-folder][aria-checked="true"]');
	if (!target) return;
	event.preventDefault();
	target.focus();
}

function subscribeDialogs(listener: () => void) {
	dialogListeners.add(listener);
	return () => dialogListeners.delete(listener);
}

export function useGroupDialogs(): GroupDialogs {
	return useSyncExternalStore(subscribeDialogs, () => dialogs);
}
