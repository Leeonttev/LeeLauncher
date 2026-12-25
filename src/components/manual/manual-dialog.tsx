import {
	CircleCheck,
	ExternalLink,
	FolderOpen,
	Hourglass,
	OctagonX,
	RotateCcw,
	TriangleAlert,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { CancelButton, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { FadeScroll } from "@/components/fade-scroll";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { external, type ContentSource, type ManualFile } from "@/lib/api";
import { useAppearance } from "@/lib/appearance";
import { DEFAULT_SOURCE, otherSource, SOURCE_NAMES } from "@/lib/catalog";
import { errorText, toAppError } from "@/lib/errors";
import { formatBytes } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { useInstances } from "@/lib/instances";
import {
	closeManualDialog,
	isWaiting,
	pickManualFiles,
	restoreManualFocus,
	retryManualDialog,
	useManualDialog,
	type ManualDialog as ManualDialogState,
} from "@/lib/manual";
import { cn } from "@/lib/utils";
import { useInstanceWorlds } from "@/lib/worlds";

/** «Открыть все» открывает не больше стольких страниц сразу. */
const OPEN_ALL_LIMIT = 10;
const DONE_ID = "manual-dialog-done";

function openPage(url: string) {
	external.open(url).catch((err: unknown) => {
		console.error("open-url", err);
		toast.error(i18n.t("common.openLinkFailed"));
	});
}

function downloadKey(file: ManualFile) {
	return `${file.source}:${file.projectId}:${file.fileId}`;
}

/** Один датапак могут ждать несколько миров. */
function fileKey(file: ManualFile) {
	return `${downloadKey(file)}:${file.world ?? ""}`;
}

/** Пока диалог открыт, ядро само находит скачанное в «Загрузках». Один экземпляр на приложение. */
export function ManualDialog() {
	const { t } = useTranslation();
	const dialog = useManualDialog();
	const store = useInstances();
	const instance = store.instances.find((i) => i.id === dialog.instanceId) ?? null;
	const files = dialog.status === "ready" ? dialog.files : (dialog.extra ?? []);
	const source: ContentSource = files[0]?.source ?? otherSource(DEFAULT_SOURCE) ?? DEFAULT_SOURCE;

	return (
		<Dialog open={dialog.open} onOpenChange={(open) => !open && closeManualDialog()}>
			<DialogContent
				size={560}
				onCloseAutoFocus={restoreManualFocus}
				onOpenAutoFocus={(event) => {
					if (dialog.status === "ready") event.preventDefault();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("manual.title", { count: Math.max(1, files.length) })}</DialogTitle>
					<DialogDescription>
						{t("manual.description", {
							source: SOURCE_NAMES[source],
							name: instance?.name ?? "",
						})}
					</DialogDescription>
				</DialogHeader>
				{dialog.status === "ready" ? (
					<ManualBody key={dialog.session} dialog={dialog} />
				) : dialog.status === "error" ? (
					<>
						<Note tone="destructive" role="alert">
							{t("manual.loadFailed")} · {errorText(dialog.error ?? toAppError(null))}
						</Note>
						<DialogFooter>
							<CancelButton onClick={closeManualDialog}>{t("common.close")}</CancelButton>
							<MainButton icon={RotateCcw} onClick={retryManualDialog}>
								{t("common.retry")}
							</MainButton>
						</DialogFooter>
					</>
				) : (
					<ManualSkeleton count={Math.max(1, Math.min(files.length, 4))} />
				)}
			</DialogContent>
		</Dialog>
	);
}

function ManualSkeleton({ count }: { count: number }) {
	return (
		<div aria-busy>
			{Array.from({ length: count }, (_, i) => (
				<div key={i} className="flex h-13 items-center gap-3">
					<Skeleton className="size-8 rounded-md" />
					<div className="flex flex-1 flex-col gap-1.5">
						<Skeleton className="h-4 w-40" />
						<Skeleton className="h-3 w-56" />
					</div>
				</div>
			))}
		</div>
	);
}

function ManualBody({ dialog }: { dialog: ManualDialogState }) {
	const { t } = useTranslation();
	const files = dialog.files;
	const listRef = useRef<HTMLDivElement>(null);
	const footerRef = useRef<HTMLDivElement>(null);
	/** Кнопка «Открыть» с фокусом пропадёт, когда файл добавится. */
	const focusedRow = useRef<string | null>(null);
	const done = files.filter((file) => file.state === "added").length;
	const waiting = files.filter(isWaiting);
	const allDone = files.length > 0 && waiting.length === 0;
	// Файл для нескольких миров скачивают один раз.
	const pages = [...new Set(waiting.map((file) => file.pageUrl))];
	const openable = pages.slice(0, OPEN_ALL_LIMIT);
	const shared = (file: ManualFile) =>
		files.some((other) => downloadKey(other) === downloadKey(file) && other.world !== file.world);
	const worlds = useInstanceWorlds(files.some((file) => file.world) ? dialog.instanceId : null);
	const worldOf = (file: ManualFile) =>
		file.world && shared(file)
			? worlds?.items.find((world) => world.folder === file.world)?.name || file.world
			: null;

	const [previous, setPrevious] = useState(files);
	const [announce, setAnnounce] = useState("");
	if (previous !== files) {
		const found = files.find(
			(file) =>
				file.state === "added" &&
				previous.find((old) => fileKey(old) === fileKey(file))?.state !== "added",
		);
		if (found) setAnnounce(t("manual.addedAria", { name: found.title }));
		setPrevious(files);
	}

	useEffect(() => {
		listRef.current?.querySelector<HTMLElement>("[data-manual-open]")?.focus();
	}, []);
	useEffect(() => {
		if (allDone) document.getElementById(DONE_ID)?.focus();
	}, [allDone]);

	// «Открыть» пропала вместе с фокусом — переносим его на следующую или на первую кнопку низа.
	useLayoutEffect(() => {
		const key = focusedRow.current;
		const list = listRef.current;
		if (!key || !list) return;
		const active = document.activeElement;
		if (active && active !== document.body && active.isConnected) return;
		focusedRow.current = null;
		const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-manual-row]"));
		const index = rows.findIndex((row) => row.dataset.manualRow === key);
		const next = rows
			.slice(index + 1)
			.map((row) => row.querySelector<HTMLElement>("[data-manual-open]"))
			.find(Boolean);
		(next ?? footerRef.current?.querySelector<HTMLElement>("button"))?.focus();
	}, [files]);

	const openAll = () => {
		for (const page of openable) openPage(page);
	};

	return (
		<>
			<p aria-live="polite" className="sr-only">
				{announce}
			</p>
			<div
				ref={listRef}
				className="flex min-h-0 flex-col"
				onFocus={(event) => {
					const row = (event.target as HTMLElement).closest<HTMLElement>("[data-manual-row]");
					focusedRow.current = row?.dataset.manualRow ?? null;
				}}
				onBlur={(event) => {
					if (event.relatedTarget) focusedRow.current = null;
				}}
			>
				<p className="mb-1 text-[13px]/[18px] text-muted-foreground">
					{t("manual.progress", { done, total: files.length })}
				</p>
				<FadeScroll className="min-h-13">
					<ul>
						{files.map((file) => (
							<ManualRow key={fileKey(file)} file={file} world={worldOf(file)} />
						))}
					</ul>
				</FadeScroll>
			</div>
			<div className="-my-1 -mr-2 flex min-w-0 shrink-0 items-center gap-2 text-[13px]/[18px]">
				{allDone ? (
					<Note icon={CircleCheck} className="flex-1 text-success">
						{t("manual.allDone")}
					</Note>
				) : dialog.watching ? (
					<Tooltip>
						<TooltipTrigger asChild>
							<span className="mr-auto min-w-0 truncate text-muted-foreground">
								{t("manual.watching", { path: dialog.path ?? "" })}
							</span>
						</TooltipTrigger>
						<TooltipContent className="max-w-100 break-all">{dialog.path}</TooltipContent>
					</Tooltip>
				) : (
					<Note tone="warning" className="flex-1">
						{t("manual.watchFailed")}
					</Note>
				)}
				{!allDone && (
					<QuietButton onClick={() => void pickManualFiles()}>
						<FolderOpen />
						{t("manual.pickFiles")}
					</QuietButton>
				)}
			</div>
			<DialogFooter ref={footerRef}>
				{allDone ? (
					<Button id={DONE_ID} variant="secondary" onClick={closeManualDialog}>
						{t("manual.done")}
					</Button>
				) : (
					<>
						<CancelButton onClick={closeManualDialog}>{t("manual.later")}</CancelButton>
						{openable.length > 0 && (
							<MainButton icon={ExternalLink} onClick={openAll}>
								{pages.length > OPEN_ALL_LIMIT
									? t("manual.openSome", { count: OPEN_ALL_LIMIT, total: pages.length })
									: t("manual.openAll", { count: pages.length })}
							</MainButton>
						)}
					</>
				)}
			</DialogFooter>
		</>
	);
}

function ManualRow({ file, world }: { file: ManualFile; world: string | null }) {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const added = file.state === "added";
	const detail =
		file.state === "wrong" ? (
			<span className="block truncate text-[13px]/[18px] text-warning">
				{t("manual.wrongFileHint", { got: file.got ?? file.error?.details ?? "", file: file.file })}
			</span>
		) : file.state === "failed" ? (
			<span className="block truncate text-[13px]/[18px] text-destructive">
				{errorText(file.error ?? toAppError(null))}
			</span>
		) : (
			<span className="block truncate text-[13px]/[18px] text-muted-foreground">
				{`${file.file} · ${formatBytes(file.size)}`}
			</span>
		);

	return (
		<li data-manual-row={fileKey(file)} className="flex h-13 items-center gap-3">
			<ProjectIcon url={file.iconUrl} type={file.type} size={32} />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm/5 font-semibold">
					{file.title}
					{world && <span className="font-normal text-muted-foreground"> · {world}</span>}
				</span>
				{detail}
			</span>
			<span className="grid shrink-0">
				<AnimatePresence mode="popLayout" initial={false}>
					<motion.span
						key={file.state}
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: reduceMotion ? 0 : 0.12 }}
						className="col-start-1 row-start-1 justify-self-end"
					>
						<RowState file={file} />
					</motion.span>
				</AnimatePresence>
			</span>
			{!added && (
				<Button
					variant="outline"
					size="sm"
					data-manual-open
					aria-label={t("manual.openAria", {
						name: world ? `${file.title} · ${world}` : file.title,
					})}
					onClick={() => openPage(file.pageUrl)}
				>
					<ExternalLink />
					{t("manual.open")}
				</Button>
			)}
		</li>
	);
}

function RowState({ file }: { file: ManualFile }) {
	const { t } = useTranslation();
	const base = "flex items-center gap-1.5 text-[13px]/[18px]";
	switch (file.state) {
		case "added":
			return (
				<span className={cn(base, "text-success")}>
					<CircleCheck className="shrink-0" />
					{t("manual.added")}
				</span>
			);
		case "wrong":
			return (
				<span className={cn(base, "text-warning")}>
					<TriangleAlert className="shrink-0" />
					{t("manual.wrongFile")}
				</span>
			);
		case "failed":
			return (
				<span className={cn(base, "text-destructive")}>
					<OctagonX className="shrink-0" />
					{t("manual.failed")}
				</span>
			);
		default:
			return (
				<span className={cn(base, "text-muted-foreground")}>
					<Hourglass className="shrink-0" />
					{t("manual.waiting")}
				</span>
			);
	}
}
