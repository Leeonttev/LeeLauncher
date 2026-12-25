import { useSyncExternalStore } from "react";
import { toast } from "@/lib/toast";
import { accountsApi, type Account, type AccountsState } from "@/lib/api";
import { i18n } from "@/lib/i18n";
import { readStorage, writeStorage } from "@/lib/storage";

export type AccountsStore = AccountsState & {
	/** `error` показываем как «нет аккаунтов». */
	status: "idle" | "loading" | "ready" | "error";
};

let state: AccountsStore = { status: "idle", accounts: [], activeId: null };
const listeners = new Set<() => void>();

function emit() {
	for (const listener of listeners) listener();
}

/* Порядок аккаунтов задаёт пользователь; ядро его не хранит. Новые — в конец, удалённые убираются. */

const ORDER_KEY = "accounts-order";

function readOrder(): string[] {
	try {
		const parsed: unknown = JSON.parse(readStorage(ORDER_KEY) ?? "[]");
		return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
	} catch {
		return [];
	}
}

let order = readOrder();

/** Список ядра в порядке пользователя; порядок в хранилище подстраивается под состав. */
function ordered(accounts: Account[]): Account[] {
	const known = order.filter((id) => accounts.some((a) => a.id === id));
	const next = [...known, ...accounts.filter((a) => !known.includes(a.id)).map((a) => a.id)];
	if (next.join(" ") !== order.join(" ")) {
		order = next;
		writeStorage(ORDER_KEY, JSON.stringify(order));
	}
	return next.flatMap((id) => accounts.filter((a) => a.id === id));
}

/** Новый порядок целиком (перетаскивание). */
export function setAccountsOrder(ids: string[]) {
	order = ids;
	writeStorage(ORDER_KEY, JSON.stringify(order));
	state = { ...state, accounts: ordered(state.accounts) };
	emit();
}

/** Сдвиг на одно место; на краю — ничего. Возвращает, сдвинулся ли. */
export function moveAccount(id: string, step: -1 | 1): boolean {
	const ids = state.accounts.map((a) => a.id);
	const from = ids.indexOf(id);
	const to = from + step;
	if (from < 0 || to < 0 || to >= ids.length) return false;
	[ids[from], ids[to]] = [ids[to], ids[from]];
	setAccountsOrder(ids);
	return true;
}

/** Аккаунтам, у которых `needsRelogin` стал `true`, показываем тост. */
function apply(next: AccountsState) {
	const previous = state.status === "ready" ? new Map(state.accounts.map((a) => [a.id, a])) : null;
	state = { status: "ready", accounts: ordered(next.accounts), activeId: next.activeId };
	emit();
	if (!previous) return;
	for (const id of previous.keys()) if (!next.accounts.some((a) => a.id === id)) toast.clearOwner(id);
	for (const account of next.accounts) {
		const before = previous.get(account.id);
		if (account.needsRelogin && before && !before.needsRelogin) notifyNeedsRelogin(account);
		else if (!account.needsRelogin) toast.clear(`relogin:${account.id}`);
	}
}

function notifyNeedsRelogin(account: Account) {
	toast.warning(i18n.t("accounts.toast.needsRelogin", { username: account.username }), {
		key: `relogin:${account.id}`,
		sticky: true,
		action: {
			label: i18n.t("accounts.toast.needsReloginAction"),
			onClick: () => openReloginDialog(account),
		},
	});
}

let unlistenChanged: (() => void) | null = null;
let started = false;

export function initAccounts() {
	if (started) return;
	started = true;
	state = { ...state, status: "loading" };
	emit();
	void accountsApi
		.onChanged(apply)
		.then((unlisten) => {
			unlistenChanged = unlisten;
		})
		.catch((err: unknown) => console.error("Не удалось подписаться на accounts-changed", err));
	void reloadAccounts(true);
}

export async function reloadAccounts(initial = false) {
	try {
		apply(await accountsApi.list());
	} catch (err) {
		console.error("accounts_list", err);
		if (initial || state.status !== "ready") {
			state = { ...state, status: "error" };
			emit();
			toast.error(i18n.t("accounts.toast.loadFailed"));
		}
	}
}

/**
 * «Активного» аккаунта в интерфейсе нет. Ядро его хранит для команд без `accountId` (и Discord):
 * держим там последний запущенный аккаунт.
 */
async function syncActiveAccount(id: string) {
	if (state.activeId === id || !state.accounts.some((a) => a.id === id)) return;
	try {
		apply(await accountsApi.setActive(id));
	} catch (err) {
		console.warn("account_set_active", err);
	}
}

const LAST_ACCOUNT_KEY = "last-account";

/** Последний запущенный аккаунт (если он ещё есть). */
export function lastAccountId(store: AccountsState = state): string | null {
	const id = readStorage(LAST_ACCOUNT_KEY);
	return id && store.accounts.some((a) => a.id === id) ? id : null;
}

/** Игра запустилась с этого аккаунта. */
export function rememberLaunchAccount(id: string) {
	if (readStorage(LAST_ACCOUNT_KEY) !== id) writeStorage(LAST_ACCOUNT_KEY, id);
	void syncActiveAccount(id);
}

/** Единственный аккаунт: с ним «Играть» запускает сразу, без окна выбора. */
export function soleAccount(store: AccountsState): Account | null {
	return store.accounts.length === 1 ? store.accounts[0] : null;
}

export function applyAccountsState(next: AccountsState) {
	apply(next);
}

const loginListeners = new Set<(accountId: string) => void>();

/** Успешный вход любым путём: диалог, тост, меню, запуск игры. */
export function onAccountLogin(listener: (accountId: string) => void) {
	loginListeners.add(listener);
	return () => loginListeners.delete(listener);
}

/** Ответ команды — сразу в стор, не дожидаясь `accounts-changed`. */
export function applyAddedAccount(account: Account) {
	const exists = state.accounts.some((a) => a.id === account.id);
	// Ядро делает вошедший аккаунт активным, а у нас активный — последний запущенный: возвращаем прежний.
	const previous = state.activeId;
	const restore =
		previous && previous !== account.id && state.accounts.some((a) => a.id === previous)
			? previous
			: null;
	apply({
		accounts: exists
			? state.accounts.map((a) => (a.id === account.id ? account : a))
			: [...state.accounts, account],
		activeId: restore ?? account.id,
	});
	if (restore) void syncActiveAccount(restore);
	for (const listener of loginListeners) listener(account.id);
}

export function getAccounts(): AccountsStore {
	return state;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useAccounts(): AccountsStore {
	return useSyncExternalStore(subscribe, () => state);
}

/* Диалоги аккаунтов открываются из меню, с Главной и из тоста, поэтому состояние общее. */

export type AddDialogState = {
	open: boolean;
	/** `relogin` и `microsoft` пропускают выбор способа входа. */
	mode: "add" | "relogin" | "microsoft";
	account: Account | null;
	/** Меняется при каждом открытии: содержимое диалога начинается заново. */
	session: number;
};

export type RemoveDialogState = {
	open: boolean;
	account: Account | null;
	session: number;
};

export type AccountDialogs = {
	add: AddDialogState;
	remove: RemoveDialogState;
	returnFocus: HTMLElement | null;
};

let dialogs: AccountDialogs = {
	add: { open: false, mode: "add", account: null, session: 0 },
	remove: { open: false, account: null, session: 0 },
	returnFocus: null,
};
const dialogListeners = new Set<() => void>();

function setDialogs(next: AccountDialogs) {
	dialogs = next;
	for (const listener of dialogListeners) listener();
}

export const ACCOUNT_SWITCHER_ATTR = "data-account-switcher";

function focusTarget(from?: HTMLElement | null): HTMLElement | null {
	return from ?? document.querySelector<HTMLElement>(`[${ACCOUNT_SWITCHER_ATTR}]`);
}

export function openAddAccountDialog(returnFocus?: HTMLElement | null) {
	setDialogs({
		...dialogs,
		add: { open: true, mode: "add", account: null, session: dialogs.add.session + 1 },
		returnFocus: focusTarget(returnFocus),
	});
}

export function openMicrosoftLoginDialog(returnFocus?: HTMLElement | null) {
	setDialogs({
		...dialogs,
		add: {
			open: true,
			mode: "microsoft",
			account: null,
			session: dialogs.add.session + 1,
		},
		returnFocus: focusTarget(returnFocus),
	});
}

export function openReloginDialog(account: Account, returnFocus?: HTMLElement | null) {
	setDialogs({
		...dialogs,
		add: {
			open: true,
			mode: "relogin",
			account,
			session: dialogs.add.session + 1,
		},
		returnFocus: focusTarget(returnFocus),
	});
}

export function closeAddAccountDialog() {
	setDialogs({ ...dialogs, add: { ...dialogs.add, open: false } });
}

export function openRemoveAccountDialog(account: Account, returnFocus?: HTMLElement | null) {
	setDialogs({
		...dialogs,
		remove: { open: true, account, session: dialogs.remove.session + 1 },
		returnFocus: focusTarget(returnFocus),
	});
}

export function closeRemoveAccountDialog() {
	setDialogs({ ...dialogs, remove: { ...dialogs.remove, open: false } });
}

export function restoreDialogFocus(event: Event) {
	const target = dialogs.returnFocus;
	if (!target?.isConnected) return;
	event.preventDefault();
	target.focus();
}

function subscribeDialogs(listener: () => void) {
	dialogListeners.add(listener);
	return () => dialogListeners.delete(listener);
}

export const subscribeAccountDialogs = subscribeDialogs;

export function getAccountDialogs(): AccountDialogs {
	return dialogs;
}

export function useAccountDialogs(): AccountDialogs {
	return useSyncExternalStore(subscribeDialogs, () => dialogs);
}

import.meta.hot?.dispose(() => {
	unlistenChanged?.();
});
