import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { MainButton } from "@/components/dialog-parts";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { lastPageFocus } from "@/lib/last-focus";

type QuestionDialogProps = {
	open: boolean;
	/** Пока занято, не вызывается. */
	onClose: () => void;
	title: ReactNode;
	description: ReactNode;
	/** Примечания под текстом. */
	note?: ReactNode;
	/** Список под заголовком. */
	children?: ReactNode;
	/** По умолчанию «Отмена». */
	cancel?: ReactNode;
	confirm: ReactNode;
	/** Опасное — красное, остальное — голубое. */
	destructive?: boolean;
	busy?: boolean;
	/** Согласиться пока нельзя, причина — в примечании. */
	blocked?: boolean;
	size?: 400 | 480;
	onConfirm: () => void;
	onCloseAutoFocus?: (event: Event) => void;
	cancelRef?: Ref<HTMLButtonElement>;
	confirmRef?: Ref<HTMLButtonElement>;
};

/** Вопрос с двумя кнопками. Фокус на «Отмене», закрыть щелчком мимо нельзя. */
export function QuestionDialog({
	open,
	onClose,
	title,
	description,
	note,
	children,
	cancel,
	confirm,
	destructive,
	busy = false,
	blocked,
	size = 400,
	onConfirm,
	onCloseAutoFocus,
	cancelRef,
	confirmRef,
}: QuestionDialogProps) {
	const { t } = useTranslation();
	const opener = useRef<HTMLElement | null>(null);
	useEffect(() => {
		if (open) opener.current = lastPageFocus();
	}, [open]);
	return (
		<AlertDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
			<AlertDialogContent
				size={size}
				onCloseAutoFocus={(event) => {
					onCloseAutoFocus?.(event);
					if (event.defaultPrevented && document.activeElement !== document.body) return;
					if (!opener.current?.isConnected) return;
					event.preventDefault();
					opener.current.focus();
				}}
				onEscapeKeyDown={(event) => busy && event.preventDefault()}
			>
				<AlertDialogHeader>
					<AlertDialogTitle aria-live="polite">{title}</AlertDialogTitle>
					<AlertDialogDescription aria-live="polite">{description}</AlertDialogDescription>
					{note && <div className="mt-1.5 flex flex-col gap-1.5">{note}</div>}
				</AlertDialogHeader>
				{children}
				<AlertDialogFooter>
					<AlertDialogCancel
						ref={cancelRef}
						autoFocus
						aria-disabled={busy || undefined}
						onClick={(event) => busy && event.preventDefault()}
					>
						{cancel ?? t("common.cancel")}
					</AlertDialogCancel>
					<MainButton
						ref={confirmRef}
						variant={destructive ? "destructive" : "default"}
						busy={busy}
						blocked={blocked}
						// Второй щелчок двойного не согласие: фокус остаётся на «Отмене», действия нет.
						onMouseDown={(event) => destructive && event.detail > 1 && event.preventDefault()}
						onClick={(event) => !(destructive && event.detail > 1) && onConfirm()}
					>
						{confirm}
					</MainButton>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
