import { useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useAppearance } from "@/lib/appearance";
import { cn } from "@/lib/utils";

const TOASTER = "[data-sonner-toaster]";

function subscribeVisibility(listener: () => void) {
	document.addEventListener("visibilitychange", listener);
	return () => document.removeEventListener("visibilitychange", listener);
}

/** sonner останавливает закрытие только под курсором. Фокус с клавиатуры раскрывает стопку так же, как наведение. */
function useFocusPause() {
	useEffect(() => {
		const focusedList = () => {
			const active = document.activeElement;
			return active?.matches(":focus-visible") ? active.closest(TOASTER) : null;
		};
		const expand = () => {
			focusedList()?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
		};
		const onFocusOut = (event: FocusEvent) => {
			const list = event.target instanceof Element ? event.target.closest(TOASTER) : null;
			if (!list || list.matches(":hover")) return;
			if (event.relatedTarget instanceof Node && list.contains(event.relatedTarget)) return;
			list.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
		};
		// Курсор ушёл, а фокус остался: sonner уже свернул стопку — раскрываем снова.
		const onMouseOut = (event: MouseEvent) => {
			if (event.isTrusted && focusedList()) setTimeout(expand);
		};
		document.addEventListener("focusin", expand);
		document.addEventListener("focusout", onFocusOut);
		document.addEventListener("mouseout", onMouseOut);
		return () => {
			document.removeEventListener("focusin", expand);
			document.removeEventListener("focusout", onFocusOut);
			document.removeEventListener("mouseout", onMouseOut);
		};
	}, []);
}

/** Диалоги Radix слушают нажатия мимо себя на `document`: нажатие на тост до них не доходит. */
function useOutsideDialogs() {
	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (event.target instanceof Element && event.target.closest(TOASTER)) event.stopPropagation();
		};
		document.body.addEventListener("pointerdown", onPointerDown);
		return () => document.body.removeEventListener("pointerdown", onPointerDown);
	}, []);
}

const Toaster = ({ ...props }: ToasterProps) => {
	const { t } = useTranslation();
	const { resolvedTheme } = useAppearance();
	const hidden = useSyncExternalStore(subscribeVisibility, () => document.hidden);
	useFocusPause();
	useOutsideDialogs();

	return (
		<Sonner
			theme={resolvedTheme}
			className={cn("toaster group", hidden && "toasts-hidden")}
			containerAriaLabel={t("toasts.region")}
			style={
				{
					"--width": "400px",
					"--normal-bg": "var(--popover)",
					"--normal-text": "var(--popover-foreground)",
					"--normal-border": "transparent",
				} as React.CSSProperties
			}
			{...props}
		/>
	);
};

export { Toaster };
