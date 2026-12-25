import { AccountAvatar } from "@/components/accounts/account-avatar";
import { useAccounts } from "@/lib/accounts";
import type { GameAccountInfo } from "@/lib/api";
import { cn } from "@/lib/utils";

function useHeadAccount(account: GameAccountInfo) {
	const accounts = useAccounts();
	// Аккаунт могли удалить во время игры: тогда голова по снимку из процесса.
	return accounts.accounts.find((a) => a.id === account.id) ?? { ...account, needsRelogin: false };
}

/** Голова и ник аккаунта, с которого идёт игра. Текст для чтения с экрана даёт родитель. */
export function GameAccount({ account, className }: { account: GameAccountInfo; className?: string }) {
	const head = useHeadAccount(account);
	return (
		<span aria-hidden className={cn("inline-flex max-w-full min-w-0 items-center gap-1.5", className)}>
			<AccountAvatar account={head} size={16} showStatus={false} />
			<span className="truncate">{account.username}</span>
		</span>
	);
}

/** Голова 32; у игры без аккаунта — значок. */
export function GameHead({ account }: { account: GameAccountInfo | null }) {
	return <KnownHead account={account ?? { id: "", uuid: "", username: "", kind: "offline" }} />;
}

function KnownHead({ account }: { account: GameAccountInfo }) {
	return <AccountAvatar account={useHeadAccount(account)} size={32} showStatus={false} />;
}

const MAX_HEADS = 3;

/** Головы копий внахлёст, больше трёх — «+N». Текст для чтения с экрана даёт родитель. */
export function GameAccountHeads({
	accounts,
	ringClassName,
	className,
}: {
	accounts: GameAccountInfo[];
	/** Обводка под цвет фона: головы читаются раздельно. */
	ringClassName: string;
	className?: string;
}) {
	const shown = accounts.slice(0, MAX_HEADS);
	const rest = accounts.length - shown.length;
	return (
		<span aria-hidden className={cn("inline-flex shrink-0 items-center", className)}>
			{shown.map((account, index) => (
				<Head
					key={account.id}
					account={account}
					className={cn(
						index > 0 && "-ml-[5px] rounded-[4px] ring-[1.5px]",
						index > 0 && ringClassName,
					)}
				/>
			))}
			{rest > 0 && <span className="ml-1 tabular-nums">{`+${rest}`}</span>}
		</span>
	);
}

function Head({ account, className }: { account: GameAccountInfo; className?: string }) {
	const head = useHeadAccount(account);
	return (
		<span className={cn("inline-flex", className)}>
			<AccountAvatar account={head} size={16} showStatus={false} />
		</span>
	);
}
