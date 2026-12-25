import {
	CircleAlert,
	Coffee,
	Folder,
	Gamepad2,
	MessageCircle,
	Palette,
	RefreshCw,
	ShieldCheck,
	TriangleAlert,
	type LucideIcon,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { defaultMemory, JAVA_MAJORS, javaMissing, useGameSettings } from "@/lib/game-settings";
import { SETTINGS_SECTIONS, type SettingsSection } from "@/lib/router";
import { cn } from "@/lib/utils";

const ICONS: Record<SettingsSection, LucideIcon> = {
	appearance: Palette,
	game: Gamepad2,
	discord: MessageCircle,
	java: Coffee,
	security: ShieldCheck,
	folders: Folder,
};

type Attention = { icon: LucideIcon; tone: string; text: string };

/** Где в настройках нужно внимание. */
function useAttention(): Partial<Record<SettingsSection, Attention>> {
	const { t } = useTranslation();
	const game = useGameSettings();
	const settings = game.settings.value;
	const installs = game.java.value;
	const result: Partial<Record<SettingsSection, Attention>> = {};

	const total = game.memory.value?.totalMb ?? 0;
	const memory = settings ? defaultMemory(game) : null;
	if (memory && total > 0 && memory.maxMb > total * 0.75)
		result.game = { icon: TriangleAlert, tone: "text-warning", text: t("settings.attention.memory") };

	if (settings && installs) {
		if (JAVA_MAJORS.some((major) => javaMissing(game, major)))
			result.java = {
				icon: CircleAlert,
				tone: "text-destructive",
				text: t("settings.attention.javaMissing"),
			};
		else if (installs.some((java) => java.managed && java.updateAvailable))
			result.java = {
				icon: RefreshCw,
				tone: "text-primary-text",
				text: t("settings.attention.javaUpdate"),
			};
	}

	if (settings && (!settings.java4shellMitigation || settings.protectServerPacks === false))
		result.security = {
			icon: TriangleAlert,
			tone: "text-warning",
			text: t("settings.attention.protection"),
		};
	return result;
}

type NavProps = {
	section: SettingsSection;
	/** Идёт поиск: число совпадений по разделам вместо значков внимания. */
	counts: Partial<Record<SettingsSection, number>> | null;
	item: number;
	onSelect: (section: SettingsSection, focusHeading: boolean) => void;
};

/** ↑/↓, Home/End ведут страницу следом за фокусом; Enter и щелчок переносят фокус в блок. */
export function SettingsNav({ section, counts, item, onSelect }: NavProps) {
	const { t } = useTranslation();
	const attention = useAttention();

	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
		const at = items.indexOf(document.activeElement as HTMLButtonElement);
		if (at === -1) return;
		let next: number;
		if (event.key === "ArrowDown") next = Math.min(items.length - 1, at + 1);
		else if (event.key === "ArrowUp") next = Math.max(0, at - 1);
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = items.length - 1;
		else return;
		event.preventDefault();
		if (next === at) return;
		items[next].focus();
		if (!counts) onSelect(SETTINGS_SECTIONS[next], false);
	};

	return (
		<nav aria-label={t("settings.navLabel")} onKeyDown={onKeyDown}>
			{SETTINGS_SECTIONS.map((value) => {
				const Icon = ICONS[value];
				const count = counts?.[value] ?? 0;
				const current = value === section;
				const mark = counts ? undefined : attention[value];
				return (
					<button
						key={value}
						type="button"
						tabIndex={current ? 0 : -1}
						aria-current={current && !counts ? "true" : undefined}
						onClick={() => onSelect(value, true)}
						className={cn(
							"group/item row-plate flex w-full items-center gap-2.5 px-2.5 text-left text-sm font-medium [--row-gap:1px] aria-[current]:font-semibold",
							counts && !count && "opacity-45",
						)}
						style={{ height: item }}
					>
						<Icon className="size-[18px] shrink-0 text-muted-foreground group-aria-[current]/item:text-foreground" />
						<span className="min-w-0 flex-1 truncate">
							{t(`settings.sections.${value}.title`)}
						</span>
						{counts && (
							<>
								<span
									aria-hidden
									className="text-[13px] font-normal text-muted-foreground tabular-nums"
								>
									{count}
								</span>
								<span className="sr-only">{t("settings.search.matches", { count })}</span>
							</>
						)}
						{mark && (
							<Tooltip>
								<TooltipTrigger asChild>
									<span className="-mr-1 flex size-6 shrink-0 items-center justify-center">
										<mark.icon className={cn("size-3.5", mark.tone)} aria-hidden />
										<span className="sr-only">{mark.text}</span>
									</span>
								</TooltipTrigger>
								<TooltipContent>{mark.text}</TooltipContent>
							</Tooltip>
						)}
					</button>
				);
			})}
		</nav>
	);
}
