"use client";

import { X } from "lucide-react";
import * as React from "react";
import "@/lib/press-guard";
import { cn } from "cn";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useTranslation } from "react-i18next";
import { lastPageFocus } from "@/lib/last-focus";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
	return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
	return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
	return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
	return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
	return (
		<DialogPrimitive.Overlay
			data-slot="dialog-overlay"
			className={cn(
				"fixed inset-0 z-50 bg-black/35 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/60",
				className,
			)}
			{...props}
		/>
	);
}

type DialogSize = 400 | 440 | 480 | 560 | 800;

const DIALOG_WIDTH: Record<DialogSize, string> = {
	400: "sm:max-w-[400px]",
	440: "sm:max-w-[440px]",
	480: "sm:max-w-[480px]",
	560: "sm:max-w-[560px]",
	800: "sm:max-w-[min(800px,calc(100vw-32px))]",
};

/** Крестик окна; у окон со своей раскладкой ставится вручную. */
function DialogCloseButton({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
	const { t } = useTranslation();
	return (
		<DialogPrimitive.Close
			data-slot="dialog-close"
			data-no-enter
			className={cn(
				"absolute top-[18px] right-4 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-[color,background-color,scale] duration-(--duration-fast) ease-out hover:bg-control hover:text-foreground active:scale-[0.98] aria-disabled:opacity-45",
				className,
			)}
			{...props}
		>
			<X />
			<span className="sr-only">{t("common.close")}</span>
		</DialogPrimitive.Close>
	);
}

function DialogContent({
	className,
	children,
	showCloseButton = true,
	zoom = true,
	size = 480,
	dismissOutside = false,
	onInteractOutside,
	onOpenAutoFocus,
	onCloseAutoFocus,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
	showCloseButton?: boolean;
	/** Диалогам с пиксель-артом — `false`: без масштаба картинка не размывается. */
	zoom?: boolean;
	size?: DialogSize;
	/** Закрывать щелчком мимо: только там, где терять нечего. */
	dismissOutside?: boolean;
}) {
	const opener = React.useRef<HTMLElement | null>(null);
	return (
		<DialogPortal data-slot="dialog-portal">
			<DialogOverlay />
			{/* Без transform-gpu WebView2 теряет форму окна, пока над ним открыт список. */}
			<DialogPrimitive.Content
				data-slot="dialog-content"
				data-close={showCloseButton || undefined}
				className={cn(
					"group/dialog fixed top-[round(down,50%,1px)] left-[round(down,50%,1px)] z-50 flex max-h-[calc(100vh-32px)] w-full max-w-[calc(100vw-32px)] translate-x-[round(down,-50%,1px)] translate-y-[round(down,-50%,1px)] transform-gpu flex-col gap-5 rounded-2xl bg-dialog p-6 text-popover-foreground duration-(--duration-fast) outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
					DIALOG_WIDTH[size],
					zoom && "data-[state=closed]:zoom-out-97 data-[state=open]:zoom-in-97",
					className,
				)}
				onInteractOutside={(event) => {
					if (!dismissOutside) event.preventDefault();
					onInteractOutside?.(event);
				}}
				onOpenAutoFocus={(event) => {
					const active = document.activeElement;
					opener.current =
						active instanceof HTMLElement && active !== document.body ? active : lastPageFocus();
					onOpenAutoFocus?.(event);
				}}
				// Radix возвращает фокус только на DialogTrigger, а окна открываются из кода.
				onCloseAutoFocus={(event) => {
					onCloseAutoFocus?.(event);
					if (event.defaultPrevented) return;
					const target = opener.current?.isConnected ? opener.current : lastPageFocus();
					if (!target?.isConnected) return;
					event.preventDefault();
					target.focus();
				}}
				{...props}
			>
				{children}
				{showCloseButton && <DialogCloseButton />}
			</DialogPrimitive.Content>
		</DialogPortal>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="dialog-header"
			className={cn(
				"flex shrink-0 flex-col gap-1.5 text-left group-data-close/dialog:pr-10",
				className,
			)}
			{...props}
		/>
	);
}

/** Кнопки на всю ширину; длинная надпись забирает место у соседней. */
const DIALOG_FOOTER = "mt-1 flex shrink-0 flex-wrap gap-2 *:min-w-max *:flex-[1_1_0]";

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
	return <div data-slot="dialog-footer" className={cn(DIALOG_FOOTER, className)} {...props} />;
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
	return (
		<DialogPrimitive.Title
			data-slot="dialog-title"
			className={cn("text-lg/6 font-semibold [overflow-wrap:anywhere]", className)}
			{...props}
		/>
	);
}

function DialogDescription({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
	return (
		<DialogPrimitive.Description
			data-slot="dialog-description"
			className={cn("text-sm/5 text-muted-foreground", className)}
			{...props}
		/>
	);
}

export {
	Dialog,
	DialogClose,
	DialogCloseButton,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogOverlay,
	DialogPortal,
	DialogTitle,
	DialogTrigger,
};
