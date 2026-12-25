import { LoaderCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { installClass, isSide, type InstallLook } from "@/components/catalog/install-style";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppearance } from "@/lib/appearance";
import { setDownloadsOpen } from "@/lib/downloads";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Смена состояния — прозрачностью, фокус переходит на новую кнопку. */
export function InstallStateSwitch({
	state,
	look,
	className,
	children,
}: {
	state: string;
	look: InstallLook;
	className?: string;
	children: ReactNode;
}) {
	const { reduceMotion } = useAppearance();
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const root = ref.current;
		if (!root?.contains(document.activeElement)) return;
		const next = root.querySelector<HTMLElement>(`[data-install-state="${state}"] button`);
		if (next && !next.contains(document.activeElement)) next.focus({ preventScroll: true });
	}, [state]);
	return (
		<div ref={ref} className={cn("relative z-10 grid shrink-0", isSide(look) && "w-full", className)}>
			<AnimatePresence mode="popLayout" initial={false}>
				<motion.div
					key={state}
					data-install-state={state}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: reduceMotion ? 0 : 0.12 }}
					className="flex min-w-0 justify-end"
				>
					{children}
				</motion.div>
			</AnimatePresence>
		</div>
	);
}

export function InstallHint({ text, children }: { text: string; children: ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent className="max-w-72">{text}</TooltipContent>
		</Tooltip>
	);
}

/** Открывает «Загрузки». */
export function InstallingButton({
	look,
	percent,
	label,
}: {
	look: InstallLook;
	percent: number | null;
	label: string;
}) {
	const { t } = useTranslation();
	const shown = percent === null ? null : formatPercent(Math.round(percent));
	const side = isSide(look);
	return (
		<InstallHint text={label}>
			<Button
				variant="ghost"
				aria-label={label}
				className={cn(installClass(look, "neutral"), side && "overflow-clip")}
				onClick={() => setDownloadsOpen(true)}
			>
				{side ? (
					<>
						<span
							aria-hidden
							className="absolute inset-0 origin-left bg-primary/35 transition-transform duration-(--duration-base) ease-linear"
							style={{ transform: `scaleX(${(percent ?? 0) / 100})` }}
						/>
						<span className="relative truncate tabular-nums">
							{[t("downloads.stage.downloading"), shown].filter(Boolean).join(" · ")}
						</span>
					</>
				) : (
					<>
						<LoaderCircle className="animate-spin text-primary-text" />
						{shown && (
							<span className={look === "compact" ? "sr-only" : "tabular-nums"}>{shown}</span>
						)}
					</>
				)}
			</Button>
		</InstallHint>
	);
}
