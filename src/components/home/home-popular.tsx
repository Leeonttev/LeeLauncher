import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { InstallButton } from "@/components/catalog/install-button";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { blockTitle, HomeBlock } from "@/components/home/home-block";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import type { ContentType, Instance, ProjectHit } from "@/lib/api";
import { openProject, setCatalogContext, setCatalogType } from "@/lib/catalog";
import { projectRefOf } from "@/lib/content-install";
import { errorText } from "@/lib/errors";
import { formatCompact, formatNumber } from "@/lib/format";
import type { HomeLayout } from "@/lib/home";
import type { HomePopularState } from "@/lib/home-popular";
import { navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";

type PopularMetrics = Pick<HomeLayout, "padding" | "projectIcon">;

type HomePopularProps = {
	state: HomePopularState;
	layout: PopularMetrics;
	rect: NonNullable<HomeLayout["popular"]>;
};

export function HomePopular({ state, layout, rect }: HomePopularProps) {
	const { t } = useTranslation();
	const { status, instance, type } = state;
	const showSkeleton = useDelayedFlag(status === "loading", 150);
	const count = rect.rows * rect.columns;
	const title = !instance
		? t("home.popular.titleAll")
		: type === "resourcepack"
			? t("home.popular.titleResourcepacks", { name: instance.name })
			: t("home.popular.title", { name: instance.name });

	return (
		<HomeBlock rect={rect} layout={layout} aria-labelledby="home-popular">
			<div className="flex h-6 items-center justify-between gap-3">
				<h2 id="home-popular" className={blockTitle} onPointerEnter={titleIfTruncated}>
					{title}
				</h2>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon-xs"
							aria-label={t("home.popular.open")}
							className="-mr-1.5 shrink-0"
							onClick={() => {
								if (instance) setCatalogContext(instance.id);
								setCatalogType(type);
								navigate("/catalog");
							}}
						>
							<ChevronRight />
						</Button>
					</TooltipTrigger>
					<TooltipContent>{t("home.popular.open")}</TooltipContent>
				</Tooltip>
			</div>
			{status === "failed" || status === "empty" ? (
				<p role="status" className="mt-2 text-[13px]/[18px] text-muted-foreground">
					{state.error ? errorText(state.error) : t("content.notFound")}
				</p>
			) : (
				<div
					aria-busy={status === "loading" || undefined}
					className="mt-2 grid gap-x-8"
					style={{
						gridTemplateColumns: `repeat(${rect.columns}, minmax(0, 1fr))`,
						gridAutoRows: rect.rowHeight,
					}}
				>
					{status === "ready"
						? state.hits
								.slice(0, count)
								.map((hit) => (
									<PopularRow
										key={`${hit.source}:${hit.id}`}
										hit={hit}
										type={type}
										instance={instance}
										layout={layout}
									/>
								))
						: showSkeleton &&
							Array.from({ length: count }, (_, i) => (
								<div key={i} className="flex items-center gap-3">
									<Skeleton
										className="shrink-0 rounded-lg"
										style={{ width: layout.projectIcon, height: layout.projectIcon }}
									/>
									<div className="flex flex-1 flex-col gap-1.5">
										<Skeleton className="h-3 w-28" />
										<Skeleton className="h-2.5 w-20" />
									</div>
								</div>
							))}
				</div>
			)}
		</HomeBlock>
	);
}

function PopularRow({
	hit,
	type,
	instance,
	layout,
}: {
	hit: ProjectHit;
	type: ContentType;
	instance: Instance | null;
	layout: PopularMetrics;
}) {
	const { t } = useTranslation();
	const open = () => openProject(hit, type);
	const count = formatCompact(hit.downloads);
	const described = layout.projectIcon === 40 && hit.description;
	return (
		<div className="flex min-w-0 items-center gap-3">
			<ProjectIcon url={hit.iconUrl} type={hit.type} size={layout.projectIcon} />
			<div className="min-w-0 flex-1">
				<button
					type="button"
					className="block max-w-full truncate rounded-sm text-left text-sm/5 font-medium hover:underline hover:underline-offset-4 focus-visible:-outline-offset-2"
					onClick={open}
					onPointerEnter={titleIfTruncated}
				>
					{hit.title}
				</button>
				<span className="flex text-xs/4 text-muted-foreground">
					{described && (
						<span className="truncate" onPointerEnter={titleIfTruncated}>
							{hit.description}
						</span>
					)}
					<span aria-hidden className="shrink-0 whitespace-pre">
						{described ? ` · ${count}` : t("home.popular.downloads", { count })}
					</span>
					<span className="sr-only">
						{t("catalog.meta.downloadsAria", { count: formatNumber(hit.downloads) })}
					</span>
				</span>
			</div>
			<InstallButton
				compact
				project={projectRefOf(hit, type)}
				instance={instance}
				onIncompatibleClick={open}
			/>
		</div>
	);
}
