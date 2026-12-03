import type { ReactNode } from "react";
import { i18n } from "@/lib/i18n";
import { JAVA_MAJORS } from "@/lib/game-settings";
import type { SettingsSection } from "@/lib/router";
import { DataFolderRow, FolderRow } from "@/pages/settings/advanced-section";
import { LanguageRow, ReduceMotionRow, ThemeRow } from "@/pages/settings/appearance-section";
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
			i18n.t("settings.game.memory.description"),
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
		section: "game",
		render: () => <DiscordPresenceRow />,
		texts: () => [
			i18n.t("settings.discord.presence.title"),
			i18n.t("settings.discord.presence.description"),
			i18n.t("settings.keywords.discord"),
		],
	},
	{
		id: "discord-show-instance",
		section: "game",
		render: () => <DiscordShowInstanceRow />,
		texts: () => [
			i18n.t("settings.discord.showInstance.title"),
			i18n.t("settings.discord.showInstance.description"),
			i18n.t("settings.discord.title"),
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
			i18n.t("settings.keywords.protectPacks"),
		],
	},
	{
		id: "data-folder",
		section: "advanced",
		render: () => <DataFolderRow />,
		texts: () => [
			i18n.t("settings.advanced.data.title"),
			i18n.t("settings.advanced.data.description"),
			i18n.t("settings.keywords.folders"),
		],
	},
	...(["logs", "instances", "java"] as const).map((kind): SettingsEntry => ({
		id: `folder-${kind}`,
		section: "advanced",
		render: () => <FolderRow kind={kind} />,
		texts: () => [
			i18n.t(`settings.advanced.${kind}.title`),
			i18n.t(`settings.advanced.${kind}.description`),
			i18n.t("settings.keywords.folders"),
		],
	})),
];
