import { ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { initGameSettings, useGameSettings } from "@/lib/game-settings";
import { cn } from "@/lib/utils";
import { SettingSwitchRow, SettingsLoadError } from "@/pages/settings/game-section";
import { SettingsRows, SettingsSectionView } from "@/pages/settings/setting-row";

function OffNote() {
	const { t } = useTranslation();
	return (
		<p className="mt-1 flex items-center gap-1.5 text-xs/4 text-warning">
			<TriangleAlert className="size-3.5 shrink-0" />
			{t("settings.security.off")}
		</p>
	);
}

const offNote = (checked: boolean) => (checked ? null : <OffNote />);

export function Java4ShellRow() {
	const { t } = useTranslation();
	return (
		<SettingSwitchRow
			id="settings-java4shell"
			setting="java4shellMitigation"
			title={t("settings.game.java4shell.title")}
			description={t("settings.game.java4shell.description")}
			details={t("settings.game.java4shell.details")}
			note={offNote}
		/>
	);
}

export function ProtectPacksRow() {
	const { t } = useTranslation();
	return (
		<SettingSwitchRow
			id="settings-protect-packs"
			setting="protectServerPacks"
			title={t("settings.game.protectPacks.title")}
			description={t("settings.game.protectPacks.description")}
			details={t("settings.game.protectPacks.details")}
			note={offNote}
		/>
	);
}

function Summary() {
	const { t } = useTranslation();
	const settings = useGameSettings().settings;
	if (settings.status === "error") return null;
	const value = settings.value;
	if (!value)
		return (
			<div className="mt-5 flex items-center gap-3">
				<Skeleton className="size-10 rounded-lg" />
				<div className="space-y-1.5">
					<Skeleton className="h-4 w-44" />
					<Skeleton className="h-3.5 w-64" />
				</div>
			</div>
		);
	const off = [value.java4shellMitigation, value.protectServerPacks ?? true].filter((on) => !on).length;
	const Icon = off ? ShieldAlert : ShieldCheck;
	return (
		<div className="mt-5 flex items-center gap-3">
			<span
				className={cn(
					"flex size-10 shrink-0 items-center justify-center rounded-lg",
					off ? "bg-warning/14 text-warning" : "bg-success/12 text-success",
				)}
			>
				<Icon className="size-5" />
			</span>
			<div className="min-w-0">
				<p className="text-sm/5 font-medium">
					{off === 0
						? t("settings.security.allOn")
						: off === 1
							? t("settings.security.oneOff")
							: t("settings.security.allOff")}
				</p>
				<p className="text-[13px]/[18px] text-muted-foreground">
					{off ? t("settings.security.offHint") : t("settings.security.allOnHint")}
				</p>
			</div>
		</div>
	);
}

export function SecuritySection({ headingId }: { headingId: string }) {
	const { t } = useTranslation();
	useEffect(() => initGameSettings(), []);
	return (
		<SettingsSectionView
			id={headingId}
			title={t("settings.sections.security.title")}
			description={t("settings.sections.security.description")}
		>
			<SettingsLoadError />
			<Summary />
			<SettingsRows className="mt-5">
				<Java4ShellRow />
				<ProtectPacksRow />
			</SettingsRows>
		</SettingsSectionView>
	);
}
