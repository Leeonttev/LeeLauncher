import { ScrollText, Square } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance } from "@/lib/api";
import { openInstanceLog } from "@/lib/instance-page";
import { openInstanceDialog, type ProcessInfo } from "@/lib/instances";
import { cn } from "@/lib/utils";

export type SessionHandlers = {
	/** Свои действия, если сначала надо закрыть панель. */
	onLog?: () => void;
	onStop?: (button: HTMLElement) => void;
};

/** «Лог» и «Остановить» одной копии игры. */
export function SessionActions({
	instance,
	copy,
	filled,
	onLog,
	onStop,
}: SessionHandlers & {
	instance: Instance;
	copy: ProcessInfo;
	/** «Остановить» с заливкой — в панели «Аккаунты». */
	filled?: boolean;
}) {
	const { t } = useTranslation();
	const labels = {
		name: instance.name,
		nick: copy.account?.username ?? t("instance.stopMany.unknown"),
	};
	return (
		<span className={cn("flex shrink-0 items-center", filled && "gap-1")}>
			<IconButton
				label={t("sessions.log", labels)}
				onClick={() => (onLog ? onLog() : openInstanceLog(instance.id, copy.key))}
			>
				<ScrollText />
			</IconButton>
			<IconButton
				label={t("sessions.stop", labels)}
				filled={filled}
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
	);
}

function IconButton({
	label,
	filled,
	onClick,
	children,
}: {
	label: string;
	filled?: boolean;
	onClick: (button: HTMLElement) => void;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant={filled ? "outline" : "ghost"}
					size="icon-sm"
					aria-label={label}
					onClick={(e) => onClick(e.currentTarget)}
				>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}
