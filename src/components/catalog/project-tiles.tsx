import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ProjectTile, ProjectTileSkeleton, type ProjectTileProps } from "@/components/catalog/project-tile";
import type { ProjectHit } from "@/lib/api";
import { hitKey, markOpenedTile, savedCatalogScroll } from "@/lib/catalog";
import { TILE_GAP, TILE_HEIGHT, TILE_STEP, type CatalogLayout } from "@/lib/catalog-layout";

/** С этого числа плиток в разметке только видимые ряды. */
const VIRTUAL_FROM = 200;
const OVERSCAN = 3;

type Grid = Pick<CatalogLayout, "columns" | "column">;

function place(index: number, { columns, column }: Grid) {
	return {
		left: (index % columns) * (column + TILE_GAP),
		top: Math.floor(index / columns) * TILE_STEP,
		width: column,
		height: TILE_HEIGHT,
	};
}

function gridHeight(count: number, columns: number) {
	return Math.max(0, Math.ceil(count / columns) * TILE_STEP - TILE_GAP);
}

export function TileSkeletons({ layout }: { layout: CatalogLayout }) {
	const count = Math.ceil(layout.area / TILE_STEP) * layout.columns;
	return (
		<div aria-busy className="relative">
			{Array.from({ length: count }, (_, i) => (
				<ProjectTileSkeleton key={i} style={place(i, layout)} />
			))}
		</div>
	);
}

export function ProjectTiles({
	hits,
	layout,
	scrollRef,
	loadingMore,
	...tile
}: Pick<ProjectTileProps, "type" | "instance" | "showSource" | "onPickInstance"> & {
	hits: ProjectHit[];
	layout: CatalogLayout;
	scrollRef: RefObject<HTMLDivElement | null>;
	loadingMore: boolean;
}) {
	const { columns, area } = layout;
	const virtual = hits.length > VIRTUAL_FROM;
	const rootRef = useRef<HTMLDivElement>(null);
	const [row, setRow] = useState(() => Math.floor(savedCatalogScroll(layout) / TILE_STEP));
	/** Плитка с фокусом (и с открытым из неё меню) из разметки не уходит. */
	const [pinned, setPinned] = useState<number | null>(null);
	/** Первая видимая плитка: при смене числа столбцов она остаётся на экране. */
	const anchor = useRef({ index: 0, offset: 0, top: -1 });

	// Не layout-эффект: при возврате на страницу `ref` предка в нём ещё пуст.
	useEffect(() => {
		const node = scrollRef.current;
		if (!node) return;
		const update = () => {
			const top = node.scrollTop;
			const first = Math.floor(top / TILE_STEP);
			setRow(first);
			if (Math.abs(top - anchor.current.top) > 1)
				anchor.current = { index: first * columns, offset: top - first * TILE_STEP, top };
		};
		update();
		node.addEventListener("scroll", update, { passive: true });
		return () => node.removeEventListener("scroll", update);
	}, [scrollRef, columns]);

	const lastColumns = useRef(columns);
	useLayoutEffect(() => {
		const node = scrollRef.current;
		if (!node || lastColumns.current === columns) return;
		lastColumns.current = columns;
		const { index, offset, top } = anchor.current;
		if (top <= 0) return;
		node.scrollTop = Math.floor(index / columns) * TILE_STEP + offset;
		// Своя прокрутка якорь не сдвигает.
		anchor.current.top = node.scrollTop;
		setRow(Math.floor(node.scrollTop / TILE_STEP));
	}, [columns, scrollRef]);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const link = event.target as HTMLElement;
		if (!link.matches("[data-link]") || event.altKey || event.ctrlKey || event.metaKey) return;
		const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
		const index = Number(link.closest("[data-tile]")?.getAttribute("data-tile"));
		if (!step || Number.isNaN(index)) return;
		event.preventDefault();
		const next = index + step;
		if (next < 0 || next >= hits.length) return;
		// Соседней плитки может не быть в разметке.
		flushSync(() => setPinned(next));
		const target = rootRef.current?.querySelector<HTMLElement>(`[data-tile="${next}"]`);
		target?.querySelector<HTMLElement>("[data-link]")?.focus({ preventScroll: true });
		target?.scrollIntoView({ block: "nearest" });
	};

	const from = (row - OVERSCAN) * columns;
	const to = (row + Math.ceil(area / TILE_STEP) + 1 + OVERSCAN) * columns;
	// Незаконченный ряд и ещё один.
	const extra = loadingMore ? ((columns - (hits.length % columns)) % columns) + columns : 0;

	return (
		<div
			ref={rootRef}
			className="relative"
			style={{ height: gridHeight(hits.length + extra, columns) }}
			onKeyDown={onKeyDown}
			onClickCapture={(event) => {
				const index = (event.target as HTMLElement).closest("[data-tile]")?.getAttribute("data-tile");
				if (index) markOpenedTile(Number(index), layout);
			}}
			onFocus={(event) => {
				const index = event.target.closest("[data-tile]")?.getAttribute("data-tile");
				if (index) setPinned(Number(index));
			}}
		>
			{hits.map((hit, index) =>
				virtual && (index < from || index >= to) && index !== pinned ? null : (
					<ProjectTile
						key={hitKey(hit)}
						hit={hit}
						index={index}
						{...place(index, layout)}
						{...tile}
					/>
				),
			)}
			{Array.from({ length: extra }, (_, i) => (
				<ProjectTileSkeleton key={i} style={place(hits.length + i, layout)} />
			))}
		</div>
	);
}
