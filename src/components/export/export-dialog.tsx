import { FileArchive, Hourglass, Info, Link2, LoaderCircle, Save, WifiOff } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CancelButton, FieldLabel, MainButton, Note } from "@/components/dialog-parts";
import { SplitContent, SplitFailed, SplitMain, SplitSide } from "@/components/dialog-split";
import { FadeScroll } from "@/components/fade-scroll";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
	exportApi,
	type ExportCategory,
	type ExportCategoryInfo,
	type ExportPreview,
	type Instance,
} from "@/lib/api";
import { SOURCE_NAMES } from "@/lib/catalog";
import { toAppError, type AppError } from "@/lib/errors";
import {
	closeExportDialog,
	exportErrorText,
	exportFieldOf,
	restoreExportFocus,
	runExport,
	useExportDialog,
} from "@/lib/export";
import { formatBytes } from "@/lib/format";
import { useInstances } from "@/lib/instances";
import { cn } from "@/lib/utils";

const NAME_MAX = 64;
const VERSION_MAX = 32;
const SUMMARY_MAX = 256;
/** Больше этого файлов в архиве — предупреждаем, что сохранение займёт минуты. */
const LARGE_BYTES = 500 * 1024 * 1024;
const NAME_ID = "export-name";
const CONFIRM_ID = "export-confirm";
/** Где моды могли записать личное. */
const PRIVATE: readonly ExportCategory[] = ["config", "other"];

type Loaded =
	{ status: "loading" } | { status: "ready"; value: ExportPreview } | { status: "error"; error: AppError };

export function ExportDialog() {
	const dialog = useExportDialog();
	const store = useInstances();
	const instance = store.instances.find((i) => i.id === dialog.instanceId) ?? null;
	const [busy, setBusy] = useState(false);
	return (
		<Dialog
			open={dialog.open && Boolean(instance)}
			onOpenChange={(next) => {
				if (!next && !busy) closeExportDialog();
			}}
		>
			<SplitContent
				onCloseAutoFocus={restoreExportFocus}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					const input = document.getElementById(NAME_ID) as HTMLInputElement | null;
					input?.focus();
					input?.select();
				}}
			>
				{instance && <ExportForm key={dialog.session} instance={instance} onBusyChange={setBusy} />}
			</SplitContent>
		</Dialog>
	);
}

/** Какой категории принадлежит файл контента: датапаки в корне — это `config`. */
function categoryOfPath(path: string): ExportCategory {
	const top = path.split("/")[0];
	if (top === "mods" || top === "resourcepacks" || top === "shaderpacks" || top === "saves") return top;
	return "config";
}

function ExportForm({
	instance,
	onBusyChange,
}: {
	instance: Instance;
	onBusyChange: (busy: boolean) => void;
}) {
	const { t } = useTranslation();
	const ids = useId();
	const [attempt, setAttempt] = useState(0);
	const [loaded, setLoaded] = useState<{ key: number; value: Loaded } | null>(null);
	const [name, setName] = useState(instance.name.slice(0, NAME_MAX));
	const [version, setVersion] = useState("1.0.0");
	const [summary, setSummary] = useState("");
	const [include, setInclude] = useState<Set<ExportCategory> | null>(null);
	const [includeDisabled, setIncludeDisabled] = useState(false);
	const [busy, setBusy] = useState(false);
	const [submitError, setSubmitError] = useState<AppError | null>(null);

	useEffect(() => {
		let alive = true;
		const key = attempt;
		exportApi
			.preview(instance.id)
			.then((value) => alive && setLoaded({ key, value: { status: "ready", value } }))
			.catch(
				(err: unknown) =>
					alive && setLoaded({ key, value: { status: "error", error: toAppError(err) } }),
			);
		return () => {
			alive = false;
		};
	}, [instance.id, attempt]);

	const preview: Loaded = loaded && loaded.key === attempt ? loaded.value : { status: "loading" };
	const ready = preview.status === "ready" ? preview.value : null;
	const selected = include ?? new Set(ready?.defaultInclude ?? []);

	const chosen = ready?.categories.filter((c) => selected.has(c.category)) ?? [];
	const chosenDisabled = chosen.some((c) => c.disabled > 0);

	const toggle = (category: ExportCategory, on: boolean) => {
		const next = new Set(selected);
		if (on) next.add(category);
		else next.delete(category);
		setInclude(next);
	};

	const nameEmpty = !name.trim();
	const versionEmpty = !version.trim();
	const field = submitError ? exportFieldOf(submitError) : null;
	// Название пустое, только если его стёр сам человек: по умолчанию стоит имя сборки.
	const nameError = nameEmpty
		? t("export.nameRequired")
		: field === "name"
			? t("export.nameInvalid")
			: null;
	const versionError = versionEmpty
		? t("export.versionRequired")
		: field === "version"
			? t("export.versionInvalid")
			: null;
	const summaryError = field === "summary" ? t("export.summaryInvalid") : null;
	const generalError = submitError && !field ? exportErrorText(submitError) : null;
	const canSubmit = Boolean(ready) && !nameEmpty && !versionEmpty && !busy;

	const submit = async () => {
		if (!canSubmit || !ready) return;
		// Поля сейчас станут `inert`, фокус из них ушёл бы на body.
		document.getElementById(CONFIRM_ID)?.focus();
		setBusy(true);
		onBusyChange(true);
		setSubmitError(null);
		try {
			await runExport({
				id: instance.id,
				name: name.trim(),
				version: version.trim(),
				summary: summary.trim(),
				include: chosen.map((c) => c.category),
				includeDisabled: chosenDisabled && includeDisabled,
			});
		} catch (err) {
			const error = toAppError(err);
			if (error.code !== "cancelled") setSubmitError(error);
		} finally {
			setBusy(false);
			onBusyChange(false);
		}
	};

	const nameErrorId = `${ids}-name-error`;
	const versionErrorId = `${ids}-version-error`;
	const summaryId = `${ids}-summary`;
	const summaryErrorId = `${ids}-summary-error`;
	const listLabelId = `${ids}-list`;

	return (
		<form
			noValidate
			className="contents"
			onSubmit={(e) => {
				e.preventDefault();
				void submit();
			}}
		>
			<SplitSide inert={busy || undefined} className={cn("w-[340px]", busy && "opacity-45")}>
				<DialogTitle className="px-3">{t("export.title")}</DialogTitle>
				<DialogDescription className="sr-only">
					{t("export.description", { name: instance.name })}
				</DialogDescription>
				{preview.status === "error" ? (
					<SplitFailed
						text={exportErrorText(preview.error)}
						onRetry={() => setAttempt((n) => n + 1)}
					/>
				) : (
					<>
						<p
							id={listLabelId}
							className="mt-4 mb-1.5 px-3 text-[13px]/[18px] text-muted-foreground"
						>
							{t("export.include")}
						</p>
						{ready ? (
							<CategoryList
								preview={ready}
								labelledBy={listLabelId}
								selected={selected}
								includeDisabled={includeDisabled}
								onToggle={toggle}
								onToggleDisabled={setIncludeDisabled}
							/>
						) : (
							<div aria-busy aria-labelledby={listLabelId}>
								{[0, 1, 2, 3, 4, 5, 6].map((i) => (
									<div key={i} className="flex h-9 items-center gap-2.5 px-3">
										<Skeleton className="size-[18px]" />
										<Skeleton className="h-3.5 w-28" />
										<Skeleton className="ml-auto h-3 w-24" />
									</div>
								))}
							</div>
						)}
					</>
				)}
			</SplitSide>

			<SplitMain busy={busy}>
				<div
					inert={busy || undefined}
					className={cn("flex min-h-0 flex-1 flex-col gap-4", busy && "opacity-45")}
				>
					<div className="shrink-0">
						<div className="grid grid-cols-[minmax(0,1fr)_112px] gap-3">
							<div className="min-w-0">
								<FieldLabel htmlFor={NAME_ID}>{t("export.name")}</FieldLabel>
								<Input
									id={NAME_ID}
									value={name}
									maxLength={NAME_MAX}
									spellCheck={false}
									autoComplete="off"
									aria-invalid={Boolean(nameError) || undefined}
									aria-describedby={nameError ? nameErrorId : undefined}
									onChange={(e) => {
										setName(e.target.value);
										if (field === "name") setSubmitError(null);
									}}
								/>
							</div>
							<div>
								<FieldLabel htmlFor={`${ids}-version`}>{t("export.version")}</FieldLabel>
								<Input
									id={`${ids}-version`}
									value={version}
									maxLength={VERSION_MAX}
									spellCheck={false}
									autoComplete="off"
									aria-invalid={Boolean(versionError) || undefined}
									aria-describedby={versionError ? versionErrorId : undefined}
									onChange={(e) => {
										setVersion(e.target.value);
										if (field === "version") setSubmitError(null);
									}}
								/>
							</div>
						</div>
						{nameError && (
							<Note tone="destructive" id={nameErrorId} className="mt-1.5">
								{nameError}
							</Note>
						)}
						{versionError && (
							<Note tone="destructive" id={versionErrorId} className="mt-1.5">
								{versionError}
							</Note>
						)}
					</div>

					{/* Описание забирает всё свободное место: пустоты под ним нет. */}
					<div className="flex min-h-20 flex-1 flex-col">
						<FieldLabel htmlFor={summaryId} end={t("export.optional")}>
							{t("export.summary")}
						</FieldLabel>
						<Textarea
							id={summaryId}
							value={summary}
							maxLength={SUMMARY_MAX}
							placeholder={t("export.summaryPlaceholder")}
							aria-invalid={Boolean(summaryError) || undefined}
							aria-describedby={summaryError ? summaryErrorId : undefined}
							frameClassName="min-h-14 flex-1"
							className="field-sizing-fixed h-full min-h-0 resize-none"
							onKeyDown={(e) => {
								// Переводов строк в описании нет, Enter — главная кнопка.
								if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
								e.preventDefault();
								void submit();
							}}
							onChange={(e) => {
								setSummary(e.target.value.replace(/[\r\n]+/g, " "));
								if (field === "summary") setSubmitError(null);
							}}
						/>
						{summaryError && (
							<Note tone="destructive" id={summaryErrorId} className="mt-1.5">
								{summaryError}
							</Note>
						)}
					</div>

					{ready ? (
						<Summary preview={ready} chosen={chosen} includeDisabled={includeDisabled} />
					) : (
						preview.status === "loading" && (
							<div aria-busy className="flex shrink-0 flex-col gap-2">
								<FieldLabel className="mb-0">{t("export.result")}</FieldLabel>
								<p
									role="status"
									className="flex items-center gap-2 text-[13px]/[18px] text-muted-foreground"
								>
									<LoaderCircle className="shrink-0 animate-spin text-primary-text" />
									{t("export.stage.metadata")}
								</p>
								<Skeleton className="h-3 w-56" />
							</div>
						)
					)}
				</div>

				{generalError && (
					<Note tone="destructive" role="alert" className="shrink-0 pt-3">
						{generalError}
					</Note>
				)}
				<DialogFooter className="pt-4">
					<CancelButton blocked={busy} onClick={closeExportDialog}>
						{t("common.cancel")}
					</CancelButton>
					<MainButton id={CONFIRM_ID} type="submit" icon={Save} busy={busy} blocked={!canSubmit}>
						{t("export.save")}
					</MainButton>
				</DialogFooter>
			</SplitMain>
		</form>
	);
}

function CategoryList({
	preview,
	labelledBy,
	selected,
	includeDisabled,
	onToggle,
	onToggleDisabled,
}: {
	preview: ExportPreview;
	labelledBy: string;
	selected: Set<ExportCategory>;
	includeDisabled: boolean;
	onToggle: (category: ExportCategory, on: boolean) => void;
	onToggleDisabled: (on: boolean) => void;
}) {
	const { t } = useTranslation();
	const filesMeta = (count: number, bytes: number) =>
		`${t("export.files", { count })} · ${formatBytes(bytes)}`;
	if (!preview.categories.length) {
		return <p className="px-3 text-[13px]/[18px] text-muted-foreground">{t("export.empty")}</p>;
	}
	const hasDisabled = preview.categories.some((c) => c.disabled > 0);
	const chosen = preview.categories.filter((c) => selected.has(c.category));
	const disabledFiles = chosen.reduce((sum, c) => sum + c.disabled, 0);
	const disabledBytes = chosen.reduce((sum, c) => sum + c.disabledBytes, 0);
	return (
		<FadeScroll role="group" aria-labelledby={labelledBy} className="min-h-0 flex-1">
			{preview.categories.map((info) => {
				const enabled = info.files + info.linked;
				return (
					<CheckRow
						key={info.category}
						label={t(`export.category.${info.category}`)}
						hint={
							!enabled
								? t("export.onlyDisabled")
								: PRIVATE.includes(info.category)
									? t("export.otherHint")
									: undefined
						}
						meta={
							enabled
								? filesMeta(enabled, info.bytes + info.linkedBytes)
								: filesMeta(info.disabled, info.disabledBytes)
						}
						checked={selected.has(info.category)}
						onChange={(on) => onToggle(info.category, on)}
					/>
				);
			})}
			{hasDisabled && (
				<div className="mt-2">
					<CheckRow
						label={t("export.disabledContent")}
						meta={
							disabledFiles ? filesMeta(disabledFiles, disabledBytes) : t("export.disabledNone")
						}
						checked={includeDisabled && disabledFiles > 0}
						disabled={!disabledFiles}
						onChange={onToggleDisabled}
					/>
				</div>
			)}
		</FadeScroll>
	);
}

function CheckRow({
	label,
	hint,
	meta,
	checked,
	disabled = false,
	onChange,
}: {
	label: string;
	hint?: string;
	meta: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (on: boolean) => void;
}) {
	return (
		<label
			className={cn(
				"flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm/5 transition-colors duration-(--duration-fast)",
				disabled ? "opacity-45" : "cursor-pointer hover:bg-(--row-hover)",
			)}
		>
			<Checkbox
				checked={checked}
				disabled={disabled}
				className="disabled:opacity-100"
				onCheckedChange={(value) => onChange(value === true)}
			/>
			<span className="min-w-0 truncate">{label}</span>
			{hint && (
				<Tooltip>
					<TooltipTrigger asChild>
						<button
							type="button"
							aria-label={hint}
							className="flex size-5 shrink-0 cursor-default items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
							onClick={(event) => event.preventDefault()}
						>
							<Info className="size-3.5" />
						</button>
					</TooltipTrigger>
					<TooltipContent className="max-w-72">{hint}</TooltipContent>
				</Tooltip>
			)}
			<span className="ml-auto shrink-0 text-xs/4 text-muted-foreground">{meta}</span>
		</label>
	);
}

function Summary({
	preview,
	chosen,
	includeDisabled,
}: {
	preview: ExportPreview;
	/** Отмеченные категории: всё считается только по ним. */
	chosen: ExportCategoryInfo[];
	includeDisabled: boolean;
}) {
	const { t } = useTranslation();
	const embeddedId = useId();
	const linked = chosen.reduce((sum, c) => sum + c.linked, 0);
	const files = chosen.reduce((sum, c) => sum + c.files + (includeDisabled ? c.disabled : 0), 0);
	const bytes = chosen.reduce((sum, c) => sum + c.bytes + (includeDisabled ? c.disabledBytes : 0), 0);
	const embedded = preview.embedded.filter((f) =>
		chosen.some((c) => c.category === categoryOfPath(f.path)),
	);
	if (!linked && !files)
		return (
			<Note icon={Info} className="shrink-0">
				{t("export.nothingChosen")}
			</Note>
		);
	return (
		<div className="flex min-h-0 flex-col gap-4">
			<div className="flex shrink-0 flex-col gap-1.5">
				<FieldLabel className="mb-0">{t("export.result")}</FieldLabel>
				{preview.offline
					? embedded.length > 0 && <Note icon={WifiOff}>{t("export.offline")}</Note>
					: linked > 0 && <Note icon={Link2}>{t("export.linked", { count: linked })}</Note>}
				{files > 0 && (
					<Note icon={FileArchive}>
						{t("export.embeddedFiles", { count: files, size: formatBytes(bytes) })}
					</Note>
				)}
				{bytes > LARGE_BYTES && <Note icon={Hourglass}>{t("export.large")}</Note>}
				{chosen.some((c) => PRIVATE.includes(c.category)) && (
					<Note icon={Info}>{t("export.otherHint")}</Note>
				)}
			</div>
			{!preview.offline && embedded.length > 0 && (
				// Примечаний много — список сжимается, а не заезжает под кнопки.
				<div className="flex min-h-12 flex-col">
					<FieldLabel id={embeddedId} end={embedded.length}>
						{t("export.notOnModrinth")}
					</FieldLabel>
					<FadeScroll
						role="group"
						aria-labelledby={embeddedId}
						tabIndex={embedded.length > 3 ? 0 : undefined}
						className="max-h-21 min-h-0 focus-visible:-outline-offset-2"
					>
						{embedded.map((file) => (
							<div
								key={file.path}
								title={file.path}
								className="flex h-7 items-center gap-3 text-sm/5"
							>
								<span className="min-w-0 flex-1 truncate">
									{file.path.split("/").pop() ?? file.path}
								</span>
								<span className="shrink-0 text-xs/4 text-muted-foreground">
									{file.source ? SOURCE_NAMES[file.source] : t("export.manualFile")}
								</span>
								<span className="w-14 shrink-0 text-right text-xs/4 text-muted-foreground tabular-nums">
									{formatBytes(file.size)}
								</span>
							</div>
						))}
					</FadeScroll>
				</div>
			)}
		</div>
	);
}
