import {
	ArrowUpDown,
	ArrowUpRight,
	Ellipsis,
	ExternalLink,
	FolderOpen,
	LoaderCircle,
	RefreshCw,
	Trash2,
} from "lucide-react";
import { memo, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon, type ProjectIconSize } from "@/components/catalog/project-icon";
import { MENU_PARTS, type MenuKind } from "@/components/menu-parts";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePendingAction } from "@/hooks/use-pending-action";
import type { ContentItem, ContentSource, Instance } from "@/lib/api";
import { SOURCE_NAMES } from "@/lib/catalog";
import { shortVersion, toggleContent } from "@/lib/content";
import { updateProjectItem } from "@/lib/content-install";
import { openContentVersion } from "@/lib/content-version";
import {
	itemHint,
	itemKey,
	itemName,
	itemNotes,
	itemVersion,
	lockText,
	openItem,
	openSite,
	showInFolder,
	updateHint,
	updateVia,
	type ContentLock,
} from "@/lib/content-view";
import { formatBytes } from "@/lib/format";
import { ariaDeleteKey, isDeleteKey } from "@/lib/platform";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

export type ContentTileProps = {
	instance: Instance;
	item: ContentItem;
	lock: ContentLock;
	busy: boolean;
	majority: ContentSource | null;
	sourceEnabled: boolean;
	size: 48 | 56 | 64;
	left: number;
	top: number;
	width: number;
	/** Открыто меню по правой кнопке. */
	active: boolean;
	onRemove: (item: ContentItem) => void;
};

/** Обёртка `span`, чтобы подсказка не перезаписала `data-state` у Switch. */
function Hint({ text, children }: { text: string; children: ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span className="relative z-10 inline-flex shrink-0">{children}</span>
			</TooltipTrigger>
			<TooltipContent className="max-w-80">{text}</TooltipContent>
		</Tooltip>
	);
}

export const ContentTile = memo(function ContentTile({
	instance,
	item,
	lock,
	busy,
	majority,
	sourceEnabled,
	size,
	left,
	top,
	width,
	active,
	onRemove,
}: ContentTileProps) {
	const { t } = useTranslation();
	const name = itemName(item);
	const locked = lock !== null;
	const hint = lockText(lock);
	const { update } = item;
	const open = () => openItem(instance.id, item, sourceEnabled);

	return (
		<div
			data-item={itemKey(item)}
			data-active={active || undefined}
			className={cn(
				"absolute isolate flex scroll-mt-13 items-center rounded-lg bg-panel pr-1.5 pl-2",
				"before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-lg before:transition-colors before:duration-(--duration-fast) hover:before:bg-(--row-hover)",
				"has-[[aria-expanded=true]]:before:bg-control data-active:before:bg-control",
				"has-[[data-link]:focus-visible]:outline-2 has-[[data-link]:focus-visible]:-outline-offset-2 has-[[data-link]:focus-visible]:outline-ring",
			)}
			style={{ left, top, width, height: size }}
			onKeyDown={(event) => {
				if (!isDeleteKey(event) || locked) return;
				// Меню — в портале, но его события всплывают сюда.
				if (!event.currentTarget.contains(event.target as Node)) return;
				event.preventDefault();
				onRemove(item);
			}}
		>
			<ProjectIcon
				url={item.project?.iconUrl ?? null}
				type={item.type}
				size={(size - 16) as ProjectIconSize}
				className={cn("rounded-md", !item.enabled && "opacity-35 grayscale")}
			/>
			<div className="mr-1.5 ml-2.5 min-w-0 flex-1">
				<button
					type="button"
					data-link
					aria-keyshortcuts={`${ariaDeleteKey} Shift+F10`}
					className={cn(
						"block max-w-full scroll-mt-13 truncate text-left text-sm/[18px] font-medium outline-none after:absolute after:inset-0 after:rounded-lg",
						!item.enabled && "text-muted-foreground",
					)}
					onClick={open}
					onPointerEnter={titleIfTruncated}
				>
					{name}
				</button>
				<p
					className="relative z-10 w-fit max-w-full cursor-pointer truncate text-[13px]/4 text-muted-foreground"
					title={itemHint(item)}
					onClick={open}
				>
					<Details item={item} instance={instance} majority={majority} />
				</p>
			</div>
			{update && item.project && (
				<Hint text={hint ?? updateHint(item)}>
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={`${name}: ${updateHint(item)}`}
						aria-disabled={locked || busy || undefined}
						className="text-primary-text hover:text-primary-text aria-disabled:cursor-default aria-disabled:opacity-45"
						onClick={(e) => {
							if (!locked && !busy) void updateProjectItem(instance.id, item, e.currentTarget);
						}}
					>
						{busy ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
					</Button>
				</Hint>
			)}
			<span className="mr-0.5 ml-1 flex shrink-0">
				<Hint text={hint ?? (item.enabled ? t("content.disable") : t("content.enable"))}>
					<Switch
						checked={item.enabled}
						aria-label={
							item.enabled
								? t("content.enabledAria", { name })
								: t("content.disabledAria", { name })
						}
						aria-disabled={locked || undefined}
						className="aria-disabled:cursor-default aria-disabled:opacity-45"
						onCheckedChange={(checked) => {
							if (!locked) void toggleContent(instance.id, item, checked);
						}}
					/>
				</Hint>
			</span>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={t("content.menu.label", { name })}
						className="relative z-10 shrink-0"
					>
						<Ellipsis />
					</Button>
				</DropdownMenuTrigger>
				<ContentMenu
					kind="dropdown"
					instance={instance}
					item={item}
					lock={lock}
					busy={busy}
					sourceEnabled={sourceEnabled}
					onRemove={onRemove}
				/>
			</DropdownMenu>
		</div>
	);
});

function Details({
	item,
	instance,
	majority,
}: {
	item: ContentItem;
	instance: Instance;
	majority: ContentSource | null;
}) {
	const { t } = useTranslation();
	const version = itemVersion(item, instance.gameVersion);
	const { update } = item;
	const unstable = update?.channel === "beta" || update?.channel === "alpha" ? update.channel : null;
	const notes = itemNotes(item, instance, majority);
	const before = [item.enabled ? null : t("content.disabled"), version].filter(Boolean).join(" · ");
	return (
		<>
			{before}
			{update && item.project && (
				<>
					{" → "}
					<span className="text-primary-text">
						{shortVersion(update.number, instance.gameVersion)}
					</span>
					{unstable && (
						<span className="text-warning"> {t(`content.updateChannel.${unstable}`)}</span>
					)}
					{update.via && ` ${t("content.updateVia", { source: SOURCE_NAMES[update.via] })}`}
				</>
			)}
			{notes.length > 0 && `${before ? " · " : ""}${notes.join(" · ")}`}
		</>
	);
}

/** Пункты общие для «⋯» и правой кнопки. */
export function ContentMenu({
	kind,
	instance,
	item,
	lock,
	busy,
	sourceEnabled,
	onRemove,
}: Pick<ContentTileProps, "instance" | "item" | "lock" | "busy" | "sourceEnabled" | "onRemove"> & {
	kind: MenuKind;
}) {
	const { t } = useTranslation();
	const { defer, onCloseAutoFocus } = usePendingAction();
	const { Content, Item, Label, Separator } = MENU_PARTS[kind];
	const { project, update } = item;
	const locked = lock !== null;
	const via = updateVia(item);
	const siteUrl = sourceEnabled ? null : project?.url;
	return (
		<Content
			className="w-64"
			onCloseAutoFocus={onCloseAutoFocus}
			{...(kind === "dropdown" && { align: "end" })}
		>
			<Label className="font-normal">
				<span className="block truncate text-[13px]/[18px] font-semibold">{item.file}</span>
				<span className="block truncate text-[13px]/[18px] text-muted-foreground">
					{[
						project?.versionNumber,
						project ? SOURCE_NAMES[project.source] : t("content.source.file"),
						formatBytes(item.size),
					]
						.filter(Boolean)
						.join(" · ")}
				</span>
				{via && (
					<span className="mt-1 block text-[13px]/[18px] whitespace-normal text-muted-foreground">
						{via}
					</span>
				)}
			</Label>
			<Separator />
			{update?.siteOnly && project && (
				<Item
					disabled={locked || busy}
					onSelect={() => defer(() => void updateProjectItem(instance.id, item))}
				>
					<ExternalLink />
					{t("content.menu.updateOnSite", { version: update.number })}
				</Item>
			)}
			{siteUrl && (
				<Item onSelect={() => openSite(siteUrl)}>
					<ExternalLink />
					{t("content.menu.openOnSite")}
				</Item>
			)}
			{project && sourceEnabled && (
				<>
					<Item onSelect={() => defer(() => openItem(instance.id, item, true))}>
						<ArrowUpRight />
						{t("content.menu.open")}
					</Item>
					<Item onSelect={() => defer(() => openContentVersion(instance.id, item))}>
						<ArrowUpDown />
						{t("content.menu.otherVersion")}
					</Item>
				</>
			)}
			<Item onSelect={() => showInFolder(instance.id, item)}>
				<FolderOpen />
				{t("content.menu.showInFolder")}
			</Item>
			<Separator />
			<Item variant="destructive" disabled={locked} onSelect={() => defer(() => onRemove(item))}>
				<Trash2 />
				{t("content.menu.remove")}
			</Item>
		</Content>
	);
}

export function ContentTileSkeleton({ style, icon }: { style: CSSProperties; icon: number }) {
	return (
		<div className="absolute flex items-center gap-2.5 rounded-lg bg-panel px-2" style={style}>
			<Skeleton className="shrink-0 rounded-md" style={{ width: icon, height: icon }} />
			<div className="flex flex-1 flex-col gap-1.5">
				<Skeleton className="h-3 w-28" />
				<Skeleton className="h-2.5 w-16" />
			</div>
		</div>
	);
}
