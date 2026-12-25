import { ChevronRight, Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { blockTitle, HomeBlock } from "@/components/home/home-block";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import type { ProjectHit } from "@/lib/api";
import { openModpackCatalog, openProject } from "@/lib/catalog";
import { LIST_PADDING, type InstancesLayout } from "@/lib/instances-layout";
import { modpackTarget } from "@/lib/loaders";
import { openInstallModpack } from "@/lib/modpacks";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

type Rect = NonNullable<InstancesLayout["packs"]>;

export function ModpackShelf({ hits, rect }: { hits: ProjectHit[] | null; rect: Rect }) {
	const { t } = useTranslation();
	const showSkeleton = useDelayedFlag(hits === null, 150);
	// Модпаков меньше, чем мест, — только целые ряды.
	const rows = hits ? Math.min(rect.rows, Math.max(1, Math.floor(hits.length / rect.columns))) : rect.rows;
	const count = rows * rect.columns;
	const height = rows < rect.rows ? rect.height - (rect.rows - rows) * rect.row : rect.height;

	return (
		<HomeBlock
			rect={{ ...rect, height }}
			layout={{ padding: LIST_PADDING }}
			aria-labelledby="instances-packs"
			aria-busy={hits === null || undefined}
		>
			<div className="flex h-6 items-center justify-between gap-3">
				<h2 id="instances-packs" className={blockTitle}>
					{t("instances.packs.title")}
				</h2>
				<Button
					variant="ghost"
					size="xs"
					className="-mr-1.5 gap-0.5 pr-1.5"
					aria-label={t("instances.packs.allAria")}
					onClick={openModpackCatalog}
				>
					{t("instances.packs.all")}
					<ChevronRight />
				</Button>
			</div>
			<div
				className="mt-2 grid gap-x-8"
				style={{
					gridTemplateColumns: `repeat(${rect.columns}, minmax(0, 1fr))`,
					gridAutoRows: rect.row,
				}}
			>
				{hits
					? hits
							.slice(0, count)
							.map((hit) => <PackRow key={`${hit.source}:${hit.id}`} hit={hit} rect={rect} />)
					: showSkeleton &&
						Array.from({ length: count }, (_, i) => (
							<div key={i} className="flex items-center gap-3">
								<Skeleton
									className="shrink-0 rounded-lg"
									style={{ width: rect.icon, height: rect.icon }}
								/>
								<div className="flex flex-1 flex-col gap-1.5">
									<Skeleton className="h-3 w-28" />
									<Skeleton className="h-2.5 w-36" />
								</div>
							</div>
						))}
			</div>
		</HomeBlock>
	);
}

function PackRow({ hit, rect }: { hit: ProjectHit; rect: Rect }) {
	const { t } = useTranslation();
	const target = modpackTarget(hit);
	const tall = rect.lines === 2;
	const install = t("instances.packs.install", { name: hit.title });
	return (
		<div className="flex min-w-0 items-center gap-3">
			<ProjectIcon url={hit.iconUrl} type="modpack" size={rect.icon} />
			<div className="min-w-0 flex-1">
				<button
					type="button"
					className="block max-w-full truncate rounded-sm text-left text-sm/5 font-medium hover:underline hover:underline-offset-4 focus-visible:-outline-offset-2"
					onClick={() => openProject(hit, "modpack", { alsoOn: hit.alsoOn })}
					onPointerEnter={titleIfTruncated}
				>
					{hit.title}
				</button>
				<span
					className={cn(
						"text-xs/4 text-muted-foreground",
						tall ? "line-clamp-2" : "block truncate",
					)}
					onPointerEnter={titleIfTruncated}
				>
					{tall ? hit.description : [target, hit.description].filter(Boolean).join(" · ")}
				</span>
				{tall && target && (
					<span className="mt-0.5 block truncate text-xs/4 text-muted-foreground">{target}</span>
				)}
			</div>
			<Tooltip>
				<TooltipTrigger asChild>
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={install}
						onClick={(event) =>
							openInstallModpack(
								{
									kind: "catalog",
									project: {
										source: hit.source,
										id: hit.id,
										title: hit.title,
										iconUrl: hit.iconUrl,
									},
								},
								event.currentTarget,
							)
						}
					>
						<Download />
					</Button>
				</TooltipTrigger>
				<TooltipContent>{install}</TooltipContent>
			</Tooltip>
		</div>
	);
}
