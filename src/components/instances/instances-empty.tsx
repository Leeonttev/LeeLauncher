import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ImportMenu } from "@/components/instances/import-menu";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openCreateInstanceDialog, type CreatePreset } from "@/lib/instances";
import { ariaShortcut, shortcutLabel } from "@/lib/platform";

export function CreateInstanceButton({
	size,
	disabled,
	preset,
	className,
}: {
	size?: "xl";
	disabled?: boolean;
	preset?: CreatePreset;
	className?: string;
}) {
	const { t } = useTranslation();
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					size={size}
					disabled={disabled}
					aria-keyshortcuts={ariaShortcut("N")}
					className={className}
					onClick={(e) => openCreateInstanceDialog(e.currentTarget, preset)}
				>
					<Plus />
					{t("instances.create")}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{t("instances.createShortcut", { keys: shortcutLabel("N") })}</TooltipContent>
		</Tooltip>
	);
}

export function InstancesEmpty() {
	const { t } = useTranslation();
	return (
		<div className="flex h-full flex-col items-center justify-center text-center">
			<h2 className="text-[22px]/7 font-semibold tracking-[-0.02em]">{t("instances.empty.title")}</h2>
			<p className="mt-2 text-sm/5 text-muted-foreground">{t("instances.empty.description")}</p>
			<div className="mt-5 flex flex-wrap justify-center gap-2">
				<CreateInstanceButton size="xl" />
				<ImportMenu size="xl" />
			</div>
			<p className="mt-4 text-[13px]/[18px] text-muted-foreground">{t("instances.empty.dropHint")}</p>
		</div>
	);
}
