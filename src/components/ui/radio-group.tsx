import * as React from "react";
import { cn } from "cn";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";

function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
	return (
		<RadioGroupPrimitive.Root
			data-slot="radio-group"
			className={cn("grid gap-3", className)}
			{...props}
		/>
	);
}

function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
	return (
		<RadioGroupPrimitive.Item
			data-slot="radio-group-item"
			className={cn(
				"relative aspect-square size-[18px] shrink-0 rounded-sm border border-control-strong transition-[background-color,border-color] duration-(--duration-fast) after:absolute after:inset-1 after:rounded-[2.5px] after:bg-primary-foreground after:opacity-0 disabled:cursor-not-allowed disabled:opacity-45 aria-checked:border-primary aria-checked:bg-primary aria-checked:after:opacity-100 aria-invalid:border-destructive",
				className,
			)}
			{...props}
		></RadioGroupPrimitive.Item>
	);
}

export { RadioGroup, RadioGroupItem };
