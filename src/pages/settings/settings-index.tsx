import type { ReactNode } from "react";
import { i18n } from "@/lib/i18n";
import { JAVA_MAJORS } from "@/lib/game-settings";
import type { SettingsSection } from "@/lib/router";
import { isWinterSeason } from "@/lib/winter";
import { FOLDERS } from "@/pages/settings/folders";
import { FolderRow } from "@/pages/settings/folders-section";
import { LanguageRow, ReduceMotionRow, ThemeRow, WinterRow } from "@/pages/settings/appearance-section";
import {
	DiscordPresenceRow,
	DiscordShowInstanceRow,
	MemoryRow,
	WindowBrandingRow,
} from "@/pages/settings/game-section";
import { JavaRow } from "@/pages/settings/java-section";
import { Java4ShellRow, ProtectPacksRow } from "@/pages/settings/security-section";

export type SettingsEntry = {
	id: string;
	section: SettingsSection;
	render: () => ReactNode;
	/** Что ищет поиск: название, пояснение, ключевые слова. */
	texts: () => string[];
};

/** Порядок — как в разделах: результаты поиска идут так же. */
export const SETTINGS_ENTRIES: SettingsEntry[] = [
	{
		id: "theme",
		section: "appearance",
		render: () => <ThemeRow />,
		texts: () => [
			i18n.t("settings.theme.title"),
			i18n.t("settings.theme.description"),
			i18n.t("settings.theme.light"),
			i18n.t("settings.theme.dark"),
			i18n.t("settings.theme.system"),
			i18n.t("settings.keywords.theme"),
		],
	},
	{
		id: "language",
		section: "appearance",
		render: () => <LanguageRow />,
		texts: () => [
			i18n.t("settings.language.title"),
			i18n.t("settings.language.description"),
			"Русский English",
			i18n.t("settings.keywords.language"),
		],
	},
	{
		id: "winter-look",
		section: "appearance",
		render: () => <WinterRow />,
		texts: () =>
			isWinterSeason()
				? [
						i18n.t("settings.winter.title"),
						i18n.t("settings.winter.description"),
						i18n.t("settings.keywords.winter"),
					]
				: [],
	},
	{
		id: "reduce-motion",
		section: "appearance",
		render: () => <ReduceMotionRow />,
		texts: () => [
			i18n.t("settings.reduceMotion.title"),
			i18n.t("settings.reduceMotion.description"),
			i18n.t("settings.keywords.reduceMotion"),
		],
	},
	{
		id: "memory",
		section: "game",
		render: () => <MemoryRow />,
		texts: () => [
			i18n.t("settings.game.memory.title"),
			i18n.t("settings.game.memory.descriptionShort"),
			i18n.t("settings.keywords.memory"),
		],
	},
	{
		id: "window-branding",
		section: "game",
		render: () => <WindowBrandingRow />,
		texts: () => [
			i18n.t("settings.game.windowBranding.title"),
			i18n.t("settings.game.windowBranding.description"),
			i18n.t("settings.keywords.windowBranding"),
		],
	},
	{
		id: "discord-presence",
		section: "discord",
		render: () => <DiscordPresenceRow />,
		texts: () => [
			i18n.t("settings.discord.presence.title"),
			i18n.t("settings.discord.presence.description"),
			i18n.t("settings.keywords.discord"),
		],
	},
	{
		id: "discord-show-instance",
		section: "discord",
		render: () => <DiscordShowInstanceRow />,
		texts: () => [
			i18n.t("settings.discord.showInstance.title"),
			i18n.t("settings.discord.showInstance.description"),
			i18n.t("settings.sections.discord.title"),
			i18n.t("settings.keywords.discord"),
		],
	},
	...JAVA_MAJORS.map((major): SettingsEntry => ({
		id: `java-${major}`,
		section: "java",
		render: () => <JavaRow major={major} />,
		texts: () => [
			`Java ${major}`,
			i18n.t(`settings.game.java.for${major}`),
			i18n.t("settings.keywords.java"),
		],
	})),
	{
		id: "java4shell",
		section: "security",
		render: () => <Java4ShellRow />,
		texts: () => [
			i18n.t("settings.game.java4shell.title"),
			i18n.t("settings.game.java4shell.description"),
			i18n.t("settings.game.java4shell.details"),
			i18n.t("settings.keywords.java4shell"),
		],
	},
	{
		id: "protect-packs",
		section: "security",
		render: () => <ProtectPacksRow />,
		texts: () => [
			i18n.t("settings.game.protectPacks.title"),
			i18n.t("settings.game.protectPacks.description"),
			i18n.t("settings.game.protectPacks.details"),
			i18n.t("settings.keywords.protectPacks"),
		],
	},
	...FOLDERS.map((kind): SettingsEntry => ({
		id: `folder-${kind}`,
		section: "folders",
		render: () => <FolderRow kind={kind} />,
		texts: () => [
			i18n.t(`settings.folders.${kind}`),
			i18n.t(`settings.folders.${kind}Hint`),
			i18n.t("settings.keywords.folders"),
		],
	})),
];
