import { Check, ChevronRight, Ellipsis, LoaderCircle, OctagonX, Plus, TriangleAlert } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { blockTitle, HomeBlock } from "@/components/home/home-block";
import { HomePlayed } from "@/components/home/home-stats";
import { InstanceThumb, SquareCover } from "@/components/instances/instance-cover";
import { InstanceMenuContent } from "@/components/instances/instance-menu";
import { useSessionSeconds } from "@/components/instances/instance-text";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance } from "@/lib/api";
import { coverArt } from "@/lib/covers";
import { formatDuration, formatPercent, formatWhenCapitalized } from "@/lib/format";
import { hasPlayed, type HomeLayout } from "@/lib/home";
import {
	isBusy,
	openCreateInstanceDialog,
	openInstanceDialog,
	progressValue,
	stageText,
	statusOf,
	unfinishedWork,
	useInstances,
	type InstanceStatus,
} from "@/lib/instances";
import { versionLabel } from "@/lib/loaders";
import { ariaDeleteKey, ariaShortcut, isDeleteKey, shortcutLabel } from "@/lib/platform";
import { instancePath, navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

type HomeInstancesProps = {
	/** В постоянном порядке: выбор и запуск мест не меняют. `null` — ещё грузятся. */
	instances: Instance[] | null;
	selectedId: string | null;
	layout: HomeLayout;
	rect: NonNullable<HomeLayout["instances"]>;
	showSkeleton: boolean;
	onPick: (id: string) => void;
};

/** Высота строки — шаг списка вместе с зазором, выступ за текст блока — 8 px. */
const rowClass = "row-plate flex w-full min-w-0 cursor-pointer items-center gap-3 px-2 text-left";

/** Список сборок: одна остановка Tab, стрелки сразу выбирают. */
export function HomeInstances({
	instances,
	selectedId,
	layout,
	rect,
	showSkeleton,
	onPick,
}: HomeInstancesProps) {
	const { t } = useTranslation();
	const ref = useRef<HTMLDivElement>(null);
	const shown = instances?.slice(0, rect.visible) ?? [];
	const rest = instances?.slice(rect.visible) ?? [];
	const height = layout.instanceRow;

	const move = (index: number, step: -1 | 1) => {
		const next = shown[index + step];
		if (!next) return;
		const node = ref.current?.querySelector<HTMLElement>(`[data-home-item="${CSS.escape(next.id)}"]`);
		node?.focus();
		node?.click();
	};

	return (
		<HomeBlock
			rect={rect}
			layout={layout}
			aria-labelledby="home-instances"
			aria-busy={!instances || undefined}
		>
			<div className="flex h-6 items-center gap-2.5">
				<h2 id="home-instances" className={cn(blockTitle, "shrink-0")}>
					{t("nav.instances")}
				</h2>
				{!layout.stats && instances && instances.length > 1 && hasPlayed(instances) && (
					<HomePlayed instances={instances} />
				)}
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-xs"
							aria-label={t("home.shelf.newFull")}
							aria-keyshortcuts={ariaShortcut("N")}
							className="-mr-1.5 ml-auto shrink-0"
							onClick={(e) => openCreateInstanceDialog(e.currentTarget)}
						>
							<Plus />
						</Button>
					</TooltipTrigger>
					<TooltipContent>
						{t("instances.createShortcut", { keys: shortcutLabel("N") })}
					</TooltipContent>
				</Tooltip>
			</div>
			<div ref={ref} className="-mx-2 mt-2">
				{instances ? (
					<RadioGroupPrimitive.Root
						aria-label={t("home.shelf.label")}
						value={shown.some((i) => i.id === selectedId) ? selectedId : ""}
						onValueChange={onPick}
					>
						{shown.map((instance, index) => (
							<InstanceItem
								key={instance.id}
								instance={instance}
								selected={instance.id === selectedId}
								layout={layout}
								onMove={(step) => move(index, step)}
							/>
						))}
					</RadioGroupPrimitive.Root>
				) : (
					showSkeleton &&
					Array.from({ length: rect.visible }, (_, i) => (
						<div key={i} className="flex items-center gap-3 px-2" style={{ height }}>
							<Skeleton
								className="shrink-0 rounded-md"
								style={{ width: layout.instanceCover, height: layout.instanceCover }}
							/>
							<div className="flex flex-1 flex-col gap-1.5">
								<Skeleton className="h-3 w-24" />
								<Skeleton className="h-2.5 w-16" />
							</div>
						</div>
					))
				)}
				{rect.tail === "more" && rest.length > 0 && (
					<MoreRow rest={rest} selectedId={selectedId} layout={layout} onPick={onPick} />
				)}
				{rect.tail === "new" && (
					<button
						type="button"
						aria-keyshortcuts={ariaShortcut("N")}
						className={rowClass}
						style={{ height }}
						onClick={(e) => openCreateInstanceDialog(e.currentTarget)}
					>
						<Tile layout={layout}>
							<Plus />
						</Tile>
						<span className="truncate text-sm/5 font-medium">{t("home.shelf.newFull")}</span>
					</button>
				)}
			</div>
		</HomeBlock>
	);
}

function Tile({ layout, children }: { layout: HomeLayout; children: ReactNode }) {
	return (
		<span
			aria-hidden
			className="flex shrink-0 items-center justify-center rounded-md bg-control text-muted-foreground"
			style={{ width: layout.instanceCover, height: layout.instanceCover }}
		>
			{children}
		</span>
	);
}

function InstanceItem({
	instance,
	selected,
	layout,
	onMove,
}: {
	instance: Instance;
	selected: boolean;
	layout: HomeLayout;
	onMove: (step: -1 | 1) => void;
}) {
	const store = useInstances();
	const status = statusOf(instance, store);
	const itemRef = useRef<HTMLButtonElement>(null);
	const note = useStatusNote(instance, status);
	const open = () => navigate(instancePath(instance.id));

	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.code === "Enter" || event.code === "NumpadEnter") {
			event.preventDefault();
			open();
		} else if (isDeleteKey(event)) {
			event.preventDefault();
			if (!isBusy(status))
				openInstanceDialog("remove", instance.id, { returnFocus: event.currentTarget });
		} else if (event.code.startsWith("Arrow") && !event.altKey) {
			// Radix ходит по кругу и по всем стрелкам; `preventDefault` отключает его обработчик.
			event.preventDefault();
			if (event.code === "ArrowUp") onMove(-1);
			if (event.code === "ArrowDown") onMove(1);
		}
	};

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div>
					<RadioGroupPrimitive.Item
						ref={itemRef}
						value={instance.id}
						data-home-item={instance.id}
						aria-label={[instance.name, versionLabel(instance), note].filter(Boolean).join(" · ")}
						aria-keyshortcuts={`Enter Shift+F10 ${ariaDeleteKey}`}
						className={rowClass}
						style={{ height: layout.instanceRow }}
						onKeyDown={onKeyDown}
						onDoubleClick={open}
					>
						<SquareCover
							art={coverArt(instance)}
							size={layout.instanceCover}
							scale={2}
							className="rounded-md"
						/>
						<span className="min-w-0 flex-1">
							<span
								className={cn(
									"block truncate text-sm/[18px]",
									selected ? "font-semibold" : "font-medium",
								)}
								onPointerEnter={titleIfTruncated}
							>
								{instance.name}
							</span>
							<span className="block truncate text-xs/4 text-muted-foreground">
								{versionLabel(instance)}
							</span>
						</span>
						<Trailing
							instance={instance}
							status={status}
							selected={selected}
							dates={layout.size !== "s"}
						/>
					</RadioGroupPrimitive.Item>
				</div>
			</ContextMenuTrigger>
			<InstanceMenuContent instance={instance} kind="context" focusTarget={() => itemRef.current} />
		</ContextMenu>
	);
}

/** Справа в строке: состояние важнее отметки, отметка — даты. */
function Trailing({
	instance,
	status,
	selected,
	dates,
}: {
	instance: Instance;
	status: InstanceStatus;
	selected: boolean;
	dates: boolean;
}) {
	const store = useInstances();
	const seconds = useSessionSeconds(instance, store);
	const text = "shrink-0 text-xs/4";
	if (status === "running")
		return <span className={cn(text, "text-primary-text")}>{formatDuration(seconds ?? 0)}</span>;
	if (status === "queued" || status === "installing" || status === "launching") {
		const value = status === "installing" ? progressValue(instance, store) : null;
		return value === null ? (
			<LoaderCircle className="shrink-0 animate-spin text-muted-foreground" />
		) : (
			<span className={cn(text, "text-foreground tabular-nums")}>
				{formatPercent(Math.round(value * 100))}
			</span>
		);
	}
	if (status === "install_failed")
		return unfinishedWork(instance) ? (
			<TriangleAlert className="shrink-0 text-warning" />
		) : (
			<OctagonX className="shrink-0 text-destructive" />
		);
	if (selected) return <Check className="shrink-0 text-muted-foreground" />;
	if (!dates || !instance.lastPlayedAt) return null;
	return (
		<span className={cn(text, "text-muted-foreground")}>
			{formatWhenCapitalized(instance.lastPlayedAt)}
		</span>
	);
}

/** Состояние словами: значок на картинке экранный диктор не видит. */
function useStatusNote(instance: Instance, status: InstanceStatus): string | null {
	const { t } = useTranslation();
	const store = useInstances();
	switch (status) {
		case "running":
			return t("home.shelf.playing");
		case "launching":
			return t("instance.launching");
		case "queued":
			return t("install.stage.queued");
		case "installing":
			return stageText(instance, store);
		case "not_installed":
			return t("export.notInstalled");
		case "install_failed": {
			const work = unfinishedWork(instance);
			return work ? t(`instances.card.unfinished.${work}`) : t("instances.card.installFailed");
		}
		default:
			return null;
	}
}

function MoreRow({
	rest,
	selectedId,
	layout,
	onPick,
}: {
	rest: Instance[];
	selectedId: string | null;
	layout: HomeLayout;
	onPick: (id: string) => void;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const listRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const selected = rest.find((i) => i.id === selectedId);
	const needle = query.trim().toLocaleLowerCase();
	const found = needle ? rest.filter((i) => i.name.toLocaleLowerCase().includes(needle)) : rest;

	const change = (next: boolean) => {
		setOpen(next);
		if (next) setQuery("");
	};
	const choose = (id: string) => {
		onPick(id);
		setOpen(false);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.code !== "ArrowDown" && event.code !== "ArrowUp") return;
		const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("button") ?? [])];
		if (!rows.length) return;
		event.preventDefault();
		const index = rows.indexOf(document.activeElement as HTMLElement);
		const next = index + (event.code === "ArrowDown" ? 1 : -1);
		if (next < 0) inputRef.current?.focus();
		else rows[Math.min(next, rows.length - 1)].focus();
	};

	const label = t("home.shelf.moreAria", { count: rest.length });
	return (
		<Popover open={open} onOpenChange={change}>
			<PopoverTrigger asChild>
				<button
					type="button"
					aria-label={selected ? `${label} · ${selected.name}` : label}
					data-picked={selected ? "" : undefined}
					className={cn(rowClass, "aria-expanded:before:bg-control")}
					style={{ height: layout.instanceRow }}
				>
					<Tile layout={layout}>
						<Ellipsis />
					</Tile>
					<span className="min-w-0 flex-1 truncate text-sm/5 font-medium">
						{t("home.shelf.moreCount", { count: rest.length })}
					</span>
					{selected && <Check className="shrink-0 text-muted-foreground" />}
				</button>
			</PopoverTrigger>
			<PopoverContent
				align="end"
				sideOffset={8}
				fit
				className="w-[300px]"
				onKeyDown={onKeyDown}
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					inputRef.current?.focus();
				}}
			>
				<SearchField
					inputRef={inputRef}
					value={query}
					onChange={setQuery}
					placeholder={t("instances.search.placeholder")}
					className="shrink-0"
					onKeyDown={(event) => {
						if (event.key === "Enter" && found.length) {
							event.preventDefault();
							choose(found[0].id);
						}
					}}
				/>
				<div
					ref={listRef}
					className="-mx-1 mt-1 max-h-72 min-h-0 overflow-x-hidden overflow-y-auto px-1"
				>
					{found.length ? (
						found.map((instance) => (
							<button
								key={instance.id}
								type="button"
								aria-current={instance.id === selectedId || undefined}
								className="row-plate flex h-12 w-full items-center gap-3 px-2 text-left [--row-radius:7px]"
								onClick={() => choose(instance.id)}
							>
								<InstanceThumb art={coverArt(instance)} size={32} />
								<span className="min-w-0 flex-1">
									<span className="block truncate text-sm/5 font-medium">
										{instance.name}
									</span>
									<span className="block truncate text-[13px]/[18px] text-muted-foreground">
										{versionLabel(instance)}
									</span>
								</span>
							</button>
						))
					) : (
						<p role="status" className="px-2 py-3 text-[13px]/[18px] text-muted-foreground">
							{t("instances.search.nothing", { query: query.trim() })}
						</p>
					)}
				</div>
				<div className="-mx-1 shrink-0 px-1 pt-2">
					<Button
						variant="ghost"
						size="sm"
						className="w-full justify-between rounded-[7px]"
						onClick={() => {
							setOpen(false);
							navigate("/instances");
						}}
					>
						{t("home.allInstances")}
						<ChevronRight />
					</Button>
				</div>
			</PopoverContent>
		</Popover>
	);
}
