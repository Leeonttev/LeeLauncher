import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FieldHint, FieldText } from "@/components/catalog/filter-field";
import { fieldClass } from "@/components/catalog/field-style";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { readStorage } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { useGameVersions } from "@/lib/versions";

const ANY = "__any__";

function substring(value: string, search: string) {
	if (value === ANY) return search.trim() ? 0 : 1;
	return value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;
}

export function GameVersionPicker({
	value,
	onChange,
	labelled = false,
	hint,
	locked = false,
	className,
}: {
	value: string | null;
	onChange: (value: string | null) => void;
	/** «Версия 26.2», иначе одно значение. */
	labelled?: boolean;
	hint?: string;
	/** Не открывается, но фокус и подсказка работают. */
	locked?: boolean;
	className?: string;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const versions = useGameVersions();
	const listRef = useRef<HTMLDivElement>(null);
	const snapshots = readStorage("show-snapshots") === "true";
	const options =
		versions?.status === "ready"
			? versions.value.versions.filter(
					(v) => v.kind === "release" || (snapshots && v.kind === "snapshot"),
				)
			: [];

	useEffect(() => {
		if (!open) return;
		const frame = requestAnimationFrame(() => {
			listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "center" });
		});
		return () => cancelAnimationFrame(frame);
	}, [open]);

	const select = (next: string | null) => {
		onChange(next);
		setOpen(false);
	};

	return (
		<Popover open={open} onOpenChange={(next) => setOpen(next && !locked)}>
			<FieldHint text={hint}>
				<PopoverTrigger asChild>
					<button
						type="button"
						role="combobox"
						aria-expanded={open}
						aria-disabled={locked || undefined}
						aria-label={`${t("catalog.filter.gameVersion")}: ${value ?? t("catalog.filter.anyVersion")}`}
						className={cn(fieldClass, className)}
					>
						<FieldText
							label={t("catalog.filter.version")}
							value={value}
							any={t("catalog.filter.anyVersion")}
							labelled={labelled}
						/>
						<ChevronDown className="shrink-0 text-muted-foreground" />
					</button>
				</PopoverTrigger>
			</FieldHint>
			<PopoverContent align="start" sideOffset={6} fit className="w-60 overflow-clip p-0">
				<Command filter={substring} defaultValue={value ?? ANY} className="bg-transparent">
					<CommandInput placeholder={t("createInstance.searchVersion")} />
					<CommandList ref={listRef} className="max-h-[264px] p-1">
						<CommandEmpty className="py-6 text-center text-sm text-muted-foreground">
							{t("createInstance.versionNotFound")}
						</CommandEmpty>
						<CommandItem value={ANY} className="h-9 gap-3 px-2.5" onSelect={() => select(null)}>
							<span className={cn("flex-1 text-sm/5", value === null && "font-semibold")}>
								{t("catalog.filter.anyVersion")}
							</span>
							<Check className={cn("text-primary-text", value !== null && "invisible")} />
						</CommandItem>
						{options.map((option) => (
							<CommandItem
								key={option.id}
								value={option.id}
								className="h-9 gap-3 px-2.5"
								onSelect={() => select(option.id)}
							>
								<span
									className={cn(
										"flex-1 truncate text-sm/5",
										option.id === value && "font-semibold",
									)}
								>
									{option.id}
								</span>
								<Check
									className={cn("text-primary-text", option.id !== value && "invisible")}
								/>
							</CommandItem>
						))}
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}
