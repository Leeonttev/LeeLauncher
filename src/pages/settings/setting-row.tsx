import { ChevronDown } from "lucide-react";
import { motion } from "motion/react";
import { useContext, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useAppearance } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { highlightRanges, SettingsQueryContext } from "@/pages/settings/settings-search";

/** Текст с подсветкой совпадений поиска по настройкам. */
export function Highlight({ text }: { text: string }) {
	const words = useContext(SettingsQueryContext);
	const ranges = highlightRanges(text, words);
	if (!ranges.length) return text;
	const parts: ReactNode[] = [];
	let at = 0;
	for (const [start, end] of ranges) {
		if (start > at) parts.push(text.slice(at, start));
		parts.push(
			<mark key={start} className="rounded-[3px] bg-primary-soft text-current">
				{text.slice(start, end)}
			</mark>,
		);
		at = end;
	}
	if (at < text.length) parts.push(text.slice(at));
	return parts;
}

type SettingsItemProps = {
	title: string;
	description: string;
	/** Подпись — `<label>` поля с этим id. */
	htmlFor?: string;
	/** Для `aria-labelledby` групп и ползунков. */
	titleId?: string;
	/** Управление справа. */
	children?: ReactNode;
	/** Под пояснением: подсказка, состояние, предупреждение. */
	note?: ReactNode;
	/** Под текстом на всю ширину строки (превью тем). */
	below?: ReactNode;
	/** Длинное объяснение под «Подробнее». */
	details?: string;
	className?: string;
};

/** Одна форма на все настройки: слева название и одна строка пояснения, справа управление. */
export function SettingsItem({
	title,
	description,
	htmlFor,
	titleId,
	children,
	note,
	below,
	details,
	className,
}: SettingsItemProps) {
	return (
		<div className={cn("py-4", className)}>
			<div className="flex items-center gap-6">
				<div className="min-w-0 flex-1">
					{htmlFor ? (
						<Label htmlFor={htmlFor} id={titleId} className="block text-sm/5 font-medium">
							<Highlight text={title} />
						</Label>
					) : (
						<h3 id={titleId} className="text-sm/5 font-medium">
							<Highlight text={title} />
						</h3>
					)}
					<p className="mt-0.5 text-[13px]/[18px] text-muted-foreground">
						<Highlight text={description} />
					</p>
					{note}
					{details && <Details text={details} />}
				</div>
				{children && <div className="flex shrink-0 items-center">{children}</div>}
			</div>
			{below && <div className="mt-4">{below}</div>}
		</div>
	);
}

function Details({ text }: { text: string }) {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<>
			<Button
				variant="ghost"
				size="xs"
				aria-expanded={open}
				aria-controls={id}
				className="mt-1 -ml-2.5"
				onClick={() => setOpen((value) => !value)}
			>
				{open ? t("common.less") : t("common.details")}
				<ChevronDown
					className={cn(
						"transition-transform duration-(--duration-fast) ease-out",
						open && "rotate-180",
					)}
				/>
			</Button>
			{open && (
				<motion.p
					id={id}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					transition={{ duration: reduceMotion ? 0 : 0.12 }}
					className="mt-1 max-w-[62ch] text-[13px]/[18px] text-muted-foreground select-text"
				>
					<Highlight text={text} />
				</motion.p>
			)}
		</>
	);
}

/** Заголовок раздела настроек и его строки. */
export function SettingsSectionView({
	id,
	title,
	description,
	action,
	children,
}: {
	id: string;
	title: string;
	description?: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section aria-labelledby={id}>
			<div className="flex items-start gap-6">
				<div className="min-w-0 flex-1">
					<h2
						id={id}
						tabIndex={-1}
						className="text-xl/[26px] font-semibold tracking-[-0.015em] outline-none"
					>
						{title}
					</h2>
					{description && (
						<p className="mt-1 text-[13px]/[18px] text-muted-foreground">{description}</p>
					)}
				</div>
				{action && <div className="shrink-0">{action}</div>}
			</div>
			{children}
		</section>
	);
}

/** Строки с линиями между ними. */
export function SettingsRows({
	children,
	className,
	id,
}: {
	children: ReactNode;
	className?: string;
	id?: string;
}) {
	return (
		<div id={id} className={cn("mt-4 divide-y divide-border border-t border-border", className)}>
			{children}
		</div>
	);
}

/** Группа внутри раздела: `h3` и свои строки. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
	const id = useId();
	return (
		<div role="group" aria-labelledby={id} className="mt-8">
			<h3 id={id} className="pb-2 text-sm/5 font-semibold">
				{title}
			</h3>
			<div className="divide-y divide-border border-t border-border">{children}</div>
		</div>
	);
}

type SettingRowProps = {
	title: ReactNode;
	description: string;
	htmlFor?: string;
	/** Для `aria-labelledby` групп. */
	titleId?: string;
	children: ReactNode;
	/** Управление справа, в одну строку с названием. */
	inline?: boolean;
	/** Под пояснением: состояние, предупреждение. */
	note?: ReactNode;
};

/** Строка настроек сборки: управление справа (`inline`) или под текстом. */
export function SettingRow({
	title,
	description,
	htmlFor,
	titleId,
	children,
	inline,
	note,
}: SettingRowProps) {
	const heading = (
		<div className="min-w-0 flex-1">
			{htmlFor ? (
				<Label htmlFor={htmlFor} className="text-sm font-medium">
					{title}
				</Label>
			) : (
				<h3 id={titleId} className="text-sm font-medium">
					{title}
				</h3>
			)}
			<p className="mt-0.5 max-w-prose text-[13px]/[18px] text-muted-foreground">{description}</p>
			{note}
		</div>
	);

	if (inline) {
		return (
			<div className="flex items-center gap-6 py-5">
				{heading}
				{children}
			</div>
		);
	}

	return (
		<div className="py-5">
			{heading}
			<div className="mt-4">{children}</div>
		</div>
	);
}
