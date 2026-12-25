import { Ellipsis } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { InstanceMenuContent } from "@/components/instances/instance-menu";
import { PlayButton, type PlayButtonSize } from "@/components/instances/play-button";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Instance } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Главная кнопка сборки и меню «⋯». */
export function InstanceActions({
	instance,
	size,
	className,
}: {
	instance: Instance;
	size: Extract<PlayButtonSize, "row" | "row-sm">;
	className?: string;
}) {
	const { t } = useTranslation();
	const moreRef = useRef<HTMLButtonElement>(null);
	const label = t("instances.card.actions", { name: instance.name });
	return (
		<div className={cn("flex items-center justify-end gap-1", className)}>
			<PlayButton instance={instance} size={size} />
			<DropdownMenu>
				<Tooltip>
					<TooltipTrigger asChild>
						<DropdownMenuTrigger asChild>
							<Button
								ref={moreRef}
								variant="ghost"
								size="icon-sm"
								aria-label={label}
								className="relative z-10"
							>
								<Ellipsis />
							</Button>
						</DropdownMenuTrigger>
					</TooltipTrigger>
					<TooltipContent>{label}</TooltipContent>
				</Tooltip>
				<InstanceMenuContent
					instance={instance}
					kind="dropdown"
					focusTarget={() => moreRef.current}
				/>
			</DropdownMenu>
		</div>
	);
}
