import { useAccounts } from "@/lib/accounts";
import type { GameAccountInfo, Instance } from "@/lib/api";
import { copiesOf, gameAccountsOf, showGameAccount, useNow, type InstancesStore } from "@/lib/instances";

/** Аккаунты идущих копий, если ники нужно показать; иначе пусто. Копий несколько — показываем всегда. */
export function useShownGameAccounts(instanceId: string, store: InstancesStore): GameAccountInfo[] {
	const accounts = useAccounts();
	const all = gameAccountsOf(instanceId, store);
	if (accounts.status !== "ready") return [];
	if (all.length > 1) return all;
	return all.filter((account) => showGameAccount(account, accounts));
}

/** То же для одной копии или уже закрытой игры (аккаунт из события выхода). */
export function useShownAccount(account: GameAccountInfo | null): GameAccountInfo | null {
	const accounts = useAccounts();
	return showGameAccount(account, accounts) ? account : null;
}

/** Время от запуска самой ранней копии. */
export function useSessionSeconds(instance: Instance, store: InstancesStore): number | null {
	const startedAt = copiesOf(instance.id, store)[0]?.startedAt ?? null;
	const now = useNow(startedAt !== null);
	if (startedAt === null) return null;
	return Math.max(0, Math.floor((now - startedAt) / 1000));
}
