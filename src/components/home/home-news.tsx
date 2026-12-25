import { ExternalLink, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { blockTitle, HomeBlock } from "@/components/home/home-block";
import { NewsCreditLine } from "@/components/home/news-credit";
import { NewsPicture } from "@/components/home/news-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import type { NewsItem, NewsList } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { newsLayout, type HomeLayout, type NewsLayout, type Rect } from "@/lib/home";
import { compareRecent, openCreateInstanceDialog, useInstances } from "@/lib/instances";
import {
	latestRelease,
	newsDate,
	newsHeadline,
	newsSummary,
	openNews,
	openNewsLink,
	wikiUrl,
} from "@/lib/news";
import { instancePath, navigate } from "@/lib/router";
import { cn } from "@/lib/utils";

type HomeNewsProps = {
	/** `null` — ещё грузится. */
	list: NewsList | null;
	/** Только с описанием, главная первой. */
	items: NewsItem[];
	seen: string | null;
	layout: HomeLayout;
	rect: Rect;
};

export function HomeNews({ list, items, seen, layout, rect }: HomeNewsProps) {
	const { t } = useTranslation();
	const allVersions = wikiUrl(list?.allVersionsUrl);
	const showSkeleton = useDelayedFlag(!list, 150);
	const plan = newsLayout(layout, rect, list ? items.length : 3);
	const main = items[0];
	const quoted = items.find((i) => i.summarySource);
	const side = items.slice(1, 1 + plan.side);
	const posts = plan.posts && items.slice(1 + plan.side, 1 + plan.side + plan.posts.count);

	return (
		<HomeBlock
			rect={rect}
			layout={layout}
			fit={Boolean(list) && !plan.fill}
			aria-labelledby="home-news"
			aria-busy={!list || undefined}
			className="grid grid-cols-[minmax(0,1fr)_auto] content-start"
		>
			<div className="mb-2 flex h-6 min-w-0 items-center gap-3">
				<h2 id="home-news" className={cn(blockTitle, "shrink-0")}>
					{t("news.title")}
				</h2>
				{list?.offline && (
					<span className="flex shrink-0 items-center gap-1.5 text-xs/4 text-muted-foreground">
						<WifiOff className="size-3.5" />
						{t("news.saved", { date: formatDate(newsDate(list.savedAt)) })}
					</span>
				)}
				{quoted?.summarySource && (
					<NewsCreditLine
						source={quoted.summarySource}
						url={wikiUrl(quoted.wikiUrl)}
						className="ml-auto min-w-0"
					/>
				)}
			</div>
			<div className="col-span-2 row-start-2 min-w-0">
				{main ? (
					<>
						<div className="flex gap-6">
							<MainNews
								item={main}
								list={list}
								fresh={
									seen !== null &&
									seen !== main.version &&
									latestRelease(list)?.version === main.version
								}
								plan={plan}
							/>
							{side.length > 0 && (
								<ul className="flex min-w-0 flex-1 flex-col gap-3">
									{side.map((item) => (
										<SideNews key={item.version} item={item} list={list} />
									))}
								</ul>
							)}
						</div>
						{posts && plan.posts && (
							<ul
								className="mt-4 grid content-between gap-x-6"
								style={{
									height: plan.posts.height ?? undefined,
									gridTemplateColumns: `repeat(${plan.posts.columns}, minmax(0, 1fr))`,
									rowGap: plan.posts.gap,
								}}
							>
								{posts.map((item) => (
									<Post
										key={item.version}
										item={item}
										list={list}
										lines={plan.posts!.lines}
										image={plan.posts!.image}
									/>
								))}
							</ul>
						)}
					</>
				) : (
					showSkeleton && <NewsSkeleton plan={plan} />
				)}
			</div>
			{main && allVersions && (
				<Button
					variant="more"
					size="sm"
					className="col-start-2 row-start-1 ml-3 h-6 font-normal text-muted-foreground hover:text-foreground"
					onClick={() => openNewsLink(allVersions)}
				>
					{t("news.all")}
					<ExternalLink className="size-3.5" />
				</Button>
			)}
		</HomeBlock>
	);
}

/** Вызывать внутри компонента с `useTranslation()`. */
function useNewsMeta(item: NewsItem) {
	const { t } = useTranslation();
	return `${t(`news.kind.${item.kind}`)} · ${formatDate(newsDate(item.date))}`;
}

function MainNews({
	item,
	list,
	fresh,
	plan,
}: {
	item: NewsItem;
	list: NewsList | null;
	fresh: boolean;
	plan: NewsLayout;
}) {
	const { t } = useTranslation();
	const { instances } = useInstances();
	const meta = useNewsMeta(item);
	const existing = instances.filter((i) => i.gameVersion === item.version).sort(compareRecent)[0];
	return (
		<div className="shrink-0" style={{ width: plan.half }}>
			<div className="-m-2">
				<NewsLink item={item} list={list} className="flex gap-4 p-2">
					<NewsPicture url={item.imageUrl} size={plan.image} />
					<span className="min-w-0 flex-1">
						<span className="block truncate text-[15px]/5 font-semibold">
							{newsHeadline(item)}
						</span>
						<span className="flex h-5 min-w-0 items-center gap-2 text-[13px]/[18px] text-muted-foreground">
							<span className="truncate">{meta}</span>
							{fresh && <Badge className="h-[18px] shrink-0">{t("whatsNew.badgeNew")}</Badge>}
						</span>
						<Summary item={item} lines={plan.lines} className="mt-1" />
					</span>
				</NewsLink>
			</div>
			<div className="mt-4 flex items-center gap-2">
				{wikiUrl(item.wikiUrl) && (
					<Button
						variant="outline"
						size="sm"
						aria-label={`${t("news.readAria", { version: item.version })}. ${t("news.opensWiki")}`}
						onClick={() => openNews(item, list)}
					>
						{t("news.read")}
						<ExternalLink className="size-3.5" />
					</Button>
				)}
				{existing ? (
					<Button
						variant="ghost"
						size="sm"
						aria-label={`${t("common.open")}: ${existing.name}`}
						onClick={() => navigate(instancePath(existing.id))}
					>
						{t("common.open")}
					</Button>
				) : (
					<Button
						variant="ghost"
						size="sm"
						onClick={(e) =>
							openCreateInstanceDialog(e.currentTarget, {
								gameVersion: item.version,
								loader: "vanilla",
								showSnapshots: item.kind !== "release",
							})
						}
					>
						{t("news.create")}
					</Button>
				)}
			</div>
		</div>
	);
}

/** Число строк считает раскладка, поэтому не классом. */
function Summary({ item, lines, className }: { item: NewsItem; lines: number; className?: string }) {
	return (
		<span
			className={cn(
				"line-clamp-(--lines) text-[13px]/[18px] [overflow-wrap:anywhere] text-muted-foreground",
				className,
			)}
			style={{ "--lines": lines } as React.CSSProperties}
		>
			{newsSummary(item)}
		</span>
	);
}

/** Вся запись ведёт на статью; адреса нет — это просто текст. */
function NewsLink({
	item,
	list,
	className,
	children,
}: {
	item: NewsItem;
	list: NewsList | null;
	className: string;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const meta = useNewsMeta(item);
	const box = cn("w-full min-w-0 rounded-lg text-left", className);
	if (!wikiUrl(item.wikiUrl)) return <div className={box}>{children}</div>;
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					role="link"
					aria-label={`${newsHeadline(item)}. ${meta}. ${t("news.opensWiki")}`}
					className={cn(
						box,
						"transition-colors duration-(--duration-fast) hover:bg-control focus-visible:-outline-offset-2",
					)}
					onClick={() => openNews(item, list)}
				>
					{children}
				</button>
			</TooltipTrigger>
			<TooltipContent>{t("news.opensWiki")}</TooltipContent>
		</Tooltip>
	);
}

function SideNews({ item, list }: { item: NewsItem; list: NewsList | null }) {
	const meta = useNewsMeta(item);
	return (
		<li className="-mx-2 -my-1">
			<NewsLink item={item} list={list} className="block px-2 py-1">
				<span className="block truncate text-sm/5 font-semibold">{newsHeadline(item)}</span>
				<span className="block truncate text-[13px]/[18px] text-muted-foreground">{meta}</span>
				<Summary item={item} lines={2} className="mt-1" />
			</NewsLink>
		</li>
	);
}

function Post({
	item,
	list,
	lines,
	image,
}: {
	item: NewsItem;
	list: NewsList | null;
	lines: number;
	image: number;
}) {
	const meta = useNewsMeta(item);
	return (
		<li className="-mx-2">
			<NewsLink item={item} list={list} className="flex h-full items-start gap-3 p-2">
				<NewsPicture url={item.imageUrl} size={image} />
				<span className="min-w-0 flex-1">
					<span className="block truncate text-sm/5 font-semibold">{newsHeadline(item)}</span>
					<span className="block truncate text-xs/4 text-muted-foreground">{meta}</span>
					<Summary item={item} lines={lines} className="mt-0.5" />
				</span>
			</NewsLink>
		</li>
	);
}

function NewsSkeleton({ plan }: { plan: NewsLayout }) {
	const lines = (
		<div className="flex min-w-0 flex-1 flex-col gap-2">
			<Skeleton className="h-4 w-40 max-w-full" />
			<Skeleton className="h-3 w-24" />
			<Skeleton className="mt-1 h-3 w-full" />
			<Skeleton className="h-3 w-4/5" />
		</div>
	);
	return (
		<div className="flex gap-6">
			<div className="flex shrink-0 gap-4" style={{ width: plan.half }}>
				<Skeleton className="shrink-0 rounded-xl" style={{ width: plan.image, height: plan.image }} />
				{lines}
			</div>
			<div className="flex min-w-0 flex-1 flex-col gap-6">
				{lines}
				{lines}
			</div>
		</div>
	);
}
