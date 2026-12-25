import { ArrowUpDown, FolderOpen } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CatalogStatus } from "@/components/catalog/catalog-status";
import { CategoryPicker } from "@/components/catalog/category-picker";
import { fieldClass } from "@/components/catalog/field-style";
import { FieldHint, FieldText, LoaderSelect } from "@/components/catalog/filter-field";
import { GameVersionPicker } from "@/components/catalog/game-version-picker";
import { InstanceContextPicker } from "@/components/catalog/instance-context-picker";
import { SearchField } from "@/components/search-field";
import { segmentGroup, segmentItem, segmentThumb } from "@/components/segment";
import { SlidingMarker } from "@/components/sliding-marker";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ariaSearchShortcuts, useSearchShortcut } from "@/hooks/use-search-shortcut";
import type { Instance } from "@/lib/api";
import {
	applyCatalogQuery,
	CATALOG_SOURCES,
	catalogTypesOf,
	contextInstance,
	effectiveFilters,
	effectiveSort,
	loadCategories,
	LOADER_FILTER_NAMES,
	loaderOptions,
	setCatalogContext,
	setCatalogFilters,
	setCatalogQuery,
	setCatalogSort,
	setCatalogSource,
	setCompatibleOnly,
	sortsOf,
	SOURCE_NAMES,
	useSources,
	viewInfo,
	type CatalogSource,
	type CatalogState,
	type ViewInfo,
} from "@/lib/catalog";
import type { CatalogLayout } from "@/lib/catalog-layout";
import { useInstances } from "@/lib/instances";
import { pickModpackFile } from "@/lib/modpacks";
import { ariaShortcut } from "@/lib/platform";
import { cn } from "@/lib/utils";

const loaderName = (loader: string) => LOADER_FILTER_NAMES[loader] ?? loader;

type ToolbarProps = {
	state: CatalogState;
	/** Сборка, для которой ищем; у модпаков её нет. */
	instance: Instance | null;
	layout: CatalogLayout;
	onRetry: () => void;
	/** ↓ из поиска. */
	focusTiles: () => void;
};

export function CatalogToolbar({ state, instance, layout, onRetry, focusTiles }: ToolbarProps) {
	const { t } = useTranslation();
	const categoriesRef = useRef<HTMLButtonElement>(null);
	const [categoriesOpen, setCategoriesOpen] = useState(false);
	const info = viewInfo(state.source, useSources());
	const { source, type } = state;

	// Нужны и до открытия списка: подписи чипов берутся из категорий источника.
	useEffect(() => {
		if (source !== "all") loadCategories(type, source);
	}, [source, type]);

	return (
		<section
			aria-label={t("catalog.filter.label")}
			className="flex shrink-0 flex-col gap-2 rounded-2xl bg-panel px-3 pt-3 pb-2"
		>
			<div className="flex h-9 gap-3">
				<Types state={state} info={info} />
				<Search state={state} focusTiles={focusTiles} />
			</div>
			<div className="flex h-9 items-center gap-2">
				<Filters state={state} instance={instance} layout={layout} info={info} />
				<CategoryPicker
					state={state}
					open={categoriesOpen}
					onOpenChange={setCategoriesOpen}
					triggerRef={categoriesRef}
				/>
				<Sort state={state} info={info} icon={layout.toolbar === "narrow"} />
			</div>
			<CatalogStatus
				state={state}
				tight={layout.tight}
				categoriesRef={categoriesRef}
				onOpenCategories={() => setCategoriesOpen(true)}
				onRetry={onRetry}
			/>
		</section>
	);
}

function Types({ state, info }: { state: CatalogState; info: ViewInfo }) {
	const { t } = useTranslation();
	const group = useId();
	return (
		<TabsPrimitive.List aria-label={t("catalog.typesLabel")} className={segmentGroup}>
			{catalogTypesOf(info).map((type) => (
				<TabsPrimitive.Trigger
					key={type}
					value={type}
					className={cn(segmentItem, "px-3 aria-selected:text-foreground")}
				>
					{type === state.type && (
						<SlidingMarker group={group} value={type} className={segmentThumb} />
					)}
					<span className="relative">{t(`catalog.type.${type}`)}</span>
				</TabsPrimitive.Trigger>
			))}
		</TabsPrimitive.List>
	);
}

function Search({ state, focusTiles }: Pick<ToolbarProps, "state" | "focusTiles">) {
	const { t } = useTranslation();
	const ref: RefObject<HTMLInputElement | null> = useRef(null);
	useSearchShortcut(ref);
	return (
		<SearchField
			inputRef={ref}
			value={state.query}
			placeholder={t(`catalog.search.${state.type}`)}
			keyShortcuts={ariaSearchShortcuts}
			className="min-w-50 flex-1"
			onChange={(value) => {
				setCatalogQuery(value);
				if (!value) applyCatalogQuery("");
			}}
			onKeyDown={(event) => {
				if (event.key === "Enter") applyCatalogQuery();
				if (event.key !== "ArrowDown") return;
				event.preventDefault();
				focusTiles();
			}}
		/>
	);
}

function Filters({
	state,
	instance,
	layout,
	info,
}: Omit<ToolbarProps, "onRetry" | "focusTiles"> & { info: ViewInfo }) {
	const { t } = useTranslation();
	const store = useInstances();
	const { locked, gameVersions, loaders } = effectiveFilters(state, instance);
	const options = loaderOptions(state.type, info);
	const labelled = layout.toolbar === "wide";
	const hint = (label: string) => (locked ? t("catalog.filter.lockedHint") : labelled ? undefined : label);
	return (
		<>
			{state.type === "modpack" ? (
				<Button
					variant="outline"
					className="px-3"
					aria-keyshortcuts={ariaShortcut("O")}
					onClick={(e) => void pickModpackFile(e.currentTarget)}
				>
					<FolderOpen />
					{t("catalog.fromFile")}
				</Button>
			) : (
				<>
					<InstanceContextPicker
						instances={store.instances}
						value={contextInstance(store.instances, state.contextId)}
						flash={state.contextFlash}
						className={labelled ? "w-40" : "w-35"}
						onChange={(id) => setCatalogContext(id, { persist: true })}
					/>
					{instance && (
						<label className="flex shrink-0 items-center gap-2 px-1.5 text-sm font-medium">
							{t("catalog.filter.compatibleShort")}
							<Switch checked={state.compatibleOnly} onCheckedChange={setCompatibleOnly} />
						</label>
					)}
				</>
			)}
			<SourceSelect value={state.source} labelled={labelled} />
			<GameVersionPicker
				value={locked ? (gameVersions[0] ?? null) : state.filters.gameVersion}
				onChange={(gameVersion) => setCatalogFilters({ gameVersion })}
				labelled={labelled}
				hint={hint(t("catalog.filter.gameVersion"))}
				locked={locked}
			/>
			{options && (
				<LoaderSelect
					value={(locked ? loaders[0] : state.filters.loader) ?? null}
					options={options}
					nameOf={loaderName}
					onChange={(loader) => setCatalogFilters({ loader })}
					labelled={labelled}
					hint={hint(t("catalog.filter.loader"))}
					locked={locked}
				/>
			)}
		</>
	);
}

function SourceSelect({ value, labelled }: { value: CatalogSource; labelled: boolean }) {
	const { t } = useTranslation();
	const sources = useSources();
	const label = t("catalog.source.label");
	const nameOf = (id: CatalogSource) => (id === "all" ? t("catalog.source.all") : SOURCE_NAMES[id]);
	return (
		<Select value={value} onValueChange={(next) => setCatalogSource(next as CatalogSource)}>
			<FieldHint text={labelled ? undefined : label}>
				<SelectTrigger aria-label={`${label}: ${nameOf(value)}`} className={fieldClass}>
					<SelectValue>
						<FieldText label={label} value={nameOf(value)} any="" labelled={labelled} />
					</SelectValue>
				</SelectTrigger>
			</FieldHint>
			<SelectContent position="popper" className="max-w-72">
				{CATALOG_SOURCES.filter(
					(id) => id === "all" || sources.items.some((source) => source.id === id),
				).map((id) => {
					const enabled = viewInfo(id, sources).enabled;
					return (
						<SelectItem key={id} value={id} disabled={!enabled}>
							<span className="flex flex-col items-start">
								{nameOf(id)}
								{!enabled && id !== "all" && (
									<span className="text-[13px]/[18px] text-muted-foreground">
										{t("catalog.source.disabled", { source: SOURCE_NAMES[id] })}
									</span>
								)}
							</span>
						</SelectItem>
					);
				})}
			</SelectContent>
		</Select>
	);
}

function Sort({ state, info, icon }: { state: CatalogState; info: ViewInfo; icon: boolean }) {
	const { t } = useTranslation();
	const sort = effectiveSort(state, info);
	const label = `${t("catalog.sort.label")}: ${t(`catalog.sort.${sort}`)}`;
	return (
		<Select value={sort} onValueChange={(value) => setCatalogSort(value as typeof sort)}>
			<FieldHint text={icon ? label : undefined}>
				<SelectTrigger
					aria-label={label}
					className={cn(
						fieldClass,
						"ml-auto",
						icon ? "size-9 justify-center px-0 [&>span:last-child]:hidden" : "w-49",
					)}
				>
					{icon ? <ArrowUpDown /> : <SelectValue />}
				</SelectTrigger>
			</FieldHint>
			<SelectContent position="popper" align="end">
				{sortsOf(info).map((value) => (
					<SelectItem key={value} value={value}>
						{t(`catalog.sort.${value}`)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
