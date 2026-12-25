import { ArrowUpRight, Info, OctagonX, PackageOpen, RefreshCcwDot, Trash2, Unlink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CoverRow } from "@/components/instances/cover-row";
import { FieldRow, FieldSection } from "@/components/instances/field-row";
import { GroupCombobox } from "@/components/instances/group-combobox";
import { SquareCover } from "@/components/instances/instance-cover";
import { InstancePanel, panelScroll } from "@/components/instances/instance-panel";
import { JavaSelect } from "@/components/instances/java-select";
import { MemoryField } from "@/components/instances/memory-field";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSavedScroll } from "@/hooks/use-saved-scroll";
import type { Instance, ModpackLink, Resolution } from "@/lib/api";
import { openProject, SOURCE_NAMES } from "@/lib/catalog";
import { coverArt } from "@/lib/covers";
import { openExportDialog, useExportBlock } from "@/lib/export";
import { formatDate, formatMemory } from "@/lib/format";
import { catalogLink, openUnlinkModpack } from "@/lib/modpacks";
import { defaultMemory, initGameSettings, useGameSettings } from "@/lib/game-settings";
import {
	INSTANCE_JAVA_FIELD_ID,
	isBusy,
	openInstanceDialog,
	statusOf,
	updateInstance,
	useInstances,
} from "@/lib/instances";
import type { InstanceLayout } from "@/lib/instance-layout";
import { instanceJavaMajor } from "@/lib/loaders";
import { cn } from "@/lib/utils";
import { InstanceVersionRows } from "@/pages/instances/instance-version";

/** Уже — один столбец. */
const COLUMNS_FROM = 760;
const WIDE_FROM = 1400;

/** Всё сохраняется сразу, кнопки «Сохранить» нет. */
export function InstanceSettings({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t } = useTranslation();
	const store = useInstances();
	const status = statusOf(instance, store);
	const running = status === "running" || status === "launching";
	const scrollRef = useRef<HTMLDivElement>(null);
	const { width } = layout.main;
	const columns = width >= COLUMNS_FROM ? 2 : 1;

	useEffect(() => initGameSettings(), []);
	useSavedScroll(scrollRef, instance.id, "settings", true);

	return (
		<InstancePanel layout={layout} aria-label={t("instance.tabs.settings")}>
			<div ref={scrollRef} className={cn(panelScroll, "-my-4 py-4")}>
				{running && (
					<p className="mb-4 flex items-center gap-1.5 text-[13px]/[18px] text-muted-foreground">
						<Info className="shrink-0" />
						{t("instance.restartHint")}
					</p>
				)}
				<div
					className="grid items-start gap-y-5"
					style={{
						gridTemplateColumns: `repeat(${columns}, minmax(0, 640px))`,
						columnGap: width >= WIDE_FROM ? 64 : 48,
					}}
				>
					<div>
						<FieldSection id="instance-general" title={t("instance.settings.general")}>
							<FieldRow
								htmlFor="instance-name"
								title={t("instance.settings.name.title")}
								info={t("instance.settings.name.description")}
							>
								<NameField key={instance.name} instance={instance} />
							</FieldRow>
							<FieldRow
								titleId="instance-group"
								title={t("groups.field.label")}
								info={t("groups.field.hint")}
							>
								<GroupCombobox
									value={instance.group}
									labelledBy="instance-group"
									className="h-9 w-full"
									onChange={(group) => void updateInstance(instance.id, { group })}
								/>
							</FieldRow>
							<CoverField instance={instance} />
						</FieldSection>
						<FieldSection id="instance-version" title={t("instance.settings.version.section")}>
							<InstanceVersionRows instance={instance} />
						</FieldSection>
					</div>
					<div>
						<FieldSection id="instance-game" title={t("instance.settings.game")}>
							<FieldRow
								titleId="instance-memory"
								title={t("instance.settings.memory.title")}
								info={`${t("instance.settings.memory.description")}. ${t("instance.settings.memory.hint")}`}
							>
								<MemoryRow instance={instance} />
							</FieldRow>
							<FieldRow
								htmlFor={INSTANCE_JAVA_FIELD_ID}
								title={t("instance.settings.java.title")}
								info={t("instance.settings.java.description")}
							>
								<JavaRow instance={instance} />
							</FieldRow>
							<ResolutionRow instance={instance} />
							<FieldRow
								stacked
								htmlFor="instance-jvm-args"
								title={t("instance.settings.jvmArgs.title")}
								description={t("instance.settings.jvmArgs.description")}
							>
								<JvmArgsField key={instance.jvmArgs ?? ""} instance={instance} />
							</FieldRow>
						</FieldSection>
						{instance.modpack && <ModpackSection instance={instance} link={instance.modpack} />}
						<FieldSection id="instance-manage" title={t("instance.settings.manage")}>
							<ExportRow instance={instance} />
							<ManageRow instance={instance} kind="reinstall" />
							<ManageRow instance={instance} kind="remove" />
						</FieldSection>
					</div>
				</div>
			</div>
		</InstancePanel>
	);
}

/** Миниатюра, а весь выбор — в окне. */
function CoverField({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const title = t("instance.settings.cover.title");
	return (
		<FieldRow title={title} info={t("instance.settings.cover.description")}>
			<div className="flex items-center justify-between gap-3">
				<SquareCover art={coverArt(instance)} size={48} scale={2} className="rounded-lg" />
				<Button variant="outline" onClick={() => setOpen(true)}>
					{t("instance.settings.cover.change")}
				</Button>
			</div>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent
					zoom={false}
					dismissOutside
					onOpenAutoFocus={(event) => {
						const checked = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
							"[aria-checked=true]",
						);
						if (!checked) return;
						event.preventDefault();
						checked.focus();
					}}
				>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						<DialogDescription className="sr-only">
							{t("instance.settings.cover.description")}
						</DialogDescription>
					</DialogHeader>
					<CoverRow instance={instance} />
					<DialogFooter>
						<Button type="button" variant="secondary" onClick={() => setOpen(false)}>
							{t("common.done")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</FieldRow>
	);
}

function NameField({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const [value, setValue] = useState(instance.name);
	const [error, setError] = useState(false);

	useEffect(() => {
		if (!error) return;
		const timer = setTimeout(() => setError(false), 3000);
		return () => clearTimeout(timer);
	}, [error]);

	const save = () => {
		const trimmed = value.trim();
		if (!trimmed) {
			setValue(instance.name);
			setError(true);
			return;
		}
		if (trimmed !== instance.name)
			void updateInstance(instance.id, { name: trimmed }).then((r) => !r && setValue(instance.name));
		else setValue(instance.name);
	};

	return (
		<div>
			<Input
				id="instance-name"
				value={value}
				maxLength={64}
				spellCheck={false}
				autoComplete="off"
				aria-invalid={error || undefined}
				aria-describedby={error ? "instance-name-error" : undefined}
				className="h-9 w-full"
				onChange={(e) => setValue(e.target.value)}
				onBlur={save}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						e.currentTarget.blur();
					} else if (e.key === "Escape") {
						e.preventDefault();
						setValue(instance.name);
						requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
					}
				}}
			/>
			{error && (
				<p
					id="instance-name-error"
					className="mt-1.5 flex items-center gap-1.5 text-[13px]/[18px] text-destructive"
				>
					<OctagonX className="shrink-0" />
					{t("createInstance.nameRequired")}
				</p>
			)}
		</div>
	);
}

function MemoryRow({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const game = useGameSettings();
	const fallback = defaultMemory(game);
	const useDefault = instance.memory === null;
	const totalMb =
		game.memory.status === "ready"
			? (game.memory.value?.totalMb ?? 0)
			: game.memory.status === "error"
				? 0
				: null;

	return (
		<div>
			<div className="flex min-h-9 items-center gap-3">
				<Switch
					id="instance-memory-default"
					checked={useDefault}
					disabled={!useDefault && !fallback}
					onCheckedChange={(checked) => {
						if (checked) void updateInstance(instance.id, { memory: null });
						else if (fallback) void updateInstance(instance.id, { memory: { ...fallback } });
					}}
				/>
				<Label htmlFor="instance-memory-default" className="text-sm font-normal">
					{t("instance.settings.memory.useDefault", {
						value: fallback ? formatMemory(fallback.maxMb) : "…",
					})}
				</Label>
			</div>
			{instance.memory && (
				<div className="mt-1.5">
					<MemoryField
						fluid
						valueMb={instance.memory.maxMb}
						totalMb={totalMb}
						labelledBy="instance-memory"
						onCommit={(mb) =>
							updateInstance(instance.id, {
								memory: { minMb: Math.min(instance.memory?.minMb ?? 512, mb), maxMb: mb },
							})
						}
					/>
				</div>
			)}
		</div>
	);
}

function JavaRow({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const game = useGameSettings();
	const major = instanceJavaMajor(instance);
	return (
		<div>
			<JavaSelect
				id={INSTANCE_JAVA_FIELD_ID}
				value={instance.javaPath}
				installs={game.java.value}
				major={major}
				autoLabel={
					major
						? t("instance.settings.java.useDefault", { major })
						: t("instance.settings.java.useDefaultUnknown")
				}
				foundLabel={t("instance.settings.java.found")}
				incompatibleNote={t("instance.settings.java.incompatible", { version: instance.gameVersion })}
				className="w-full"
				onChange={(path) => void updateInstance(instance.id, { javaPath: path })}
			/>
			{instance.javaPath && (
				<p
					title={instance.javaPath}
					className="mt-1.5 truncate font-mono text-xs/4 text-muted-foreground select-text"
				>
					{instance.javaPath}
				</p>
			)}
		</div>
	);
}

const RES_LIMITS = { width: [640, 7680], height: [480, 4320] } as const;
const DEFAULT_RESOLUTION: Resolution = { width: 1280, height: 720 };

function clampSide(value: number, side: keyof typeof RES_LIMITS) {
	const [min, max] = RES_LIMITS[side];
	return Math.min(max, Math.max(min, Math.round(value)));
}

type WindowMode = "default" | "fullscreen" | "custom";

function ResolutionRow({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const gameWindow = instance.resolution;
	const resolution = gameWindow && gameWindow !== "fullscreen" ? gameWindow : null;
	const mode: WindowMode = gameWindow === "fullscreen" ? "fullscreen" : resolution ? "custom" : "default";
	const savedWidth = String(resolution?.width ?? DEFAULT_RESOLUTION.width);
	const savedHeight = String(resolution?.height ?? DEFAULT_RESOLUTION.height);
	const [draft, setDraft] = useState({ width: savedWidth, height: savedHeight });
	const [synced, setSynced] = useState({ width: savedWidth, height: savedHeight });
	// Черновик берёт новое значение сборки, строка не пересоздаётся.
	if (synced.width !== savedWidth || synced.height !== savedHeight) {
		setSynced({ width: savedWidth, height: savedHeight });
		setDraft({ width: savedWidth, height: savedHeight });
	}

	const commit = () => {
		if (!resolution) return;
		const width = clampSide(Number.parseInt(draft.width, 10) || resolution.width, "width");
		const height = clampSide(Number.parseInt(draft.height, 10) || resolution.height, "height");
		setDraft({ width: String(width), height: String(height) });
		if (width !== resolution.width || height !== resolution.height)
			void updateInstance(instance.id, { resolution: { width, height } }).then(
				(saved) => !saved && setDraft({ width: savedWidth, height: savedHeight }),
			);
	};

	const sideInput = (side: "width" | "height") => (
		<Input
			inputMode="numeric"
			value={draft[side]}
			aria-label={t(`instance.settings.resolution.${side}`)}
			className="h-9 w-24 min-w-0"
			inputClassName="tabular-nums"
			onChange={(e) => setDraft((d) => ({ ...d, [side]: e.target.value.replace(/\D/g, "") }))}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					commit();
				}
			}}
		/>
	);

	return (
		<FieldRow
			htmlFor="instance-resolution"
			title={t("instance.settings.resolution.title")}
			info={t("instance.settings.resolution.description")}
		>
			<Select
				value={mode}
				onValueChange={(value) => {
					const next = value as WindowMode;
					if (next === mode) return;
					void updateInstance(instance.id, {
						resolution:
							next === "custom"
								? DEFAULT_RESOLUTION
								: next === "fullscreen"
									? "fullscreen"
									: null,
					});
				}}
			>
				<SelectTrigger id="instance-resolution" className="w-full">
					<SelectValue />
				</SelectTrigger>
				<SelectContent position="popper" align="end">
					<SelectItem value="default">{t("instance.settings.resolution.default")}</SelectItem>
					<SelectItem value="fullscreen">{t("instance.settings.resolution.fullscreen")}</SelectItem>
					<SelectItem value="custom">{t("instance.settings.resolution.custom")}</SelectItem>
				</SelectContent>
			</Select>
			{resolution && (
				<div className="mt-1.5 flex items-center gap-2">
					{sideInput("width")}
					<span aria-hidden className="text-muted-foreground">
						{"×"}
					</span>
					{sideInput("height")}
					<span className="text-[13px]/[18px] text-muted-foreground">
						{t("instance.settings.resolution.unit")}
					</span>
				</div>
			)}
		</FieldRow>
	);
}

function JvmArgsField({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const [value, setValue] = useState(instance.jvmArgs ?? "");
	const hasMemory = /(^|\s)-Xm[xs]/.test(value);

	const save = () => {
		const next = value.trim() ? value.trim() : null;
		if (next !== instance.jvmArgs) void updateInstance(instance.id, { jvmArgs: next });
	};

	return (
		<div>
			<Textarea
				id="instance-jvm-args"
				value={value}
				spellCheck={false}
				autoComplete="off"
				placeholder="-XX:+UseG1GC -XX:MaxGCPauseMillis=50"
				className="min-h-20 w-full font-mono text-xs/[18px] md:text-xs/[18px]"
				onChange={(e) => setValue(e.target.value)}
				onBlur={save}
			/>
			{hasMemory && (
				<p className="mt-2 flex items-center gap-1.5 text-[13px]/[18px] text-muted-foreground">
					<Info className="shrink-0" />
					{t("instance.settings.jvmArgs.memoryOverride")}
				</p>
			)}
		</div>
	);
}

function ExportRow({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const block = useExportBlock(instance);
	const button = (
		<Button
			variant="outline"
			size="sm"
			aria-disabled={block !== null || undefined}
			className="shrink-0 aria-disabled:opacity-45"
			onClick={(e) => {
				if (!block) openExportDialog(instance.id, e.currentTarget);
			}}
		>
			<PackageOpen />
			{t("export.settings.action")}
		</Button>
	);
	return (
		<FieldRow end title={t("export.settings.title")} info={t("export.settings.description")}>
			<Tooltip open={block ? undefined : false}>
				<TooltipTrigger asChild>{button}</TooltipTrigger>
				<TooltipContent>
					{block === "installing"
						? t("instance.settings.busyInstalling")
						: t("export.notInstalledHint")}
				</TooltipContent>
			</Tooltip>
		</FieldRow>
	);
}

function ManageRow({ instance, kind }: { instance: Instance; kind: "reinstall" | "remove" }) {
	const { t } = useTranslation();
	const store = useInstances();
	const status = statusOf(instance, store);
	const busy = isBusy(status);
	const busyText =
		status === "running" || status === "launching"
			? t("instance.settings.busyRunning")
			: t("instance.settings.busyInstalling");
	const remove = kind === "remove";

	const button = (
		<Button
			variant={remove ? "destructive" : "outline"}
			size="sm"
			disabled={busy}
			onClick={(e) =>
				openInstanceDialog(kind, instance.id, {
					returnFocus: e.currentTarget,
					leaveAfterRemove: true,
				})
			}
		>
			{remove ? <Trash2 /> : <RefreshCcwDot />}
			{remove ? t("instance.deleteDialog.confirm") : t("instance.settings.reinstall.title")}
		</Button>
	);

	return (
		<FieldRow
			end
			title={remove ? t("instance.settings.delete.title") : t("instance.settings.reinstall.title")}
			info={remove ? t("instance.settings.delete.description") : undefined}
			description={remove ? undefined : t("instance.settings.reinstall.description")}
		>
			{busy ? (
				<Tooltip>
					<TooltipTrigger asChild>
						<span tabIndex={0} className="relative shrink-0 rounded-lg border border-transparent">
							{button}
						</span>
					</TooltipTrigger>
					<TooltipContent>{busyText}</TooltipContent>
				</Tooltip>
			) : (
				<span className="shrink-0">{button}</span>
			)}
		</FieldRow>
	);
}

function ModpackSection({ instance, link }: { instance: Instance; link: ModpackLink }) {
	const { t } = useTranslation();
	const catalog = catalogLink(instance);
	const date = formatDate(new Date(link.installedAt).toISOString());
	return (
		<FieldSection id="instance-modpack" title={t("modpack.settings.title")}>
			<FieldRow
				end
				title={link.title}
				description={[
					link.versionNumber,
					catalog
						? t("modpack.settings.source", { date, source: SOURCE_NAMES[catalog.source] })
						: t("modpack.settings.sourceFile", { date }),
				]
					.filter(Boolean)
					.join(" · ")}
			>
				{catalog && (
					<Button
						variant="outline"
						size="sm"
						onClick={() =>
							openProject({ source: catalog.source, id: catalog.projectId }, "modpack")
						}
					>
						<ArrowUpRight />
						{t("modpack.settings.openPage")}
					</Button>
				)}
			</FieldRow>
			<FieldRow end title={t("modpack.settings.unlinkTitle")} info={t("modpack.settings.unlinkHint")}>
				<Button
					variant="outline"
					size="sm"
					onClick={(e) => openUnlinkModpack(instance.id, e.currentTarget)}
				>
					<Unlink />
					{t("modpack.settings.unlink")}
				</Button>
			</FieldRow>
		</FieldSection>
	);
}
