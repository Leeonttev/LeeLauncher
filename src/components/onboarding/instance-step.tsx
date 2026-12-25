import { Check, ChevronRight, FileDown, OctagonX, RotateCw, WifiOff } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { SquareCover } from "@/components/instances/instance-cover";
import { captionClass, tileClass } from "@/components/onboarding/tile";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useScreenSize } from "@/hooks/use-screen-size";
import type { ProjectHit } from "@/lib/api";
import type { InstanceCover } from "@/lib/covers";
import type { StarterChoice, StarterInstances } from "@/hooks/use-starter-instances";
import { modpackTarget } from "@/lib/loaders";
import { pickModpackFile } from "@/lib/modpacks";
import { cn } from "@/lib/utils";

const GAP = 8;

function packKey(hit: ProjectHit) {
	return `pack:${hit.id}`;
}

export function InstanceStep({
	starter,
	onChoice,
	onCatalog,
	creating,
	error,
}: {
	starter: StarterInstances;
	/** Что поставит главная кнопка. */
	onChoice: (choice: StarterChoice) => void;
	onCatalog: () => void;
	creating: boolean;
	error: string | null;
}) {
	const { t } = useTranslation();
	const screen = useScreenSize();
	const { own, packs, choice } = starter;
	const image = screen === "l" ? 64 : 48;
	const rowHeight = image + 20;
	const columns = screen === "s" ? 2 : 3;
	const maxRows = screen === "s" ? 2 : 4;
	const [boxRef, fitting] = useRows(rowHeight);
	const rows = Math.min(maxRows, Math.max(1, fitting ?? 1));
	const hits = packs.hits.slice(0, rows * columns);
	const showSkeleton = useDelayedFlag(packs.status === "loading", 150);
	const rootRef = useRef<HTMLDivElement>(null);

	// Окно сузили, и выбранный модпак больше не виден: ставить невидимое нельзя.
	const hidden =
		fitting !== null && choice.kind === "pack" && !hits.some((hit) => hit.id === choice.hit.id);
	useLayoutEffect(() => {
		if (hidden) onChoice({ kind: "vanilla" });
	}, [hidden, onChoice]);

	const select = (value: string) => {
		if (value === "vanilla" || value === "modded") onChoice({ kind: value });
		else {
			const hit = hits.find((item) => packKey(item) === value);
			if (hit) onChoice({ kind: "pack", hit });
		}
	};

	return (
		<div className="flex min-h-full flex-1 flex-col">
			<RadioGroupPrimitive.Root
				ref={rootRef}
				aria-label={t("onboarding.instance.title")}
				value={choice.kind === "pack" ? packKey(choice.hit) : choice.kind}
				onValueChange={select}
				disabled={creating}
				onKeyDownCapture={(event) => moveByRow(event, rootRef.current)}
				className="flex flex-1 flex-col"
			>
				<h2 className={captionClass}>{t("onboarding.instance.own")}</h2>
				<div className="mt-2 grid shrink-0 grid-cols-2 gap-2">
					<OwnTile
						value="vanilla"
						cover="meadow"
						image={image}
						title={t("onboarding.instance.vanilla")}
						version={own.vanilla}
						failed={own.vanillaFailed}
						selected={choice.kind === "vanilla"}
					/>
					<OwnTile
						value="modded"
						cover="village"
						image={image}
						title={t("onboarding.instance.modded")}
						version={own.modded && `${own.modded.gameVersion} · Fabric`}
						failed={own.moddedFailed}
						selected={choice.kind === "modded"}
					/>
				</div>
				{(own.vanillaFailed || own.moddedFailed) && (
					<Button
						variant="outline"
						size="sm"
						className="mt-2 self-start"
						onClick={own.retry}
						disabled={creating}
					>
						<RotateCw />
						{t("onboarding.instance.retry")}
					</Button>
				)}

				<div className="mt-3 flex h-8 shrink-0 items-center justify-between gap-3">
					<h2 className={cn(captionClass, "min-w-0 truncate")}>{t("onboarding.instance.packs")}</h2>
					<span className="flex items-center gap-1">
						<Button
							variant="ghost"
							size="sm"
							className="text-foreground"
							disabled={creating}
							onClick={(event) => void pickModpackFile(event.currentTarget)}
						>
							<FileDown />
							{t("onboarding.instance.file")}
						</Button>
						{packs.status !== "error" && (
							<Button
								variant="ghost"
								size="sm"
								className="-mr-1 gap-1 pr-1"
								disabled={creating}
								onClick={onCatalog}
							>
								{t("onboarding.instance.catalog")}
								<ChevronRight />
							</Button>
						)}
					</span>
				</div>

				<div ref={boxRef} className="mt-1.5 flex-1 basis-0" style={{ minHeight: rowHeight }}>
					{packs.status === "error" ? (
						<div className="flex h-12 items-center gap-3" role="status">
							<WifiOff className="shrink-0 text-muted-foreground" />
							<span className="min-w-0 flex-1 text-sm">
								{t("onboarding.instance.noModrinth")}
							</span>
							<Button variant="outline" size="sm" onClick={packs.retry} disabled={creating}>
								<RotateCw />
								{t("onboarding.instance.retry")}
							</Button>
						</div>
					) : (
						<div
							aria-busy={packs.status === "loading" || undefined}
							className="grid"
							style={{
								gap: GAP,
								gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
								gridAutoRows: rowHeight,
							}}
						>
							{packs.status === "loading"
								? showSkeleton &&
									Array.from({ length: rows * columns }, (_, i) => (
										<div
											key={i}
											className="flex items-center gap-3 rounded-xl bg-control px-3"
										>
											<Skeleton
												className="shrink-0 rounded-lg"
												style={{ width: image, height: image }}
											/>
											<span className="flex flex-1 flex-col gap-2">
												<Skeleton className="h-3 w-3/5" />
												<Skeleton className="h-2.5 w-2/5" />
											</span>
										</div>
									))
								: hits.map((hit) => (
										<Tile
											key={hit.id}
											value={packKey(hit)}
											title={hit.title}
											line={modpackTarget(hit)}
											selected={choice.kind === "pack" && choice.hit.id === hit.id}
											picture={
												<ProjectIcon
													url={hit.iconUrl}
													type="modpack"
													size={image === 64 ? 68 : 48}
													className={image === 64 ? "size-16" : undefined}
												/>
											}
										/>
									))}
						</div>
					)}
				</div>
			</RadioGroupPrimitive.Root>
			<div role="alert">
				{error && (
					<p className="flex items-start gap-1.5 pt-3 text-[13px]/[18px] text-destructive">
						<OctagonX className="mt-px shrink-0" />
						{error}
					</p>
				)}
			</div>
		</div>
	);
}

function OwnTile({
	cover,
	image,
	version,
	failed,
	...tile
}: {
	value: string;
	cover: InstanceCover;
	image: number;
	title: string;
	version: string | null;
	failed: boolean;
	selected: boolean;
}) {
	const { t } = useTranslation();
	return (
		<Tile
			{...tile}
			disabled={failed}
			picture={
				<SquareCover
					art={{ kind: "scene", scene: cover }}
					size={image}
					scale={2}
					className="rounded-lg"
				/>
			}
			line={
				failed
					? t("onboarding.instance.offline")
					: (version ?? <Skeleton className="my-0.5 h-[13px] w-18" />)
			}
		/>
	);
}

function Tile({
	value,
	picture,
	title,
	line,
	selected,
	disabled,
}: {
	value: string;
	picture: ReactNode;
	title: string;
	line: ReactNode;
	selected: boolean;
	disabled?: boolean;
}) {
	return (
		<RadioGroupPrimitive.Item
			value={value}
			disabled={disabled}
			data-autofocus={selected || undefined}
			className={cn(tileClass, "flex min-w-0 items-center gap-3 px-3 py-2.5 text-left")}
		>
			{picture}
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm/5 font-semibold">{title}</span>
				<span className="block truncate text-[13px]/[18px] text-muted-foreground">{line}</span>
			</span>
			{selected && <Check className="shrink-0 text-primary-text" />}
		</RadioGroupPrimitive.Item>
	);
}

/** Сколько рядов плиток помещается целиком. */
function useRows(rowHeight: number) {
	const ref = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState<number | null>(null);
	useLayoutEffect(() => {
		const box = ref.current;
		if (!box) return;
		const update = () => setHeight(box.clientHeight);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(box);
		return () => observer.disconnect();
	}, []);
	return [ref, height === null ? null : Math.floor((height + GAP) / (rowHeight + GAP))] as const;
}

/** Вверх и вниз — на ближайшую плитку соседнего ряда; влево и вправо ходит сам Radix. */
function moveByRow(event: KeyboardEvent, root: HTMLElement | null) {
	if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || !root) return;
	const from = event.target as HTMLElement;
	if (from.getAttribute("role") !== "radio") return;
	event.preventDefault();
	event.stopPropagation();
	const down = event.key === "ArrowDown";
	const start = from.getBoundingClientRect();
	let best: { item: HTMLElement; row: number; shift: number } | null = null;
	for (const item of root.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)')) {
		const box = item.getBoundingClientRect();
		const row = down ? box.top - start.bottom : start.top - box.bottom;
		if (row < 0) continue;
		const shift = Math.abs(box.left - start.left);
		if (!best || row < best.row - 1 || (row < best.row + 1 && shift < best.shift))
			best = { item, row, shift };
	}
	best?.item.focus();
	best?.item.click();
}
