import { ChevronDown, Download, Package } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePendingAction } from "@/hooks/use-pending-action";
import { pickModpackFile } from "@/lib/modpacks";
import { shortcutLabel } from "@/lib/platform";

/** Действие — после закрытия меню. */
export function ImportMenu({
	align = "center",
	side,
	size,
	disabled,
	className,
}: {
	align?: "start" | "center";
	side?: "top";
	size?: "xl";
	disabled?: boolean;
	className?: string;
}) {
	const { t } = useTranslation();
	const pending = usePendingAction();
	const triggerRef = useRef<HTMLButtonElement>(null);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					ref={triggerRef}
					variant="outline"
					size={size}
					disabled={disabled}
					className={className}
				>
					<Download />
					{t("instances.import.label")}
					<ChevronDown className="text-muted-foreground" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align={align}
				side={side}
				className="w-78"
				onCloseAutoFocus={pending.onCloseAutoFocus}
			>
				<DropdownMenuItem
					onSelect={() => pending.defer(() => void pickModpackFile(triggerRef.current))}
				>
					<Package />
					{t("instances.import.file")}
					<DropdownMenuShortcut>{shortcutLabel("O")}</DropdownMenuShortcut>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
