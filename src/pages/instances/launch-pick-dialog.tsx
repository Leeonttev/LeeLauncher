import { Check, Play, UserPlus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { useAccountStatus } from "@/components/accounts/use-account-status";
import { CancelButton, MainButton, Note } from "@/components/dialog-parts";
import { PickList, type PickListHandle } from "@/components/pick-list";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { getAccounts, lastAccountId, openAddAccountDialog, useAccounts } from "@/lib/accounts";
import {
	closeLaunchPick,
	copiesOf,
	gamesOfAccount,
	getInstances,
	lastAccountOf,
	launchInstance,
	processOf,
	useInstances,
	useLaunchPick,
	type LaunchPick,
} from "@/lib/instances";
import { cn } from "@/lib/utils";

/** «Играть в {name}»: с какого аккаунта запустить сборку. Один экземпляр на приложение. */
export function LaunchPickDialog() {
	const pick = useLaunchPick();
	const store = useInstances();
	const listRef = useRef<PickListHandle>(null);
	// Действие — после закрытия окна, когда фокус уже вернулся: иначе следующий диалог (вход, добавление) спорит за фокус.
	const pending = useRef<(() => void) | null>(null);
	const exists = pick.instanceId !== null && store.instances.some((i) => i.id === pick.instanceId);

	// Сборку удалили, пока окно открыто.
	useEffect(() => {
		if (pick.open && store.status === "ready" && !exists) closeLaunchPick();
	}, [pick.open, store.status, exists]);

	return (
		<Dialog
			open={pick.open}
			onOpenChange={(next) => {
				if (!next) closeLaunchPick();
			}}
		>
			<DialogContent
				size={400}
				dismissOutside
				onOpenAutoFocus={(event) => {
					// Фокус на выбранном аккаунте: стрелки сразу меняют выбор, Enter запускает.
					if (!listRef.current) return;
					event.preventDefault();
					listRef.current.focus();
				}}
				onCloseAutoFocus={(event) => {
					const target = pick.returnFocus;
					if (target?.isConnected) {
						event.preventDefault();
						target.focus();
					}
					const action = pending.current;
					pending.current = null;
					action?.();
				}}
			>
				{pick.instanceId && (
					<LaunchPickForm
						key={pick.session}
						pick={pick}
						listRef={listRef}
						onDone={(action) => {
							pending.current = action;
							closeLaunchPick();
						}}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function LaunchPickForm({
	pick,
	listRef,
	onDone,
}: {
	pick: LaunchPick;
	listRef: RefObject<PickListHandle | null>;
	onDone: (action: () => void) => void;
}) {
	const { t } = useTranslation();
	const accounts = useAccounts();
	const store = useInstances();
	const accountStatus = useAccountStatus();
	const instanceId = pick.instanceId ?? "";
	// Снимок на момент открытия: если сборку переименуют или удалят, заголовок не пропадёт.
	const [name] = useState(() => getInstances().instances.find((i) => i.id === instanceId)?.name ?? "");
	const [selected, setSelected] = useState(() => {
		const current = getInstances();
		const all = getAccounts();
		const free = (id: string | null) =>
			id !== null && all.accounts.some((a) => a.id === id) && !processOf(instanceId, id, current);
		// Аккаунт прошлого запуска этой сборки → последний запущенный вообще → первый свободный.
		const last = lastAccountOf(instanceId);
		if (free(last)) return last ?? "";
		const recent = lastAccountId(all);
		if (free(recent)) return recent ?? "";
		return all.accounts.find((a) => free(a.id))?.id ?? "";
	});

	const here = (accountId: string) => processOf(instanceId, accountId, store) !== null;
	const anyFree = accounts.accounts.some((a) => !here(a.id));
	const canPlay = selected !== "" && accounts.accounts.some((a) => a.id === selected) && !here(selected);
	const running = copiesOf(instanceId, store).length > 0;

	const submit = (event?: FormEvent) => {
		event?.preventDefault();
		if (!canPlay) return;
		const accountId = selected;
		const world = pick.world ?? undefined;
		const returnFocus = pick.returnFocus;
		onDone(() => void launchInstance(instanceId, returnFocus, { accountId, world }));
	};

	return (
		<form onSubmit={submit} noValidate className="flex min-h-0 flex-col gap-5">
			<DialogHeader>
				<DialogTitle>{t("launchPick.title", { name })}</DialogTitle>
				<DialogDescription>{t("launchPick.description")}</DialogDescription>
			</DialogHeader>

			<div className="-mx-3 flex min-h-0 flex-col gap-0.5">
				<PickList
					ref={listRef}
					aria-label={t("launchPick.label")}
					items={accounts.accounts}
					keyOf={(account) => account.id}
					value={selected || null}
					onChange={setSelected}
					rowHeight={52}
					// Тот же аккаунт в этой же сборке второй раз ядро не запустит.
					isDisabled={(account) => here(account.id)}
					onEnter={submit}
					className="max-h-[268px]"
				>
					{(account, checked) => {
						const games = gamesOfAccount(account.id, store, instanceId);
						return (
							<>
								<AccountAvatar account={account} size={32} surface="dialog" />
								<span className="flex min-w-0 flex-1 flex-col">
									<span
										className={cn(
											"truncate text-sm/5",
											checked ? "font-semibold" : "font-medium",
										)}
									>
										{account.username}
									</span>
									<span
										className={cn(
											"truncate text-[13px]/[18px]",
											account.needsRelogin && !games.length
												? "text-destructive"
												: "text-muted-foreground",
										)}
									>
										{here(account.id)
											? t("launchPick.here")
											: games.length === 1
												? t("launchPick.elsewhere", { name: games[0].name })
												: games.length
													? t("launchPick.elsewhereMany", { count: games.length })
													: accountStatus(account)}
									</span>
								</span>
								{checked && <Check className="size-4 shrink-0" />}
							</>
						);
					}}
				</PickList>
				<button
					type="button"
					className="flex h-11 shrink-0 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-[background-color,color] duration-(--duration-fast) hover:bg-(--row-hover) hover:text-foreground focus-visible:-outline-offset-2"
					onClick={() => {
						const target = pick.returnFocus;
						onDone(() => openAddAccountDialog(target));
					}}
				>
					<span className="flex w-8 justify-center">
						<UserPlus className="size-4" />
					</span>
					{t("launchPick.addAccount")}
				</button>
			</div>

			{(running || !anyFree) && (
				<Note tone="warning">{anyFree ? t("launchPick.copyNote") : t("launchPick.allBusy")}</Note>
			)}

			<DialogFooter>
				<CancelButton onClick={closeLaunchPick}>{t("common.cancel")}</CancelButton>
				<MainButton type="submit" blocked={!canPlay}>
					<Play fill="currentColor" />
					{t("launchPick.play")}
				</MainButton>
			</DialogFooter>
		</form>
	);
}
