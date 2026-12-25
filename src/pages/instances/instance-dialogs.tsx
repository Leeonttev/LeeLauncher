import { FolderOpen, LoaderCircle, MessageSquareText } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
	CancelButton,
	FieldLabel,
	LogBox,
	MainButton,
	Note,
	QuietButton,
	ResultHeader,
} from "@/components/dialog-parts";
import { FeedbackForm } from "@/components/feedback/feedback-form";
import { QuestionDialog } from "@/components/question-dialog";
import { TrashDialog } from "@/components/trash-dialog";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { GameAccount } from "@/components/instances/game-account";
import { useShownAccount } from "@/components/instances/instance-text";
import { useAccounts } from "@/lib/accounts";
import { cancelFeedback, startFeedback, useFeedback } from "@/lib/feedback";
import { i18nText } from "@/lib/feedback-text";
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
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/** Один экземпляр на приложение. */
export function InstanceDialogs() {
	const dialogs = useInstanceDialogs();
	return (
		<>
			<RenameDialog dialogs={dialogs} />
			<ConfirmDialog dialogs={dialogs} />
			<RemoveInstanceDialog dialogs={dialogs} />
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
	const [busy, setBusy] = useState(false);
	const open = dialogs.open && dialogs.kind === "rename" && Boolean(instance);
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) closeInstanceDialog();
			}}
		>
			<DialogContent size={400} onCloseAutoFocus={restoreInstanceDialogFocus}>
				<DialogHeader>
					<DialogTitle>{t("instance.renameDialog.title")}</DialogTitle>
					<DialogDescription className="sr-only">{instance?.name}</DialogDescription>
				</DialogHeader>
				{instance && dialogs.kind === "rename" && (
					<RenameForm
						key={dialogs.session}
						id={instance.id}
						current={instance.name}
						busy={busy}
						setBusy={setBusy}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function RenameForm({
	id,
	current,
	busy,
	setBusy,
}: {
	id: string;
	current: string;
	busy: boolean;
	setBusy: (busy: boolean) => void;
}) {
	const { t } = useTranslation();
	const [value, setValue] = useState(current);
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
		<form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-5">
			<div>
				<FieldLabel htmlFor="rename-name">{t("instance.settings.name.title")}</FieldLabel>
				<Input
					id="rename-name"
					autoFocus
					value={value}
					maxLength={64}
					spellCheck={false}
					autoComplete="off"
					readOnly={busy}
					aria-invalid={(touched && empty) || undefined}
					aria-describedby={touched && empty ? "rename-error" : undefined}
					onFocus={(e) => e.currentTarget.select()}
					onChange={(e) => {
						setValue(e.target.value);
						setTouched(true);
					}}
				/>
				{touched && empty && (
					<Note id="rename-error" tone="destructive" className="mt-1.5">
						{t("createInstance.nameRequired")}
					</Note>
				)}
			</div>
			<DialogFooter>
				<CancelButton blocked={busy} onClick={closeInstanceDialog}>
					{t("common.cancel")}
				</CancelButton>
				<MainButton type="submit" busy={busy} blocked={empty || trimmed === current}>
					{t("common.save")}
				</MainButton>
			</DialogFooter>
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
	const kind = dialogs.kind === "stop" || dialogs.kind === "reinstall" ? dialogs.kind : null;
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
	}[kind];

	const confirm = async () => {
		if (!instance || busy) return;
		setBusy(true);
		if (kind === "stop") await stopInstance(instance.id, dialogs.stopKey ?? undefined);
		else void installInstance(instance.id, "reinstall");
		setBusy(false);
		closeInstanceDialog();
	};

	return (
		<QuestionDialog
			open={open}
			onClose={closeInstanceDialog}
			onCloseAutoFocus={restoreInstanceDialogFocus}
			title={text.title}
			description={text.description}
			confirm={text.confirm}
			destructive={kind === "stop"}
			busy={busy}
			onConfirm={() => void confirm()}
		/>
	);
}

function RemoveInstanceDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const instance = useDialogInstance(dialogs);
	const name = instance?.name ?? "";
	return (
		<TrashDialog
			open={dialogs.open && dialogs.kind === "remove" && Boolean(instance)}
			onClose={closeInstanceDialog}
			title={t("instance.deleteDialog.title", { name })}
			description={t("instance.deleteDialog.description")}
			permanentDescription={t("instance.deleteDialog.permanentDescription", { name })}
			inUse={t("instance.deleteDialog.inUse")}
			remove={async (permanent) => (instance ? removeInstance(instance.id, permanent) : null)}
			onRemoved={() => {
				if (dialogs.leaveAfterRemove) navigate("/instances", { replace: true });
			}}
			onCloseAutoFocus={restoreInstanceDialogFocus}
		/>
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
		<QuestionDialog
			open={open}
			onClose={closeInstanceDialog}
			onCloseAutoFocus={restoreInstanceDialogFocus}
			title={t("sessions.stopAllConfirm.title")}
			description={t("sessions.stopAllConfirm.description", { count: Math.max(count, 1) })}
			confirm={t("sessions.stopAllConfirm.action")}
			destructive
			busy={busy}
			onConfirm={() => void confirm()}
		/>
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
		<QuestionDialog
			open={open}
			onClose={closeInstanceDialog}
			onCloseAutoFocus={restoreInstanceDialogFocus}
			title={t("instance.stopMany.title", { name: instance?.name ?? "" })}
			description={t("instance.stopMany.description", { count: Math.max(copies.length, 1) })}
			confirm={t("instance.stopMany.stopAll")}
			confirmRef={stopAllRef}
			destructive
			busy={stoppingAll}
			onConfirm={() => void stopAll()}
		>
			<ul ref={listRef} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
				<AnimatePresence initial={false}>
					{copies.map((copy) => (
						<motion.li
							key={copy.key}
							exit={{ opacity: 0 }}
							transition={{ duration: 0.12 }}
							className="flex h-13 shrink-0 items-center gap-3"
						>
							<CopyRow
								copy={copy}
								now={now}
								busy={Boolean(stopping[copy.key])}
								blocked={stoppingAll}
								onStop={(button) => void stopOne(copy, button)}
							/>
						</motion.li>
					))}
				</AnimatePresence>
			</ul>
		</QuestionDialog>
	);
}

function CopyRow({
	copy,
	now,
	busy,
	blocked,
	onStop,
}: {
	copy: ProcessInfo;
	now: number;
	busy: boolean;
	blocked: boolean;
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
					surface="dialog"
				/>
			)}
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-sm/5 font-medium">{nick}</span>
				<span
					className={cn(
						"truncate text-[13px]/[18px]",
						copy.phase === "running" ? "text-primary-text" : "text-muted-foreground",
					)}
				>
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
				aria-disabled={busy || blocked || undefined}
				className="aria-disabled:pointer-events-none aria-disabled:opacity-45"
				onClick={(e) => onStop(e.currentTarget)}
			>
				{busy && <LoaderCircle className="animate-spin" />}
				{t("instance.stopDialog.confirm")}
			</Button>
		</>
	);
}

function lineTone(line: string): string | null {
	if (/\b(ERROR|FATAL)\b|Exception|^\s*Caused by:/.test(line)) return "text-destructive";
	return /\bWARN(ING)?\b/.test(line) ? "text-warning" : null;
}

const CRASH_CAUSES_ID = "crash-causes";

function CrashDialog({ dialogs }: { dialogs: DialogsState }) {
	const { t } = useTranslation();
	const open = dialogs.open && dialogs.kind === "crash";
	const crash = dialogs.crash;
	const store = useInstances();
	const crashAccount = useShownAccount(crash?.account ?? null);
	const crashName = store.instances.find((i) => i.id === dialogs.instanceId)?.name ?? null;
	const log = crash?.lines.join("\n") ?? "";
	const about = [
		crashAccount ? null : crashName,
		crash?.exitCode != null ? t("instance.crash.exitCode", { code: crash.exitCode }) : null,
	].filter(Boolean);
	const instanceId = dialogs.instanceId;
	const { sending } = useFeedback();
	// Письмо автору заменяет окно; номер открытия — чтобы новый вылет начинался с лога.
	const [writing, setWriting] = useState<number | null>(null);
	const [returned, setReturned] = useState<number | null>(null);
	const form = writing === dialogs.session;

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (next || (form && sending)) return;
				if (form) cancelFeedback();
				closeInstanceDialog();
			}}
		>
			<DialogContent
				size={form ? 480 : 560}
				dismissOutside={!form}
				aria-describedby={form ? undefined : CRASH_CAUSES_ID}
				onCloseAutoFocus={restoreInstanceDialogFocus}
			>
				{form ? (
					<FeedbackForm
						text={i18nText(t)}
						instanceId={instanceId ?? undefined}
						accountId={crash?.key ?? undefined}
						back
						onClose={() => {
							setWriting(null);
							setReturned(dialogs.session);
						}}
						onSent={() => {
							closeInstanceDialog();
							toast.success(t("feedback.sent"));
						}}
					/>
				) : (
					<>
						<ResultHeader tone="destructive" title={t("instance.crash.title")}>
							<div className="flex min-w-0 items-center text-sm/5 text-muted-foreground">
								{crashAccount && (
									<>
										{crashName && (
											<span aria-hidden className="min-w-0 truncate whitespace-pre">
												{`${crashName} · `}
											</span>
										)}
										<GameAccount account={crashAccount} />
										<span className="sr-only">
											{crashName
												? t("toasts.sessionAs", {
														name: crashName,
														nick: crashAccount.username,
													})
												: crashAccount.username}
										</span>
									</>
								)}
								{about.length > 0 && (
									<span className="shrink-0 whitespace-pre">
										{(crashAccount ? " · " : "") + about.join(" · ")}
									</span>
								)}
							</div>
						</ResultHeader>
						<DialogDescription id={CRASH_CAUSES_ID} className="-mb-2 text-foreground">
							{t("instance.crash.causes")}
						</DialogDescription>
						<LogBox
							title={t("instance.crash.logTitle")}
							tail
							copy={log || undefined}
							className={
								log
									? "h-[204px]"
									: "h-[60px] font-sans text-[13px]/[18px] text-muted-foreground"
							}
							actions={
								instanceId && (
									<QuietButton onClick={() => void openInstanceFolder(instanceId)}>
										<FolderOpen />
										{t("instance.crash.logsFolder")}
									</QuietButton>
								)
							}
						>
							{log
								? crash?.lines.map((line, index) => (
										<span key={index} className={cn("block", lineTone(line))}>
											{line || " "}
										</span>
									))
								: crash?.recovered
									? t("log.recovered")
									: t("instance.crash.emptyLog")}
						</LogBox>
						<DialogFooter>
							<Button
								autoFocus={returned !== dialogs.session}
								variant="secondary"
								onClick={closeInstanceDialog}
							>
								{t("common.close")}
							</Button>
							<Button
								autoFocus={returned === dialogs.session}
								variant="secondary"
								onClick={() => {
									startFeedback();
									setWriting(dialogs.session);
								}}
							>
								<MessageSquareText />
								{t("feedback.title")}
							</Button>
						</DialogFooter>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
}
