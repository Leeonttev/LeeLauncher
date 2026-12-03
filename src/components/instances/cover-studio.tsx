import { CircleX, LoaderCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CoverRadioGroup } from "@/components/instances/cover-picker";
import { CoverIcon, CoverImage } from "@/components/instances/instance-cover";
import { useAppearance } from "@/lib/appearance";
import { useCoverDropTarget, type StudioCover } from "@/lib/cover-editor";
import { artKey } from "@/lib/covers";
import { errorText } from "@/lib/errors";

/** Закреплён верх окна, а не центр: когда форма меняет высоту, поля выше изменения стоят на месте. */
export const STUDIO_DIALOG_CLASS =
	"top-[max(1rem,round(down,50%_-_288px,1px))] block h-fit w-[803px] max-w-[calc(100vw-2rem)] translate-y-0 gap-0 overflow-clip p-0 sm:max-w-[803px]";
export const STUDIO_SCROLL_CLASS =
	"max-h-[calc(100vh_-_max(1rem,50vh_-_288px)_-_1rem_-_2px)] overflow-y-auto";
export const STUDIO_GRID_CLASS = "grid grid-cols-[401px_400px]";

export function CoverStudio({
	studio,
	eyebrow,
	title,
	media,
	disabled = false,
}: {
	studio: StudioCover;
	eyebrow: string;
	title: string;
	/** Слева от надзаголовка; у значка на его месте сам значок. */
	media?: ReactNode;
	/** Форма отправляется: перетаскивание картинки не принимается. */
	disabled?: boolean;
}) {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const labelId = useId();
	const statusId = useId();
	const columnRef = useRef<HTMLDivElement>(null);
	const customRef = useRef<HTMLButtonElement>(null);
	const { art, value } = studio;
	const tile = () => customRef.current;
	useCoverDropTarget(columnRef, (path) => studio.drop(path, tile), !disabled);

	const selectedName =
		value === "custom"
			? t("covers.custom.name")
			: value === "modpack"
				? t("covers.modpack.name")
				: t(`covers.${value}`);

	return (
		<div ref={columnRef} className="border-r">
			<div className="relative h-40 w-[400px] overflow-hidden bg-muted">
				<AnimatePresence initial={false}>
					<motion.div
						key={artKey(art)}
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
						className="absolute inset-0"
					>
						<CoverImage
							art={art}
							variant={art.kind === "scene" ? "card" : "wide"}
							className="size-full"
						/>
					</motion.div>
				</AnimatePresence>
				<div
					aria-hidden
					className="pointer-events-none absolute inset-0 bg-linear-to-t from-cover-scrim/85 via-cover-scrim/60 via-32% to-transparent to-64%"
				/>
				<div aria-hidden className="absolute inset-x-5 bottom-3.5 flex items-end gap-3 text-on-cover">
					{art.kind === "icon" ? <CoverIcon src={art.icon} size={56} /> : media}
					<div className="min-w-0 flex-1">
						<p className="text-[13px]/[18px] font-medium text-on-cover/75">{eyebrow}</p>
						<p className="min-h-6 truncate text-lg/6 font-semibold">{title}</p>
					</div>
				</div>
			</div>
			<div className="px-6 pt-5 pb-6">
				<div className="flex items-center justify-between gap-3 text-[13px]/[18px]">
					<span id={labelId} className="font-medium">
						{t("createInstance.cover")}
					</span>
					<span className="flex min-w-0 items-center text-muted-foreground">
						<span className="truncate">{selectedName}</span>
						{value === "custom" && (
							<>
								<span aria-hidden className="shrink-0 whitespace-pre">
									{" · "}
								</span>
								<button
									type="button"
									className="shrink-0 rounded-sm font-medium text-primary-text hover:underline"
									onClick={(event) => studio.edit(event.currentTarget)}
								>
									{t("covers.custom.adjust")}
								</button>
							</>
						)}
					</span>
				</div>
				<div className="mt-2">
					<CoverRadioGroup
						value={value}
						labelledBy={labelId}
						layout="dialog"
						onChange={studio.select}
						modpackArt={studio.modpackArt}
						customArt={studio.customArt}
						customBusy={studio.reading}
						customRef={customRef}
						onPickCustom={() => studio.pick(tile)}
						onEditCustom={() => studio.edit(tile)}
					/>
				</div>
				<CoverStatus studio={studio} id={statusId} />
			</div>
		</div>
	);
}

/** Чтение файла и его ошибка — под сеткой, там, где действие. */
export function CoverStatus({ studio, id }: { studio: Pick<StudioCover, "reading" | "error">; id?: string }) {
	const { t } = useTranslation();
	if (studio.reading)
		return (
			<p
				id={id}
				role="status"
				className="mt-3 flex items-center gap-1.5 text-[13px]/[18px] text-muted-foreground"
			>
				<LoaderCircle className="shrink-0 animate-spin" />
				{t("covers.custom.reading")}
			</p>
		);
	if (studio.error)
		return (
			<p
				id={id}
				role="alert"
				className="mt-3 flex items-start gap-1.5 text-[13px]/[18px] text-destructive"
			>
				<CircleX className="mt-px shrink-0" />
				<span className="min-w-0">{errorText(studio.error)}</span>
			</p>
		);
	return null;
}
