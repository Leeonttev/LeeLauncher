import { LoaderCircle, OctagonX, RefreshCw } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { JavaSelect } from "@/components/instances/java-select";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDownloads } from "@/lib/downloads";
import {
	initGameSettings,
	JAVA_MAJORS,
	rescanJava,
	settingsJavaFieldId,
	SETTINGS_JAVA_ROWS_ID,
	updateJava,
	updateSettings,
	useGameSettings,
	type JavaMajor,
} from "@/lib/game-settings";
import { cn } from "@/lib/utils";
import { SettingsLoadError } from "@/pages/settings/game-section";
import { Highlight, SettingsRows, SettingsSectionView } from "@/pages/settings/setting-row";

/** Строка одной версии Java: подпись 140 px · состояние · «Обновить» · поле 232 px. */
export function JavaRow({ major }: { major: JavaMajor }) {
	const { t } = useTranslation();
	const game = useGameSettings();
	const scanning = game.java.status === "loading" || game.java.status === "idle";
	const loading = scanning || game.settings.status !== "ready";
	const installs = game.java.value ?? [];
	const path = game.settings.value?.javaPaths[String(major)] ?? null;
	const label = `Java ${major}`;

	useEffect(() => initGameSettings(), []);

	const updating = useDownloads().items.some(
		(task) =>
			task.kind === "java" &&
			task.javaMajor === major &&
			(task.state === "queued" || task.state === "running"),
	);

	let status: string;
	let missing = false;
	if (path) {
		const found = installs.find((java) => java.path === path);
		missing = !found;
		status = found
			? t("settings.game.java.statusFound", { version: found.version })
			: t("settings.game.java.statusMissing");
	} else {
		const managed = installs.find((java) => java.managed && java.major === major);
		status = managed
			? t("settings.game.java.statusManaged", { version: managed.version })
			: t("settings.game.java.statusPending");
	}
	const update = installs.find((java) => java.managed && java.major === major && java.updateAvailable);

	return (
		<div className="flex min-h-[61px] items-center gap-4 py-3">
			<div className="w-[140px] shrink-0">
				<p className="text-sm/5 font-medium">
					<Highlight text={label} />
				</p>
				<p className="text-xs/4 text-muted-foreground">
					<Highlight text={t(`settings.game.java.for${major}`)} />
				</p>
			</div>
			{loading ? (
				<>
					<Skeleton className="h-4 flex-1" />
					<Skeleton className="h-9 w-[232px] rounded-lg" />
				</>
			) : (
				<>
					<div className="min-w-0 flex-1">
						<p
							className={cn(
								"flex items-center gap-1.5 text-[13px]/[18px]",
								missing ? "text-destructive" : "text-muted-foreground",
							)}
						>
							{missing && <OctagonX className="size-3.5 shrink-0" />}
							<span className="truncate">{status}</span>
						</p>
						{update?.updateAvailable && (
							<p className="truncate text-xs/4 text-primary-text">
								{t("settings.game.java.updateAvailable", { version: update.updateAvailable })}
							</p>
						)}
					</div>
					{update && (
						<Button
							variant="outline"
							size="sm"
							aria-disabled={updating || undefined}
							aria-label={
								updating
									? t("settings.game.java.updatingLabel", { major })
									: t("settings.game.java.updateLabel", { major })
							}
							onClick={() => !updating && void updateJava(major)}
						>
							{updating ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
							{updating ? t("settings.game.java.updating") : t("settings.game.java.update")}
						</Button>
					)}
					<JavaSelect
						id={settingsJavaFieldId(major)}
						value={path}
						installs={installs}
						major={major}
						autoLabel={t("settings.game.java.auto")}
						autoNote={t("settings.game.java.recommended")}
						ariaLabel={label}
						className="w-[232px]"
						onChange={(next) => void updateSettings({ javaPaths: { [String(major)]: next } })}
					/>
				</>
			)}
		</div>
	);
}

export function JavaSection({ headingId }: { headingId: string }) {
	const { t } = useTranslation();
	const game = useGameSettings();
	const scanning = game.java.status === "loading" || game.java.status === "idle";

	useEffect(() => initGameSettings(), []);

	return (
		<SettingsSectionView
			id={headingId}
			title={t("settings.sections.java.title")}
			description={t("settings.sections.java.description")}
			action={
				<Button
					variant="outline"
					size="sm"
					aria-disabled={scanning || undefined}
					onClick={() => !scanning && void rescanJava()}
				>
					{scanning ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
					{scanning ? t("settings.game.java.scanning") : t("settings.game.java.rescan")}
				</Button>
			}
		>
			<SettingsLoadError />
			<SettingsRows id={SETTINGS_JAVA_ROWS_ID} className="scroll-mt-4">
				{JAVA_MAJORS.map((major) => (
					<JavaRow key={major} major={major} />
				))}
			</SettingsRows>
		</SettingsSectionView>
	);
}
