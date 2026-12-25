import * as React from "react";
import { cn } from "cn";

type ProgressProps = Omit<React.ComponentProps<"div">, "children"> & {
	/** 0..1; `null` — неизвестен: вместо шкалы бегущая тонкая полоса. */
	value: number | null;
	/** `ticks` — деления для долгой работы, `line` — тонкая полоса с бликом для короткой. */
	variant?: "ticks" | "line";
};

/** Только шкала: процент рядом текстом, `role` и подписи задаёт вызывающий. Высота не меняется, когда процент становится известен. */
function Progress({ value, variant = "ticks", className, ...props }: ProgressProps) {
	const ticks = variant === "ticks" && value !== null;
	const fill = "bg-primary";
	const shift = value === null ? 0 : Math.min(1, Math.max(0, value)) * 100 - 100;
	return (
		<div
			data-slot="progress"
			className={cn("flex w-full items-center", variant === "ticks" ? "h-3" : "h-1", className)}
			{...props}
		>
			<span
				aria-hidden
				className={cn(
					"relative block overflow-clip",
					"bg-foreground/12",
					ticks ? "progress-ticks h-full" : "h-1 w-full rounded-[2px]",
				)}
			>
				{value === null ? (
					<span
						className={cn(
							"progress-indeterminate absolute inset-y-0 left-0 w-[30%] rounded-[2px]",
							fill,
						)}
					/>
				) : (
					<span
						className={cn(
							"absolute inset-0 overflow-clip transition-transform duration-200 ease-linear",
							!ticks && "rounded-[2px]",
							fill,
						)}
						style={{ transform: `translateX(${shift}%)` }}
					>
						{!ticks && <span className="progress-shine absolute inset-y-0 left-0 w-2/5" />}
					</span>
				)}
			</span>
		</div>
	);
}

export { Progress };
