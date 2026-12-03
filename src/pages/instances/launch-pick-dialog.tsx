import { CircleAlert, Play, UserPlus, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { useAccountStatus } from "@/components/accounts/use-account-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
	const { t } = useTranslation();
	const pick = useLaunchPick();
	const store = useInstances();
	const selectedRef = useRef<HTMLButtonElement>(null);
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
				showCloseButton={false}
				className="w-[440px] max-w-[calc(100vw-2rem)] gap-0 p-6 sm:max-w-[440px]"
				onOpenAutoFocus={(event) => {
					// Фокус на выбранном аккаунте: стрелки сразу меняют выбор, Enter запускает.
					if (!selectedRef.current) return;
					event.preventDefault();
					selectedRef.current.focus();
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
				<DialogClose className="absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-[color,background-color,scale] duration-(--duration-fast) ease-out hover:bg-accent hover:text-foreground active:scale-[0.98]">
					<X />
					<span className="sr-only">{t("common.close")}</span>
				</DialogClose>
				{pick.instanceId && (
					<LaunchPickForm
						key={pick.session}
						pick={pick}
						selectedRef={selectedRef}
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
	selectedRef,
	onDone,
}: {
	pick: LaunchPick;
	selectedRef: RefObject<HTMLButtonElement | null>;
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

	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (!canPlay) return;
		const accountId = selected;
		const world = pick.world ?? undefined;
		const returnFocus = pick.returnFocus;
		onDone(() => void launchInstance(instanceId, returnFocus, { accountId, world }));
	};

	const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
		// Radix не обрабатывает Enter на радиокнопках.
		if (event.key !== "Enter" || !(event.target as HTMLElement).closest('[role="radio"]')) return;
		event.preventDefault();
		event.currentTarget.requestSubmit();
	};

	return (
		<form onSubmit={submit} onKeyDown={onKeyDown} noValidate>
			<DialogTitle className="pr-10 break-words">{t("launchPick.title", { name })}</DialogTitle>
			<DialogDescription className="mt-2 text-sm text-muted-foreground">
				{t("launchPick.description")}
			</DialogDescription>

			<RadioGroup
				aria-label={t("launchPick.label")}
				value={selected}
				onValueChange={setSelected}
				className={cn(
					"mt-5 gap-0",
					accounts.accounts.length > 5 &&
						"-mx-2.5 max-h-60 overflow-x-hidden overflow-y-auto px-2.5",
				)}
			>
				{accounts.accounts.map((account) => {
					// Тот же аккаунт в этой же сборке второй раз ядро не запустит.
					const busyHere = here(account.id);
					const games = gamesOfAccount(account.id, store, instanceId);
					const id = `launch-pick-${account.id}`;
					return (
						<label
							key={account.id}
							htmlFor={id}
							className={cn(
								"-mx-2.5 flex h-12 items-center gap-3 rounded-lg px-2.5 transition-[background-color] duration-(--duration-fast) ease-out",
								busyHere ? "opacity-50" : "cursor-pointer hover:bg-accent",
							)}
						>
							<RadioGroupItem
								ref={account.id === selected ? selectedRef : undefined}
								id={id}
								value={account.id}
								disabled={busyHere}
							/>
							<AccountAvatar account={account} size={32} surface="popover" />
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate text-sm/5 font-medium">{account.username}</span>
								{busyHere ? (
									<span className="truncate text-xs text-muted-foreground">
										{t("launchPick.here")}
									</span>
								) : games.length ? (
									<span className="flex items-center gap-1.5 text-xs text-primary-text">
										<span
											aria-hidden
											className="size-1.5 shrink-0 rounded-full bg-primary"
										/>
										<span className="truncate">
											{games.length === 1
												? t("launchPick.elsewhere", { name: games[0].name })
												: t("launchPick.elsewhereMany", { count: games.length })}
										</span>
									</span>
								) : (
									<span
										className={cn(
											"truncate text-xs",
											account.needsRelogin
												? "text-destructive"
												: "text-muted-foreground",
										)}
									>
										{accountStatus(account)}
									</span>
								)}
							</span>
						</label>
					);
				})}
			</RadioGroup>

			{(running || !anyFree) && (
				<p className="mt-4 flex gap-2 text-[13px]/[18px] text-muted-foreground">
					<CircleAlert className="mt-px shrink-0 text-warning" />
					{anyFree ? t("launchPick.copyNote") : t("launchPick.allBusy")}
				</p>
			)}

			<div className="mt-6 flex items-center gap-2">
				<Button
					type="button"
					variant="ghost"
					className="mr-auto"
					onClick={() => {
						const target = pick.returnFocus;
						onDone(() => openAddAccountDialog(target));
					}}
				>
					<UserPlus />
					{t("launchPick.addAccount")}
				</Button>
				<Button type="button" variant="ghost" onClick={closeLaunchPick}>
					{t("common.cancel")}
				</Button>
				<Button
					type="submit"
					aria-disabled={!canPlay || undefined}
					className="aria-disabled:opacity-50"
				>
					<Play fill="currentColor" />
					{t("launchPick.play")}
				</Button>
			</div>
		</form>
	);
}
