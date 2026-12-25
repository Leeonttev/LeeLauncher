import {
	ChevronRight,
	Ellipsis,
	FileDown,
	FolderOpen,
	OctagonX,
	Package,
	Plus,
	TriangleAlert,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { HomeBlock } from "@/components/home/home-block";
import { HomeSessions } from "@/components/home/home-sessions";
import { HomeStats } from "@/components/home/home-stats";
import { HomeWorlds } from "@/components/home/home-worlds";
import { GameAccount, GameAccountHeads } from "@/components/instances/game-account";
import { SquareCover } from "@/components/instances/instance-cover";
import { onLinkKeyDown } from "@/components/instances/instance-link";
import { InstanceMenuContent } from "@/components/instances/instance-menu";
import { useSessionSeconds, useShownGameAccounts } from "@/components/instances/instance-text";
import { PlayButton } from "@/components/instances/play-button";
import { VulnBadge } from "@/components/instances/vuln-badge";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccounts } from "@/lib/accounts";
import type { Instance } from "@/lib/api";
import { useAppearance } from "@/lib/appearance";
import { setCatalogType } from "@/lib/catalog";
import { coverArt } from "@/lib/covers";
import { bytesParts, useDownloads } from "@/lib/downloads";
import { formatDuration, formatPercent, formatWhenCapitalized } from "@/lib/format";
import { COVER_GAP, hasPlayed, type HomeLayout, type HomeSize } from "@/lib/home";
import {
	gameSessions,
	failureText,
	openCreateInstanceDialog,
	openInstanceFolder,
	progressValue,
	stageShortText,
	statusOf,
	unfinishedWork,
	useInstances,
} from "@/lib/instances";
import { versionLabel } from "@/lib/loaders";
import { pickModpackFile } from "@/lib/modpacks";
import { ariaDeleteKey, ariaShortcut } from "@/lib/platform";
import { instancePath, navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

const TITLE: Record<HomeSize, { one: string; two: string }> = {
	s: { one: "text-xl/6", two: "text-[17px]/5" },
	m: { one: "text-[26px]/8", two: "text-[22px]/[26px]" },
	l: { one: "text-[30px]/9", two: "text-[26px]/[31px]" },
	xl: { one: "text-[34px]/10", two: "text-[30px]/9" },
};

/** Выбранная сборка. Размер постоянный: от выбора, установки и длины названия страница не прыгает. */
export function HomeHero({
	instance,
	instances,
	layout,
}: {
	instance: Instance;
	instances: Instance[];
	layout: HomeLayout;
}) {
	const store = useInstances();
	const accounts = useAccounts();
	const sessions = gameSessions(store, accounts);
	return (
		<HomeBlock
			rect={layout.hero}
			layout={layout}
			aria-label={instance.name}
			className="flex"
			style={{ gap: layout.columnGap }}
		>
			<Fade id={instance.id} style={{ width: layout.heroWidth }} className="shrink-0">
				<HeroBody instance={instance} layout={layout} />
			</Fade>
			{sessions.length > 1 ? (
				<HomeSessions sessions={sessions} layout={layout} />
			) : (
				<Fade id={instance.id} className="min-w-0 flex-1">
					<HomeWorlds instance={instance} layout={layout} />
				</Fade>
			)}
			{layout.stats > 0 && instances.length > 1 && hasPlayed(instances) && (
				<HomeStats instances={instances} width={layout.stats} />
			)}
		</HomeBlock>
	);
}

/** Сменилась сборка — содержимое сменяется прозрачностью на том же месте. */
function Fade({
	id,
	className,
	style,
	children,
}: {
	id: string;
	className: string;
	style?: React.CSSProperties;
	children: ReactNode;
}) {
	const { reduceMotion } = useAppearance();
	return (
		<div className={cn("grid", className)} style={style}>
			<AnimatePresence initial={false}>
				<motion.div
					key={id}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0, pointerEvents: "none" }}
					transition={{ duration: reduceMotion ? 0 : 0.2 }}
					className="flex min-w-0 [grid-area:1/1]"
				>
					{children}
				</motion.div>
			</AnimatePresence>
		</div>
	);
}

function HeroBody({ instance, layout }: { instance: Instance; layout: HomeLayout }) {
	const { t } = useTranslation();
	const store = useInstances();
	const status = statusOf(instance, store);
	const titleRef = useRef<HTMLButtonElement>(null);
	const moreRef = useRef<HTMLButtonElement>(null);
	const small = layout.size === "s";
	const actionsLabel = t("instances.card.actions", { name: instance.name });
	const square = cn("shrink-0", small ? "size-9" : "size-11");

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div className="flex min-w-0 flex-1 flex-col justify-between">
					<div className="flex" style={{ gap: COVER_GAP }}>
						<SquareCover art={coverArt(instance)} size={layout.cover} className="rounded-lg" />
						<div className="min-w-0 flex-1">
							<HeroTitle
								id={instance.id}
								name={instance.name}
								size={layout.size}
								single={status === "installing" || status === "queued"}
								buttonRef={titleRef}
								onOpen={() => navigate(instancePath(instance.id))}
								onKeyDown={onLinkKeyDown(instance, status)}
							/>
							<HeroMeta instance={instance} width={layout.text} />
						</div>
					</div>
					<div data-home-play className="flex items-center gap-1">
						<PlayButton instance={instance} size={small ? "card-sm" : "card"} />
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon"
									className={square}
									aria-label={t("instance.openFolder")}
									onClick={() => void openInstanceFolder(instance.id)}
								>
									<FolderOpen />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("instance.openFolder")}</TooltipContent>
						</Tooltip>
						<DropdownMenu>
							<Tooltip>
								<TooltipTrigger asChild>
									<DropdownMenuTrigger asChild>
										<Button
											ref={moreRef}
											variant="ghost"
											size="icon"
											className={square}
											aria-label={actionsLabel}
										>
											<Ellipsis />
										</Button>
									</DropdownMenuTrigger>
								</TooltipTrigger>
								<TooltipContent>{actionsLabel}</TooltipContent>
							</Tooltip>
							<InstanceMenuContent
								instance={instance}
								kind="dropdown"
								focusTarget={() => moreRef.current}
							/>
						</DropdownMenu>
					</div>
				</div>
			</ContextMenuTrigger>
			<InstanceMenuContent instance={instance} kind="context" focusTarget={() => titleRef.current} />
		</ContextMenu>
	);
}

/** Не помещается в строку — кегль меньше и две строки, дальше многоточие. */
function HeroTitle({
	id,
	name,
	size,
	single,
	buttonRef,
	onOpen,
	onKeyDown,
}: {
	id: string;
	name: string;
	size: HomeSize;
	single: boolean;
	buttonRef: React.Ref<HTMLButtonElement>;
	onOpen: () => void;
	onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}) {
	const probeRef = useRef<HTMLSpanElement>(null);
	const [wraps, setWraps] = useState(false);
	useLayoutEffect(() => {
		const probe = probeRef.current;
		const text = probe?.firstElementChild;
		if (!probe || !text) return;
		const measure = () => setWraps(probe.scrollWidth > probe.clientWidth);
		measure();
		// Ширина меняется и без смены названия: догрузился шрифт, изменилось окно.
		const observer = new ResizeObserver(measure);
		observer.observe(probe);
		observer.observe(text);
		return () => observer.disconnect();
	}, [name, size]);
	const two = wraps && !single;
	const face = "font-semibold tracking-[-0.02em]";
	return (
		<h2 className="relative w-full min-w-0">
			<span
				ref={probeRef}
				aria-hidden
				className={cn(
					"pointer-events-none invisible absolute inset-x-0 top-0 overflow-hidden whitespace-nowrap",
					face,
					TITLE[size].one,
				)}
			>
				<span className="inline-block">{name}</span>
			</span>
			<button
				ref={buttonRef}
				type="button"
				data-home-title={id}
				aria-keyshortcuts={ariaDeleteKey}
				className={cn(
					"block max-w-full rounded-sm text-left hover:underline hover:decoration-1 hover:underline-offset-4",
					face,
				)}
				onClick={onOpen}
				onKeyDown={onKeyDown}
			>
				<span
					className={
						two
							? cn("line-clamp-2 [overflow-wrap:anywhere]", TITLE[size].two)
							: cn("block truncate", TITLE[size].one)
					}
					onPointerEnter={titleIfTruncated}
				>
					{name}
				</span>
			</button>
		</h2>
	);
}

const LINE = "block w-full truncate text-sm/5";
/** В узком столбце «296 МБ из 701 МБ» помещается только мельче. */
const NARROW = 150;

function HeroMeta({ instance, width }: { instance: Instance; width: number }) {
	const { t } = useTranslation();
	const store = useInstances();
	const downloads = useDownloads();
	const session = useSessionSeconds(instance, store);
	const accounts = useShownGameAccounts(instance.id, store);
	const status = statusOf(instance, store);

	if (status === "queued" || status === "installing") {
		const value = progressValue(instance, store);
		const stage = status === "queued" ? t("install.stage.queued") : stageShortText(instance, store);
		const percent = value === null ? null : Math.round(value * 100);
		const label = percent === null ? stage : `${stage} · ${formatPercent(percent)}`;
		const task = downloads.items.find((d) => d.instanceId === instance.id && d.state === "running");
		const [bytes, left] = task ? bytesParts(task, false) : [];
		return (
			<div className="mt-2 w-full text-muted-foreground">
				<Progress
					value={value}
					role="progressbar"
					aria-label={t("install.progressLabel", { name: instance.name })}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={percent ?? undefined}
					aria-valuetext={label}
					className="h-2.5"
					// Целое число делений по 4 px с зазором 3.
					style={{ width: Math.floor((width + 3) / 7) * 7 - 3 }}
				/>
				<span
					aria-hidden
					className={cn(LINE, "mt-1.5 text-foreground", width < NARROW && "text-[13px]/5")}
					onPointerEnter={titleIfTruncated}
				>
					{label}
				</span>
				{/* Место под строки есть всегда. */}
				{[bytes, left].map((text, i) => (
					<span
						key={i}
						className={cn(LINE, "h-5", width < NARROW && "text-xs/5")}
						onPointerEnter={titleIfTruncated}
					>
						{text}
					</span>
				))}
			</div>
		);
	}

	const played =
		instance.playtime >= 60 ? t("home.played", { total: formatDuration(instance.playtime) }) : null;
	let state: ReactNode;
	let detail: string | null = null;
	if (status === "running") {
		const duration = formatDuration(session ?? 0);
		const nicks = accounts.map((a) => a.username).join(", ");
		const many = accounts.length > 1;
		state = (
			<>
				<span
					aria-hidden={accounts.length > 0 || undefined}
					className={cn(LINE, "text-primary-text")}
				>
					{many
						? t("instances.card.playingMany", { count: accounts.length, duration })
						: t("instances.card.playing", { duration })}
				</span>
				{accounts.length > 0 && (
					<span className="flex h-5 min-w-0 items-center gap-2">
						{many ? (
							<>
								<GameAccountHeads accounts={accounts} ringClassName="ring-panel" />
								<span aria-hidden className="truncate">
									{nicks}
								</span>
							</>
						) : (
							<GameAccount account={accounts[0]} />
						)}
						<span className="sr-only">
							{many
								? t("instances.card.playingManyAs", { count: accounts.length, nicks })
								: t("instances.card.playingAs", { nick: nicks, duration })}
						</span>
					</span>
				)}
				{played && <span className={LINE}>{played}</span>}
			</>
		);
	} else if (status === "install_failed") {
		const work = unfinishedWork(instance);
		const Icon = work ? TriangleAlert : OctagonX;
		state = (
			<span className={cn("flex items-start gap-1.5", work ? "text-warning" : "text-destructive")}>
				<Icon className="mt-0.5 shrink-0" />
				<span className="line-clamp-2" onPointerEnter={titleIfTruncated}>
					{work ? t(`instances.card.unfinished.${work}`) : t("instances.card.installFailed")}
				</span>
			</span>
		);
		detail = failureText(instance, store);
	} else if (status === "not_installed") {
		state = t("export.notInstalled");
	} else {
		state = (
			<>
				<span className={LINE}>
					{instance.lastPlayedAt ? formatWhenCapitalized(instance.lastPlayedAt) : t("time.never")}
				</span>
				{played && <span className={LINE}>{played}</span>}
			</>
		);
	}

	return (
		<div className="mt-2 w-full text-sm/5 text-muted-foreground">
			<span className="flex min-w-0 items-center gap-1.5">
				<span className="truncate">{versionLabel(instance)}</span>
				<VulnBadge instance={instance} />
			</span>
			{state}
			{detail && (
				<span
					className="line-clamp-3 text-[13px]/[18px] [overflow-wrap:anywhere]"
					onPointerEnter={titleIfTruncated}
				>
					{detail}
				</span>
			)}
		</div>
	);
}

/** Сборок нет. Виден призыв добавить аккаунт — главная кнопка у него, а здесь обычная. */
export function HomeHeroEmpty({ layout, secondary }: { layout: HomeLayout; secondary: boolean }) {
	const { t } = useTranslation();
	const small = layout.size === "s";
	return (
		<HomeBlock
			rect={layout.hero}
			layout={layout}
			aria-labelledby="home-empty"
			className="flex"
			style={{ gap: layout.columnGap }}
		>
			<div className="flex shrink-0 flex-col items-start" style={{ width: layout.heroWidth }}>
				<h2
					id="home-empty"
					className={cn("font-semibold tracking-[-0.02em]", TITLE[layout.size].two)}
				>
					{t("home.hero.emptyTitle")}
				</h2>
				<p className="mt-2 line-clamp-3 text-sm/5 text-muted-foreground">
					{t("home.hero.emptyDescription")}
				</p>
				<Button
					variant={secondary ? "outline" : "default"}
					data-home-title=""
					aria-keyshortcuts={ariaShortcut("N")}
					className={cn("mt-auto", !small && "h-11 px-6 text-[15px]")}
					onClick={(e) => openCreateInstanceDialog(e.currentTarget)}
				>
					<Plus />
					{t("instances.create")}
				</Button>
			</div>
			<div className="min-w-0 flex-1">
				<h3 className="truncate text-[13px]/[18px] text-muted-foreground">{t("home.start.title")}</h3>
				<div className="mt-2.5">
					<StartRow
						layout={layout}
						icon={<Package />}
						title={t("home.start.modpacks")}
						hint={t("home.start.modpacksHint")}
						onClick={() => {
							setCatalogType("modpack");
							navigate("/catalog");
						}}
					/>
					<StartRow
						layout={layout}
						icon={<FileDown />}
						title={t("home.start.file")}
						hint={t("home.start.fileHint")}
						onClick={(button) => void pickModpackFile(button)}
					/>
				</div>
			</div>
		</HomeBlock>
	);
}

function StartRow({
	layout,
	icon,
	title,
	hint,
	onClick,
}: {
	layout: HomeLayout;
	icon: ReactNode;
	title: string;
	hint: string;
	onClick: (button: HTMLElement) => void;
}) {
	return (
		<button
			type="button"
			className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-lg px-2 text-left transition-colors duration-(--duration-fast) hover:bg-control focus-visible:-outline-offset-2"
			style={{ height: layout.sideRow }}
			onClick={(e) => onClick(e.currentTarget)}
		>
			<span
				aria-hidden
				className="flex shrink-0 items-center justify-center rounded-lg bg-control"
				style={{ width: layout.worldCover, height: layout.worldCover }}
			>
				{icon}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm/5 font-medium">{title}</span>
				<span className="block truncate text-xs/4 text-muted-foreground">{hint}</span>
			</span>
			<ChevronRight aria-hidden className="mr-2 shrink-0 text-muted-foreground" />
		</button>
	);
}

export function HomeHeroSkeleton({ layout }: { layout: HomeLayout }) {
	return (
		<div className="flex h-full flex-col justify-between" style={{ width: layout.heroWidth }}>
			<div className="flex" style={{ gap: COVER_GAP }}>
				<Skeleton
					className="shrink-0 rounded-lg"
					style={{ width: layout.cover, height: layout.cover }}
				/>
				<div className="flex flex-1 flex-col gap-3">
					<Skeleton className="h-6 w-4/5" />
					<Skeleton className="h-4 w-3/5" />
					<Skeleton className="h-4 w-2/5" />
				</div>
			</div>
			<Skeleton className={cn("rounded-lg", layout.size === "s" ? "h-9" : "h-11")} />
		</div>
	);
}
