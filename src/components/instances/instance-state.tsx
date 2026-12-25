import { OctagonX, TriangleAlert } from "lucide-react";
import type { PointerEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { GameAccount, GameAccountHeads } from "@/components/instances/game-account";
import { useSessionSeconds, useShownGameAccounts } from "@/components/instances/instance-text";
import { Progress } from "@/components/ui/progress";
import type { Instance } from "@/lib/api";
import { formatDuration, formatPercent, formatWhenCapitalized } from "@/lib/format";
import {
	failureText,
	progressValue,
	stageShortText,
	statusOf,
	unfinishedWork,
	useInstances,
} from "@/lib/instances";
import { instancePath, navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

/**
 * Что со сборкой сейчас, до двух строк.
 * Лежит поверх растянутой ссылки ради подсказок, поэтому щелчок тоже открывает сборку.
 */
export function InstanceState({
	instance,
	width,
	className,
}: {
	instance: Instance;
	width: number;
	className?: string;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const status = statusOf(instance, store);
	const session = useSessionSeconds(instance, store);
	const accounts = useShownGameAccounts(instance.id, store);

	let first: ReactNode;
	let second: ReactNode = null;
	let hint: string | null = null;
	let tone = "text-foreground";
	switch (status) {
		case "running": {
			const duration = formatDuration(session ?? 0);
			const nicks = accounts.map((a) => a.username).join(", ");
			const many = accounts.length > 1;
			tone = "text-primary-text";
			first = (
				<>
					<span aria-hidden={accounts.length > 0 || undefined}>
						{many
							? t("instances.card.playingMany", { count: accounts.length, duration })
							: t("instances.card.playing", { duration })}
					</span>
					{accounts.length > 0 && (
						<span className="sr-only">
							{many
								? t("instances.card.playingManyAs", { count: accounts.length, nicks })
								: t("instances.card.playingAs", { nick: nicks, duration })}
						</span>
					)}
				</>
			);
			if (accounts.length > 0) hint = nicks;
			if (many)
				second = (
					<span aria-hidden className="flex min-w-0 items-center gap-1.5">
						<GameAccountHeads accounts={accounts} ringClassName="ring-panel" />
						<span className="truncate">{nicks}</span>
					</span>
				);
			else if (accounts.length) second = <GameAccount account={accounts[0]} />;
			break;
		}
		case "queued":
			tone = "text-muted-foreground";
			first = t("install.stage.queued");
			break;
		case "launching":
			first = stageShortText(instance, store);
			break;
		case "installing": {
			const value = progressValue(instance, store);
			const percent = value === null ? null : Math.round(value * 100);
			const stage = stageShortText(instance, store);
			const label = percent === null ? stage : `${stage} · ${formatPercent(percent)}`;
			return (
				<div
					className={cn("relative z-10 cursor-pointer", className)}
					style={{ width }}
					onClick={() => navigate(instancePath(instance.id))}
				>
					<Progress
						value={value}
						role="progressbar"
						aria-label={t("install.progressLabel", { name: instance.name })}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={percent ?? undefined}
						aria-valuetext={label}
						className="h-2"
						// Целое число делений по 4 px с зазором 3.
						style={{ width: Math.floor((width + 3) / 7) * 7 - 3 }}
					/>
					<span
						aria-hidden
						className="mt-1.5 block truncate text-[13px]/[18px] text-foreground"
						onPointerEnter={titleIfTruncated}
					>
						{label}
					</span>
				</div>
			);
		}
		case "install_failed": {
			const work = unfinishedWork(instance);
			const Icon = work ? TriangleAlert : OctagonX;
			const why = failureText(instance, store);
			tone = work ? "text-warning" : "text-destructive";
			first = (
				<span className="flex min-w-0 items-center gap-1.5">
					<Icon className="shrink-0" />
					<span className="truncate">
						{t(work ? "instances.row.unfinished" : "instances.row.failed")}
					</span>
				</span>
			);
			hint = [work && t(`instances.card.unfinished.${work}`), why].filter(Boolean).join(". ");
			if (why) second = why;
			break;
		}
		case "not_installed":
			tone = "text-muted-foreground";
			first = t("export.notInstalled");
			break;
		default:
			if (!instance.lastPlayedAt) {
				tone = "text-muted-foreground";
				first = t("time.never");
			} else {
				first = formatWhenCapitalized(instance.lastPlayedAt);
				if (instance.playtime >= 60) second = formatDuration(instance.playtime);
			}
	}

	const showHint = (event: PointerEvent<HTMLElement>) => {
		if (!hint) titleIfTruncated(event);
	};
	return (
		<div
			className={cn("relative z-10 cursor-pointer text-[13px]/[18px]", className)}
			style={{ width }}
			title={hint ?? undefined}
			onClick={() => navigate(instancePath(instance.id))}
		>
			<span className={cn("block truncate", tone)} onPointerEnter={showHint}>
				{first}
			</span>
			{second !== null && (
				<span className="block truncate text-muted-foreground" onPointerEnter={showHint}>
					{second}
				</span>
			)}
		</div>
	);
}
