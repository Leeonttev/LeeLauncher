import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Note } from "@/components/dialog-parts";
import { QuestionDialog } from "@/components/question-dialog";
import { errorText, type AppError } from "@/lib/errors";

type TrashDialogProps = {
	open: boolean;
	onClose: () => void;
	title: string;
	/** У одного файла — его имя. */
	description: string;
	/** Второй вопрос, когда можно только насовсем; без него — «{description}. Вернуть будет нельзя». */
	permanentDescription?: string;
	/** Надпись главной кнопки, если это не «Удалить». */
	confirm?: string;
	/** Текст ошибки «файл занят». */
	inUse?: string;
	/** `null` — удалено. `trash_unavailable` спросит ещё раз и повторит с `true`. */
	remove: (allowPermanent: boolean) => Promise<AppError | null>;
	/** До закрытия окна. */
	onRemoved?: () => void;
	onCloseAutoFocus?: (event: Event) => void;
};

/** Удаление файлов; если вернуть их будет нельзя — отдельный вопрос, удалять ли насовсем. */
export function TrashDialog({
	open,
	onClose,
	title,
	description,
	permanentDescription,
	confirm: confirmLabel,
	inUse,
	remove,
	onRemoved,
	onCloseAutoFocus,
}: TrashDialogProps) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<AppError | null>(null);
	const [permanent, setPermanent] = useState(false);
	const [wasOpen, setWasOpen] = useState(open);
	// Пока окно закрывается, удалённого уже нет: держим прежний текст.
	const [kept, setKept] = useState({ title, description, permanentDescription, confirmLabel });
	const cancelRef = useRef<HTMLButtonElement>(null);

	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) {
			setPermanent(false);
			setError(null);
		}
	}
	if (
		open &&
		!busy &&
		(kept.title !== title ||
			kept.description !== description ||
			kept.permanentDescription !== permanentDescription ||
			kept.confirmLabel !== confirmLabel)
	)
		setKept({ title, description, permanentDescription, confirmLabel });

	useEffect(() => {
		if (permanent) cancelRef.current?.focus();
	}, [permanent]);

	const confirm = async () => {
		if (busy) return;
		setBusy(true);
		setError(null);
		const failed = await remove(permanent);
		setBusy(false);
		if (failed === null) {
			onRemoved?.();
			onClose();
		} else if (failed.code === "trash_unavailable" && !permanent) setPermanent(true);
		else setError(failed);
	};

	return (
		<QuestionDialog
			open={open}
			onClose={onClose}
			cancelRef={cancelRef}
			title={permanent ? t("common.permanent.title") : kept.title}
			description={
				permanent
					? (kept.permanentDescription ?? t("common.permanent.file", { name: kept.description }))
					: kept.description
			}
			note={
				error && (
					<Note tone="destructive" role="alert">
						{error.code === "file_in_use" && inUse ? inUse : errorText(error)}
					</Note>
				)
			}
			destructive
			busy={busy}
			confirm={permanent ? t("common.permanent.confirm") : (kept.confirmLabel ?? t("common.remove"))}
			onConfirm={() => void confirm()}
			onCloseAutoFocus={onCloseAutoFocus}
		/>
	);
}
