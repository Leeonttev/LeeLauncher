import {
	BookOpen,
	Bug,
	ChevronLeft,
	Code,
	ExternalLink,
	FileText,
	Heart,
	History,
	Image,
	MessageCircle,
	type LucideIcon,
} from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { InstallButton } from "@/components/catalog/install-button";
import { InstanceContextPicker } from "@/components/catalog/instance-context-picker";
import { ModpackInstallButton } from "@/components/catalog/modpack-install-button";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { InstallNote, ModpackNote } from "@/components/catalog/project-note";
import { FadeScroll } from "@/components/fade-scroll";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AlsoOn, ContentVersion, Instance, Project } from "@/lib/api";
import {
	categoryLabel,
	openProject,
	setCatalogContext,
	SOURCE_NAMES,
	useCatalog,
	useCategoryCache,
	type CatalogType,
	type ProjectHint,
	type ProjectTab,
} from "@/lib/catalog";
import { formatAgo, formatCompact, formatDateTime, formatLongDate, formatNumber } from "@/lib/format";
import { useInstances } from "@/lib/instances";
import { ariaBackShortcut } from "@/lib/platform";
import {
	HEADING_GAP,
	NOTE_GAP,
	NOTE_HEIGHT,
	PICKER_GAP,
	SIDE_PADDING,
	type ProjectLayout,
} from "@/lib/project-layout";
import type { Loaded } from "@/lib/project-page";
import {
	contentRefOf,
	envText,
	loaderList,
	modpackRefOf,
	openExternal,
	versionRange,
} from "@/lib/project-view";
import { goBack } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

/** Длиннее — мельче и в две строки. */
const LONG_TITLE = 12;
const FACT_HEIGHT = 28;
const FACTS_PADDING = 12;

export function BackToCatalog({ className }: { className?: string }) {
	const { t } = useTranslation();
	return (
		<Button
			variant="ghost"
			size="xs"
			aria-keyshortcuts={ariaBackShortcut}
			className={cn("self-start px-1.5 font-normal", className)}
			onClick={() => goBack("/catalog")}
		>
			<ChevronLeft />
			{t("project.back")}
		</Button>
	);
}

type ReadyProps = {
	project: Project;
	versions: Loaded<ContentVersion[]>;
	version: ContentVersion | undefined;
	alsoOn: AlsoOn[];
	tab: ProjectTab;
	/** Сборку сменили, ответ для новой ещё не пришёл. */
	stale: boolean;
	onOtherVersions: () => void;
};

/** `ready` нет, пока проект загружается: видно то, что известно из плитки. */
export function ProjectSide({
	layout,
	type,
	instance,
	hint,
	ready,
}: {
	layout: ProjectLayout;
	type: CatalogType;
	instance: Instance | null;
	hint: ProjectHint | undefined;
	ready: ReadyProps | null;
}) {
	const { side, height, gap } = layout;
	const store = useInstances();
	const { contextFlash } = useCatalog();
	const buttonSize = layout.size === "s" ? "side-sm" : "side";
	return (
		<div className="absolute top-0 left-0 flex flex-col" style={{ width: side.width, height, gap }}>
			<section
				aria-labelledby="project-title"
				aria-busy={!ready || undefined}
				className="flex shrink-0 flex-col rounded-2xl bg-panel"
				style={{ height: side.upper, padding: SIDE_PADDING }}
			>
				<BackToCatalog className="mb-2" />
				<Heading
					layout={layout}
					type={type}
					hint={ready?.project ?? hint}
					downloads={ready?.project.downloads}
				/>
				<div className="flex flex-col" style={{ marginTop: HEADING_GAP, gap: PICKER_GAP }}>
					{type !== "modpack" && (
						<InstanceContextPicker
							instances={store.instances}
							value={instance}
							flash={contextFlash}
							className="w-full"
							onChange={(id) => setCatalogContext(id, { persist: true })}
						/>
					)}
					<div
						className={cn(
							"transition-opacity duration-(--duration-fast)",
							ready?.stale && "opacity-60",
						)}
						style={{ height: layout.button }}
					>
						{!ready ? (
							<Skeleton className="size-full rounded-lg" />
						) : type === "modpack" ? (
							<ModpackInstallButton project={modpackRefOf(ready.project)} size={buttonSize} />
						) : (
							<InstallButton
								project={{ ...contentRefOf(ready.project, type), alsoOn: ready.alsoOn }}
								instance={instance}
								size={buttonSize}
								onPickInstance={(id) => setCatalogContext(id, { persist: true })}
								onIncompatibleClick={ready.onOtherVersions}
							/>
						)}
					</div>
				</div>
				<div
					className="flex shrink-0 items-center justify-center text-center text-xs/4 text-muted-foreground"
					style={{ marginTop: NOTE_GAP, height: NOTE_HEIGHT }}
				>
					{ready &&
						(type === "modpack" ? (
							<ModpackNote project={ready.project} versions={ready.versions} />
						) : (
							instance && (
								<InstallNote
									project={{ ...contentRefOf(ready.project, type), alsoOn: ready.alsoOn }}
									instance={instance}
									version={ready.project.bestVersion ?? undefined}
								/>
							)
						))}
				</div>
				{ready && <Sections project={ready.project} tab={ready.tab} layout={layout} />}
			</section>
			<section
				className="flex min-h-0 flex-1 flex-col rounded-2xl bg-panel px-4"
				style={{ paddingBlock: FACTS_PADDING }}
			>
				{ready && <Facts {...ready} type={type} layout={layout} />}
			</section>
		</div>
	);
}

function Heading({
	layout,
	type,
	hint,
	downloads,
}: {
	layout: ProjectLayout;
	type: CatalogType;
	hint: ProjectHint | undefined;
	downloads: number | undefined;
}) {
	const { t } = useTranslation();
	const small = layout.size === "s";
	const long = (hint?.title.length ?? 0) > LONG_TITLE;
	return (
		<div className="flex shrink-0 items-center gap-3 px-1.5" style={{ height: layout.cover }}>
			{hint ? (
				<ProjectIcon
					url={hint.iconUrl ?? null}
					type={type}
					size={layout.icon}
					className="overflow-clip"
				/>
			) : (
				<Skeleton
					className="shrink-0 rounded-xl"
					style={{ width: layout.icon, height: layout.icon }}
				/>
			)}
			{hint ? (
				<div className="min-w-0 flex-1">
					<h1
						id="project-title"
						className={cn(
							"line-clamp-2 font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]",
							small ? "text-[15px]/[17px]" : long ? "text-[15px]/[19px]" : "text-xl/6",
						)}
						onPointerEnter={titleIfTruncated}
					>
						{hint.title}
					</h1>
					{hint.author && (
						<p
							className="mt-0.5 truncate text-[13px]/[18px] text-muted-foreground"
							onPointerEnter={titleIfTruncated}
						>
							{hint.author}
						</p>
					)}
					{!small && !long && downloads !== undefined && (
						<p
							className="truncate text-[13px]/[18px] text-muted-foreground"
							title={formatNumber(downloads)}
						>
							{t("project.downloads", { count: formatCompact(downloads) })}
						</p>
					)}
				</div>
			) : (
				<div className="flex flex-1 flex-col gap-2">
					<Skeleton className="h-4 w-full" />
					<Skeleton className="h-3 w-2/3" />
				</div>
			)}
		</div>
	);
}

const TAB_ICONS: Record<ProjectTab, LucideIcon> = {
	description: FileText,
	versions: History,
	gallery: Image,
};

function Sections({ project, tab, layout }: { project: Project; tab: ProjectTab; layout: ProjectLayout }) {
	const { t } = useTranslation();
	const tabs: { value: ProjectTab; count?: number }[] = [
		{ value: "description" },
		{ value: "versions", count: project.versionsCount },
	];
	if (project.gallery.length) tabs.push({ value: "gallery", count: project.gallery.length });
	return (
		<TabsPrimitive.List aria-label={t("project.nav")} className="flex shrink-0 flex-col">
			{tabs.map(({ value, count }) => {
				const Icon = TAB_ICONS[value];
				return (
					<TabsPrimitive.Trigger
						key={value}
						value={value}
						data-picked={value === tab || undefined}
						className="group/tab row-plate flex w-full shrink-0 items-center gap-2.5 px-2.5 text-left text-sm font-medium [--row-gap:1px] aria-selected:font-semibold"
						style={{ height: layout.section }}
					>
						<Icon className="size-[18px] shrink-0 text-muted-foreground group-aria-selected/tab:text-foreground" />
						<span className="min-w-0 flex-1 truncate">{t(`project.tabs.${value}`)}</span>
						{count !== undefined && (
							<span className="shrink-0 text-[13px] font-normal text-muted-foreground tabular-nums">
								{formatNumber(count)}
							</span>
						)}
					</TabsPrimitive.Trigger>
				);
			})}
		</TabsPrimitive.List>
	);
}

type Fact = { key: string; label: string; value: string; title?: string; onClick?: () => void };

function useFacts({
	project,
	version,
	alsoOn,
	type,
	layout,
}: Pick<ReadyProps, "project" | "version" | "alsoOn"> & {
	type: CatalogType;
	layout: ProjectLayout;
}): Fact[] {
	const { t } = useTranslation();
	useCategoryCache();
	const { license, source } = project;
	const licenseUrl = license?.url;
	const facts: (Fact | false)[] = [
		{
			key: "gameVersions",
			label: t("project.facts.gameVersions"),
			value: versionRange(project.gameVersions),
		},
		{ key: "loaders", label: t("project.facts.loaders"), value: loaderList(project.loaders) },
		// На узком окне в шапке им нет места.
		(layout.size === "s" || project.title.length > LONG_TITLE) && {
			key: "downloads",
			label: t("project.facts.downloads"),
			value: formatCompact(project.downloads),
			title: formatNumber(project.downloads),
		},
		{
			key: "source",
			label: t("project.facts.source"),
			value: project.siteOnly
				? t("project.facts.sourceSiteOnly", { source: SOURCE_NAMES[source] })
				: SOURCE_NAMES[source],
		},
		...alsoOn.map((twin) => ({
			key: `${twin.source}:${twin.id}`,
			label: t("project.facts.alsoOn"),
			value: SOURCE_NAMES[twin.source],
			onClick: () =>
				openProject({ ...project, source: twin.source, id: twin.id }, type, { url: twin.url }),
		})),
		project.updatedAt > 0 && {
			key: "updated",
			label: t("project.facts.updated"),
			value: formatAgo(project.updatedAt),
			title: formatDateTime(project.updatedAt),
		},
		Boolean(license) && {
			key: "license",
			label: t("project.facts.license"),
			value: license?.name || license?.id || "",
			onClick: licenseUrl ? () => openExternal(licenseUrl) : undefined,
		},
		type !== "datapack" &&
			type !== "resourcepack" &&
			type !== "world" && {
				key: "env",
				label: t("project.facts.env"),
				value: envText(project, version) ?? "",
			},
		{
			key: "categories",
			label: t("project.facts.categories"),
			value: project.categories.map((slug) => categoryLabel(slug, source, type)).join(", "),
		},
		project.follows !== null && {
			key: "follows",
			label: t("project.facts.follows"),
			value: formatCompact(project.follows),
			title: formatNumber(project.follows),
		},
		project.publishedAt > 0 && {
			key: "published",
			label: t("project.facts.published"),
			value: formatLongDate(new Date(project.publishedAt)),
		},
	];
	return facts.filter((fact): fact is Fact => Boolean(fact && fact.value));
}

function Facts(props: ReadyProps & { type: CatalogType; layout: ProjectLayout }) {
	const { t } = useTranslation();
	const { project, layout } = props;
	const facts = useFacts(props);
	const links = useLinks(project);
	const box = layout.size === "s" ? 28 : 32;
	const room = layout.side.lower - 2 * FACTS_PADDING - (links.length ? box + 8 : 0);
	const scrollable = facts.length * FACT_HEIGHT > room;
	return (
		<>
			<FadeScroll
				className="min-h-0 flex-1 rounded-md"
				{...(scrollable && { tabIndex: 0, role: "region", "aria-label": t("project.facts.label") })}
			>
				<dl>
					{facts.map((fact) => (
						<div
							key={fact.key}
							className="flex items-center justify-between gap-3 text-[13px]/[18px]"
							style={{ height: FACT_HEIGHT }}
						>
							<dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
							<dd className="min-w-0 truncate" {...factTitle(fact)}>
								{fact.onClick ? (
									<button
										type="button"
										className="max-w-full truncate rounded-sm text-primary-text underline-offset-2 hover:underline focus-visible:-outline-offset-2"
										onClick={fact.onClick}
									>
										{fact.value}
									</button>
								) : (
									fact.value
								)}
							</dd>
						</div>
					))}
				</dl>
			</FadeScroll>
			{links.length > 0 && (
				<div className="mt-2 -ml-1.5 flex shrink-0 gap-1">
					{links.map((link) => (
						<LinkButton
							key={link.key}
							label={link.label}
							size={box}
							onClick={() => openExternal(link.url)}
						>
							<link.icon />
						</LinkButton>
					))}
				</div>
			)}
		</>
	);
}

function factTitle(fact: Fact) {
	return fact.title ? { title: fact.title } : { onPointerEnter: titleIfTruncated };
}

function LinkButton({
	label,
	size,
	onClick,
	children,
}: {
	label: string;
	size: number;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={label}
					style={{ width: size, height: size }}
					onClick={onClick}
				>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

type ProjectLink = { key: string; label: string; url: string; icon: LucideIcon };

function useLinks({ links, source }: Project): ProjectLink[] {
	const { t } = useTranslation();
	const all: (Omit<ProjectLink, "url"> & { url?: string })[] = [
		{ key: "site", label: SOURCE_NAMES[source], url: links.site, icon: ExternalLink },
		{ key: "source", label: t("project.links.source"), url: links.source, icon: Code },
		{ key: "wiki", label: t("project.links.wiki"), url: links.wiki, icon: BookOpen },
		{ key: "discord", label: "Discord", url: links.discord, icon: MessageCircle },
		{ key: "issues", label: t("project.links.issues"), url: links.issues, icon: Bug },
		{ key: "donate", label: t("project.links.donate"), url: links.donate?.[0]?.url, icon: Heart },
	];
	return all.filter((link): link is ProjectLink => Boolean(link.url));
}
