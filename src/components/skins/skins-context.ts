import type { Account } from "@/lib/api";
import type { SkinsStore, StageView } from "@/lib/skins";

/** Состояние аккаунта страницы для примерки и ячеек. */
export type SkinsCtx = {
	store: SkinsStore;
	account: Account;
	needsRelogin: boolean;
	view: StageView;
};

/** Пока идёт первый запрос профиля, менять и снимать скин рано. */
export function isFirstProfileLoad(store: SkinsStore, accountId: string) {
	const state = store.profiles[accountId];
	return !state || state.status === "loading";
}

/** Надеть с ячейки можно, только когда ничего не мешает и главной кнопке. */
export function wearableAccount({ store, account, needsRelogin }: SkinsCtx): Account | null {
	if (needsRelogin) return null;
	if (store.applying[account.id] || store.resetting[account.id] || store.waits[account.id]) return null;
	return isFirstProfileLoad(store, account.id) ? null : account;
}
