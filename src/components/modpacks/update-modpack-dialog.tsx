import {
	ArrowRight,
	Check,
	ChevronRight,
	ExternalLink,
	type LucideIcon,
	Minus,
	Plus,
	RefreshCw,
	RotateCcw,
} from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { ManualWarning } from "@/components/modpacks/install-modpack-dialog";
import { ModpackVersionPicker } from "@/components/modpacks/modpack-version-picker";
import { CancelButton, FieldLabel, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { FadeScroll } from "@/components/fade-scroll";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
	catalogApi,
	modpackApi,
	type ContentVersion,
	type Instance,
	type ModpackLink,
	type ModpackPreview,
	type ModpackUpdatePreview,
} from "@/lib/api";
import { openProject } from "@/lib/catalog";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { formatBytes } from "@/lib/format";
import { statusOf, useInstances } from "@/lib/instances";
import {
	backupPreference,
	closeModpackDialog,
	defaultVersion,
	previewTarget,
	restoreModpackFocus,
	runModpackUpdate,
	setBackupPreference,
	useModpackDialogs,
	type UpdateSource,
} from "@/lib/modpacks";
import { cancelInspect, inspectRequestId } from "@/lib/modpack-file";
import { cn } from "@/lib/utils";

const CONFIRM_ID = "update-modpack-confirm";

type Loaded<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error"; error: AppError };

export function UpdateModpackDialog() {
	const dialog = useModpackDialogs().update;
	const store = useInstances();
	const instance = store.instances.find((i) => i.id === dialog.instanceId) ?? null;
	const link = instance?.modpack ?? null;
	const [busy, setBusy] = useState(false);
	return (
		<Dialog
			open={dialog.open && Boolean(instance && link)}
			onOpenChange={(next) => {
				if (!next && !busy) closeModpackDialog("update");
			}}
		>
			<DialogContent
				size={480}
				onCloseAutoFocus={(e) => restoreModpackFocus("update", e)}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					document.getElementById(CONFIRM_ID)?.focus();
				}}
			>
				{instance && link && dialog.source && (
					<UpdateForm
						key={dialog.session}
						instance={instance}
						link={link}
						source={dialog.source}
						onBusyChange={setBusy}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function UpdateForm({
	instance,
	link,
	source,
	onBusyChange,
}: {
	instance: Instance;
	link: ModpackLink;
	source: UpdateSource;
	onBusyChange: (busy: boolean) => void;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const ids = useId();
	const projectId = link.source !== "file" ? link.projectId : null;
	const catalogSource = link.source !== "file" ? link.source : undefined;
	const pick = source.kind === "version" && source.pick;

	const [versions, setVersions] = useState<{ key: number; value: Loaded<ContentVersion[]> } | null>(null);
	const [versionsAttempt, setVersionsAttempt] = useState(0);
	const [picked, setPicked] = useState<string | null>(null);
	const [attempt, setAttempt] = useState(0);
	const [inspected, setInspected] = useState<{ key: string; value: Loaded<ModpackPreview> } | null>(null);
	const [diff, setDiff] = useState<{ key: string; value: Loaded<ModpackUpdatePreview> } | null>(null);
	const [backup, setBackup] = useState(backupPreference);
	const [busy, setBusy] = useState(false);
	const [submitError, setSubmitError] = useState<AppError | null>(null);

	useEffect(() => {
		if (!pick || !projectId) return;
		let alive = true;
		const key = versionsAttempt;
		catalogApi
			.versions({ projectId, source: catalogSource })
			.then((value) => alive && setVersions({ key, value: { status: "ready", value } }))
			.catch(
				(err: unknown) =>
					alive && setVersions({ key, value: { status: "error", error: toAppError(err) } }),
			);
		return () => {
			alive = false;
		};
	}, [pick, projectId, catalogSource, versionsAttempt]);

	const versionsState: Loaded<ContentVersion[]> | null = !pick
		? null
		: versions && versions.key === versionsAttempt
			? versions.value
			: { status: "loading" };
	const versionList = versionsState?.status === "ready" ? versionsState.value : [];
	const versionId =
		source.kind === "file"
			? null
			: pick
				? (picked ??
					(versionsState?.status === "ready" ? (defaultVersion(versionList)?.id ?? null) : null))
				: source.versionId;

	const inspectKey = `${versionId ?? ""}:${attempt}`;
	useEffect(() => {
		if (source.kind !== "version" || !projectId || !versionId) return;
		let alive = true;
		const key = inspectKey;
		const requestId = inspectRequestId();
		let done = false;
		modpackApi
			.inspect({ requestId, source: catalogSource, projectId, versionId })
			.then((value) => alive && setInspected({ key, value: { status: "ready", value } }))
			.catch(
				(err: unknown) =>
					alive && setInspected({ key, value: { status: "error", error: toAppError(err) } }),
			)
			.finally(() => {
				done = true;
			});
		// Закрыли диалог или сменили версию — прервать скачивание и чтение.
		return () => {
			alive = false;
			if (!done) cancelInspect(requestId);
		};
	}, [source.kind, projectId, catalogSource, versionId, inspectKey]);

	const preview: Loaded<ModpackPreview> =
		source.kind === "file"
			? { status: "ready", value: source.preview }
			: inspected && inspected.key === inspectKey
				? inspected.value
				: { status: "loading" };
	const token = preview.status === "ready" ? preview.value.token : null;
	const same =
		source.kind === "file"
			? preview.status === "ready" &&
				preview.value.project?.versionId === link.versionId &&
				link.versionId !== null
			: versionId !== null && versionId === link.versionId;

	const diffKey = `${token ?? ""}:${attempt}`;
	useEffect(() => {
		if (!token || same) return;
		let alive = true;
		const key = diffKey;
		modpackApi
			.updatePreview(instance.id, token)
			.then((value) => alive && setDiff({ key, value: { status: "ready", value } }))
			.catch(
				(err: unknown) =>
					alive && setDiff({ key, value: { status: "error", error: toAppError(err) } }),
			);
		return () => {
			alive = false;
		};
	}, [instance.id, token, same, diffKey]);

	const diffState: Loaded<ModpackUpdatePreview> =
		preview.status === "error"
			? preview
			: diff && diff.key === diffKey
				? diff.value
				: { status: "loading" };
	const ready = diffState.status === "ready" ? diffState.value : null;
	// Пока считается разница для другой версии, прошлая остаётся неактивной: высота окна меняется один раз.
	const [held, setHeld] = useState<{ diff: ModpackUpdatePreview; manual: number } | null>(null);
	if (ready && preview.status === "ready" && ready !== held?.diff)
		setHeld({ diff: ready, manual: preview.value.manualCount });
	const pending = diffState.status === "loading" && !same;
	const shownDiff = ready ?? (pending ? (held?.diff ?? null) : null);
	const shownManual =
		preview.status === "ready" ? preview.value.manualCount : pending ? (held?.manual ?? 0) : 0;
	const dim = pending && "opacity-50";

	const selected = versionList.find((v) => v.id === versionId) ?? null;
	const current = versionList.find((v) => v.id === link.versionId) ?? null;
	const downgrade = Boolean(selected && current && selected.publishedAt < current.publishedAt);
	const newNumber = preview.status === "ready" ? preview.value.versionNumber : (selected?.number ?? null);
	const otherPack =
		source.kind === "file" && preview.status === "ready"
			? preview.value.project
				? link.projectId !== preview.value.project.projectId
					? (preview.value.project.title ?? preview.value.name)
					: null
				: link.source !== "file" || preview.value.name !== link.title
					? preview.value.name
					: null
			: null;

	const status = statusOf(instance, store);
	const running = status === "running" || status === "launching";
	const canSubmit = Boolean(ready && token) && !same && !busy && !running;

	const submit = async () => {
		if (!canSubmit || !token) return;
		setBusy(true);
		onBusyChange(true);
		setSubmitError(null);
		try {
			await runModpackUpdate({ id: instance.id, token, backup, version: newNumber ?? "" });
		} catch (err) {
			setSubmitError(toAppError(err));
		} finally {
			setBusy(false);
			onBusyChange(false);
		}
	};

	const retry = () => {
		if (versionsState?.status === "error") setVersionsAttempt((n) => n + 1);
		else setAttempt((n) => n + 1);
	};

	const versionLabelId = `${ids}-version`;
	const iconUrl =
		source.kind === "file" && otherPack ? (source.preview.project?.iconUrl ?? null) : link.iconUrl;
	const title = otherPack ?? link.title;

	return (
		<>
			<DialogHeader>
				<DialogTitle>
					{downgrade ? t("modpack.update.titleDowngrade") : t("modpack.update.title")}
				</DialogTitle>
			</DialogHeader>
			<div
				inert={busy || undefined}
				className={cn("flex min-h-0 min-w-0 flex-col gap-4", busy && "opacity-45")}
			>
				{pick && (
					<div className="shrink-0">
						<FieldLabel id={versionLabelId}>{t("modpack.dialog.version")}</FieldLabel>
						{versionsState?.status === "error" ? (
							<ErrorLine error={versionsState.error} onRetry={retry} />
						) : (
							<ModpackVersionPicker
								versions={versionList}
								value={versionId}
								labelledBy={versionLabelId}
								loading={versionsState?.status === "loading"}
								onChange={setPicked}
							/>
						)}
					</div>
				)}

				<div className="-mr-2 flex shrink-0 items-center gap-3">
					<ProjectIcon url={iconUrl} type="modpack" size={40} />
					<div className="min-w-0 flex-1">
						<p className="truncate text-sm/5 font-semibold">{title}</p>
						<DialogDescription asChild>
							<p className="flex min-w-0 items-center gap-1 truncate text-[13px]/[18px]">
								<span className="shrink-0">{link.versionNumber}</span>
								<ArrowRight className="size-3.5 shrink-0" />
								{newNumber ? (
									<span className="shrink-0 font-semibold text-primary-text">
										{newNumber}
									</span>
								) : (
									<Skeleton className="h-3 w-12" />
								)}
								{preview.status === "ready" && (
									<span className="truncate">{` · ${previewTarget(preview.value)}`}</span>
								)}
							</p>
						</DialogDescription>
					</div>
					{projectId && (
						<QuietButton
							onClick={() => {
								closeModpackDialog("update");
								openProject(
									{ source: catalogSource ?? "modrinth", id: projectId },
									"modpack",
									{
										tab: "versions",
									},
								);
							}}
						>
							<ExternalLink />
							{t("modpack.update.changelog")}
						</QuietButton>
					)}
				</div>

				{/* Не помещается — прокручивается только сводка: копия и кнопки всегда на виду. */}
				<FadeScroll className="-m-1 min-h-0">
					<div className="flex flex-col gap-4 p-1">
						{same ? (
							<Note>{t("modpack.update.same")}</Note>
						) : diffState.status === "error" ? (
							<ErrorLine error={diffState.error} onRetry={retry} />
						) : (
							<div
								inert={pending || undefined}
								aria-busy={pending || undefined}
								className={cn("flex flex-col gap-4", dim)}
							>
								<DiffSummary diff={shownDiff} />
							</div>
						)}

						{shownManual > 0 && !same && (
							<ManualWarning className={cn(dim)} count={shownManual} />
						)}
						{otherPack && (
							<Note tone="warning">{t("modpack.update.otherPack", { name: otherPack })}</Note>
						)}
					</div>
				</FadeScroll>

				{shownDiff && !same && (
					<label
						inert={pending || undefined}
						className={cn("flex shrink-0 cursor-pointer items-center gap-2.5 text-sm/5", dim)}
					>
						<Checkbox
							checked={backup}
							onCheckedChange={(value) => {
								const next = value === true;
								setBackup(next);
								setBackupPreference(next);
							}}
						/>
						<span className="min-w-0 truncate">
							{t("modpack.update.backup")}
							<span className="text-muted-foreground">{` · ${formatBytes(shownDiff.backupBytes)}`}</span>
						</span>
					</label>
				)}
				{running && (
					<Note tone="warning" className="shrink-0">
						{t("modpack.strip.gameRunning")}
					</Note>
				)}
			</div>
			{submitError && (
				<Note tone="destructive" role="alert" className="shrink-0">
					{errorText(submitError)}
				</Note>
			)}
			<DialogFooter>
				<CancelButton blocked={busy} onClick={() => closeModpackDialog("update")}>
					{t("common.cancel")}
				</CancelButton>
				<MainButton
					id={CONFIRM_ID}
					icon={RefreshCw}
					busy={busy}
					blocked={!canSubmit}
					onClick={() => void submit()}
				>
					{downgrade ? t("modpack.update.confirmDowngrade") : t("modpack.update.confirm")}
				</MainButton>
			</DialogFooter>
		</>
	);
}

function ErrorLine({ error, onRetry }: { error: AppError; onRetry: () => void }) {
	const { t } = useTranslation();
	return (
		<div className="flex items-center gap-2">
			<Note tone="destructive" role="alert" className="flex-1">
				{errorText(error)}
			</Note>
			<Button variant="outline" size="sm" onClick={onRetry}>
				<RotateCcw />
				{t("common.retry")}
			</Button>
		</div>
	);
}

function DiffSummary({ diff }: { diff: ModpackUpdatePreview | null }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	if (!diff) {
		return (
			<div aria-busy className="flex flex-col gap-3">
				<Skeleton className="h-5 w-72" />
				<Skeleton className="h-4.5 w-28" />
				<Skeleton className="h-4.5 w-60" />
			</div>
		);
	}
	const total = diff.added.length + diff.updated.length + diff.removed.length;
	return (
		<>
			<div className="flex shrink-0 flex-wrap gap-x-5 gap-y-1 text-sm/5">
				<Count icon={Plus} text={t("modpack.update.added", { count: diff.added.length })} />
				<Count icon={RefreshCw} text={t("modpack.update.updated", { count: diff.updated.length })} />
				<Count icon={Minus} text={t("modpack.update.removed", { count: diff.removed.length })} />
			</div>
			{total > 0 && (
				<Collapsible open={open} onOpenChange={setOpen} className="flex flex-col">
					<CollapsibleTrigger className="-ml-2 flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px]/[18px] text-muted-foreground hover:bg-control hover:text-foreground">
						<ChevronRight
							className={cn(
								"size-4 transition-transform duration-(--duration-fast)",
								open && "rotate-90",
							)}
						/>
						{t("modpack.update.files")}
					</CollapsibleTrigger>
					<CollapsibleContent>
						<FadeScroll className="max-h-36 rounded-lg bg-control px-3 font-mono text-xs/6 select-text">
							<ul className="py-2">
								<FileLines sign="+" paths={diff.added} />
								<FileLines sign="↻" paths={diff.updated} />
								<FileLines sign="−" paths={diff.removed} />
							</ul>
						</FadeScroll>
					</CollapsibleContent>
				</Collapsible>
			)}
			<div className="flex shrink-0 flex-col gap-1.5">
				<Note icon={Check}>{t("modpack.update.keep", { count: diff.userFiles })}</Note>
				{diff.modifiedOverrides.length > 0 && (
					<Note tone="warning">
						{t("modpack.update.overwrite", { count: diff.modifiedOverrides.length })}
					</Note>
				)}
			</div>
		</>
	);
}

function Count({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
	return (
		<span className="flex items-center gap-1.5">
			<Icon className="text-muted-foreground" />
			{text}
		</span>
	);
}

function FileLines({ sign, paths }: { sign: ReactNode; paths: string[] }) {
	return (
		<>
			{paths.map((path) => (
				<li key={`${String(sign)}${path}`} className="flex min-w-0 gap-2">
					<span aria-hidden className="w-3 shrink-0 text-muted-foreground">
						{sign}
					</span>
					<span className="min-w-0 truncate">{path}</span>
				</li>
			))}
		</>
	);
}
