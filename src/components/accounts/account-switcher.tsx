import {
	ArrowDown,
	ArrowUp,
	ChevronDown,
	CircleAlert,
	Ellipsis,
	GripVertical,
	LogIn,
	Plus,
	Shirt,
	Square,
	Trash2,
	User,
} from "lucide-react";
import { AnimatePresence, motion, Reorder, useDragControls } from "motion/react";
import { useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { useAccountStatus } from "@/components/accounts/use-account-status";
import { titlebarClasses } from "@/components/layout/titlebar-layout";
import { SessionRow } from "@/components/sessions/session-row";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import {
	ACCOUNT_SWITCHER_ATTR,
	getAccounts,
	moveAccount,
	openAddAccountDialog,
	openReloginDialog,
	openRemoveAccountDialog,
	setAccountsOrder,
	useAccounts,
	type AccountsStore,
} from "@/lib/accounts";
import type { Account, GameAccountInfo } from "@/lib/api";
import { formatList } from "@/lib/format";
import { openInstanceLog } from "@/lib/instance-page";
import {
	gameSessions,
	openInstanceDialog,
	openStopAllDialog,
	useInstances,
	type GameSession,
} from "@/lib/instances";
import { altVerticalStep, ariaDeleteKey, ariaMoveShortcut, isDeleteKey } from "@/lib/platform";
import { navigate } from "@/lib/router";
import { setSkinsAccount } from "@/lib/skins";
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
	"group/switcher relative flex h-10 items-center gap-2.5 overflow-clip rounded-[10px] pr-2.5 pl-1 text-left transition-[background-color,scale] duration-(--duration-fast) ease-out hover:bg-sidebar-accent active:scale-[0.98] aria-expanded:bg-sidebar-accent";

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

/** Аккаунт и его игры. `account: null` — игры аккаунта, которого в лаунчере уже нет. */
type Group = {
	key: string;
	account: Account | null;
	snapshot: GameAccountInfo | null;
	sessions: GameSession[];
};

function groupsOf(store: AccountsStore, sessions: GameSession[]): Group[] {
	const groups: Group[] = store.accounts.map((account) => ({
		key: account.id,
		account,
		snapshot: null,
		sessions: sessions.filter((session) => session.copy.key === account.id),
	}));
	for (const session of sessions) {
		if (groups.some((group) => group.key === session.copy.key)) continue;
		groups.push({
			key: session.copy.key,
			account: null,
			snapshot: session.copy.account,
			sessions: sessions.filter((other) => other.copy.key === session.copy.key),
		});
	}
	return groups;
}

function AccountsPopover({ store }: { store: AccountsStore }) {
	const { t } = useTranslation();
	const statusOf = useAccountStatus();
	const instances = useInstances();
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	/** Действие после закрытия поповера, когда фокус уже вернулся на кнопку. */
	const pending = useRef<(() => void) | null>(null);
	const sessions = gameSessions(instances, store);
	const groups = groupsOf(store, sessions);
	const playing = store.accounts.filter((account) => sessions.some((s) => s.copy.key === account.id));
	const single = store.accounts.length === 1 ? store.accounts[0] : null;

	const accountIds = store.accounts.map((account) => account.id);
	// Строки переезжают только при смене порядка (действие пользователя), а не от состава игр.
	const orderKey = accountIds.join("|");
	const [announce, setAnnounce] = useState("");

	const closeThen = (action?: () => void) => {
		pending.current = action ?? null;
		setOpen(false);
	};
	const trigger = () => triggerRef.current;

	/** Alt+↑/↓ и «Переместить выше/ниже»: фокус остаётся на перенесённой строке. */
	const move = (account: Account, step: -1 | 1) => {
		if (!moveAccount(account.id, step)) return;
		const ids = getAccounts().accounts.map((a) => a.id);
		setAnnounce(
			t("accounts.menu.moved", {
				nick: account.username,
				position: ids.indexOf(account.id) + 1,
				count: ids.length,
			}),
		);
		requestAnimationFrame(() =>
			contentRef.current?.querySelector<HTMLElement>(`[data-account-row="${account.id}"]`)?.focus(),
		);
	};

	const sessionRows = (group: Group) =>
		group.sessions.map(({ instance, copy }) => (
			<SessionRow
				key={`${instance.id}:${copy.key}`}
				tabIndex={-1}
				instance={instance}
				copy={copy}
				size="sm"
				className="ml-11"
				onLog={() => closeThen(() => openInstanceLog(instance.id, copy.key))}
				onStop={() =>
					closeThen(() =>
						openInstanceDialog("stop", instance.id, {
							stopKey: copy.key,
							returnFocus: trigger(),
						}),
					)
				}
			/>
		));

	let button: ReactNode;
	let tooltip: ReactNode;
	if (single) {
		const status = statusOf(single);
		tooltip = t("accounts.switcher.tooltip", { username: single.username, status });
		button = (
			<SwitcherButton
				ref={triggerRef}
				contentKey={single.id}
				avatar={<AccountAvatar account={single} size={32} surface="sidebar" />}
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

	/** Стрелки ходят по строкам аккаунтов и игр; Tab — по кнопкам. */
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const content = contentRef.current;
		if (!content || !content.contains(event.target as Node)) return;
		const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
		if (!keys.includes(event.key) || event.altKey) return;
		const rows = [...content.querySelectorAll<HTMLElement>("[data-session-row]")];
		if (!rows.length) return;
		event.preventDefault();
		const current = rows.indexOf(
			(event.target as HTMLElement).closest<HTMLElement>("[data-session-row]")!,
		);
		const next =
			event.key === "Home"
				? 0
				: event.key === "End"
					? rows.length - 1
					: event.key === "ArrowDown"
						? Math.min(rows.length - 1, current + 1)
						: Math.max(0, current < 0 ? 0 : current - 1);
		rows[next].focus();
	};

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
			<PopoverContent
				ref={contentRef}
				fit
				side="bottom"
				align="end"
				sideOffset={8}
				className="w-[392px] p-1.5"
				onKeyDown={onKeyDown}
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					contentRef.current?.querySelector<HTMLElement>("[data-session-row]")?.focus();
				}}
				onCloseAutoFocus={(event) => {
					const action = pending.current;
					if (!action) return;
					pending.current = null;
					event.preventDefault();
					action();
				}}
			>
				<p className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">
					{t("accounts.menu.label")}
				</p>
				<motion.div layoutScroll className="-mx-1.5 min-h-0 overflow-y-auto px-1.5">
					<Reorder.Group
						as="div"
						axis="y"
						values={accountIds}
						onReorder={setAccountsOrder}
						className="flex flex-col"
					>
						{groups.map(({ account, ...group }, index) =>
							account ? (
								<AccountGroup
									key={group.key}
									account={account}
									status={statusOf(account)}
									free={group.sessions.length === 0}
									position={index}
									count={accountIds.length}
									orderKey={orderKey}
									onMove={(step) => move(account, step)}
									onRelogin={() => closeThen(() => openReloginDialog(account, trigger()))}
									onRemove={() =>
										closeThen(() => openRemoveAccountDialog(account, trigger()))
									}
									onSkins={() =>
										closeThen(() => {
											setSkinsAccount(account.id);
											navigate("/skins");
										})
									}
								>
									{sessionRows({ account, ...group })}
								</AccountGroup>
							) : null,
						)}
					</Reorder.Group>
					{groups.map((group) =>
						group.account ? null : (
							<div key={group.key} className="flex flex-col pb-1">
								<RemovedAccountRow account={group.snapshot} />
								{sessionRows(group)}
							</div>
						),
					)}
				</motion.div>
				<p aria-live="polite" className="sr-only">
					{announce}
				</p>
				<div className="-mx-1.5 my-1 h-px shrink-0 bg-border" />
				<div className="flex shrink-0 items-center justify-between gap-2">
					<Button
						variant="ghost"
						size="sm"
						onClick={() => closeThen(() => openAddAccountDialog(trigger()))}
					>
						<Plus />
						{t("accounts.menu.add")}
					</Button>
					{sessions.length >= 2 && (
						<Button
							variant="ghost"
							size="sm"
							onClick={() => closeThen(() => openStopAllDialog(trigger()))}
						>
							<Square />
							{t("sessions.stopAll")}
						</Button>
					)}
				</div>
			</PopoverContent>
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
						<AccountAvatar account={account} size={32} surface="sidebar" />
						{playingIds.has(account.id) && !account.needsRelogin && (
							<span className="absolute -top-1 -right-1 size-2.5 rounded-full bg-primary ring-2 ring-sidebar group-hover/switcher:ring-sidebar-accent group-aria-expanded/switcher:ring-sidebar-accent" />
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
					<span className="flex items-center gap-1 text-xs/4 text-primary-text tabular-nums">
						<span aria-hidden className="size-1.5 rounded-full bg-primary" />
						{t("accounts.switcher.playing", { count: playing.length })}
					</span>
				) : (
					<span className="text-xs/4 text-muted-foreground tabular-nums">
						{t("accounts.switcher.count", { count: store.accounts.length })}
					</span>
				)}
			</span>
			<ChevronDown className="text-muted-foreground" />
		</button>
	);
}

type AccountGroupProps = {
	account: Account;
	status: string;
	free: boolean;
	/** Место в списке и сколько всего: «выше/ниже» на краях неактивны. */
	position: number;
	count: number;
	orderKey: string;
	children: ReactNode;
	onMove: (step: -1 | 1) => void;
	onRelogin: () => void;
	onRemove: () => void;
	onSkins: () => void;
};

/**
 * Аккаунт и его игры переезжают вместе; тащат за строку аккаунта.
 * Строка ничего не выбирает: выбирать нечего. Delete — удалить, Alt+↑/↓ — переставить, «⋯» — остальное.
 */
function AccountGroup({
	account,
	status,
	free,
	position,
	count,
	orderKey,
	children,
	onMove,
	onRelogin,
	onRemove,
	onSkins,
}: AccountGroupProps) {
	const { t } = useTranslation();
	const controls = useDragControls();
	const [menuOpen, setMenuOpen] = useState(false);
	/** Действие пункта — после закрытия меню, когда оно вернуло фокус. */
	const pending = useRef<(() => void) | null>(null);
	const microsoft = account.kind === "microsoft";
	const movable = count > 1;
	const subtitle = free ? t("accounts.menu.free", { status }) : status;
	const choose = (action: () => void) => {
		pending.current = action;
	};
	return (
		<Reorder.Item
			as="div"
			value={account.id}
			dragListener={false}
			dragControls={controls}
			layoutDependency={orderKey}
			className="relative flex flex-col rounded-lg bg-popover pb-1"
		>
			<div
				data-session-row
				data-account-row={account.id}
				tabIndex={-1}
				role="group"
				aria-label={t("accounts.switcher.tooltip", { username: account.username, status: subtitle })}
				aria-keyshortcuts={movable ? `${ariaDeleteKey} ${ariaMoveShortcut}` : ariaDeleteKey}
				className={cn(
					"group/row flex h-12 touch-none items-center gap-3 rounded-lg px-2 select-none",
					movable && "cursor-grab active:cursor-grabbing",
				)}
				onPointerDown={(e) => {
					if (!movable || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
					controls.start(e);
				}}
				onKeyDown={(e) => {
					if (e.target !== e.currentTarget) return;
					const step = altVerticalStep(e);
					if (step) {
						e.preventDefault();
						if (movable) onMove(step);
						return;
					}
					if (!isDeleteKey(e)) return;
					e.preventDefault();
					onRemove();
				}}
			>
				<AccountAvatar account={account} size={32} surface="popover" />
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-sm/5 font-medium">{account.username}</span>
					<span
						className={cn(
							"flex items-center gap-1 text-xs",
							account.needsRelogin ? "text-destructive" : "text-muted-foreground",
						)}
					>
						{account.needsRelogin && <CircleAlert className="size-3.5 shrink-0" />}
						<span className="truncate">{subtitle}</span>
					</span>
				</span>
				{movable && (
					<Tooltip>
						<TooltipTrigger asChild>
							<GripVertical
								aria-hidden
								className="shrink-0 text-muted-foreground opacity-0 transition-opacity duration-(--duration-fast) group-hover/row:opacity-100"
							/>
						</TooltipTrigger>
						<TooltipContent>{t("accounts.menu.drag")}</TooltipContent>
					</Tooltip>
				)}
				<DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
					<Tooltip>
						<TooltipTrigger asChild>
							<DropdownMenuTrigger asChild>
								<Button
									variant="ghost"
									size="icon-xs"
									aria-label={t("accounts.menu.actions", { username: account.username })}
									className="text-muted-foreground hover:text-foreground aria-expanded:bg-accent"
								>
									<Ellipsis />
								</Button>
							</DropdownMenuTrigger>
						</TooltipTrigger>
						<TooltipContent hidden={menuOpen}>
							{t("accounts.menu.actions", { username: account.username })}
						</TooltipContent>
					</Tooltip>
					<DropdownMenuContent
						align="end"
						className="w-56"
						onCloseAutoFocus={(event) => {
							const action = pending.current;
							if (!action) return;
							pending.current = null;
							event.preventDefault();
							action();
						}}
					>
						{microsoft && (
							<DropdownMenuItem onSelect={() => choose(onSkins)}>
								<Shirt />
								{t("accounts.menu.skins")}
							</DropdownMenuItem>
						)}
						{microsoft && (
							<DropdownMenuItem onSelect={() => choose(onRelogin)}>
								<LogIn />
								{t("accounts.menu.relogin")}
							</DropdownMenuItem>
						)}
						{microsoft && movable && <DropdownMenuSeparator />}
						{movable && (
							<DropdownMenuItem
								disabled={position === 0}
								onSelect={() => choose(() => onMove(-1))}
							>
								<ArrowUp />
								{t("accounts.menu.moveUp")}
							</DropdownMenuItem>
						)}
						{movable && (
							<DropdownMenuItem
								disabled={position === count - 1}
								onSelect={() => choose(() => onMove(1))}
							>
								<ArrowDown />
								{t("accounts.menu.moveDown")}
							</DropdownMenuItem>
						)}
						{(microsoft || movable) && <DropdownMenuSeparator />}
						<DropdownMenuItem variant="destructive" onSelect={() => choose(onRemove)}>
							<Trash2 />
							{t("accounts.menu.remove")}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			{children}
		</Reorder.Item>
	);
}

/** Игры аккаунта, которого в лаунчере уже нет (удалили во время игры). */
function RemovedAccountRow({ account }: { account: GameAccountInfo | null }) {
	const { t } = useTranslation();
	const nick = account?.username ?? t("instance.stopMany.unknown");
	return (
		<div
			data-session-row
			tabIndex={-1}
			role="group"
			aria-label={t("accounts.switcher.tooltip", {
				username: nick,
				status: t("accounts.menu.removed"),
			})}
			className="flex h-12 items-center gap-3 rounded-lg px-2"
		>
			{account ? (
				<AccountAvatar account={{ ...account, needsRelogin: false }} size={32} surface="popover" />
			) : (
				<EmptyAvatar />
			)}
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-sm/5 font-medium">{nick}</span>
				<span className="truncate text-xs text-muted-foreground">{t("accounts.menu.removed")}</span>
			</span>
		</div>
	);
}
