function detectMac(): boolean {
	if (typeof navigator === "undefined") return false;
	const platform =
		(navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
		navigator.platform ??
		"";
	return /mac/i.test(platform) || /Macintosh|Mac OS X/.test(navigator.userAgent);
}

export const isMac = detectMac();

/** Место слева под системные кнопки окна macOS (titleBarStyle Overlay). */
export const MAC_TRAFFIC_LIGHTS = 92;

type Modifiers = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** Главный модификатор (⌘ на Mac, Ctrl иначе) без остальных. */
export function isPrimaryMod(event: Modifiers, { shift = false }: { shift?: boolean } = {}): boolean {
	const primary = isMac ? event.metaKey : event.ctrlKey;
	const other = isMac ? event.ctrlKey : event.metaKey;
	return primary && !other && !event.altKey && event.shiftKey === shift;
}

/** Нет ни главного модификатора, ни Alt: для одиночных клавиш вроде «/». */
export function noModifiers(event: Modifiers): boolean {
	return !event.ctrlKey && !event.metaKey && !event.altKey;
}

/** Удаление выбранного: Delete, а на Mac ещё ⌫ (на клавиатурах Mac нет отдельной Delete). */
export function isDeleteKey(event: Pick<KeyboardEvent, "key" | "code">): boolean {
	if (event.key === "Delete" || event.code === "Delete") return true;
	return isMac && (event.key === "Backspace" || event.code === "Backspace");
}

/** Подпись сочетания с главным модификатором: «⌘N» на Mac, «Ctrl+N» иначе. */
export function shortcutLabel(key: string): string {
	return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

/** Значение для `aria-keyshortcuts`: «Meta+N» на Mac, «Control+N» иначе. */
export function ariaShortcut(key: string): string {
	return `${isMac ? "Meta" : "Control"}+${key}`;
}

/** `aria-keyshortcuts` для клавиши удаления. */
export const ariaDeleteKey = isMac ? "Delete Backspace" : "Delete";

type ShortcutEvent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** Alt/Option + стрелка влево или вправо без других модификаторов. */
export function isAltArrow(
	event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
) {
	return (
		(event.key === "ArrowLeft" || event.key === "ArrowRight") &&
		event.altKey &&
		!event.ctrlKey &&
		!event.metaKey &&
		!event.shiftKey
	);
}

/** Перенос в списке: Alt/Option + ↑ — −1, + ↓ — 1, иначе 0. */
export function altVerticalStep(
	event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
): -1 | 0 | 1 {
	if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
	return event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
}

export const ariaMoveShortcut = "Alt+ArrowUp Alt+ArrowDown";

/** «Назад»: Alt+←, на Mac ещё ⌘[ (как в Safari и Finder). */
export function isBackShortcut(event: ShortcutEvent): boolean {
	if (event.key === "ArrowLeft" && isAltArrow(event)) return true;
	return isMac && event.code === "BracketLeft" && isPrimaryMod(event);
}

/** «Вперёд»: Alt+→, на Mac ещё ⌘]. */
export function isForwardShortcut(event: ShortcutEvent): boolean {
	if (event.key === "ArrowRight" && isAltArrow(event)) return true;
	return isMac && event.code === "BracketRight" && isPrimaryMod(event);
}

/** `aria-keyshortcuts` для «Назад» и «Вперёд»: главное сочетание первым. */
export const ariaBackShortcut = isMac ? "Meta+BracketLeft Alt+ArrowLeft" : "Alt+ArrowLeft";
export const ariaForwardShortcut = isMac ? "Meta+BracketRight Alt+ArrowRight" : "Alt+ArrowRight";

export const backShortcutLabel = isMac ? "⌘[" : "Alt+←";
export const forwardShortcutLabel = isMac ? "⌘]" : "Alt+→";
