import { ChevronDown } from "lucide-react";
import {
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
	type RefObject,
} from "react";
import { ContentMenu, ContentTile, type ContentTileProps } from "@/components/instances/content-tile";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { useSavedScroll } from "@/hooks/use-saved-scroll";
import type { ContentItem } from "@/lib/api";
import { itemKey } from "@/lib/content-view";
import { formatNumber } from "@/lib/format";
import { GROUP_GAP, GROUP_HEADER, TILE_GAP, type TileLayout } from "@/lib/instance-layout";
import { toggleContentGroup, type ContentGroupKey } from "@/lib/instance-page";
import { cn } from "@/lib/utils";

export type ContentGroup = {
	key: ContentGroupKey;
	title: string;
	/** Подсказка заголовка. */
	hint?: string;
	items: ContentItem[];
	/** Справа в заголовке. */
	aside?: ReactNode;
};

type TileData = Pick<ContentTileProps, "lock" | "majority"> & {
	busy: (item: ContentItem) => boolean;
	sourceEnabled: (item: ContentItem) => boolean;
	onRemove: (item: ContentItem) => void;
};

type ContentGroupsProps = {
	scrollRef: RefObject<HTMLDivElement | null>;
	instance: ContentTileProps["instance"];
	groups: ContentGroup[];
	tiles: TileLayout;
	collapsed: ContentGroupKey[];
	/** При поиске раскрыты все. */
	searching: boolean;
	data: TileData;
};

/** С этого числа файлов в разметке только видимые ряды. */
const VIRTUAL_FROM = 100;
const OVERSCAN = 6;

type Placed = ContentGroup & { top: number; height: number; open: boolean };

function place(groups: ContentGroup[], tiles: TileLayout, closed: ContentGroupKey[]): Placed[] {
	let top = 0;
	return groups.map((group) => {
		const open = !closed.includes(group.key);
		const rows = open ? Math.ceil(group.items.length / tiles.columns) : 0;
		const height = GROUP_HEADER + (rows ? rows * (tiles.tile + TILE_GAP) - TILE_GAP : 0);
		const placed = { ...group, open, top, height };
		top += height + GROUP_GAP;
		return placed;
	});
}

export function ContentGroups({
	scrollRef,
	instance,
	groups,
	tiles,
	collapsed,
	searching,
	data,
}: ContentGroupsProps) {
	const step = tiles.tile + TILE_GAP;
	const virtual = groups.reduce((sum, group) => sum + group.items.length, 0) > VIRTUAL_FROM;
	const placed = useMemo(
		() => place(groups, tiles, searching ? [] : collapsed),
		[groups, tiles, searching, collapsed],
	);
	/** Верхний видимый ряд и сколько их помещается. */
	const [view, setView] = useState({ row: 0, rows: 40 });
	/** Плитка с фокусом из разметки не уходит. */
	const [pinned, setPinned] = useState<string | null>(null);
	const [menuItem, setMenuItem] = useState<ContentItem | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);

	useSavedScroll(scrollRef, instance.id, "content", true);

	const measure = useCallback(() => {
		const node = scrollRef.current;
		if (!node) return;
		const row = Math.floor(node.scrollTop / step);
		const rows = Math.ceil(node.clientHeight / step);
		setView((old) => (old.row === row && old.rows === rows ? old : { row, rows }));
	}, [scrollRef, step]);
	useLayoutEffect(() => {
		const node = scrollRef.current;
		if (!node || !virtual) return;
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, [scrollRef, measure, virtual]);

	const focused = useRef<{ node: Element; group: string; index: number } | null>(null);
	useLayoutEffect(() => {
		const last = focused.current;
		if (!last || last.node.isConnected) return;
		// Плитка ушла из группы: фокус — на соседнюю, иначе на заголовок.
		const restore = () => {
			if (document.activeElement !== document.body) return;
			const root = scrollRef.current;
			const section = root?.querySelector(`[data-group="${last.group}"]`);
			const links = section?.querySelectorAll<HTMLElement>("[data-link]");
			const next =
				links?.[Math.min(last.index, links.length - 1)] ??
				(section ?? root)?.querySelector<HTMLElement>("h2 button");
			next?.focus({ preventScroll: true });
			focused.current = null;
		};
		restore();
		// Окно удаления закрывается позже и отпускает фокус само.
		const timer = setTimeout(restore, 300);
		return () => clearTimeout(timer);
	}, [scrollRef, groups]);

	const renderTiles = (group: Placed) => {
		if (!group.open) return null;
		const first = (view.row - OVERSCAN) * step - group.top - GROUP_HEADER;
		const last = (view.row + view.rows + OVERSCAN) * step - group.top - GROUP_HEADER;
		return group.items.map((item, index) => {
			const row = Math.floor(index / tiles.columns);
			const top = row * step;
			const key = itemKey(item);
			const active = menuOpen && menuItem !== null && itemKey(menuItem) === key;
			if (virtual && (top < first || top > last) && key !== pinned && !active) return null;
			return (
				<ContentTile
					key={key}
					instance={instance}
					item={item}
					lock={data.lock}
					busy={data.busy(item)}
					majority={data.majority}
					sourceEnabled={data.sourceEnabled(item)}
					size={tiles.tile}
					left={(index % tiles.columns) * (tiles.column + TILE_GAP)}
					top={GROUP_HEADER + top}
					width={tiles.column}
					active={active}
					onRemove={data.onRemove}
				/>
			);
		});
	};

	return (
		<ContextMenu
			onOpenChange={(open) => {
				setMenuOpen(open);
			}}
		>
			<ContextMenuTrigger asChild>
				<div
					ref={scrollRef}
					className="mr-[calc(-1*var(--scrollbar-width))] min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto overscroll-contain"
					onScroll={virtual ? measure : undefined}
					onContextMenuCapture={(event) => {
						const key = (event.target as Element)
							.closest("[data-item]")
							?.getAttribute("data-item");
						const item = key
							? groups.flatMap((group) => group.items).find((i) => itemKey(i) === key)
							: undefined;
						if (item) setMenuItem(item);
						else event.preventDefault();
					}}
					onFocus={(event) => {
						const tile = event.target.closest("[data-item]");
						const section = tile?.closest("[data-group]");
						if (!tile || !section) {
							if (scrollRef.current?.contains(event.target)) focused.current = null;
							return;
						}
						const key = tile.getAttribute("data-item");
						const group = section.getAttribute("data-group") ?? "";
						const tilesHere = [...section.querySelectorAll("[data-item]")];
						focused.current = { node: event.target, group, index: tilesHere.indexOf(tile) };
						if (virtual) setPinned(key);
					}}
				>
					{placed.map((group, index) => (
						<section
							key={group.key}
							id={`content-${group.key}`}
							data-group={group.key}
							aria-labelledby={`content-${group.key}-title`}
							className="relative"
							style={{ height: group.height, marginTop: index ? GROUP_GAP : 0 }}
						>
							<GroupHeader
								group={group}
								locked={searching}
								onToggle={() => toggleContentGroup(instance.id, group.key)}
							/>
							{renderTiles(group)}
						</section>
					))}
				</div>
			</ContextMenuTrigger>
			{menuItem && (
				<ContentMenu
					kind="context"
					instance={instance}
					item={menuItem}
					lock={data.lock}
					busy={data.busy(menuItem)}
					sourceEnabled={data.sourceEnabled(menuItem)}
					onRemove={data.onRemove}
				/>
			)}
		</ContextMenu>
	);
}

/** Непрозрачный: плитки уходят под него. */
function GroupHeader({ group, locked, onToggle }: { group: Placed; locked: boolean; onToggle: () => void }) {
	return (
		<div
			className="sticky top-0 z-20 flex items-center gap-3 bg-background"
			style={{ height: GROUP_HEADER }}
		>
			<h2 className="flex min-w-0" title={group.hint}>
				<button
					id={`content-${group.key}-title`}
					type="button"
					aria-expanded={group.open}
					aria-controls={`content-${group.key}`}
					aria-disabled={locked || undefined}
					className="flex min-w-0 items-center gap-1.5 rounded-md pr-1.5 text-[17px]/6 font-semibold tracking-[-0.01em] focus-visible:-outline-offset-2 aria-disabled:cursor-default"
					onClick={() => !locked && onToggle()}
				>
					<ChevronDown
						className={cn(
							"size-[18px] shrink-0 text-muted-foreground transition-transform duration-(--duration-fast)",
							!group.open && "-rotate-90",
						)}
					/>
					<span className="truncate">{group.title}</span>
					<span className="ml-0.5 text-sm font-normal text-muted-foreground tabular-nums">
						{formatNumber(group.items.length)}
					</span>
				</button>
			</h2>
			{group.aside && <div className="ml-auto flex shrink-0 items-center">{group.aside}</div>}
		</div>
	);
}
