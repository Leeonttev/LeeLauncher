import { useSyncExternalStore } from "react";
import type { ContentType } from "@/lib/api";
import { instancePath, navigate } from "@/lib/router";

export const INSTANCE_TABS = ["content", "worlds", "screenshots", "log", "settings"] as const;
export type InstanceTab = (typeof INSTANCE_TABS)[number];

export type ContentFilter = "all" | ContentType;
export type ContentGroupKey = "updates" | ContentType;

/** Событие слева, которое раскрыли сами; `over` — самое важное на тот момент. */
export type OpenedEvent = { kind: string; over: string };

/** На время работы лаунчера, по сборкам. `logCopies` — чья копия открыта во вкладке «Лог» (id аккаунта). */
type PageState = {
	tabs: Record<string, InstanceTab>;
	filters: Record<string, ContentFilter>;
	collapsed: Record<string, ContentGroupKey[]>;
	opened: Record<string, OpenedEvent>;
	logCopies: Record<string, string>;
};

let state: PageState = { tabs: {}, filters: {}, collapsed: {}, opened: {}, logCopies: {} };
const listeners = new Set<() => void>();

function set(next: PageState) {
	state = next;
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useInstancePageState(): PageState {
	return useSyncExternalStore(subscribe, () => state);
}

export function setInstanceTab(id: string, tab: InstanceTab) {
	if (state.tabs[id] === tab) return;
	set({ ...state, tabs: { ...state.tabs, [id]: tab } });
}

export function setContentFilter(id: string, filter: ContentFilter) {
	if (state.filters[id] === filter) return;
	set({ ...state, filters: { ...state.filters, [id]: filter } });
}

export function toggleContentGroup(id: string, key: ContentGroupKey) {
	const old = state.collapsed[id] ?? [];
	const next = old.includes(key) ? old.filter((k) => k !== key) : [...old, key];
	set({ ...state, collapsed: { ...state.collapsed, [id]: next } });
}

export function openInstanceEvent(id: string, event: OpenedEvent) {
	set({ ...state, opened: { ...state.opened, [id]: event } });
}

export function setLogCopy(id: string, key: string) {
	if (state.logCopies[id] === key) return;
	set({ ...state, logCopies: { ...state.logCopies, [id]: key } });
}

/** Прокрутка разделов: никого не перерисовывает. */
const scrolls = new Map<string, number>();

export function savedScroll(id: string, tab: InstanceTab) {
	return scrolls.get(`${id}:${tab}`) ?? 0;
}

export function saveScroll(id: string, tab: InstanceTab, top: number) {
	scrolls.set(`${id}:${tab}`, top);
}

/** Вкладка «Лог» с выбранной копией. */
export function openInstanceLog(id: string, key: string) {
	setLogCopy(id, key);
	openInstancePage(id, "log");
}

export function openInstancePage(id: string, tab?: InstanceTab) {
	if (tab) setInstanceTab(id, tab);
	navigate(instancePath(id));
}
