import { useLayoutEffect, useRef, type ComponentProps, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

const FADE = 24;

/** Прокрутка без полосы: край растворяется с той стороны, где есть ещё. */
export function FadeScroll({ className, children, ...props }: ComponentProps<"div">) {
	const ref = useRef<HTMLDivElement>(null);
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
		return () => observer.disconnect();
	}, []);
	return (
		<div
			ref={ref}
			className={cn("folder-fade overflow-y-auto", className)}
			style={{ "--fade-top": "0px", "--fade-bottom": "0px" } as CSSProperties}
			onScroll={update}
			{...props}
		>
			<div>{children}</div>
		</div>
	);
}
