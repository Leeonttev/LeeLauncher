import {
	Braces,
	Download,
	Globe,
	ImagePlus,
	OctagonX,
	Package,
	Palette,
	Sparkles,
	Upload,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { createElement, type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { InstanceThumb } from "@/components/instances/instance-cover";
import { Note } from "@/components/dialog-parts";
import { FadeScroll } from "@/components/fade-scroll";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { overlayOpen } from "@/hooks/use-create-shortcut";
import { contentApi, fileDrop, type ContentType, type Instance } from "@/lib/api";
import { useAppearance } from "@/lib/appearance";
import { applyAddedContent } from "@/lib/content";
import { coverDropTarget, dropInstanceCover } from "@/lib/cover-editor";
import { coverArt, isImagePath } from "@/lib/covers";
import { errorText, toAppError } from "@/lib/errors";
import { formatAgo } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { compareRecent, getInstances, useInstances } from "@/lib/instances";
import { versionLabel } from "@/lib/loaders";
import { getAccounts } from "@/lib/accounts";
import { addManualFiles, manualDialogTarget } from "@/lib/manual";
import { openModpackFile } from "@/lib/modpacks";
import { getRoute, instanceIdOf } from "@/lib/router";
import { addSkinFiles } from "@/lib/skins";
import { cn } from "@/lib/utils";
import { useWorlds } from "@/lib/worlds";

const PICK_TYPES = ["resourcepack", "shader", "datapack"] as const satisfies readonly ContentType[];
type PickType = (typeof PICK_TYPES)[number];

const TYPE_ICONS = { resourcepack: Palette, shader: Sparkles, datapack: Braces } as const;

type Step =
	| { kind: "instance"; paths: string[] }
	| { kind: "type"; instanceId: string; paths: string[] }
	| { kind: "world"; instanceId: string; paths: string[] };

function baseName(path: string) {
	return path.split(/[\\/]/).pop() ?? path;
}

function isModpackFile(path: string) {
	return path.toLowerCase().endsWith(".mrpack");
}

function isZip(path: string) {
	return path.toLowerCase().endsWith(".zip");
}

/** На «Скинах» файлы идут в библиотеку; `.mrpack` без PNG по-прежнему ставится как модпак. */
function isSkinDrop(paths: string[]) {
	if (getRoute() !== "/skins" || !getAccounts().accounts.some((a) => a.kind === "microsoft")) return false;
	return paths.some((path) => path.toLowerCase().endsWith(".png")) || !paths.some(isModpackFile);
}

type Area = { left: number; top: number; width: number; height: number };

/** На «Скинах» окрашивается только блок скинов, примерка остаётся видна. */
function skinDropArea(): Area | undefined {
	const zone = document.querySelector<HTMLElement>("[data-skins-drop-zone]");
	if (!zone) return undefined;
	const rect = zone.getBoundingClientRect();
	return {
		left: Math.round(rect.left),
		top: Math.round(rect.top),
		width: Math.round(rect.width),
		height: Math.round(rect.height),
	};
}

/** Без сборок `.zip` тоже пробуем как модпак: ресурспаку или датапаку всё равно некуда деться. */
function findModpack(paths: string[]): string | null {
	return (
		paths.find(isModpackFile) ??
		(getInstances().instances.length === 0 ? paths.find(isZip) : undefined) ??
		null
	);
}

/** В StrictMode и при HMR эффект подписывается заново, а отписка асинхронная: действует только последняя подписка. */
let subscription = 0;
/** Tauri может прислать одно и то же отпускание дважды (окну и webview). */
let lastDrop: { key: string; at: number } | null = null;
const adding = new Set<string>();

function dropKey(instanceId: string, paths: string[], projectType?: ContentType, world?: string) {
	return [instanceId, projectType ?? "", world ?? "", ...[...paths].sort()].join("|");
}

function currentInstance(): Instance | null {
	const id = instanceIdOf(getRoute());
	return id ? (getInstances().instances.find((i) => i.id === id) ?? null) : null;
}

/** На странице сборки одни картинки — это её обложка. */
function instanceCoverDrop(paths: string[]): Instance | null {
	if (!paths.length || !paths.every(isImagePath) || overlayOpen()) return null;
	return currentInstance();
}

export function DropOverlay() {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const [dragging, setDragging] = useState<{
		count: number;
		name: string | null;
		modpack: string | null;
		manual: boolean;
		skin: boolean;
		skinWrong?: boolean;
		/** Картинка: на «Студию» (только над её левой колонкой) или в обложку открытой сборки. */
		cover?: "studio" | "instance";
		area?: Area;
	} | null>(null);
	const [step, setStep] = useState<Step | null>(null);
	const [open, setOpen] = useState(false);

	const show = (next: Step) => {
		setStep(next);
		setOpen(true);
	};

	const add = async (instanceId: string, paths: string[], projectType?: ContentType, world?: string) => {
		const key = dropKey(instanceId, paths, projectType, world);
		if (adding.has(key)) return;
		adding.add(key);
		try {
			const result = await contentApi.addFiles(instanceId, paths, { projectType, world });
			applyAddedContent(instanceId, result.added);
			if (result.added.length) toast.success(i18n.t("drop.added", { count: result.added.length }));
			const modpack = result.unsupported.find(
				(u) => u.reason === "modpack" || u.reason === "curseforge",
			);
			const wrong = result.unsupported.filter((u) => u.reason === "type");
			if (modpack) void openModpackFile(modpack.path);
			if (wrong.length)
				toast.error(
					i18n.t("drop.unsupported", { names: wrong.map((u) => baseName(u.path)).join(", ") }),
				);
			if (result.needsType.length) show({ kind: "type", instanceId, paths: result.needsType });
		} catch (err) {
			toast.error(errorText(toAppError(err)));
		} finally {
			adding.delete(key);
		}
	};

	useEffect(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		let accepted = false;
		const token = ++subscription;
		fileDrop
			.listen((event) => {
				if (token !== subscription) return;
				if (event.type === "enter") {
					if (manualDialogTarget() && event.paths.length) {
						accepted = true;
						setDragging({
							count: event.paths.length,
							name: null,
							modpack: null,
							manual: true,
							skin: false,
						});
						return;
					}
					const studio = coverDropTarget();
					if (studio) {
						// Не картинка — слой не появляется.
						accepted = event.paths.some(isImagePath);
						if (accepted)
							setDragging({
								count: event.paths.length,
								name: null,
								modpack: null,
								manual: false,
								skin: false,
								cover: "studio",
								area: studio.area(),
							});
						return;
					}
					if (isSkinDrop(event.paths)) {
						accepted = event.paths.length > 0 && !overlayOpen();
						if (accepted)
							setDragging({
								count: event.paths.length,
								name: null,
								modpack: null,
								manual: false,
								skin: true,
								skinWrong: !event.paths.some((path) => path.toLowerCase().endsWith(".png")),
								area: skinDropArea(),
							});
						return;
					}
					const coverInstance = instanceCoverDrop(event.paths);
					if (coverInstance) {
						accepted = true;
						setDragging({
							count: event.paths.length,
							name: coverInstance.name,
							modpack: null,
							manual: false,
							skin: false,
							cover: "instance",
						});
						return;
					}
					const modpack = findModpack(event.paths);
					accepted =
						event.paths.length > 0 &&
						!overlayOpen() &&
						(modpack !== null || getInstances().instances.length > 0);
					if (!accepted) return;
					setDragging({
						count: event.paths.length,
						name: currentInstance()?.name ?? null,
						modpack: modpack ? baseName(modpack) : null,
						manual: false,
						skin: false,
					});
				} else if (event.type === "leave") {
					accepted = false;
					setDragging(null);
				} else if (event.type === "drop") {
					setDragging(null);
					if (!accepted || !event.paths.length) return;
					accepted = false;
					const key = [...event.paths].sort().join("|");
					const now = Date.now();
					if (lastDrop && lastDrop.key === key && now - lastDrop.at < 1500) return;
					lastDrop = { key, at: now };
					if (manualDialogTarget()) {
						void addManualFiles(event.paths);
						return;
					}
					const studio = coverDropTarget();
					if (studio) {
						const image = event.paths.find(isImagePath);
						if (image) studio.drop(image);
						return;
					}
					if (isSkinDrop(event.paths)) {
						void addSkinFiles(event.paths);
						return;
					}
					const coverInstance = instanceCoverDrop(event.paths);
					if (coverInstance) {
						void dropInstanceCover(coverInstance, event.paths[0]);
						return;
					}
					const modpack = findModpack(event.paths);
					if (modpack) {
						if (event.paths.length > 1) toast(i18n.t("drop.modpackAlone"));
						void openModpackFile(
							modpack,
							undefined,
							isZip(modpack) ? i18n.t("drop.zipNotModpack") : undefined,
						);
						return;
					}
					const instance = currentInstance();
					if (instance) {
						// Картинки вместе с модами в сборку не идут: обложка — только картинкой отдельно.
						const files = event.paths.filter((path) => !isImagePath(path));
						if (files.length) void add(instance.id, files);
					} else show({ kind: "instance", paths: event.paths });
				}
			})
			.then((fn) => {
				if (disposed) fn();
				else unlisten = fn;
			})
			.catch((err: unknown) => console.error("Не удалось подписаться на перетаскивание файлов", err));
		return () => {
			disposed = true;
			unlisten?.();
		};
		// Подписка одна на всё время: `add`/`show` меняют только состояние этого компонента.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return (
		<>
			<AnimatePresence>
				{dragging?.cover === "studio" && (
					<motion.div
						key="drop-cover"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: reduceMotion ? 0 : 0.12 }}
						className="pointer-events-none fixed z-[60] flex flex-col items-center justify-center bg-dialog/90 px-6 text-center"
						style={dragging.area}
					>
						<span className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-text">
							<ImagePlus className="size-6" />
						</span>
						<p className="mt-4 text-lg/6 font-semibold text-balance">{t("drop.cover")}</p>
						<p className="mt-1.5 text-sm/5 text-muted-foreground">{t("drop.coverHint")}</p>
					</motion.div>
				)}
				{dragging?.skin && (
					<motion.div
						key="drop-skin"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: reduceMotion ? 0 : 0.12 }}
						className={cn(
							"pointer-events-none fixed z-40 overflow-clip rounded-2xl bg-panel outline-2 -outline-offset-2",
							dragging.skinWrong ? "outline-destructive" : "outline-primary",
							!dragging.area && "inset-x-0 top-14 bottom-0",
						)}
						style={dragging.area}
					>
						<div
							className={cn(
								"flex size-full flex-col items-center justify-center px-6 text-center",
								dragging.skinWrong ? "bg-destructive-soft" : "bg-primary-soft",
							)}
						>
							{dragging.skinWrong ? (
								<OctagonX className="size-6 text-destructive" />
							) : (
								<Upload className="size-6 text-primary-text" />
							)}
							<h2 className="mt-3 text-lg/6 font-semibold text-balance">
								{t(dragging.skinWrong ? "skins.drop.wrongTitle" : "skins.drop.title")}
							</h2>
							<p className="mt-1 text-[13px]/[18px] text-foreground/75">
								{t("skins.drop.hint")}
							</p>
						</div>
					</motion.div>
				)}
				{dragging && !dragging.skin && dragging.cover !== "studio" && (
					<motion.div
						key="drop"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: reduceMotion ? 0 : 0.12 }}
						className={cn(
							"pointer-events-none fixed inset-x-0 top-14 bottom-0 bg-background/88",
							dragging.manual ? "z-[60]" : "z-40",
						)}
					>
						<div className="absolute top-[round(down,50%,1px)] left-[round(down,50%,1px)] flex w-100 max-w-[calc(100%-32px)] translate-x-[round(down,-50%,1px)] translate-y-[round(down,-50%,1px)] flex-col items-center rounded-2xl bg-panel px-6 py-8 text-center">
							<span className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-text">
								{dragging.cover ? (
									<ImagePlus className="size-6" />
								) : dragging.modpack && !dragging.manual ? (
									<Package className="size-6" />
								) : (
									<Download className="size-6" />
								)}
							</span>
							<h2 className="mt-4 text-lg/6 font-semibold text-balance [overflow-wrap:anywhere]">
								{dragging.cover
									? t("drop.coverInstance", { name: dragging.name ?? "" })
									: dragging.manual
										? t("manual.dropTitle")
										: dragging.modpack
											? t("drop.modpackTitle")
											: dragging.name
												? t("drop.title", { name: dragging.name })
												: t("drop.titleAny")}
							</h2>
							<p className="mt-1.5 max-w-full text-sm/5 text-balance [overflow-wrap:anywhere] text-muted-foreground">
								{dragging.cover
									? t("drop.coverHint")
									: dragging.manual
										? t("manual.strip.hint")
										: dragging.modpack
											? t("drop.modpackHint", { file: dragging.modpack })
											: t("drop.hint", { count: dragging.count })}
							</p>
						</div>
					</motion.div>
				)}
			</AnimatePresence>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent size={400} dismissOutside className="gap-3.5" onOpenAutoFocus={focusFirstRow}>
					{step && (
						<StepBody
							step={step}
							onInstance={(id) => {
								setOpen(false);
								void add(id, step.paths);
							}}
							onType={(type) => {
								if (step.kind !== "type") return;
								if (type === "datapack") {
									setStep({
										kind: "world",
										instanceId: step.instanceId,
										paths: step.paths,
									});
									return;
								}
								setOpen(false);
								void add(step.instanceId, step.paths, type);
							}}
							onWorld={(world) => {
								if (step.kind !== "world") return;
								setOpen(false);
								void add(step.instanceId, step.paths, "datapack", world);
							}}
						/>
					)}
				</DialogContent>
			</Dialog>
		</>
	);
}

const rowClass =
	"flex h-13 w-full items-center gap-3 rounded-lg px-3 text-left transition-[background-color] duration-(--duration-fast) ease-out hover:bg-(--row-hover) focus-visible:-outline-offset-2";

function focusFirstRow(event: Event) {
	const row = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(
		"[data-drop-rows] button",
	);
	if (!row) return;
	event.preventDefault();
	row.focus();
}

/** ↑/↓ ходят по строкам. */
function moveRow(event: KeyboardEvent<HTMLElement>) {
	const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
	if (!by) return;
	const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
	const next = rows[rows.indexOf(document.activeElement as HTMLElement) + by];
	event.preventDefault();
	next?.focus();
}

function StepHeader({ title, description }: { title: string; description?: string }) {
	return (
		<DialogHeader>
			<DialogTitle>{title}</DialogTitle>
			<DialogDescription className={cn("truncate", !description && "sr-only")} title={description}>
				{description ?? title}
			</DialogDescription>
		</DialogHeader>
	);
}

function StepBody({
	step,
	onInstance,
	onType,
	onWorld,
}: {
	step: Step;
	onInstance: (id: string) => void;
	onType: (type: PickType) => void;
	onWorld: (world: string) => void;
}) {
	const { t } = useTranslation();
	const names = step.paths.map(baseName).join(", ");

	if (step.kind === "instance") return <InstanceStep names={names} onPick={onInstance} />;
	if (step.kind === "type")
		return (
			<>
				<StepHeader title={t("drop.pickType")} description={names} />
				<List>
					{PICK_TYPES.map((type) => (
						<button key={type} type="button" className={rowClass} onClick={() => onType(type)}>
							<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
								{createElement(TYPE_ICONS[type])}
							</span>
							<span className="text-sm/5 font-medium">{t(`drop.type.${type}`)}</span>
						</button>
					))}
				</List>
			</>
		);
	return <WorldStep instanceId={step.instanceId} names={names} onPick={onWorld} />;
}

function List({ children }: { children: ReactNode }) {
	return (
		<div data-drop-rows className="-mx-3 -mb-3 flex min-h-0 flex-col" onKeyDown={moveRow}>
			<FadeScroll className="max-h-[270px]">{children}</FadeScroll>
		</div>
	);
}

/** Выбирать не из чего. */
function EmptyStep({ children }: { children: ReactNode }) {
	const { t } = useTranslation();
	return (
		<>
			{children}
			<DialogFooter className="mt-2.5">
				<DialogClose asChild>
					<Button variant="secondary">{t("common.close")}</Button>
				</DialogClose>
			</DialogFooter>
		</>
	);
}

function InstanceStep({ names, onPick }: { names: string; onPick: (id: string) => void }) {
	const { t } = useTranslation();
	const store = useInstances();
	const instances = [...store.instances].sort(compareRecent);
	return (
		<>
			<StepHeader title={t("drop.pickInstance")} description={names} />
			{instances.length ? (
				<List>
					{instances.map((instance) => (
						<button
							key={instance.id}
							type="button"
							className={rowClass}
							onClick={() => onPick(instance.id)}
						>
							<InstanceThumb art={coverArt(instance)} size={32} />
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm/5 font-medium">{instance.name}</span>
								<span className="block truncate text-[13px]/[18px] text-muted-foreground">
									{versionLabel(instance)}
								</span>
							</span>
						</button>
					))}
				</List>
			) : (
				<EmptyStep>
					<Note>{t("drop.noInstances")}</Note>
				</EmptyStep>
			)}
		</>
	);
}

function WorldStep({
	instanceId,
	names,
	onPick,
}: {
	instanceId: string;
	names: string;
	onPick: (world: string) => void;
}) {
	const { t } = useTranslation();
	const worlds = useWorlds(instanceId);
	const items = worlds?.status === "ready" ? worlds.items.filter((w) => !w.damaged) : [];

	let body: ReactNode;
	if (!worlds || worlds.status === "loading") {
		body = (
			<div aria-busy className="flex flex-col gap-2">
				<Skeleton className="h-11 w-full" />
				<Skeleton className="h-11 w-full" />
			</div>
		);
	} else if (worlds.status === "error") {
		body = (
			<EmptyStep>
				<Note tone="destructive">
					{worlds.error ? errorText(worlds.error) : t("errors.fallback")}
				</Note>
			</EmptyStep>
		);
	} else if (!items.length) {
		body = (
			<EmptyStep>
				<Note>{t("catalog.where.noWorlds")}</Note>
			</EmptyStep>
		);
	} else {
		body = (
			<List>
				{items.map((world) => (
					<button
						key={world.folder}
						type="button"
						className={rowClass}
						onClick={() => onPick(world.folder)}
					>
						{world.iconUrl ? (
							<img
								src={world.iconUrl}
								alt=""
								className="size-8 shrink-0 rounded-md bg-muted [image-rendering:pixelated]"
							/>
						) : (
							<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
								<Globe />
							</span>
						)}
						<span className="min-w-0 flex-1">
							<span className="block truncate text-sm/5 font-medium">{world.name}</span>
							{world.lastPlayedAt !== null && (
								<span className="block truncate text-[13px]/[18px] text-muted-foreground">
									{formatAgo(world.lastPlayedAt)}
								</span>
							)}
						</span>
					</button>
				))}
			</List>
		);
	}

	return (
		<>
			<StepHeader title={t("catalog.where.world")} description={names} />
			{body}
		</>
	);
}
