import { ArrowUpDown, Download, ExternalLink, Info } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { SlowNotice } from "@/components/catalog/slow-notice";
import { CancelButton, FieldLabel, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { SplitContent, SplitMain, SplitRow, VersionSide } from "@/components/dialog-split";
import { FadeScroll } from "@/components/fade-scroll";
import { MarkdownView } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
	catalogApi,
	type ContentItem,
	type ContentSource,
	type ContentVersion,
	type Instance,
} from "@/lib/api";
import { withDeadline } from "@/lib/catalog";
import { contentBusy, installProject, useInstallUi } from "@/lib/content-install";
import { lockText, useContentLock } from "@/lib/content-view";
import {
	closeContentVersion,
	fitsInstance,
	fitsLoader,
	pickVersion,
	restoreContentVersionFocus,
	targetName,
	useContentVersionDialog,
} from "@/lib/content-version";
import { useDownloads } from "@/lib/downloads";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { formatBytes, formatDate } from "@/lib/format";
import { useInstances } from "@/lib/instances";
import { LOADER_NAMES } from "@/lib/loaders";
import { loaderList, versionRange } from "@/lib/project-view";

type Loaded<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error"; error: AppError };

/** Стрелки листают список быстро: описание просим, когда выбор остановился. */
const CHANGELOG_DELAY = 200;

/** Один экземпляр на приложение. */
export function ContentVersionDialog() {
	const dialog = useContentVersionDialog();
	const instance = useInstances().instances.find((i) => i.id === dialog.instanceId) ?? null;
	const contentRef = useRef<HTMLDivElement>(null);
	return (
		<Dialog
			open={dialog.open && Boolean(instance)}
			onOpenChange={(next) => {
				if (!next) closeContentVersion();
			}}
		>
			<SplitContent
				ref={contentRef}
				// Строк ещё нет: фокус на окне, на выбранную его переносит само окно.
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					contentRef.current?.focus();
				}}
				onCloseAutoFocus={restoreContentVersionFocus}
			>
				{instance && dialog.item?.project && (
					<VersionForm
						key={dialog.session}
						instance={instance}
						item={dialog.item}
						project={dialog.item.project}
						returnFocus={dialog.returnFocus}
					/>
				)}
			</SplitContent>
		</Dialog>
	);
}

function VersionForm({
	instance,
	item,
	project,
	returnFocus,
}: {
	instance: Instance;
	item: ContentItem;
	project: NonNullable<ContentItem["project"]>;
	returnFocus: HTMLElement | null;
}) {
	const { t } = useTranslation();
	const rootRef = useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = useState(0);
	const [loaded, setLoaded] = useState<{ key: number; value: Loaded<ContentVersion[]> } | null>(null);
	const [onlyFor, setOnlyFor] = useState(true);
	const [picked, setPicked] = useState<string | null>(null);
	const { source, id: projectId } = project;
	const world = item.world ?? undefined;

	useEffect(() => {
		let alive = true;
		const key = attempt;
		withDeadline(catalogApi.versions({ projectId, source, instanceId: instance.id, world }))
			.then((value) => alive && setLoaded({ key, value: { status: "ready", value } }))
			.catch(
				(err: unknown) =>
					alive && setLoaded({ key, value: { status: "error", error: toAppError(err) } }),
			);
		return () => {
			alive = false;
		};
	}, [projectId, source, instance.id, world, attempt]);

	const versions: Loaded<ContentVersion[]> =
		loaded && loaded.key === attempt ? loaded.value : { status: "loading" };
	const loading = versions.status === "loading";
	const all = versions.status === "ready" ? versions.value : [];
	const target = targetName(instance, item.type);
	const isInstalled = (v: ContentVersion) => v.id === project.versionId;
	const current = all.find(isInstalled) ?? null;
	const fits = (v: ContentVersion) => fitsInstance(v, instance, item.type);
	const fitting = all.filter(fits);
	const shown = onlyFor ? fitting : all;
	const selected =
		shown.find((v) => v.id === picked) ??
		pickVersion(fitting, current?.channel ?? null) ??
		current ??
		(onlyFor ? null : all[0]);

	const lock = useContentLock(instance);
	const busy = contentBusy(useInstallUi(), useDownloads(), instance.id, projectId);
	const installed = Boolean(selected && isInstalled(selected));
	const wrongLoader = Boolean(selected && !fitsLoader(selected, instance, item.type));
	const canInstall = Boolean(selected) && !installed && !wrongLoader && !lock && !busy;

	// Первый раз, когда список пришёл: фокус на выбранной строке, если человек его не переставил.
	const focused = useRef(false);
	useEffect(() => {
		if (loading || focused.current) return;
		focused.current = true;
		const dialog = rootRef.current?.closest("[role=dialog]");
		const active = document.activeElement;
		if (active && active !== dialog && active !== document.body) return;
		rootRef.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true]")?.focus();
	}, [loading]);

	const install = () => {
		if (!canInstall || !selected) return;
		closeContentVersion();
		void installProject(
			{
				instanceId: instance.id,
				project: {
					source,
					id: projectId,
					title: project.title,
					type: item.type,
					iconUrl: project.iconUrl,
					siteOnly: selected.siteOnly,
				},
				versionId: selected.id,
				world: item.world ?? undefined,
			},
			returnFocus,
		);
	};

	return (
		<div ref={rootRef} className="contents">
			<VersionSide
				title={t("contentVersion.title")}
				items={loading ? null : shown}
				keyOf={(v) => v.id}
				searchText={(v) => `${v.number} ${v.name}`}
				searchPlaceholder={t("modpack.dialog.findVersion")}
				notFound={t("modpack.dialog.versionNotFound")}
				value={selected?.id ?? null}
				rowHeight={48}
				error={
					versions.status === "error"
						? { text: errorText(versions.error), onRetry: () => setAttempt((n) => n + 1) }
						: null
				}
				empty={
					<div className="flex flex-1 flex-col items-center justify-center gap-3 px-3 text-center">
						<p role="status" className="text-[13px]/[18px] text-muted-foreground">
							{t("contentVersion.none", { target })}
						</p>
						{all.length > 0 && onlyFor && (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setOnlyFor(false)}
							>
								{t("contentVersion.showAll")}
							</Button>
						)}
					</div>
				}
				toggle={{
					label: t("contentVersion.onlyFor", { target }),
					checked: onlyFor,
					onChange: setOnlyFor,
				}}
				onChange={setPicked}
				onEnter={install}
			>
				{(version, active) => (
					<SplitRow
						title={version.number}
						sub={`${t(`project.versions.chip.${version.channel}`)} · ${formatDate(new Date(version.publishedAt).toISOString())}`}
						end={isInstalled(version) && t("contentVersion.installed")}
						selected={active}
					/>
				)}
			</VersionSide>

			<SplitMain>
				<div className="flex shrink-0 items-center gap-3 pr-8">
					<ProjectIcon url={project.iconUrl} type={item.type} size={40} />
					<div className="min-w-0 flex-1">
						<p className="truncate text-sm/5 font-semibold">{project.title}</p>
						<DialogDescription className="truncate text-[13px]/[18px]">
							{t("contentVersion.current", {
								instance: instance.name,
								version: project.versionNumber,
							})}
						</DialogDescription>
					</div>
				</div>
				{loading ? (
					<div aria-busy className="mt-5 flex min-h-0 flex-1 flex-col gap-3">
						<Skeleton className="h-3 w-32" />
						<Skeleton className="h-3 w-80" />
						<Skeleton className="h-3 w-64" />
						<Skeleton className="h-3 w-72" />
						<div className="mt-auto">
							<SlowNotice loading source={source} />
						</div>
					</div>
				) : selected ? (
					<>
						<Changelog key={selected.id} version={selected} source={source} />
						<Facts version={selected} />
						<VersionNote
							version={selected}
							item={item}
							current={project.versionNumber}
							installed={installed}
							refused={
								!wrongLoader
									? null
									: item.type === "mod" || item.type === "shader"
										? t("contentVersion.wrongLoader", {
												loader: LOADER_NAMES[instance.loader.kind],
											})
										: t("contentVersion.wrongType")
							}
							wrongTarget={fits(selected) ? null : target}
							lock={lock === "running" ? t("contentVersion.gameRunning") : lockText(lock)}
						/>
					</>
				) : null}
				<DialogFooter className="mt-auto pt-4">
					<CancelButton onClick={closeContentVersion}>{t("common.cancel")}</CancelButton>
					<MainButton
						icon={selected?.siteOnly ? ExternalLink : Download}
						blocked={!canInstall}
						onClick={install}
					>
						{selected?.siteOnly ? t("catalog.install.siteOnly") : t("modpack.dialog.confirm")}
					</MainButton>
				</DialogFooter>
			</SplitMain>
		</div>
	);
}

function Changelog({ version, source }: { version: ContentVersion; source: ContentSource }) {
	const { t } = useTranslation();
	const labelId = useId();
	const [attempt, setAttempt] = useState(0);
	const [state, setState] = useState<Loaded<string>>({ status: "loading" });

	useEffect(() => {
		let alive = true;
		const timer = setTimeout(() => {
			withDeadline(catalogApi.version(version.id, source))
				.then((full) => alive && setState({ status: "ready", value: full.changelog?.trim() ?? "" }))
				.catch((err: unknown) => alive && setState({ status: "error", error: toAppError(err) }));
		}, CHANGELOG_DELAY);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [version.id, source, attempt]);

	return (
		<div className="mt-5 flex min-h-0 flex-1 flex-col">
			<FieldLabel id={labelId}>{t("contentVersion.changelog", { version: version.number })}</FieldLabel>
			{state.status === "loading" ? (
				<div aria-busy className="flex flex-col gap-3 pt-1">
					<Skeleton className="h-3 w-80" />
					<Skeleton className="h-3 w-64" />
				</div>
			) : state.status === "error" ? (
				<div className="flex items-start gap-2">
					<Note tone="destructive" role="alert" className="min-w-0 flex-1">
						{errorText(state.error)}
					</Note>
					<QuietButton
						onClick={() => {
							setState({ status: "loading" });
							setAttempt((n) => n + 1);
						}}
					>
						{t("common.retry")}
					</QuietButton>
				</div>
			) : state.value ? (
				<FadeScroll
					tabIndex={0}
					role="region"
					aria-labelledby={labelId}
					className="min-h-0 flex-1 rounded-sm select-text focus-visible:-outline-offset-2"
				>
					<MarkdownView source={state.value} className="md-compact" />
				</FadeScroll>
			) : (
				<p className="text-sm/5 text-muted-foreground">{t("contentVersion.noChangelog")}</p>
			)}
		</div>
	);
}

function Facts({ version }: { version: ContentVersion }) {
	const { t } = useTranslation();
	const file = version.files.find((f) => f.primary) ?? version.files[0];
	const rows: [string, string][] = [
		["Minecraft", versionRange(version.gameVersions)],
		[t("contentVersion.loaders"), loaderList(version.loaders)],
		[t("contentVersion.size"), file ? formatBytes(file.size) : ""],
	];
	return (
		<div className="mt-4 shrink-0">
			<p className="mb-1 text-[13px]/[18px] text-muted-foreground">{t("contentVersion.fits")}</p>
			<dl>
				{rows
					.filter(([, value]) => value)
					.map(([label, value]) => (
						<div key={label} className="flex h-7 items-center text-sm/5">
							<dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
							<dd className="min-w-0 truncate" title={value}>
								{value}
							</dd>
						</div>
					))}
			</dl>
		</div>
	);
}

/** Одна строка о главном: почему нельзя, чем рискует, что заменит. */
function VersionNote({
	version,
	item,
	current,
	installed,
	refused,
	wrongTarget,
	lock,
}: {
	version: ContentVersion;
	item: ContentItem;
	current: string;
	installed: boolean;
	refused: string | null;
	wrongTarget: string | null;
	lock: string | null;
}) {
	const { t } = useTranslation();
	const className = "mt-3 shrink-0";
	if (installed)
		return (
			<Note icon={Info} className={className}>
				{t("contentVersion.isInstalled")}
			</Note>
		);
	if (refused)
		return (
			<Note tone="destructive" className={className}>
				{refused}
			</Note>
		);
	if (lock) return <Note className={className}>{lock}</Note>;
	if (wrongTarget)
		return (
			<Note tone="warning" className={className}>
				{t("contentVersion.wrongTarget", { target: wrongTarget })}
			</Note>
		);
	if (version.channel !== "release")
		return (
			<Note tone="warning" className={className}>
				{t(`contentVersion.${version.channel}`)}
			</Note>
		);
	return (
		<Note icon={ArrowUpDown} className={className}>
			{t(item.type === "mod" ? "contentVersion.replaces" : "contentVersion.replacesFile", {
				version: current,
			})}
		</Note>
	);
}
