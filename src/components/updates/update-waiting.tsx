import { Coffee, Download as DownloadIcon, Square } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { InstanceThumb } from "@/components/instances/instance-cover";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Download, Instance } from "@/lib/api";
import { coverArt } from "@/lib/covers";
import { formatDuration, formatPercent } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { useInstances, useNow, type ProcessInfo } from "@/lib/instances";
import { cn } from "@/lib/utils";

const SHOWN = 3;

/** На узком окне группы лежат в одном блоке, шире — каждая в своём. */
export function WaitingPanels({ children }: { children: ReactNode }) {
	return (
		<div className="flex shrink-0 flex-col rounded-2xl bg-panel min-[1100px]:gap-4 min-[1100px]:rounded-none min-[1100px]:bg-transparent">
			{children}
		</div>
	);
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="p-4 min-[1100px]:rounded-2xl min-[1100px]:bg-panel">
			<h2 className="text-[13px]/[18px] text-muted-foreground">{title}</h2>
			{children}
		</section>
	);
}

function More({ count }: { count: number }) {
	const { t } = useTranslation();
	if (count <= 0) return null;
	return <p className="mt-2 text-[13px]/[18px] text-muted-foreground">{t("update.more", { count })}</p>;
}

const rowsClass = "mt-2.5 flex flex-col gap-2.5";

/** Игры: `onStop` нет, пока обновление ещё качается. */
export function WaitingGames({
	copies,
	onStop,
}: {
	copies: Array<{ instanceId: string; copy: ProcessInfo }>;
	onStop: ((button: HTMLElement) => void) | null;
}) {
	const { t } = useTranslation();
	const { instances } = useInstances();
	const now = useNow(true);
	const many = copies.length > 1;
	const title = !onStop ? t("update.afterGame") : many ? t("update.waitGames") : t("update.waitGame");
	return (
		<Panel title={title}>
			<ul className={rowsClass}>
				{copies.slice(0, SHOWN).map(({ instanceId, copy }) => {
					const instance = instances.find((i) => i.id === instanceId);
					const seconds = copy.startedAt
						? Math.max(0, Math.floor((now - copy.startedAt) / 1000))
						: null;
					return (
						<li key={`${instanceId}:${copy.key}`} className="flex h-10 items-center gap-3">
							{instance && <InstanceThumb art={coverArt(instance)} size={40} />}
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm/5 font-medium">
									{instance?.name ?? t("downloads.instanceFallback")}
								</span>
								<span className="block truncate text-[13px]/[18px] text-primary-text">
									{copy.phase === "running" && seconds !== null
										? t("instances.card.playing", { duration: formatDuration(seconds) })
										: t("instance.launching")}
								</span>
							</span>
							{onStop && !many && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="outline"
											size="icon-sm"
											aria-label={t("update.stopGame")}
											onClick={(event) => onStop(event.currentTarget)}
										>
											<Square />
										</Button>
									</TooltipTrigger>
									<TooltipContent>{t("update.stopGame")}</TooltipContent>
								</Tooltip>
							)}
						</li>
					);
				})}
			</ul>
			<More count={copies.length - SHOWN} />
			{onStop && many && (
				<Button
					variant="outline"
					className="mt-3 w-full"
					onClick={(event) => onStop(event.currentTarget)}
				>
					{t("update.stopAll")}
				</Button>
			)}
		</Panel>
	);
}

/** Игру видит только ядро: ни названия, ни остановки. */
export function WaitingCoreGame() {
	const { t } = useTranslation();
	return (
		<section className="p-4 min-[1100px]:rounded-2xl min-[1100px]:bg-panel">
			<h2 className="text-sm/5 font-semibold">{t("update.gameUnknown")}</h2>
			<p className="mt-0.5 text-[13px]/[18px] text-muted-foreground">{t("update.gameText")}</p>
		</section>
	);
}

function taskName(task: Download, instance: Instance | undefined) {
	if (task.kind === "java") return i18n.t("downloads.java", { major: task.javaMajor ?? "" });
	return instance?.name ?? task.title ?? i18n.t("downloads.instanceFallback");
}

export function WaitingTasks({
	tasks,
	onCancel,
}: {
	tasks: Download[];
	onCancel: (button: HTMLElement) => void;
}) {
	const { t } = useTranslation();
	const { instances } = useInstances();
	return (
		<Panel title={t("update.waitTasks")}>
			<ul className={rowsClass}>
				{tasks.slice(0, SHOWN).map((task) => {
					const instance = instances.find((i) => i.id === task.instanceId);
					const queued = task.state === "queued";
					const percent = queued ? null : task.percent;
					const Icon = task.kind === "java" ? Coffee : DownloadIcon;
					return (
						<li key={task.id} className="flex h-10 items-center gap-3">
							{instance ? (
								<InstanceThumb art={coverArt(instance)} size={40} />
							) : (
								<span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-control">
									<Icon />
								</span>
							)}
							<span className="min-w-0 flex-1">
								<span className="flex items-baseline gap-3 text-sm/5">
									<span className="min-w-0 flex-1 truncate font-medium">
										{taskName(task, instance)}
									</span>
									{percent !== null && (
										<span className="shrink-0 tabular-nums">
											{formatPercent(percent)}
										</span>
									)}
								</span>
								<Progress
									aria-hidden
									value={queued ? 0 : percent === null ? null : percent / 100}
									className={cn("mt-1.5 h-1.5")}
								/>
							</span>
						</li>
					);
				})}
			</ul>
			<More count={tasks.length - SHOWN} />
			<Button
				variant="outline"
				className="mt-3 w-full"
				onClick={(event) => onCancel(event.currentTarget)}
			>
				{t("update.cancelTasks")}
			</Button>
		</Panel>
	);
}
