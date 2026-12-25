import { cn } from "@/lib/utils";

/** `tile` — на плитке и в строке версии, `side` — главная кнопка страницы проекта (`side-sm` ниже). */
export type InstallButtonSize = "tile" | "side" | "side-sm";
export type InstallLook = InstallButtonSize | "compact";
export type InstallTone = "main" | "neutral" | "installed" | "update" | "error" | "blocked";

const COMPACT = "size-8 px-0";
const COMPACT_MUTED = "bg-control text-muted-foreground";
const SOFT =
	"bg-primary-soft text-primary-text hover:bg-primary hover:text-primary-foreground active:bg-primary";

const compact: Record<InstallTone, string> = {
	main: "",
	neutral: "bg-control text-foreground",
	installed: COMPACT_MUTED,
	update: SOFT,
	error: "bg-destructive-soft text-destructive hover:bg-destructive hover:text-background",
	blocked: cn(COMPACT_MUTED, "opacity-75"),
};

/** Заливка появляется, когда курсор или фокус на плитке (`group/tile`). */
const TILE = "h-8 gap-1.5 px-3 text-[13px]";
const TILE_FILL =
	"group-focus-within/tile:bg-control group-hover/tile:bg-control hover:bg-control-hover group-hover/tile:hover:bg-control-hover group-hover/tile:active:bg-control-press aria-expanded:bg-control-hover";

const tile: Record<InstallTone, string> = {
	main: TILE_FILL,
	neutral: TILE_FILL,
	installed: cn(TILE_FILL, "text-primary-text hover:text-primary-text aria-expanded:text-primary-text"),
	update: SOFT,
	error: cn(TILE_FILL, "text-destructive hover:text-destructive"),
	blocked: "cursor-default hover:bg-transparent hover:text-muted-foreground aria-disabled:opacity-45",
};

const FILLED =
	"bg-primary text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground active:bg-primary-press";
const PLAIN =
	"bg-control text-foreground hover:bg-control-hover active:bg-control-press aria-expanded:bg-control-hover";

const side: Record<InstallTone, string> = {
	main: FILLED,
	neutral: PLAIN,
	installed: PLAIN,
	update: FILLED,
	error: FILLED,
	blocked: cn(FILLED, "cursor-default aria-disabled:opacity-45"),
};

/** Поверх `variant="ghost"`. */
export function installClass(look: InstallLook, tone: InstallTone) {
	if (look === "compact") return cn(COMPACT, compact[tone]);
	if (look === "tile") return cn(TILE, tile[tone]);
	return cn("w-full", look === "side" ? "h-11 text-[15px]" : "h-9 gap-1.5 px-2", side[tone]);
}

export function isSide(look: InstallLook) {
	return look === "side" || look === "side-sm";
}
