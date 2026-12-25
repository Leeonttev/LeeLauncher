import {
	ArrowDown,
	ArrowUp,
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
import { Reorder, useDragControls } from "motion/react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { Panel } from "@/components/panel";
import { SessionActions } from "@/components/sessions/session-actions";
import { SessionRow } from "@/components/sessions/session-row";
import { useSessionTime } from "@/components/sessions/use-session-time";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
	getAccounts,
	moveAccount,
	openAddAccountDialog,
	openReloginDialog,
	openRemoveAccountDialog,
	setAccountsOrder,
	type AccountsStore,
} from "@/lib/accounts";
import type { Account, GameAccountInfo } from "@/lib/api";
import { i18n } from "@/lib/i18n";
import { openInstanceLog } from "@/lib/instance-page";
import { openInstanceDialog, openStopAllDialog, type GameSession } from "@/lib/instances";
import { altVerticalStep, ariaDeleteKey, ariaMoveShortcut, isDeleteKey, isMac } from "@/lib/platform";
import { navigate } from "@/lib/router";
import { setSkinsAccount } from "@/lib/skins";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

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

export function AccountsPanel({
	store,
	sessions,
	trigger,
	onClose,
}: {
	store: AccountsStore;
	sessions: GameSession[];
	/** Кнопка в шапке: ей возвращается фокус. */
	trigger: () => HTMLElement | null;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const contentRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	/** Действие после закрытия панели, когда фокус уже вернулся на кнопку. */
	const pending = useRef<(() => void) | null>(null);
	/** Идёт перенос мышью: порядок до него и как его прервать. */
	const drag = useRef<{ from: string[]; stop: () => void } | null>(null);
	const groups = groupsOf(store, sessions);
	const accountIds = store.accounts.map((account) => account.id);
	// Строки переезжают только при смене порядка (действие пользователя), а не от состава игр.
	const orderKey = accountIds.join("|");
	const [announce, setAnnounce] = useState("");

	const closeThen = (action: () => void) => {
		pending.current = action;
		onClose();
	};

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
		requestAnimationFrame(() => {
			const scroller = scrollRef.current;
			const row = scroller?.querySelector<HTMLElement>(`[data-account-row="${account.id}"]`);
			const item = row?.closest<HTMLElement>("[data-account-item]");
			if (!scroller || !row || !item) return;
			row.focus({ preventScroll: true });
			// По раскладке, а не по рамке: строка ещё едет, и `scrollIntoView` взял бы место в пути.
			const top = item.offsetTop;
			const bottom = top + item.offsetHeight;
			if (top < scroller.scrollTop) scroller.scrollTop = top;
			else if (bottom > scroller.scrollTop + scroller.clientHeight)
				scroller.scrollTop = bottom - scroller.clientHeight;
		});
	};

	const actionsOf = ({ instance, copy }: GameSession) => ({
		onLog: () => closeThen(() => openInstanceLog(instance.id, copy.key)),
		onStop: () =>
			closeThen(() =>
				openInstanceDialog("stop", instance.id, { stopKey: copy.key, returnFocus: trigger() }),
			),
	});

	/** Ник над игрой: время и кнопки встают под кнопки строк выше. */
	const sessionRows = (list: GameSession[]) =>
		list.map((session) => (
			<SessionRow
				key={`${session.instance.id}:${session.copy.key}`}
				tabIndex={-1}
				instance={session.instance}
				copy={session.copy}
				size="sm"
				className="ml-[54px] pr-10 focus-visible:-outline-offset-2"
				{...actionsOf(session)}
			/>
		));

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
		<Panel
			ref={contentRef}
			scrollRef={scrollRef}
			title={t("accounts.menu.label")}
			onKeyDown={onKeyDown}
			onOpenAutoFocus={(event) => {
				event.preventDefault();
				contentRef.current?.querySelector<HTMLElement>("[data-session-row]")?.focus();
			}}
			onEscapeKeyDown={(event) => {
				const current = drag.current;
				if (!current) return;
				event.preventDefault();
				drag.current = null;
				current.stop();
				setAccountsOrder(current.from);
			}}
			onCloseAutoFocus={(event) => {
				const action = pending.current;
				if (!action) return;
				pending.current = null;
				event.preventDefault();
				action();
			}}
			footer={
				<>
					<Button
						variant="outline"
						size="sm"
						onClick={() => closeThen(() => openAddAccountDialog(trigger()))}
					>
						<Plus />
						{t("accounts.menu.add")}
					</Button>
					{sessions.length >= 2 && (
						<Button
							variant="outline"
							size="sm"
							onClick={() => closeThen(() => openStopAllDialog(trigger()))}
						>
							<Square />
							{t("sessions.stopAll")}
						</Button>
					)}
				</>
			}
		>
			<Reorder.Group
				as="div"
				axis="y"
				values={accountIds}
				onReorder={(ids) => {
					// После Esc рука ещё на кнопке мыши: перенос закончен.
					if (drag.current) setAccountsOrder(ids);
				}}
				className="flex flex-col"
			>
				{groups.map(({ account, sessions: own }, index) =>
					account ? (
						<AccountGroup
							key={account.id}
							account={account}
							sessions={own}
							position={index}
							count={accountIds.length}
							orderKey={orderKey}
							actionsOf={actionsOf}
							onMove={(step) => move(account, step)}
							onDrag={(stop) => {
								drag.current = stop ? { from: accountIds, stop } : null;
							}}
							onRelogin={() => closeThen(() => openReloginDialog(account, trigger()))}
							onRemove={() => closeThen(() => openRemoveAccountDialog(account, trigger()))}
							onSkins={() =>
								closeThen(() => {
									setSkinsAccount(account.id);
									navigate("/skins");
								})
							}
						>
							{own.length > 1 && sessionRows(own)}
						</AccountGroup>
					) : null,
				)}
			</Reorder.Group>
			{groups.map((group) =>
				group.account ? null : (
					<div key={group.key} className="flex flex-col">
						<RemovedAccountRow account={group.snapshot} />
						{sessionRows(group.sessions)}
					</div>
				),
			)}
			<p aria-live="polite" className="sr-only">
				{announce}
			</p>
		</Panel>
	);
}

type AccountGroupProps = {
	account: Account;
	sessions: GameSession[];
	/** Место в списке и сколько всего: «выше/ниже» на краях неактивны. */
	position: number;
	count: number;
	orderKey: string;
	/** Строки игр, если их больше одной. */
	children: ReactNode;
	actionsOf: (session: GameSession) => { onLog: () => void; onStop: () => void };
	onMove: (step: -1 | 1) => void;
	/** Начало переноса мышью (как прервать) и его конец (`null`). */
	onDrag: (stop: (() => void) | null) => void;
	onRelogin: () => void;
	onRemove: () => void;
	onSkins: () => void;
};

const ROW = "flex h-13 items-center gap-3 rounded-lg pr-1 pl-2.5 select-none focus-visible:-outline-offset-2";

/**
 * Аккаунт и его игры переезжают вместе; тащат за строку аккаунта.
 * Строка ничего не выбирает: выбирать нечего. Delete — удалить, Alt+↑/↓ — переставить, «⋯» — остальное.
 */
function AccountGroup({
	account,
	sessions,
	position,
	count,
	orderKey,
	children,
	actionsOf,
	onMove,
	onDrag,
	onRelogin,
	onRemove,
	onSkins,
}: AccountGroupProps) {
	const { t } = useTranslation();
	const controls = useDragControls();
	const [menuOpen, setMenuOpen] = useState(false);
	const [lifted, setLifted] = useState(false);
	/** Действие пункта — после закрытия меню, когда оно вернуло фокус. */
	const pending = useRef<(() => void) | null>(null);
	const rowRef = useRef<HTMLDivElement>(null);
	const fromRow = useRef(false);
	const microsoft = account.kind === "microsoft";
	const movable = count > 1;
	const single = sessions.length === 1 ? sessions[0] : null;
	const kind = t(`accounts.kind.${account.kind}`);
	const relogin = account.needsRelogin && sessions.length === 0;
	const status = [
		kind,
		account.needsRelogin && t("accounts.needsRelogin"),
		single && single.instance.name,
		sessions.length > 1 && gamesText(sessions.length),
	]
		.filter(Boolean)
		.join(", ");
	const choose = (action: () => void) => {
		pending.current = action;
	};
	const openMenu = () => {
		fromRow.current = true;
		setMenuOpen(true);
	};
	return (
		<Reorder.Item
			as="div"
			value={account.id}
			data-account-item
			tabIndex={undefined}
			dragListener={false}
			dragControls={controls}
			layoutDependency={orderKey}
			onDragStart={() => {
				setLifted(true);
				onDrag(() => controls.stop());
			}}
			onDragEnd={() => {
				setLifted(false);
				onDrag(null);
			}}
			className={cn(
				"relative flex flex-col rounded-lg bg-popover",
				lifted &&
					"bg-[image:linear-gradient(var(--popover-hover),var(--popover-hover))] shadow-(--menu-shadow)",
			)}
		>
			<div
				ref={rowRef}
				data-session-row
				data-account-row={account.id}
				tabIndex={-1}
				role="group"
				aria-label={t("accounts.switcher.tooltip", { username: account.username, status })}
				aria-keyshortcuts={movable ? `${ariaDeleteKey} ${ariaMoveShortcut}` : ariaDeleteKey}
				className={cn(
					ROW,
					"group/row",
					!lifted && "hover:bg-(--row-hover)",
					movable && "cursor-grab touch-none active:cursor-grabbing",
				)}
				onPointerDown={(e) => {
					if (!movable || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
					controls.start(e);
				}}
				onContextMenu={(e) => {
					// Меню «⋯» — в портале, но его события всплывают сюда по дереву React.
					if (!e.currentTarget.contains(e.target as Node)) return;
					e.preventDefault();
					openMenu();
				}}
				onKeyDown={(e) => {
					if (e.target !== e.currentTarget) return;
					const step = altVerticalStep(e);
					if (step) {
						e.preventDefault();
						if (movable) onMove(step);
						return;
					}
					if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
						e.preventDefault();
						openMenu();
						return;
					}
					if (!isDeleteKey(e)) return;
					e.preventDefault();
					onRemove();
				}}
			>
				<AccountAvatar account={account} size={32} surface="popover" />
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-sm/5 font-medium" title={kind}>
						{account.username}
					</span>
					<span className="flex min-w-0 items-center gap-1 text-[13px]/[18px] text-muted-foreground">
						{single ? (
							<SessionLine session={single} />
						) : sessions.length ? (
							<span className="truncate text-primary-text">{gamesText(sessions.length)}</span>
						) : relogin ? (
							<>
								<CircleAlert className="size-3.5 shrink-0 text-destructive" />
								<span className="truncate text-destructive">
									{t("accounts.needsRelogin")}
								</span>
							</>
						) : (
							<span className="truncate">{kind}</span>
						)}
					</span>
				</span>
				{movable && (
					<Tooltip>
						<TooltipTrigger asChild>
							<GripVertical
								aria-hidden
								className={cn(
									"shrink-0 text-muted-foreground transition-opacity duration-(--duration-fast) group-focus-within/row:opacity-100 group-hover/row:opacity-100",
									!lifted && "opacity-0",
								)}
							/>
						</TooltipTrigger>
						<TooltipContent>{t("accounts.menu.drag")}</TooltipContent>
					</Tooltip>
				)}
				<span className="flex shrink-0 items-center gap-1">
					{single && (
						<SessionActions
							instance={single.instance}
							copy={single.copy}
							filled
							{...actionsOf(single)}
						/>
					)}
					{relogin && (
						<Button variant="outline" size="sm" onClick={onRelogin}>
							{t("accounts.menu.signIn")}
						</Button>
					)}
					<DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
						<Tooltip>
							<TooltipTrigger asChild>
								<DropdownMenuTrigger asChild>
									<Button
										variant="ghost"
										size="icon-sm"
										aria-label={t("accounts.menu.actions", {
											username: account.username,
										})}
										onPointerDown={() => (fromRow.current = false)}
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
							className="w-60"
							onCloseAutoFocus={(event) => {
								const action = pending.current;
								const row = fromRow.current ? rowRef.current : null;
								fromRow.current = false;
								if (!action && !row) return;
								pending.current = null;
								event.preventDefault();
								if (action) action();
								else row?.focus();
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
									<DropdownMenuShortcut>{isMac ? "⌥↑" : "Alt+↑"}</DropdownMenuShortcut>
								</DropdownMenuItem>
							)}
							{movable && (
								<DropdownMenuItem
									disabled={position === count - 1}
									onSelect={() => choose(() => onMove(1))}
								>
									<ArrowDown />
									{t("accounts.menu.moveDown")}
									<DropdownMenuShortcut>{isMac ? "⌥↓" : "Alt+↓"}</DropdownMenuShortcut>
								</DropdownMenuItem>
							)}
							{(microsoft || movable) && <DropdownMenuSeparator />}
							<DropdownMenuItem variant="destructive" onSelect={() => choose(onRemove)}>
								<Trash2 />
								{t("accounts.menu.remove")}
								<DropdownMenuShortcut>{isMac ? "⌫" : "Del"}</DropdownMenuShortcut>
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</span>
			</div>
			{children}
		</Reorder.Item>
	);
}

function gamesText(count: number): string {
	return count === 2 ? i18n.t("accounts.menu.inTwo") : i18n.t("accounts.menu.inMany", { count });
}

/** «main · 14 мин»: обрезается только название, время видно всегда. */
function SessionLine({ session: { instance, copy } }: { session: GameSession }) {
	const { t } = useTranslation();
	const time = useSessionTime(copy);
	const tail = time
		? t("accounts.menu.game", { name: "", time })
		: t("accounts.menu.starting", { name: "" });
	return (
		<span className={cn("flex min-w-0", time && "text-primary-text")}>
			<span className="truncate" onPointerEnter={titleIfTruncated}>
				{instance.name}
			</span>
			<span className="shrink-0 whitespace-pre">{tail}</span>
		</span>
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
			className={ROW}
		>
			{account ? (
				<AccountAvatar account={{ ...account, needsRelogin: false }} size={32} surface="popover" />
			) : (
				<span
					aria-hidden
					className="flex size-8 shrink-0 items-center justify-center rounded-md bg-foreground/10 text-muted-foreground"
				>
					<User />
				</span>
			)}
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-sm/5 font-medium">{nick}</span>
				<span className="truncate text-[13px]/[18px] text-muted-foreground">
					{t("accounts.menu.removed")}
				</span>
			</span>
		</div>
	);
}
