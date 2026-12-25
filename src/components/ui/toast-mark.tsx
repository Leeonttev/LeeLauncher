import { CircleCheck, Info, LoaderCircle, OctagonX, TriangleAlert, X } from "lucide-react";
import * as React from "react";
import { cn } from "cn";
import { useTranslation } from "react-i18next";

export type ToastTone = "success" | "info" | "warning" | "error" | "loading";

const TONES: Record<ToastTone, { mark: string; timer: string; icon: React.ReactNode }> = {
	success: { mark: "bg-success-soft text-success", timer: "bg-success", icon: <CircleCheck /> },
	info: { mark: "bg-info-soft text-info", timer: "bg-info", icon: <Info /> },
	warning: { mark: "bg-warning-soft text-warning", timer: "bg-warning", icon: <TriangleAlert /> },
	error: { mark: "bg-destructive-soft text-destructive", timer: "bg-destructive", icon: <OctagonX /> },
	loading: {
		mark: "bg-info-soft text-info",
		timer: "bg-info",
		icon: <LoaderCircle className="animate-spin" />,
	},
};

/** Значок тоста на плитке тона и полоска оставшегося времени по низу тоста. `duration: null` — без полоски. */
export function ToastMark({
	tone,
	icon,
	duration,
}: {
	tone: ToastTone;
	icon?: React.ReactNode;
	duration: number | null;
}) {
	const style = TONES[tone];
	return (
		<>
			<span
				aria-hidden
				className={cn(
					"toast-mark flex size-10 items-center justify-center rounded-md [&_svg]:size-5",
					style.mark,
				)}
			>
				{icon ?? style.icon}
			</span>
			{duration !== null && (
				<span
					aria-hidden
					className="pointer-events-none absolute inset-0 overflow-clip rounded-[11px]"
				>
					<span
						className={cn(
							"toast-timer absolute inset-x-0 bottom-0 h-0.5 origin-left",
							style.timer,
						)}
						style={{ animationDuration: `${duration}ms` }}
					/>
				</span>
			)}
		</>
	);
}

/** Кнопка действия и крестик: свои, потому что sonner ставит крестик первым и Tab попадал бы сначала на него. */
export function ToastActions({
	action,
	closable,
	onClose,
}: {
	action?: { label: string; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void };
	closable: boolean;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	return (
		<>
			{action && (
				<button
					type="button"
					data-button
					data-action
					onClick={(event) => {
						action.onClick(event);
						if (!event.defaultPrevented) onClose();
					}}
				>
					{action.label}
				</button>
			)}
			{closable && (
				<button type="button" data-close-button aria-label={t("toasts.close")} onClick={onClose}>
					<X className="pointer-events-none size-4" />
				</button>
			)}
		</>
	);
}
