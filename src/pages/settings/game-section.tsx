import { OctagonX, RotateCcw } from "lucide-react";
import { useContext, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MemoryField } from "@/components/instances/memory-field";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { Settings } from "@/lib/api";
import { formatMemory } from "@/lib/format";
import { defaultMemory, reloadSettings, updateSettings, useGameSettings } from "@/lib/game-settings";
import { cn } from "@/lib/utils";
import { saveDiscord, useDiscordStatus } from "@/pages/settings/discord-status";
import { SettingsItem } from "@/pages/settings/setting-row";
import { SettingsViewContext } from "@/pages/settings/settings-view";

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
	offStatus,
}: {
	id: string;
	setting: BooleanSetting;
	title: string;
	description: string;
	details?: string;
	/** Вторая строка, пока выключено. */
	offStatus?: ReactNode;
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
			status={ready && !checked ? offStatus : undefined}
		>
			{(describedBy) => (
				<Switch
					id={id}
					aria-describedby={describedBy}
					checked={checked}
					disabled={!ready}
					onCheckedChange={(next) => {
						if (saving) return;
						setSaving(true);
						void updateSettings({ [setting]: next }).finally(() => setSaving(false));
					}}
				/>
			)}
		</SettingsItem>
	);
}

export function SettingsLoadError() {
	const { t } = useTranslation();
	return (
		<div role="alert" className="flex min-h-13 items-center gap-2">
			<OctagonX className="shrink-0 text-destructive" />
			<span className="min-w-0 flex-1 text-sm/5">{t("settings.game.loadFailed")}</span>
			<Button variant="outline" size="sm" onClick={reloadSettings}>
				<RotateCcw />
				{t("common.retry")}
			</Button>
		</div>
	);
}

export function MemoryRow() {
	const { t } = useTranslation();
	const { roomy } = useContext(SettingsViewContext);
	const game = useGameSettings();
	const memory = defaultMemory(game);
	const loaded =
		game.settings.status === "ready" && game.memory.status !== "loading" && game.memory.status !== "idle";
	const totalMb = loaded ? (game.memory.value?.totalMb ?? 0) : null;
	const recommendedMb = game.memory.value?.recommendedMaxMb ?? 0;
	const total = totalMb ? formatMemory(totalMb) : null;

	return (
		<SettingsItem
			titleId="settings-memory"
			title={t("settings.game.memory.title")}
			description={
				total && recommendedMb
					? t("settings.game.memory.description", {
							total,
							recommended: formatMemory(recommendedMb),
						})
					: t("settings.game.memory.descriptionShort")
			}
			status={!roomy && total ? t("settings.game.memory.total", { total }) : undefined}
			fluid
			wrap
		>
			{() => (
				<div className={cn("py-1", roomy && "w-83")}>
					<MemoryField
						fluid
						valueMb={memory?.maxMb ?? 2048}
						totalMb={memory ? totalMb : null}
						labelledBy="settings-memory"
						onCommit={(mb) =>
							updateSettings({
								defaultMemory: { minMb: Math.min(memory?.minMb ?? 512, mb), maxMb: mb },
							})
						}
					/>
				</div>
			)}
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

export function DiscordPresenceRow() {
	const { t } = useTranslation();
	const { unavailable, ready, presence, notRunning } = useDiscordRows();
	return (
		<SettingsItem
			htmlFor="discord-presence"
			title={t("settings.discord.presence.title")}
			description={t("settings.discord.presence.description")}
			status={
				unavailable
					? t("settings.discord.unavailable")
					: notRunning
						? t("settings.discord.notRunning")
						: undefined
			}
		>
			{(describedBy) => (
				<Switch
					id="discord-presence"
					aria-describedby={describedBy}
					checked={ready && presence}
					disabled={!ready}
					onCheckedChange={(checked) => void saveDiscord({ discordPresence: checked })}
				/>
			)}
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
			{(describedBy) => (
				<Switch
					id="discord-show-instance"
					aria-describedby={describedBy}
					checked={ready && presence && showInstance}
					disabled={!ready || !presence}
					onCheckedChange={(checked) => void saveDiscord({ discordShowInstance: checked })}
				/>
			)}
		</SettingsItem>
	);
}
