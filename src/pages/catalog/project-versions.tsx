import { ChevronRight, OctagonX, RotateCcw } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChannelBadge } from "@/components/catalog/channel-badge";
import { Clamped } from "@/components/catalog/clamped";
import { fieldClass } from "@/components/catalog/field-style";
import { LoaderSelect } from "@/components/catalog/filter-field";
import { GameVersionPicker } from "@/components/catalog/game-version-picker";
import { SlowNotice } from "@/components/catalog/slow-notice";
import { CenteredState } from "@/components/centered-state";
import { MarkdownView } from "@/components/markdown";
import { Segments } from "@/components/segments";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useProjectScroll } from "@/hooks/use-project-scroll";
import {
	catalogApi,
	type ContentSource,
	type ContentVersion,
	type Instance,
	type VersionChannel,
} from "@/lib/api";
import {
	instanceLoaders,
	isUnreachable,
	SOURCE_NAMES,
	visibleLoaders,
	withDeadline,
	type CatalogType,
} from "@/lib/catalog";
import { errorText, toAppError } from "@/lib/errors";
import { formatAgo, formatBytes, formatCompact, formatDateTime, formatNumber } from "@/lib/format";
import { compareGameVersions } from "@/lib/loaders";
import type { ProjectLayout } from "@/lib/project-layout";
import type { Loaded } from "@/lib/project-page";
import { loaderList, loaderName } from "@/lib/project-view";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { projectPanel, projectScroll } from "@/pages/catalog/project-panel";

type Channel = "all" | VersionChannel;

const PAGE = 50;
const SKELETONS = 8;
const CHANNELS: Channel[] = ["all", "release", "beta", "alpha"];
/** Уже — без загрузчиков и загрузок, канал списком. */
const WIDE_FROM = 800;
const CHANGELOG_HEIGHT = 280;

function compactVersions(versions: string[]): string {
	const sorted = [...versions].sort(compareGameVersions);
	if (sorted.length <= 2) return sorted.join(", ");
	return `${sorted[sorted.length - 1]} – ${sorted[0]}`;
}

/** `focusVersionId` — фильтры не прячут эту версию, строка раскрыта и в фокусе; `anyInstance` — «Только для …» выключено. */
export function ProjectVersions({
	type,
	source,
	versions,
	instance,
	onRetry,
	action,
	focusVersionId,
	anyInstance = false,
	projectId,
	layout,
}: {
	type: CatalogType;
	source: ContentSource;
	versions: Loaded<ContentVersion[]>;
	instance: Instance | null;
	onRetry: () => void;
	action: (version: ContentVersion) => ReactNode;
	focusVersionId?: string;
	anyInstance?: boolean;
	projectId: string;
	layout: ProjectLayout;
}) {
	const { t } = useTranslation();
	const all = versions.status === "ready" ? versions.value : [];
	const hasRelease = all.some((v) => v.channel === "release");
	const focused = focusVersionId ? all.find((v) => v.id === focusVersionId) : undefined;
	const fitsInstance = (v: ContentVersion) => {
		if (!instance) return true;
		if (!v.gameVersions.includes(instance.gameVersion)) return false;
		const wanted = instanceLoaders(type, instance);
		return !(type === "mod" && wanted.length && !v.loaders.some((l) => wanted.includes(l)));
	};
	const [channel, setChannel] = useState<Channel | null>(() =>
		focused && focused.channel !== "release" ? "all" : null,
	);
	const [gameVersion, setGameVersion] = useState<string | null>(null);
	const [loader, setLoader] = useState<string | null>(null);
	const [onlyFor, setOnlyFor] = useState(() => !anyInstance && !(focused && !fitsInstance(focused)));
	const [limit, setLimit] = useState(PAGE);
	const scrollRef = useRef<HTMLDivElement>(null);
	useProjectScroll(scrollRef, projectId, "versions", versions.status === "ready");
	const showSkeleton = useDelayedFlag(versions.status === "loading", 150);
	const wide = layout.inner >= WIDE_FROM;
	const listRef = useRef<HTMLUListElement>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const retryRef = useRef<HTMLButtonElement>(null);
	const retrying = useRef(false);
	const activeChannel: Channel = channel ?? (hasRelease ? "release" : "all");
	const locked = Boolean(instance && onlyFor);
	const loaders = [...new Set(all.flatMap((v) => visibleLoaders(v.loaders)))];

	const filtered = all.filter((v) => {
		if (activeChannel !== "all" && v.channel !== activeChannel) return false;
		if (locked) return fitsInstance(v);
		if (gameVersion && !v.gameVersions.includes(gameVersion)) return false;
		if (loader && !v.loaders.includes(loader)) return false;
		return true;
	});
	const focusIndex = focused ? filtered.indexOf(focused) : -1;
	const shown = filtered.slice(0, Math.max(limit, focusIndex + 1));

	const scrolledRef = useRef(false);
	useLayoutEffect(() => {
		if (scrolledRef.current || !focusVersionId) return;
		const trigger = listRef.current?.querySelector<HTMLElement>(
			`[data-version-id="${CSS.escape(focusVersionId)}"] [data-version-trigger]`,
		);
		if (!trigger) return;
		scrolledRef.current = true;
		trigger.focus({ preventScroll: true });
		trigger.scrollIntoView({ block: "center" });
	});

	// «Повторить» пропадает на время загрузки: фокус ждёт на вкладке, при новой ошибке возвращается.
	useLayoutEffect(() => {
		if (!retrying.current || versions.status === "loading") return;
		retrying.current = false;
		if (versions.status === "error") retryRef.current?.focus();
	}, [versions.status]);

	if (versions.status === "loading") {
		return (
			<section ref={rootRef} tabIndex={-1} aria-busy className={cn(projectPanel, "p-5 outline-none")}>
				<SlowNotice loading source={source} />
				{showSkeleton &&
					Array.from({ length: SKELETONS }, (_, i) => (
						<div key={i} className="flex h-13 items-center gap-4">
							<Skeleton className="h-4 w-1/4" />
							<Skeleton className="h-3.5 w-1/5" />
							<Skeleton className="ml-auto h-3.5 w-24" />
						</div>
					))}
			</section>
		);
	}
	if (versions.status === "error") {
		const unreachable = isUnreachable(versions.error);
		return (
			<section ref={rootRef} tabIndex={-1} className={cn(projectPanel, "outline-none")}>
				<CenteredState
					icon={OctagonX}
					tone="destructive"
					heading="h2"
					title={
						unreachable
							? t("catalog.error.unreachableTitle", { source: SOURCE_NAMES[source] })
							: t("project.versions.failed")
					}
					description={
						unreachable ? t("catalog.error.unreachableDescription") : errorText(versions.error)
					}
					action={
						<Button
							ref={retryRef}
							variant="outline"
							onClick={() => {
								retrying.current = true;
								rootRef.current?.focus();
								onRetry();
							}}
						>
							<RotateCcw />
							{t("common.retry")}
						</Button>
					}
				/>
			</section>
		);
	}

	const pickChannel = (value: string) => {
		setChannel(value as Channel);
		setLimit(PAGE);
	};
	const hint = locked && instance ? t("project.versions.onlyFor", { name: instance.name }) : undefined;
	const instanceLoader = instance && locked ? instanceLoaders(type, instance)[0] : undefined;

	return (
		<section ref={rootRef} tabIndex={-1} className={cn(projectPanel, "outline-none")}>
			<div className="box-content flex h-9 shrink-0 items-center gap-2 px-5 pt-5">
				<GameVersionPicker
					value={locked && instance ? instance.gameVersion : gameVersion}
					onChange={(value) => {
						setGameVersion(value);
						setLimit(PAGE);
					}}
					hint={hint}
					locked={locked}
					className="w-27.5"
				/>
				{loaders.length > 1 && (
					<LoaderSelect
						value={locked ? (instanceLoader ?? null) : loader}
						options={loaders}
						nameOf={loaderName}
						onChange={(value) => {
							setLoader(value);
							setLimit(PAGE);
						}}
						hint={hint}
						locked={locked}
						className="w-32"
					/>
				)}
				{wide ? (
					<Segments
						label={t("project.versions.channelLabel")}
						value={activeChannel}
						onChange={pickChannel}
						layoutId="project-channel"
						options={CHANNELS.map((c) => ({
							value: c,
							content: t(`project.versions.channel.${c}`),
						}))}
					/>
				) : (
					<Select value={activeChannel} onValueChange={pickChannel}>
						<SelectTrigger
							aria-label={`${t("project.versions.channelLabel")}: ${t(`project.versions.channel.${activeChannel}`)}`}
							className={fieldClass}
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent position="popper">
							{CHANNELS.map((c) => (
								<SelectItem key={c} value={c}>
									{t(`project.versions.channel.${c}`)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				)}
				{instance && (
					<label className="ml-auto flex min-w-0 items-center gap-2 pl-2 text-sm font-medium">
						<span className="min-w-0 truncate" onPointerEnter={titleIfTruncated}>
							{t("project.versions.onlyFor", { name: instance.name })}
						</span>
						<Switch checked={onlyFor} onCheckedChange={setOnlyFor} />
					</label>
				)}
			</div>
			<div ref={scrollRef} className={cn(projectScroll, "pt-3")}>
				{shown.length === 0 ? (
					<div className="flex flex-col items-center gap-3 py-12 text-sm text-muted-foreground">
						<p role="status">{t("project.versions.empty")}</p>
						<Button
							variant="outline"
							onClick={() => {
								setOnlyFor(false);
								setGameVersion(null);
								setLoader(null);
								setChannel("all");
								rootRef.current?.focus();
							}}
						>
							{t("project.versions.showAll")}
						</Button>
					</div>
				) : (
					<ul ref={listRef}>
						{shown.map((version) => (
							<VersionRow
								key={version.id}
								version={version}
								source={source}
								wide={wide}
								action={action(version)}
								defaultOpen={version.id === focusVersionId}
							/>
						))}
					</ul>
				)}
				{filtered.length > shown.length && (
					<div className="mt-3 flex justify-center">
						<Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>
							{t("project.versions.more")}
						</Button>
					</div>
				)}
			</div>
		</section>
	);
}

/** Шапки у столбцов нет: подпись слышна только в чтении с экрана. */
function Cell({ label, title, children }: { label: string; title?: string; children: string }) {
	if (!children) return <span />;
	return (
		<span className="truncate" title={title} onPointerEnter={title ? undefined : titleIfTruncated}>
			<span className="sr-only">{label}: </span>
			{children}
		</span>
	);
}

function VersionRow({
	version,
	source,
	wide,
	action,
	defaultOpen,
}: {
	version: ContentVersion;
	source: ContentSource;
	wide: boolean;
	action: ReactNode;
	defaultOpen: boolean;
}) {
	const { t } = useTranslation();
	const id = useId();
	const [open, setOpen] = useState(defaultOpen);
	return (
		<li data-version-id={version.id}>
			<div
				className={cn(
					"group/tile row-plate -mx-2 grid h-13 items-center gap-4 pr-1 pl-2 text-[13px]/[18px] text-muted-foreground",
					wide
						? "grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_72px_116px]"
						: "grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_116px]",
				)}
			>
				<button
					type="button"
					data-link
					data-version-trigger
					aria-expanded={open}
					aria-controls={open ? id : undefined}
					aria-label={t("project.versions.expand", { version: version.number })}
					className="flex min-w-0 items-center gap-2 text-left text-foreground outline-none after:absolute after:inset-0"
					onClick={() => setOpen((value) => !value)}
				>
					<ChevronRight
						className={cn(
							"shrink-0 text-muted-foreground transition-transform duration-(--duration-fast)",
							open && "rotate-90",
						)}
					/>
					<span className="truncate text-sm font-semibold" title={version.number}>
						{version.number}
					</span>
					<ChannelBadge channel={version.channel} />
				</button>
				<Cell label={t("project.versions.col.game")}>{compactVersions(version.gameVersions)}</Cell>
				{wide && <Cell label={t("project.versions.col.loaders")}>{loaderList(version.loaders)}</Cell>}
				<Cell label={t("project.versions.col.published")} title={formatDateTime(version.publishedAt)}>
					{formatAgo(version.publishedAt)}
				</Cell>
				{wide && (
					<Cell label={t("project.versions.col.downloads")} title={formatNumber(version.downloads)}>
						{formatCompact(version.downloads)}
					</Cell>
				)}
				{action}
			</div>
			{open && (
				<div id={id}>
					<VersionDetails version={version} source={source} />
				</div>
			)}
		</li>
	);
}

function VersionDetails({ version, source }: { version: ContentVersion; source: ContentSource }) {
	const { t } = useTranslation();
	const [full, setFull] = useState<Loaded<ContentVersion>>({ status: "loading" });

	useEffect(() => {
		let alive = true;
		withDeadline(catalogApi.version(version.id, source))
			.then((value) => alive && setFull({ status: "ready", value }))
			.catch((err: unknown) => alive && setFull({ status: "error", error: toAppError(err) }));
		return () => {
			alive = false;
		};
	}, [version.id, source]);

	return (
		<div className="flex flex-col gap-4 pt-1 pr-1 pb-5 pl-8 text-[13px]/[18px]">
			<div className="select-text">
				<h3 className="mb-1.5 text-sm font-semibold">{t("project.versions.changelog")}</h3>
				{full.status === "loading" ? (
					<div aria-busy>
						<Skeleton className="h-3.5 w-[60%]" />
						<Skeleton className="mt-2 h-3.5 w-[40%]" />
					</div>
				) : full.status === "error" ? (
					<p className="flex items-start gap-1.5 text-destructive">
						<OctagonX className="mt-px shrink-0" />
						<span className="min-w-0">{errorText(full.error)}</span>
					</p>
				) : full.value.changelog?.trim() ? (
					<Clamped max={CHANGELOG_HEIGHT} expandable>
						<MarkdownView source={full.value.changelog} className="max-w-[920px]!" />
					</Clamped>
				) : (
					<p className="text-muted-foreground">{t("project.versions.noChangelog")}</p>
				)}
			</div>
			<div className="flex gap-3">
				<h3 className="shrink-0 font-semibold">{t("project.versions.files")}</h3>
				<ul className="flex min-w-0 flex-col gap-1">
					{version.files.map((file) => (
						<li key={file.name} className="flex gap-3">
							<span className="min-w-0 truncate font-mono select-text" title={file.name}>
								{file.name}
							</span>
							<span className="shrink-0 text-muted-foreground">{formatBytes(file.size)}</span>
						</li>
					))}
				</ul>
			</div>
		</div>
	);
}
