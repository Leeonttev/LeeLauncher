import { Folder } from "lucide-react";
import { useRef } from "react";
import { InstanceActions } from "@/components/instances/instance-actions";
import { SquareCover } from "@/components/instances/instance-cover";
import { InstanceMenuContent } from "@/components/instances/instance-menu";
import { InstanceState } from "@/components/instances/instance-state";
import { InstanceTitle } from "@/components/instances/instance-title";
import { VulnBadge } from "@/components/instances/vuln-badge";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Skeleton } from "@/components/ui/skeleton";
import type { Instance } from "@/lib/api";
import { coverArt } from "@/lib/covers";
import type { InstancesLayout } from "@/lib/instances-layout";
import { versionLabel } from "@/lib/loaders";
import { instancePath, navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

/** Плашка выступает за текст; справа меньше — там полоса прокрутки. */
const rowClass = "row-plate -mr-1.5 -ml-2.5 flex items-center gap-4 pr-1.5 pl-2.5 [--row-radius:12px]";

export function InstanceRow({
	instance,
	layout,
	folders,
}: {
	instance: Instance;
	layout: InstancesLayout;
	/** Показывать папку: открыты все сборки. */
	folders: boolean;
}) {
	const { row, cover, state, folderColumn } = layout.list;
	const titleRef = useRef<HTMLButtonElement>(null);
	const group = folders && instance.group;
	const ownLine = Boolean(group) && !folderColumn && row >= 112;
	const small = row < 80 || layout.size === "s";

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div className={rowClass} style={{ height: row }}>
					<SquareCover
						art={coverArt(instance)}
						size={cover}
						scale={cover > 72 ? 4 : 2}
						className="rounded-lg"
					/>
					<div className="min-w-0 flex-1">
						<InstanceTitle
							instance={instance}
							ref={titleRef}
							className={row < 80 ? "text-[15px]/5" : "text-base/5"}
						/>
						<div className="mt-0.5 flex min-w-0 items-center gap-1 text-[13px]/[18px] text-muted-foreground">
							<span className="shrink-0">{versionLabel(instance)}</span>
							<VulnBadge instance={instance} />
							{group && !folderColumn && !ownLine && (
								<>
									<span aria-hidden>·</span>
									<FolderName id={instance.id} name={group} />
								</>
							)}
						</div>
						{group && ownLine && <FolderName id={instance.id} name={group} className="mt-0.5" />}
					</div>
					{folders && folderColumn && (
						<div className="w-[150px] shrink-0">
							{group && <FolderName id={instance.id} name={group} />}
						</div>
					)}
					<InstanceState instance={instance} width={state} className="shrink-0" />
					<InstanceActions
						instance={instance}
						size={small ? "row-sm" : "row"}
						className="w-[188px] shrink-0"
					/>
				</div>
			</ContextMenuTrigger>
			<InstanceMenuContent instance={instance} kind="context" focusTarget={() => titleRef.current} />
		</ContextMenu>
	);
}

/** Поверх растянутой ссылки ради подсказки, щелчок тоже открывает сборку. */
function FolderName({ id, name, className }: { id: string; name: string; className?: string }) {
	return (
		<span
			onClick={() => navigate(instancePath(id))}
			className={cn(
				"relative z-10 flex min-w-0 cursor-pointer items-center gap-1.5 text-[13px]/[18px] text-muted-foreground",
				className,
			)}
		>
			<Folder className="size-3.5 shrink-0" />
			<span className="truncate" onPointerEnter={titleIfTruncated}>
				{name}
			</span>
		</span>
	);
}

export function InstanceRowSkeleton({ layout }: { layout: InstancesLayout }) {
	const { row, cover } = layout.list;
	return (
		<div className="flex items-center gap-4" style={{ height: row }}>
			<Skeleton className="shrink-0 rounded-lg" style={{ width: cover, height: cover }} />
			<div className="flex-1">
				<Skeleton className="h-3.5 w-36" />
				<Skeleton className="mt-2 h-3 w-24" />
			</div>
			<Skeleton className="h-8 w-26 rounded-lg" />
		</div>
	);
}
