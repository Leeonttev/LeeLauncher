import type { LucideIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import {
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";

export type MenuKind = "dropdown" | "context";

export type MenuItemProps = {
	className?: string;
	disabled?: boolean;
	variant?: "default" | "destructive";
	"aria-disabled"?: boolean;
	onSelect?: (event: Event) => void;
	children: ReactNode;
};

export type MenuParts = {
	Content: ComponentType<{
		className?: string;
		onCloseAutoFocus?: (event: Event) => void;
		children: ReactNode;
	}>;
	Item: ComponentType<MenuItemProps>;
	Label: ComponentType<{ className?: string; children: ReactNode }>;
	Separator: ComponentType<{ className?: string }>;
	Sub: ComponentType<{ children: ReactNode }>;
	SubTrigger: ComponentType<{ className?: string; children: ReactNode }>;
	SubContent: ComponentType<{ className?: string; children: ReactNode }>;
	RadioGroup: ComponentType<{ value?: string; children: ReactNode }>;
	RadioItem: ComponentType<{
		value: string;
		className?: string;
		onSelect?: () => void;
		children: ReactNode;
	}>;
};

export type MenuIcon = LucideIcon;

/** Одни и те же пункты в меню «⋯» и по правой кнопке. */
export const MENU_PARTS: Record<MenuKind, MenuParts> = {
	dropdown: {
		Content: DropdownMenuContent,
		Item: DropdownMenuItem,
		Label: DropdownMenuLabel,
		Separator: DropdownMenuSeparator,
		Sub: DropdownMenuSub,
		SubTrigger: DropdownMenuSubTrigger,
		SubContent: DropdownMenuSubContent,
		RadioGroup: DropdownMenuRadioGroup,
		RadioItem: DropdownMenuRadioItem,
	},
	context: {
		Content: ContextMenuContent,
		Item: ContextMenuItem,
		Label: ContextMenuLabel,
		Separator: ContextMenuSeparator,
		Sub: ContextMenuSub,
		SubTrigger: ContextMenuSubTrigger,
		SubContent: ContextMenuSubContent,
		RadioGroup: ContextMenuRadioGroup,
		RadioItem: ContextMenuRadioItem,
	},
};
