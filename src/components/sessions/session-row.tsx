import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { GameAccount, GameHead } from "@/components/instances/game-account";
import { InstanceThumb } from "@/components/instances/instance-cover";
import { SessionActions, type SessionHandlers } from "@/components/sessions/session-actions";
import { useSessionTime } from "@/components/sessions/use-session-time";
import type { Instance } from "@/lib/api";
import { coverArt } from "@/lib/covers";
import type { ProcessInfo } from "@/lib/instances";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

type SessionRowProps = Omit<ComponentProps<"div">, "children"> &
	SessionHandlers & {
		instance: Instance;
		copy: ProcessInfo;
		/**
		 * `md` — две строки на Главной, `sm` — 36 под аккаунтом в панели «Аккаунты»,
		 * `own` — на странице самой сборки: вместо неё голова и ник.
		 */
		size: "sm" | "md" | "own";
	};

/** Одна идущая копия игры: сборка, аккаунт, время, «Лог» и «Остановить». */
export function SessionRow({ instance, copy, size, onLog, onStop, className, ...props }: SessionRowProps) {
	const { t } = useTranslation();
	const played = useSessionTime(copy);
	const nick = copy.account?.username ?? t("instance.stopMany.unknown");
	const own = size === "own";
	const md = size === "md" || own;
	const time = played ?? t("instance.launching");
	const tone = played ? "text-primary-text" : "text-muted-foreground";

	return (
		<div
			data-session-row
			className={cn(
				"flex min-w-0 items-center",
				own ? "h-12 gap-2.5" : md ? "h-14 gap-3" : "h-9 gap-2.5 rounded-lg",
				className,
			)}
			{...props}
		>
			{own ? (
				<GameHead account={copy.account} />
			) : (
				<InstanceThumb art={coverArt(instance)} size={md ? 40 : 24} />
			)}
			{md ? (
				<span className="min-w-0 flex-1">
					<span className="block truncate text-sm/5 font-medium" onPointerEnter={titleIfTruncated}>
						{own ? nick : instance.name}
					</span>
					<span className="flex items-center gap-1.5 text-xs/4">
						{!own && copy.account && (
							<GameAccount account={copy.account} className="text-muted-foreground" />
						)}
						<span className={cn("shrink-0", tone)}>
							{!own && copy.account ? `· ${time}` : time}
						</span>
					</span>
				</span>
			) : (
				<>
					<span
						className="min-w-0 flex-1 truncate text-[13px]/[18px] font-medium"
						onPointerEnter={titleIfTruncated}
					>
						{instance.name}
					</span>
					<span className={cn("shrink-0 text-[13px]/[18px]", tone)}>{time}</span>
				</>
			)}
			<SessionActions instance={instance} copy={copy} filled={!md} onLog={onLog} onStop={onStop} />
		</div>
	);
}
