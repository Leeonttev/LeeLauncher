import { Check, CircleAlert, Download, LoaderCircle, Pencil, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { CancelButton, FieldLabel, MainButton, Note } from "@/components/dialog-parts";
import { SplitContent, SplitMain, SplitRow, VersionSide } from "@/components/dialog-split";
import { FadeScroll } from "@/components/fade-scroll";
import { CoverPickDialog, CoverPickField } from "@/components/instances/cover-field";
import { GroupCombobox } from "@/components/instances/group-combobox";
import { SquareCover } from "@/components/instances/instance-cover";
import { ChannelChip } from "@/components/modpacks/modpack-version-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
	catalogApi,
	modpackApi,
	type ContentVersion,
	type ModpackOptionalFile,
	type ModpackPreview,
} from "@/lib/api";
import { SOURCE_NAMES } from "@/lib/catalog";
import { useCoverDropTarget, useCoverStudio } from "@/lib/cover-editor";
import { leastUsedCover } from "@/lib/covers";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { formatBytes, formatDate, formatNumber } from "@/lib/format";
import { groupErrorText } from "@/lib/groups";
import { getInstances, uniqueName, useInstances } from "@/lib/instances";
import {
	closeModpackDialog,
	defaultVersion,
	fileSource,
	installModpack,
	previewTarget,
	restoreModpackFocus,
	useModpackDialogs,
	versionTarget,
	type InstallSource,
} from "@/lib/modpacks";
import { cancelInspect, inspectRequestId } from "@/lib/modpack-file";
import { cn } from "@/lib/utils";

const CONFIRM_ID = "install-modpack-confirm";
const NAME_MAX = 64;

type Loaded<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error"; error: AppError };

function baseName(path: string) {
	return path.split(/[\\/]/).pop() ?? path;
}

export function InstallModpackDialog() {
	const dialog = useModpackDialogs().install;
	const [busy, setBusy] = useState(false);
	const content = {
		zoom: false,
		onCloseAutoFocus: (e: Event) => restoreModpackFocus("install", e),
		onOpenAutoFocus: (e: Event) => {
			e.preventDefault();
			document.getElementById(CONFIRM_ID)?.focus();
		},
	};
	const form = dialog.source && (
		<InstallForm key={dialog.session} source={dialog.source} onBusyChange={setBusy} />
	);
	return (
		<Dialog
			open={dialog.open}
			onOpenChange={(next) => {
				if (!next && !busy) closeModpackDialog("install");
			}}
		>
			{dialog.source?.kind === "file" ? (
				<DialogContent {...content}>{form}</DialogContent>
			) : (
				<SplitContent {...content}>{form}</SplitContent>
			)}
		</Dialog>
	);
}

function InstallForm({
	source,
	onBusyChange,
}: {
	source: InstallSource;
	onBusyChange: (busy: boolean) => void;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const ids = useId();
	const projectId = source.kind === "catalog" ? source.project.id : null;
	const catalogSource = source.kind === "catalog" ? source.project.source : undefined;

	const [versions, setVersions] = useState<{ key: number; value: Loaded<ContentVersion[]> } | null>(null);
	const [versionsAttempt, setVersionsAttempt] = useState(0);
	const [pickedVersion, setPickedVersion] = useState<string | null>(
		source.kind === "catalog" ? (source.versionId ?? null) : null,
	);
	const [inspectAttempt, setInspectAttempt] = useState(0);
	const [inspected, setInspected] = useState<{ key: string; value: Loaded<ModpackPreview> } | null>(null);
	const [progress, setProgress] = useState<{ key: string; percent: number | null } | null>(null);

	const [initialScene] = useState(() => leastUsedCover(getInstances().instances));
	const [customName, setCustomName] = useState<string | null>(null);
	const [group, setGroup] = useState<string | null>(null);
	/** По токену модпака: смена версии начинает заново. */
	const [unchecked, setUnchecked] = useState<{ token: string; paths: string[] } | null>(null);
	/** `null` — по умолчанию: видны, только если релизов нет. */
	const [unstable, setUnstable] = useState<boolean | null>(null);
	const [coverOpen, setCoverOpen] = useState(false);
	const [nameTouched, setNameTouched] = useState(false);
	const [submitted, setSubmitted] = useState(false);
	const [busy, setBusy] = useState(false);
	const [submitError, setSubmitError] = useState<AppError | null>(null);
	/** Куда вернуть фокус после ошибки `modpack_install`. */
	const focusAfterBusy = useRef<string | null>(null);

	useEffect(() => {
		if (busy || !focusAfterBusy.current) return;
		document.getElementById(focusAfterBusy.current)?.focus();
		focusAfterBusy.current = null;
	}, [busy]);

	useEffect(() => {
		if (!projectId) return;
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
	}, [projectId, catalogSource, versionsAttempt]);

	const versionsState: Loaded<ContentVersion[]> | null =
		source.kind !== "catalog"
			? null
			: versions && versions.key === versionsAttempt
				? versions.value
				: { status: "loading" };
	const versionList = versionsState?.status === "ready" ? versionsState.value : [];
	const versionId =
		source.kind === "catalog"
			? (pickedVersion ??
				(versionsState?.status === "ready" ? (defaultVersion(versionList)?.id ?? null) : null))
			: null;

	const showUnstable = unstable ?? !versionList.some((v) => v.channel === "release");
	// Выбранная бета видна всегда.
	const shownVersions = versionList.filter(
		(v) => showUnstable || v.channel === "release" || v.id === versionId,
	);

	const inspectKey = source.kind === "catalog" ? `${versionId ?? ""}:${inspectAttempt}` : "file";
	useEffect(() => {
		if (!projectId || !versionId) return;
		let alive = true;
		const key = inspectKey;
		const requestId = inspectRequestId();
		let done = false;
		let unlisten: (() => void) | null = null;
		void modpackApi
			.onInspectProgress((event) => {
				if (!alive || event.requestId !== requestId) return;
				setProgress({
					key,
					percent:
						event.bytesTotal > 0
							? Math.min(100, (event.bytesDone / event.bytesTotal) * 100)
							: null,
				});
			})
			.then((fn) => {
				if (alive) unlisten = fn;
				else fn();
			});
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
			unlisten?.();
			if (!done) cancelInspect(requestId);
		};
	}, [projectId, catalogSource, versionId, inspectKey]);

	const preview: Loaded<ModpackPreview> =
		source.kind === "file"
			? { status: "ready", value: source.preview }
			: versionsState?.status === "ready" && !versionId
				? { status: "error", error: { code: "content_not_found", message: "" } }
				: inspected && inspected.key === inspectKey
					? inspected.value
					: { status: "loading" };
	const percent = progress && progress.key === inspectKey ? progress.percent : null;
	const ready = preview.status === "ready" ? preview.value : null;
	// Пока читается другая версия, прошлая остаётся неактивной: высота формы меняется один раз.
	const [heldPreview, setHeldPreview] = useState<ModpackPreview | null>(null);
	if (ready && ready !== heldPreview) setHeldPreview(ready);

	const title =
		source.kind === "catalog"
			? source.project.title
			: (source.preview.project?.title ?? source.preview.name);
	const iconUrl =
		source.kind === "catalog" ? source.project.iconUrl : (source.preview.project?.iconUrl ?? null);
	// По умолчанию — иконка модпака; не скачалась — сцена.
	const studio = useCoverStudio(initialScene, iconUrl);
	const autoName = uniqueName(title.slice(0, NAME_MAX).trim() || title, store.instances);
	const name = customName ?? autoName;
	const nameEmpty = name.trim() === "";
	const groupInvalid = submitError?.code === "invalid_name" && submitError.details === "group";
	const nameInvalid = submitError?.code === "invalid_name" && !groupInvalid;
	const showNameError = (nameEmpty && (nameTouched || submitted)) || nameInvalid;

	const optional = ready?.optional ?? [];
	const off = new Set(unchecked && ready && unchecked.token === ready.token ? unchecked.paths : []);
	const toggleOptional = (path: string, checked: boolean) => {
		if (!ready) return;
		const next = new Set(off);
		if (checked) next.delete(path);
		else next.add(path);
		setUnchecked({ token: ready.token, paths: [...next] });
	};

	const areaRef = useRef<HTMLDivElement>(null);
	const submit = async (event?: FormEvent) => {
		event?.preventDefault();
		setSubmitted(true);
		if (!ready || busy || nameEmpty) return;
		// Поля сейчас станут `inert`, фокус из них ушёл бы на body.
		document.getElementById(CONFIRM_ID)?.focus();
		setBusy(true);
		onBusyChange(true);
		setSubmitError(null);
		try {
			await installModpack(
				{
					token: ready.token,
					name: name.trim(),
					group,
					coverChoice: studio.choice(),
					optional: optional.filter((f) => !off.has(f.path)).map((f) => f.path),
				},
				source.kind === "file",
			);
		} catch (err) {
			const error = toAppError(err);
			setSubmitError(error);
			focusAfterBusy.current =
				error.code === "invalid_name" ? (error.details === "group" ? groupId : nameId) : CONFIRM_ID;
		} finally {
			setBusy(false);
			onBusyChange(false);
		}
	};

	const nameId = `${ids}-name`;
	const nameErrorId = `${ids}-name-error`;
	const groupLabelId = `${ids}-group`;
	const groupId = `${ids}-group-field`;
	const sourceName =
		SOURCE_NAMES[
			source.kind === "catalog"
				? source.project.source
				: (source.preview.project?.source ?? fileSource(source.path))
		];

	const nameField = (
		<div className="min-w-0 flex-1">
			<FieldLabel htmlFor={nameId}>{t("modpack.dialog.name")}</FieldLabel>
			<Input
				id={nameId}
				value={name}
				maxLength={NAME_MAX}
				spellCheck={false}
				autoComplete="off"
				aria-invalid={showNameError || undefined}
				aria-describedby={showNameError ? nameErrorId : undefined}
				onChange={(e) => {
					setCustomName(e.target.value);
					if (nameInvalid) setSubmitError(null);
				}}
				onBlur={() => setNameTouched(true)}
			/>
			{showNameError && (
				<Note tone="destructive" id={nameErrorId} className="mt-1.5">
					{nameEmpty
						? t("createInstance.nameRequired")
						: errorText(submitError ?? toAppError(null))}
				</Note>
			)}
		</div>
	);
	const groupField = (
		<div className="min-w-0 flex-1">
			<FieldLabel id={groupLabelId}>{t("modpack.dialog.folder")}</FieldLabel>
			<GroupCombobox
				id={groupId}
				value={group}
				labelledBy={groupLabelId}
				className="h-9 w-full"
				onChange={(next) => {
					setGroup(next);
					if (groupInvalid) setSubmitError(null);
				}}
			/>
			{groupInvalid && submitError && (
				<Note tone="destructive" className="mt-1.5">
					{groupErrorText(submitError)}
				</Note>
			)}
		</div>
	);
	const generalError = submitError && !nameInvalid && !groupInvalid && (
		<Note tone="destructive" role="alert" className="shrink-0">
			{errorText(submitError)}
		</Note>
	);
	const footer = (className?: string) => (
		<DialogFooter className={className}>
			<CancelButton blocked={busy} onClick={() => closeModpackDialog("install")}>
				{t("common.cancel")}
			</CancelButton>
			<MainButton id={CONFIRM_ID} type="submit" icon={Download} busy={busy} blocked={!ready}>
				{t("modpack.dialog.confirm")}
			</MainButton>
		</DialogFooter>
	);

	if (source.kind === "file") {
		const value = source.preview;
		return (
			<FileForm
				value={value}
				file={baseName(source.path)}
				onSubmit={submit}
				busy={busy}
				footer={footer()}
				error={generalError}
				cover={
					<CoverButton
						onClick={() => setCoverOpen(true)}
						picture={<SquareCover art={studio.art} size={64} scale={2} className="rounded-lg" />}
					/>
				}
				dropOff={busy || coverOpen}
				onDropCover={(path) => studio.drop(path)}
				fields={
					<>
						{nameField}
						{groupField}
					</>
				}
				optional={
					value.optional.length > 0 && (
						<OptionalFiles
							files={value.optional}
							off={off}
							onToggle={toggleOptional}
							className="max-h-36"
						/>
					)
				}
				off={off}
				source={
					value.project ? (
						<Note icon={Check}>{t("modpack.dialog.foundOnSource", { source: sourceName })}</Note>
					) : (
						<Note>{t("modpack.dialog.notFoundOnSource", { source: sourceName })}</Note>
					)
				}
			>
				<CoverPickDialog open={coverOpen} onOpenChange={setCoverOpen} studio={studio} />
			</FileForm>
		);
	}

	return (
		<form onSubmit={(e) => void submit(e)} noValidate className="contents">
			<VersionSide
				title={t("modpack.dialog.title")}
				items={versionsState?.status === "ready" ? shownVersions : null}
				keyOf={(v) => v.id}
				searchText={(v) => `${v.number} ${v.name} ${versionTarget(v)}`}
				searchPlaceholder={t("modpack.dialog.findVersion")}
				notFound={t("modpack.dialog.versionNotFound")}
				value={versionId}
				rowHeight={48}
				disabled={busy}
				error={
					versionsState?.status === "error"
						? {
								text: t("modpack.dialog.versionsFailed"),
								onRetry: () => setVersionsAttempt((n) => n + 1),
							}
						: null
				}
				toggle={{
					label: t("modpack.dialog.showUnstable"),
					checked: showUnstable,
					onChange: setUnstable,
				}}
				onChange={setPickedVersion}
				onEnter={() => void submit()}
			>
				{(version, selected) => (
					<SplitRow
						title={version.number}
						badge={version.channel !== "release" && <ChannelChip channel={version.channel} />}
						sub={versionTarget(version)}
						end={!selected && formatDate(new Date(version.publishedAt).toISOString())}
						selected={selected}
					/>
				)}
			</VersionSide>

			<SplitMain ref={areaRef} busy={busy}>
				<DialogDescription className="sr-only">
					{t("modpack.dialog.subtitle", { title })}
				</DialogDescription>
				{/* Кнопки вне `inert`, чтобы фокус не терялся. */}
				<div
					inert={busy || undefined}
					className={cn("flex min-h-0 flex-1 flex-col", busy && "opacity-45")}
				>
					<div className="flex shrink-0 gap-4">
						<SquareCover art={studio.art} size={64} scale={2} className="rounded-lg" />
						<div className="flex min-w-0 flex-1 gap-3">
							{nameField}
							{groupField}
						</div>
					</div>
					<CoverPickField
						studio={studio}
						dropArea={areaRef}
						dropEnabled={!busy}
						className="mt-5 shrink-0"
					/>
					<div className="mt-5 flex min-h-0 flex-1 flex-col">
						{versionsState?.status !== "error" && (
							<PreviewArea
								preview={preview}
								held={heldPreview}
								percent={percent}
								off={off}
								onToggle={toggleOptional}
								onRetry={() => setInspectAttempt((n) => n + 1)}
							/>
						)}
					</div>
				</div>
				{generalError && <div className="pt-2">{generalError}</div>}
				{footer("pt-3")}
			</SplitMain>
		</form>
	);
}

/** Модпак из файла: версия одна, поэтому простая форма без списка. */
function FileForm({
	value,
	file,
	onSubmit,
	busy,
	cover,
	fields,
	optional,
	off,
	source,
	error,
	footer,
	dropOff,
	onDropCover,
	children,
}: {
	value: ModpackPreview;
	file: string;
	onSubmit: (event: FormEvent) => Promise<void>;
	busy: boolean;
	cover: ReactNode;
	fields: ReactNode;
	optional: ReactNode;
	off: Set<string>;
	source: ReactNode;
	error: ReactNode;
	footer: ReactNode;
	dropOff: boolean;
	onDropCover: (path: string) => void;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const areaRef = useRef<HTMLFormElement>(null);
	useCoverDropTarget(areaRef, onDropCover, !dropOff);
	return (
		<>
			<form
				ref={areaRef}
				noValidate
				className="flex min-h-0 flex-col gap-5"
				onSubmit={(e) => void onSubmit(e)}
			>
				<DialogHeader>
					<DialogTitle>{t("modpack.dialog.title")}</DialogTitle>
					<DialogDescription className="truncate">
						{t("modpack.dialog.fromFile", { file })}
					</DialogDescription>
				</DialogHeader>
				<div
					inert={busy || undefined}
					className={cn("flex min-h-0 flex-col gap-5", busy && "opacity-45")}
				>
					<div className="flex shrink-0 gap-4">
						{cover}
						<div className="flex min-w-0 flex-1 gap-3">{fields}</div>
					</div>
					{optional}
					<div className="flex shrink-0 flex-col gap-1.5">
						<p className="truncate text-sm/5">
							{[
								t("modpack.dialog.versionLine", { version: value.versionNumber }),
								previewTarget(value),
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
						<SummaryLine value={value} off={off} />
						{source}
						{value.manualCount > 0 && <ManualWarning count={value.manualCount} />}
					</div>
				</div>
				{error}
				{footer}
			</form>
			{children}
		</>
	);
}

function CoverButton({ picture, onClick }: { picture: ReactNode; onClick: () => void }) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			aria-label={t("instance.settings.cover.change")}
			title={t("instance.settings.cover.change")}
			className="group relative size-16 shrink-0 overflow-clip rounded-lg"
			onClick={onClick}
		>
			{picture}
			<span
				aria-hidden
				className="absolute right-1 bottom-1 flex size-6 items-center justify-center rounded-md bg-cover-scrim/60 text-on-cover transition-colors duration-(--duration-fast) group-hover:bg-cover-scrim/80"
			>
				<Pencil className="size-3.5" />
			</span>
		</button>
	);
}

function PreviewError({ text, onRetry }: { text: string; onRetry: () => void }) {
	const { t } = useTranslation();
	return (
		<div role="alert" className="flex items-start gap-3">
			<CircleAlert className="mt-1.5 shrink-0 text-destructive" />
			<p className="min-w-0 flex-1 py-1.5 text-[13px]/[18px] [overflow-wrap:anywhere]">{text}</p>
			<Button type="button" variant="secondary" size="sm" onClick={onRetry}>
				<RotateCcw />
				{t("common.retry")}
			</Button>
		</div>
	);
}

/** Необязательные файлы или «Что внутри»; ход чтения стоит на месте сводки, ничего не сдвигая. */
function PreviewArea({
	preview,
	held,
	percent,
	off,
	onToggle,
	onRetry,
}: {
	preview: Loaded<ModpackPreview>;
	held: ModpackPreview | null;
	percent: number | null;
	off: Set<string>;
	onToggle: (path: string, checked: boolean) => void;
	onRetry: () => void;
}) {
	const { t } = useTranslation();
	if (preview.status === "error") return <PreviewError text={errorText(preview.error)} onRetry={onRetry} />;
	const pending = preview.status === "loading";
	const value = preview.status === "ready" ? preview.value : held;
	const optional = value?.optional ?? [];
	return (
		<div aria-busy={pending || undefined} className="flex min-h-0 flex-1 flex-col gap-2">
			<div
				inert={pending || undefined}
				className={cn("flex min-h-0 flex-1 flex-col", pending && value && "opacity-50")}
			>
				{!value ? (
					<>
						<FieldLabel>{t("modpack.dialog.inside")}</FieldLabel>
						{[0, 1, 2].map((i) => (
							<div key={i} className="flex h-7 items-center gap-3">
								<Skeleton className="h-3 w-24" />
								<Skeleton className="h-3 w-32" />
							</div>
						))}
					</>
				) : optional.length > 0 ? (
					<OptionalFiles
						files={optional}
						off={off}
						onToggle={onToggle}
						className="min-h-0 flex-1"
					/>
				) : (
					<Facts value={value} />
				)}
			</div>
			{pending ? (
				<ReadingLine percent={percent} />
			) : (
				value && optional.length > 0 && <SummaryLine value={value} off={off} />
			)}
			{!pending && value && value.manualCount > 0 && <ManualWarning count={value.manualCount} />}
		</div>
	);
}

function ReadingLine({ percent }: { percent: number | null }) {
	const { t } = useTranslation();
	return (
		<div className="shrink-0">
			<p className="flex items-center gap-2 text-[13px]/[18px] text-muted-foreground">
				<LoaderCircle className="animate-spin text-primary-text" />
				{percent !== null
					? t("modpack.dialog.readingPercent", { percent: Math.round(percent) })
					: t("modpack.dialog.reading")}
			</p>
			<Progress
				variant="line"
				value={percent === null ? null : percent / 100}
				role="progressbar"
				aria-label={t("modpack.dialog.reading")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent === null ? undefined : Math.round(percent)}
				className="mt-2 h-1"
			/>
		</div>
	);
}

/** Сколько модов и мегабайт останется без снятых файлов. */
function totals(value: ModpackPreview, off: Set<string>) {
	const skipped = value.optional.filter((f) => off.has(f.path));
	// Модом считается только `mods/*.jar`, как в ядре.
	const skippedMods = skipped.filter((f) => f.type === "mod" && f.path.startsWith("mods/")).length;
	return {
		mods: Math.max(0, value.mods - skippedMods),
		bytes: Math.max(0, value.downloadBytes - skipped.reduce((sum, f) => sum + f.size, 0)),
	};
}

function SummaryLine({ value, off }: { value: ModpackPreview; off: Set<string> }) {
	const { t } = useTranslation();
	const { mods, bytes } = totals(value, off);
	return (
		<p className="shrink-0 text-[13px]/[18px] text-muted-foreground">
			{[
				t("modpack.dialog.summary", { count: mods, size: formatBytes(bytes) }),
				value.javaMajor ? t("modpack.dialog.java", { major: value.javaMajor }) : null,
			]
				.filter(Boolean)
				.join(" · ")}
		</p>
	);
}

function Facts({ value }: { value: ModpackPreview }) {
	const { t } = useTranslation();
	const rows: [string, string][] = [
		[t("modpack.dialog.fact.game"), previewTarget(value)],
		[t("modpack.dialog.fact.mods"), formatNumber(value.mods)],
		[t("modpack.dialog.fact.download"), formatBytes(value.downloadBytes)],
	];
	if (value.javaMajor) rows.push(["Java", String(value.javaMajor)]);
	return (
		<>
			<FieldLabel>{t("modpack.dialog.inside")}</FieldLabel>
			<dl>
				{rows.map(([label, text]) => (
					<div key={label} className="flex h-7 items-center text-sm/5">
						<dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
						<dd className="min-w-0 truncate">{text}</dd>
					</div>
				))}
			</dl>
		</>
	);
}

export function ManualWarning({ count, className }: { count: number; className?: string }) {
	const { t } = useTranslation();
	return (
		<Note tone="warning" className={cn("shrink-0", className)}>
			{t("modpack.dialog.manual", { count })}
		</Note>
	);
}

function OptionalFiles({
	files,
	off,
	onToggle,
	className,
}: {
	files: ModpackOptionalFile[];
	off: Set<string>;
	onToggle: (path: string, checked: boolean) => void;
	className?: string;
}) {
	const { t } = useTranslation();
	const labelId = useId();
	const selected = files.length - files.filter((f) => off.has(f.path)).length;
	return (
		<div role="group" aria-labelledby={labelId} className="flex min-h-0 flex-1 flex-col">
			<FieldLabel
				id={labelId}
				end={t("modpack.dialog.optionalCount", { selected, total: files.length })}
			>
				{t("modpack.dialog.optional")}
			</FieldLabel>
			<FadeScroll className={cn("-mx-2 px-2", className)}>
				{files.map((file) => (
					<label
						key={file.path}
						className="-mx-2 flex h-9 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm/5 transition-colors duration-(--duration-fast) hover:bg-(--row-hover)"
					>
						<Checkbox
							checked={!off.has(file.path)}
							onCheckedChange={(value) => onToggle(file.path, value === true)}
						/>
						<ProjectIcon
							url={file.iconUrl}
							type={file.type ?? "mod"}
							size={32}
							className="size-6 rounded-md"
						/>
						<span className="min-w-0 flex-1 truncate">{file.title ?? baseName(file.path)}</span>
						<span className="shrink-0 text-xs/4 text-muted-foreground">
							{formatBytes(file.size)}
						</span>
					</label>
				))}
			</FadeScroll>
		</div>
	);
}
