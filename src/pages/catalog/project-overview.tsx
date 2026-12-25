import { ChevronRight, User } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChannelBadge } from "@/components/catalog/channel-badge";
import { Clamped } from "@/components/catalog/clamped";
import { InstallButton } from "@/components/catalog/install-button";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { MarkdownView } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjectScroll } from "@/hooks/use-project-scroll";
import { catalogApi, type ContentVersion, type Instance, type Project } from "@/lib/api";
import { openProject, setCatalogContext, SLOW_AFTER, withDeadline, type CatalogType } from "@/lib/catalog";
import { findProjectItem, useInstanceContent } from "@/lib/content";
import { formatAgo } from "@/lib/format";
import { OVERVIEW_GAP, overviewLayout, type ProjectLayout } from "@/lib/project-layout";
import { useDeps, type DepsState, type Loaded } from "@/lib/project-page";
import { contentRefOf, isShortBody, repeatsLead } from "@/lib/project-view";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { projectPanel, projectScroll } from "@/pages/catalog/project-panel";
import { ShotStrip } from "@/pages/catalog/project-gallery";

const LATEST = 3;
const LATEST_LONG = 9;
const RECOMMENDED = 4;
/** «Нужны ещё» и «Советуют» одним рядом, когда правой колонки нет. */
const ROW_COLUMNS = 3;
/** 12 строк. */
const NEWS_HEIGHT = 288;

export function ProjectOverview({
	project,
	versions,
	version,
	instance,
	type,
	layout,
	onOpenVersions,
}: {
	project: Project;
	versions: Loaded<ContentVersion[]>;
	/** Её поставит кнопка. */
	version: ContentVersion | undefined;
	instance: Instance | null;
	type: CatalogType;
	layout: ProjectLayout;
	onOpenVersions: (versionId?: string) => void;
}) {
	const { t } = useTranslation();
	const scrollRef = useRef<HTMLDivElement>(null);
	useProjectScroll(scrollRef, project.id, "description");
	const { body, description } = project;
	const short = useMemo(() => isShortBody(body), [body]);
	const lead = useMemo(() => !repeatsLead(body, description), [body, description]);
	const { shots, aside } = overviewLayout(layout.inner, short);
	const roomy = short && aside === 400;
	const deps = type !== "modpack" && version && (
		<Deps project={project} version={version} instance={instance} row={aside === 0} />
	);
	const team = project.team.length > 1 && <Team team={project.team} />;

	return (
		<section className={projectPanel}>
			<div ref={scrollRef} className={projectScroll}>
				<ShotStrip project={project} places={shots} width={layout.inner} />
				{aside === 0 && deps}
				<div className="flex items-start" style={{ gap: OVERVIEW_GAP }}>
					<div className="min-w-0 flex-1 select-text">
						{lead && (
							<p className="mb-4 line-clamp-3 max-w-[920px] text-base/6 font-medium">
								{description}
							</p>
						)}
						{body.trim() ? (
							<MarkdownView source={body} className="max-w-[920px]!" />
						) : (
							!lead && (
								<p className="text-sm text-muted-foreground">
									{t("project.emptyDescription")}
								</p>
							)
						)}
						{roomy && version && (
							<WhatsNew
								key={version.id}
								version={version}
								project={project}
								onOpen={onOpenVersions}
							/>
						)}
						{aside === 0 && team && <div className="mt-8">{team}</div>}
					</div>
					{aside > 0 && (
						<aside className="flex shrink-0 flex-col gap-6" style={{ width: aside }}>
							{deps}
							<LatestVersions
								versions={versions}
								limit={roomy ? LATEST_LONG : LATEST}
								onOpen={onOpenVersions}
							/>
							{team}
						</aside>
					)}
				</div>
			</div>
		</section>
	);
}

function Block({
	title,
	action,
	className,
	children,
}: {
	title: string;
	action?: ReactNode;
	className?: string;
	children: ReactNode;
}) {
	return (
		<section aria-label={title} className={cn("min-w-0", className)}>
			<div className="flex h-7 items-center justify-between gap-3">
				<h2 className="truncate text-[15px]/6 font-semibold">{title}</h2>
				{action}
			</div>
			<div className="mt-1">{children}</div>
		</section>
	);
}

function MoreButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<Button
			variant="ghost"
			size="xs"
			className="-mr-1.5 shrink-0 gap-0.5 pr-1.5 font-normal"
			onClick={onClick}
		>
			{label}
			<ChevronRight />
		</Button>
	);
}

/** Не ответившие и пустые списки не занимают места. */
function isEmpty(deps: DepsState) {
	return deps.status === "ready" && deps.value.length === 0;
}

function Deps({
	project,
	version,
	instance,
	row,
}: {
	project: Project;
	version: ContentVersion;
	instance: Instance | null;
	row: boolean;
}) {
	const { t } = useTranslation();
	const content = useInstanceContent(instance?.id ?? null);
	const needs = useDeps(version, project.source, "required");
	const recommends = useDeps(version, project.source, "optional");
	const noNeeds = isEmpty(needs);
	const noRecommends = isEmpty(recommends);
	if (noNeeds && noRecommends) return null;
	const needsSpan = noRecommends ? ROW_COLUMNS : 1;
	const needsList = !noNeeds && (
		<DepList
			title={t("project.needs")}
			deps={needs}
			limit={row ? needsSpan : Infinity}
			columns={row ? needsSpan : 1}
			noteOf={(dep) =>
				findProjectItem(content, dep.id)
					? t("project.needsState.installed")
					: dep.siteOnly
						? t("project.needsState.site")
						: t("project.needsState.together")
			}
		/>
	);
	const recommendsSpan = noNeeds ? ROW_COLUMNS : ROW_COLUMNS - 1;
	const recommendsList = !noRecommends && (
		<DepList
			title={t("project.recommends")}
			deps={recommends}
			limit={row ? recommendsSpan : RECOMMENDED}
			columns={row ? recommendsSpan : 1}
			noteOf={(dep) => dep.description}
			action={(dep) => (
				<InstallButton
					compact
					project={contentRefOf(dep)}
					instance={instance}
					onPickInstance={(id) => setCatalogContext(id, { persist: true })}
					onIncompatibleClick={() => openProject(dep, dep.type)}
				/>
			)}
		/>
	);
	return row ? (
		<div className="mb-5 grid grid-cols-3 items-start gap-x-5">
			{needsList}
			{recommendsList}
		</div>
	) : (
		<>
			{needsList}
			{recommendsList}
		</>
	);
}

const SPAN = ["", "col-span-1", "col-span-2", "col-span-3"];
const COLUMNS = ["", "grid-cols-1", "grid-cols-2", "grid-cols-3"];

function DepList({
	title,
	deps,
	limit,
	columns,
	noteOf,
	action,
}: {
	title: string;
	deps: DepsState;
	limit: number;
	columns: number;
	noteOf: (dep: Project) => string;
	action?: (dep: Project) => ReactNode;
}) {
	const { t } = useTranslation();
	const [all, setAll] = useState(false);
	const listRef = useRef<HTMLUListElement>(null);
	const focusFrom = useRef<number | null>(null);
	useEffect(() => {
		if (focusFrom.current === null) return;
		listRef.current?.children[focusFrom.current]?.querySelector<HTMLElement>("button")?.focus();
		focusFrom.current = null;
	}, [all]);
	const items = deps.status === "ready" ? deps.value : [];
	const shown = all ? items : items.slice(0, limit);
	const hidden = items.length - shown.length;
	return (
		<Block
			title={title}
			className={SPAN[columns]}
			action={
				hidden > 0 && (
					<Button
						variant="ghost"
						size="xs"
						className="-mr-1.5 shrink-0 px-1.5 font-normal"
						onClick={() => {
							focusFrom.current = shown.length;
							setAll(true);
						}}
					>
						{t("catalog.filter.moreChips", { count: hidden })}
					</Button>
				)
			}
		>
			<ul ref={listRef} className={cn("grid gap-x-5", COLUMNS[columns])}>
				{deps.status === "loading" ? (
					<li aria-busy className="flex h-12 items-center gap-2.5">
						<Skeleton className="size-8 rounded-lg" />
						<Skeleton className="h-3.5 w-28" />
					</li>
				) : (
					shown.map((dep) => (
						<li key={dep.id} className="flex h-12 min-w-0 items-center gap-2.5">
							<ProjectIcon
								url={dep.iconUrl}
								type={dep.type}
								size={32}
								className="overflow-clip rounded-md"
							/>
							<div className="min-w-0 flex-1">
								<button
									type="button"
									className="block max-w-full truncate rounded-sm text-left text-sm/[18px] font-medium underline-offset-4 hover:underline focus-visible:-outline-offset-2"
									onClick={() => openProject(dep, dep.type)}
									onPointerEnter={titleIfTruncated}
								>
									{dep.title}
								</button>
								<p
									className="truncate text-[13px]/4 text-muted-foreground"
									onPointerEnter={titleIfTruncated}
								>
									{noteOf(dep)}
								</p>
							</div>
							{action?.(dep)}
						</li>
					))
				)}
			</ul>
		</Block>
	);
}

/** Текста нет, ошибка или долгий ответ — блока нет. */
function WhatsNew({
	version,
	project,
	onOpen,
}: {
	version: ContentVersion;
	project: Project;
	onOpen: () => void;
}) {
	const { t } = useTranslation();
	const [text, setText] = useState<string | null>(null);
	useEffect(() => {
		let alive = true;
		withDeadline(catalogApi.version(version.id, project.source), SLOW_AFTER)
			.then((full) => alive && setText(full.changelog?.trim() || null))
			.catch((err: unknown) => console.info("catalog_version", err));
		return () => {
			alive = false;
		};
	}, [version.id, project.source]);
	if (!text) return null;
	return (
		<Block
			title={t("project.whatsNew", { version: version.number })}
			action={<MoreButton label={t("project.latest.all")} onClick={() => onOpen()} />}
			className="mt-8"
		>
			<Clamped max={NEWS_HEIGHT}>
				<MarkdownView source={text} className="max-w-[920px]!" />
			</Clamped>
		</Block>
	);
}

function LatestVersions({
	versions,
	limit,
	onOpen,
}: {
	versions: Loaded<ContentVersion[]>;
	limit: number;
	onOpen: (versionId?: string) => void;
}) {
	const { t } = useTranslation();
	if (versions.status === "error" || (versions.status === "ready" && !versions.value.length)) return null;
	const latest =
		versions.status === "ready"
			? [...versions.value].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, limit)
			: null;
	return (
		<Block
			title={t("project.latest.title")}
			action={<MoreButton label={t("project.latest.allShort")} onClick={() => onOpen()} />}
		>
			<ul aria-busy={!latest || undefined}>
				{latest
					? latest.map((version) => (
							<li key={version.id}>
								<button
									type="button"
									aria-label={t("project.versions.expand", { version: version.number })}
									className="row-plate -mx-2 flex h-9 w-[calc(100%+1rem)] items-center gap-2 px-2 text-left [--row-gap:1px] [--row-radius:8px]"
									onClick={() => onOpen(version.id)}
								>
									<span
										className="min-w-0 truncate text-sm font-semibold"
										onPointerEnter={titleIfTruncated}
									>
										{version.number}
									</span>
									<ChannelBadge channel={version.channel} />
									<span className="ml-auto shrink-0 text-[13px] text-muted-foreground">
										{formatAgo(version.publishedAt)}
									</span>
								</button>
							</li>
						))
					: Array.from({ length: limit }, (_, i) => (
							<li key={i} className="flex h-9 items-center">
								<Skeleton className="h-3.5 w-3/5" />
							</li>
						))}
			</ul>
		</Block>
	);
}

function Team({ team }: { team: Project["team"] }) {
	const { t } = useTranslation();
	return (
		<Block title={t("project.team.title")}>
			<ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-5">
				{team.map((member) => (
					<li key={member.id} className="flex h-12 min-w-0 items-center gap-2.5">
						<TeamAvatar key={member.avatarUrl} url={member.avatarUrl} />
						<div className="min-w-0 flex-1">
							<p className="truncate text-sm/[18px] font-medium">{member.username}</p>
							{member.role && (
								<p className="truncate text-[13px]/4 text-muted-foreground">{member.role}</p>
							)}
						</div>
					</li>
				))}
			</ul>
		</Block>
	);
}

function TeamAvatar({ url }: { url: string | null }) {
	const [state, setState] = useState<"loading" | "ready" | "error">("loading");
	return (
		<span
			aria-hidden
			className={cn(
				"flex size-8 shrink-0 items-center justify-center overflow-clip rounded-md text-muted-foreground",
				state !== "ready" && "bg-muted",
			)}
		>
			{url && state !== "error" ? (
				<img
					src={url}
					alt=""
					loading="lazy"
					decoding="async"
					referrerPolicy="no-referrer"
					draggable={false}
					className={cn("size-full object-cover", state === "loading" && "opacity-0")}
					onLoad={() => setState("ready")}
					onError={() => setState("error")}
				/>
			) : (
				<User />
			)}
		</span>
	);
}
