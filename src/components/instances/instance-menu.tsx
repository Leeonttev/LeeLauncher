import {
	ArrowUpRight,
	Copy,
	Folder,
	FolderOpen,
	FolderPlus,
	Minus,
	PackageOpen,
	Pencil,
	Play,
	RefreshCcwDot,
	Square,
	StepForward,
	Trash2,
	type LucideIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { MENU_PARTS, type MenuItemProps, type MenuKind, type MenuParts } from "@/components/menu-parts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePendingAction } from "@/hooks/use-pending-action";
import { useAccounts } from "@/lib/accounts";
import type { Instance } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { openExportDialog, useExportBlock } from "@/lib/export";
import { groupErrorText, groupKey, listGroups, openGroupDialog } from "@/lib/groups";
import {
	canPlayAgain,
	copyStarting,
	duplicateInstance,
	installInstance,
	isBusy,
	launchInstance,
	moveInstanceToGroup,
	openInstanceDialog,
	openInstanceFolder,
	statusOf,
	unfinishedWork,
	useInstances,
} from "@/lib/instances";
import { instancePath, navigate } from "@/lib/router";
import { cn } from "@/lib/utils";

type InstanceMenuProps = {
	instance: Instance;
	kind: MenuKind;
	onPage?: boolean;
	focusTarget: () => HTMLElement | null;
};

export function InstanceMenuContent({ instance, kind, onPage = false, focusTarget }: InstanceMenuProps) {
	const { t } = useTranslation();
	const store = useInstances();
	const status = statusOf(instance, store);
	const busy = isBusy(status);
	const { defer, onCloseAutoFocus } = usePendingAction();
	const parts = MENU_PARTS[kind];
	const { Content, Item, Separator } = parts;
	const busyNote = busy
		? status === "running" || status === "launching"
			? t("instance.menu.busyRunning")
			: t("instance.menu.busyInstalling")
		: null;

	const exportBlock = useExportBlock(instance);
	const accounts = useAccounts();
	// Повторяет главную кнопку «Играть ещё»: аккаунт выбирается в окне запуска.
	const anotherCopy = canPlayAgain(instance.id, accounts, store) && (
		<AnotherCopy
			Item={Item}
			waiting={copyStarting(instance.id, store)}
			onSelect={() => defer(() => void launchInstance(instance.id, focusTarget()))}
		/>
	);

	const dialog = (name: "rename" | "reinstall" | "remove" | "stop") =>
		defer(() =>
			openInstanceDialog(name, instance.id, { returnFocus: focusTarget(), leaveAfterRemove: onPage }),
		);

	const items = (
		<>
			{!onPage && (
				<>
					{status === "installed" && (
						<MenuRow
							Item={Item}
							icon={Play}
							label={t("instance.play")}
							onSelect={() => defer(() => void launchInstance(instance.id, focusTarget()))}
						/>
					)}
					{status === "install_failed" && unfinishedWork(instance) && (
						<MenuRow
							Item={Item}
							icon={StepForward}
							label={t("instance.continue")}
							onSelect={() => void installInstance(instance.id)}
						/>
					)}
					{status === "running" && (
						<MenuRow
							Item={Item}
							icon={Square}
							label={t("instance.stop")}
							onSelect={() => dialog("stop")}
						/>
					)}
					{anotherCopy}
					<MenuRow
						Item={Item}
						icon={ArrowUpRight}
						label={t("instance.menu.open")}
						onSelect={() => navigate(instancePath(instance.id))}
					/>
					<Separator className="-mx-1 my-1" />
				</>
			)}
			{onPage && anotherCopy && (
				<>
					{anotherCopy}
					<Separator className="-mx-1 my-1" />
				</>
			)}
			<MenuRow
				Item={Item}
				icon={FolderOpen}
				label={t("common.openFolder")}
				onSelect={() => void openInstanceFolder(instance.id)}
			/>
			{!onPage && (
				<MenuRow
					Item={Item}
					icon={Pencil}
					label={t("instance.menu.rename")}
					onSelect={() => dialog("rename")}
				/>
			)}
			<MenuRow
				Item={Item}
				icon={Copy}
				label={t("instance.menu.duplicate")}
				note={busyNote}
				disabled={busy}
				onSelect={() => void duplicateInstance(instance.id)}
			/>
			<MenuRow
				Item={Item}
				icon={PackageOpen}
				label={t("export.menu")}
				note={
					exportBlock === "installing"
						? t("instance.menu.busyInstalling")
						: exportBlock
							? t("export.notInstalled")
							: null
				}
				disabled={exportBlock !== null}
				onSelect={() => defer(() => openExportDialog(instance.id, focusTarget()))}
			/>
			<MoveToGroup
				instance={instance}
				parts={parts}
				openNewGroup={() =>
					defer(() =>
						openGroupDialog("new", { instanceId: instance.id, returnFocus: focusTarget() }),
					)
				}
			/>
			<MenuRow
				Item={Item}
				icon={RefreshCcwDot}
				label={t("instance.menu.reinstall")}
				note={busyNote}
				disabled={busy}
				onSelect={() => dialog("reinstall")}
			/>
			<Separator className="-mx-1 my-1" />
			<MenuRow
				Item={Item}
				icon={Trash2}
				label={t("instance.menu.delete")}
				note={busyNote}
				disabled={busy}
				destructive
				onSelect={() => dialog("remove")}
			/>
		</>
	);

	return (
		<Content
			className="w-60"
			onCloseAutoFocus={onCloseAutoFocus}
			{...(kind === "dropdown" && { align: "end" })}
		>
			{items}
		</Content>
	);
}

/** Пока другая копия запускается — пункт с фокусом и подсказкой, но без действия. */
function AnotherCopy({
	Item,
	waiting,
	onSelect,
}: {
	Item: ComponentType<MenuItemProps>;
	waiting: boolean;
	onSelect: () => void;
}) {
	const { t } = useTranslation();
	return (
		<Tooltip open={waiting ? undefined : false}>
			<TooltipTrigger asChild>
				<Item
					aria-disabled={waiting || undefined}
					className={cn("h-9 gap-2.5 px-2.5", waiting && "opacity-50")}
					onSelect={(event) => {
						if (waiting) event.preventDefault();
						else onSelect();
					}}
				>
					<Play className="text-muted-foreground" />
					<span className="flex-1 truncate">{t("instance.playAgain")}</span>
				</Item>
			</TooltipTrigger>
			<TooltipContent side="left">{t("launchPick.waitFirst")}</TooltipContent>
		</Tooltip>
	);
}

function moveTo(id: string, group: string | null) {
	void moveInstanceToGroup(id, group).catch((err: unknown) => toast.error(groupErrorText(toAppError(err))));
}

function MoveToGroup({
	instance,
	parts,
	openNewGroup,
}: {
	instance: Instance;
	parts: MenuParts;
	openNewGroup: () => void;
}) {
	const { t, i18n } = useTranslation();
	const store = useInstances();
	const groups = listGroups(store.instances, i18n.language);
	const { Item, Separator, Sub, SubTrigger, SubContent, RadioGroup, RadioItem } = parts;

	if (!groups.length) {
		return (
			<MenuRow
				Item={Item}
				icon={FolderPlus}
				label={t("instance.menu.toNewGroup")}
				onSelect={openNewGroup}
			/>
		);
	}

	return (
		<Sub>
			<SubTrigger className="h-9 gap-2.5 px-2.5">
				<Folder className="text-muted-foreground" />
				<span className="flex-1 truncate">{t("instance.menu.moveToGroup")}</span>
			</SubTrigger>
			<SubContent className="max-w-80 min-w-52">
				<div className="max-h-72 overflow-y-auto">
					<RadioGroup value={groupKey(instance.group)}>
						{groups.map((group) => (
							<RadioItem
								key={groupKey(group)}
								value={groupKey(group)}
								className="h-9 pr-2.5"
								onSelect={() => {
									if (groupKey(group) !== groupKey(instance.group))
										moveTo(instance.id, group);
								}}
							>
								<span className="truncate">{group}</span>
							</RadioItem>
						))}
					</RadioGroup>
				</div>
				<Separator />
				<MenuRow
					Item={Item}
					icon={FolderPlus}
					label={t("instance.menu.newGroup")}
					onSelect={openNewGroup}
				/>
				{instance.group && (
					<MenuRow
						Item={Item}
						icon={Minus}
						label={t("instance.menu.removeFromGroup")}
						onSelect={() => moveTo(instance.id, null)}
					/>
				)}
			</SubContent>
		</Sub>
	);
}

function MenuRow({
	Item,
	icon: Icon,
	label,
	note,
	disabled,
	destructive,
	onSelect,
}: {
	Item: ComponentType<MenuItemProps>;
	icon: LucideIcon;
	label: string;
	note?: string | null;
	disabled?: boolean;
	destructive?: boolean;
	onSelect: () => void;
}) {
	return (
		<Item
			className={cn("h-9 gap-2.5 px-2.5", destructive && "focus:bg-destructive-soft")}
			disabled={disabled}
			variant={destructive ? "destructive" : "default"}
			onSelect={onSelect}
		>
			<Icon className={cn(!destructive && "text-muted-foreground")} />
			<span className="flex-1 truncate">{label}</span>
			{disabled && note && <span className="ml-2 shrink-0 text-xs text-muted-foreground">{note}</span>}
		</Item>
	);
}
