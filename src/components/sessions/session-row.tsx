import { ScrollText, Square } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { GameAccount } from "@/components/instances/game-account";
import { InstanceThumb } from "@/components/instances/instance-cover";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance } from "@/lib/api";
import { coverArt } from "@/lib/covers";
import { formatDuration } from "@/lib/format";
import { openInstanceLog } from "@/lib/instance-page";
import { openInstanceDialog, useNow, type ProcessInfo } from "@/lib/instances";
import { cn } from "@/lib/utils";

type SessionRowProps = Omit<ComponentProps<"div">, "children"> & {
	instance: Instance;
	copy: ProcessInfo;
	/** `md` — строка 60 на Главной, `sm` — 36 под аккаунтом в поповере «Аккаунты». */
	size: "sm" | "md";
	/** Голова и ник: под аккаунтом в поповере они не нужны. */
	showAccount?: boolean;
	/** Свои действия, если строку надо сначала закрыть (поповер). */
	onLog?: () => void;
	onStop?: (button: HTMLElement) => void;
};

/** Одна идущая копия игры: сборка, аккаунт, время, «Лог» и «Остановить». */
export function SessionRow({
	instance,
	copy,
	size,
	showAccount = size === "md",
	onLog,
	onStop,
	className,
	...props
}: SessionRowProps) {
	const { t } = useTranslation();
	const running = copy.phase === "running" && copy.startedAt !== null;
	const now = useNow(running);
	const seconds =
		running && copy.startedAt !== null ? Math.max(0, Math.floor((now - copy.startedAt) / 1000)) : 0;
	const nick = copy.account?.username ?? t("instance.stopMany.unknown");
	const labels = { name: instance.name, nick };
	const md = size === "md";

	return (
		<div
			data-session-row
			className={cn(
				"flex min-w-0 items-center",
				md ? "h-15 gap-3" : "h-9 gap-2.5 rounded-lg px-2",
				className,
			)}
			{...props}
		>
			<InstanceThumb art={coverArt(instance)} size={md ? 40 : 24} />
			<span className="flex min-w-0 flex-1 flex-col">
				<span className={cn("truncate font-medium", md ? "text-sm/5" : "text-[13px]/[18px]")}>
					{instance.name}
				</span>
				{showAccount && copy.account && (
					<GameAccount
						account={copy.account}
						className="text-[13px]/[18px] text-muted-foreground"
					/>
				)}
			</span>
			<span
				className={cn(
					"flex shrink-0 items-center gap-1.5 tabular-nums",
					md ? "text-[13px]/[18px]" : "text-xs",
					running ? "text-primary-text" : "text-muted-foreground",
				)}
			>
				{running && <span aria-hidden className="size-1.5 rounded-full bg-primary" />}
				{running ? formatDuration(seconds) : t("instance.launching")}
			</span>
			<span className="flex shrink-0 items-center">
				<IconButton
					label={t("sessions.log", labels)}
					size={md ? "icon-sm" : "icon-xs"}
					onClick={() => (onLog ? onLog() : openInstanceLog(instance.id, copy.key))}
				>
					<ScrollText />
				</IconButton>
				<IconButton
					label={t("sessions.stop", labels)}
					size={md ? "icon-sm" : "icon-xs"}
					onClick={(button) =>
						onStop
							? onStop(button)
							: openInstanceDialog("stop", instance.id, {
									stopKey: copy.key,
									returnFocus: button,
								})
					}
				>
					<Square />
				</IconButton>
			</span>
		</div>
	);
}

function IconButton({
	label,
	size,
	onClick,
	children,
}: {
	label: string;
	size: "icon-sm" | "icon-xs";
	onClick: (button: HTMLElement) => void;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="ghost"
					size={size}
					aria-label={label}
					className="text-muted-foreground hover:text-foreground"
					onClick={(e) => onClick(e.currentTarget)}
				>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}
