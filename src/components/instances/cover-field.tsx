import { Crosshair, LoaderCircle } from "lucide-react";
import { useId, useRef, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FieldLabel, Note } from "@/components/dialog-parts";
import { CoverRadioGroup } from "@/components/instances/cover-picker";
import { SquareCover } from "@/components/instances/instance-cover";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useCoverDropTarget, type StudioCover } from "@/lib/cover-editor";
import { isCover, type CoverArt } from "@/lib/covers";
import { errorText } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** Выбор картинки для ещё не созданной сборки. */
export function CoverPickField({
	studio,
	dropArea,
	dropEnabled = true,
	label,
	className,
}: {
	studio: StudioCover;
	/** Куда можно перетащить картинку. */
	dropArea: RefObject<HTMLElement | null>;
	dropEnabled?: boolean;
	label?: string;
	className?: string;
}) {
	const { t } = useTranslation();
	const labelId = useId();
	const customRef = useRef<HTMLButtonElement>(null);
	// Пустая плитка «Своя» к закрытию окна кадра сменится картинкой.
	const tile = () => customRef.current;
	useCoverDropTarget(dropArea, (path) => studio.drop(path, tile), dropEnabled);
	return (
		<div className={className}>
			<FieldLabel id={labelId}>{label ?? t("createInstance.cover")}</FieldLabel>
			<CoverRadioGroup
				value={studio.value}
				labelledBy={labelId}
				onChange={studio.select}
				modpackArt={studio.modpackArt}
				customArt={studio.customArt}
				customBusy={studio.reading}
				customRef={customRef}
				onPickCustom={() => studio.pick(tile)}
				onEditCustom={() => studio.edit(tile)}
			/>
			<CoverStatus studio={studio} className="mt-2" />
		</div>
	);
}

/** Чтение файла и его ошибка — под плитками. */
export function CoverStatus({
	studio,
	className,
}: {
	studio: Pick<StudioCover, "reading" | "error">;
	className?: string;
}) {
	const { t } = useTranslation();
	if (studio.reading)
		return (
			<p
				role="status"
				className={cn("flex items-center gap-2 text-[13px]/[18px] text-muted-foreground", className)}
			>
				<LoaderCircle className="shrink-0 animate-spin" />
				{t("covers.custom.reading")}
			</p>
		);
	if (studio.error)
		return (
			<Note tone="destructive" role="alert" className={className}>
				{errorText(studio.error)}
			</Note>
		);
	return null;
}

/** Выбранная картинка крупно, её название и действия. */
export function CoverSummary({
	art,
	title,
	children,
	actions,
}: {
	art: CoverArt;
	title: string;
	children?: ReactNode;
	actions?: ReactNode;
}) {
	return (
		<div className="flex items-center gap-4">
			<SquareCover art={art} size={96} className="rounded-lg" />
			<div className="min-w-0 flex-1">
				<p className="truncate text-sm/5 font-medium">{title}</p>
				{children}
				{actions && <div className="mt-2 flex flex-wrap items-center gap-1">{actions}</div>}
			</div>
		</div>
	);
}

/** «Картинка сборки» для ещё не созданной сборки. */
export function CoverPickDialog({
	open,
	onOpenChange,
	studio,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	studio: StudioCover;
}) {
	const { t } = useTranslation();
	const contentRef = useRef<HTMLDivElement>(null);
	const { value } = studio;
	const change = (next: boolean) => {
		if (!next) studio.cancel();
		onOpenChange(next);
	};
	return (
		<Dialog open={open} onOpenChange={change}>
			<DialogContent
				ref={contentRef}
				zoom={false}
				dismissOutside
				onOpenAutoFocus={(event) => {
					const checked = contentRef.current?.querySelector<HTMLElement>("[aria-checked=true]");
					if (!checked) return;
					event.preventDefault();
					checked.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("instance.settings.cover.title")}</DialogTitle>
					<DialogDescription className="sr-only">{t("createInstance.cover")}</DialogDescription>
				</DialogHeader>
				<CoverSummary
					art={studio.art}
					title={isCover(value) ? t(`covers.${value}`) : t(`covers.${value}.name`)}
					actions={
						value === "custom" && (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								onClick={(event) => studio.edit(event.currentTarget)}
							>
								<Crosshair />
								{t("instance.settings.cover.adjust")}
							</Button>
						)
					}
				/>
				<CoverPickField studio={studio} dropArea={contentRef} label={t("covers.ready")} />
				<DialogFooter>
					<Button type="button" variant="secondary" onClick={() => change(false)}>
						{t("common.done")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
