import type { ComponentProps, ReactNode } from "react";
import type { HomeLayout, Rect } from "@/lib/home";
import { cn } from "@/lib/utils";

type HomeBlockProps = Omit<ComponentProps<"section">, "children"> & {
	rect: Rect;
	layout: Pick<HomeLayout, "padding">;
	/** Не выше места, но по содержимому. */
	fit?: boolean;
	children?: ReactNode;
};

/** Поверхность на своём месте страницы. */
export function HomeBlock({ rect, layout, fit = false, className, style, ...props }: HomeBlockProps) {
	const { left, top, width, height } = rect;
	return (
		<section
			data-home-block
			className={cn("absolute overflow-clip rounded-2xl bg-panel", className)}
			style={{
				left,
				top,
				width,
				[fit ? "maxHeight" : "height"]: height,
				padding: layout.padding,
				...style,
			}}
			{...props}
		/>
	);
}

export const blockTitle = "truncate text-[15px]/6 font-semibold";
