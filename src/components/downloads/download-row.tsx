import {
	Boxes,
	Coffee,
	FileArchive,
	FileX,
	FolderOpen,
	LoaderCircle,
	OctagonX,
	RotateCcw,
	TriangleAlert,
	X,
} from "lucide-react";
import { useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { InstanceThumb } from "@/components/instances/instance-cover";
import { linkFocusRing, stretchedLink } from "@/components/instances/instance-link";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Download, Instance } from "@/lib/api";
import { coverArt } from "@/lib/covers";
import {
	bytesLine,
	cancelDownload,
	dismissDownload,
	downloadStage,
	retryDownload,
	setDownloadsOpen,
} from "@/lib/downloads";
import { errorText, toAppError } from "@/lib/errors";
import { exportErrorText, retryExport, revealDownload } from "@/lib/export";
import { formatAgo } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { showRetryError } from "@/lib/instances";
import { openInstancePage } from "@/lib/instance-page";
import { isSourceEnabled } from "@/lib/catalog";
import { versionLabel } from "@/lib/loaders";
import { openManualDialog } from "@/lib/manual";
import { openFailedFiles } from "@/lib/modpacks";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { ariaDeleteKey, isDeleteKey } from "@/lib/platform";

export type DownloadRowKind = "active" | "queued" | "done";

type DownloadRowProps = {
	download: Download;
	kind: DownloadRowKind;
	instance: Instance | null;
	now: number;
};

export function DownloadRow({ download, kind, instance, now }: DownloadRowProps) {
	const { t } = useTranslation();
	const content = download.kind === "content" ? download.content : undefined;
	const exported = download.kind === "export";
	const title = content
		? contentTitle(download)
		: exported && download.title
			? download.title
			: instance
				? instance.name
				: download.kind === "java"
					? t("downloads.java", { major: download.javaMajor ?? "" })
					: (download.title ?? t("downloads.instanceFallback"));
	const failed = download.state === "failed";
	const revealable = exported && kind === "done" && !failed && Boolean(download.outputPath);
	const partial = !failed && kind === "done" ? (download.warnings?.failed.length ?? 0) : 0;
	const unlinked = exported && !failed && kind === "done" && Boolean(download.warnings?.unlinked);
	const manual =
		!failed && kind === "done"
			? (download.warnings?.manual ?? []).filter((file) => isSourceEnabled(file.source)).length
			: 0;
	const [retrying, setRetrying] = useState(false);

	const retry = () => {
		if (retrying) return;
		setRetrying(true);
		const request = exported
			? retryExport(download.id, download.instanceId)
			: download.kind === "modpack" || download.kind === "import"
				? retryDownload(download.id, (err) => showRetryError(download.id, download.instanceId, err))
				: retryDownload(download.id);
		void request.finally(() => setRetrying(false));
	};

	const rowAction = () => {
		if (kind === "done") void dismissDownload(download.id);
		else void cancelDownload(download.id);
	};
	const actionLabel =
		kind === "active"
			? t("downloads.cancel")
			: kind === "queued"
				? t("downloads.unqueue")
				: t("downloads.dismiss");

	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (!isDeleteKey(event)) return;
		event.preventDefault();
		rowAction();
	};

	const heading = instance ? (
		<button
			type="button"
			data-link
			aria-keyshortcuts={ariaDeleteKey}
			className={cn("block max-w-full truncate text-sm/5 font-medium", stretchedLink)}
			onClick={() => {
				setDownloadsOpen(false);
				openInstancePage(
					instance.id,
					["content", "modpack", "import"].includes(download.kind) ? "content" : undefined,
				);
			}}
			onKeyDown={onKeyDown}
		>
			{title}
		</button>
	) : (
		<p className="truncate text-sm/5 font-medium">{title}</p>
	);

	const notes = partial > 0 || unlinked || manual > 0;
	const quietClose = kind === "done" && !failed && !notes;
	const close = (
		<RowIconButton
			label={actionLabel}
			icon={<X />}
			onClick={rowAction}
			className={
				quietClose
					? "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
					: undefined
			}
		/>
	);
	const reveal = revealable && (
		<RowIconButton
			label={t("export.reveal")}
			icon={<FolderOpen />}
			onClick={() => void revealDownload(download.id)}
		/>
	);
	const showFailedFiles = () => afterClose(() => openFailedFiles(download.id));

	return (
		<div
			className={cn(
				"group/row relative flex min-h-13 gap-3 rounded-lg py-2 pr-1 pl-2.5",
				kind === "active" ? "items-start" : "items-center",
				instance && "hover:bg-(--row-hover)",
				instance && linkFocusRing,
				instance && "has-[button[data-link]:focus-visible]:-outline-offset-2",
			)}
		>
			<RowIcon download={download} instance={instance} />
			{kind === "active" ? (
				<>
					<ActiveDetails download={download} instance={instance} title={title} heading={heading} />
					{close}
				</>
			) : (
				<>
					<div className="min-w-0 flex-1">
						{heading}
						{kind === "queued" ? (
							<p className="truncate text-[13px]/[18px] text-muted-foreground">
								{download.kind === "instance_install" && instance
									? versionLabel(instance)
									: t("downloads.queued")}
							</p>
						) : failed ? (
							<Note tone="error">
								{(exported ? exportErrorText : errorText)(download.error ?? toAppError(null))}
							</Note>
						) : notes ? (
							<>
								{manual > 0 && <Note>{t("downloads.manual", { count: manual })}</Note>}
								{partial > 0 && (
									<Note>
										{t(exported ? "export.download.partial" : "downloads.partial", {
											count: partial,
										})}
									</Note>
								)}
								{unlinked && (
									<Note>
										{t(
											partial > 0
												? "export.download.unlinkedToo"
												: "export.download.unlinked",
										)}
									</Note>
								)}
							</>
						) : (
							<p
								className="truncate text-[13px]/[18px] text-muted-foreground"
								onPointerEnter={titleIfTruncated}
							>
								{doneText(download, instance, now)}
							</p>
						)}
					</div>
					<div className="flex shrink-0 items-center gap-1">
						{failed ? (
							<RowButton aria-disabled={retrying || undefined} onClick={retry}>
								{retrying ? <LoaderCircle className="animate-spin" /> : <RotateCcw />}
								{t("downloads.retry")}
							</RowButton>
						) : manual > 0 && download.instanceId ? (
							<RowButton
								onClick={() => {
									const id = download.instanceId;
									if (id) afterClose(() => void openManualDialog(id, undefined, null));
								}}
							>
								{t("downloads.manualAction")}
							</RowButton>
						) : (
							partial > 0 && (
								<RowButton onClick={showFailedFiles}>{t("common.details")}</RowButton>
							)
						)}
						{manual > 0 && partial > 0 && (
							<RowIconButton
								label={t("common.details")}
								icon={<FileX />}
								onClick={showFailedFiles}
							/>
						)}
						{/* У готового экспорта крестик скрыт: папка стоит с краю, а не перед пустым местом. */}
						{quietClose ? (
							<>
								{close}
								{reveal}
							</>
						) : (
							<>
								{reveal}
								{close}
							</>
						)}
					</div>
				</>
			)}
		</div>
	);
}

/** Сначала закрыть панель, иначе она и окно спорят за фокус. */
function afterClose(action: () => void) {
	setDownloadsOpen(false);
	requestAnimationFrame(action);
}

function doneText(download: Download, instance: Instance | null, now: number): string {
	const when = formatAgo(download.finishedAt ?? now, now);
	if (download.kind === "content" && instance)
		return i18n.t("downloads.contentDone", { name: instance.name, when });
	if (download.kind === "java" || download.kind === "content")
		return i18n.t("downloads.javaInstalled", { when });
	if (download.kind === "export") return i18n.t("export.download.saved", { when });
	if (download.kind === "modpack" && download.mode === "update")
		return i18n.t("modpack.result.updated", { when });
	return i18n.t("downloads.installed", { when });
}

function Note({ tone = "warning", children }: { tone?: "error" | "warning"; children: string }) {
	const Icon = tone === "error" ? OctagonX : TriangleAlert;
	return (
		<p
			className={cn(
				"flex items-start gap-1.5 text-[13px]/[18px]",
				tone === "error" ? "text-destructive" : "text-warning",
			)}
		>
			<Icon className="mt-0.5 size-3.5 shrink-0" />
			<span className="line-clamp-2" onPointerEnter={titleIfTruncated}>
				{children}
			</span>
		</p>
	);
}

function RowButton({ className, ...props }: ComponentProps<typeof Button>) {
	return <Button variant="outline" size="sm" className={cn("relative z-10", className)} {...props} />;
}

const TILE = "flex size-9 shrink-0 items-center justify-center rounded-lg bg-control text-foreground";

/** Картинка 36 во всех строках. */
function RowIcon({ download, instance }: { download: Download; instance: Instance | null }) {
	if (download.kind === "content") {
		return (
			<ProjectIcon url={download.content?.iconUrl ?? null} type="mod" size={40} className="size-9" />
		);
	}
	if (download.kind === "modpack") {
		return <ProjectIcon url={download.iconUrl ?? null} type="modpack" size={40} className="size-9" />;
	}
	if (download.kind !== "export" && instance) {
		return <InstanceThumb art={coverArt(instance)} size={40} className="size-9" />;
	}
	return (
		<span aria-hidden className={TILE}>
			{download.kind === "export" ? <FileArchive /> : download.kind === "java" ? <Coffee /> : <Boxes />}
		</span>
	);
}

function contentTitle(download: Download): string {
	const content = download.content;
	const title = content?.projectTitle ?? i18n.t("downloads.contentUpdate");
	return content?.extraCount ? i18n.t("downloads.content", { title, count: content.extraCount }) : title;
}

function RowIconButton({
	label,
	icon,
	onClick,
	className,
}: {
	label: string;
	icon: ReactNode;
	onClick: () => void;
	className?: string;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={label}
					className={cn("relative z-10", className)}
					onClick={onClick}
				>
					{icon}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

/** У контента видно, в какую сборку он ставится. */
function stageText(download: Download, instance: Instance | null): string {
	const stage = downloadStage(download, instance);
	if (download.kind !== "content" || !instance) return stage;
	return download.filesTotal
		? i18n.t("downloads.contentFiles", {
				name: instance.name,
				done: download.filesDone ?? 0,
				total: download.filesTotal,
			})
		: i18n.t("downloads.contentDone", { name: instance.name, when: stage });
}

function ActiveDetails({
	download,
	instance,
	title,
	heading,
}: {
	download: Download;
	instance: Instance | null;
	title: string;
	heading: ReactNode;
}) {
	const stage = stageText(download, instance);
	const percent = download.percent === null ? null : Math.round(download.percent);
	const bytes = bytesLine(download);
	return (
		<div className="min-w-0 flex-1 pr-2">
			<div className="flex items-center gap-3">
				<div className="min-w-0 flex-1">{heading}</div>
				{percent !== null && (
					<span className="shrink-0 text-sm/5 font-semibold tabular-nums">{percent}%</span>
				)}
			</div>
			<Progress
				value={percent === null ? null : percent / 100}
				role="progressbar"
				aria-label={title}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent ?? undefined}
				aria-valuetext={percent === null ? stage : `${stage} · ${percent}%`}
				className="my-1.5 h-2"
			/>
			<p
				className="truncate text-[13px]/[18px] text-muted-foreground"
				onPointerEnter={titleIfTruncated}
			>
				{stage}
			</p>
			{bytes && <p className="truncate text-[13px]/[18px] text-muted-foreground">{bytes}</p>}
		</div>
	);
}
