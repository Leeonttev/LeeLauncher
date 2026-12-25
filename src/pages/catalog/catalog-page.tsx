import { Compass, OctagonX, RotateCcw, Search, WifiOff } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { ProjectTiles, TileSkeletons } from "@/components/catalog/project-tiles";
import { CenteredState } from "@/components/centered-state";
import { Button } from "@/components/ui/button";
import { TabsContent } from "@/components/ui/tabs";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize } from "@/hooks/use-main-size";
import type { Instance } from "@/lib/api";
import {
	applyCatalogQuery,
	contextInstance,
	hasMoreResults,
	isUnreachable,
	loadMoreCatalog,
	otherSource,
	resetCatalogFilters,
	saveCatalogScroll,
	savedCatalogScroll,
	searchCatalog,
	searchParams,
	setCatalogContext,
	setCatalogSource,
	setCatalogType,
	setCompatibleOnly,
	SOURCE_NAMES,
	useCatalog,
	useSources,
	type CatalogQuery,
	type CatalogState,
	type CatalogType,
} from "@/lib/catalog";
import { catalogLayout, portionSize, TOOLBAR_GAP, type CatalogLayout } from "@/lib/catalog-layout";
import { errorText, type AppError } from "@/lib/errors";
import { formatNumber } from "@/lib/format";
import { useInstances } from "@/lib/instances";
import { useModpackFileShortcut } from "@/lib/modpacks";
import { cn } from "@/lib/utils";

const SEARCH_DELAY = 300;

const pickInstance = (id: string) => setCatalogContext(id, { persist: true, flash: true });

export function CatalogPage() {
	const [ref, size] = useMainSize();
	if (!size) return <div ref={ref} className="flex flex-1" />;
	const layout = catalogLayout(size);
	return (
		<div ref={ref} className="flex flex-1 flex-col px-page" style={{ paddingTop: layout.top }}>
			<Catalog layout={layout} />
		</div>
	);
}

function Catalog({ layout }: { layout: CatalogLayout }) {
	const { t } = useTranslation();
	const state = useCatalog();
	const store = useInstances();
	const sources = useSources();
	// Первый запрос — когда прочитаны и сборки, и возможности источников: выбранный мог оказаться выключен.
	const ready = (store.status === "ready" || store.status === "error") && sources.status !== "loading";
	const context = contextInstance(store.instances, state.contextId);
	const instance = state.type === "modpack" ? null : context;
	const params = searchParams(state, instance);
	const key = JSON.stringify(params);
	const portion = useRef(0);
	useLayoutEffect(() => {
		portion.current = portionSize(layout);
	});

	useEffect(() => {
		if (ready) void searchCatalog(JSON.parse(key) as CatalogQuery, portion.current);
	}, [key, ready]);

	useEffect(() => {
		const timer = setTimeout(() => applyCatalogQuery(state.query), SEARCH_DELAY);
		return () => clearTimeout(timer);
	}, [state.query]);

	useModpackFileShortcut(true);

	const areaRef = useRef<HTMLDivElement>(null);
	useCatalogScroll(areaRef, state, layout);
	const retry = useCallback(
		() => void searchCatalog(JSON.parse(key) as CatalogQuery, portion.current, true),
		[key],
	);

	return (
		<TabsPrimitive.Root
			value={state.type}
			onValueChange={(type) => setCatalogType(type as CatalogType)}
			className="flex flex-col"
			style={{ width: layout.width, height: layout.height, gap: TOOLBAR_GAP }}
		>
			<h1 className="sr-only">{t("catalog.title")}</h1>
			<CatalogToolbar
				state={state}
				instance={instance}
				layout={layout}
				onRetry={retry}
				focusTiles={() => areaRef.current?.querySelector<HTMLElement>("[data-link]")?.focus()}
			/>
			<TabsContent value={state.type} className="flex min-h-0 flex-1 flex-col">
				<div
					ref={areaRef}
					className="mr-[calc(-1*var(--scrollbar-width))] min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto overscroll-contain"
					onScroll={(event) => saveCatalogScroll(event.currentTarget.scrollTop, layout)}
				>
					<Results
						state={state}
						instance={instance}
						context={context}
						params={params}
						layout={layout}
						areaRef={areaRef}
						onRetry={retry}
					/>
				</div>
			</TabsContent>
		</TabsPrimitive.Root>
	);
}

/** Со страницы проекта и на прежний источник — туда, где были; новый запрос — к началу. */
function useCatalogScroll(
	ref: RefObject<HTMLDivElement | null>,
	{ source, results }: CatalogState,
	{ columns, area }: CatalogLayout,
) {
	const { hitsKey } = results;
	const last = useRef<{ source: string; hitsKey: string | null } | null>(null);
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node) return;
		const old = last.current;
		last.current = { source, hitsKey };
		if (!old || old.source !== source) node.scrollTop = savedCatalogScroll({ columns, area });
		else if (old.hitsKey !== hitsKey) node.scrollTop = 0;
	}, [ref, source, hitsKey, columns, area]);
}

function Results({
	state,
	instance,
	context,
	params,
	layout,
	areaRef,
	onRetry,
}: {
	state: CatalogState;
	instance: Instance | null;
	context: Instance | null;
	params: CatalogQuery;
	layout: CatalogLayout;
	areaRef: RefObject<HTMLDivElement | null>;
	onRetry: () => void;
}) {
	const { results } = state;
	const firstLoad = results.status === "idle" || (results.status === "loading" && results.hitsKey === null);
	const showSkeleton = useDelayedFlag(firstLoad, 150);

	if (firstLoad) return showSkeleton && <TileSkeletons layout={layout} />;
	if (results.status === "error" && results.error)
		return (
			<Centered>
				<SearchError state={state} error={results.error} onRetry={onRetry} />
			</Centered>
		);
	if (results.hits.length === 0)
		return (
			<Centered>
				<Empty state={state} instance={instance} />
			</Centered>
		);
	const refreshing = results.status === "loading";
	return (
		<div
			key={results.hitsKey}
			aria-busy={refreshing || undefined}
			className={cn("animate-in transition-opacity duration-150 fade-in-0", refreshing && "opacity-60")}
		>
			<ProjectTiles
				hits={results.hits}
				type={results.hitsType}
				instance={results.hitsType === "modpack" ? null : context}
				showSource={state.source === "all"}
				onPickInstance={pickInstance}
				layout={layout}
				scrollRef={areaRef}
				loadingMore={results.loadingMore}
			/>
			<ListFooter state={state} params={params} areaRef={areaRef} />
		</div>
	);
}

function Centered({ children }: { children: ReactNode }) {
	return <div className="flex min-h-full flex-col">{children}</div>;
}

/** В «Все» другой источник и так в списке. */
function useOtherSource(state: CatalogState) {
	const { items } = useSources();
	return state.source === "all" ? null : otherSource(state.source, items);
}

function SearchError({
	state,
	error,
	onRetry,
}: {
	state: CatalogState;
	error: AppError;
	onRetry: () => void;
}) {
	const { t } = useTranslation();
	const other = useOtherSource(state);
	const single = state.source !== "all";
	const source = state.source === "all" ? "" : SOURCE_NAMES[state.source];
	// Один источник: сеть или сбой — скорее всего, сайт не открывается именно отсюда.
	const unreachable = single && isUnreachable(error);
	const offline = !unreachable && error.code === "network";
	const sourceDown = single && error.code === "rate_limited";
	const disabled = single && error.code === "source_disabled";
	const title = unreachable
		? t("catalog.error.unreachableTitle", { source })
		: offline
			? t("catalog.error.offlineTitle")
			: disabled
				? t("catalog.error.disabledTitle", { source })
				: sourceDown
					? t("catalog.error.sourceTitle", { source })
					: t("catalog.error.title");
	const description = unreachable
		? t("catalog.error.unreachableDescription")
		: offline
			? t("catalog.error.offlineDescription")
			: disabled && error.details === "denied"
				? t("catalog.error.deniedDescription", { source })
				: errorText(error);
	return (
		<CenteredState
			icon={offline ? WifiOff : OctagonX}
			tone="destructive"
			heading="h2"
			title={title}
			description={description}
			action={
				<>
					<Button variant="outline" onClick={onRetry}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
					{other && (unreachable || sourceDown || disabled) && (
						<Button variant="outline" onClick={() => setCatalogSource(other)}>
							<Compass />
							{t("catalog.error.openSource", { source: SOURCE_NAMES[other] })}
						</Button>
					)}
				</>
			}
		/>
	);
}

function Empty({ state, instance }: { state: CatalogState; instance: Instance | null }) {
	const { t } = useTranslation();
	const other = useOtherSource(state);
	const { filters } = state;
	const filtered = Boolean(
		state.appliedQuery || filters.categories.length || filters.gameVersion || filters.loader,
	);
	const locked = Boolean(instance && state.compatibleOnly);
	const reset = filtered
		? { label: t("catalog.empty.reset"), run: resetCatalogFilters }
		: locked
			? { label: t("catalog.empty.showAll"), run: () => setCompatibleOnly(false) }
			: null;
	return (
		<CenteredState
			icon={Search}
			heading="h2"
			title={t("catalog.empty.title")}
			description={t("catalog.empty.description")}
			action={
				(reset || other) && (
					<>
						{reset && (
							<Button variant="outline" onClick={reset.run}>
								{reset.label}
							</Button>
						)}
						{other && (
							<Button variant="outline" onClick={() => setCatalogSource(other)}>
								<Search />
								{t("catalog.empty.otherSource", { source: SOURCE_NAMES[other] })}
							</Button>
						)}
					</>
				)
			}
		/>
	);
}

const footerClass = "flex h-11 items-center justify-center gap-3 text-[13px]/[18px]";

function ListFooter({
	state,
	params,
	areaRef,
}: {
	state: CatalogState;
	params: CatalogQuery;
	areaRef: RefObject<HTMLDivElement | null>;
}) {
	const { t } = useTranslation();
	const sentinelRef = useRef<HTMLDivElement>(null);
	const { results } = state;
	const count = results.hits.length;
	const hasMore = hasMoreResults(results, state.source);
	const canLoad = hasMore && results.status === "ready" && !results.loadingMore && !results.moreError;
	const paramsKey = JSON.stringify(params);

	useEffect(() => {
		const sentinel = sentinelRef.current;
		const root = areaRef.current;
		if (!canLoad || !sentinel || !root) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.at(-1)?.isIntersecting)
					void loadMoreCatalog(JSON.parse(paramsKey) as CatalogQuery);
			},
			{ root, rootMargin: "0px 0px 600px 0px" },
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, [canLoad, paramsKey, areaRef]);

	return (
		<>
			<div ref={sentinelRef} aria-hidden className="h-px" />
			{results.moreError ? (
				<div role="alert" className={cn(footerClass, "text-destructive")}>
					<span className="flex min-w-0 items-center gap-1.5">
						<OctagonX className="shrink-0" />
						<span className="truncate">
							{t("catalog.loadMoreFailed")} · {errorText(results.moreError)}
						</span>
					</span>
					<Button variant="outline" size="xs" onClick={() => void loadMoreCatalog(params)}>
						{t("common.retry")}
					</Button>
				</div>
			) : (
				!hasMore && (
					<p className={cn(footerClass, "text-muted-foreground")}>
						{state.source !== "all" && results.offset < results.total
							? t("catalog.tooFar")
							: t("catalog.end", { count: formatNumber(count) })}
					</p>
				)
			)}
		</>
	);
}
