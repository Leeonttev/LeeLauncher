import * as React from "react";
import { cn } from "cn";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
	return (
		<kbd
			data-slot="kbd"
			className={cn(
				"pointer-events-none inline-flex h-5 w-fit min-w-5 shrink-0 items-center justify-center rounded-[5px] border border-transparent bg-control px-1.5 font-sans text-[11px] font-medium whitespace-nowrap text-muted-foreground select-none in-data-[slot=tooltip-content]:h-4 in-data-[slot=tooltip-content]:rounded-[4px] in-data-[slot=tooltip-content]:bg-background/15 in-data-[slot=tooltip-content]:text-background",
				className,
			)}
			{...props}
		/>
	);
}

export { Kbd };
