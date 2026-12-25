import { Copy, Expand, FolderOpen, Image, LoaderCircle, OctagonX, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { ImageViewer, ViewerButton, type ViewerItem } from "@/components/image-viewer";
import { InstancePanel, panelScroll } from "@/components/instances/instance-panel";
import { TrashDialog } from "@/components/trash-dialog";
import { Button } from "@/components/ui/button";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { usePendingAction } from "@/hooks/use-pending-action";
import { useSavedScroll } from "@/hooks/use-saved-scroll";
import { assetUrl, type Instance, type Screenshot } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { formatDateTime, formatNumber } from "@/lib/format";
import { PANEL_PADDING, type InstanceLayout } from "@/lib/instance-layout";
import { openInstanceFolder } from "@/lib/instances";
import { isDeleteKey, isPrimaryMod } from "@/lib/platform";
import {
	copyScreenshot,
	loadMoreScreenshots,
	loadScreenshots,
	removeScreenshot,
	useScreenshots,
} from "@/lib/screenshots";
import { cn } from "@/lib/utils";

const GAP = 12;
const MIN_COLUMN = 220;

export function ScreenshotsTab({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t } = useTranslation();
	const shots = useScreenshots(instance.id, true);
	const loading = !shots || shots.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);
	const items = shots?.status === "ready" ? shots.items : [];
	const [viewer, setViewer] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
	const [opener, setOpener] = useState<HTMLElement | null>(null);
	const [removing, setRemoving] = useState<Screenshot | null>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const viewerRef = useRef<HTMLDivElement>(null);
	const removedAt = useRef<number | null>(null);
	const current = items[Math.min(viewer.index, items.length - 1)] ?? null;
	const width = layout.main.width - 2 * PANEL_PADDING;
	const columns = Math.max(1, Math.floor((width + GAP) / (MIN_COLUMN + GAP)));
	const grid = {
		gap: GAP,
		gridTemplateColumns: `repeat(${columns}, ${Math.floor((width - GAP * (columns - 1)) / columns)}px)`,
	};
	useSavedScroll(scrollRef, instance.id, "screenshots", items.length > 0);

	const viewerItems: ViewerItem[] = items.map((shot) => ({
		src: assetUrl(shot.path),
		title: shot.file,
		meta: [
			formatDateTime(shot.takenAt),
			shot.width && shot.height ? `${shot.width}×${shot.height}` : null,
		]
			.filter(Boolean)
			.join(" · "),
	}));

	// ← → и Esc обрабатывает сам просмотр.
	useEffect(() => {
		if (!viewer.open || !current || removing) return;
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.code === "KeyC" && isPrimaryMod(event)) {
				event.preventDefault();
				void copyScreenshot(instance.id, current.file);
			} else if (isDeleteKey(event)) {
				event.preventDefault();
				setRemoving(current);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [viewer.open, current, removing, instance.id]);

	const afterRemove = (file: string) => {
		const index = items.findIndex((s) => s.file === file);
		const left = items.length - 1;
		if (left <= 0) setViewer({ open: false, index: 0 });
		else if (index >= 0 && viewer.index >= left) setViewer((v) => ({ ...v, index: left - 1 }));
		removedAt.current = Math.max(0, index);
	};

	/** Миниатюра с фокусом пропала вместе с файлом: он переходит на соседнюю. */
	const restoreFocus = (event: Event) => {
		const index = removedAt.current;
		removedAt.current = null;
		if (viewer.open) {
			event.preventDefault();
			viewerRef.current?.focus();
		}
		if (index === null) return;
		const thumbs = scrollRef.current?.querySelectorAll<HTMLElement>("[data-shot]");
		const next = thumbs?.[Math.min(index, thumbs.length - 1)];
		if (viewer.open) {
			// Просмотр закроют позже: вернуться ему будет некуда.
			if (!opener?.isConnected) setOpener(next ?? null);
			return;
		}
		event.preventDefault();
		(next ?? panelRef.current)?.focus({ preventScroll: true });
	};

	const onArrows = (event: KeyboardEvent<HTMLDivElement>) => {
		const thumbs = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-shot]")];
		const at = thumbs.indexOf(event.target as HTMLElement);
		if (at < 0) return;
		const next = {
			ArrowLeft: at - 1,
			ArrowRight: at + 1,
			ArrowUp: at - columns,
			ArrowDown: at + columns,
			Home: 0,
			End: thumbs.length - 1,
		}[event.key];
		if (next === undefined || event.altKey) return;
		event.preventDefault();
		thumbs[next]?.focus();
	};

	let body: ReactNode;
	if (shots?.status === "error")
		body = (
			<CenteredState
				icon={OctagonX}
				tone="destructive"
				heading="h2"
				title={t("screenshots.error.title")}
				description={shots.error ? errorText(shots.error) : t("errors.fallback")}
				action={
					<Button variant="outline" onClick={() => void loadScreenshots(instance.id)}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				}
			/>
		);
	else if (loading)
		body = showSkeleton && (
			<div aria-busy className="grid pt-11" style={grid}>
				{Array.from({ length: columns * 2 }, (_, i) => (
					<Skeleton key={i} className="aspect-video w-full rounded-lg" />
				))}
			</div>
		);
	else if (!items.length)
		body = (
			<CenteredState
				icon={Image}
				heading="h2"
				title={t("screenshots.empty.title")}
				description={t("screenshots.empty.description")}
			/>
		);
	else
		body = (
			<>
				<div className="mb-2 flex h-9 shrink-0 items-center justify-between gap-3">
					<h2 className="flex min-w-0 items-baseline gap-2 text-[17px]/6 font-semibold tracking-[-0.01em]">
						<span className="truncate">{t("instance.tabs.screenshots")}</span>
						<span className="text-sm font-normal text-muted-foreground tabular-nums">
							{formatNumber(shots.total)}
						</span>
					</h2>
					<Button
						variant="outline"
						onClick={() => void openInstanceFolder(instance.id, "screenshots")}
					>
						<FolderOpen />
						{t("common.openFolder")}
					</Button>
				</div>
				<div ref={scrollRef} data-no-snow className={cn(panelScroll, "pt-1 pb-1")}>
					<div className="grid" style={grid} onKeyDown={onArrows}>
						{items.map((shot, index) => (
							<Thumb
								key={shot.file}
								instanceId={instance.id}
								shot={shot}
								onRemove={setRemoving}
								onOpen={(target) => {
									setOpener(target);
									setViewer({ open: true, index });
								}}
							/>
						))}
					</div>
					<MoreSentinel instanceId={instance.id} />
				</div>
			</>
		);

	return (
		<InstancePanel
			ref={panelRef}
			tabIndex={-1}
			className="outline-none"
			layout={layout}
			aria-label={t("instance.tabs.screenshots")}
		>
			{body}
			<ImageViewer
				items={viewerItems}
				index={Math.min(viewer.index, Math.max(0, items.length - 1))}
				onIndexChange={(index) => setViewer((v) => ({ ...v, index }))}
				open={viewer.open && items.length > 0}
				onOpenChange={(open) => setViewer((v) => ({ ...v, open }))}
				returnFocus={opener}
				contentRef={viewerRef}
				actions={
					current && (
						<>
							<ViewerButton
								icon={Copy}
								label={t("viewer.copy")}
								onClick={() => void copyScreenshot(instance.id, current.file)}
							/>
							<ViewerButton
								icon={FolderOpen}
								label={t("viewer.showInFolder")}
								onClick={() =>
									void openInstanceFolder(instance.id, "screenshots", current.file)
								}
							/>
							<ViewerButton
								icon={Trash2}
								label={t("viewer.delete")}
								onClick={() => setRemoving(current)}
							/>
						</>
					)
				}
			/>
			<TrashDialog
				open={removing !== null}
				onClose={() => setRemoving(null)}
				title={t("screenshots.remove.title")}
				description={removing?.file ?? ""}
				remove={async (allowPermanent) => {
					if (!removing) return null;
					const failed = await removeScreenshot(instance.id, removing.file, allowPermanent);
					if (!failed) afterRemove(removing.file);
					return failed;
				}}
				onCloseAutoFocus={restoreFocus}
			/>
		</InstancePanel>
	);
}

function Thumb({
	instanceId,
	shot,
	onOpen,
	onRemove,
}: {
	instanceId: string;
	shot: Screenshot;
	onOpen: (target: HTMLElement) => void;
	onRemove: (shot: Screenshot) => void;
}) {
	const { t } = useTranslation();
	const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
	const ref = useRef<HTMLButtonElement>(null);
	const { defer, onCloseAutoFocus } = usePendingAction();
	const date = formatDateTime(shot.takenAt);
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<button
					ref={ref}
					type="button"
					data-shot
					aria-label={t("screenshots.open", { date })}
					title={date}
					className="relative block aspect-video w-full overflow-clip rounded-lg bg-control transition-opacity duration-(--duration-base) ease-out hover:opacity-85 focus-visible:-outline-offset-2"
					onClick={(event) => onOpen(event.currentTarget)}
					onKeyDown={(event) => {
						if (event.code === "KeyC" && isPrimaryMod(event)) {
							event.preventDefault();
							void copyScreenshot(instanceId, shot.file);
						} else if (isDeleteKey(event)) {
							event.preventDefault();
							onRemove(shot);
						}
					}}
				>
					{state === "loading" && (
						<span className="absolute inset-0 animate-pulse bg-foreground/10" />
					)}
					{state === "failed" ? (
						<span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
							<Image className="size-6" />
						</span>
					) : (
						<img
							src={assetUrl(shot.thumbPath ?? shot.path)}
							alt=""
							loading="lazy"
							decoding="async"
							draggable={false}
							className={cn(
								"size-full object-cover transition-opacity duration-(--duration-base)",
								state === "ready" ? "opacity-100" : "opacity-0",
							)}
							onLoad={() => setState("ready")}
							onError={() => setState("failed")}
						/>
					)}
				</button>
			</ContextMenuTrigger>
			<ContextMenuContent onCloseAutoFocus={onCloseAutoFocus}>
				<ContextMenuItem onSelect={() => defer(() => ref.current && onOpen(ref.current))}>
					<Expand />
					{t("viewer.open")}
				</ContextMenuItem>
				<ContextMenuItem onSelect={() => void copyScreenshot(instanceId, shot.file)}>
					<Copy />
					{t("viewer.copy")}
				</ContextMenuItem>
				<ContextMenuItem
					onSelect={() => void openInstanceFolder(instanceId, "screenshots", shot.file)}
				>
					<FolderOpen />
					{t("viewer.showInFolder")}
				</ContextMenuItem>
				<ContextMenuSeparator />
				<ContextMenuItem variant="destructive" onSelect={() => defer(() => onRemove(shot))}>
					<Trash2 />
					{t("common.remove")}
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}

function MoreSentinel({ instanceId }: { instanceId: string }) {
	const { t } = useTranslation();
	const shots = useScreenshots(instanceId, false);
	const ref = useRef<HTMLDivElement>(null);
	const hasMore = Boolean(shots && shots.items.length < shots.total);
	const canLoad = hasMore && shots?.status === "ready" && !shots.loadingMore && !shots.moreError;

	useEffect(() => {
		const node = ref.current;
		if (!canLoad || !node) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.at(-1)?.isIntersecting) void loadMoreScreenshots(instanceId);
			},
			{ root: node.parentElement, rootMargin: "0px 0px 600px 0px" },
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, [canLoad, instanceId]);

	if (!hasMore) return null;
	return (
		<div ref={ref} className="flex min-h-12 items-center justify-center gap-3 py-4">
			{shots?.moreError ? (
				<>
					<p className="flex items-center gap-1.5 text-[13px]/[18px] text-destructive">
						<OctagonX className="shrink-0" />
						{errorText(shots.moreError)}
					</p>
					<Button variant="outline" size="sm" onClick={() => void loadMoreScreenshots(instanceId)}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				</>
			) : (
				<LoaderCircle className="animate-spin text-muted-foreground" />
			)}
		</div>
	);
}
