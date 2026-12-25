import { CircleAlert, Clock, WifiOff, X, type LucideIcon } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import type { ContentSource } from "@/lib/api";
import {
	categoryLabel,
	DEFAULT_SOURCE,
	otherSource,
	resetCatalogFilters,
	setCatalogFilters,
	setCatalogSource,
	SLOW_AFTER,
	SOURCE_NAMES,
	useCategoryCache,
	useSources,
	viewInfo,
	type CatalogState,
} from "@/lib/catalog";
import { formatList, formatNumber } from "@/lib/format";
import { isDeleteKey } from "@/lib/platform";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

const GAP = 6;

type StatusProps = {
	state: CatalogState;
	tight: boolean;
	categoriesRef: RefObject<HTMLButtonElement | null>;
	onOpenCategories: () => void;
	onRetry: () => void;
};

/** Третий ряд панели: сколько найдено, выбранные категории и сообщение справа. */
export function CatalogStatus({ state, tight, categoriesRef, onOpenCategories, onRetry }: StatusProps) {
	const { t } = useTranslation();
	const { results, filters } = state;
	const { status, hitsKey } = results;
	const waiting = status === "idle" || (status === "loading" && hitsKey === null);
	const count = formatNumber(results.total);
	const dirty = Boolean(
		filters.categories.length ||
		filters.gameVersion ||
		filters.loader ||
		state.query ||
		state.appliedQuery,
	);
	return (
		<div className="flex h-7 items-center gap-3 text-[13px]/[18px]">
			<span role="status" className="shrink-0 pl-1 text-muted-foreground empty:hidden">
				{waiting
					? t("catalog.searching")
					: status === "error"
						? null
						: // В «Все» число считает и дубли: только оценка.
							state.source === "all"
							? t("catalog.foundApprox", { count })
							: t("catalog.found", { count })}
			</span>
			<div className="flex min-w-0 flex-1 items-center gap-1.5">
				<Chips state={state} categoriesRef={categoriesRef} onOpenCategories={onOpenCategories} />
				{dirty && (
					<Button
						variant="ghost"
						size="xs"
						className="font-normal"
						onClick={() => {
							resetCatalogFilters();
							categoriesRef.current?.focus();
						}}
					>
						{t("catalog.filter.reset")}
					</Button>
				)}
			</div>
			<Message state={state} short={tight && filters.categories.length > 0} onRetry={onRetry} />
		</div>
	);
}

function Chips({
	state,
	categoriesRef,
	onOpenCategories,
}: Pick<StatusProps, "state" | "categoriesRef" | "onOpenCategories">) {
	const { t } = useTranslation();
	useCategoryCache();
	const source = state.source === "all" ? DEFAULT_SOURCE : state.source;
	const slugs = state.filters.categories;
	const labels = slugs.map((slug) => categoryLabel(slug, source, state.type));
	const measureKey = labels.join("|");
	const rootRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [fit, setFit] = useState(slugs.length);

	const measure = useCallback(() => {
		const row = rootRef.current?.parentElement;
		if (!row || !rootRef.current) return;
		const reset =
			row.lastElementChild === rootRef.current
				? 0
				: (row.lastElementChild as HTMLElement).offsetWidth + GAP;
		const room = row.clientWidth - reset;
		const items = [...rootRef.current.querySelectorAll<HTMLElement>("[data-measure] > *")];
		const more = items.pop()?.offsetWidth ?? 0;
		let used = 0;
		let count = 0;
		for (const [index, item] of items.entries()) {
			used += item.offsetWidth + (index ? GAP : 0);
			if (used + (index < items.length - 1 ? GAP + more : 0) > room) break;
			count = index + 1;
		}
		setFit(count);
	}, []);

	useLayoutEffect(() => {
		measure();
	}, [measure, measureKey]);
	useLayoutEffect(() => {
		const row = rootRef.current?.parentElement;
		if (!row) return;
		// Сразу, а не со следующего кадра: чипы не наезжают на сообщение.
		const observer = new ResizeObserver(() => flushSync(measure));
		observer.observe(row);
		return () => observer.disconnect();
	}, [measure]);

	if (!slugs.length) return <div ref={rootRef} className="hidden" />;
	const shown = slugs.slice(0, fit);
	const hidden = slugs.length - shown.length;

	const remove = (index: number) => {
		flushSync(() => setCatalogFilters({ categories: slugs.filter((_, i) => i !== index) }));
		const chips = listRef.current?.querySelectorAll<HTMLElement>("[data-chip]");
		(chips?.[Math.min(index, chips.length - 1)] ?? categoriesRef.current)?.focus();
	};

	return (
		<div ref={rootRef} className="relative min-w-0">
			<div data-measure aria-hidden className="invisible absolute top-0 left-0 flex gap-1.5">
				{labels.map((label, index) => (
					<span key={slugs[index]} className={chipClass}>
						{label}
						<X className="size-3.5" />
					</span>
				))}
				<span className={chipClass}>+{slugs.length}</span>
			</div>
			<div ref={listRef} className="flex gap-1.5">
				{shown.map((slug, index) => (
					<button
						key={slug}
						type="button"
						data-chip
						aria-label={t("catalog.filter.remove", { name: labels[index] })}
						className={cn(chipClass, chipHover)}
						onClick={() => remove(index)}
						onKeyDown={(event: KeyboardEvent) => {
							if (!isDeleteKey(event) && event.key !== "Backspace") return;
							event.preventDefault();
							remove(index);
						}}
					>
						{labels[index]}
						<X className="size-3.5 text-muted-foreground" />
					</button>
				))}
				{hidden > 0 && (
					<button
						type="button"
						data-chip
						aria-label={t("catalog.filter.moreChips", { count: hidden })}
						className={cn(chipClass, chipHover, "tabular-nums")}
						onClick={onOpenCategories}
					>
						+{hidden}
					</button>
				)}
			</div>
		</div>
	);
}

const chipClass =
	"flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-control px-2.5 font-medium whitespace-nowrap";
const chipHover =
	"transition-colors duration-(--duration-fast) hover:bg-control-hover active:bg-control-press focus-visible:-outline-offset-2";

/** Одно за раз: долгий ответ важнее неполного, неполный — важнее сохранённого. */
function Message({ state, short, onRetry }: { state: CatalogState; short: boolean; onRetry: () => void }) {
	const { t } = useTranslation();
	const sources = useSources();
	const { results } = state;
	const loading = results.status === "loading";
	const slow = useDelayedFlag(loading || results.loadingMore, SLOW_AFTER);
	const single = state.source === "all" ? null : state.source;
	const other = single ? otherSource(single, sources.items) : null;
	const names = (ids: ContentSource[]) => formatList(ids.map((id) => SOURCE_NAMES[id]));

	const retry = (
		<Button
			variant="outline"
			size="xs"
			aria-disabled={loading || undefined}
			onClick={() => !loading && onRetry()}
		>
			{t("common.retry")}
		</Button>
	);

	let icon: LucideIcon | null = null;
	let text = "";
	let warning = false;
	let actions = null;
	if (slow) {
		icon = Clock;
		text = single ? t("catalog.slow.one", { source: SOURCE_NAMES[single] }) : t("catalog.slow.all");
		actions = single && (
			<>
				{other && (
					<Button variant="outline" size="xs" onClick={() => setCatalogSource(other)}>
						{t("catalog.error.openSource", { source: SOURCE_NAMES[other] })}
					</Button>
				)}
				{!short && viewInfo("all", sources).enabled && (
					<Button variant="outline" size="xs" onClick={() => setCatalogSource("all")}>
						{t("catalog.slow.openAll")}
					</Button>
				)}
			</>
		);
	} else if (results.partial.length > 0) {
		const failed = results.partial.map((p) => p.source);
		const shown = sources.all.sources.filter((id) => !failed.includes(id));
		icon = CircleAlert;
		warning = true;
		text = shown.length
			? t("catalog.partial", { source: names(failed), other: names(shown) })
			: failed.length > 1
				? t("catalog.partialNoneMany", { sources: names(failed) })
				: t("catalog.partialNone", { source: names(failed) });
		actions = retry;
	} else if (results.offline) {
		icon = WifiOff;
		text = t("catalog.offlineCached");
		actions = retry;
	}

	const Icon = icon;
	return (
		<div className={cn("flex min-w-0 items-center gap-1.5", Icon && "max-w-[70%] shrink-0")}>
			<span role="status" className="flex min-w-0 items-center gap-1.5">
				{Icon && (
					<>
						<Icon
							className={cn("shrink-0", warning ? "text-warning" : "text-muted-foreground")}
						/>
						<span className="truncate" onPointerEnter={titleIfTruncated}>
							{text}
						</span>
					</>
				)}
			</span>
			{actions}
		</div>
	);
}
