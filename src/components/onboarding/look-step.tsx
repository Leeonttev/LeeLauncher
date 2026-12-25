import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useTranslation } from "react-i18next";
import { setTheme, useAppearance, type Theme } from "@/lib/appearance";
import { LANGUAGE_INFO, LANGUAGES, setLanguage, useLanguage, type Language } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { captionClass, tileClass } from "@/components/onboarding/tile";

const THEME_TILES: Array<{ theme: Theme; icon: LucideIcon }> = [
	{ theme: "system", icon: Monitor },
	{ theme: "light", icon: Sun },
	{ theme: "dark", icon: Moon },
];

export function LookStep() {
	const { t } = useTranslation();
	const { resolvedLanguage } = useLanguage();
	const { theme } = useAppearance();
	return (
		<div className="flex min-h-full flex-1 flex-col">
			<h2 id="onboarding-language" className={captionClass}>
				{t("onboarding.look.language")}
			</h2>
			<RadioGroupPrimitive.Root
				aria-labelledby="onboarding-language"
				value={resolvedLanguage}
				onValueChange={(value) => setLanguage(value as Language)}
				className="mt-2 grid shrink-0 grid-cols-2 gap-3"
			>
				{LANGUAGES.map((language) => (
					<RadioGroupPrimitive.Item
						key={language}
						value={language}
						data-autofocus={language === resolvedLanguage || undefined}
						className={cn(
							tileClass,
							"group flex h-13 items-center gap-3 px-4 text-left min-[1600px]:h-16",
						)}
					>
						<span
							aria-hidden
							className="flex size-[18px] shrink-0 items-center justify-center rounded-sm border border-control-strong group-aria-checked:border-primary group-aria-checked:bg-primary"
						>
							<span className="size-2 rounded-[2.5px] bg-primary-foreground opacity-0 group-aria-checked:opacity-100" />
						</span>
						<span lang={language} className="text-sm font-medium">
							{LANGUAGE_INFO[language].name}
						</span>
					</RadioGroupPrimitive.Item>
				))}
			</RadioGroupPrimitive.Root>

			<h2 id="onboarding-theme" className={cn(captionClass, "mt-5")}>
				{t("onboarding.look.theme")}
			</h2>
			<RadioGroupPrimitive.Root
				aria-labelledby="onboarding-theme"
				value={theme}
				onValueChange={(value) => setTheme(value as Theme)}
				className="mt-2 grid max-h-105 min-h-44 flex-1 grid-cols-3 gap-3 min-[1600px]:max-h-120"
			>
				{THEME_TILES.map(({ theme: option, icon: Icon }) => (
					<RadioGroupPrimitive.Item
						key={option}
						value={option}
						className={cn(tileClass, "flex min-h-0 min-w-0 flex-col p-2 text-left")}
					>
						<span className="relative block min-h-0 w-full flex-1 overflow-clip rounded-md">
							<ThemePreview theme={option} />
						</span>
						<span className="mt-2 flex h-6 w-full items-center gap-2 px-1.5 text-sm font-medium">
							<Icon className="shrink-0" />
							<span className="truncate">{t(`settings.theme.${option}`)}</span>
						</span>
					</RadioGroupPrimitive.Item>
				))}
			</RadioGroupPrimitive.Root>
		</div>
	);
}

function ThemePreview({ theme }: { theme: Theme }) {
	if (theme !== "system") return <MiniWindow mode={theme} />;
	return (
		<>
			<MiniWindow mode="dark" />
			<MiniWindow mode="light" className="[clip-path:polygon(0_0,60%_0,40%_100%,0_100%)]" />
		</>
	);
}

/** Уголок окна лаунчера в натуральных пропорциях: лишнее обрезает плитка. */
function MiniWindow({ mode, className }: { mode: "light" | "dark"; className?: string }) {
	const line = "block h-2.5 rounded-[4px] bg-foreground/20";
	return (
		<span
			aria-hidden
			className={cn(mode, "absolute inset-0 flex flex-col gap-4 bg-background py-4 pl-5", className)}
		>
			<span className="flex h-6 shrink-0 items-center gap-3">
				<span className="h-3 w-16 shrink-0 rounded-[4px] bg-primary" />
				<span className="ml-4 h-6 w-14 shrink-0 rounded-sm bg-control" />
				<span className={cn(line, "w-12 shrink-0")} />
				<span className={cn(line, "w-12 shrink-0")} />
			</span>
			<span className="flex shrink-0 flex-col gap-4 rounded-l-xl bg-panel p-4">
				<span className="flex gap-4">
					<span className="size-16 shrink-0 rounded-lg bg-foreground/20" />
					<span className="flex flex-1 flex-col gap-3 pt-1.5">
						<span className={cn(line, "w-22")} />
						<span className={cn(line, "w-14")} />
					</span>
				</span>
				<span className="h-5 w-28 rounded-md bg-primary" />
			</span>
			<span className="flex min-h-24 flex-1 flex-col gap-3 rounded-l-xl bg-panel p-4">
				<span className={cn(line, "w-36")} />
				<span className={cn(line, "w-24")} />
			</span>
		</span>
	);
}
