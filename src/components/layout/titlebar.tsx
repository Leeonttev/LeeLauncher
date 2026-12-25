import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccountSwitcher } from "@/components/accounts/account-switcher";
import { DownloadsButton } from "@/components/downloads/downloads-button";
import { HistoryButtons } from "@/components/layout/history-buttons";
import { NavTabs, SettingsButton } from "@/components/layout/nav-tabs";
import { WindowButton, windowControlsClass, WindowGlyph } from "@/components/layout/window-controls";
import { Lockup, Spark } from "@/components/brand/identity";
import { UpdateReminderButton } from "@/components/updates/update-reminder-button";
import { titlebarClasses } from "@/components/layout/titlebar-layout";
import { appWindow } from "@/lib/api";
import { isMac } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useWinter } from "@/lib/winter";

function useIsMaximized() {
	const [maximized, setMaximized] = useState(false);
	useEffect(() => {
		let disposed = false;
		let unlisten: (() => void) | undefined;
		const refresh = () => {
			appWindow
				.isMaximized()
				.then((value) => {
					if (!disposed) setMaximized(value);
				})
				.catch(() => {});
		};
		refresh();
		appWindow
			.onResized(refresh)
			.then((stop) => {
				if (disposed) stop();
				else unlisten = stop;
			})
			.catch(() => {});
		return () => {
			disposed = true;
			unlisten?.();
		};
	}, []);
	return maximized;
}

/** Таскает окно: у обёртки `data-tauri-drag-region`, у детей нет событий. */
function Brand() {
	const { active: winter } = useWinter();
	return (
		<div
			data-tauri-drag-region
			data-brand
			className={cn("flex h-full shrink-0 items-center text-foreground", titlebarClasses.brand)}
		>
			<span data-tauri-drag-region className={cn("[&>*]:pointer-events-none", titlebarClasses.lockup)}>
				<Lockup winter={winter} size={22} />
			</span>
			<span data-tauri-drag-region className={cn("[&>*]:pointer-events-none", titlebarClasses.spark)}>
				<Spark accent winter={winter} size={22} />
			</span>
		</div>
	);
}

/**
 * Пустые места таскают окно.
 * На Mac кнопки окна системные (слева, поверх полосы), своих нет.
 */
export function Titlebar({ variant = "full" }: { variant?: "full" | "minimal" }) {
	return (
		<header
			data-tauri-drag-region
			className="@container/titlebar relative flex h-14 shrink-0 items-center bg-sidebar select-none"
		>
			<AnimatePresence initial={false}>
				{variant === "full" && (
					<motion.div
						key="nav"
						data-tauri-drag-region
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
						className="flex h-full min-w-0 flex-1 items-center"
					>
						<Brand />
						<HistoryButtons />
						<NavTabs />
						<div data-tauri-drag-region className="h-full flex-1" />
						<div
							data-tauri-drag-region
							className={cn("flex shrink-0 items-center gap-1", isMac ? "pr-page" : "pr-2")}
						>
							<AccountSwitcher />
							<UpdateReminderButton />
							<DownloadsButton />
							<SettingsButton />
						</div>
					</motion.div>
				)}
			</AnimatePresence>
			{variant === "minimal" && <div data-tauri-drag-region className="h-full flex-1" />}
			{!isMac && <WindowControls />}
		</header>
	);
}

function WindowControls() {
	const { t } = useTranslation();
	const maximized = useIsMaximized();
	return (
		<div className={windowControlsClass}>
			<WindowButton
				label={t("window.minimize")}
				onClick={() => void appWindow.minimize().catch(() => {})}
			>
				<WindowGlyph name="minimize" />
			</WindowButton>
			<WindowButton
				label={maximized ? t("window.restore") : t("window.maximize")}
				onClick={() => void appWindow.toggleMaximize().catch(() => {})}
			>
				<WindowGlyph name={maximized ? "restore" : "maximize"} />
			</WindowButton>
			<WindowButton
				label={t("window.close")}
				danger
				onClick={() => void appWindow.close().catch(() => {})}
			>
				<WindowGlyph name="close" />
			</WindowButton>
		</div>
	);
}
