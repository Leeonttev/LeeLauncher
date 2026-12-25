import { Crosshair, ImagePlus } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { SquareCover } from "@/components/instances/instance-cover";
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
	"relative size-13 shrink-0 overflow-clip rounded-lg transition-[color,background-color] duration-(--duration-fast) ease-out";
const itemClass = cn(
	tileClass,
	"cursor-pointer",
	"focus-visible:outline-foreground aria-checked:outline-2 aria-checked:outline-offset-2 aria-checked:outline-primary aria-checked:focus-visible:outline-foreground",
);

/**
 * Подсказка только под курсором: окно ставит фокус на плитку само, и подсказка закрыла бы подпись
 * над плитками и забрала первый Esc.
 */
function Hint({ text, children }: { text: string; children: ReactNode }) {
	const hovered = useRef(false);
	const [open, setOpen] = useState(false);
	return (
		<Tooltip open={open} onOpenChange={(next) => setOpen(next && hovered.current)}>
			<TooltipTrigger
				asChild
				onPointerEnter={() => (hovered.current = true)}
				onPointerLeave={() => (hovered.current = false)}
			>
				{children}
			</TooltipTrigger>
			<TooltipContent>{text}</TooltipContent>
		</Tooltip>
	);
}

/** Выбор — через `aria-checked:`: `TooltipTrigger` перезаписывает `data-state`. */
export function CoverRadioGroup({
	value,
	onChange,
	label,
	labelledBy,
	modpackArt,
	customArt,
	onPickCustom,
	onEditCustom,
	customBusy = false,
	customRef,
}: CoverRadioGroupProps) {
	const { t } = useTranslation();
	return (
		<div className="flex flex-wrap gap-[9px]">
			<RadioGroupPrimitive.Root
				value={value}
				onValueChange={(next) => {
					if (isCover(next) || next === "custom" || next === "modpack") onChange(next);
				}}
				aria-label={label}
				aria-labelledby={labelledBy}
				className="contents"
			>
				{modpackArt && (
					<Hint text={t("covers.modpack.name")}>
						<RadioGroupPrimitive.Item
							value="modpack"
							aria-label={t("covers.modpack.name")}
							className={itemClass}
						>
							<SquareCover art={modpackArt} size={52} scale={2} />
						</RadioGroupPrimitive.Item>
					</Hint>
				)}
				{INSTANCE_COVERS.map((cover) => (
					<Hint key={cover} text={t(`covers.${cover}`)}>
						<RadioGroupPrimitive.Item
							value={cover}
							aria-label={t(`covers.${cover}`)}
							className={itemClass}
						>
							<SquareCover art={{ kind: "scene", scene: cover }} size={52} scale={2} />
						</RadioGroupPrimitive.Item>
					</Hint>
				))}
				{customArt && (
					<Hint text={t("covers.custom.hint")}>
						<RadioGroupPrimitive.Item
							ref={customRef}
							value="custom"
							aria-label={t("covers.custom.name")}
							aria-description={t("covers.custom.hint")}
							aria-disabled={customBusy || undefined}
							className={cn(itemClass, customBusy && "cursor-default opacity-45")}
							onClick={(event) => {
								if (customBusy) {
									event.preventDefault();
									return;
								}
								// Щелчок мышью по уже выбранной — настроить кадр; стрелки дают щелчок с `detail === 0`.
								if (event.detail > 0 && value === "custom") onEditCustom(event.currentTarget);
							}}
							onKeyDown={(event) => {
								if (event.key !== "Enter" || customBusy) return;
								event.preventDefault();
								onChange("custom");
								onEditCustom(event.currentTarget);
							}}
						>
							<SquareCover art={customArt} size={52} scale={2} />
							<span
								aria-hidden
								className="absolute right-0.5 bottom-0.5 flex size-[18px] items-center justify-center rounded-sm bg-cover-scrim/60 text-on-cover backdrop-blur-md"
							>
								<Crosshair className="size-3" />
							</span>
						</RadioGroupPrimitive.Item>
					</Hint>
				)}
			</RadioGroupPrimitive.Root>
			{!customArt && (
				<Hint text={t("covers.custom.add")}>
					<button
						ref={customRef}
						type="button"
						aria-label={t("covers.custom.add")}
						aria-disabled={customBusy || undefined}
						className={cn(
							tileClass,
							"flex items-center justify-center bg-control text-muted-foreground hover:bg-control-hover hover:text-foreground",
							customBusy &&
								"cursor-default opacity-45 hover:bg-control hover:text-muted-foreground",
						)}
						onClick={(event) => {
							if (!customBusy) onPickCustom(event.currentTarget);
						}}
					>
						<ImagePlus />
					</button>
				</Hint>
			)}
		</div>
	);
}
