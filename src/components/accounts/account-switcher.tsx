import { ChevronDown, User } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { AccountsPanel } from "@/components/accounts/accounts-panel";
import { useAccountStatus } from "@/components/accounts/use-account-status";
import { titlebarClasses } from "@/components/layout/titlebar-layout";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { ACCOUNT_SWITCHER_ATTR, openAddAccountDialog, useAccounts, type AccountsStore } from "@/lib/accounts";
import type { Account } from "@/lib/api";
import { formatList } from "@/lib/format";
import { gameSessions, useInstances } from "@/lib/instances";
import { useUpdateReminderShown } from "@/lib/updates";
import { cn } from "@/lib/utils";

const spring = { type: "spring", stiffness: 500, damping: 35 } as const;
/** В кнопке — три места под головы; аккаунтов больше — две головы и «+N». */
const STACK = 3;

export function AccountSwitcher() {
	const store = useAccounts();
	const loading = store.status === "idle" || store.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);

	if (loading) {
		return (
			<div data-tauri-drag-region aria-busy className="flex h-10 items-center gap-2.5 pr-2.5 pl-1">
				{showSkeleton && (
					<>
						<Skeleton className="pointer-events-none size-8 shrink-0 rounded-sm bg-sidebar-accent" />
						<Skeleton className="pointer-events-none h-3.5 w-20 bg-sidebar-accent" />
					</>
				)}
			</div>
		);
	}

	return (
		<motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
			{store.accounts.length === 0 ? <AddAccountButton /> : <AccountsPopover store={store} />}
		</motion.div>
	);
}

const buttonClass =
	"group/switcher relative flex h-10 items-center gap-2.5 overflow-clip rounded-lg pr-2.5 pl-1 text-left transition-[background-color,scale] duration-(--duration-fast) ease-out hover:bg-sidebar-accent active:scale-[0.98] aria-expanded:bg-sidebar-accent";

/** Голова 32 (`rounded-sm`, 6) в 4 px от края: скругление кнопки 6 + 4 = 10, углы идут параллельно. */
function SwitcherButton({
	contentKey,
	avatar,
	title,
	titleClassName,
	chevron = true,
	collapsible = true,
	className,
	...props
}: ComponentProps<"button"> & {
	contentKey: string;
	avatar: ReactNode;
	title: string;
	titleClassName?: string;
	chevron?: boolean;
	/** Ник прячется, когда в узкой полосе видна кнопка-напоминание об обновлении. */
	collapsible?: boolean;
}) {
	const reminder = useUpdateReminderShown();
	return (
		<button
			type="button"
			{...{ [ACCOUNT_SWITCHER_ATTR]: "" }}
			className={cn(buttonClass, className)}
			{...props}
		>
			<AnimatePresence mode="popLayout" initial={false}>
				<motion.span
					key={contentKey}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1, transition: spring }}
					exit={{ opacity: 0, transition: { duration: 0.1 } }}
					className="flex min-w-0 items-center gap-2.5"
				>
					{avatar}
					<span
						className={cn(
							"max-w-28 truncate text-sm/5 font-semibold whitespace-nowrap text-foreground",
							titlebarClasses.nick,
							collapsible && reminder && titlebarClasses.nickWithReminder,
							titleClassName,
						)}
					>
						{title}
					</span>
				</motion.span>
			</AnimatePresence>
			{chevron && <ChevronDown className="text-muted-foreground" />}
		</button>
	);
}

function EmptyAvatar() {
	return (
		<span
			aria-hidden
			className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-foreground/10 text-muted-foreground"
		>
			<User />
		</span>
	);
}

function AddAccountButton() {
	const { t } = useTranslation();
	const reminder = useUpdateReminderShown();
	return (
		<SwitcherButton
			contentKey="none"
			avatar={<EmptyAvatar />}
			title={t("accounts.switcher.addAccount")}
			titleClassName={cn(
				"max-w-none text-primary-text",
				titlebarClasses.addAccount,
				reminder && titlebarClasses.addAccountWithReminder,
			)}
			chevron={false}
			collapsible={false}
			onClick={(e) => openAddAccountDialog(e.currentTarget)}
		/>
	);
}

function AccountsPopover({ store }: { store: AccountsStore }) {
	const { t } = useTranslation();
	const statusOf = useAccountStatus();
	const instances = useInstances();
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const sessions = gameSessions(instances, store);
	const playing = store.accounts.filter((account) => sessions.some((s) => s.copy.key === account.id));
	const single = store.accounts.length === 1 ? store.accounts[0] : null;

	let button: ReactNode;
	let tooltip: ReactNode;
	if (single) {
		const status = statusOf(single);
		tooltip = t("accounts.switcher.tooltip", { username: single.username, status });
		button = (
			<SwitcherButton
				ref={triggerRef}
				contentKey={single.id}
				avatar={<AccountAvatar account={single} size={32} surface="sidebar" nested />}
				title={single.username}
				aria-label={t("accounts.switcher.ariaLabel", { username: single.username, status })}
			/>
		);
	} else {
		const list = sessions.flatMap(({ instance, copy }) =>
			copy.account
				? [t("accounts.switcher.ariaItem", { nick: copy.account.username, name: instance.name })]
				: [],
		);
		const playingText = list.length ? t("accounts.switcher.ariaPlaying", { list: formatList(list) }) : "";
		tooltip = playingText || t("accounts.switcher.count", { count: store.accounts.length });
		button = (
			<StackButton
				ref={triggerRef}
				store={store}
				playing={playing}
				aria-label={t("accounts.switcher.aria", {
					count: store.accounts.length,
					playing: playingText,
				}).trim()}
			/>
		);
	}

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>{button}</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent side="bottom" sideOffset={6} hidden={open}>
					{tooltip}
				</TooltipContent>
			</Tooltip>
			<AccountsPanel
				store={store}
				sessions={sessions}
				trigger={() => triggerRef.current}
				onClose={() => setOpen(false)}
			/>
		</Popover>
	);
}

/** Головы всех аккаунтов (играющие — первыми, у них голубая точка) и «Аккаунты» с подписью. */
function StackButton({
	store,
	playing,
	...props
}: ComponentProps<"button"> & { store: AccountsStore; playing: Account[] }) {
	const { t } = useTranslation();
	const playingIds = new Set(playing.map((account) => account.id));
	const ordered = [...playing, ...store.accounts.filter((account) => !playingIds.has(account.id))];
	const overflow = ordered.length > STACK;
	const heads = ordered.slice(0, overflow ? STACK - 1 : STACK);
	return (
		<button type="button" {...{ [ACCOUNT_SWITCHER_ATTR]: "" }} className={buttonClass} {...props}>
			<span aria-hidden className="flex shrink-0 items-center">
				{heads.map((account, index) => (
					<span
						key={account.id}
						// Левая голова лежит сверху: точка у её правого угла не уходит под соседнюю.
						style={{ zIndex: STACK - index }}
						className={cn(
							"relative inline-flex rounded-sm",
							index > 0 &&
								"-ml-2 ring-2 ring-sidebar group-hover/switcher:ring-sidebar-accent group-aria-expanded/switcher:ring-sidebar-accent",
						)}
					>
						<AccountAvatar account={account} size={32} surface="sidebar" nested />
						{playingIds.has(account.id) && !account.needsRelogin && (
							<span className="absolute -top-1 -right-1 size-2.5 rounded-[3px] bg-primary ring-2 ring-sidebar group-hover/switcher:ring-sidebar-accent group-aria-expanded/switcher:ring-sidebar-accent" />
						)}
					</span>
				))}
				{overflow && (
					<span className="relative -ml-2 inline-flex size-8 items-center justify-center rounded-sm bg-foreground/10 text-xs font-semibold text-foreground tabular-nums ring-2 ring-sidebar group-hover/switcher:ring-sidebar-accent group-aria-expanded/switcher:ring-sidebar-accent">
						{`+${ordered.length - heads.length}`}
					</span>
				)}
			</span>
			<span className={cn("flex min-w-0 flex-col whitespace-nowrap", titlebarClasses.accountsLabel)}>
				<span className="text-sm/5 font-medium text-foreground">{t("accounts.switcher.title")}</span>
				{playing.length ? (
					<span className="text-xs/4 text-primary-text">
						{t("accounts.switcher.playing", { count: playing.length })}
					</span>
				) : (
					<span className="text-xs/4 text-muted-foreground">
						{t("accounts.switcher.count", { count: store.accounts.length })}
					</span>
				)}
			</span>
			<ChevronDown className="text-muted-foreground" />
		</button>
	);
}
