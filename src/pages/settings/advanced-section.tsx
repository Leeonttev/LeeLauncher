import { FolderOpen, OctagonX } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { FolderKind } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { initGameSettings, openAppFolder, useGameSettings } from "@/lib/game-settings";
import { SettingsItem, SettingsRows, SettingsSectionView } from "@/pages/settings/setting-row";

function OpenButton({ kind, label }: { kind: FolderKind; label: string }) {
	const { t } = useTranslation();
	return (
		<Button
			variant="outline"
			size="sm"
			aria-label={`${t("common.open")}: ${label}`}
			onClick={() => void openAppFolder(kind)}
		>
			<FolderOpen />
			{t("common.open")}
		</Button>
	);
}

export function DataFolderRow() {
	const { t } = useTranslation();
	const paths = useGameSettings().paths;
	const title = t("settings.advanced.data.title");

	useEffect(() => initGameSettings(), []);

	return (
		<SettingsItem
			title={title}
			description={t("settings.advanced.data.description")}
			note={
				paths.value ? (
					<p
						title={paths.value.data}
						className="mt-1 truncate font-mono text-xs/4 text-muted-foreground select-text"
					>
						{paths.value.data}
					</p>
				) : paths.status === "error" && paths.error ? (
					<p className="mt-1 flex items-start gap-1.5 text-xs/4 text-destructive">
						<OctagonX className="size-3.5 shrink-0" />
						<span className="min-w-0">{errorText(paths.error)}</span>
					</p>
				) : (
					<Skeleton className="mt-1 h-4 w-72" />
				)
			}
		>
			<OpenButton kind="data" label={title} />
		</SettingsItem>
	);
}

export function FolderRow({ kind }: { kind: "logs" | "instances" | "java" }) {
	const { t } = useTranslation();
	const title = t(`settings.advanced.${kind}.title`);
	return (
		<SettingsItem title={title} description={t(`settings.advanced.${kind}.description`)}>
			<OpenButton kind={kind} label={title} />
		</SettingsItem>
	);
}

export function AdvancedSection({ headingId }: { headingId: string }) {
	const { t } = useTranslation();
	return (
		<SettingsSectionView
			id={headingId}
			title={t("settings.sections.advanced.title")}
			description={t("settings.sections.advanced.description")}
		>
			<SettingsRows>
				<DataFolderRow />
				<FolderRow kind="logs" />
				<FolderRow kind="instances" />
				<FolderRow kind="java" />
			</SettingsRows>
		</SettingsSectionView>
	);
}
