import {
	CircleAlert,
	Compass,
	Info,
	LoaderCircle,
	OctagonX,
	Plus,
	Puzzle,
	RefreshCw,
	RotateCcw,
	SearchX,
	WifiOff,
	type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { HomePopular } from "@/components/home/home-popular";
import { ContentGroups, type ContentGroup } from "@/components/instances/content-groups";
import { ContentTileSkeleton } from "@/components/instances/content-tile";
import { SearchField } from "@/components/search-field";
import { Segments } from "@/components/segments";
import { TrashDialog } from "@/components/trash-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { ariaSearchShortcuts, useSearchShortcut } from "@/hooks/use-search-shortcut";
import { CONTENT_TYPES, type ContentItem, type ContentType, type Instance } from "@/lib/api";
import { isSourceEnabled, setCatalogContext, setCatalogType, SOURCE_NAMES, useSources } from "@/lib/catalog";
import {
	checkContentUpdates,
	loadContent,
	removeContent,
	useInstanceContent,
	useUpdatesCheck,
	type InstanceContent,
	type UpdatesCheck,
} from "@/lib/content";
import {
	contentBusy,
	failuresText,
	sourceTotal,
	updateAllContent,
	updateAllKey,
	useInstallUi,
} from "@/lib/content-install";
import { itemName, lockText, majoritySource, useContentLock, type ContentLock } from "@/lib/content-view";
import { useDownloads } from "@/lib/downloads";
import { errorText } from "@/lib/errors";
import { formatAgo, formatBytes, formatNumber } from "@/lib/format";
import { useHomePopular } from "@/lib/home-popular";
import {
	contentHeight,
	GROUP_HEADER,
	PANEL_PADDING,
	popularSlot,
	shrinkPopular,
	TILE_GAP,
	tileLayout,
	TOOLBAR,
	trimPopular,
	type InstanceLayout,
} from "@/lib/instance-layout";
import { saveScroll, setContentFilter, useInstancePageState, type ContentFilter } from "@/lib/instance-page";
import { navigate } from "@/lib/router";

const NONE: ContentItem[] = [];
const NO_KEYS: never[] = [];
/** Пустое состояние, когда под ним «Популярное». */
const EMPTY_HEIGHT = 208;
/** Уже — сегменты не помещаются. */
const SEGMENTS_FROM = 760;
const MANY_SEGMENTS_FROM = 900;
const POPULAR_FROM = 760;

type GroupedItems = { updates: ContentItem[]; byType: [ContentType, ContentItem[]][] };

function split(items: ContentItem[]): GroupedItems {
	return {
		updates: items.filter((item) => item.update),
		byType: CONTENT_TYPES.map((type): [ContentType, ContentItem[]] => [
			type,
			items.filter((item) => item.type === type && !item.update),
		]).filter(([, list]) => list.length > 0),
	};
}

export function ContentTab({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t, i18n } = useTranslation();
	const content = useInstanceContent(instance.id);
	const check = useUpdatesCheck(instance.id);
	const page = useInstancePageState();
	const ui = useInstallUi();
	const downloads = useDownloads();
	const lock = useContentLock(instance);
	const sources = useSources().items;
	const [query, setQuery] = useState("");
	const [removing, setRemoving] = useState<ContentItem | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const ready = content?.status === "ready";
	const loading = !content || content.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);
	const vanilla = instance.loader.kind === "vanilla";

	useEffect(() => {
		void checkContentUpdates(instance.id);
	}, [instance.id]);

	const items = ready ? content.items : NONE;
	const types = useMemo(
		() => CONTENT_TYPES.filter((type) => items.some((item) => item.type === type)),
		[items],
	);
	const stored = page.filters[instance.id] ?? "all";
	const filter: ContentFilter = stored !== "all" && types.some((type) => type === stored) ? stored : "all";
	const needle = query.trim().toLocaleLowerCase();
	useSearchShortcut(searchRef, items.length > 0);

	const all = useMemo(() => split(items), [items]);
	const sizes = [all.updates.length, ...all.byType.map(([, list]) => list.length)];
	const sizeKey = sizes.join();
	const tiles = useMemo(
		() => tileLayout(layout, sizes),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[layout.width, layout.height, sizeKey],
	);
	const majority = useMemo(() => majoritySource(items), [items]);

	// За одно посещение «Популярное» только ужимается; заново место считается, если изменилось окно.
	const slotKey = `${layout.width}x${layout.height}`;
	const [slot, setSlot] = useState<{ key: string; value: ReturnType<typeof popularSlot> } | null>(null);
	const installing = lock === "installing";
	if (ready && !installing) {
		const used = items.length ? TOOLBAR + contentHeight(sizes, tiles) : EMPTY_HEIGHT;
		if (slot?.key !== slotKey) {
			const allowed = items.length > 0 || layout.main.width >= POPULAR_FROM;
			setSlot({ key: slotKey, value: allowed ? popularSlot(layout, used) : null });
		} else {
			const value = shrinkPopular(slot.value, layout, used);
			if (value !== slot.value) setSlot({ key: slotKey, value });
		}
	}
	const popular = useHomePopular(instance, ready && !installing && Boolean(slot?.value));
	const rect =
		slot?.value && ready && !installing && popular.status === "ready" && !needle
			? trimPopular(slot.value, popular.hits.length)
			: null;

	const matches = useMemo(() => {
		const collator = new Intl.Collator(i18n.language, { sensitivity: "base", numeric: true });
		return items
			.filter(
				(item) =>
					!needle ||
					[item.project?.title, item.project?.author, item.file].some((text) =>
						text?.toLocaleLowerCase().includes(needle),
					),
			)
			.sort((a, b) => collator.compare(itemName(a), itemName(b)));
	}, [items, needle, i18n.language]);
	const shown = useMemo(
		() => (filter === "all" ? matches : matches.filter((item) => item.type === filter)),
		[matches, filter],
	);

	// Пропала последняя видимая плитка, а с ней и список с фокусом.
	const emptyRef = useRef<HTMLButtonElement>(null);
	const hadTiles = useRef(false);
	useEffect(() => {
		if (shown.length) hadTiles.current = true;
		if (shown.length || !ready || removing || !hadTiles.current) return;
		hadTiles.current = false;
		// Окно удаления, закрываясь, отпускает фокус само.
		const timer = setTimeout(() => {
			if (document.activeElement === document.body) (searchRef.current ?? emptyRef.current)?.focus();
		}, 300);
		return () => clearTimeout(timer);
	}, [shown.length, ready, removing]);

	const listRef = useRef<HTMLDivElement>(null);
	const listKey = `${filter}:${needle}`;
	const listBefore = useRef(listKey);
	useLayoutEffect(() => {
		if (listBefore.current === listKey) return;
		listBefore.current = listKey;
		saveScroll(instance.id, "content", 0);
		if (listRef.current) listRef.current.scrollTop = 0;
	}, [listKey, instance.id]);

	const checking = check?.status === "checking";
	const checkedAt = check?.checkedAt ?? null;
	const updatingAll = Boolean(ui.pending[updateAllKey(instance.id)]);
	const groups = useMemo(() => {
		const { updates, byType } = split(shown);
		const list: ContentGroup[] = [];
		const summary = (group: ContentItem[]) =>
			t("content.summary", {
				count: group.length,
				size: formatBytes(group.reduce((sum, item) => sum + item.size, 0)),
			});
		if (updates.length)
			list.push({
				key: "updates",
				title: t("content.updates"),
				hint: summary(updates),
				items: updates,
				aside: checking ? undefined : (
					<UpdateAll
						instanceId={instance.id}
						checkedAt={checkedAt}
						pending={updatingAll}
						lock={lock}
					/>
				),
			});
		for (const [type, group] of byType) {
			const disabled = group.filter((item) => !item.enabled).length;
			list.push({
				key: type,
				title: t(`catalog.type.${type}`),
				hint: summary(group),
				items: group,
				aside: disabled > 0 && (
					<span className="text-[13px]/[18px] text-muted-foreground">
						{t("content.summaryDisabled", { count: disabled })}
					</span>
				),
			});
		}
		if (checking && list.length) list[0].aside = <Checking />;
		return list;
	}, [shown, checking, checkedAt, updatingAll, lock, instance.id, t]);

	const add = () => {
		setCatalogType(filter === "all" ? (vanilla ? "resourcepack" : "mod") : filter);
		setCatalogContext(instance.id, { flash: true });
		navigate("/catalog");
	};

	const reset = () => {
		setQuery("");
		searchRef.current?.focus();
	};

	const { height } = layout.main;
	const listHeight = rect ? rect.top - layout.gap : height;
	let body: ReactNode;
	if (content?.status === "error")
		body = (
			<CenteredState
				icon={OctagonX}
				tone="destructive"
				heading="h2"
				title={t("content.error.title")}
				description={content.error ? errorText(content.error) : t("errors.fallback")}
				action={
					<Button variant="outline" onClick={() => void loadContent(instance.id)}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				}
			/>
		);
	else if (loading) body = showSkeleton && <ContentSkeleton layout={layout} />;
	else if (!items.length)
		body = (
			<div className="flex flex-1 items-center justify-center">
				<CenteredState
					fill={false}
					icon={Puzzle}
					heading="h2"
					title={vanilla ? t("content.empty.titleVanilla") : t("content.empty.title")}
					description={t("content.empty.description")}
					action={
						<Button ref={emptyRef} variant="outline" onClick={add}>
							<Compass />
							{t("content.empty.action")}
						</Button>
					}
				/>
			</div>
		);
	else
		body = (
			<>
				<div className="mb-2 flex h-9 shrink-0 items-center gap-2">
					{types.length > 1 && (
						<TypeFilter
							value={filter}
							types={types}
							items={items}
							compact={
								layout.main.width < SEGMENTS_FROM ||
								(types.length > 3 && layout.main.width < MANY_SEGMENTS_FROM)
							}
							onChange={(value) => setContentFilter(instance.id, value)}
						/>
					)}
					<SearchField
						value={query}
						onChange={setQuery}
						placeholder={t("content.search")}
						inputRef={searchRef}
						keyShortcuts={ariaSearchShortcuts}
						className="min-w-0 flex-1"
					/>
					<Button variant="outline" className="shrink-0" onClick={add}>
						<Plus />
						{t("content.add")}
					</Button>
				</div>
				<CatalogNotice instanceId={instance.id} content={content} check={check} />
				<p role="status" className="sr-only">
					{needle ? t("content.found", { count: shown.length }) : ""}
				</p>
				{shown.length ? (
					<ContentGroups
						scrollRef={listRef}
						instance={instance}
						groups={groups}
						tiles={tiles}
						collapsed={page.collapsed[instance.id] ?? NO_KEYS}
						searching={Boolean(needle)}
						data={{
							lock,
							majority,
							busy: (item) =>
								item.project
									? contentBusy(ui, downloads, instance.id, item.project.id)
									: false,
							sourceEnabled: (item) =>
								!item.project || isSourceEnabled(item.project.source, sources),
							onRemove: setRemoving,
						}}
					/>
				) : (
					<CenteredState
						icon={SearchX}
						heading="h2"
						title={t("content.noResults")}
						description={t("content.byQuery", { query: query.trim() })}
						action={
							<>
								<Button variant="outline" onClick={reset}>
									{t("instances.search.reset")}
								</Button>
								{matches.length > 0 && (
									<Button
										variant="outline"
										onClick={() => {
											setContentFilter(instance.id, "all");
											searchRef.current?.focus();
										}}
									>
										{t("instances.search.everywhere")}
									</Button>
								)}
							</>
						}
					/>
				)}
			</>
		);

	return (
		<>
			<div className="flex flex-col" style={{ height: listHeight }}>
				{body}
			</div>
			{rect && (
				<HomePopular
					state={popular}
					layout={{ padding: PANEL_PADDING, projectIcon: 40 }}
					rect={rect}
				/>
			)}
			<TrashDialog
				open={removing !== null}
				onClose={() => setRemoving(null)}
				title={t("content.remove.title", { name: removing ? itemName(removing) : "" })}
				description={removing?.file ?? ""}
				remove={async (allowPermanent) =>
					removing ? removeContent(instance.id, [removing], allowPermanent) : null
				}
			/>
		</>
	);
}

function TypeFilter({
	value,
	types,
	items,
	compact,
	onChange,
}: {
	value: ContentFilter;
	types: ContentType[];
	items: ContentItem[];
	compact: boolean;
	onChange: (value: ContentFilter) => void;
}) {
	const { t } = useTranslation();
	const options = [
		{ value: "all", label: t("content.all"), count: items.length },
		...types.map((type) => ({
			value: type as string,
			label: t(`catalog.type.${type}`),
			count: items.filter((item) => item.type === type).length,
		})),
	];
	const change = (next: string) => onChange(next as ContentFilter);
	if (!compact)
		return (
			<Segments
				label={t("content.typeLabel")}
				value={value}
				onChange={change}
				layoutId="content-type"
				options={options.map(({ value, label, count }) => ({
					value,
					content: (
						<span className="flex items-center gap-1.5">
							{label}
							<span className="text-muted-foreground tabular-nums">{formatNumber(count)}</span>
						</span>
					),
				}))}
			/>
		);
	return (
		<Select value={value} onValueChange={change}>
			<SelectTrigger aria-label={t("content.typeLabel")} className="w-31 shrink-0">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map(({ value, label, count }) => (
					<SelectItem key={value} value={value}>
						{`${label} · ${formatNumber(count)}`}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function Checking() {
	const { t } = useTranslation();
	return (
		<span role="status" className="flex items-center gap-1.5 text-[13px]/[18px] text-muted-foreground">
			<LoaderCircle className="animate-spin" />
			{t("content.checking")}
		</span>
	);
}

function UpdateAll({
	instanceId,
	checkedAt,
	pending,
	lock,
}: {
	instanceId: string;
	checkedAt: number | null;
	pending: boolean;
	lock: ContentLock;
}) {
	const { t } = useTranslation();
	const disabled = Boolean(lock) || pending;
	const hint = lockText(lock) ?? (checkedAt ? t("content.checkedAt", { when: formatAgo(checkedAt) }) : "");
	return (
		<Tooltip open={hint ? undefined : false}>
			<TooltipTrigger asChild>
				<Button
					variant="outline"
					size="sm"
					aria-disabled={disabled || undefined}
					className="focus-visible:-outline-offset-2 aria-disabled:cursor-default aria-disabled:opacity-45"
					onClick={() => {
						if (!disabled) void updateAllContent(instanceId);
					}}
				>
					{pending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
					{t("content.updateAllShort")}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{hint}</TooltipContent>
		</Tooltip>
	);
}

/** Каталог выключен или не ответил: обновления проверены не у всех. */
function CatalogNotice({
	instanceId,
	content,
	check,
}: {
	instanceId: string;
	content: InstanceContent;
	check: UpdatesCheck | null;
}) {
	const { t } = useTranslation();
	const sources = useSources().items;
	const { items } = content;
	const disabled = items.find((item) => item.project && !isSourceEnabled(item.project.source, sources))
		?.project?.source;

	let text: string | null = null;
	let Icon: LucideIcon = WifiOff;
	if (disabled) {
		Icon = Info;
		text = t("content.sourceDisabled", { source: SOURCE_NAMES[disabled] });
	} else if (check?.status !== "checking") {
		// Свежая проверка обновлений важнее того, что ядро видело при чтении списка.
		const failed =
			check?.status === "done" ? check.failedSources : check ? [] : (content.failedSources ?? []);
		const error = check?.status === "error" ? check.error : null;
		const network = error?.code === "network";
		if (error && !network) {
			Icon = CircleAlert;
			text =
				error.code === "source_unavailable" && error.details === "timeout"
					? t("content.sourcesTimeout")
					: t("content.updatesFailed", { error: errorText(error) });
		} else if (failed.length)
			text = failuresText(failed, (source) => sourceTotal(items, source, "check"), "check");
		// Удачная проверка значит, что сеть есть: прежний признак `offline` уже не важен.
		else if (network || (content.offline && check?.status !== "done")) text = t("content.offline");
	}
	if (!text) return null;
	return (
		<div className="flex h-8 shrink-0 items-center gap-1.5 text-[13px]/[18px] text-muted-foreground">
			<Icon className="shrink-0" />
			<span className="min-w-0 truncate" title={text}>
				{text}
			</span>
			{!disabled && (
				<Button
					variant="ghost"
					size="sm"
					className="shrink-0 focus-visible:-outline-offset-2"
					onClick={() => void checkContentUpdates(instanceId, true)}
				>
					<RotateCcw />
					{t("common.retry")}
				</Button>
			)}
		</div>
	);
}

export function ContentSkeleton({ layout }: { layout: InstanceLayout }) {
	const { columns, column } = tileLayout(layout, []);
	const { height } = layout.main;
	const step = 48 + TILE_GAP;
	const rows = Math.ceil((height - TOOLBAR - GROUP_HEADER) / step);
	return (
		<div aria-busy className="relative overflow-clip" style={{ height }}>
			<div className="flex h-9 items-center gap-2">
				<Skeleton className="h-9 w-31 rounded-lg" />
				<Skeleton className="h-9 flex-1 rounded-lg" />
				<Skeleton className="h-9 w-28 rounded-lg" />
			</div>
			<Skeleton className="mt-[17px] h-4 w-36" />
			{Array.from({ length: rows * columns }, (_, i) => (
				<ContentTileSkeleton
					key={i}
					icon={32}
					style={{
						left: (i % columns) * (column + TILE_GAP),
						top: TOOLBAR + GROUP_HEADER + Math.floor(i / columns) * step,
						width: column,
						height: 48,
					}}
				/>
			))}
		</div>
	);
}
