import { ArrowUpRight, Check, Download, RotateCcw } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { InstallHint, InstallingButton, InstallStateSwitch } from "@/components/catalog/install-state";
import { installClass, type InstallButtonSize } from "@/components/catalog/install-style";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePendingAction } from "@/hooks/use-pending-action";
import { useDownloads } from "@/lib/downloads";
import { errorText } from "@/lib/errors";
import { openInstancePage } from "@/lib/instance-page";
import { useInstances } from "@/lib/instances";
import {
	modpackButtonState,
	openInstallModpack,
	type ModpackButtonState,
	type ModpackRef,
} from "@/lib/modpacks";

/** В меню «Установлен» — не больше стольких сборок. */
const MENU_INSTANCES = 5;

/** С `versionId` кнопка всегда «Установить» эту версию. */
export function ModpackInstallButton({
	project,
	size = "tile",
	versionId,
	className,
}: {
	project: ModpackRef;
	size?: InstallButtonSize;
	versionId?: string;
	className?: string;
}) {
	const { t } = useTranslation();
	const instances = useInstances();
	const downloads = useDownloads();
	const state: ModpackButtonState = versionId
		? { kind: "install" }
		: modpackButtonState(project, instances, downloads);

	return (
		<InstallStateSwitch state={state.kind} look={size} className={className}>
			{state.kind === "install" ? (
				<Button
					variant="ghost"
					className={installClass(size, "main")}
					onClick={(e) =>
						openInstallModpack({ kind: "catalog", project, versionId }, e.currentTarget)
					}
				>
					<Download />
					<span className="truncate">{t("modpack.install")}</span>
				</Button>
			) : state.kind === "installing" ? (
				<InstallingButton
					look={size}
					percent={state.percent}
					label={t("modpack.installing", { name: state.name })}
				/>
			) : state.kind === "installed" ? (
				<InstalledMenu className={installClass(size, "installed")} project={project} state={state} />
			) : (
				<InstallHint text={errorText(state.error)}>
					<Button variant="ghost" className={installClass(size, "error")} onClick={state.retry}>
						<RotateCcw />
						<span className="truncate">{t("catalog.install.retry")}</span>
					</Button>
				</InstallHint>
			)}
		</InstallStateSwitch>
	);
}

function InstalledMenu({
	className,
	project,
	state,
}: {
	className: string;
	project: ModpackRef;
	state: Extract<ModpackButtonState, { kind: "installed" }>;
}) {
	const { t } = useTranslation();
	const pending = usePendingAction();
	const triggerRef = useRef<HTMLButtonElement>(null);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					ref={triggerRef}
					variant="ghost"
					className={className}
					aria-label={t("modpack.menuLabel", { title: project.title })}
				>
					<Check />
					<span className="truncate">{t("modpack.installed")}</span>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="max-w-72" onCloseAutoFocus={pending.onCloseAutoFocus}>
				{state.instances.slice(0, MENU_INSTANCES).map((instance) => (
					<DropdownMenuItem
						key={instance.id}
						onSelect={() => pending.defer(() => openInstancePage(instance.id, "content"))}
					>
						<ArrowUpRight />
						<span className="truncate">{t("modpack.openInstance", { name: instance.name })}</span>
					</DropdownMenuItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuItem
					onSelect={() =>
						pending.defer(() =>
							openInstallModpack({ kind: "catalog", project }, triggerRef.current),
						)
					}
				>
					<Download />
					{t("modpack.installAgain")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
