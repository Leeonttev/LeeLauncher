import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useTranslation } from "react-i18next";
import { RadioGroup } from "@/components/ui/radio-group";
import { setTheme, THEMES, useAppearance, type Theme } from "@/lib/appearance";
import { cn } from "@/lib/utils";

function MiniWindow({ mode, className }: { mode: "light" | "dark"; className?: string }) {
	const line = "block h-1 rounded-[2px] bg-foreground/25";
	return (
		<span
			aria-hidden
			className={cn(mode, "absolute inset-0 flex flex-col bg-background p-1.5", className)}
		>
			<span className="flex h-2.5 shrink-0 justify-between px-0.5">
				<span className={cn(line, "w-7")} />
				<span className={cn(line, "w-3")} />
			</span>
			<span className="flex min-h-0 flex-1 gap-1.5">
				<span className="flex w-[30%] flex-col justify-end rounded-[4px] bg-foreground/8 p-1">
					<span className="h-1.5 rounded-[2px] bg-primary" />
				</span>
				<span className="flex flex-1 flex-col gap-1.5 rounded-[4px] bg-foreground/8 p-1.5">
					<span className={cn(line, "w-3/4")} />
					<span className={cn(line, "w-1/2")} />
				</span>
			</span>
		</span>
	);
}

function ThemePreview({ theme }: { theme: Theme }) {
	if (theme !== "system") return <MiniWindow mode={theme} />;
	return (
		<>
			<MiniWindow mode="dark" />
			<MiniWindow mode="light" className="[clip-path:polygon(0_0,100%_0,0_100%)]" />
		</>
	);
}

export function ThemePicker({ labelledBy }: { labelledBy: string }) {
	const { t } = useTranslation();
	const { theme } = useAppearance();
	return (
		<RadioGroup
			aria-labelledby={labelledBy}
			value={theme}
			onValueChange={(value) => setTheme(value as Theme)}
			className="grid grid-cols-3 gap-3"
		>
			{THEMES.map((option) => (
				<RadioGroupPrimitive.Item
					key={option}
					value={option}
					className="group flex min-w-0 cursor-pointer flex-col gap-2 outline-none"
				>
					<span
						className={cn(
							"relative block aspect-[1/0.58] w-full overflow-clip rounded-lg",
							"group-aria-checked:outline-2 group-aria-checked:outline-offset-2 group-aria-checked:outline-primary",
							"group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-foreground group-focus-visible:group-aria-checked:outline-foreground",
						)}
					>
						<ThemePreview theme={option} />
					</span>
					<span className="w-full truncate text-center text-[13px]/[18px] text-muted-foreground group-hover:text-foreground group-aria-checked:font-semibold group-aria-checked:text-foreground">
						{t(`settings.theme.${option}`)}
					</span>
				</RadioGroupPrimitive.Item>
			))}
		</RadioGroup>
	);
}
