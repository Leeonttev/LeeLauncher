import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { CancelButton, FieldLabel, LogBox, MainButton, Note, ResultHeader } from "@/components/dialog-parts";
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
import { getAccounts } from "@/lib/accounts";
import { errorText, toAppError } from "@/lib/errors";
import {
	closeSkinDialog,
	confirmReplaceSkin,
	currentSkin,
	isHistorySkin,
	removeSkin,
	renameSkin,
	SKIN_NAME_MAX,
	skinDisplayName,
	takeOffSkin,
	useSkins,
	type SkinsStore,
	skinsAccount,
} from "@/lib/skins";

/** Пока диалог закрывается, его содержимое не должно опустеть. */
function useLast<T>(value: T | null): T | null {
	const [last, setLast] = useState(value);
	if (value !== null && value !== last) setLast(value);
	return value ?? last;
}

function restoreFocus(event: Event, target: HTMLElement | null) {
	if (!target?.isConnected) return;
	event.preventDefault();
	target.focus();
}

/** Один экземпляр на приложение, чтобы «Подробнее» из тоста работало на любой странице. */
export function SkinDialogs() {
	const store = useSkins();
	return (
		<>
			<RenameDialog store={store} />
			<RemoveDialog store={store} />
			<TakeOffDialog store={store} />
			<ReplaceDialog store={store} />
			<DetailsDialog store={store} />
		</>
	);
}

function RenameDialog({ store }: { store: SkinsStore }) {
	const { t } = useTranslation();
	const dialog = store.dialogs.kind === "rename" ? store.dialogs : null;
	const shown = useLast(dialog);
	const lastFocus = useRef<HTMLElement | null>(null);
	useEffect(() => {
		if (dialog) lastFocus.current = dialog.returnFocus;
	}, [dialog]);
	const [busy, setBusy] = useState(false);
	return (
		<Dialog
			open={Boolean(dialog)}
			onOpenChange={(next) => {
				if (!next && !busy) closeSkinDialog();
			}}
		>
			<DialogContent size={400} onCloseAutoFocus={(event) => restoreFocus(event, lastFocus.current)}>
				<DialogHeader>
					<DialogTitle>{t("skins.rename.title")}</DialogTitle>
					<DialogDescription className="sr-only">
						{shown ? skinDisplayName(shown.skin, skinsAccount()?.id ?? null) : null}
					</DialogDescription>
				</DialogHeader>
				{shown && (
					<RenameForm
						key={shown.session}
						id={shown.skin.id}
						current={skinDisplayName(shown.skin, skinsAccount()?.id ?? null)}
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
	const [error, setError] = useState<string | null>(null);
	const name = value.trim();
	const canSubmit = name.length >= 1 && name.length <= SKIN_NAME_MAX && name !== current && !busy;

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!canSubmit) return;
		setBusy(true);
		setError(null);
		try {
			await renameSkin(id, name);
			closeSkinDialog();
		} catch (err) {
			setError(errorText(toAppError(err)));
		} finally {
			setBusy(false);
		}
	};

	return (
		<form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-5">
			<div>
				<FieldLabel htmlFor="skin-name">{t("skins.rename.label")}</FieldLabel>
				<Input
					id="skin-name"
					autoFocus
					value={value}
					maxLength={SKIN_NAME_MAX}
					spellCheck={false}
					autoComplete="off"
					readOnly={busy}
					aria-invalid={Boolean(error) || undefined}
					aria-describedby={error ? "skin-name-error" : undefined}
					onFocus={(event) => event.currentTarget.select()}
					onChange={(event) => {
						setValue(event.target.value);
						setError(null);
					}}
				/>
				{error && (
					<Note id="skin-name-error" tone="destructive" role="alert" className="mt-1.5">
						{error}
					</Note>
				)}
			</div>
			<DialogFooter>
				<CancelButton blocked={busy} onClick={closeSkinDialog}>
					{t("common.cancel")}
				</CancelButton>
				<MainButton type="submit" busy={busy} blocked={!busy && !canSubmit}>
					{t("common.save")}
				</MainButton>
			</DialogFooter>
		</form>
	);
}

function RemoveDialog({ store }: { store: SkinsStore }) {
	const { t } = useTranslation();
	const dialog = store.dialogs.kind === "remove" ? store.dialogs : null;
	const shown = useLast(dialog);
	const lastFocus = useRef<HTMLElement | null>(null);
	const removedNext = useRef<{ next: string | null } | null>(null);
	useEffect(() => {
		if (dialog) lastFocus.current = dialog.returnFocus;
	}, [dialog]);

	const history = shown ? isHistorySkin(shown.skin) : false;
	const wornSomewhere =
		dialog !== null &&
		getAccounts().accounts.some((a) => currentSkin(store, a.id)?.skinId === dialog.skin.id);
	const text = useLast(
		dialog
			? history
				? t("skins.removeHistory.text")
				: wornSomewhere
					? t("skins.remove.textWorn")
					: t("skins.remove.text")
			: null,
	);
	const name = shown ? skinDisplayName(shown.skin, skinsAccount()?.id ?? null) : "";

	const remove = async (allowPermanent: boolean) => {
		if (!dialog) return null;
		const index = store.items.findIndex((skin) => skin.id === dialog.skin.id);
		const next = store.items[index + 1]?.id ?? store.items[index - 1]?.id ?? null;
		try {
			await removeSkin(dialog.skin.id, allowPermanent);
			removedNext.current = { next };
			return null;
		} catch (err) {
			return toAppError(err);
		}
	};

	return (
		<TrashDialog
			open={Boolean(dialog)}
			onClose={closeSkinDialog}
			title={history ? t("skins.removeHistory.title") : t("skins.remove.title", { name })}
			description={text ?? ""}
			permanentDescription={t("common.permanent.file", { name })}
			confirm={history ? t("skins.removeHistory.confirm") : undefined}
			remove={remove}
			onCloseAutoFocus={(event) => {
				const removed = removedNext.current;
				removedNext.current = null;
				if (!removed) {
					restoreFocus(event, lastFocus.current);
					return;
				}
				event.preventDefault();
				const card = removed.next
					? document.querySelector<HTMLElement>(`[data-skin-card="${removed.next}"]`)
					: null;
				(card ?? document.querySelector<HTMLElement>("[data-skins-add]"))?.focus();
			}}
		/>
	);
}

function TakeOffDialog({ store }: { store: SkinsStore }) {
	const { t } = useTranslation();
	const dialog = store.dialogs.kind === "takeOff" ? store.dialogs : null;
	const lastFocus = useRef<HTMLElement | null>(null);
	useEffect(() => {
		if (dialog) lastFocus.current = dialog.returnFocus;
	}, [dialog]);

	// Скина нет в библиотеке: вернуть его из лаунчера не получится.
	const unsaved = useLast(dialog ? currentSkin(store, dialog.accountId)?.skinId === null : null);

	const confirm = () => {
		const account = getAccounts().accounts.find((a) => a.id === dialog?.accountId);
		closeSkinDialog();
		if (account) void takeOffSkin(account);
	};

	return (
		<QuestionDialog
			open={Boolean(dialog)}
			onClose={closeSkinDialog}
			onCloseAutoFocus={(event) => restoreFocus(event, lastFocus.current)}
			title={t("skins.takeOff.title")}
			description={unsaved ? t("skins.takeOff.textUnsaved") : t("skins.takeOff.text")}
			note={unsaved && <Note tone="warning">{t("skins.takeOff.unsaved")}</Note>}
			confirm={t("skins.takeOff.confirm")}
			onConfirm={confirm}
		/>
	);
}

/** Текущий скин лаунчер не сохранил: замену подтверждает пользователь. */
function ReplaceDialog({ store }: { store: SkinsStore }) {
	const { t } = useTranslation();
	const dialog = store.dialogs.kind === "replace" ? store.dialogs : null;
	const lastFocus = useRef<HTMLElement | null>(null);
	useEffect(() => {
		if (dialog) lastFocus.current = dialog.returnFocus;
	}, [dialog]);

	return (
		<QuestionDialog
			open={Boolean(dialog)}
			onClose={closeSkinDialog}
			onCloseAutoFocus={(event) => restoreFocus(event, lastFocus.current)}
			title={t("skins.replace.title")}
			description={t("skins.replace.text")}
			confirm={t("skins.replace.confirm")}
			destructive
			onConfirm={() => {
				closeSkinDialog();
				if (dialog) confirmReplaceSkin(dialog);
			}}
		/>
	);
}

function DetailsDialog({ store }: { store: SkinsStore }) {
	const { t } = useTranslation();
	const dialog = useLast(store.dialogs.kind === "details" ? store.dialogs : null);
	const open = store.dialogs.kind === "details";
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) closeSkinDialog();
			}}
		>
			<DialogContent size={560} dismissOutside>
				<ResultHeader tone="destructive" title={dialog?.title}>
					<DialogDescription className="sr-only">{t("common.detailsTitle")}</DialogDescription>
				</ResultHeader>
				<LogBox title={t("common.detailsTitle")} copy={dialog?.details} className="max-h-[200px]">
					{dialog?.details}
				</LogBox>
				<DialogFooter>
					<Button autoFocus variant="secondary" onClick={closeSkinDialog}>
						{t("common.close")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
