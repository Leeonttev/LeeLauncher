import { LoaderCircle, RefreshCw } from "lucide-react";
import { useContext, useId } from "react";
import { useTranslation } from "react-i18next";
import { JavaSelect } from "@/components/instances/java-select";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDownloads } from "@/lib/downloads";
import {
	javaMissing,
	rescanJava,
	settingsJavaFieldId,
	updateJava,
	updateSettings,
	useGameSettings,
	type JavaMajor,
} from "@/lib/game-settings";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { Highlight } from "@/pages/settings/setting-row";
import { SettingsViewContext } from "@/pages/settings/settings-view";

/** Одна версия Java: подпись · список · обновление. */
export function JavaRow({ major }: { major: JavaMajor }) {
	const { t } = useTranslation();
	const { roomy, narrow } = useContext(SettingsViewContext);
	const statusId = useId();
	const game = useGameSettings();
	const installs = game.java.value ?? [];
	const settings = game.settings;
	// Пока ищут снова, прежний список остаётся на месте.
	const loading =
		(!game.java.value && game.java.status !== "error") ||
		(!settings.value && settings.status !== "error");
	const path = settings.value?.javaPaths[String(major)] ?? null;
	const label = `Java ${major}`;

	const updating = useDownloads().items.some(
		(task) =>
			task.kind === "java" &&
			task.javaMajor === major &&
			(task.state === "queued" || task.state === "running"),
	);

	const managed = installs.find((java) => java.managed && java.major === major);
	const found = path ? installs.find((java) => java.path === path) : undefined;
	const missing = javaMissing(game, major);
	const status = missing
		? t("settings.game.java.missingHint")
		: found || (path && game.javaChecks[path] === "ok")
			? t("settings.game.java.statusFound")
			: path
				? t("instance.settings.java.customPath")
				: managed
					? t("settings.game.java.statusManaged")
					: t("settings.game.java.statusPending");
	const update = installs.find((java) => java.managed && java.major === major && java.updateAvailable);
	const updateVersion = update?.updateAvailable;
	const auto = managed
		? t(narrow ? "settings.game.java.autoShort" : "settings.game.java.autoVersion", {
				version: managed.version,
			})
		: t("settings.game.java.auto");
	const updateLabel = updateVersion
		? updating
			? t("settings.game.java.updatingTo", { version: updateVersion })
			: t("settings.game.java.updateTo", { major, version: updateVersion })
		: "";

	return (
		<div
			className={cn(
				"flex items-center",
				roomy ? "min-h-14 gap-4" : "min-h-13 gap-3 max-[1100px]:gap-2",
			)}
		>
			<div className={cn("shrink-0", roomy ? "w-50" : narrow ? "w-31" : "w-35")}>
				<h3 className="text-sm/5 font-medium">
					<Highlight text={label} />
				</h3>
				<p
					className={cn(
						"truncate text-[13px]/[18px]",
						missing
							? "text-destructive"
							: updating && updateVersion
								? "text-primary-text"
								: "text-muted-foreground",
					)}
					onPointerEnter={titleIfTruncated}
				>
					{missing ? (
						t("settings.game.java.missing")
					) : updating && updateVersion ? (
						updateLabel
					) : (
						<Highlight text={t(`settings.game.java.for${major}`)} />
					)}
				</p>
			</div>
			{loading ? (
				<Skeleton className="h-9 min-w-0 flex-1 rounded-lg" />
			) : (
				<>
					<Tooltip>
						<TooltipTrigger
							asChild
							onFocus={(event) => {
								// Список закрыли мышью: подсказка поверх поля не нужна.
								if (!event.target.matches(":focus-visible")) event.preventDefault();
							}}
						>
							<div className="min-w-0 flex-1">
								<JavaSelect
									id={settingsJavaFieldId(major)}
									value={path}
									installs={installs}
									major={major}
									autoLabel={auto}
									autoNote={t("settings.game.java.recommended")}
									ariaLabel={label}
									describedBy={statusId}
									disabled={!settings.value}
									className="w-full"
									onChange={(next) =>
										void updateSettings({ javaPaths: { [String(major)]: next } })
									}
								/>
							</div>
						</TooltipTrigger>
						<TooltipContent>{status}</TooltipContent>
					</Tooltip>
					<span id={statusId} hidden>
						{missing ? `${t("settings.game.java.missing")}. ${status}` : status}
					</span>
					{updateVersion && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="outline"
									size="icon"
									aria-disabled={updating || undefined}
									aria-label={updateLabel}
									className="text-primary-text"
									onClick={() => !updating && void updateJava(major)}
								>
									{updating ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
								</Button>
							</TooltipTrigger>
							<TooltipContent>{updateLabel}</TooltipContent>
						</Tooltip>
					)}
				</>
			)}
		</div>
	);
}

export function JavaRescan() {
	const { t } = useTranslation();
	const { status } = useGameSettings().java;
	const scanning = status === "loading" || status === "idle";
	return (
		<Button
			variant="ghost"
			size="sm"
			aria-disabled={scanning || undefined}
			className="-mr-2 px-2"
			onClick={() => !scanning && void rescanJava()}
		>
			{scanning ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
			{scanning ? t("settings.game.java.scanning") : t("settings.game.java.rescan")}
		</Button>
	);
}
