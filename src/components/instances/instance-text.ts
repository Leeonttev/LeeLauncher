import { useAccounts } from "@/lib/accounts";
import type { GameAccountInfo, Instance } from "@/lib/api";
import { formatDuration, formatWhenCapitalized } from "@/lib/format";
import { i18n } from "@/lib/i18n";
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

/** Вызывать вместе с `useTranslation()`, чтобы текст сменился с языком. */
export function playedText(instance: Instance, hero = false): string {
	if (!instance.lastPlayedAt) return i18n.t("time.never");
	const when = formatWhenCapitalized(instance.lastPlayedAt);
	if (instance.playtime < 60) return when;
	const total = formatDuration(instance.playtime);
	return i18n.t(hero ? "home.heroMeta" : "instances.card.lastPlayed", { when, total });
}
