import {
	ArrowUpRight,
	Ban,
	Check,
	Download,
	ExternalLink,
	Globe,
	History,
	Plus,
	RefreshCw,
	RotateCcw,
	Trash2,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { InstallHint, InstallingButton, InstallStateSwitch } from "@/components/catalog/install-state";
import {
	installClass,
	isSide,
	type InstallButtonSize,
	type InstallLook,
} from "@/components/catalog/install-style";
import { InstallTargetContent } from "@/components/catalog/install-target-popover";
import { RemoveContentDialog } from "@/components/catalog/remove-content-dialog";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePendingAction } from "@/hooks/use-pending-action";
import type { ContentInstallState, ContentItem, Instance } from "@/lib/api";
import { SOURCE_NAMES } from "@/lib/catalog";
import { useInstanceContent } from "@/lib/content";
import {
	installButtonState,
	installProject,
	projectItems,
	updateProjectItem,
	useInstallUi,
	type InstallButtonState,
	type ProjectRef,
} from "@/lib/content-install";
import { setDownloadsOpen, useDownloads } from "@/lib/downloads";
import { errorText } from "@/lib/errors";
import { useInstances } from "@/lib/instances";
import { openInstancePage } from "@/lib/instance-page";
import { targetLabel } from "@/lib/loaders";
import { cn } from "@/lib/utils";
import { useInstanceWorlds } from "@/lib/worlds";

type InstallButtonProps = {
	project: ProjectRef & { install?: ContentInstallState };
	/** Сборка, куда ставим; `null` — спросить («Куда установить?»). */
	instance: Instance | null;
	size?: InstallButtonSize;
	/** Кнопка конкретной версии (раздел «Версии»). */
	versionId?: string;
	versionInstalled?: boolean;
	/** Сборку, выбранную в «Куда установить?», каталог берёт своей. */
	onPickInstance?: (id: string) => void;
	onIncompatibleClick?: () => void;
	/** Только значок, подпись — в подсказке и для чтения с экрана. */
	compact?: boolean;
	className?: string;
};

export function InstallButton({
	project,
	instance,
	size = "tile",
	versionId,
	versionInstalled,
	onPickInstance,
	onIncompatibleClick,
	compact,
	className,
}: InstallButtonProps) {
	const instances = useInstances();
	const content = useInstanceContent(instance?.id ?? null);
	const worlds = useInstanceWorlds(project.type === "world" ? (instance?.id ?? null) : null);
	const downloads = useDownloads();
	const ui = useInstallUi();
	const state = installButtonState({
		project,
		instance,
		instances,
		content,
		worlds,
		downloads,
		ui,
		versionId,
		versionInstalled,
	});
	const look: InstallLook = compact ? "compact" : size;
	return (
		<InstallStateSwitch state={state.kind} look={look} className={className}>
			<StateButton
				state={state}
				project={project}
				instance={instance}
				look={look}
				versionId={versionId}
				onPickInstance={onPickInstance}
				onIncompatibleClick={onIncompatibleClick}
			/>
		</InstallStateSwitch>
	);
}

function StateButton({
	state,
	project,
	instance,
	look,
	versionId,
	onPickInstance,
	onIncompatibleClick,
}: Pick<
	InstallButtonProps,
	"project" | "instance" | "versionId" | "onPickInstance" | "onIncompatibleClick"
> & {
	state: InstallButtonState;
	look: InstallLook;
}) {
	const { t } = useTranslation();
	const compact = look === "compact";
	const side = isSide(look);
	const text = (label: string) => <span className={compact ? "sr-only" : "truncate"}>{label}</span>;
	const withCompactHint = (button: ReactNode, hint: string) =>
		compact ? <InstallHint text={hint}>{button}</InstallHint> : button;
	const name = instance?.name ?? "";
	const [open, setOpen] = useState(false);

	const install = (target: HTMLElement) => {
		if (!instance) return;
		void installProject({ instanceId: instance.id, project, versionId }, target);
	};

	const withTargetPopover = (button: ReactNode) => (
		<Popover open={open} onOpenChange={setOpen}>
			{withCompactHint(<PopoverTrigger asChild>{button}</PopoverTrigger>, t("catalog.install.install"))}
			<PopoverContent align={side ? "start" : "end"} sideOffset={6} fit className="w-100">
				<InstallTargetContent
					project={project}
					instanceId={instance?.id}
					versionId={versionId}
					onPick={(instanceId, world) => {
						setOpen(false);
						if (!instance) onPickInstance?.(instanceId);
						void installProject({ instanceId, project, versionId, world });
					}}
				/>
			</PopoverContent>
		</Popover>
	);

	switch (state.kind) {
		case "pick":
		case "install":
		case "siteOnly": {
			const source = SOURCE_NAMES[project.source];
			const needsPopover = state.kind === "pick" || project.type === "datapack";
			if (project.siteOnly) {
				// Сборки нет — сначала «Куда установить?», потом «Скачайте вручную».
				const hint = t("catalog.install.siteOnlyHint", { title: project.title, source });
				const button = (
					<Button
						variant="ghost"
						className={installClass(look, "main")}
						aria-label={side ? undefined : `${t("catalog.install.siteOnly")} · ${hint}`}
						onClick={needsPopover ? undefined : (e) => install(e.currentTarget)}
					>
						<ExternalLink />
						{text(
							side
								? t("catalog.install.siteOnlyPage", { source })
								: t("catalog.install.siteOnly"),
						)}
					</Button>
				);
				return needsPopover ? (
					withTargetPopover(button)
				) : (
					<InstallHint text={hint}>{button}</InstallHint>
				);
			}
			const replaces =
				state.kind === "install" && state.replaces
					? t("project.versions.replaces", { version: state.replaces })
					: null;
			const installTo = instance ? t("catalog.install.installTo", { name }) : undefined;
			const button = (
				<Button
					variant="ghost"
					className={installClass(look, "main")}
					aria-label={installTo && replaces ? `${installTo} · ${replaces}` : installTo}
					onClick={needsPopover ? undefined : (e) => install(e.currentTarget)}
				>
					<Download />
					{text(t("catalog.install.install"))}
				</Button>
			);
			if (needsPopover) return withTargetPopover(button);
			return replaces ? (
				<InstallHint text={replaces}>{button}</InstallHint>
			) : (
				withCompactHint(button, t("catalog.install.install"))
			);
		}
		case "busy":
		case "waitInstance": {
			const hint =
				state.kind === "waitInstance"
					? t("catalog.install.waitInstance")
					: state.versionNumber
						? t("project.versions.busy", { version: state.versionNumber })
						: t("project.versions.busyOther");
			return (
				<InstallHint text={hint}>
					<Button
						variant="ghost"
						aria-disabled
						aria-label={`${t("catalog.install.install")} · ${hint}`}
						className={installClass(look, "blocked")}
						onClick={state.kind === "busy" ? () => setDownloadsOpen(true) : undefined}
					>
						<Download />
						{text(t("catalog.install.install"))}
					</Button>
				</InstallHint>
			);
		}
		case "installing":
			return (
				<InstallingButton
					look={look}
					percent={state.percent}
					label={t("catalog.install.installing", { name })}
				/>
			);
		case "installed":
			return (
				<InstalledMenu
					className={installClass(look, "installed")}
					label={text(versionId ? t("project.versions.installed") : t("catalog.install.installed"))}
					project={project}
					instance={instance}
					item={state.item}
					align={side ? "start" : "end"}
					versionId={versionId}
				/>
			);
		case "update":
			if (project.type === "datapack")
				return (
					<InstalledMenu
						className={installClass(look, "update")}
						label={text(t("catalog.install.update"))}
						project={project}
						instance={instance}
						item={state.item}
						align={side ? "start" : "end"}
						update
					/>
				);
			return withCompactHint(
				<Button
					variant="ghost"
					className={installClass(look, "update")}
					aria-label={
						state.item?.update
							? t("catalog.install.updateTo", { version: state.item.update.number })
							: undefined
					}
					onClick={(e) => {
						if (!instance) return;
						if (state.item) void updateProjectItem(instance.id, state.item, e.currentTarget);
						else install(e.currentTarget);
					}}
				>
					<RefreshCw />
					{text(t("catalog.install.update"))}
				</Button>,
				t("catalog.install.update"),
			);
		case "incompatible": {
			const hint =
				state.target === null
					? t("catalog.where.needsLoader")
					: t("catalog.install.noVersionHint", {
							target: instance ? targetLabel(instance) : state.target,
						});
			const button = (
				<Button
					variant="ghost"
					aria-disabled={!onIncompatibleClick || undefined}
					className={cn(installClass(look, "neutral"), !side && "opacity-75")}
					onClick={onIncompatibleClick}
				>
					{side ? <History /> : <Ban />}
					{text(side ? t("project.otherVersions") : t("catalog.install.incompatible"))}
				</Button>
			);
			return side ? button : <InstallHint text={hint}>{button}</InstallHint>;
		}
		case "error":
			return (
				<InstallHint text={errorText(state.error)}>
					<Button variant="ghost" className={installClass(look, "error")} onClick={state.retry}>
						<RotateCcw />
						{text(t("catalog.install.retry"))}
					</Button>
				</InstallHint>
			);
	}
}

function InstalledMenu({
	className,
	label,
	project,
	instance,
	item,
	versionId,
	update = false,
	align,
}: {
	className: string;
	label: ReactNode;
	project: ProjectRef;
	instance: Instance | null;
	item: ContentItem | null;
	versionId?: string;
	/** У датапака обновление — пункт меню: рядом нужен и другой мир. */
	update?: boolean;
	align: "start" | "end";
}) {
	const { t } = useTranslation();
	const pending = usePendingAction();
	const name = instance?.name ?? "";
	const [confirm, setConfirm] = useState(false);
	const [picking, setPicking] = useState(false);
	const content = useInstanceContent(instance?.id ?? null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	// Мир удаляют на вкладке «Миры»: в нём прогресс игрока.
	const world = project.type === "world";
	const datapack = project.type === "datapack";
	const items = datapack ? projectItems(content, project) : item ? [item] : [];
	return (
		<Popover open={picking} onOpenChange={setPicking}>
			<DropdownMenu>
				<PopoverAnchor asChild>
					<DropdownMenuTrigger asChild>
						<Button
							ref={triggerRef}
							variant="ghost"
							className={className}
							aria-label={t("catalog.install.menuLabel", { title: project.title })}
						>
							{update ? <RefreshCw /> : <Check />}
							{label}
						</Button>
					</DropdownMenuTrigger>
				</PopoverAnchor>
				<DropdownMenuContent align="end" onCloseAutoFocus={pending.onCloseAutoFocus}>
					{instance && world && (
						<>
							<DropdownMenuItem
								onSelect={() => pending.defer(() => openInstancePage(instance.id, "worlds"))}
							>
								<Globe />
								{t("catalog.install.openWorlds")}
							</DropdownMenuItem>
							<DropdownMenuItem
								onSelect={() =>
									pending.defer(
										() =>
											void installProject(
												{ instanceId: instance.id, project },
												triggerRef.current,
											),
									)
								}
							>
								<Plus />
								{t("catalog.install.installAgain")}
							</DropdownMenuItem>
						</>
					)}
					{instance && update && item && (
						<DropdownMenuItem
							onSelect={() =>
								pending.defer(
									() => void updateProjectItem(instance.id, item, triggerRef.current),
								)
							}
						>
							<RefreshCw />
							{item.update
								? t("catalog.install.updateTo", { version: item.update.number })
								: t("catalog.install.update")}
						</DropdownMenuItem>
					)}
					{instance && datapack && (
						<DropdownMenuItem onSelect={() => pending.defer(() => setPicking(true))}>
							<Globe />
							{t("catalog.install.anotherWorld")}
						</DropdownMenuItem>
					)}
					{instance && !world && (
						<DropdownMenuItem
							onSelect={() => pending.defer(() => openInstancePage(instance.id, "content"))}
						>
							<ArrowUpRight />
							{t("catalog.install.openInstance")}
						</DropdownMenuItem>
					)}
					{instance && items.length > 0 && !world && (
						<DropdownMenuItem
							variant="destructive"
							onSelect={() => pending.defer(() => setConfirm(true))}
						>
							<Trash2 />
							{t("catalog.install.remove", { name })}
						</DropdownMenuItem>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
			{instance && datapack && (
				<PopoverContent
					align={align}
					sideOffset={6}
					fit
					className="w-100"
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						triggerRef.current?.focus({ preventScroll: true });
					}}
				>
					<InstallTargetContent
						project={project}
						instanceId={instance.id}
						versionId={versionId}
						onPick={(instanceId, target) => {
							setPicking(false);
							void installProject(
								{ instanceId, project, versionId, world: target },
								triggerRef.current,
							);
						}}
					/>
				</PopoverContent>
			)}
			{instance && items.length > 0 && (
				<RemoveContentDialog
					open={confirm}
					onOpenChange={setConfirm}
					title={project.title}
					instanceId={instance.id}
					instanceName={name}
					items={items}
					returnFocus={triggerRef}
				/>
			)}
		</Popover>
	);
}
