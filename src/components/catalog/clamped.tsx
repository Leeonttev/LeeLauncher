import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Не выше `max`, дальше затухание; `expandable` — с «Показать полностью». */
export function Clamped({
	max,
	expandable = false,
	children,
}: {
	max: number;
	expandable?: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const boxRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const [cut, setCut] = useState(false);
	const [full, setFull] = useState(false);
	useLayoutEffect(() => {
		const content = contentRef.current;
		if (!content) return;
		const update = () => setCut(content.offsetHeight > max);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(content);
		return () => observer.disconnect();
	}, [max]);
	const clamped = cut && !full;
	return (
		<>
			<div
				ref={boxRef}
				tabIndex={-1}
				className={cn(
					"overflow-clip outline-none",
					clamped && "[mask-image:linear-gradient(to_bottom,#000_calc(100%-56px),transparent)]",
				)}
				style={full ? undefined : { maxHeight: max }}
			>
				<div ref={contentRef} className="flow-root">
					{children}
				</div>
			</div>
			{expandable && clamped && (
				<Button
					variant="ghost"
					size="xs"
					className="mt-1 -ml-2.5"
					onClick={() => {
						setFull(true);
						boxRef.current?.focus({ preventScroll: true });
					}}
				>
					{t("project.versions.showFull")}
				</Button>
			)}
		</>
	);
}
