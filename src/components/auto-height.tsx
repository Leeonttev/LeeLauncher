import { motion } from "motion/react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useAppearance } from "@/lib/appearance";

const easeOut = [0.22, 1, 0.36, 1] as const;

/** Высота плавно подстраивается под содержимое; при «Меньше анимаций» — сразу. */
/** `clip` вместо `hidden`: не делает блок областью прокрутки, `sticky` внутри продолжает работать. */
export function AutoHeight({
	children,
	className,
	clip,
}: {
	children: ReactNode;
	className?: string;
	clip?: boolean;
}) {
	const { reduceMotion } = useAppearance();
	const [height, setHeight] = useState<number | null>(null);
	const observerRef = useRef<ResizeObserver | null>(null);

	const measure = useCallback((node: HTMLDivElement | null) => {
		observerRef.current?.disconnect();
		observerRef.current = null;
		if (!node) return;
		const observer = new ResizeObserver(() => setHeight(node.offsetHeight));
		observer.observe(node);
		observerRef.current = observer;
	}, []);

	return (
		<motion.div
			className={clip ? "overflow-clip" : "overflow-hidden"}
			initial={false}
			animate={{ height: height ?? "auto" }}
			transition={{ duration: reduceMotion ? 0 : 0.2, ease: easeOut }}
		>
			<div ref={measure} className={className}>
				{children}
			</div>
		</motion.div>
	);
}
