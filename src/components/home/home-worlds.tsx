import { ChevronRight, Earth, Play } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useAccounts } from "@/lib/accounts";
import type { Instance, World } from "@/lib/api";
import { checkContentUpdates, useInstanceContent } from "@/lib/content";
import { formatWhen } from "@/lib/format";
import type { HomeLayout } from "@/lib/home";
import { openInstancePage } from "@/lib/instance-page";
import { canEnterWorld, launchInstance, useInstances } from "@/lib/instances";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { loadWorlds, recentWorlds, useInstanceWorlds } from "@/lib/worlds";

const LIMIT = 4;
/** Сборки листают быстро: проверка обновлений — когда остановились. */
const SETTLE = 600;

/** Последние миры выбранной сборки, с входом сразу в мир. */
export function HomeWorlds({ instance, layout }: { instance: Instance; layout: HomeLayout }) {
	const { t } = useTranslation();
	const store = useInstances();
	const accounts = useAccounts();
	const worlds = useInstanceWorlds(instance.id);
	const loading = !worlds || worlds.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);
	const items = recentWorlds(worlds?.items ?? []).slice(0, LIMIT);
	const ready = canEnterWorld(instance, accounts, store);

	let body: ReactNode = null;
	if (worlds?.status === "error")
		body = (
			<div role="status" className="flex flex-col items-start gap-2 text-[13px]/[18px]">
				<p className="text-muted-foreground">{t("worlds.error.title")}</p>
				<Button variant="outline" size="sm" onClick={() => void loadWorlds(instance.id)}>
					{t("common.retry")}
				</Button>
			</div>
		);
	else if (items.length)
		body = items.map((world) => (
			<WorldRow
				key={world.folder}
				instance={instance}
				world={world}
				playable={ready && world.quickPlay}
				layout={layout}
			/>
		));
	else if (!loading)
		body = (
			<div
				className="flex flex-col items-center justify-center text-center"
				style={{ height: layout.sideRow * LIMIT }}
			>
				<Earth className="size-6 text-muted-foreground" />
				<p className="mt-3 text-sm/5 font-medium">{t("worlds.empty.title")}</p>
				<p className="mt-0.5 max-w-60 text-[13px]/[18px] text-muted-foreground">
					{t("worlds.empty.description")}
				</p>
			</div>
		);
	else if (showSkeleton)
		body = Array.from({ length: LIMIT }, (_, i) => (
			<div key={i} className="flex items-center gap-3" style={{ height: layout.sideRow }}>
				<Skeleton
					className="shrink-0 rounded-lg"
					style={{ width: layout.worldCover, height: layout.worldCover }}
				/>
				<div className="flex flex-1 flex-col gap-1.5">
					<Skeleton className="h-3 w-28 max-w-full" />
					<Skeleton className="h-2.5 w-20 max-w-full" />
				</div>
			</div>
		));

	return (
		<div className="min-w-0 flex-1" aria-busy={loading || undefined}>
			<div className="flex h-[18px] items-center justify-between gap-4">
				<h3 className="truncate text-[13px]/[18px] text-muted-foreground">{t("home.lastWorlds")}</h3>
				<ModUpdates instance={instance} />
			</div>
			<div className="mt-2.5">{body}</div>
		</div>
	);
}

function ModUpdates({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const content = useInstanceContent(instance.id);
	const mods = content?.status === "ready" ? content.items.filter((i) => i.type === "mod") : [];
	const hasMods = mods.length > 0;
	const count = mods.filter((i) => i.update).length;

	useEffect(() => {
		if (!hasMods) return;
		const timer = setTimeout(() => void checkContentUpdates(instance.id), SETTLE);
		return () => clearTimeout(timer);
	}, [instance.id, hasMods]);

	if (!count) return null;
	return (
		<button
			type="button"
			className="shrink-0 rounded-sm text-[13px]/[18px] text-primary-text hover:underline hover:underline-offset-4"
			onClick={() => openInstancePage(instance.id, "content")}
		>
			{t("home.modUpdates", { count })}
		</button>
	);
}

/** Мир с входом сразу в него; щелчок по строке открывает список миров. */
export function WorldRow({
	instance,
	world,
	playable,
	layout,
}: {
	instance: Instance;
	world: World;
	playable: boolean;
	layout: Pick<HomeLayout, "sideRow" | "worldCover">;
}) {
	const { t } = useTranslation();
	const rowRef = useRef<HTMLButtonElement>(null);
	const playFocused = useRef(false);
	const mode = world.hardcore ? t("worlds.mode.hardcore") : t(`worlds.mode.${world.mode}`);
	const when = world.lastPlayedAt ? formatWhen(new Date(world.lastPlayedAt).toISOString()) : "";

	// «Играть» пропала вместе с фокусом: возвращаем его на строку.
	useLayoutEffect(() => {
		if (playable || !playFocused.current) return;
		playFocused.current = false;
		if (document.activeElement === document.body) rowRef.current?.focus({ preventScroll: true });
	}, [playable]);

	return (
		<div
			className="relative -mx-2 flex items-center gap-3 rounded-lg px-2 transition-colors duration-(--duration-fast) hover:bg-control"
			style={{ height: layout.sideRow }}
		>
			<WorldIcon world={world} size={layout.worldCover} />
			<div className="min-w-0 flex-1">
				<button
					ref={rowRef}
					type="button"
					aria-label={t("home.openWorlds", { name: world.name })}
					className={cn(
						"block max-w-full truncate text-left text-sm/5 font-medium",
						"outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
					)}
					onClick={() => openInstancePage(instance.id, "worlds")}
					onPointerEnter={titleIfTruncated}
				>
					{world.name}
				</button>
				<p className="truncate text-xs/4 text-muted-foreground">
					{[mode, when].filter(Boolean).join(" · ")}
				</p>
			</div>
			{playable ? (
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant="outline"
							size="icon-sm"
							aria-label={t("worlds.playAria", { name: world.name })}
							className="relative z-10 shrink-0"
							onFocus={() => (playFocused.current = true)}
							onBlur={(event) => {
								if (event.relatedTarget) playFocused.current = false;
							}}
							onClick={(e) =>
								void launchInstance(instance.id, e.currentTarget, { world: world.folder })
							}
						>
							<Play fill="currentColor" />
						</Button>
					</TooltipTrigger>
					<TooltipContent>{t("worlds.playAria", { name: world.name })}</TooltipContent>
				</Tooltip>
			) : (
				<ChevronRight aria-hidden className="mr-2 shrink-0 text-muted-foreground" />
			)}
		</div>
	);
}

export function WorldIcon({ world, size }: { world: World; size: number }) {
	const box = { width: size, height: size };
	return world.iconUrl ? (
		<img
			src={world.iconUrl}
			alt=""
			draggable={false}
			style={box}
			className="shrink-0 rounded-lg object-cover [image-rendering:pixelated]"
		/>
	) : (
		<span
			aria-hidden
			style={box}
			className="flex shrink-0 items-center justify-center rounded-lg bg-control text-muted-foreground"
		>
			<Earth className={size >= 64 ? "size-6" : undefined} />
		</span>
	);
}
