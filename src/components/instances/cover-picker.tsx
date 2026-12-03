import { Crosshair, ImagePlus } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { CoverImage } from "@/components/instances/instance-cover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CoverValue } from "@/lib/cover-editor";
import { INSTANCE_COVERS, isCover, type CoverArt } from "@/lib/covers";
import { cn } from "@/lib/utils";

type CoverRadioGroupProps = {
	value: CoverValue;
	/** Любая смена, в том числе стрелкой: Radix выбирает вариант уже при переходе. */
	onChange: (value: CoverValue) => void;
	label?: string;
	labelledBy?: string;
	layout: "dialog" | "row";
	/** Нет — плитки «Иконка модпака» нет. */
	modpackArt?: CoverArt | null;
	/** Нет — пустая плитка «Своя» (кнопка выбора файла). */
	customArt?: CoverArt | null;
	onPickCustom: (tile: HTMLElement) => void;
	/** Щелчок по уже выбранной «Своей» или Enter на ней. */
	onEditCustom: (tile: HTMLElement) => void;
	/** Идёт чтение файла: плитка «Своя» неактивна. */
	customBusy?: boolean;
	customRef?: Ref<HTMLButtonElement>;
};

const tileClass =
	"relative overflow-clip rounded-lg border border-transparent transition-[border-color] duration-(--duration-fast) ease-out";
const itemClass = cn(
	tileClass,
	"cursor-pointer hover:border-foreground/25",
	"focus-visible:outline-foreground aria-checked:outline-2 aria-checked:outline-offset-2 aria-checked:outline-primary aria-checked:focus-visible:outline-foreground",
);

/** Выбор — через `aria-checked:`: `TooltipTrigger` перезаписывает `data-state`. */
export function CoverRadioGroup({
	value,
	onChange,
	label,
	labelledBy,
	layout,
	modpackArt,
	customArt,
	onPickCustom,
	onEditCustom,
	customBusy = false,
	customRef,
}: CoverRadioGroupProps) {
	const { t } = useTranslation();
	const dialog = layout === "dialog";
	const size = dialog ? "h-12 w-28" : "h-16 w-40";
	const icon = dialog ? 32 : 40;
	return (
		<div className={dialog ? "grid grid-cols-[repeat(3,112px)] gap-2" : "flex flex-wrap gap-3"}>
			<RadioGroupPrimitive.Root
				value={value}
				onValueChange={(next) => {
					if (isCover(next) || next === "custom" || next === "modpack") onChange(next);
				}}
				aria-label={label}
				aria-labelledby={labelledBy}
				className="contents"
			>
				{INSTANCE_COVERS.map((cover) => (
					<Tooltip key={cover}>
						<TooltipTrigger asChild>
							<RadioGroupPrimitive.Item
								value={cover}
								aria-label={t(`covers.${cover}`)}
								className={cn(itemClass, size)}
							>
								<CoverImage
									art={{ kind: "scene", scene: cover }}
									scale={2}
									className="absolute -inset-0.5"
								/>
							</RadioGroupPrimitive.Item>
						</TooltipTrigger>
						<TooltipContent>{t(`covers.${cover}`)}</TooltipContent>
					</Tooltip>
				))}
				{modpackArt && (
					<Tooltip>
						<TooltipTrigger asChild>
							<RadioGroupPrimitive.Item
								value="modpack"
								aria-label={t("covers.modpack.name")}
								className={cn(itemClass, size)}
							>
								<CoverImage art={modpackArt} icon={icon} className="absolute -inset-0.5" />
							</RadioGroupPrimitive.Item>
						</TooltipTrigger>
						<TooltipContent>{t("covers.modpack.name")}</TooltipContent>
					</Tooltip>
				)}
				{customArt && (
					<Tooltip>
						<TooltipTrigger asChild>
							<RadioGroupPrimitive.Item
								ref={customRef}
								value="custom"
								aria-label={t("covers.custom.name")}
								aria-disabled={customBusy || undefined}
								className={cn(itemClass, size, customBusy && "cursor-default opacity-60")}
								onClick={(event) => {
									if (customBusy) {
										event.preventDefault();
										return;
									}
									// Щелчок мышью по уже выбранной — настроить кадр; стрелки дают щелчок с `detail === 0`.
									if (event.detail > 0 && value === "custom")
										onEditCustom(event.currentTarget);
								}}
								onKeyDown={(event) => {
									if (event.key !== "Enter" || customBusy) return;
									event.preventDefault();
									onChange("custom");
									onEditCustom(event.currentTarget);
								}}
							>
								<CoverImage art={customArt} icon={icon} className="absolute -inset-0.5" />
								<span
									aria-hidden
									className="absolute right-1 bottom-1 flex size-[22px] items-center justify-center rounded-full bg-cover-scrim/50 text-on-cover backdrop-blur-md"
								>
									<Crosshair className="size-[13px]" />
								</span>
							</RadioGroupPrimitive.Item>
						</TooltipTrigger>
						<TooltipContent>{t("covers.custom.hint")}</TooltipContent>
					</Tooltip>
				)}
			</RadioGroupPrimitive.Root>
			{!customArt && (
				<Tooltip>
					<TooltipTrigger asChild>
						<button
							ref={customRef}
							type="button"
							aria-label={t("covers.custom.add")}
							aria-disabled={customBusy || undefined}
							className={cn(
								tileClass,
								size,
								"flex flex-col items-center justify-center gap-0.5 border-dashed border-input bg-muted text-muted-foreground hover:border-foreground/40 hover:text-foreground",
								customBusy &&
									"cursor-default opacity-60 hover:border-input hover:text-muted-foreground",
							)}
							onClick={(event) => {
								if (!customBusy) onPickCustom(event.currentTarget);
							}}
						>
							<ImagePlus />
							<span className="text-xs/4 font-medium">{t("covers.custom.tile")}</span>
						</button>
					</TooltipTrigger>
					<TooltipContent>{t("covers.custom.add")}</TooltipContent>
				</Tooltip>
			)}
		</div>
	);
}
