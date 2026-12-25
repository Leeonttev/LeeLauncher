import {
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
	type KeyboardEvent,
	type ReactNode,
	type Ref,
} from "react";
import { FadeScroll } from "@/components/fade-scroll";
import { cn } from "@/lib/utils";

const GAP = 2;
/** Длиннее — рисуем только видимое. */
const WINDOW_FROM = 200;
const OVERSCAN = 6;
/** Край списка растворяется: строку с фокусом держим вне него. */
const EDGE = 24;

export type PickListHandle = { focus: () => void };

type PickListProps<T> = {
	items: readonly T[];
	keyOf: (item: T) => string;
	value: string | null;
	onChange: (key: string) => void;
	rowHeight: number;
	children: (item: T, selected: boolean) => ReactNode;
	isDisabled?: (item: T) => boolean;
	/** Enter на строке — главная кнопка окна. */
	onEnter?: () => void;
	/** ↑ на первой строке: вернуться в поиск. */
	onLeaveTop?: () => void;
	"aria-label"?: string;
	"aria-labelledby"?: string;
	className?: string;
	ref?: Ref<PickListHandle>;
};

/** Список с одним выбранным: одна остановка Tab, стрелки сразу выбирают. */
export function PickList<T>({
	items,
	keyOf,
	value,
	onChange,
	rowHeight,
	children,
	isDisabled,
	onEnter,
	onLeaveTop,
	className,
	ref,
	...labels
}: PickListProps<T>) {
	const contentRef = useRef<HTMLDivElement>(null);
	const focusNext = useRef(false);
	const [view, setView] = useState({ top: 0, height: 600 });
	const step = rowHeight + GAP;
	const selected = value === null ? -1 : items.findIndex((item) => keyOf(item) === value);
	const enabled = (index: number) => index in items && !isDisabled?.(items[index]);
	const firstEnabled = items.findIndex((_, index) => enabled(index));
	const stop = selected >= 0 && enabled(selected) ? selected : firstEnabled;
	const windowed = items.length > WINDOW_FROM;

	const scroller = () => contentRef.current?.parentElement?.parentElement ?? null;
	const rowAt = (index: number) =>
		contentRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`) ?? null;

	const select = (index: number) => {
		if (index === selected || !enabled(index)) return;
		focusNext.current = true;
		onChange(keyOf(items[index]));
	};

	useImperativeHandle(ref, () => ({
		focus: () => {
			if (selected < 0) select(stop);
			else rowAt(stop)?.focus({ preventScroll: true });
		},
	}));

	useLayoutEffect(() => {
		const node = scroller();
		if (!node || !windowed) return;
		const update = () => setView({ top: node.scrollTop, height: node.clientHeight });
		update();
		node.addEventListener("scroll", update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(node);
		return () => {
			node.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [windowed]);

	useLayoutEffect(() => {
		const node = scroller();
		if (!node || selected < 0) return;
		const top = selected * step;
		if (top - EDGE < node.scrollTop) node.scrollTop = Math.max(0, top - EDGE);
		else if (top + rowHeight + EDGE > node.scrollTop + node.clientHeight)
			node.scrollTop = top + rowHeight + EDGE - node.clientHeight;
		if (!focusNext.current) return;
		focusNext.current = false;
		rowAt(selected)?.focus({ preventScroll: true });
	}, [selected, step, rowHeight]);

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.key === "Enter") {
			if (!onEnter) return;
			event.preventDefault();
			if (selected < 0) select(stop);
			else onEnter();
			return;
		}
		const indexes = items.map((_, index) => index).filter(enabled);
		const at = indexes.indexOf(stop);
		if (event.key === "ArrowDown" || event.key === "ArrowRight") select(indexes[at + 1] ?? -1);
		else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
			if (at <= 0) onLeaveTop?.();
			else select(indexes[at - 1]);
		} else if (event.key === "Home") select(indexes[0] ?? -1);
		else if (event.key === "End") select(indexes[indexes.length - 1] ?? -1);
		else return;
		event.preventDefault();
	};

	const from = windowed ? Math.max(0, Math.floor(view.top / step) - OVERSCAN) : 0;
	const to = windowed ? Math.ceil((view.top + view.height) / step) + OVERSCAN : items.length;

	return (
		<FadeScroll className={className}>
			<div
				ref={contentRef}
				role="radiogroup"
				className="relative"
				style={{ height: Math.max(0, items.length * step - GAP) }}
				onKeyDown={onKeyDown}
				{...labels}
			>
				{items.map((item, index) => {
					// Выбранная нужна всегда: на ней остановка Tab и фокус.
					if ((index < from || index >= to) && index !== stop) return null;
					const key = keyOf(item);
					const off = !enabled(index);
					return (
						<button
							key={key}
							type="button"
							role="radio"
							data-index={index}
							aria-checked={index === selected}
							aria-disabled={off || undefined}
							aria-setsize={items.length}
							aria-posinset={index + 1}
							tabIndex={index === stop ? 0 : -1}
							className={cn(
								"absolute inset-x-0 flex items-center gap-3 rounded-lg px-3 text-left transition-[background-color] duration-(--duration-fast) focus-visible:-outline-offset-2 aria-checked:bg-control aria-checked:focus-visible:outline-foreground",
								off
									? "opacity-45"
									: "hover:bg-(--row-hover) aria-checked:hover:bg-control-hover",
							)}
							style={{ top: index * step, height: rowHeight }}
							onClick={() => {
								if (!off && index !== selected) onChange(key);
							}}
						>
							{children(item, index === selected)}
						</button>
					);
				})}
			</div>
		</FadeScroll>
	);
}
