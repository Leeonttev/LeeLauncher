import * as React from "react";
import { cn } from "cn";

/** Рамку и фокус рисует обёртка; `className` — самому полю. */
function Textarea({
	className,
	frameClassName,
	...props
}: React.ComponentProps<"textarea"> & { frameClassName?: string }) {
	return (
		<div
			data-slot="textarea-frame"
			className={cn(
				"relative flex w-full rounded-lg border border-transparent bg-control transition-[background-color,border-color] duration-(--duration-fast) hover:bg-field-hover",
				"has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:outline-1 has-[textarea:focus-visible]:outline-offset-0 has-[textarea:focus-visible]:outline-ring",
				"has-[textarea[aria-invalid=true]]:border-destructive has-[textarea[aria-invalid=true]:focus-visible]:border-destructive has-[textarea[aria-invalid=true]:focus-visible]:outline-destructive",
				"has-[textarea:disabled]:opacity-45",
				frameClassName,
			)}
		>
			<textarea
				data-slot="textarea"
				className={cn(
					"flex field-sizing-content min-h-16 w-full bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm",
					className,
				)}
				{...props}
			/>
		</div>
	);
}

export { Textarea };
