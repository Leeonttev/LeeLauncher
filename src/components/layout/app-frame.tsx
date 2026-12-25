import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { Lockup } from "@/components/brand/identity";
import { AppShell } from "@/components/layout/app-shell";
import { Titlebar } from "@/components/layout/titlebar";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { QuitDialog } from "@/components/quit-dialog";
import { UpdateGate } from "@/components/updates/update-gate";
import { WinterSnow } from "@/components/winter-snow";
import { initAccounts, useAccounts } from "@/lib/accounts";
import { initInstances, useInstances } from "@/lib/instances";
import { decideOnboarding, ONBOARDING_WAIT, openWithoutOnboarding, useOnboarding } from "@/lib/onboarding";
import { isMac } from "@/lib/platform";
import { initUpdates, useUpdates } from "@/lib/updates";
import { cn } from "@/lib/utils";
import { useWinter } from "@/lib/winter";

const easeInOut = [0.65, 0, 0.35, 1] as const;
const easeOut = [0.22, 1, 0.36, 1] as const;

/** Новый ли это пользователь, видно по спискам. Пока их нет — пустой фон. */
function OnboardingDecision() {
	const accounts = useAccounts();
	const instances = useInstances();
	useEffect(() => {
		initAccounts();
		initInstances();
		const timer = setTimeout(openWithoutOnboarding, ONBOARDING_WAIT);
		return () => clearTimeout(timer);
	}, []);
	useEffect(() => decideOnboarding(accounts, instances), [accounts, instances]);
	return null;
}

/** Логотип на стартовых экранах виден целиком при любой ширине: вкладок в полосе нет. */
function StartBrand() {
	const { active: winter } = useWinter();
	return (
		<div
			data-tauri-drag-region
			data-brand
			className={cn(
				"absolute top-0 left-0 flex h-14 items-center text-foreground select-none *:pointer-events-none",
				// pl-[92px] = MAC_TRAFFIC_LIGHTS.
				isMac ? "pl-[92px]" : "pl-page",
			)}
		>
			<Lockup winter={winter} size={22} />
		</div>
	);
}

/** Полоса заголовка вне `AnimatePresence`, чтобы не мигала при смене экрана. */
export function AppFrame() {
	const onboarding = useOnboarding();
	// Мастер обновление не перебивает.
	const updating = useUpdates().visible && onboarding.screen === "done";
	const screen =
		onboarding.screen === "waiting"
			? "waiting"
			: onboarding.screen === "wizard"
				? "onboarding"
				: updating
					? "update"
					: "shell";

	useEffect(() => initUpdates(), []);

	return (
		<div
			data-screen={screen}
			className="relative flex h-svh min-h-0 flex-col overflow-hidden bg-background"
		>
			<Titlebar variant={screen === "shell" ? "full" : "minimal"} />
			{screen !== "shell" && <StartBrand />}
			{screen === "waiting" && <OnboardingDecision />}
			<AnimatePresence mode="wait" initial={false}>
				{screen === "waiting" ? null : onboarding.screen === "wizard" ? (
					<motion.div
						key="onboarding"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1, transition: { duration: 0.22, ease: easeOut } }}
						exit={{ opacity: 0, transition: { duration: 0.18, ease: easeInOut } }}
						className="flex min-h-0 flex-1 flex-col"
					>
						<OnboardingWizard step={onboarding.step} />
					</motion.div>
				) : screen === "update" ? (
					<motion.div
						key="update"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1, transition: { duration: 0.22, ease: easeOut } }}
						exit={{ opacity: 0, transition: { duration: 0.18, ease: easeInOut } }}
						className="flex min-h-0 flex-1 flex-col"
					>
						<UpdateGate />
					</motion.div>
				) : (
					<motion.div
						key="shell"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1, transition: { duration: 0.22, ease: easeOut } }}
						className="flex min-h-0 flex-1 flex-col"
					>
						<AppShell />
					</motion.div>
				)}
			</AnimatePresence>
			{screen === "shell" && <WinterSnow />}
			<QuitDialog />
		</div>
	);
}
