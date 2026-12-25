import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { fieldClass } from "@/components/catalog/field-style";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const ANY = "__any__";

/** Без текста обёртка остаётся: иначе поле пересоздалось бы и потеряло фокус. */
export function FieldHint({ text, children }: { text?: string; children: ReactNode }) {
	return (
		<Tooltip open={text ? undefined : false}>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent className="max-w-60">{text}</TooltipContent>
		</Tooltip>
	);
}

/** «Версия 26.2»; без подписи — «26.2», а если не выбрано — «Версия». */
export function FieldText({
	label,
	value,
	any,
	labelled,
}: {
	label: string;
	value: string | null;
	any: string;
	labelled: boolean;
}) {
	return (
		<span className="min-w-0 flex-1 truncate text-left">
			{labelled ? (
				<>
					<span className="font-normal text-muted-foreground">{label} </span>
					{value ?? any.toLowerCase()}
				</>
			) : (
				(value ?? label)
			)}
		</span>
	);
}

export function LoaderSelect({
	value,
	options,
	nameOf,
	onChange,
	labelled = false,
	hint,
	locked = false,
	className,
}: {
	value: string | null;
	options: string[];
	nameOf: (loader: string) => string;
	onChange: (value: string | null) => void;
	labelled?: boolean;
	hint?: string;
	/** Не открывается, но фокус и подсказка работают. */
	locked?: boolean;
	className?: string;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const label = t("catalog.filter.loader");
	const any = t("catalog.filter.anyLoader");
	const shown = value === null ? null : nameOf(value);
	return (
		<Select
			open={open}
			onOpenChange={(next) => setOpen(next && !locked)}
			value={value ?? ANY}
			// Закрытый список меняет выбор и с клавиатуры.
			onValueChange={(next) => !locked && onChange(next === ANY ? null : next)}
		>
			<FieldHint text={hint}>
				<SelectTrigger
					aria-label={`${label}: ${shown ?? any}`}
					aria-disabled={locked || undefined}
					className={cn(fieldClass, className)}
				>
					<SelectValue>
						<FieldText label={label} value={shown} any={any} labelled={labelled} />
					</SelectValue>
				</SelectTrigger>
			</FieldHint>
			<SelectContent position="popper">
				<SelectItem value={ANY}>{any}</SelectItem>
				{options.map((loader) => (
					<SelectItem key={loader} value={loader}>
						{nameOf(loader)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
