import { ChevronDown, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { categoryRows, findCategories } from "@/components/catalog/category-rows";
import { fieldClass } from "@/components/catalog/field-style";
import { SlowNotice } from "@/components/catalog/slow-notice";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import type { ContentSource } from "@/lib/api";
import {
	categoryLabel,
	loadCategories,
	setCatalogFilters,
	setCatalogSource,
	SOURCE_NAMES,
	sourceList,
	useCategories,
	useSources,
	viewInfo,
	type CatalogState,
	type CatalogType,
} from "@/lib/catalog";
import { errorText } from "@/lib/errors";
import { cn } from "@/lib/utils";

const SKELETONS = 8;

export function CategoryPicker({
	state,
	open,
	onOpenChange,
	triggerRef,
}: {
	state: CatalogState;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	triggerRef: Ref<HTMLButtonElement>;
}) {
	const { t } = useTranslation();
	const count = state.filters.categories.length;
	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			<PopoverTrigger asChild>
				<button ref={triggerRef} type="button" className={fieldClass}>
					{t("catalog.filter.categories")}
					{count > 0 && <span className="tabular-nums">{count}</span>}
					<ChevronDown className="shrink-0 text-muted-foreground" />
				</button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				sideOffset={6}
				fit
				aria-label={t("catalog.filter.categories")}
				className="w-80 overflow-clip rounded-2xl p-2"
			>
				{state.source === "all" ? (
					<PickSource />
				) : (
					<Categories
						key={state.source}
						type={state.type}
						source={state.source}
						selected={state.filters.categories}
					/>
				)}
			</PopoverContent>
		</Popover>
	);
}

/** Поповер остаётся: на этом месте появятся категории источника. */
function PickSource() {
	const { t } = useTranslation();
	const sources = sourceList(useSources().items).filter((source) => source.enabled);
	return (
		<div className="p-1.5">
			<p className="text-sm/5 font-semibold">{t("catalog.filter.pickSource")}</p>
			<p className="mt-0.5 text-[13px]/[18px] text-muted-foreground">
				{t("catalog.filter.pickSourceHint")}
			</p>
			<div className="mt-2.5 flex gap-2">
				{sources.map(({ id }) => (
					<Button
						key={id}
						variant="outline"
						className="flex-1 px-2"
						onClick={() => setCatalogSource(id)}
					>
						{SOURCE_NAMES[id]}
					</Button>
				))}
			</div>
		</div>
	);
}

function Categories({
	type,
	source,
	selected,
}: {
	type: CatalogType;
	source: ContentSource;
	selected: string[];
}) {
	const { t } = useTranslation();
	const ids = useId();
	const entry = useCategories(type, source);
	const max = viewInfo(source, useSources()).maxCategories;
	const full = max !== null && selected.length >= max;
	const [query, setQuery] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLUListElement>(null);

	useEffect(() => loadCategories(type, source), [type, source]);
	// Кнопка источника, на которой был фокус, пропала.
	useEffect(() => inputRef.current?.focus(), []);

	const labelOf = (slug: string) => categoryLabel(slug, source, type);
	const rows = entry?.status === "ready" ? findCategories(categoryRows(entry.items), query, labelOf) : [];
	const toggle = (slug: string, checked: boolean) => {
		if (checked && full) return;
		setCatalogFilters({
			categories: checked ? [...selected, slug] : selected.filter((item) => item !== slug),
		});
	};
	const boxes = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[role="checkbox"]') ?? [])];

	const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
		const all = boxes();
		const index = all.indexOf(event.target as HTMLElement);
		if (index < 0) return;
		if (event.key === "Enter") all[index].click();
		else if (event.key === "ArrowDown") all[Math.min(index + 1, all.length - 1)].focus();
		else if (event.key === "ArrowUp") (all[index - 1] ?? inputRef.current)?.focus();
		else if (event.key === "Home") all[0].focus();
		else if (event.key === "End") all[all.length - 1].focus();
		else return;
		event.preventDefault();
	};

	return (
		<>
			<SearchField
				inputRef={inputRef}
				value={query}
				onChange={setQuery}
				placeholder={t("catalog.filter.findCategory")}
				className="shrink-0"
				onKeyDown={(event) => {
					if (event.key !== "ArrowDown") return;
					event.preventDefault();
					boxes()[0]?.focus();
				}}
			/>
			{entry?.status === "error" ? (
				<div className="flex flex-col items-start gap-2.5 p-1.5 pt-3 text-[13px]/[18px]">
					<p className="text-muted-foreground">
						{t("catalog.filter.categoriesFailed")} · {errorText(entry.error)}
					</p>
					<Button variant="outline" size="sm" onClick={() => loadCategories(type, source, true)}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				</div>
			) : entry?.status !== "ready" ? (
				<div aria-busy className="mt-2">
					<SlowNotice loading source={source} className="px-1.5" />
					{Array.from({ length: SKELETONS }, (_, i) => (
						<div key={i} className="flex h-[34px] items-center gap-2.5 px-1.5">
							<Skeleton className="size-[18px] rounded-[5px]" />
							<Skeleton className="h-3.5 w-28" />
						</div>
					))}
				</div>
			) : rows.length === 0 ? (
				<p role="status" className="py-6 text-center text-sm text-muted-foreground">
					{t("catalog.filter.categoryNotFound")}
				</p>
			) : (
				<ul
					ref={listRef}
					className="mt-2 max-h-[374px] min-h-0 flex-1 overflow-y-auto overscroll-contain"
					onKeyDown={onListKeyDown}
				>
					{rows.map(({ tag, parent }, index) => {
						const id = `${ids}-${tag.slug}`;
						const label = labelOf(tag.slug);
						const checked = selected.includes(tag.slug);
						const blocked = full && !checked;
						return (
							<li key={tag.slug}>
								<label
									htmlFor={id}
									className={cn(
										"flex h-[34px] cursor-pointer items-center gap-2.5 rounded-[7px] px-1.5 text-sm hover:bg-accent has-focus-visible:bg-accent",
										parent && "pl-[34px]",
										blocked && "cursor-default opacity-50 hover:bg-transparent",
									)}
								>
									<Checkbox
										id={id}
										checked={checked}
										tabIndex={index === 0 ? 0 : -1}
										aria-label={parent ? `${labelOf(parent.slug)}, ${label}` : undefined}
										aria-disabled={blocked || undefined}
										onCheckedChange={(value) => toggle(tag.slug, value === true)}
									/>
									<span className="min-w-0 flex-1 truncate">{label}</span>
								</label>
							</li>
						);
					})}
				</ul>
			)}
			{(selected.length > 0 || max !== null) && (
				<div className="-mb-1 flex h-9 shrink-0 items-center justify-between gap-2 pl-1.5 text-[13px]/[18px] text-muted-foreground">
					<span role="status" className="truncate">
						{full
							? t("catalog.filter.categoriesLimit", { count: max })
							: max === null
								? t("catalog.filter.selected", { count: selected.length })
								: t("catalog.filter.selectedOf", { count: selected.length, max })}
					</span>
					{selected.length > 0 && (
						<Button
							variant="ghost"
							size="xs"
							className="font-normal"
							onClick={() => {
								setCatalogFilters({ categories: [] });
								inputRef.current?.focus();
							}}
						>
							{t("catalog.filter.reset")}
						</Button>
					)}
				</div>
			)}
		</>
	);
}
