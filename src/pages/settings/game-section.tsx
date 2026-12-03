import { Info, OctagonX, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MemoryField } from "@/components/instances/memory-field";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { Settings } from "@/lib/api";
import { formatMemory } from "@/lib/format";
import {
	defaultMemory,
	initGameSettings,
	reloadSettings,
	updateSettings,
	useGameSettings,
} from "@/lib/game-settings";
import { saveDiscord, useDiscordStatus } from "@/pages/settings/discord-status";
import { SettingsItem, SettingsGroup, SettingsRows, SettingsSectionView } from "@/pages/settings/setting-row";

type BooleanSetting = {
	[K in keyof Settings]-?: NonNullable<Settings[K]> extends boolean ? K : never;
}[keyof Settings];

/** Строка с переключателем настройки ядра. Без `disabled` на время записи: фокус бы пропал. */
export function SettingSwitchRow({
	id,
	setting,
	title,
	description,
	details,
	note,
}: {
	id: string;
	setting: BooleanSetting;
	title: string;
	description: string;
	details?: string;
	/** Под пояснением, если переключатель выключен. */
	note?: (checked: boolean) => ReactNode;
}) {
	const settings = useGameSettings().settings;
	const [saving, setSaving] = useState(false);
	const ready = settings.status === "ready" && settings.value !== null;
	const checked = settings.value?.[setting] ?? true;
	return (
		<SettingsItem
			htmlFor={id}
			title={title}
			description={description}
			details={details}
			note={ready ? note?.(checked) : undefined}
		>
			<Switch
				id={id}
				checked={checked}
				disabled={!ready}
				onCheckedChange={(next) => {
					if (saving) return;
					setSaving(true);
					void updateSettings({ [setting]: next }).finally(() => setSaving(false));
				}}
			/>
		</SettingsItem>
	);
}

export function SettingsLoadError() {
	const { t } = useTranslation();
	const settings = useGameSettings().settings;
	if (settings.status !== "error") return null;
	return (
		<div className="mt-4 flex items-center gap-2">
			<OctagonX className="shrink-0 text-destructive" />
			<span className="text-[13px]/[18px]">{t("settings.game.loadFailed")}</span>
			<Button variant="ghost" size="sm" onClick={reloadSettings}>
				{t("common.retry")}
			</Button>
		</div>
	);
}

export function MemoryRow() {
	const { t } = useTranslation();
	const game = useGameSettings();
	const memory = defaultMemory(game);
	const loaded =
		game.settings.status === "ready" && game.memory.status !== "loading" && game.memory.status !== "idle";
	const totalMb = loaded ? (game.memory.value?.totalMb ?? 0) : null;
	const recommendedMb = game.memory.value?.recommendedMaxMb ?? null;
	const tooMuch = memory && totalMb ? memory.maxMb > totalMb * 0.75 : false;

	useEffect(() => initGameSettings(), []);

	return (
		<SettingsItem
			titleId="settings-memory"
			title={t("settings.game.memory.title")}
			description={t("settings.game.memory.description")}
			note={
				tooMuch ? (
					<p className="mt-1 flex items-center gap-1.5 text-xs/4 text-warning">
						<TriangleAlert className="size-3.5 shrink-0" />
						{t("settings.game.memory.tooMuch")}
					</p>
				) : totalMb && recommendedMb ? (
					<p className="mt-1 text-xs/4 text-muted-foreground">
						{t("settings.game.memory.hint", {
							total: formatMemory(totalMb),
							recommended: formatMemory(recommendedMb),
						})}
					</p>
				) : null
			}
		>
			<MemoryField
				compact
				valueMb={memory?.maxMb ?? 2048}
				totalMb={memory ? totalMb : null}
				labelledBy="settings-memory"
				hint=""
				onCommit={(mb) =>
					void updateSettings({
						defaultMemory: { minMb: Math.min(memory?.minMb ?? 512, mb), maxMb: mb },
					})
				}
			/>
		</SettingsItem>
	);
}

export function WindowBrandingRow() {
	const { t } = useTranslation();
	return (
		<SettingSwitchRow
			id="settings-window-branding"
			setting="gameWindowBranding"
			title={t("settings.game.windowBranding.title")}
			description={t("settings.game.windowBranding.description")}
		/>
	);
}

function useDiscordRows() {
	const settings = useGameSettings().settings;
	const { discord, checking } = useDiscordStatus();
	const value = settings.value;
	const unavailable = discord.status === "ready" && !discord.value.configured;
	const ready =
		settings.status === "ready" && value !== null && discord.status !== "loading" && !unavailable;
	const presence = value?.discordPresence ?? true;
	const showInstance = value?.discordShowInstance ?? true;
	const notRunning =
		!checking &&
		discord.status === "ready" &&
		discord.value.configured &&
		!discord.value.connected &&
		presence;
	return { unavailable, ready, presence, showInstance, notRunning };
}

function StatusNote({ children }: { children: ReactNode }) {
	return (
		<p className="mt-1 flex items-center gap-1.5 text-xs/4 text-muted-foreground">
			<Info className="size-3.5 shrink-0" />
			{children}
		</p>
	);
}

export function DiscordPresenceRow() {
	const { t } = useTranslation();
	const { unavailable, ready, presence, notRunning } = useDiscordRows();
	useEffect(() => initGameSettings(), []);
	return (
		<SettingsItem
			htmlFor="discord-presence"
			title={t("settings.discord.presence.title")}
			description={t("settings.discord.presence.description")}
			note={
				unavailable ? (
					<StatusNote>{t("settings.discord.unavailable")}</StatusNote>
				) : notRunning ? (
					<StatusNote>{t("settings.discord.notRunning")}</StatusNote>
				) : null
			}
		>
			<Switch
				id="discord-presence"
				checked={ready && presence}
				disabled={!ready}
				onCheckedChange={(checked) => void saveDiscord({ discordPresence: checked })}
			/>
		</SettingsItem>
	);
}

export function DiscordShowInstanceRow() {
	const { t } = useTranslation();
	const { ready, presence, showInstance } = useDiscordRows();
	return (
		<SettingsItem
			htmlFor="discord-show-instance"
			title={t("settings.discord.showInstance.title")}
			description={t("settings.discord.showInstance.description")}
		>
			<Switch
				id="discord-show-instance"
				checked={ready && presence && showInstance}
				disabled={!ready || !presence}
				onCheckedChange={(checked) => void saveDiscord({ discordShowInstance: checked })}
			/>
		</SettingsItem>
	);
}

export function GameSection({ headingId }: { headingId: string }) {
	const { t } = useTranslation();
	useEffect(() => initGameSettings(), []);
	return (
		<SettingsSectionView
			id={headingId}
			title={t("settings.sections.game.title")}
			description={t("settings.sections.game.description")}
		>
			<SettingsLoadError />
			<SettingsRows>
				<MemoryRow />
				<WindowBrandingRow />
			</SettingsRows>
			<SettingsGroup title={t("settings.discord.title")}>
				<DiscordPresenceRow />
				<DiscordShowInstanceRow />
			</SettingsGroup>
		</SettingsSectionView>
	);
}
