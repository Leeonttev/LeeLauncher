import { useEffect, useSyncExternalStore } from "react";
import { accountsApi, skinsApi, type AccountHead } from "@/lib/api";
import { cachedSkinHead, skinHead } from "@/lib/skin-texture";
import { getWornSkins, subscribeWornSkins } from "@/lib/skins";

/** `url: null` — ещё ждём (`waiting`) или головы нет. Картинка 8×8, размер задаёт место. */
type HeadView = { url: string | null; waiting: boolean };

const WAITING: HeadView = { url: null, waiting: true };
const NONE: HeadView = { url: null, waiting: false };
/** Дольше скелетон не показываем: поздняя голова встанет на место значка. */
const WAIT_MS = 3000;
/** По возврату в окно ядро повторяет неудавшиеся запросы: спрашиваем не чаще. */
const AGAIN_MS = 60_000;

const views = new Map<string, HeadView>();
const core = new Map<string, AccountHead>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Номер последнего события по аккаунту: ответ, запрошенный раньше, его не перетирает. */
const eventSeqs = new Map<string, number>();
let seq = 0;
let askedAt = 0;
let started = false;
const unlisteners: Array<() => void> = [];
const listeners = new Set<() => void>();

function emit() {
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function put(id: string, view: HeadView) {
	const current = views.get(id);
	if (current?.url === view.url && current.waiting === view.waiting) return;
	views.set(id, view);
	emit();
}

/** Текущий скин аккаунта Microsoft важнее: после смены он известен раньше ответа ядра. */
function sourceOf(id: string): { key: string; texture: string } | null {
	const worn = getWornSkins()[id];
	if (worn?.texture) return { key: worn.key, texture: worn.texture };
	const head = core.get(id);
	return head?.key && head.texture ? { key: head.key, texture: head.texture } : null;
}

/** Прежняя голова остаётся, пока новая не нарисована. */
function resolve(id: string) {
	const source = sourceOf(id);
	if (source) {
		const known = cachedSkinHead(source.key);
		if (known) {
			put(id, { url: known, waiting: false });
			return;
		}
		skinHead(source.key, source.texture).then(
			(url) => {
				if (sourceOf(id)?.key === source.key) put(id, { url, waiting: false });
			},
			(err: unknown) => {
				console.error("Не удалось нарисовать голову из скина", err);
				if (!views.get(id)?.url) put(id, NONE);
			},
		);
		return;
	}
	const state = core.get(id)?.state;
	if (state && state !== "loading" && !views.get(id)?.url) put(id, NONE);
}

async function load() {
	const asked = ++seq;
	askedAt = Date.now();
	try {
		for (const head of await accountsApi.heads()) {
			if ((eventSeqs.get(head.accountId) ?? 0) > asked) continue;
			core.set(head.accountId, head);
			resolve(head.accountId);
		}
	} catch (err) {
		console.error("account_heads", err);
	}
}

function listen(subscription: Promise<() => void>) {
	return subscription
		.then((unlisten) => void unlisteners.push(unlisten))
		.catch((err: unknown) => console.error("Не удалось подписаться на головы", err));
}

/** Вызывать до первого показа окна; повторные вызовы ничего не делают. */
export function initHeads() {
	if (started) return;
	started = true;
	let worn = getWornSkins();
	unlisteners.push(
		subscribeWornSkins(() => {
			const next = getWornSkins();
			if (next === worn) return;
			const ids = new Set([...Object.keys(worn), ...Object.keys(next)]);
			worn = next;
			for (const id of ids) resolve(id);
		}),
	);
	const events = listen(
		accountsApi.onHeadsChanged((heads) => {
			for (const head of heads) {
				eventSeqs.set(head.accountId, ++seq);
				core.set(head.accountId, head);
				resolve(head.accountId);
			}
		}),
	);
	void listen(accountsApi.onChanged(() => void load()));
	void listen(skinsApi.onChanged(() => void load()));
	const again = () => void load();
	const onFocus = () => {
		if (Date.now() - askedAt >= AGAIN_MS) again();
	};
	window.addEventListener("online", again);
	window.addEventListener("focus", onFocus);
	unlisteners.push(() => {
		window.removeEventListener("online", again);
		window.removeEventListener("focus", onFocus);
	});
	void events.then(load);
}

/** Скелетон — только пока голову ждут впервые. */
function expect(id: string) {
	if (views.has(id) || timers.has(id)) return;
	timers.set(
		id,
		setTimeout(() => {
			if (!views.has(id)) put(id, NONE);
		}, WAIT_MS),
	);
}

/** Голова аккаунта одна на все места и размеры. */
export function useHead(accountId: string): HeadView {
	useEffect(() => {
		initHeads();
		expect(accountId);
	}, [accountId]);
	return useSyncExternalStore(subscribe, () => views.get(accountId) ?? WAITING);
}

if (import.meta.hot)
	import.meta.hot.dispose(() => {
		for (const unlisten of unlisteners) unlisten();
		for (const timer of timers.values()) clearTimeout(timer);
	});
