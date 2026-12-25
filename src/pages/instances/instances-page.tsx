import { OctagonX, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { HomeBlock } from "@/components/home/home-block";
import { InstanceRow, InstanceRowSkeleton } from "@/components/instances/instance-row";
import { InstancesEmpty } from "@/components/instances/instances-empty";
import { InstancesNav } from "@/components/instances/instances-nav";
import { ModpackShelf } from "@/components/instances/modpack-shelf";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateShortcut } from "@/hooks/use-create-shortcut";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize } from "@/hooks/use-main-size";
import { ariaSearchShortcuts, useSearchShortcut } from "@/hooks/use-search-shortcut";
import { LOADER_KINDS, type Instance, type LoaderKind } from "@/lib/api";
import { errorText } from "@/lib/errors";
import {
	checkSelectedFolder,
	findGroup,
	getGroupsUi,
	inFolder,
	listGroups,
	selectFolder,
	setGroupVisibilityProbe,
	useGroupsUi,
	type FolderPick,
} from "@/lib/groups";
import { compareRecent, reloadInstances, useInstances } from "@/lib/instances";
import { COLUMN_GAP, instancesLayout, LIST_PADDING, type InstancesLayout } from "@/lib/instances-layout";
import { compareGameVersions, LOADER_NAMES } from "@/lib/loaders";
import { useModpackShelf } from "@/lib/modpack-shelf";
import { useModpackFileShortcut } from "@/lib/modpacks";
import { readStorage, writeStorage } from "@/lib/storage";

/** Пока список не пришёл, раскладка рассчитана на столько сборок. */
const EXPECTED = 5;

const SORTS = ["recent", "name", "version", "created"] as const;
type Sort = (typeof SORTS)[number];
const SORT_KEY = "instances-sort";

writeStorage("instances-view", null);

function loadSort(): Sort {
	const value = readStorage(SORT_KEY);
	return SORTS.includes(value as Sort) ? (value as Sort) : "recent";
}

function sortInstances(instances: Instance[], sort: Sort, lang: string): Instance[] {
	const list = [...instances];
	switch (sort) {
		case "recent":
			return list.sort(compareRecent);
		case "name":
			return list.sort((a, b) =>
				a.name.localeCompare(b.name, lang, { numeric: true, sensitivity: "base" }),
			);
		case "version":
			return list.sort(
				(a, b) => compareGameVersions(a.gameVersion, b.gameVersion) || compareRecent(a, b),
			);
		case "created":
			return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
	}
}

function matches(instance: Instance, query: string): boolean {
	const haystack = `${instance.name} ${instance.gameVersion} ${LOADER_NAMES[instance.loader.kind]}`;
	return haystack.toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

export function InstancesPage() {
	const { t, i18n } = useTranslation();
	const store = useInstances();
	const { selected } = useGroupsUi();
	const [ref, size] = useMainSize();
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<LoaderKind | null>(null);
	const [sort, setSort] = useState<Sort>(loadSort);
	const searchRef = useRef<HTMLInputElement>(null);
	const emptyRef = useRef<HTMLDivElement>(null);
	const { instances } = store;
	const ready = store.status === "ready";
	const failed = store.status === "error";
	const empty = ready && instances.length === 0;
	const showSkeleton = useDelayedFlag(!ready && !failed, 150);
	const shelf = useModpackShelf(instances);

	const loaders = useMemo(() => {
		const present = new Set(instances.map((i) => i.loader.kind));
		return LOADER_KINDS.filter((kind) => present.has(kind));
	}, [instances]);
	const folders = useMemo(() => listGroups(instances, i18n.language), [instances, i18n.language]);
	// Загрузчик пропал из списка или остался один — фильтра больше нет.
	if (filter && ready && (loaders.length < 2 || !loaders.includes(filter))) setFilter(null);
	const loader = filter && loaders.includes(filter) ? filter : null;
	const needle = query.trim();

	const folderName = selected?.startsWith("g:") ? findGroup(instances, selected.slice(2)) : null;
	const preset = folderName ? { group: folderName } : undefined;
	useCreateShortcut(ready, preset);
	useModpackFileShortcut(ready);

	useEffect(() => {
		if (ready) checkSelectedFolder(instances);
	}, [ready, instances]);

	useSearchShortcut(searchRef, ready);

	const visible = useMemo(
		() =>
			sortInstances(instances, sort, i18n.language).filter(
				(i) =>
					inFolder(i, selected) &&
					(!loader || i.loader.kind === loader) &&
					(!needle || matches(i, needle)),
			),
		[instances, sort, i18n.language, selected, loader, needle],
	);

	// Пропала последняя видимая сборка, а с ней и список с фокусом.
	const shownBefore = useRef(false);
	useLayoutEffect(() => {
		const lost = shownBefore.current && !visible.length;
		shownBefore.current = visible.length > 0;
		if (!lost) return;
		const restore = () => {
			if (document.activeElement !== document.body) return;
			(searchRef.current ?? emptyRef.current?.querySelector("button"))?.focus();
		};
		restore();
		// Окно удаления закрывается позже и отпускает фокус само.
		setTimeout(restore, 300);
	}, [visible.length]);

	// Перенос из меню проверяет, видна ли сборка на странице, иначе показывает тост.
	useEffect(() => {
		setGroupVisibilityProbe(
			(instance) =>
				inFolder(instance, getGroupsUi().selected) &&
				(!loader || instance.loader.kind === loader) &&
				(!needle || matches(instance, needle)),
		);
		return () => setGroupVisibilityProbe(null);
	}, [loader, needle]);

	const layout =
		size &&
		instancesLayout({
			...size,
			count: ready ? instances.length : EXPECTED,
			folders: folders.length,
			loaders: loaders.length,
			packs: !shelf.absent,
		});

	const changeSort = (value: string) => {
		setSort(value as Sort);
		writeStorage(SORT_KEY, value);
	};
	const everywhere = () => {
		selectFolder(null);
		setFilter(null);
		searchRef.current?.focus();
	};
	const reset = () => {
		setQuery("");
		setFilter(null);
		searchRef.current?.focus();
	};

	if (!layout) return <div ref={ref} className="flex flex-1" />;

	const top = { left: 0, top: 0, width: layout.width, height: layout.nav.height };
	const title = selected === null ? t("groups.all") : (folderName ?? t("groups.none"));
	return (
		<div
			ref={ref}
			className="flex flex-1 flex-col px-page select-none"
			style={{ paddingTop: layout.top }}
		>
			{(failed || empty) && <h1 className="sr-only">{t("instances.title")}</h1>}
			<div className="relative shrink-0" style={{ width: layout.width, height: layout.height }}>
				{failed ? (
					<HomeBlock rect={top} layout={{ padding: LIST_PADDING }} className="flex">
						<CenteredState
							icon={OctagonX}
							tone="destructive"
							heading="h2"
							title={t("instances.loadFailed")}
							description={store.error ? errorText(store.error) : t("errors.fallback")}
							action={
								<Button variant="outline" onClick={() => void reloadInstances()}>
									<RotateCcw />
									{t("common.retry")}
								</Button>
							}
						/>
					</HomeBlock>
				) : empty ? (
					<HomeBlock rect={top} layout={{ padding: LIST_PADDING }}>
						<div ref={emptyRef} className="h-full">
							<InstancesEmpty />
						</div>
					</HomeBlock>
				) : (
					<>
						<InstancesNav
							instances={ready ? instances : null}
							showSkeleton={showSkeleton}
							layout={layout}
							folders={folders}
							loaders={loaders}
							loader={loader}
							onLoader={setFilter}
							preset={preset}
						/>
						<HomeBlock
							rect={layout.list}
							layout={{ padding: LIST_PADDING }}
							aria-label={title}
							aria-busy={!ready || undefined}
							className="flex flex-col"
						>
							<div className="flex shrink-0 items-center gap-2">
								<SearchField
									inputRef={searchRef}
									value={query}
									onChange={setQuery}
									placeholder={t("instances.search.placeholder")}
									keyShortcuts={ariaSearchShortcuts}
									className="min-w-0 flex-1"
								/>
								<Select value={sort} onValueChange={changeSort}>
									<SelectTrigger
										className="h-9 w-44 shrink-0"
										aria-label={t("instances.sort.label")}
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent position="popper" align="end">
										{SORTS.map((option) => (
											<SelectItem key={option} value={option}>
												{t(`instances.sort.${option}`)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
							<span role="status" className="sr-only">
								{ready && (needle || loader)
									? t("instances.found", { count: visible.length })
									: null}
							</span>
							{!ready ? (
								showSkeleton && <ListSkeleton layout={layout} />
							) : visible.length ? (
								<InstancesList
									key={`${selected}:${loader}`}
									instances={visible}
									layout={layout}
									folders={selected === null && folders.length > 0}
									onLost={() => searchRef.current?.focus()}
								/>
							) : (
								<Nothing
									query={needle}
									loader={loader}
									selected={selected}
									folder={folderName}
									onEverywhere={everywhere}
									onReset={reset}
									onAllLoaders={() => {
										setFilter(null);
										searchRef.current?.focus();
									}}
								/>
							)}
						</HomeBlock>
					</>
				)}
				{layout.packs && <ModpackShelf hits={shelf.hits} rect={layout.packs} />}
			</div>
		</div>
	);
}

/** Прокручивается только список: место под полосу занято всегда. */
const listClass =
	"mt-4 -mr-4 -mb-4 -ml-4 min-h-0 flex-1 [scrollbar-gutter:stable] overflow-x-clip overflow-y-auto pr-[calc(16px-var(--scrollbar-width))] pb-4 pl-4";

function gridStyle(layout: InstancesLayout) {
	return {
		gridTemplateColumns: `repeat(${layout.list.columns}, minmax(0, 1fr))`,
		columnGap: COLUMN_GAP,
	};
}

function InstancesList({
	instances,
	layout,
	folders,
	onLost,
}: {
	instances: Instance[];
	layout: InstancesLayout;
	folders: boolean;
	onLost: () => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	/** Где был фокус: сборка могла пропасть вместе с ним. */
	const focused = useRef<{ id: string; index: number } | null>(null);

	useLayoutEffect(() => {
		const last = focused.current;
		if (!last || instances.some((i) => i.id === last.id)) return;
		focused.current = null;
		const next = instances[Math.min(last.index, instances.length - 1)];
		const restore = () => {
			if (document.activeElement !== document.body) return;
			const link = ref.current?.querySelector<HTMLElement>(`[data-link="${CSS.escape(next.id)}"]`);
			if (link) link.focus();
			else onLost();
		};
		restore();
		// Окно удаления закрывается позже и отпускает фокус само.
		setTimeout(restore, 300);
	}, [instances, onLost]);

	return (
		<motion.div
			ref={ref}
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			transition={{ duration: 0.15 }}
			className={listClass}
			onFocus={(event) => {
				const row = event.target.closest(".row-plate");
				const id = row?.querySelector<HTMLElement>("[data-link]")?.dataset.link;
				if (id) focused.current = { id, index: instances.findIndex((i) => i.id === id) };
			}}
			onBlur={(event) => {
				if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node))
					if (!(event.relatedTarget as HTMLElement).closest('[role="alertdialog"], [role="menu"]'))
						focused.current = null;
			}}
		>
			<div className="grid" style={gridStyle(layout)}>
				{instances.map((instance) => (
					<InstanceRow key={instance.id} instance={instance} layout={layout} folders={folders} />
				))}
			</div>
		</motion.div>
	);
}

function ListSkeleton({ layout }: { layout: InstancesLayout }) {
	return (
		<div className={listClass}>
			<div className="grid" style={gridStyle(layout)}>
				{Array.from({ length: EXPECTED }, (_, i) => (
					<InstanceRowSkeleton key={i} layout={layout} />
				))}
			</div>
		</div>
	);
}

function Nothing({
	query,
	loader,
	selected,
	folder,
	onEverywhere,
	onReset,
	onAllLoaders,
}: {
	query: string;
	loader: LoaderKind | null;
	selected: FolderPick;
	folder: string | null;
	onEverywhere: () => void;
	onReset: () => void;
	onAllLoaders: () => void;
}) {
	const { t } = useTranslation();
	let text: string;
	let label: string;
	let action = onReset;
	if (query && selected !== null) {
		text = folder
			? t("instances.search.nothingInFolder", { name: folder })
			: t("instances.search.nothingNoFolder");
		label = t("instances.search.everywhere");
		action = onEverywhere;
	} else if (query) {
		text = t("instances.search.nothing", { query });
		label = t("instances.search.reset");
	} else {
		const name = loader ? LOADER_NAMES[loader] : "";
		text = folder
			? t("instances.filter.none", { loader: name })
			: t("instances.filter.noneNoFolder", { loader: name });
		label = t("instances.filter.reset");
		action = onAllLoaders;
	}
	return (
		<div className="flex min-h-0 flex-1 flex-col items-center justify-center text-center">
			<p className="max-w-full text-sm/5 [overflow-wrap:anywhere] text-muted-foreground">{text}</p>
			<Button variant="outline" size="sm" className="mt-3" onClick={action}>
				{label}
			</Button>
		</div>
	);
}
