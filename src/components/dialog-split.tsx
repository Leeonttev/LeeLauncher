import { Check, CircleAlert, RotateCcw } from "lucide-react";
import { useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PickList, type PickListHandle } from "@/components/pick-list";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { DialogCloseButton, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** Окно из двух частей: слева выбор, справа поля и кнопки. */
export function SplitContent({
	className,
	onEscapeKeyDown,
	...props
}: Omit<ComponentProps<typeof DialogContent>, "size" | "showCloseButton">) {
	return (
		<DialogContent
			size={800}
			showCloseButton={false}
			className={cn("h-[504px] flex-row gap-0 overflow-clip p-0", className)}
			onEscapeKeyDown={(event) => {
				// Первый Esc очищает поиск, второй закрывает окно.
				const field = event.target;
				if (field instanceof HTMLInputElement && field.type === "search" && field.value)
					event.preventDefault();
				onEscapeKeyDown?.(event);
			}}
			{...props}
		/>
	);
}

export function SplitSide({ className, ...props }: ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"flex w-64 shrink-0 flex-col bg-panel px-3 pt-6 pb-3 dark:bg-[color-mix(in_srgb,var(--background),var(--dialog))]",
				className,
			)}
			{...props}
		/>
	);
}

/** Крестик последний в DOM: порядок Tab — поля, кнопки, крестик. */
export function SplitMain({
	className,
	busy,
	children,
	...props
}: ComponentProps<"div"> & { busy?: boolean }) {
	return (
		<div className="relative min-w-0 flex-1">
			<div className={cn("flex h-full flex-col overflow-y-auto p-6", className)} {...props}>
				{children}
			</div>
			<DialogCloseButton aria-disabled={busy || undefined} />
		</div>
	);
}

/** Причина и «Повторить» по центру части окна. */
export function SplitFailed({
	text,
	onRetry,
	className,
}: {
	text: string;
	onRetry: () => void;
	className?: string;
}) {
	const { t } = useTranslation();
	return (
		<div
			role="alert"
			className={cn(
				"flex flex-1 flex-col items-center justify-center gap-3 px-3 text-center",
				className,
			)}
		>
			<CircleAlert className="size-5 text-destructive" />
			<p className="text-[13px]/[18px] [overflow-wrap:anywhere]">{text}</p>
			<Button type="button" variant="secondary" size="sm" onClick={onRetry}>
				<RotateCcw />
				{t("common.retry")}
			</Button>
		</div>
	);
}

/** Строка списка: название, под ним пояснение, справа пометка и галочка выбранного. */
export function SplitRow({
	title,
	badge,
	sub,
	end,
	selected,
}: {
	title: string;
	badge?: ReactNode;
	sub?: string;
	end?: ReactNode;
	selected: boolean;
}) {
	return (
		<>
			<span className="min-w-0 flex-1">
				<span className="flex min-w-0 items-center gap-2">
					<span className="truncate text-sm/5 font-medium">{title}</span>
					{badge}
				</span>
				{sub && <span className="block truncate text-xs/4 text-muted-foreground">{sub}</span>}
			</span>
			{end && <span className="shrink-0 text-xs/4 text-muted-foreground">{end}</span>}
			{selected && <Check className="shrink-0" />}
		</>
	);
}

type VersionSideProps<T> = {
	title: string;
	/** `null` — ещё грузятся. */
	items: readonly T[] | null;
	keyOf: (item: T) => string;
	searchText: (item: T) => string;
	searchPlaceholder: string;
	notFound: string;
	value: string | null;
	onChange: (key: string) => void;
	rowHeight: 36 | 48;
	children: (item: T, selected: boolean) => ReactNode;
	onEnter: () => void;
	error?: { text: string; onRetry: () => void } | null;
	/** Вместо списка, когда он пуст и без поиска. */
	empty?: ReactNode;
	note?: ReactNode;
	toggle: { label: string; checked: boolean; onChange: (checked: boolean) => void };
	disabled?: boolean;
};

export function VersionSide<T>({
	title,
	items,
	keyOf,
	searchText,
	searchPlaceholder,
	notFound,
	value,
	onChange,
	rowHeight,
	children,
	onEnter,
	error,
	empty,
	note,
	toggle,
	disabled = false,
}: VersionSideProps<T>) {
	const [query, setQuery] = useState("");
	const listRef = useRef<PickListHandle>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const needle = query.trim().toLowerCase();
	const shown = items?.filter((item) => !needle || searchText(item).toLowerCase().includes(needle)) ?? [];
	const visible = shown.some((item) => keyOf(item) === value);

	const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			listRef.current?.focus();
		} else if (event.key === "Escape" && query) {
			// Окно уже отменило это нажатие (`SplitContent`), поле само его не увидит.
			event.preventDefault();
			setQuery("");
		} else if (event.key === "Enter" && needle && !visible) {
			// Выбранной в результатах нет: Enter берёт первую найденную, а не отправляет окно.
			event.preventDefault();
			if (shown[0]) onChange(keyOf(shown[0]));
		}
	};

	return (
		<SplitSide inert={disabled || undefined} className={cn(disabled && "opacity-45")}>
			<DialogTitle className="px-3">{title}</DialogTitle>
			{error ? (
				<SplitFailed text={error.text} onRetry={error.onRetry} />
			) : (
				<>
					<SearchField
						inputRef={searchRef}
						value={query}
						onChange={setQuery}
						placeholder={searchPlaceholder}
						className="mt-4 shrink-0"
						onKeyDown={onSearchKeyDown}
					/>
					{items === null ? (
						<div aria-busy className="mt-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden">
							{Array.from({ length: 8 }, (_, i) => (
								<div
									key={i}
									className="flex shrink-0 flex-col justify-center gap-2 px-3"
									style={{ height: rowHeight }}
								>
									<Skeleton className="h-3 w-24" />
									{rowHeight === 48 && <Skeleton className="h-2.5 w-32" />}
								</div>
							))}
						</div>
					) : shown.length ? (
						<PickList
							ref={listRef}
							items={shown}
							keyOf={keyOf}
							value={value}
							onChange={onChange}
							rowHeight={rowHeight}
							aria-label={title}
							className="mt-2 min-h-0 flex-1"
							onEnter={onEnter}
							onLeaveTop={() => searchRef.current?.focus()}
						>
							{children}
						</PickList>
					) : !needle && empty ? (
						<div className="flex min-h-0 flex-1 flex-col">{empty}</div>
					) : (
						<p
							role="status"
							className="mt-2 flex-1 px-3 py-2 text-[13px]/[18px] text-muted-foreground"
						>
							{notFound}
						</p>
					)}
					{note && <div className="shrink-0 px-3 pt-2">{note}</div>}
					<label className="flex h-10 shrink-0 cursor-pointer items-center justify-between gap-3 px-3 text-[13px]/[18px] text-muted-foreground">
						<span className="min-w-0 truncate">{toggle.label}</span>
						<Switch checked={toggle.checked} onCheckedChange={toggle.onChange} />
					</label>
				</>
			)}
		</SplitSide>
	);
}
