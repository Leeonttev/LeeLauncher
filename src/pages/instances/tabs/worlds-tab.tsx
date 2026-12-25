import {
	Braces,
	Ellipsis,
	FolderOpen,
	Globe,
	OctagonX,
	Play,
	Plus,
	RotateCcw,
	SearchX,
	Trash2,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { WorldIcon } from "@/components/home/home-worlds";
import { InstancePanel, panelScroll } from "@/components/instances/instance-panel";
import { MENU_PARTS, type MenuKind } from "@/components/menu-parts";
import { SearchField } from "@/components/search-field";
import { TrashDialog } from "@/components/trash-dialog";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { usePendingAction } from "@/hooks/use-pending-action";
import { useSavedScroll } from "@/hooks/use-saved-scroll";
import { ariaSearchShortcuts, useSearchShortcut } from "@/hooks/use-search-shortcut";
import { useAccounts } from "@/lib/accounts";
import type { Instance, World } from "@/lib/api";
import { openWorldsCatalog, SOURCE_NAMES, useSources, worldsSource } from "@/lib/catalog";
import { errorText } from "@/lib/errors";
import { formatAgo } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { PANEL_PADDING, TOOLBAR, type InstanceLayout } from "@/lib/instance-layout";
import { canEnterWorld, launchInstance, openInstanceFolder, statusOf, useInstances } from "@/lib/instances";
import { ariaDeleteKey, isDeleteKey } from "@/lib/platform";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { loadWorlds, removeWorld, useWorlds } from "@/lib/worlds";

const SEARCH_FROM = 6;
const ROW = { min: 64, max: 112 };

export function WorldsTab({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t } = useTranslation();
	const worlds = useWorlds(instance.id);
	const store = useInstances();
	const accounts = useAccounts();
	const status = statusOf(instance, store);
	const running = status === "running" || status === "launching";
	// Идущая сборка с 2+ аккаунтами: в мир можно зайти ещё одной копией (аккаунт — в окне запуска).
	const canPlay = canEnterWorld(instance, accounts, store);
	const canAdd = worldsSource(useSources().items) !== null;
	const [query, setQuery] = useState("");
	const [removing, setRemoving] = useState<World | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const removedAt = useRef<number | null>(null);
	const loading = !worlds || worlds.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);
	const items = worlds?.status === "ready" ? worlds.items : [];
	const searchable = items.length >= SEARCH_FROM;
	const needle = searchable ? query.trim().toLocaleLowerCase() : "";
	const area = layout.main.height - 2 * PANEL_PADDING - TOOLBAR;
	const fit = Math.floor(area / Math.max(1, items.length));
	const rowHeight = Math.max(ROW.min, Math.min(ROW.max, fit));

	useSearchShortcut(searchRef, searchable);
	useSavedScroll(scrollRef, instance.id, "worlds", items.length > 0);

	const add = canAdd && (
		<Button variant="outline" onClick={() => openWorldsCatalog(instance.id)}>
			<Plus />
			{t("content.add")}
		</Button>
	);

	let body: ReactNode;
	if (worlds?.status === "error")
		body = (
			<CenteredState
				icon={OctagonX}
				tone="destructive"
				heading="h2"
				title={t("worlds.error.title")}
				description={worlds.error ? errorText(worlds.error) : t("errors.fallback")}
				action={
					<Button variant="outline" onClick={() => void loadWorlds(instance.id)}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				}
			/>
		);
	else if (loading) body = showSkeleton && <WorldsSkeleton />;
	else if (!items.length)
		body = (
			<CenteredState
				icon={Globe}
				heading="h2"
				title={t("worlds.empty.title")}
				description={t("worlds.empty.description")}
				action={
					(status === "installed" || canAdd) && (
						<>
							{status === "installed" && (
								<Button
									variant="outline"
									onClick={(e) => void launchInstance(instance.id, e.currentTarget)}
								>
									<Play fill="currentColor" />
									{t("instance.play")}
								</Button>
							)}
							{add}
						</>
					)
				}
			/>
		);
	else {
		const shown = needle
			? items.filter((w) => [w.name, w.folder].some((s) => s.toLocaleLowerCase().includes(needle)))
			: items;
		body = (
			<>
				<div className="mb-2 flex h-9 shrink-0 items-center justify-end gap-2">
					{searchable && (
						<SearchField
							value={query}
							onChange={setQuery}
							placeholder={t("worlds.search")}
							inputRef={searchRef}
							keyShortcuts={ariaSearchShortcuts}
							className="min-w-0 flex-1"
						/>
					)}
					<Button variant="outline" onClick={() => void openInstanceFolder(instance.id, "saves")}>
						<FolderOpen />
						{t("common.openFolder")}
					</Button>
					{add}
				</div>
				{shown.length ? (
					<div ref={scrollRef} className={panelScroll}>
						{shown.map((world) => (
							<WorldLine
								key={world.folder}
								instance={instance}
								world={world}
								height={rowHeight}
								narrow={layout.size === "s"}
								canPlay={canPlay}
								running={running}
								onRemove={setRemoving}
							/>
						))}
					</div>
				) : (
					<CenteredState
						icon={SearchX}
						heading="h2"
						title={t("content.noResults")}
						description={t("content.byQuery", { query: query.trim() })}
						action={
							<Button
								variant="outline"
								onClick={() => {
									setQuery("");
									searchRef.current?.focus();
								}}
							>
								{t("instances.search.reset")}
							</Button>
						}
					/>
				)}
			</>
		);
	}

	return (
		<InstancePanel layout={layout} aria-label={t("instance.tabs.worlds")}>
			<div ref={panelRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
				{body}
			</div>
			<TrashDialog
				open={removing !== null}
				onClose={() => setRemoving(null)}
				title={t("worlds.remove.title", { name: removing?.name ?? "" })}
				description={t("worlds.remove.description")}
				permanentDescription={t("worlds.remove.permanentDescription", { name: removing?.name ?? "" })}
				remove={(allowPermanent) =>
					removing
						? removeWorld(instance.id, removing.folder, allowPermanent)
						: Promise.resolve(null)
				}
				onRemoved={() => {
					removedAt.current = items.findIndex((world) => world.folder === removing?.folder);
				}}
				onCloseAutoFocus={(event) => {
					const index = removedAt.current;
					if (index === null) return;
					removedAt.current = null;
					// Строка с фокусом пропала вместе с миром: фокус — на соседнюю.
					event.preventDefault();
					const rows = panelRef.current?.querySelectorAll("[data-world]");
					const next = rows?.[Math.min(index, rows.length - 1)]?.querySelector("button");
					(next ?? panelRef.current)?.focus();
				}}
			/>
		</InstancePanel>
	);
}

/** Вызывать вместе с `useTranslation()`. */
function modeText(world: World) {
	const parts = [world.hardcore ? i18n.t("worlds.mode.hardcore") : i18n.t(`worlds.mode.${world.mode}`)];
	if (world.cheats) parts.push(i18n.t("worlds.cheats"));
	if (world.source) parts.push(i18n.t("worlds.fromSource", { source: SOURCE_NAMES[world.source.source] }));
	if (world.name !== world.folder) parts.push(i18n.t("worlds.folder", { folder: world.folder }));
	return parts.join(" · ");
}

type WorldLineProps = {
	instance: Instance;
	world: World;
	height: number;
	/** Когда играли — во второй строке. */
	narrow: boolean;
	canPlay: boolean;
	running: boolean;
	onRemove: (world: World) => void;
};

function WorldLine({ instance, world, height, narrow, canPlay, running, onRemove }: WorldLineProps) {
	const { t } = useTranslation();
	const when = world.lastPlayedAt !== null ? formatAgo(world.lastPlayedAt) : "";
	const line = world.damaged
		? t("worlds.damaged")
		: [modeText(world), narrow ? when : ""].filter(Boolean).join(" · ");
	const menu = { instance, world, running, onRemove };
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div
					data-world
					className="row-plate -mx-2 flex items-center gap-4 px-2"
					style={{ height }}
					onKeyDown={(event) => {
						if (!isDeleteKey(event) || running) return;
						if (!event.currentTarget.contains(event.target as Node)) return;
						event.preventDefault();
						onRemove(world);
					}}
				>
					<WorldIcon world={world} size={height - 24} />
					<div className="min-w-0 flex-1">
						<h2 className="truncate text-base/5 font-semibold" onPointerEnter={titleIfTruncated}>
							{world.name}
						</h2>
						<p
							className={cn(
								"mt-0.5 flex items-center gap-1.5 text-[13px]/[18px]",
								world.damaged ? "text-destructive" : "text-muted-foreground",
							)}
						>
							{world.damaged && <OctagonX className="shrink-0" />}
							<span className="truncate" onPointerEnter={titleIfTruncated}>
								{line}
							</span>
						</p>
					</div>
					{!narrow && (
						<div className="w-[150px] shrink-0 text-right text-[13px]/[18px] text-muted-foreground">
							<p className="truncate" onPointerEnter={titleIfTruncated}>
								{when}
							</p>
							{world.version && <p className="truncate">{world.version}</p>}
						</div>
					)}
					<div className="flex shrink-0 items-center gap-1">
						{world.quickPlay && !world.damaged && (
							<Button
								variant="outline"
								size="sm"
								aria-label={t("worlds.playAria", { name: world.name })}
								aria-keyshortcuts={ariaDeleteKey}
								aria-disabled={!canPlay || undefined}
								className="aria-disabled:cursor-default aria-disabled:opacity-45"
								onClick={(e) => {
									if (canPlay)
										void launchInstance(instance.id, e.currentTarget, {
											world: world.folder,
										});
								}}
							>
								<Play fill="currentColor" />
								{t("worlds.play")}
							</Button>
						)}
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={`${t("common.openFolder")}: ${world.name}`}
									onClick={() =>
										void openInstanceFolder(instance.id, `saves/${world.folder}`)
									}
								>
									<FolderOpen />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("common.openFolder")}</TooltipContent>
						</Tooltip>
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={t("worlds.menuLabel", { name: world.name })}
								>
									<Ellipsis />
								</Button>
							</DropdownMenuTrigger>
							<WorldMenu kind="dropdown" {...menu} />
						</DropdownMenu>
					</div>
				</div>
			</ContextMenuTrigger>
			<WorldMenu kind="context" {...menu} />
		</ContextMenu>
	);
}

function WorldMenu({
	kind,
	instance,
	world,
	running,
	onRemove,
}: Pick<WorldLineProps, "instance" | "world" | "running" | "onRemove"> & { kind: MenuKind }) {
	const { t } = useTranslation();
	const { defer, onCloseAutoFocus } = usePendingAction();
	const { Content, Item, Separator } = MENU_PARTS[kind];
	const folder = `saves/${world.folder}` as const;
	return (
		<Content onCloseAutoFocus={onCloseAutoFocus} {...(kind === "dropdown" && { align: "end" })}>
			<Item onSelect={() => void openInstanceFolder(instance.id, folder)}>
				<FolderOpen />
				{t("common.openFolder")}
			</Item>
			<Item onSelect={() => void openInstanceFolder(instance.id, `${folder}/datapacks`)}>
				<Braces />
				{t("worlds.datapacks")}
			</Item>
			<Separator />
			<Item variant="destructive" disabled={running} onSelect={() => defer(() => onRemove(world))}>
				<Trash2 />
				{t("common.remove")}
			</Item>
		</Content>
	);
}

function WorldsSkeleton() {
	return (
		<div aria-busy className="pt-11">
			{Array.from({ length: 4 }, (_, i) => (
				<div key={i} className="flex h-16 items-center gap-4">
					<Skeleton className="size-10 rounded-lg" />
					<div className="flex flex-1 flex-col gap-1.5">
						<Skeleton className="h-4 w-44" />
						<Skeleton className="h-3 w-28" />
					</div>
					<Skeleton className="h-8 w-24 rounded-lg" />
				</div>
			))}
		</div>
	);
}
