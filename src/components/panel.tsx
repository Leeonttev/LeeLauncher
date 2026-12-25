import { motion } from "motion/react";
import {
	useLayoutEffect,
	useRef,
	type ComponentProps,
	type CSSProperties,
	type ReactNode,
	type RefObject,
} from "react";
import { PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const FADE = 24;
const ROWS = "[data-panel-row], [data-session-row]";

/** Строка или кнопка с фокусом исчезла: фокус — в ту же или соседнюю строку, иначе на саму панель. */
function keepFocus(content: HTMLElement) {
	let last: { element: HTMLElement; row: HTMLElement | null; group: Element | null } | null = null;
	let rows: HTMLElement[] = [];
	const readRows = () => {
		rows = [...content.querySelectorAll<HTMLElement>(ROWS)];
	};
	const onFocus = (event: FocusEvent) => {
		const element = event.target as HTMLElement;
		const row = element.closest<HTMLElement>(ROWS);
		last = { element, row, group: row?.closest("[data-account-item]") ?? null };
	};
	const neighbour = (row: HTMLElement, group: Element | null) => {
		if (row.isConnected) return row;
		const at = rows.indexOf(row);
		const near = rows
			.map((other, index) => ({ other, away: Math.abs(index - at) - (index > at ? 0.5 : 0) }))
			.filter(({ other }) => other.isConnected)
			.sort((a, b) => a.away - b.away)
			.map(({ other }) => other);
		return near.find((other) => group?.contains(other)) ?? near[0];
	};
	const observer = new MutationObserver(() => {
		if (last && !last.element.isConnected && document.activeElement === document.body) {
			const row = last.row && neighbour(last.row, last.group);
			const target = row?.matches("[tabindex]")
				? row
				: row &&
					((last.element.matches("[data-link]") && row.querySelector<HTMLElement>("[data-link]")) ||
						[...row.querySelectorAll<HTMLElement>("button")].at(-1));
			(target || content).focus();
		}
		readRows();
	});
	readRows();
	content.addEventListener("focusin", onFocus);
	observer.observe(content, { childList: true, subtree: true });
	return () => {
		content.removeEventListener("focusin", onFocus);
		observer.disconnect();
	};
}

/** Панель под кнопкой в шапке: заголовок, список и низ. Прокручивается только список. */
export function Panel({
	title,
	footer,
	scrollRef,
	className,
	children,
	...props
}: Omit<ComponentProps<typeof PopoverContent>, "title"> & {
	title: string;
	footer?: ReactNode;
	scrollRef?: RefObject<HTMLDivElement | null>;
}) {
	return (
		<PopoverContent
			fit
			side="bottom"
			align="end"
			sideOffset={8}
			aria-label={title}
			className={cn("w-[392px] p-[7px] outline-none", className)}
			{...props}
		>
			<h2 className="flex h-9 shrink-0 items-center px-2.5 text-[15px]/5 font-semibold">{title}</h2>
			<PanelScroll scrollRef={scrollRef}>{children}</PanelScroll>
			{footer && <div className="flex shrink-0 gap-2 pt-2 *:min-w-0 *:flex-1">{footer}</div>}
		</PopoverContent>
	);
}

/** `layoutScroll`: иначе перенос строк мышью в прокрученном списке считается от старого места. */
function PanelScroll({
	scrollRef,
	children,
}: {
	scrollRef?: RefObject<HTMLDivElement | null>;
	children: ReactNode;
}) {
	const own = useRef<HTMLDivElement>(null);
	const ref = scrollRef ?? own;
	const update = () => {
		const node = ref.current;
		if (!node) return;
		const below = node.scrollHeight - node.clientHeight - node.scrollTop;
		node.style.setProperty("--fade-top", `${Math.min(node.scrollTop, FADE)}px`);
		node.style.setProperty("--fade-bottom", `${Math.max(0, Math.min(below, FADE))}px`);
	};
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node) return;
		update();
		const observer = new ResizeObserver(update);
		observer.observe(node);
		if (node.firstElementChild) observer.observe(node.firstElementChild);
		const release = node.parentElement && keepFocus(node.parentElement);
		return () => {
			observer.disconnect();
			release?.();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	return (
		<motion.div
			ref={ref}
			layoutScroll
			className="relative folder-fade min-h-0 overflow-y-auto"
			style={{ "--fade-top": "0px", "--fade-bottom": "0px" } as CSSProperties}
			onScroll={update}
		>
			<div>{children}</div>
		</motion.div>
	);
}

/** Пусто или ошибка внутри панели или блока. */
export function PanelState({
	icon,
	title,
	text,
	action,
	footer,
	className,
}: {
	icon: ReactNode;
	title: string;
	text?: string;
	action?: ReactNode;
	footer?: ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex min-h-45 flex-col items-center justify-center px-6 pb-9 text-center text-muted-foreground [&>svg]:size-6",
				className,
			)}
		>
			{icon}
			<p className="mt-3 text-lg/6 font-semibold text-foreground">{title}</p>
			{text && <p className="mt-1 text-[13px]/[18px]">{text}</p>}
			{action && <div className="mt-3">{action}</div>}
			{footer && <div className="mt-3 w-full max-w-sm">{footer}</div>}
		</div>
	);
}
