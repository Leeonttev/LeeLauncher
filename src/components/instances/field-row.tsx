import { Info, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

export function FieldSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
	return (
		<section aria-labelledby={id} className="mt-5 first:mt-0">
			<h2 id={id} className="mb-1 text-base/6 font-semibold tracking-[-0.01em]">
				{title}
			</h2>
			{children}
		</section>
	);
}

/** Подсказка открывается наведением, фокусом и нажатием. */
export function FieldInfo({ title, text }: { title: string; text: string }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<>
			<Tooltip open={open} onOpenChange={setOpen}>
				<TooltipTrigger asChild>
					<Button
						variant="ghost"
						size="icon-xs"
						aria-label={t("instance.settings.info", { title })}
						aria-describedby={id}
						className="size-6 shrink-0 text-muted-foreground"
						// Radix закрывает подсказку нажатием.
						onPointerDown={(event) => event.preventDefault()}
						onClick={(event) => {
							event.preventDefault();
							setOpen(true);
						}}
					>
						<Info className="size-3.5" />
					</Button>
				</TooltipTrigger>
				<TooltipContent className="max-w-72">{text}</TooltipContent>
			</Tooltip>
			<span id={id} hidden>
				{text}
			</span>
		</>
	);
}

type FieldRowProps = {
	title: string;
	/** За значком рядом с подписью. */
	info?: string;
	/** Видимая подпись под управлением. */
	description?: string;
	htmlFor?: string;
	titleId?: string;
	/** Состояние и предупреждения. */
	note?: ReactNode;
	/** Управление под подписью, во всю ширину. */
	stacked?: boolean;
	/** Управление прижато к правому краю. */
	end?: boolean;
	children: ReactNode;
};

/** Строка настроек сборки: подпись слева, управление на остаток. */
export function FieldRow({
	title,
	info,
	description,
	htmlFor,
	titleId,
	note,
	stacked = false,
	end = false,
	children,
}: FieldRowProps) {
	const text = "truncate text-sm/5 font-medium";
	return (
		<div className="py-1.5">
			<div className={cn(!stacked && "flex items-start gap-3")}>
				<div
					className={cn(
						"flex h-9 items-center gap-0.5",
						!stacked && (end ? "min-w-0 flex-1" : "w-37 shrink-0"),
					)}
				>
					{htmlFor ? (
						<Label
							id={titleId}
							htmlFor={htmlFor}
							className={cn("block", text)}
							onPointerEnter={titleIfTruncated}
						>
							{title}
						</Label>
					) : (
						<h3 id={titleId} className={text} onPointerEnter={titleIfTruncated}>
							{title}
						</h3>
					)}
					{info && <FieldInfo title={title} text={info} />}
				</div>
				<div className={end ? "flex min-h-9 shrink-0 items-center gap-2" : "min-w-0 flex-1"}>
					{children}
				</div>
			</div>
			{description && <p className="mt-1.5 text-[13px]/[18px] text-muted-foreground">{description}</p>}
			{note}
		</div>
	);
}

export function FieldNote({
	icon: Icon,
	tone = "text-muted-foreground",
	children,
}: {
	icon: LucideIcon;
	tone?: string;
	children: ReactNode;
}) {
	return (
		<p className={cn("mt-1.5 flex items-start gap-1.5 text-[13px]/[18px]", tone)}>
			<Icon className="mt-px shrink-0" />
			<span className="min-w-0">{children}</span>
		</p>
	);
}
