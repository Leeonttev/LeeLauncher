import { ArrowRight, ExternalLink, OctagonX, RotateCcw, Search, WifiOff } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { InstallButton } from "@/components/catalog/install-button";
import { ModpackInstallButton } from "@/components/catalog/modpack-install-button";
import { BackToCatalog, ProjectSide } from "@/components/catalog/project-side";
import { SlowNotice } from "@/components/catalog/slow-notice";
import { CenteredState } from "@/components/centered-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsContent } from "@/components/ui/tabs";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize, type MainSize } from "@/hooks/use-main-size";
import {
	catalogApi,
	type AlsoOn,
	type ContentSource,
	type ContentVersion,
	type Instance,
	type Project,
} from "@/lib/api";
import {
	contextInstance,
	DEFAULT_SOURCE,
	isUnreachable,
	loadCategories,
	openProject,
	projectAlsoOnHint,
	projectHint,
	projectTabHint,
	projectTypeHint,
	projectUrlHint,
	saveProjectScroll,
	setProjectTab,
	SOURCE_NAMES,
	useCatalog,
	withDeadline,
	type CatalogType,
	type ProjectTab,
} from "@/lib/catalog";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { useInstances } from "@/lib/instances";
import {
	CONTENT_PADDING,
	MAX_SECTIONS,
	overviewLayout,
	projectLayout,
	SHOT_GAP,
	SIDE_PADDING,
	type ProjectLayout,
} from "@/lib/project-layout";
import type { Loaded } from "@/lib/project-page";
import { contentRefOf, modpackRefOf, openExternal } from "@/lib/project-view";
import { goBack, projectRouteOf, useRoute } from "@/lib/router";
import { cn } from "@/lib/utils";
import { ProjectGallery } from "@/pages/catalog/project-gallery";
import { ProjectOverview } from "@/pages/catalog/project-overview";
import { projectPanel } from "@/pages/catalog/project-panel";
import { ProjectVersions } from "@/pages/catalog/project-versions";

export function ProjectPage() {
	const [ref, size] = useMainSize();
	if (!size) return <div ref={ref} className="flex flex-1" />;
	const { top } = projectLayout(size, { sections: MAX_SECTIONS, picker: true });
	return (
		<div ref={ref} className="flex flex-1 flex-col px-page" style={{ paddingTop: top }}>
			<ProjectRoute size={size} />
		</div>
	);
}

function ProjectRoute({ size }: { size: MainSize }) {
	const ref = projectRouteOf(useRoute());
	const catalog = useCatalog();
	const store = useInstances();
	const id = ref?.id ?? "";
	const source = (ref?.source ?? DEFAULT_SOURCE) as ContentSource;
	// Модпак ставится новой сборкой: сборка-контекст ему не нужна.
	const instance =
		projectTypeHint(id) === "modpack" ? null : contextInstance(store.instances, catalog.contextId);
	const instancesReady = store.status === "ready" || store.status === "error";
	const instanceId = instance?.id;
	const [project, setProject] = useState<Loaded<Project>>({ status: "loading" });
	/** Для какой сборки пришёл ответ. */
	const [answeredFor, setAnsweredFor] = useState<string | undefined>();
	const [versions, setVersions] = useState<Loaded<ContentVersion[]>>({ status: "loading" });
	const [attempt, setAttempt] = useState(0);
	const [versionsAttempt, setVersionsAttempt] = useState(0);

	useEffect(() => {
		if (!id || !instancesReady) return;
		let alive = true;
		const done = (next: Loaded<Project>) => {
			if (!alive) return;
			setProject(next);
			setAnsweredFor(instanceId);
		};
		withDeadline(catalogApi.project({ id, source, instanceId, projectType: projectTypeHint(id) }))
			.then((value) => done({ status: "ready", value }))
			.catch((err: unknown) => done({ status: "error", error: toAppError(err) }));
		return () => {
			alive = false;
		};
	}, [id, source, instanceId, instancesReady, attempt]);

	useEffect(() => {
		if (!id || !instancesReady) return;
		let alive = true;
		withDeadline(catalogApi.versions({ projectId: id, source, instanceId }))
			.then((value) => alive && setVersions({ status: "ready", value }))
			.catch((err: unknown) => alive && setVersions({ status: "error", error: toAppError(err) }));
		return () => {
			alive = false;
		};
	}, [id, source, instanceId, instancesReady, attempt, versionsAttempt]);

	if (project.status === "error")
		return (
			<ProjectError
				size={size}
				error={project.error}
				source={source}
				url={projectUrlHint(id)}
				alsoOn={projectAlsoOnHint(id)}
				onRetry={() => {
					setProject({ status: "loading" });
					setVersions({ status: "loading" });
					setAttempt((n) => n + 1);
				}}
			/>
		);
	if (project.status === "loading")
		return <ProjectLoading size={size} id={id} source={source} instance={instance} />;
	return (
		<ProjectView
			size={size}
			project={project.value}
			versions={versions}
			instance={instance}
			stale={answeredFor !== instanceId}
			// Страница остаётся на месте: перечитываются только версии.
			onRetryVersions={() => {
				setVersions({ status: "loading" });
				setVersionsAttempt((n) => n + 1);
			}}
		/>
	);
}

function Frame({ layout, children }: { layout: ProjectLayout; children: ReactNode }) {
	return (
		<div className="relative shrink-0" style={{ width: layout.width, height: layout.height }}>
			{children}
		</div>
	);
}

function ProjectView({
	size,
	project,
	versions,
	instance,
	stale,
	onRetryVersions,
}: {
	size: MainSize;
	project: Project;
	versions: Loaded<ContentVersion[]>;
	instance: Instance | null;
	stale: boolean;
	onRetryVersions: () => void;
}) {
	const { id, source, gallery } = project;
	const type: CatalogType = projectTypeHint(id) ?? project.type;
	const modpack = type === "modpack";
	const target = modpack ? null : instance;
	const [alsoOn] = useState(() => projectAlsoOnHint(id));
	const [tab, setTab] = useState<ProjectTab>(() => {
		const hint = projectTabHint(id) ?? "description";
		return hint === "gallery" && !gallery.length ? "description" : hint;
	});
	/** Как открыть «Версии»; `seq` пересоздаёт раздел. */
	const [versionsView, setVersionsView] = useState<{
		focusId?: string;
		anyInstance?: boolean;
		seq: number;
	}>({ seq: 0 });
	const rootRef = useRef<HTMLDivElement>(null);
	const layout = projectLayout(size, { sections: gallery.length ? 3 : 2, picker: !modpack });

	// У некоторых источников подписи категорий берутся из их списка категорий.
	useEffect(() => {
		loadCategories(type, source);
	}, [type, source]);

	const openTab = (next: ProjectTab) => {
		setTab(next);
		setProjectTab(id, next);
	};
	const openVersions = (view: { focusId?: string; anyInstance?: boolean } = {}) => {
		openTab("versions");
		saveProjectScroll(id, "versions", 0);
		setVersionsView((old) => ({ ...view, seq: old.seq + 1 }));
		// Кнопка, с которой ушли, пропала вместе с «Обзором».
		if (!view.focusId)
			requestAnimationFrame(() =>
				rootRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
			);
	};

	const version =
		project.bestVersion ??
		(versions.status === "ready"
			? (versions.value.find((v) => v.channel === "release") ?? versions.value[0])
			: undefined);
	const { left, width, height } = layout.main;
	const panel = {
		className:
			"absolute top-0 data-[state=active]:animate-in data-[state=active]:duration-(--duration-fast) data-[state=active]:fade-in-0",
		style: { left, width, height },
	};

	return (
		<Frame layout={layout}>
			<TabsPrimitive.Root
				ref={rootRef}
				orientation="vertical"
				value={tab}
				onValueChange={(next) => {
					openTab(next as ProjectTab);
					setVersionsView((old) => ({ seq: old.seq }));
				}}
			>
				<ProjectSide
					layout={layout}
					type={type}
					instance={target}
					hint={undefined}
					ready={{
						project,
						versions,
						version,
						alsoOn,
						tab,
						stale,
						onOtherVersions: () => openVersions({ anyInstance: true }),
					}}
				/>
				<TabsContent value="description" {...panel}>
					<ProjectOverview
						project={project}
						versions={versions}
						version={version}
						instance={target}
						type={type}
						layout={layout}
						onOpenVersions={(focusId) => openVersions({ focusId })}
					/>
				</TabsContent>
				<TabsContent value="versions" {...panel}>
					<ProjectVersions
						key={versionsView.seq}
						projectId={id}
						source={source}
						type={type}
						versions={versions}
						instance={target}
						layout={layout}
						onRetry={onRetryVersions}
						focusVersionId={versionsView.focusId}
						anyInstance={versionsView.anyInstance}
						action={(row) =>
							modpack ? (
								<ModpackInstallButton project={modpackRefOf(project)} versionId={row.id} />
							) : (
								<InstallButton
									project={{
										...contentRefOf(project, type),
										alsoOn,
										gameVersions: row.gameVersions,
										loaders: row.loaders,
										siteOnly: row.siteOnly,
									}}
									instance={target}
									versionId={row.id}
									versionInstalled={row.installed}
								/>
							)
						}
					/>
				</TabsContent>
				{gallery.length > 0 && (
					<TabsContent value="gallery" {...panel}>
						<ProjectGallery project={project} layout={layout} />
					</TabsContent>
				)}
			</TabsPrimitive.Root>
		</Frame>
	);
}

function ProjectLoading({
	size,
	id,
	source,
	instance,
}: {
	size: MainSize;
	id: string;
	source: ContentSource;
	instance: Instance | null;
}) {
	const showSkeleton = useDelayedFlag(true, 150);
	const type = projectTypeHint(id) ?? "mod";
	const layout = projectLayout(size, { sections: MAX_SECTIONS, picker: type !== "modpack" });
	const { left, width, height } = layout.main;
	const { shots } = overviewLayout(layout.inner, false);
	return (
		<Frame layout={layout}>
			<ProjectSide
				layout={layout}
				type={type}
				instance={instance}
				hint={projectHint(id)}
				ready={null}
			/>
			<div className="absolute top-0" style={{ left, width, height }}>
				<section aria-busy className={projectPanel} style={{ padding: CONTENT_PADDING }}>
					{showSkeleton && (
						<>
							<div className="mb-6 flex shrink-0" style={{ gap: SHOT_GAP }}>
								{Array.from({ length: shots }, (_, i) => (
									<Skeleton key={i} className="aspect-video flex-1 rounded-lg" />
								))}
							</div>
							{["w-3/5", "w-4/5", "w-3/4", "w-2/5"].map((line) => (
								<Skeleton key={line} className={cn("mb-3 h-4 shrink-0", line)} />
							))}
						</>
					)}
					<SlowNotice loading source={source} />
				</section>
			</div>
		</Frame>
	);
}

function ProjectError({
	size,
	error,
	source,
	url,
	alsoOn,
	onRetry,
}: {
	size: MainSize;
	error: AppError;
	source: ContentSource;
	url?: string;
	alsoOn: AlsoOn[];
	onRetry: () => void;
}) {
	const { t } = useTranslation();
	const layout = projectLayout(size, { sections: MAX_SECTIONS, picker: true });
	const name = SOURCE_NAMES[source];
	const siteButton = url && (
		<Button variant="outline" onClick={() => openExternal(url)}>
			<ExternalLink />
			{t("project.openOnSite")}
		</Button>
	);

	let state: ReactNode;
	if (error.code === "source_disabled") {
		// Источник выключен в этой сборке лаунчера или не принимает запросы.
		state = (
			<CenteredState
				icon={WifiOff}
				title={t("catalog.error.disabledTitle", { source: name })}
				description={
					error.details === "denied"
						? t("catalog.error.deniedDescription", { source: name })
						: t("project.sourceDisabled.description", { source: name })
				}
				action={siteButton}
			/>
		);
	} else if (error.code === "content_not_found") {
		state = (
			<CenteredState
				icon={Search}
				title={t("project.notFound.title")}
				description={t("project.notFound.description")}
				action={
					<>
						<Button variant="outline" onClick={() => goBack("/catalog")}>
							{t("project.back")}
						</Button>
						{siteButton}
					</>
				}
			/>
		);
	} else {
		const unreachable = isUnreachable(error);
		const twin = unreachable ? alsoOn.find((item) => item.source !== source) : undefined;
		state = (
			<CenteredState
				icon={error.code === "network" ? WifiOff : OctagonX}
				tone="destructive"
				title={
					unreachable
						? t("catalog.error.unreachableTitle", { source: name })
						: t("project.error.title")
				}
				description={unreachable ? t("catalog.error.unreachableDescription") : errorText(error)}
				action={
					<>
						<Button variant="outline" onClick={onRetry}>
							<RotateCcw />
							{t("common.retry")}
						</Button>
						{twin && (
							<Button
								variant="outline"
								onClick={() => openProject(twin, projectTypeHint(twin.id), { url: twin.url })}
							>
								<ArrowRight />
								{t("project.alsoOn", { source: SOURCE_NAMES[twin.source] })}
							</Button>
						)}
					</>
				}
			/>
		);
	}
	return (
		<Frame layout={layout}>
			<section className={projectPanel} style={{ padding: SIDE_PADDING }}>
				<BackToCatalog />
				{state}
			</section>
		</Frame>
	);
}
