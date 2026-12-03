import { Check, Copy, FolderOpen, LoaderCircle, OctagonX, Square } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { GameAccount } from "@/components/instances/game-account";
import { useShownAccount } from "@/components/instances/instance-text";
import { useAccounts } from "@/lib/accounts";
import { formatDuration } from "@/lib/format";
import {
	allCopies,
	closeInstanceDialog,
	copiesOf,
	installInstance,
	processOf,
	openInstanceFolder,
	removeInstance,
	restoreInstanceDialogFocus,
	stopAllGames,
	stopInstance,
	updateInstance,
	useInstanceDialogs,
	useInstances,
	useNow,
	type InstanceDialogs as DialogsState,
	type ProcessInfo,
} from "@/lib/instances";
import { navigate } from "@/lib/router";

/** Один экземпляр на приложение. */
export function InstanceDialogs() {
	const dialogs = useInstanceDialogs();
	return (
		<>
			<RenameDialog dialogs={dialogs} />
			<ConfirmDialog dialogs={dialogs} />
			<StopManyDialog dialogs={dialogs} />
			<StopAllDialog dialogs={dialogs} />
			<CrashDialog dialogs={dialogs} />
		</>
	);
}

function useDialogInstance(dialogs: DialogsState) {
	const store = useInstances();
	return store.instances.find((i) => i.id === dialogs.instanceId) ?? null;
}

function RenameDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const instance = useDialogInstance(dialogs);
	const open = dialogs.open && dialogs.kind === "rename" && Boolean(instance);
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) closeInstanceDialog();
			}}
		>
			<DialogContent
				className="w-[400px] max-w-[calc(100vw-2rem)] gap-0 p-6 sm:max-w-[400px]"
				onCloseAutoFocus={restoreInstanceDialogFocus}
			>
				<DialogTitle className="pr-10">{t("instance.renameDialog.title")}</DialogTitle>
				<DialogDescription className="sr-only">{instance?.name}</DialogDescription>
				{instance && dialogs.kind === "rename" && (
					<RenameForm key={dialogs.session} id={instance.id} current={instance.name} />
				)}
			</DialogContent>
		</Dialog>
	);
}

function RenameForm({ id, current }: { id: string; current: string }) {
	const { t } = useTranslation();
	const [value, setValue] = useState(current);
	const [busy, setBusy] = useState(false);
	const [touched, setTouched] = useState(false);
	const trimmed = value.trim();
	const empty = trimmed === "";

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setTouched(true);
		if (empty || trimmed === current || busy) return;
		setBusy(true);
		const updated = await updateInstance(id, { name: trimmed });
		setBusy(false);
		if (updated) closeInstanceDialog();
	};

	return (
		<form onSubmit={(e) => void submit(e)} noValidate>
			<Input
				autoFocus
				value={value}
				maxLength={64}
				spellCheck={false}
				autoComplete="off"
				disabled={busy}
				aria-label={t("instance.settings.name.title")}
				aria-invalid={(touched && empty) || undefined}
				aria-describedby={touched && empty ? "rename-error" : undefined}
				className="mt-5 h-10"
				onFocus={(e) => e.currentTarget.select()}
				onChange={(e) => setValue(e.target.value)}
				onBlur={() => setTouched(true)}
			/>
			{touched && empty && (
				<p
					id="rename-error"
					className="mt-2 flex items-center gap-1.5 text-[13px]/[18px] text-destructive"
				>
					<OctagonX className="shrink-0" />
					{t("createInstance.nameRequired")}
				</p>
			)}
			<div className="mt-6 flex justify-end gap-2">
				<Button type="button" variant="ghost" disabled={busy} onClick={closeInstanceDialog}>
					{t("common.cancel")}
				</Button>
				<Button type="submit" disabled={busy || empty || trimmed === current}>
					{busy && <LoaderCircle className="animate-spin" />}
					{t("common.save")}
				</Button>
			</div>
		</form>
	);
}

function ConfirmDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const instance = useDialogInstance(dialogs);
	const store = useInstances();
	const stopCopy =
		dialogs.instanceId && dialogs.stopKey !== null
			? processOf(dialogs.instanceId, dialogs.stopKey, store)
			: null;
	const gameAccount = useShownAccount(stopCopy?.account ?? null);
	const [busy, setBusy] = useState(false);
	const kind =
		dialogs.kind === "stop" || dialogs.kind === "reinstall" || dialogs.kind === "remove"
			? dialogs.kind
			: null;
	const open = dialogs.open && kind !== null && Boolean(instance);
	if (!kind) return null;
	const name = instance?.name ?? "";

	const text = {
		stop: {
			title: t("instance.stopDialog.titleNamed", { name }),
			description: gameAccount
				? t("instance.stopDialog.descriptionAs", { nick: gameAccount.username })
				: t("instance.stopDialog.description"),
			confirm: t("instance.stopDialog.confirm"),
		},
		reinstall: {
			title: t("instance.reinstallDialog.title", { name }),
			description: t("instance.reinstallDialog.description"),
			confirm: t("instance.reinstallDialog.confirm"),
		},
		remove: {
			title: t("instance.deleteDialog.title", { name }),
			description: t("instance.deleteDialog.description"),
			confirm: t("instance.deleteDialog.confirm"),
		},
	}[kind];

	const confirm = async () => {
		if (!instance) return;
		setBusy(true);
		if (kind === "stop") await stopInstance(instance.id, dialogs.stopKey ?? undefined);
		else if (kind === "reinstall") void installInstance(instance.id, "reinstall");
		else if ((await removeInstance(instance.id)) && dialogs.leaveAfterRemove) {
			navigate("/instances", { replace: true });
		}
		setBusy(false);
		closeInstanceDialog();
	};

	return (
		<AlertDialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) closeInstanceDialog();
			}}
		>
			<AlertDialogContent
				className="max-w-[400px] gap-6 sm:max-w-[400px] data-[size=default]:sm:max-w-[400px]"
				onCloseAutoFocus={restoreInstanceDialogFocus}
				onEscapeKeyDown={(e) => busy && e.preventDefault()}
			>
				<AlertDialogHeader className="gap-2">
					<AlertDialogTitle className="break-words">{text.title}</AlertDialogTitle>
					<AlertDialogDescription className="text-sm text-muted-foreground">
						{text.description}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel autoFocus disabled={busy}>
						{t("common.cancel")}
					</AlertDialogCancel>
					<Button
						variant={kind === "reinstall" ? "default" : "destructive"}
						disabled={busy}
						onClick={() => void confirm()}
					>
						{busy && <LoaderCircle className="animate-spin" />}
						{text.confirm}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** «Остановить все»: все игры всех сборок и аккаунтов. */
function StopAllDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const store = useInstances();
	const count = allCopies(store).length;
	const [busy, setBusy] = useState(false);
	const open = dialogs.open && dialogs.kind === "stopAll";

	// Игры закончились сами, пока окно открыто.
	useEffect(() => {
		if (open && !busy && count === 0) closeInstanceDialog();
	}, [open, busy, count]);

	const confirm = async () => {
		if (busy) return;
		setBusy(true);
		await stopAllGames();
		setBusy(false);
		closeInstanceDialog();
	};

	return (
		<AlertDialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) closeInstanceDialog();
			}}
		>
			<AlertDialogContent
				className="max-w-[400px] gap-6 sm:max-w-[400px] data-[size=default]:sm:max-w-[400px]"
				onCloseAutoFocus={restoreInstanceDialogFocus}
				onEscapeKeyDown={(e) => busy && e.preventDefault()}
			>
				<AlertDialogHeader className="gap-2">
					<AlertDialogTitle>{t("sessions.stopAllConfirm.title")}</AlertDialogTitle>
					<AlertDialogDescription className="text-sm text-muted-foreground">
						{t("sessions.stopAllConfirm.description", { count: Math.max(count, 1) })}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel
						autoFocus
						aria-disabled={busy || undefined}
						onClick={(e) => busy && e.preventDefault()}
					>
						{t("common.cancel")}
					</AlertDialogCancel>
					<Button
						variant="destructive"
						aria-disabled={busy || undefined}
						onClick={() => void confirm()}
					>
						{busy && <LoaderCircle className="animate-spin" />}
						{t("sessions.stopAllConfirm.action")}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** Остановка, когда идёт несколько копий сборки: каждая отдельно или все сразу. */
function StopManyDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const instance = useDialogInstance(dialogs);
	const store = useInstances();
	const copies = dialogs.instanceId ? copiesOf(dialogs.instanceId, store) : [];
	const open = dialogs.open && dialogs.kind === "stopMany" && Boolean(instance);
	const [stopping, setStopping] = useState<Record<string, true>>({});
	const [stoppingAll, setStoppingAll] = useState(false);
	const now = useNow(open);
	const listRef = useRef<HTMLUListElement>(null);
	const stopAllRef = useRef<HTMLButtonElement>(null);
	const empty = copies.length === 0;

	// Остановили все копии — окно больше не нужно.
	useEffect(() => {
		if (open && empty) closeInstanceDialog();
	}, [open, empty]);

	const stopOne = async (copy: ProcessInfo, button: HTMLElement) => {
		if (!instance || stopping[copy.key] || stoppingAll) return;
		// Строка исчезнет вместе с кнопкой: фокус — на кнопку соседней строки, иначе на «Остановить все».
		if (button.contains(document.activeElement)) {
			const buttons = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-stop-copy]") ?? [])];
			const index = buttons.indexOf(button);
			const next = buttons[index + 1] ?? buttons[index - 1] ?? null;
			(next ?? stopAllRef.current)?.focus();
		}
		setStopping((prev) => ({ ...prev, [copy.key]: true }));
		await stopInstance(instance.id, copy.key);
		setStopping((prev) => {
			const next = { ...prev };
			delete next[copy.key];
			return next;
		});
	};

	const stopAll = async () => {
		if (!instance || stoppingAll) return;
		setStoppingAll(true);
		await stopInstance(instance.id);
		setStoppingAll(false);
		closeInstanceDialog();
	};

	return (
		<AlertDialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !stoppingAll) closeInstanceDialog();
			}}
		>
			<AlertDialogContent
				className="max-w-[460px] gap-6 sm:max-w-[460px] data-[size=default]:sm:max-w-[460px]"
				onCloseAutoFocus={restoreInstanceDialogFocus}
				onEscapeKeyDown={(e) => stoppingAll && e.preventDefault()}
			>
				<AlertDialogHeader className="gap-2">
					<AlertDialogTitle className="break-words">
						{t("instance.stopMany.title", { name: instance?.name ?? "" })}
					</AlertDialogTitle>
					<AlertDialogDescription className="text-sm text-muted-foreground">
						{t("instance.stopMany.description", { count: Math.max(copies.length, 1) })}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<ul ref={listRef} className="-my-2 flex flex-col">
					<AnimatePresence initial={false}>
						{copies.map((copy) => (
							<motion.li
								key={copy.key}
								exit={{ opacity: 0 }}
								transition={{ duration: 0.12 }}
								className="flex h-12 items-center gap-3"
							>
								<CopyRow
									copy={copy}
									now={now}
									busy={Boolean(stopping[copy.key]) || stoppingAll}
									onStop={(button) => void stopOne(copy, button)}
								/>
							</motion.li>
						))}
					</AnimatePresence>
				</ul>
				<AlertDialogFooter>
					<AlertDialogCancel
						autoFocus
						aria-disabled={stoppingAll || undefined}
						className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
					>
						{t("common.cancel")}
					</AlertDialogCancel>
					<Button
						ref={stopAllRef}
						variant="destructive"
						aria-disabled={stoppingAll || undefined}
						className="aria-disabled:pointer-events-none"
						onClick={() => void stopAll()}
					>
						{stoppingAll && <LoaderCircle className="animate-spin" />}
						{t("instance.stopMany.stopAll")}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function CopyRow({
	copy,
	now,
	busy,
	onStop,
}: {
	copy: ProcessInfo;
	now: number;
	busy: boolean;
	onStop: (button: HTMLElement) => void;
}) {
	const { t } = useTranslation();
	const accounts = useAccounts();
	const account = copy.account;
	const saved = account ? accounts.accounts.find((a) => a.id === account.id) : undefined;
	const nick = account?.username ?? t("instance.stopMany.unknown");
	const seconds = copy.startedAt ? Math.max(0, Math.floor((now - copy.startedAt) / 1000)) : 0;
	return (
		<>
			{account && (
				<AccountAvatar
					account={saved ?? { ...account, needsRelogin: false }}
					size={32}
					showStatus={false}
					surface="popover"
				/>
			)}
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-sm/5 font-medium">{nick}</span>
				<span className="truncate text-xs text-muted-foreground tabular-nums">
					{copy.phase === "running"
						? t("instance.stopMany.playing", { duration: formatDuration(seconds) })
						: t("instance.launching")}
				</span>
			</span>
			<Button
				variant="destructive"
				size="sm"
				aria-label={t("instance.stopMany.stopAs", { nick })}
				data-stop-copy
				aria-disabled={busy || undefined}
				className="aria-disabled:pointer-events-none"
				onClick={(e) => onStop(e.currentTarget)}
			>
				{busy ? <LoaderCircle className="animate-spin" /> : <Square />}
				{t("instance.stopDialog.confirm")}
			</Button>
		</>
	);
}

function CrashDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const open = dialogs.open && dialogs.kind === "crash";
	const crash = dialogs.crash;
	const store = useInstances();
	const crashAccount = useShownAccount(crash?.account ?? null);
	const crashName = store.instances.find((i) => i.id === dialogs.instanceId)?.name ?? null;
	const [copied, setCopied] = useState(false);
	const log = crash?.lines.join("\n") ?? "";

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timer);
	}, [copied]);

	const copy = () => {
		navigator.clipboard.writeText(log).then(
			() => setCopied(true),
			() => toast.error(t("errors.fallback")),
		);
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) closeInstanceDialog();
			}}
		>
			<DialogContent className="w-[520px] max-w-[calc(100vw-2rem)] gap-0 p-6 sm:max-w-[520px]">
				<DialogTitle className="pr-10">{t("instance.crash.title")}</DialogTitle>
				{crashAccount && (
					<p className="mt-1 flex min-w-0 items-center text-sm text-muted-foreground">
						<GameAccount account={crashAccount} />
						{crashName && (
							<span aria-hidden className="min-w-0 truncate whitespace-pre">
								{` · ${crashName}`}
							</span>
						)}
						<span className="sr-only">
							{crashName
								? t("toasts.sessionAs", { name: crashName, nick: crashAccount.username })
								: crashAccount.username}
						</span>
					</p>
				)}
				<DialogDescription className="mt-2 text-sm text-muted-foreground">
					{crash?.exitCode != null
						? t("instance.crash.description", { code: crash.exitCode })
						: t("instance.crash.descriptionNoCode")}
				</DialogDescription>
				{log ? (
					<pre className="mt-4 max-h-60 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs/[18px] break-all whitespace-pre-wrap select-text">
						{log}
					</pre>
				) : (
					<p className="mt-4 text-[13px]/[18px] text-muted-foreground">
						{crash?.recovered ? t("log.recovered") : t("instance.crash.emptyLog")}
					</p>
				)}
				<div className="mt-6 flex items-center gap-2">
					{log && (
						<Button variant="ghost" onClick={copy}>
							{copied ? <Check /> : <Copy />}
							{copied ? t("common.copied") : t("common.copy")}
						</Button>
					)}
					{dialogs.instanceId && (
						<Button
							variant="outline"
							className="ml-auto"
							onClick={() => {
								if (dialogs.instanceId) void openInstanceFolder(dialogs.instanceId);
							}}
						>
							<FolderOpen />
							{t("instance.crash.logsFolder")}
						</Button>
					)}
					<Button
						autoFocus
						className={dialogs.instanceId ? undefined : "ml-auto"}
						onClick={closeInstanceDialog}
					>
						{t("common.done")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
