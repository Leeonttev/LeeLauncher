import { ArrowUpRight, ChevronsUpDown, Ellipsis, FolderOpen, RefreshCw, Unlink } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePendingAction } from "@/hooks/use-pending-action";
import type { Instance, ModpackLink } from "@/lib/api";
import { openProject } from "@/lib/catalog";
import { useDownloads } from "@/lib/downloads";
import { hasProcess, useInstances } from "@/lib/instances";
import {
	activeModpackTask,
	catalogLink,
	checkModpackUpdate,
	openUnlinkModpack,
	openUpdateModpack,
	updateModpackFromFile,
} from "@/lib/modpacks";

/** Меню модпака сборки; открывается и с названия (Shift+F10). */
export function ModpackMenu({
	instance,
	link,
	open,
	onOpenChange,
}: {
	instance: Instance;
	link: ModpackLink;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const downloads = useDownloads();
	const pending = usePendingAction();
	const ref = useRef<HTMLButtonElement>(null);
	const catalog = catalogLink(instance);
	const task = activeModpackTask(downloads, instance.id);
	const busy = hasProcess(instance.id, store) || Boolean(task);
	return (
		<DropdownMenu open={open} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				<Button
					ref={ref}
					variant="ghost"
					size="icon-sm"
					aria-label={t("modpack.strip.menuLabel", { title: link.title })}
				>
					<Ellipsis />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={pending.onCloseAutoFocus}>
				{catalog ? (
					<>
						<DropdownMenuItem
							disabled={busy}
							onSelect={() =>
								pending.defer(() =>
									openUpdateModpack(
										instance.id,
										{ kind: "version", versionId: null, pick: true },
										ref.current,
									),
								)
							}
						>
							<ChevronsUpDown />
							{t("modpack.menu.changeVersion")}
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => void checkModpackUpdate(instance.id, true)}>
							<RefreshCw />
							{t("modpack.menu.check")}
						</DropdownMenuItem>
						<DropdownMenuItem
							onSelect={() =>
								pending.defer(() =>
									openProject({ source: catalog.source, id: catalog.projectId }, "modpack"),
								)
							}
						>
							<ArrowUpRight />
							{t("modpack.menu.openPage")}
						</DropdownMenuItem>
					</>
				) : (
					<DropdownMenuItem
						disabled={busy}
						onSelect={() => void updateModpackFromFile(instance.id, ref.current)}
					>
						<FolderOpen />
						{t("modpack.strip.fromFile")}
					</DropdownMenuItem>
				)}
				<DropdownMenuSeparator />
				<DropdownMenuItem
					disabled={Boolean(task)}
					onSelect={() => pending.defer(() => openUnlinkModpack(instance.id, ref.current))}
				>
					<Unlink />
					{t("modpack.menu.unlink")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
