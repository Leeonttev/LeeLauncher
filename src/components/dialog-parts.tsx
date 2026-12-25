import {
	Check,
	CircleAlert,
	Copy,
	LoaderCircle,
	OctagonX,
	TriangleAlert,
	type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

type NoteTone = "muted" | "warning" | "destructive";

const NOTE_TONE: Record<NoteTone, string> = {
	muted: "text-muted-foreground",
	warning: "text-warning",
	destructive: "text-destructive",
};

/** Строка-примечание: значок и текст. */
export function Note({
	tone = "muted",
	icon,
	className,
	children,
	...props
}: ComponentProps<"p"> & { tone?: NoteTone; icon?: LucideIcon }) {
	const Icon = icon ?? (tone === "warning" ? TriangleAlert : CircleAlert);
	return (
		<p className={cn("flex items-start gap-2 text-[13px]/[18px]", NOTE_TONE[tone], className)} {...props}>
			<Icon className="mt-px size-4 shrink-0" />
			<span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
		</p>
	);
}

/** Подпись поля; справа — счётчик или пометка. */
export function FieldLabel({
	className,
	end,
	children,
	...props
}: ComponentProps<typeof Label> & { end?: ReactNode }) {
	const label = (
		<Label
			className={cn(
				"min-w-0 text-[13px]/[18px] font-normal text-muted-foreground",
				!end && "mb-1.5",
				className,
			)}
			{...props}
		>
			{children}
		</Label>
	);
	if (!end) return label;
	return (
		<div className="mb-1.5 flex items-baseline justify-between gap-3">
			{label}
			<span className="shrink-0 text-[13px]/[18px] text-muted-foreground tabular-nums">{end}</span>
		</div>
	);
}

/** Третье действие окна: стоит в строке того, к чему относится. */
export function QuietButton({ className, ...props }: ComponentProps<typeof Button>) {
	return (
		<Button
			type="button"
			variant="ghost"
			size="xs"
			className={cn("px-2 font-normal", className)}
			{...props}
		/>
	);
}

/** Отмена. Занято — `aria-disabled`: с `disabled` потерялся бы фокус. */
export function CancelButton({
	blocked,
	className,
	onClick,
	...props
}: ComponentProps<typeof Button> & { blocked?: boolean }) {
	return (
		<Button
			type="button"
			variant="secondary"
			// Enter здесь — отмена, а не главное действие окна.
			data-no-enter
			aria-disabled={blocked || undefined}
			className={className}
			onClick={(event) => {
				if (blocked) event.preventDefault();
				else onClick?.(event);
			}}
			{...props}
		/>
	);
}

/** Главная кнопка окна: спиннер вместо значка, пока занято. */
export function MainButton({
	busy,
	blocked,
	icon: Icon,
	className,
	onClick,
	children,
	...props
}: ComponentProps<typeof Button> & { busy?: boolean; blocked?: boolean; icon?: LucideIcon }) {
	const off = busy || blocked;
	return (
		<Button
			type="button"
			aria-disabled={off || undefined}
			className={cn(
				busy && "aria-disabled:opacity-100",
				off && "pointer-events-auto active:scale-100",
				className,
			)}
			onClick={(event) => {
				if (busy) event.preventDefault();
				else if (!blocked) onClick?.(event);
			}}
			{...props}
		>
			{busy ? <LoaderCircle className="animate-spin" /> : Icon && <Icon />}
			{children}
		</Button>
	);
}

/** «Скопировать» → «Скопировано» на две секунды. */
export function CopyButton({ text }: { text: string }) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<QuietButton
			onClick={() => {
				navigator.clipboard.writeText(text).then(
					() => setCopied(true),
					() => toast.error(t("errors.fallback")),
				);
			}}
		>
			{copied ? <Check /> : <Copy />}
			<span aria-live="polite">{copied ? t("common.copied") : t("common.copy")}</span>
		</QuietButton>
	);
}

/** Лог или подробности: полоса с подписью и действиями, ниже текст со своей прокруткой. */
export function LogBox({
	title,
	copy,
	actions,
	tail = false,
	className,
	children,
}: {
	title: string;
	/** Открыть на конце: у лога важны последние строки. */
	tail?: boolean;
	copy?: string;
	actions?: ReactNode;
	/** Высота текста. */
	className?: string;
	children: ReactNode;
}) {
	const textRef = useRef<HTMLPreElement>(null);
	useLayoutEffect(() => {
		if (tail && textRef.current) textRef.current.scrollTop = textRef.current.scrollHeight;
	}, [tail, copy]);
	return (
		<div className="flex min-h-0 flex-col overflow-hidden rounded-lg bg-control">
			<div className="flex h-9 shrink-0 items-center gap-1 pr-1 pl-3">
				<span className="mr-auto min-w-0 truncate text-[13px]/[18px] text-muted-foreground">
					{title}
				</span>
				{copy && <CopyButton text={copy} />}
				{actions}
			</div>
			<pre
				ref={textRef}
				tabIndex={0}
				className={cn(
					"min-h-0 overflow-y-auto px-3 pb-3 text-left font-mono text-xs/[18px] [overflow-wrap:anywhere] whitespace-pre-wrap select-text focus-visible:-outline-offset-2",
					className,
				)}
			>
				{children}
			</pre>
		</div>
	);
}

/** Шапка окна «Результат»: плитка со значком, заголовок и строка под ним. */
export function ResultHeader({
	tone,
	title,
	children,
}: {
	tone: "destructive" | "warning";
	title: ReactNode;
	children?: ReactNode;
}) {
	const warning = tone === "warning";
	return (
		<div className="flex shrink-0 items-start gap-3">
			<span
				aria-hidden
				className={cn(
					"flex size-10 shrink-0 items-center justify-center rounded-lg",
					warning ? "bg-warning-soft text-warning" : "bg-destructive-soft text-destructive",
				)}
			>
				{warning ? <TriangleAlert className="size-5" /> : <OctagonX className="size-5" />}
			</span>
			<DialogHeader className="min-w-0 flex-1 gap-0">
				<DialogTitle>{title}</DialogTitle>
				{children}
			</DialogHeader>
		</div>
	);
}
