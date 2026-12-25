import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
	ariaBackShortcut,
	ariaForwardShortcut,
	backShortcutLabel,
	forwardShortcutLabel,
} from "@/lib/platform";
import { goBack, goForward, useHistoryState } from "@/lib/router";

/** Не `disabled`: фокус, стоявший на кнопке, иначе ушёл бы на `body`. */
function HistoryButton({
	icon: Icon,
	label,
	shortcut,
	ariaShortcut,
	enabled,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	shortcut: string;
	ariaShortcut: string;
	enabled: boolean;
	onClick: () => void;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					aria-label={label}
					aria-keyshortcuts={ariaShortcut}
					aria-disabled={enabled ? undefined : true}
					onClick={() => {
						if (enabled) onClick();
					}}
					className="relative flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-[color,background-color,opacity,scale] duration-(--duration-fast) ease-out hover:bg-sidebar-accent hover:text-foreground active:scale-[0.98] aria-disabled:opacity-45 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground aria-disabled:active:scale-100"
				>
					<Icon />
				</button>
			</TooltipTrigger>
			<TooltipContent side="bottom" sideOffset={6}>
				{label}
				<Kbd className="ml-2">{shortcut}</Kbd>
			</TooltipContent>
		</Tooltip>
	);
}

export function HistoryButtons() {
	const { t } = useTranslation();
	const { canBack, canForward } = useHistoryState();
	return (
		<div data-tauri-drag-region className="flex h-full shrink-0 items-center gap-0.5">
			<HistoryButton
				icon={ChevronLeft}
				label={t("nav.back")}
				shortcut={backShortcutLabel}
				ariaShortcut={ariaBackShortcut}
				enabled={canBack}
				onClick={() => goBack()}
			/>
			<HistoryButton
				icon={ChevronRight}
				label={t("nav.forward")}
				shortcut={forwardShortcutLabel}
				ariaShortcut={ariaForwardShortcut}
				enabled={canForward}
				onClick={goForward}
			/>
		</div>
	);
}
