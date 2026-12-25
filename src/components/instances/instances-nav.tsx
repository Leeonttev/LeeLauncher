import { Blocks, Ellipsis, Folder, FolderOpen, FolderPlus, Plus, X, type LucideIcon } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { HomeBlock } from "@/components/home/home-block";
import { GroupMenuContent } from "@/components/instances/group-menu";
import { ImportMenu } from "@/components/instances/import-menu";
import { CreateInstanceButton } from "@/components/instances/instances-empty";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance, LoaderKind } from "@/lib/api";
import {
	folderPick,
	inFolder,
	openGroupDialog,
	selectFolder,
	useGroupsUi,
	type FolderPick,
} from "@/lib/groups";
import type { CreatePreset } from "@/lib/instances";
import { FOLDER_FADE, LOADER_GAP, NAV_PADDING, type InstancesLayout } from "@/lib/instances-layout";
import { LOADER_NAMES } from "@/lib/loaders";
import { ariaDeleteKey, isDeleteKey } from "@/lib/platform";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

/** Отступ до значка: заголовок и подписи стоят на той же линии. */
const INSET = "px-2.5";
const itemClass = "row-plate flex w-full min-w-0 items-center [--row-gap:1px]";
const captionClass = "flex items-center text-[13px]/[18px] text-muted-foreground";
const countClass = "shrink-0 text-[13px] font-normal text-muted-foreground tabular-nums";
const ALL = "all";

type InstancesNavProps = {
	/** `null` — ещё грузятся. */
	instances: Instance[] | null;
	showSkeleton: boolean;
	layout: InstancesLayout;
	folders: string[];
	loaders: LoaderKind[];
	loader: LoaderKind | null;
	onLoader: (loader: LoaderKind | null) => void;
	preset: CreatePreset | undefined;
};

export function InstancesNav({
	instances,
	showSkeleton,
	layout,
	folders,
	loaders,
	loader,
	onLoader,
	preset,
}: InstancesNavProps) {
	const { t } = useTranslation();
	const { nav } = layout;
	return (
		<HomeBlock rect={nav} layout={{ padding: NAV_PADDING }} className="flex flex-col">
			<h1
				className={cn(
					"flex h-11 shrink-0 items-center text-[22px]/7 font-semibold tracking-[-0.02em]",
					INSET,
				)}
			>
				{t("instances.title")}
			</h1>
			{instances ? (
				<>
					<Folders instances={instances} folders={folders} layout={layout} />
					{loaders.length > 1 && (
						<Loaders
							instances={instances}
							loaders={loaders}
							loader={loader}
							onLoader={onLoader}
							layout={layout}
						/>
					)}
				</>
			) : (
				showSkeleton &&
				Array.from({ length: 4 }, (_, i) => (
					<div
						key={i}
						className={cn("flex items-center gap-2.5", INSET)}
						style={{ height: nav.item }}
					>
						<Skeleton className="size-4" />
						<Skeleton className="h-3 w-24" />
					</div>
				))
			)}
			<div className="mt-auto flex shrink-0 flex-col gap-2">
				<ImportMenu side="top" align="start" disabled={!instances} className="w-full" />
				<CreateInstanceButton disabled={!instances} preset={preset} className="w-full" />
			</div>
		</HomeBlock>
	);
}

function Folders({
	instances,
	folders,
	layout,
}: {
	instances: Instance[];
	folders: string[];
	layout: InstancesLayout;
}) {
	const { t } = useTranslation();
	const { nav } = layout;
	const { selected, flash } = useGroupsUi();
	const rootRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [scrolled, setScrolled] = useState(0);
	const count = (pick: FolderPick) => instances.filter((i) => inFolder(i, pick)).length;
	const rest = (folders.length + 1) * nav.item - nav.folders - scrolled;

	// Выбранная папка видна при открытии и после смены, а та, куда перенесли сборку, — пока подсвечена.
	const target = flash ?? selected;
	useLayoutEffect(() => {
		if (target === null) return;
		listRef.current
			?.querySelector(`[data-folder="${CSS.escape(target)}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [target, nav.folders, folders.length]);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const items = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-folder]") ?? [])];
		const index = items.indexOf(event.target as HTMLElement);
		if (index < 0) return;
		const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1 }[event.code];
		if (next === undefined && !event.code.startsWith("Arrow")) return;
		// Radix ходит по кругу: `preventDefault` отключает его обработчик.
		event.preventDefault();
		if (next === undefined || !items[next]) return;
		items[next].focus();
		items[next].click();
	};

	const newFolder = (event: { currentTarget: HTMLElement }) =>
		openGroupDialog("new", { returnFocus: event.currentTarget });
	const item = (pick: FolderPick, name: string, icon: LucideIcon, folder?: string) => (
		<FolderItem
			key={pick ?? ALL}
			pick={pick}
			name={name}
			icon={icon}
			folder={folder}
			count={count(pick)}
			selected={selected === pick}
			flashing={flash !== null && flash === pick}
			height={nav.item}
		/>
	);

	return (
		<RadioGroupPrimitive.Root
			ref={rootRef}
			aria-label={t("groups.list")}
			value={selected ?? ALL}
			onValueChange={(value) => selectFolder(value === ALL ? null : (value as FolderPick))}
			className="shrink-0"
			onKeyDownCapture={onKeyDown}
		>
			{item(null, t("groups.all"), Blocks)}
			{folders.length ? (
				<>
					<div className={cn(captionClass, "justify-between pl-2.5")} style={{ height: nav.item }}>
						{t("groups.list")}
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon-xs"
									aria-label={t("groups.newFolder")}
									className="mr-1"
									onClick={newFolder}
								>
									<Plus />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("groups.newFolder")}</TooltipContent>
						</Tooltip>
					</div>
					<div
						ref={listRef}
						className={cn("overflow-x-clip", nav.foldersScroll && "folder-fade overflow-y-auto")}
						style={
							{
								height: nav.folders,
								"--fade-top": `${Math.min(scrolled, FOLDER_FADE)}px`,
								"--fade-bottom": `${Math.max(0, Math.min(rest, FOLDER_FADE))}px`,
							} as CSSProperties
						}
						onScroll={(event) => setScrolled(event.currentTarget.scrollTop)}
					>
						{folders.map((name) => item(folderPick(name), name, Folder, name))}
						{item("none", t("groups.none"), FolderOpen)}
					</div>
				</>
			) : (
				<button
					type="button"
					className={cn(itemClass, "gap-2.5 text-left text-sm/5 text-muted-foreground", INSET)}
					style={{ height: nav.item }}
					onClick={newFolder}
				>
					<FolderPlus className="shrink-0" />
					<span className="truncate">{t("groups.newFolder")}</span>
				</button>
			)}
		</RadioGroupPrimitive.Root>
	);
}

function FolderItem({
	pick,
	name,
	icon: Icon,
	folder,
	count,
	selected,
	flashing,
	height,
}: {
	pick: FolderPick;
	name: string;
	icon: LucideIcon;
	/** Настоящая папка: есть меню, её можно переименовать и удалить. */
	folder?: string;
	count: number;
	selected: boolean;
	flashing: boolean;
	height: number;
}) {
	const { t } = useTranslation();
	const itemRef = useRef<HTMLButtonElement>(null);
	const moreRef = useRef<HTMLButtonElement>(null);

	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (!folder) return;
		const kind = event.code === "F2" ? "rename" : isDeleteKey(event) ? "delete" : null;
		if (!kind) return;
		event.preventDefault();
		openGroupDialog(kind, { group: folder, returnFocus: event.currentTarget });
	};

	const row = (
		<div
			data-picked={selected ? "" : undefined}
			className={cn(itemClass, "group/folder", flashing && "before:bg-primary-soft!")}
			style={{ height }}
		>
			<RadioGroupPrimitive.Item
				ref={itemRef}
				value={pick ?? ALL}
				data-folder={pick ?? ALL}
				data-link
				aria-label={t("groups.itemAria", { name, count })}
				aria-keyshortcuts={folder ? `F2 ${ariaDeleteKey} Shift+F10` : undefined}
				className={cn(
					// Отступ прокрутки — под затухание края.
					"flex h-full min-w-0 flex-1 scroll-my-6 items-center gap-2.5 text-left text-sm/5 outline-none",
					INSET,
					selected ? "font-semibold" : "font-medium",
				)}
				onKeyDown={onKeyDown}
			>
				<Icon className="shrink-0 text-muted-foreground" />
				<span className="min-w-0 flex-1 truncate" onPointerEnter={titleIfTruncated}>
					{name}
				</span>
				<span
					className={cn(
						countClass,
						folder &&
							"group-focus-within/folder:invisible group-hover/folder:invisible group-has-[[aria-expanded=true]]/folder:invisible",
					)}
				>
					{count}
				</span>
			</RadioGroupPrimitive.Item>
			{folder && (
				<DropdownMenu>
					<Tooltip>
						<TooltipTrigger asChild>
							<DropdownMenuTrigger asChild>
								<Button
									ref={moreRef}
									variant="ghost"
									size="icon-xs"
									// Одна остановка Tab на список: меню есть только у выбранной папки.
									tabIndex={selected ? undefined : -1}
									aria-label={`${t("groups.menu")}: ${folder}`}
									className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-focus-within/folder:opacity-100 group-hover/folder:opacity-100 aria-expanded:opacity-100"
								>
									<Ellipsis />
								</Button>
							</DropdownMenuTrigger>
						</TooltipTrigger>
						<TooltipContent>{t("groups.menu")}</TooltipContent>
					</Tooltip>
					<GroupMenuContent name={folder} kind="dropdown" focusTarget={() => moreRef.current} />
				</DropdownMenu>
			)}
		</div>
	);

	if (!folder) return row;
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
			<GroupMenuContent name={folder} kind="context" focusTarget={() => itemRef.current} />
		</ContextMenu>
	);
}

function Loaders({
	instances,
	loaders,
	loader,
	onLoader,
	layout,
}: {
	instances: Instance[];
	loaders: LoaderKind[];
	loader: LoaderKind | null;
	onLoader: (loader: LoaderKind | null) => void;
	layout: InstancesLayout;
}) {
	const { t } = useTranslation();
	const { selected } = useGroupsUi();
	const count = (kind: LoaderKind) =>
		instances.filter((i) => i.loader.kind === kind && inFolder(i, selected)).length;

	if (layout.nav.compact)
		return (
			<Select
				value={loader ?? ALL}
				onValueChange={(value) => onLoader(value === ALL ? null : (value as LoaderKind))}
			>
				<SelectTrigger
					className="h-9 w-full shrink-0"
					style={{ marginTop: LOADER_GAP }}
					aria-label={t("instances.filter.label")}
				>
					<SelectValue />
				</SelectTrigger>
				<SelectContent position="popper">
					<SelectItem value={ALL}>{t("instances.filter.all")}</SelectItem>
					{loaders.map((kind) => (
						<SelectItem key={kind} value={kind}>
							{`${LOADER_NAMES[kind]} · ${count(kind)}`}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		);

	return (
		<div
			role="group"
			aria-labelledby="instances-loaders"
			className="shrink-0"
			style={{ marginTop: LOADER_GAP }}
		>
			<div
				id="instances-loaders"
				className={cn(captionClass, INSET)}
				style={{ height: layout.nav.item }}
			>
				{t("instances.filter.label")}
			</div>
			{loaders.map((kind) => {
				const on = loader === kind;
				const n = count(kind);
				return (
					<button
						key={kind}
						type="button"
						aria-pressed={on}
						aria-label={t("groups.itemAria", { name: LOADER_NAMES[kind], count: n })}
						data-picked={on ? "" : undefined}
						className={cn(
							itemClass,
							"gap-2.5 text-left text-sm/5",
							INSET,
							on ? "font-semibold" : "font-medium",
							n === 0 && !on && "text-muted-foreground",
						)}
						style={{ height: layout.nav.item }}
						onClick={() => onLoader(on ? null : kind)}
					>
						<span className="min-w-0 flex-1 truncate">{LOADER_NAMES[kind]}</span>
						{on ? (
							<X className="size-3.5 shrink-0 text-muted-foreground" />
						) : (
							<span className={countClass}>{n}</span>
						)}
					</button>
				);
			})}
		</div>
	);
}
