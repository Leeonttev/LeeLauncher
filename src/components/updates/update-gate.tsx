import { Download, ExternalLink, Info, LoaderCircle, OctagonX, RotateCw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Spark } from "@/components/brand/identity";
import { ErrorDetails } from "@/components/error-details";
import { QuestionDialog } from "@/components/question-dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UpdateNotes } from "@/components/updates/update-notes";
import {
	WaitingCoreGame,
	WaitingGames,
	WaitingPanels,
	WaitingTasks,
} from "@/components/updates/update-waiting";
import { useUpdateNotes } from "@/hooks/use-update-notes";
import { external, type UpdateProgress } from "@/lib/api";
import { initDownloads, useDownloads } from "@/lib/downloads";
import type { AppError } from "@/lib/errors";
import { formatBytes, formatDuration, formatPercent } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { allCopies, initInstances, useInstances } from "@/lib/instances";
import { toast } from "@/lib/toast";
import {
	RELEASES_URL,
	activeTasks,
	canSkip,
	cancelTasksAndUpdate,
	skipUpdate,
	startUpdate,
	stopGames,
	useUpdates,
	type UpdatePhase,
} from "@/lib/updates";
import { cn } from "@/lib/utils";

function etaText(seconds: number) {
	if (seconds < 60) return i18n.t("update.etaSeconds", { count: Math.max(1, Math.ceil(seconds)) });
	return formatDuration(Math.ceil(seconds / 60) * 60);
}

const TITLES = {
	found: "update.title",
	downloading: "update.titleDownloading",
	ready: "update.titleReady",
	installing: "update.titleInstalling",
	error: "update.title",
} as const satisfies Record<UpdatePhase, string>;

/** Закрыть нельзя: только обновиться, а после двух неудач подряд — продолжить без обновления. */
export function UpdateGate() {
	const { t } = useTranslation();
	const store = useUpdates();
	const instancesStore = useInstances();
	const downloads = useDownloads();
	const mainRef = useRef<HTMLButtonElement>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);
	const [confirm, setConfirm] = useState<"stop" | "tasks" | null>(null);
	const notes = useUpdateNotes(store.info?.notes ?? null);

	useEffect(() => {
		initInstances();
		initDownloads();
	}, []);

	const { phase, info, error } = store;
	useEffect(() => {
		// Кнопка появилась — фокус на неё, пропала — на заголовок, чтобы он не потерялся.
		(mainRef.current ?? headingRef.current)?.focus({ preventScroll: true });
	}, [phase]);

	if (!info) return null;

	const copies = allCopies(instancesStore);
	const tasks = activeTasks(downloads.items);
	const ready = phase === "ready";
	const waiting: ReactNode[] = [];
	if (copies.length > 0 && (ready || phase === "downloading"))
		waiting.push(
			<WaitingGames key="games" copies={copies} onStop={ready ? () => setConfirm("stop") : null} />,
		);
	else if (store.coreGame && ready) waiting.push(<WaitingCoreGame key="core" />);
	if (ready && tasks.length > 0)
		waiting.push(<WaitingTasks key="tasks" tasks={tasks} onCancel={() => setConfirm("tasks")} />);

	const skip = canSkip(store);
	const actionable = phase === "found" || phase === "error";

	return (
		<div className="flex min-h-0 flex-1 items-center justify-center px-page pt-2 pb-page">
			<div
				className={cn(
					"flex max-h-full min-h-[min(440px,100%)] w-full gap-4",
					notes ? (notes.short ? "max-w-260" : "max-w-360") : "max-w-100",
				)}
			>
				<div
					className={cn(
						"flex min-h-0 shrink-0 flex-col gap-4 overflow-y-auto",
						notes ? "w-70 min-[1100px]:w-85 min-[1600px]:w-100" : "w-full",
					)}
				>
					<section className="flex flex-1 shrink-0 flex-col rounded-2xl bg-panel p-5">
						<Spark accent size={44} className="self-start text-foreground" />
						<h1
							ref={headingRef}
							tabIndex={-1}
							className="mt-4 text-2xl/[30px] font-semibold tracking-[-0.02em] outline-none"
						>
							{t(TITLES[phase])}
						</h1>
						<p className="mt-1.5 text-sm/5 text-muted-foreground">
							<span className="font-semibold text-foreground">{info.version}</span>
							{" · "}
							{t("update.meta", { current: info.currentVersion })}
						</p>
						{phase === "found" && info.size !== null && (
							<p className="text-sm/5 text-muted-foreground">{formatBytes(info.size)}</p>
						)}

						<div className="mt-auto pt-6">
							{phase === "downloading" && <DownloadProgress progress={store.progress} />}
							{phase === "installing" && (
								<>
									<Progress
										value={null}
										variant="line"
										role="progressbar"
										aria-label={t("update.titleInstalling")}
									/>
									<p
										role="status"
										className="mt-3 text-[13px]/[18px] text-muted-foreground"
									>
										{t("update.restartHint")}
									</p>
								</>
							)}
							<div role="alert">
								{phase === "error" && error && <ErrorBlock error={error} />}
							</div>
							{actionable && (
								<Button
									ref={mainRef}
									size="xl"
									className={cn("w-full", phase === "error" && "mt-4")}
									onClick={() => void startUpdate()}
								>
									{phase === "error" ? <RotateCw /> : <Download />}
									{phase === "error" ? t("update.retry") : t("update.action")}
								</Button>
							)}
							{phase === "error" && error?.code === "update_bad_signature" && (
								<Button
									variant="outline"
									className="mt-2 w-full"
									onClick={() =>
										void external
											.open(RELEASES_URL)
											.catch(() => toast.error(t("common.openLinkFailed")))
									}
								>
									<ExternalLink />
									{t("update.fromGithub")}
								</Button>
							)}
							{skip && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Button variant="ghost" className="mt-2 w-full" onClick={skipUpdate}>
											{t("update.skip")}
										</Button>
									</TooltipTrigger>
									<TooltipContent>{t("update.skipHint")}</TooltipContent>
								</Tooltip>
							)}
							{phase === "found" && (
								<p className="mt-3 text-[13px]/[18px] text-muted-foreground">
									{t("update.mandatoryHint")}
								</p>
							)}
						</div>
					</section>
					{waiting.length > 0 && <WaitingPanels>{waiting}</WaitingPanels>}
				</div>
				{notes && <UpdateNotes notes={notes} />}
			</div>

			<ConfirmDialogs
				kind={confirm}
				gameCount={copies.length}
				onClose={() => setConfirm(null)}
				restoreFocus={() => (mainRef.current ?? headingRef.current)?.focus()}
			/>
		</div>
	);
}

function DownloadProgress({ progress }: { progress: UpdateProgress | null }) {
	const { t } = useTranslation();
	const done = progress?.downloaded ?? 0;
	const total = progress?.total ?? null;
	const percent = total ? Math.min(100, Math.floor((done / total) * 100)) : null;
	const speed =
		progress?.speedBps != null ? t("update.speed", { value: formatBytes(progress.speedBps) }) : null;
	const reconnect = progress?.reconnect ?? null;

	let detail: string;
	if (total) {
		const sizes = { done: formatBytes(done), total: formatBytes(total) };
		detail = reconnect
			? t("downloads.bytes", sizes)
			: speed
				? t("update.bytes", { ...sizes, speed })
				: t("update.waitingServer", sizes);
	} else {
		detail =
			[done > 0 ? formatBytes(done) : null, reconnect ? null : speed].filter(Boolean).join(" · ") ||
			t("update.waitingServerShort");
	}

	return (
		<div>
			<div className="flex items-baseline justify-between gap-4 text-sm/5 font-semibold" aria-hidden>
				<span>{t("update.downloading")}</span>
				{percent !== null && <span className="tabular-nums">{formatPercent(percent)}</span>}
			</div>
			<Progress
				value={percent === null ? null : percent / 100}
				role="progressbar"
				aria-label={t("update.progressLabel")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent ?? undefined}
				className="mt-2"
			/>
			<div
				className="mt-2 flex flex-wrap justify-between gap-x-3 text-[13px]/[18px] text-muted-foreground"
				aria-hidden
			>
				<span>{detail}</span>
				{progress?.etaSecs != null && !reconnect && (
					<span>{t("update.eta", { time: etaText(progress.etaSecs) })}</span>
				)}
			</div>
			{/* Вслух — раз в четверть. */}
			<p role="status" className="sr-only">
				{percent !== null &&
					`${t("update.downloading")} ${formatPercent(Math.floor(percent / 25) * 25)}`}
			</p>
			<div role="status" className="text-[13px]/[18px]">
				{reconnect ? (
					<p className="mt-3 flex items-start gap-2">
						<LoaderCircle className="mt-px shrink-0 animate-spin text-muted-foreground" />
						{t("update.reconnecting", reconnect)}
					</p>
				) : (
					progress?.slow && (
						<p className="mt-3 flex items-start gap-2">
							<Info className="mt-px shrink-0 text-warning" />
							{t("update.slow")}
						</p>
					)
				)}
			</div>
		</div>
	);
}

function ErrorBlock({ error }: { error: AppError }) {
	const { t } = useTranslation();
	const stalled = error.code === "update_stalled";
	const network = stalled || error.code === "update_unavailable" || error.code === "network";
	const corrupt = error.code === "update_bad_signature";
	const disk = error.code === "not_enough_space";
	const heading = network
		? t("update.error.network")
		: corrupt
			? t("update.error.corrupt")
			: disk
				? t("update.error.disk")
				: t("update.error.install");
	const text = stalled
		? t("update.error.stalledText")
		: network
			? t("update.error.networkText")
			: corrupt
				? t("update.error.corruptText")
				: disk
					? t("update.error.diskText")
					: t("update.error.installText");
	const details = error.details ?? (network || corrupt || disk ? null : error.message);

	return (
		<div>
			<p className="flex items-center gap-2 text-sm/5 font-semibold text-destructive">
				<OctagonX className="shrink-0" />
				{heading}
			</p>
			<p className="mt-1.5 text-[13px]/[18px] text-muted-foreground">{text}</p>
			{details && <ErrorDetails details={details} className="mt-1" />}
		</div>
	);
}

function ConfirmDialogs({
	kind,
	gameCount,
	onClose,
	restoreFocus,
}: {
	kind: "stop" | "tasks" | null;
	gameCount: number;
	onClose: () => void;
	restoreFocus: () => void;
}) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	// Пока ядро занято и окно закрывается, вопрос прежний, хотя игр уже нет.
	const [shown, setShown] = useState({ kind, gameCount });
	if (kind && !busy && (kind !== shown.kind || gameCount !== shown.gameCount))
		setShown({ kind, gameCount });
	const stop = shown.kind === "stop";
	const many = shown.gameCount > 1;

	const confirm = async () => {
		setBusy(true);
		if (stop) await stopGames();
		else await cancelTasksAndUpdate();
		setBusy(false);
		onClose();
	};

	return (
		<QuestionDialog
			open={kind !== null}
			onClose={onClose}
			title={
				stop
					? many
						? t("sessions.stopAllConfirm.title")
						: t("instance.stopDialog.title")
					: t("update.cancelTasksTitle")
			}
			description={
				stop
					? many
						? t("sessions.stopAllConfirm.description", { count: shown.gameCount })
						: t("instance.stopDialog.description")
					: t("update.cancelTasksText")
			}
			cancel={stop ? undefined : t("update.wait")}
			confirm={
				stop
					? many
						? t("update.stopAll")
						: t("instance.stopDialog.confirm")
					: t("update.cancelTasksConfirm")
			}
			destructive
			busy={busy}
			onConfirm={() => void confirm()}
			onCloseAutoFocus={(event) => {
				event.preventDefault();
				restoreFocus();
			}}
		/>
	);
}
