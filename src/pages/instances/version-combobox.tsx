import { Check, ChevronsUpDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type VersionBadge = { label: string };
export type VersionOption = { id: string; badges: VersionBadge[] };

type VersionComboboxProps = {
	options: VersionOption[];
	value: string | null;
	onChange: (id: string) => void;
	labelledBy: string;
	loading?: boolean;
	disabled?: boolean;
	/** Неактивно, но фокус остаётся: `aria-disabled`, список не открывается. */
	inactive?: boolean;
	/** Подсказка при наведении и фокусе (почему неактивно). */
	hint?: ReactNode;
	footer?: ReactNode;
	/** Поле; по умолчанию — на всю ширину под подписью. */
	className?: string;
};

function substring(value: string, search: string) {
	return value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;
}

function Badges({ badges }: { badges: VersionBadge[] }) {
	return (
		<>
			{badges.map((badge) => (
				<span key={badge.label} className="shrink-0 text-[13px]/[18px] text-muted-foreground">
					{badge.label}
				</span>
			))}
		</>
	);
}

export function VersionCombobox({
	options,
	value,
	onChange,
	labelledBy,
	loading,
	disabled,
	inactive,
	hint,
	footer,
	className,
}: VersionComboboxProps) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const listRef = useRef<HTMLDivElement>(null);
	const selected = options.find((o) => o.id === value) ?? null;

	useEffect(() => {
		if (!open) return;
		const frame = requestAnimationFrame(() => {
			listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "center" });
		});
		return () => cancelAnimationFrame(frame);
	}, [open]);

	return (
		<Popover open={open && !inactive} onOpenChange={(next) => setOpen(next && !inactive)}>
			{/* Без подсказки обёртка остаётся (фокус не теряется), но не открывается и не ставит `aria-describedby`. */}
			<Tooltip open={hint ? undefined : false}>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<button
							type="button"
							role="combobox"
							aria-expanded={open && !inactive}
							aria-labelledby={labelledBy}
							aria-disabled={inactive || undefined}
							disabled={disabled || loading}
							className={cn(
								"relative mt-2 flex h-10 w-full items-center justify-between gap-3 rounded-lg border border-transparent bg-control px-3 text-sm transition-[color,background-color,border-color] duration-(--duration-fast) hover:bg-field-hover focus-visible:border-ring focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 aria-disabled:opacity-45 aria-expanded:bg-field-hover",
								className,
							)}
						>
							{loading ? (
								<Skeleton className="h-4 w-24" />
							) : (
								<>
									<span className="min-w-0 truncate font-medium">
										{selected?.id ?? value ?? ""}
									</span>
									{/* В поле только первая пометка. */}
									{selected?.badges[0] && (
										<span className="ml-auto shrink-0 text-[13px]/[18px] text-muted-foreground">
											{selected.badges[0].label}
										</span>
									)}
								</>
							)}
							<ChevronsUpDown className="shrink-0 text-muted-foreground" />
						</button>
					</PopoverTrigger>
				</TooltipTrigger>
				{hint && <TooltipContent>{hint}</TooltipContent>}
			</Tooltip>
			<PopoverContent
				align="start"
				sideOffset={6}
				fit
				className="w-(--radix-popover-trigger-width) overflow-clip p-0"
			>
				<Command filter={substring} defaultValue={value ?? undefined} className="bg-transparent">
					<CommandInput placeholder={t("createInstance.searchVersion")} />
					<CommandList ref={listRef} className="max-h-[264px] p-1">
						<CommandEmpty className="py-6 text-center text-sm text-muted-foreground">
							{t("createInstance.versionNotFound")}
						</CommandEmpty>
						{options.map((option) => {
							const active = option.id === value;
							return (
								<CommandItem
									key={option.id}
									value={option.id}
									className="h-9 gap-3 px-2.5"
									onSelect={() => {
										onChange(option.id);
										setOpen(false);
									}}
								>
									<span
										className={cn("flex-1 truncate text-sm/5", active && "font-semibold")}
									>
										{option.id}
									</span>
									<Badges badges={option.badges} />
									<Check className={cn("text-primary-text", !active && "invisible")} />
								</CommandItem>
							);
						})}
					</CommandList>
				</Command>
				{footer}
			</PopoverContent>
		</Popover>
	);
}
