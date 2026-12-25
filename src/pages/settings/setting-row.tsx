import { useContext, useId, type ReactNode } from "react";
import { FieldInfo } from "@/components/instances/field-row";
import { Label } from "@/components/ui/label";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { highlightRanges, SettingsQueryContext } from "@/pages/settings/settings-search";
import { SettingsViewContext } from "@/pages/settings/settings-view";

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
	/** В плотном виде — за значком рядом с подписью. */
	description: string;
	/** Длинное объяснение: всегда за значком. */
	details?: string;
	/** Подпись — `<label>` поля с этим id. */
	htmlFor?: string;
	/** Для `aria-labelledby` групп и ползунков. */
	titleId?: string;
	/** Вторая строка вместо пояснения: состояние. */
	status?: ReactNode;
	/** Подпись не растягивается, остаток — управлению. */
	fluid?: boolean;
	/** Пояснение в две строки: одной не хватает. */
	wrap?: boolean;
	/** Ниже обычной: списки папок. */
	low?: boolean;
	/** Управление справа; получает `id` пояснения для `aria-describedby`. */
	children: (descriptionId: string) => ReactNode;
};

const second = "truncate text-[13px]/[18px] text-muted-foreground";

/** Одна форма на все настройки: слева название и вторая строка, справа управление. */
export function SettingsItem({
	title,
	description,
	details,
	htmlFor,
	titleId,
	status,
	fluid = false,
	wrap = false,
	low = false,
	children,
}: SettingsItemProps) {
	const { roomy } = useContext(SettingsViewContext);
	const descriptionId = useId();
	const visible = roomy && !status;
	const info = [!visible && description, details].filter(Boolean).join(". ");
	const text = "min-w-0 truncate text-sm/5 font-medium";
	return (
		<div
			className={cn(
				"flex items-center",
				roomy
					? cn("gap-6", low ? "min-h-14" : "min-h-16")
					: status
						? "min-h-13 gap-3"
						: "min-h-12 gap-3",
			)}
		>
			<div className={fluid && !roomy ? "w-28 shrink-0 max-[1100px]:w-26" : "min-w-0 flex-1"}>
				<div className="flex h-5 items-center gap-0.5">
					{htmlFor ? (
						<Label
							htmlFor={htmlFor}
							id={titleId}
							className={cn("block", text)}
							onPointerEnter={titleIfTruncated}
						>
							<Highlight text={title} />
						</Label>
					) : (
						<h3 id={titleId} className={text} onPointerEnter={titleIfTruncated}>
							<Highlight text={title} />
						</h3>
					)}
					{info && <FieldInfo title={title} text={info} />}
				</div>
				{status && <div className={second}>{status}</div>}
				<p
					id={descriptionId}
					hidden={!visible}
					className={cn(second, wrap && "line-clamp-2 whitespace-normal")}
					onPointerEnter={titleIfTruncated}
				>
					<Highlight text={description} />
				</p>
			</div>
			<div className={fluid && !roomy ? "min-w-0 flex-1" : "flex shrink-0 items-center"}>
				{children(descriptionId)}
			</div>
		</div>
	);
}
