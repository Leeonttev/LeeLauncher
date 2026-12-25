import type { ComponentProps } from "react";
import { HomeBlock } from "@/components/home/home-block";
import { PANEL_PADDING, type InstanceLayout } from "@/lib/instance-layout";
import { cn } from "@/lib/utils";

/** Раздел сборки одним блоком на всю высоту. */
export function InstancePanel({
	layout,
	className,
	...props
}: Omit<ComponentProps<"section">, "children"> & {
	layout: InstanceLayout;
	children?: React.ReactNode;
}) {
	const { width, height } = layout.main;
	return (
		<HomeBlock
			rect={{ left: 0, top: 0, width, height }}
			layout={{ padding: PANEL_PADDING }}
			className={cn("flex flex-col", className)}
			{...props}
		/>
	);
}

/** Прокрутка внутри блока: полоса стоит в его правом поле. */
export const panelScroll =
	"-mx-4 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pr-[calc(1rem-var(--scrollbar-width))] pl-4 [scrollbar-gutter:stable]";
