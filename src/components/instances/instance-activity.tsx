import {
	ChevronRight,
	Gamepad2,
	Hand,
	LoaderCircle,
	OctagonX,
	Package,
	ShieldAlert,
	TriangleAlert,
	type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FadeScroll } from "@/components/fade-scroll";
import { WorldRow } from "@/components/home/home-worlds";
import {
	FailedEvent,
	ManualEvent,
	ModpackRow,
	ModpackUpdateEvent,
	PlayingEvent,
	ProgressEvent,
	SuspectedEvent,
	VulnerableEvent,
} from "@/components/instances/instance-events";
import { useAccounts } from "@/lib/accounts";
import type { Instance } from "@/lib/api";
import { useDownloads } from "@/lib/downloads";
import { initGameSettings } from "@/lib/game-settings";
import { ACTIVITY_PADDING } from "@/lib/instance-layout";
import { openInstanceEvent, useInstancePageState } from "@/lib/instance-page";
import {
	canEnterWorld,
	hasProcess,
	stageText,
	statusOf,
	unfinishedWork,
	useInstances,
} from "@/lib/instances";
import { useManualPending } from "@/lib/manual";
import { activeModpackTask, checkModpackUpdate, useModpackCheck } from "@/lib/modpacks";
import { useFontVulnDismissed } from "@/lib/security";
import { cn } from "@/lib/utils";
import { recentWorlds, useWorlds } from "@/lib/worlds";

type InstanceEvent = {
	kind: string;
	icon: LucideIcon;
	tone?: string;
	/** Строкой, пока раскрыто другое. */
	short: string;
	/** Перебивает раскрытое вручную. */
	urgent?: boolean;
	/** Вслух не читается. */
	quiet?: boolean;
	body: ReactNode;
};

const WORLDS = 4;
const WORLD = { sideRow: 48, worldCover: 36 } as const;
/** Заголовок миров и отступ под ним. */
const WORLDS_HEAD = 20 + 8;
const PART_GAP = 14;

function useInstanceEvents(instance: Instance): InstanceEvent[] {
	const { t } = useTranslation();
	const store = useInstances();
	const downloads = useDownloads();
	const dismissed = useFontVulnDismissed(instance.id);
	const manual = useManualPending(instance.id);
	const check = useModpackCheck(instance.id);
	const status = statusOf(instance, store);
	const task = activeModpackTask(downloads, instance.id);
	const playing = hasProcess(instance.id, store);
	const events: InstanceEvent[] = [];

	if (status === "running")
		events.push({
			kind: "playing",
			icon: Gamepad2,
			short: t("sessions.title"),
			urgent: true,
			quiet: true,
			body: <PlayingEvent instance={instance} />,
		});
	if (status === "queued" || status === "installing" || status === "launching" || task)
		events.push({
			kind: "progress",
			icon: LoaderCircle,
			short:
				status === "queued"
					? t("install.stage.queued")
					: status === "installed" || status === "running"
						? t("modpack.strip.updatingShort")
						: stageText(instance, store),
			urgent: true,
			body: <ProgressEvent instance={instance} />,
		});
	if (status === "install_failed") {
		const work = unfinishedWork(instance);
		events.push({
			kind: "failed",
			icon: work ? TriangleAlert : OctagonX,
			tone: work ? "text-warning" : "text-destructive",
			short: work ? t(`instance.side.unfinished.${work}`) : t("install.failed"),
			urgent: true,
			body: <FailedEvent instance={instance} />,
		});
	}
	if (instance.unfinished === "suspected" && (status === "installed" || playing))
		events.push({
			kind: "suspected",
			icon: TriangleAlert,
			tone: "text-warning",
			short: t("instance.side.suspected"),
			body: <SuspectedEvent instance={instance} />,
		});
	if (instance.fontVulnerable === true && !dismissed)
		events.push({
			kind: "vulnerable",
			icon: ShieldAlert,
			tone: "text-warning",
			short: t("instance.side.vulnerable"),
			body: <VulnerableEvent instance={instance} />,
		});
	if (manual.length > 0)
		events.push({
			kind: "manual",
			icon: Hand,
			tone: "text-warning",
			short: t("instance.side.manual", { count: manual.length }),
			body: <ManualEvent instance={instance} count={manual.length} />,
		});
	const latest = check?.status === "ready" && check.result?.available && !task ? check.result.latest : null;
	if (instance.modpack && latest)
		events.push({
			kind: "modpack",
			icon: Package,
			short: t("instance.side.modpackUpdate", { version: latest.number }),
			body: (
				<ModpackUpdateEvent
					instance={instance}
					link={instance.modpack}
					latest={latest}
					disabled={playing}
				/>
			),
		});
	return events;
}

/** Под разделами: события сборки, её модпак и последние миры. */
export function InstanceActivity({
	instance,
	height,
	worlds: withWorlds,
}: {
	instance: Instance;
	height: number;
	worlds: boolean;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const accounts = useAccounts();
	const page = useInstancePageState();
	const events = useInstanceEvents(instance);
	const worlds = useWorlds(instance.id);
	const bodyRef = useRef<HTMLDivElement>(null);
	const focused = useRef<Element | null>(null);
	const opening = useRef(false);
	const [used, setUsed] = useState(0);
	const link = instance.modpack ?? null;
	const versionId = link?.versionId;

	useEffect(() => initGameSettings(), []);
	useEffect(() => {
		if (link) void checkModpackUpdate(instance.id);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [instance.id, versionId, link === null]);

	const saved = page.opened[instance.id];
	const top = events[0];
	const valid = saved && top && (saved.over === top.kind || !top.urgent);
	const open = (valid && events.find((event) => event.kind === saved.kind)) || top;
	const rest = events.filter((event) => event !== open);
	const packRow = link && open?.kind !== "modpack" && !rest.some((event) => event.kind === "modpack");
	const hasEvents = Boolean(open || packRow);

	const recent = withWorlds ? recentWorlds(worlds?.items ?? []) : [];
	const free = height - 2 * ACTIVITY_PADDING - WORLDS_HEAD - (hasEvents ? used + PART_GAP : 0);
	const fits = Math.floor(free / WORLD.sideRow);
	const shown = recent.slice(0, Math.min(WORLDS, hasEvents ? Math.max(0, fits) : Math.max(1, fits)));
	const loading = withWorlds && (!worlds || worlds.status === "loading");
	const ready = canEnterWorld(instance, accounts, store);

	useLayoutEffect(() => {
		const node = bodyRef.current;
		if (!node) return;
		const update = () => setUsed(node.offsetHeight);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(node);
		return () => observer.disconnect();
	}, [hasEvents]);

	// Кнопка исчезла вместе с событием: фокус — на текущий раздел, а не на body.
	useLayoutEffect(() => {
		if (opening.current) {
			opening.current = false;
			bodyRef.current?.querySelector<HTMLElement>("[data-event]")?.focus({ preventScroll: true });
			return;
		}
		const last = focused.current;
		if (!last || last.isConnected) return;
		focused.current = null;
		if (document.activeElement && document.activeElement !== document.body) return;
		document
			.querySelector<HTMLElement>("[data-instance-page] [role=tab][aria-selected=true]")
			?.focus({ preventScroll: true });
	});

	const full = shown.length > 0 || loading;
	return (
		<>
			<p role="status" className="sr-only">
				{events
					.filter((event) => !event.quiet)
					.map((event) => event.short)
					.join(". ")}
			</p>
			{(hasEvents || full) && (
				<aside
					aria-label={t("instance.side.label")}
					className="shrink-0 overflow-clip rounded-2xl bg-panel"
					style={full ? { height } : { maxHeight: height }}
					onFocus={(event) => (focused.current = event.target)}
				>
					<FadeScroll style={full ? { height } : { maxHeight: height }}>
						<div style={{ padding: ACTIVITY_PADDING }}>
							{hasEvents && (
								<div ref={bodyRef}>
									{open && (
										<motion.div
											key={open.kind}
											data-event
											tabIndex={-1}
											initial={{ opacity: 0 }}
											animate={{ opacity: 1 }}
											transition={{ duration: 0.15 }}
											className="outline-none"
										>
											{open.body}
										</motion.div>
									)}
									{rest.length > 0 && (
										<div className="-mx-2 mt-2">
											{rest.map((event) => (
												<EventRow
													key={event.kind}
													event={event}
													onOpen={() => {
														opening.current = true;
														openInstanceEvent(instance.id, {
															kind: event.kind,
															over: top.kind,
														});
													}}
												/>
											))}
										</div>
									)}
									{packRow && (
										<div className={cn(open && "mt-2.5")}>
											<ModpackRow instance={instance} link={link} />
										</div>
									)}
								</div>
							)}
							{shown.length > 0 && (
								<div style={hasEvents ? { marginTop: PART_GAP } : undefined}>
									<h2 className="mb-2 truncate text-sm/5 font-semibold">
										{t("home.lastWorlds")}
									</h2>
									{shown.map((world) => (
										<WorldRow
											key={world.folder}
											instance={instance}
											world={world}
											playable={ready && world.quickPlay}
											layout={WORLD}
										/>
									))}
								</div>
							)}
						</div>
					</FadeScroll>
				</aside>
			)}
		</>
	);
}

function EventRow({ event, onOpen }: { event: InstanceEvent; onOpen: () => void }) {
	const Icon = event.icon;
	return (
		<button
			type="button"
			className="row-plate flex h-9 w-full items-center gap-2 px-2 text-left text-[13px]/[18px]"
			onClick={onOpen}
		>
			<Icon className={cn("shrink-0", event.tone ?? "text-muted-foreground")} />
			<span className="min-w-0 flex-1 truncate" title={event.short}>
				{event.short}
			</span>
			<ChevronRight className="shrink-0 text-muted-foreground" />
		</button>
	);
}
