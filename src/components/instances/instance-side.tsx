import {
	ChevronLeft,
	Ellipsis,
	FolderOpen,
	Globe,
	Image,
	Puzzle,
	RefreshCw,
	ScrollText,
	Settings,
	type LucideIcon,
} from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { InstanceActivity } from "@/components/instances/instance-activity";
import { SquareCover } from "@/components/instances/instance-cover";
import { InstanceMenuContent } from "@/components/instances/instance-menu";
import { PlayButton } from "@/components/instances/play-button";
import { VulnBadge } from "@/components/instances/vuln-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance } from "@/lib/api";
import { useInstanceContent } from "@/lib/content";
import { coverArt } from "@/lib/covers";
import { formatDuration, formatNumber } from "@/lib/format";
import { SIDE_GAP, SIDE_PADDING, type InstanceLayout } from "@/lib/instance-layout";
import { INSTANCE_TABS, type InstanceTab } from "@/lib/instance-page";
import { hasProcess, openInstanceFolder, useInstances } from "@/lib/instances";
import { versionLabel } from "@/lib/loaders";
import { ariaBackShortcut } from "@/lib/platform";
import { goBack } from "@/lib/router";
import { useScreenshots } from "@/lib/screenshots";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { useWorlds } from "@/lib/worlds";

const TAB_ICONS: Record<InstanceTab, LucideIcon> = {
	content: Puzzle,
	worlds: Globe,
	screenshots: Image,
	log: ScrollText,
	settings: Settings,
};

/** Длиннее — мельче и в две строки. */
const LONG_NAME = 12;

export function BackToInstances({ className }: { className?: string }) {
	const { t } = useTranslation();
	return (
		<Button
			variant="ghost"
			size="xs"
			aria-keyshortcuts={ariaBackShortcut}
			className={cn("self-start px-1.5 font-normal", className)}
			onClick={() => goBack("/instances")}
		>
			<ChevronLeft />
			{t("instance.back")}
		</Button>
	);
}

/** Слева: сама сборка с разделами, ниже — что с ней происходит. */
export function InstanceSide({
	instance,
	layout,
	tab,
}: {
	instance: Instance;
	layout: InstanceLayout;
	tab: InstanceTab;
}) {
	const { side, height, gap } = layout;
	return (
		<div className="absolute top-0 left-0 flex flex-col" style={{ width: side.width, height, gap }}>
			<section
				aria-labelledby="instance-title"
				className="flex shrink-0 grow flex-col rounded-2xl bg-panel"
				style={{ minHeight: side.upper, padding: SIDE_PADDING }}
			>
				<BackToInstances className="mb-2" />
				<Heading instance={instance} layout={layout} />
				<Actions instance={instance} layout={layout} />
				<Sections instance={instance} layout={layout} tab={tab} />
			</section>
			<InstanceActivity
				key={instance.id}
				instance={instance}
				height={side.lower}
				worlds={tab !== "worlds"}
			/>
		</div>
	);
}

function Heading({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t } = useTranslation();
	const small = layout.size === "s";
	const long = instance.name.length > LONG_NAME;
	return (
		<div className="flex shrink-0 items-center gap-3 px-1.5" style={{ height: layout.cover }}>
			<SquareCover art={coverArt(instance)} size={layout.cover} scale={2} className="rounded-lg" />
			<div className="min-w-0 flex-1">
				<h1
					id="instance-title"
					className={cn(
						"line-clamp-2 font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]",
						small ? "text-[15px]/[17px]" : long ? "text-[15px]/[19px]" : "text-xl/6",
					)}
					onPointerEnter={titleIfTruncated}
				>
					{instance.name}
				</h1>
				<p className="mt-0.5 flex items-center gap-1 text-[13px]/[18px] text-muted-foreground">
					<span className="truncate" onPointerEnter={titleIfTruncated}>
						{versionLabel(instance)}
					</span>
					<VulnBadge instance={instance} />
				</p>
				{!small && !long && instance.playtime >= 60 && (
					<p
						className="truncate text-[13px]/[18px] text-muted-foreground"
						onPointerEnter={titleIfTruncated}
					>
						{t("home.played", { total: formatDuration(instance.playtime) })}
					</p>
				)}
			</div>
		</div>
	);
}

function Actions({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t } = useTranslation();
	const moreRef = useRef<HTMLButtonElement>(null);
	const small = layout.size === "s";
	const label = t("instance.actions", { name: instance.name });
	const box = { width: 36, height: layout.button };
	return (
		<div
			className="flex shrink-0 items-center gap-1"
			style={{ marginBlock: SIDE_GAP, height: layout.button }}
		>
			<PlayButton instance={instance} size={small ? "side-sm" : "side"} />
			{!small && (
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant="ghost"
							size="icon"
							aria-label={t("instance.openFolder")}
							style={box}
							onClick={() => void openInstanceFolder(instance.id)}
						>
							<FolderOpen />
						</Button>
					</TooltipTrigger>
					<TooltipContent>{t("instance.openFolder")}</TooltipContent>
				</Tooltip>
			)}
			<DropdownMenu>
				<Tooltip>
					<TooltipTrigger asChild>
						<DropdownMenuTrigger asChild>
							<Button ref={moreRef} variant="ghost" size="icon" aria-label={label} style={box}>
								<Ellipsis />
							</Button>
						</DropdownMenuTrigger>
					</TooltipTrigger>
					<TooltipContent>{label}</TooltipContent>
				</Tooltip>
				<InstanceMenuContent
					instance={instance}
					kind="dropdown"
					onPage
					focusTarget={() => moreRef.current}
				/>
			</DropdownMenu>
		</div>
	);
}

function Sections({
	instance,
	layout,
	tab,
}: {
	instance: Instance;
	layout: InstanceLayout;
	tab: InstanceTab;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const content = useInstanceContent(instance.id);
	const worlds = useWorlds(instance.id);
	const screenshots = useScreenshots(instance.id, false);
	const updates = content?.status === "ready" ? content.items.filter((item) => item.update).length : 0;
	const counts: Partial<Record<InstanceTab, number>> = {
		content: content?.status === "ready" ? content.items.length : undefined,
		worlds: worlds?.status === "ready" ? worlds.items.length : undefined,
		screenshots: screenshots?.status === "ready" ? screenshots.total : undefined,
	};
	return (
		<TabsPrimitive.List aria-label={t("instance.tabsLabel")} className="flex shrink-0 flex-col">
			{INSTANCE_TABS.map((value) => {
				const Icon = TAB_ICONS[value];
				const count = counts[value];
				return (
					<TabsPrimitive.Trigger
						key={value}
						value={value}
						data-picked={value === tab || undefined}
						className="group/tab row-plate flex w-full shrink-0 items-center gap-2.5 px-2.5 text-left text-sm font-medium [--row-gap:1px] aria-selected:font-semibold"
						style={{ height: layout.section }}
					>
						<Icon className="size-[18px] shrink-0 text-muted-foreground group-aria-selected/tab:text-foreground" />
						<span className="min-w-0 flex-1 truncate">{t(`instance.tabs.${value}`)}</span>
						{value === "content" && updates > 0 && (
							<span className="flex shrink-0 items-center gap-1 text-[13px] font-normal text-primary-text tabular-nums">
								<span className="sr-only">{t("content.updates")}</span>
								<RefreshCw className="size-[13px]" />
								{updates}
							</span>
						)}
						{count !== undefined && (
							<span className="shrink-0 text-[13px] font-normal text-muted-foreground tabular-nums">
								{formatNumber(count)}
							</span>
						)}
						{value === "log" && hasProcess(instance.id, store) && (
							<span aria-hidden className="size-2 shrink-0 rounded-[3px] bg-primary" />
						)}
					</TabsPrimitive.Trigger>
				);
			})}
		</TabsPrimitive.List>
	);
}
