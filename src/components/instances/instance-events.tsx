import {
	ChevronsUpDown,
	ExternalLink,
	FileArchive,
	FolderOpen,
	Hand,
	OctagonX,
	RefreshCw,
	Settings,
	ShieldAlert,
	TriangleAlert,
	Unlink,
	Wrench,
	X,
	type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { LogBox, ResultHeader } from "@/components/dialog-parts";
import { ModpackMenu } from "@/components/instances/modpack-menu";
import { SessionRow } from "@/components/sessions/session-row";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance, ModpackLink } from "@/lib/api";
import { openProject } from "@/lib/catalog";
import { bytesParts, cancelDownload, downloadStage, useDownloads } from "@/lib/downloads";
import { errorText, isPendingLost, isVersionMismatch, type AppError } from "@/lib/errors";
import { formatAgo, formatNumber, formatPercent } from "@/lib/format";
import { openAppFolder, useGameSettings } from "@/lib/game-settings";
import { setInstanceTab } from "@/lib/instance-page";
import {
	archiveText,
	chooseArchive,
	copiesOf,
	focusJavaSetting,
	installErrorText,
	installInstance,
	isDiskProblem,
	openInstanceDialog,
	progressValue,
	stageText,
	statusOf,
	unfinishedWork,
	useInstances,
} from "@/lib/instances";
import { openManualDialog } from "@/lib/manual";
import {
	catalogLink,
	openUnlinkModpack,
	openUpdateModpack,
	updateModpackFromFile,
	useModpackCheck,
} from "@/lib/modpacks";
import { dismissFontVuln, openFontVulnInfo } from "@/lib/security";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

const hint = "text-[13px]/[18px] text-muted-foreground";

function EventTitle({
	icon: Icon,
	tone,
	action,
	title,
	children,
}: {
	icon?: LucideIcon;
	tone?: string;
	action?: ReactNode;
	title?: string;
	children: ReactNode;
}) {
	return (
		<div className="flex min-h-5 items-start gap-2">
			{Icon && <Icon className={cn("mt-0.5 shrink-0", tone)} />}
			<h2 className="min-w-0 flex-1 text-sm/5 font-semibold [overflow-wrap:anywhere]" title={title}>
				{children}
			</h2>
			{action}
		</div>
	);
}

/** Кнопки одна под другой: в узкой колонке ряд не помещается. */
function Buttons({ children }: { children: ReactNode }) {
	return <div className="mt-3 flex flex-col gap-1.5 *:w-full empty:hidden">{children}</div>;
}

function Guarded({ text, children }: { text: string | null; children: ReactNode }) {
	return (
		<Tooltip open={text ? undefined : false}>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent className="max-w-72">{text}</TooltipContent>
		</Tooltip>
	);
}

const locked = "aria-disabled:cursor-default aria-disabled:opacity-45";

export function PlayingEvent({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const copies = copiesOf(instance.id, useInstances());
	return (
		<>
			<EventTitle
				action={
					copies.length > 1 && (
						<Button
							variant="ghost"
							size="xs"
							className="-my-1 -mr-1.5 px-1.5 font-normal"
							onClick={(e) =>
								openInstanceDialog("stop", instance.id, { returnFocus: e.currentTarget })
							}
						>
							{t("sessions.stopAll")}
						</Button>
					)
				}
			>
				{t("sessions.title")}
			</EventTitle>
			<div className="mt-1.5">
				{copies.map((copy) => (
					<SessionRow key={copy.key} instance={instance} copy={copy} size="own" />
				))}
			</div>
		</>
	);
}

/** Установка, запуск или обновление модпака. */
export function ProgressEvent({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const store = useInstances();
	const download = useDownloads().items.find(
		(d) =>
			d.instanceId === instance.id &&
			(d.kind === "modpack" || d.kind === "instance_install") &&
			(d.state === "running" || d.state === "queued"),
	);
	const status = statusOf(instance, store);
	const busy = status === "queued" || status === "installing" || status === "launching";
	const own = store.progress[instance.id];
	const queued = status === "queued" || (!busy && download?.state === "queued");
	const stage = queued
		? t("install.stage.queued")
		: download
			? downloadStage(download, instance)
			: stageText(instance, store);
	const value =
		download && download.percent !== null && !queued
			? download.percent / 100
			: progressValue(instance, store);
	const percent = value === null ? null : formatPercent(value * 100);
	const lines = download ? bytesParts(download) : [];
	if (own && own.stage !== "queued" && own.filesTotal > 0)
		lines.push(
			t("install.files", {
				current: formatNumber(own.filesDone),
				total: formatNumber(own.filesTotal),
			}),
		);
	return (
		<>
			<EventTitle
				action={
					percent && <span className="text-sm/5 text-muted-foreground tabular-nums">{percent}</span>
				}
			>
				{stage}
			</EventTitle>
			<Progress
				value={value}
				className="mt-2"
				role="progressbar"
				aria-label={t("install.progressLabel", { name: instance.name })}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={value === null ? undefined : Math.round(value * 100)}
				aria-valuetext={percent ? `${stage} · ${percent}` : stage}
			/>
			{lines.length > 0 && (
				<div className={cn("mt-2 tabular-nums", hint)}>
					{lines.map((line, i) => (
						<p key={i} className="truncate" onPointerEnter={titleIfTruncated}>
							{line}
						</p>
					))}
				</div>
			)}
			{!busy && download && (
				<Buttons>
					<Button variant="ghost" size="sm" onClick={() => void cancelDownload(download.id)}>
						<X />
						{t("instance.cancel")}
					</Button>
				</Buttons>
			)}
		</>
	);
}

export function FailedEvent({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const store = useInstances();
	const work = unfinishedWork(instance);
	const error = store.installErrors[instance.id];
	const need = store.archives[instance.id];
	const archive = need ? archiveText(instance, need) : null;
	const reason = archive
		? archive.description
		: error
			? installErrorText(error, instance)
			: work
				? t("instance.side.unfinishedHint")
				: null;
	return (
		<>
			<EventTitle
				icon={work ? TriangleAlert : OctagonX}
				tone={work ? "text-warning" : "text-destructive"}
				title={work ? t(`install.unfinished.${work}.description`) : undefined}
			>
				{archive ? archive.title : work ? t(`instance.side.unfinished.${work}`) : t("install.failed")}
			</EventTitle>
			{reason && (
				<p className={cn("mt-1 line-clamp-4", hint)} onPointerEnter={titleIfTruncated}>
					{reason}
				</p>
			)}
			{error && !archive && <ErrorHelp instance={instance} error={error} />}
		</>
	);
}

/** Кнопки, которые помогают с этой ошибкой установки, и «Подробнее». */
function ErrorHelp({ instance, error }: { instance: Instance; error: AppError }) {
	const { t } = useTranslation();
	const [details, setDetails] = useState(false);
	const stuck = isPendingLost(error) || isVersionMismatch(error);
	return (
		<>
			<Buttons>
				{(error.code === "java_not_found" || error.code === "java_invalid") && (
					<Button variant="outline" size="sm" onClick={() => focusJavaSetting(instance.id)}>
						<Settings />
						{t("install.javaSettings")}
					</Button>
				)}
				{isDiskProblem(error) && (
					<Button variant="outline" size="sm" onClick={() => void openAppFolder("data")}>
						<FolderOpen />
						{t("install.openDataFolder")}
					</Button>
				)}
				<StuckActions instance={instance} error={error} />
				{error.details && !stuck && (
					<Button variant="ghost" size="sm" onClick={() => setDetails(true)}>
						{t("common.details")}
					</Button>
				)}
			</Buttons>
			<Dialog open={details} onOpenChange={setDetails}>
				<DialogContent size={560} dismissOutside>
					<ResultHeader tone="destructive" title={t("install.failed")}>
						<p className="truncate text-sm/5 text-muted-foreground">{instance.name}</p>
					</ResultHeader>
					<DialogDescription className="-mb-2 text-foreground">
						{errorText(error)}
					</DialogDescription>
					<LogBox title={t("common.detailsTitle")} copy={error.details} className="max-h-[200px]">
						{error.details}
					</LogBox>
					<DialogFooter>
						<Button autoFocus variant="secondary" onClick={() => setDetails(false)}>
							{t("common.close")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}

/** Продолжать нечего: взять версию модпака заново, вернуть версию игры или отвязать сборку. */
function StuckActions({ instance, error }: { instance: Instance; error: AppError }) {
	const { t } = useTranslation();
	const lost = isPendingLost(error);
	if (!lost && !isVersionMismatch(error)) return null;
	return (
		<>
			{!lost ? (
				<Button variant="outline" size="sm" onClick={() => setInstanceTab(instance.id, "settings")}>
					<ChevronsUpDown />
					{t("install.changeGameVersion")}
				</Button>
			) : catalogLink(instance) ? (
				<Button
					variant="outline"
					size="sm"
					onClick={(e) =>
						openUpdateModpack(
							instance.id,
							{ kind: "version", versionId: null, pick: true },
							e.currentTarget,
						)
					}
				>
					<ChevronsUpDown />
					<span className="truncate">{t("install.chooseModpackVersion")}</span>
				</Button>
			) : (
				<Button
					variant="outline"
					size="sm"
					onClick={(e) => void updateModpackFromFile(instance.id, e.currentTarget)}
				>
					<FolderOpen />
					{t("install.archive.choose")}
				</Button>
			)}
			<Button
				variant="ghost"
				size="sm"
				onClick={(e) => openUnlinkModpack(instance.id, e.currentTarget)}
			>
				<Unlink />
				<span className="truncate">{t("modpack.menu.unlink")}</span>
			</Button>
		</>
	);
}

/** Модпак когда-то встал не до конца, но сборка запускается. */
export function SuspectedEvent({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const store = useInstances();
	const status = statusOf(instance, store);
	const playing = status === "running" || status === "launching";
	const need = store.archives[instance.id];
	const archive = need ? archiveText(instance, need) : null;
	const error = store.installErrors[instance.id];
	const mismatch = !archive && error && isVersionMismatch(error) ? error : null;
	return (
		<>
			<EventTitle
				icon={TriangleAlert}
				tone="text-warning"
				title={archive ? undefined : t("install.suspected.description")}
			>
				{archive ? archive.title : t("instance.side.suspected")}
			</EventTitle>
			<p className={cn("mt-1", hint)}>
				{archive
					? archive.description
					: mismatch
						? errorText(mismatch)
						: t("instance.side.suspectedHint")}
			</p>
			<Buttons>
				{archive && !playing ? (
					<Button variant="outline" size="sm" onClick={() => void chooseArchive(instance.id)}>
						<FileArchive />
						{t("install.archive.choose")}
					</Button>
				) : (
					<Guarded text={playing ? t("instance.settings.busyRunning") : null}>
						<Button
							variant="outline"
							size="sm"
							aria-disabled={playing || undefined}
							className={locked}
							onClick={() => {
								if (!playing) void installInstance(instance.id, "repair");
							}}
						>
							<Wrench />
							{t("instance.repair")}
						</Button>
					</Guarded>
				)}
				{mismatch && !playing && <StuckActions instance={instance} error={mismatch} />}
			</Buttons>
		</>
	);
}

export function VulnerableEvent({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const { settings } = useGameSettings();
	const guarded = settings.status === "ready" && (settings.value?.protectServerPacks ?? true);
	const full = t(guarded ? "security.fontVuln.descriptionProtected" : "security.fontVuln.description");
	return (
		<>
			<EventTitle
				icon={ShieldAlert}
				tone="text-warning"
				title={full}
				action={
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant="ghost"
								size="icon-xs"
								className="-mt-1 -mr-1.5"
								aria-label={t("security.fontVuln.dismiss")}
								onClick={() => dismissFontVuln(instance.id)}
							>
								<X />
							</Button>
						</TooltipTrigger>
						<TooltipContent>{t("security.fontVuln.dismiss")}</TooltipContent>
					</Tooltip>
				}
			>
				{t("instance.side.vulnerable")}
			</EventTitle>
			<p aria-hidden className={cn("mt-1", hint)} title={full}>
				{t("instance.side.vulnerableHint")}
			</p>
			<p className="sr-only">{full}</p>
			<Buttons>
				<Button variant="outline" size="sm" onClick={openFontVulnInfo}>
					<ExternalLink />
					{t("common.details")}
				</Button>
			</Buttons>
		</>
	);
}

export function ManualEvent({ instance, count }: { instance: Instance; count: number }) {
	const { t } = useTranslation();
	return (
		<>
			<EventTitle icon={Hand} tone="text-warning">
				{t("instance.side.manual", { count })}
			</EventTitle>
			<Buttons>
				<Button
					variant="outline"
					size="sm"
					onClick={(e) => void openManualDialog(instance.id, undefined, e.currentTarget)}
				>
					<ExternalLink />
					{t("manual.strip.action")}
				</Button>
			</Buttons>
		</>
	);
}

/** Название модпака: открывает его страницу, Shift+F10 — меню. */
function ModpackTitle({
	instance,
	link,
	onMenu,
}: {
	instance: Instance;
	link: ModpackLink;
	onMenu: () => void;
}) {
	const catalog = catalogLink(instance);
	if (!catalog)
		return (
			<span className="block truncate text-sm/5 font-semibold" onPointerEnter={titleIfTruncated}>
				{link.title}
			</span>
		);
	return (
		<button
			type="button"
			className="block max-w-full truncate rounded-sm text-left text-sm/5 font-semibold hover:underline hover:underline-offset-4 focus-visible:-outline-offset-2"
			aria-keyshortcuts="Shift+F10"
			onPointerEnter={titleIfTruncated}
			onClick={() => openProject({ source: catalog.source, id: catalog.projectId }, "modpack")}
			onKeyDown={(event) => {
				if (event.key !== "F10" || !event.shiftKey) return;
				event.preventDefault();
				onMenu();
			}}
		>
			{link.title}
		</button>
	);
}

export function ModpackUpdateEvent({
	instance,
	link,
	latest,
	disabled,
}: {
	instance: Instance;
	link: ModpackLink;
	latest: { id: string; number: string; publishedAt: number };
	disabled: boolean;
}) {
	const { t } = useTranslation();
	const [menu, setMenu] = useState(false);
	return (
		<>
			<div className="flex items-center gap-2.5">
				<ProjectIcon url={link.iconUrl} type="modpack" size={32} />
				<div className="min-w-0 flex-1">
					<ModpackTitle instance={instance} link={link} onMenu={() => setMenu(true)} />
					<p
						className={cn("truncate", hint)}
						title={t("modpack.strip.released", {
							version: latest.number,
							when: formatAgo(latest.publishedAt),
						})}
					>
						{link.versionNumber} → <span className="text-primary-text">{latest.number}</span>
					</p>
				</div>
				<span className="-mr-1.5 shrink-0">
					<ModpackMenu instance={instance} link={link} open={menu} onOpenChange={setMenu} />
				</span>
			</div>
			<Buttons>
				<Guarded text={disabled ? t("modpack.strip.gameRunning") : null}>
					<Button
						variant="outline"
						size="sm"
						aria-disabled={disabled || undefined}
						className={locked}
						onClick={(e) => {
							if (!disabled)
								openUpdateModpack(
									instance.id,
									{ kind: "version", versionId: latest.id, pick: false },
									e.currentTarget,
								);
						}}
					>
						<RefreshCw />
						<span className="truncate">
							{t("modpack.strip.updateTo", { version: latest.number })}
						</span>
					</Button>
				</Guarded>
			</Buttons>
		</>
	);
}

/** Обновлять нечего: из какого модпака сборка и меню. */
export function ModpackRow({ instance, link }: { instance: Instance; link: ModpackLink }) {
	const { t } = useTranslation();
	const check = useModpackCheck(instance.id);
	const [menu, setMenu] = useState(false);
	const failed = check?.status === "error";
	const checkedAt = check?.checkedAt ?? check?.result?.checkedAt;
	const line =
		check?.status === "checking"
			? t("modpack.strip.checking")
			: failed
				? t("modpack.strip.checkFailed")
				: [t("modpack.strip.label"), link.versionNumber].filter(Boolean).join(" · ");
	const title = failed
		? check?.error
			? errorText(check.error)
			: undefined
		: !catalogLink(instance)
			? t("modpack.strip.hintFile")
			: checkedAt
				? t("modpack.strip.latest", { when: formatAgo(checkedAt) })
				: undefined;
	return (
		<div className="flex h-10 items-center gap-2.5">
			<ProjectIcon url={link.iconUrl} type="modpack" size={32} />
			<div className="min-w-0 flex-1">
				<ModpackTitle instance={instance} link={link} onMenu={() => setMenu(true)} />
				<p className={cn("truncate", hint)} title={title}>
					{line}
				</p>
			</div>
			<span className="-mr-1.5 shrink-0">
				<ModpackMenu instance={instance} link={link} open={menu} onOpenChange={setMenu} />
			</span>
		</div>
	);
}
