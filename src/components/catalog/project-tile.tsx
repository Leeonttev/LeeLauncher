import { Download } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { InstallButton } from "@/components/catalog/install-button";
import { ModpackInstallButton } from "@/components/catalog/modpack-install-button";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { stretchedLink } from "@/components/instances/instance-link";
import { Skeleton } from "@/components/ui/skeleton";
import type { Instance, ProjectHit } from "@/lib/api";
import { categoryLabel, openProject, SOURCE_NAMES, type CatalogType } from "@/lib/catalog";
import { projectRefOf } from "@/lib/content-install";
import { formatAgo, formatCompact, formatDateTime, formatNumber } from "@/lib/format";
import { modpackTarget } from "@/lib/loaders";
import { cn } from "@/lib/utils";

export type ProjectTileProps = {
	hit: ProjectHit;
	type: CatalogType;
	instance: Instance | null;
	showSource: boolean;
	onPickInstance: (id: string) => void;
	index: number;
	left: number;
	top: number;
	width: number;
	height: number;
};

/** Чего нет на плитке: автор, точное время, категории. */
function details(hit: ProjectHit, type: CatalogType) {
	return [
		hit.title,
		hit.author,
		hit.updatedAt > 0 ? formatDateTime(hit.updatedAt) : null,
		hit.categories.map((slug) => categoryLabel(slug, hit.source, type)).join(", "),
	]
		.filter(Boolean)
		.join("\n");
}

export const ProjectTile = memo(function ProjectTile({
	hit,
	type,
	instance,
	showSource,
	onPickInstance,
	index,
	left,
	top,
	width,
	height,
}: ProjectTileProps) {
	const { t } = useTranslation();
	const open = () => openProject(hit, type, { alsoOn: hit.alsoOn });
	// Место склеенного проекта в сортировке могли решить загрузки двойника, поэтому большее из чисел.
	const downloads = Math.max(hit.downloads, ...hit.alsoOn.map((twin) => twin.downloads));
	const modpack = type === "modpack";
	const target = modpack ? modpackTarget(hit) : null;
	const note = showSource
		? [hit.source, ...hit.alsoOn.map((twin) => twin.source)].map((id) => SOURCE_NAMES[id]).join(" · ")
		: !modpack && hit.updatedAt > 0
			? formatAgo(hit.updatedAt)
			: null;
	return (
		<article
			data-tile={index}
			className={cn(
				"group/tile absolute isolate flex flex-col gap-2 rounded-lg bg-panel p-3",
				"before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-lg before:transition-colors before:duration-(--duration-fast) hover:before:bg-(--row-hover) has-[[aria-expanded=true]]:before:bg-(--row-hover)",
				"has-[[data-link]:focus-visible]:outline-2 has-[[data-link]:focus-visible]:-outline-offset-2 has-[[data-link]:focus-visible]:outline-ring",
			)}
			style={{ left, top, width, height }}
		>
			<div className="flex h-14 shrink-0 gap-3">
				<ProjectIcon url={hit.iconUrl} type={hit.type} size={48} className="overflow-clip" />
				<div className="min-w-0 flex-1">
					<button
						type="button"
						data-link
						className={cn(
							"block max-w-full truncate text-[15px]/5 font-semibold after:rounded-lg",
							stretchedLink,
						)}
						onClick={open}
						onPointerEnter={(event) => {
							event.currentTarget.title = details(hit, type);
						}}
					>
						{hit.title}
					</button>
					<p className="line-clamp-2 text-[13px]/[18px] text-muted-foreground">{hit.description}</p>
				</div>
			</div>
			<div className="flex h-8 items-center gap-2.5 text-xs text-muted-foreground">
				{target && <span className="shrink-0 text-foreground">{target}</span>}
				<span className="flex shrink-0 items-center gap-1">
					<Download className="size-3" />
					<span aria-hidden>{formatCompact(downloads)}</span>
					<span className="sr-only">
						{t("catalog.meta.downloadsAria", { count: formatNumber(downloads) })}
					</span>
				</span>
				<span className="min-w-0 flex-1 truncate">{note}</span>
				<div className="-mr-1 flex w-29 shrink-0 justify-end">
					{modpack ? (
						<ModpackInstallButton
							project={{
								source: hit.source,
								id: hit.id,
								title: hit.title,
								iconUrl: hit.iconUrl,
							}}
						/>
					) : (
						<InstallButton
							project={projectRefOf(hit, type)}
							instance={instance}
							onPickInstance={onPickInstance}
							onIncompatibleClick={open}
						/>
					)}
				</div>
			</div>
		</article>
	);
});

export function ProjectTileSkeleton({ style }: { style: CSSProperties }) {
	return (
		<div aria-hidden className="absolute flex gap-3 rounded-lg bg-panel p-3" style={style}>
			<Skeleton className="size-12 shrink-0 rounded-lg" />
			<div className="min-w-0 flex-1 pt-1">
				<Skeleton className="h-3.5 w-[45%]" />
				<Skeleton className="mt-2 h-2.5 w-[90%]" />
				<Skeleton className="mt-1.5 h-2.5 w-[60%]" />
			</div>
		</div>
	);
}
