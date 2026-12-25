import { FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { errorText } from "@/lib/errors";
import { openAppFolder, useGameSettings } from "@/lib/game-settings";
import { FOLDERS, type Folder } from "@/pages/settings/folders";
import { SettingsItem } from "@/pages/settings/setting-row";

/** У папки данных — её путь в подсказке; не прочитался — причина. */
function useFolderHint(kind: Folder) {
	useTranslation();
	const paths = useGameSettings().paths;
	if (kind !== "data") return null;
	return paths.value?.data ?? (paths.error ? errorText(paths.error) : null);
}

function FolderButton({ kind, wide = false }: { kind: Folder; wide?: boolean }) {
	const { t } = useTranslation();
	const hint = useFolderHint(kind);
	const name = t(`settings.folders.${kind}`);
	return (
		<Tooltip open={hint ? undefined : false}>
			<TooltipTrigger asChild>
				<Button
					variant="outline"
					aria-label={`${t("common.open")}: ${name}`}
					className={wide ? "min-w-0 justify-start px-3" : undefined}
					onClick={() => void openAppFolder(kind)}
				>
					<FolderOpen />
					<span className="truncate">{wide ? name : t("common.open")}</span>
				</Button>
			</TooltipTrigger>
			<TooltipContent className="max-w-90 [overflow-wrap:anywhere]">{hint}</TooltipContent>
		</Tooltip>
	);
}

export function FolderRow({ kind }: { kind: Folder }) {
	const { t } = useTranslation();
	return (
		<SettingsItem
			low
			title={t(`settings.folders.${kind}`)}
			description={t(`settings.folders.${kind}Hint`)}
		>
			{() => <FolderButton kind={kind} />}
		</SettingsItem>
	);
}

export function FolderButtons() {
	return (
		<div className="grid grid-cols-2 gap-2 pt-1 pb-1">
			{FOLDERS.map((kind) => (
				<FolderButton key={kind} kind={kind} wide />
			))}
		</div>
	);
}
