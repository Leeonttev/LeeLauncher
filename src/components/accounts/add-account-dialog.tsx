import { ArrowLeft, ChevronRight, User } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MicrosoftError, MicrosoftProgress, MicrosoftSuccess } from "@/components/accounts/microsoft-screens";
import { MicrosoftLogo } from "@/components/accounts/microsoft-logo";
import { OfflineForm } from "@/components/accounts/offline-form";
import { PixelBanner, type PixelEffect } from "@/components/accounts/pixel/pixel-banner";
import { ScreenHeader } from "@/components/accounts/screen-header";
import { AutoHeight } from "@/components/auto-height";
import { Dialog, DialogCloseButton, DialogContent } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMicrosoftLogin } from "@/hooks/use-microsoft-login";
import {
	applyAddedAccount,
	closeAddAccountDialog,
	getAccountDialogs,
	restoreDialogFocus,
	useAccountDialogs,
} from "@/lib/accounts";
import type { Account } from "@/lib/api";
import type { AppError } from "@/lib/errors";
import { cn } from "@/lib/utils";

type Screen =
	| { name: "choose" }
	| { name: "offline" }
	| { name: "microsoft" }
	| { name: "success"; account: Account; refreshed: boolean }
	| { name: "error"; error: AppError };

const easeOut = [0.22, 1, 0.36, 1] as const;

const screenVariants = {
	enter: { opacity: 0 },
	center: { opacity: 1, transition: { duration: 0.18, ease: easeOut } },
	exit: { opacity: 0, transition: { duration: 0.12, ease: easeOut } },
};

export function AddAccountDialog() {
	const { add } = useAccountDialogs();
	return (
		<AddAccountFlow
			key={add.session}
			open={add.open}
			relogin={add.mode === "relogin" ? add.account : null}
			microsoft={add.mode === "microsoft"}
		/>
	);
}

function AddAccountFlow({
	open,
	relogin,
	microsoft,
}: {
	open: boolean;
	relogin: Account | null;
	microsoft: boolean;
}) {
	const [screen, setScreen] = useState<Screen>(
		relogin || microsoft ? { name: "microsoft" } : { name: "choose" },
	);
	/** Шаг, который на экране сейчас: кнопки уходящего шага ещё нажимаются, но действовать не должны. */
	const currentRef = useRef(screen.name);
	const [offlineBusy, setOfflineBusy] = useState(false);
	const contentRef = useRef<HTMLDivElement>(null);
	/** Отмену запросили крестиком или Esc: после `cancelled` закрыть диалог. */
	const closeAfterCancelRef = useRef(false);

	const go = (next: Screen) => {
		currentRef.current = next.name;
		setScreen(next);
	};

	const login = useMicrosoftLogin({
		onSuccess: (account, known) =>
			go({ name: "success", account, refreshed: relogin ? account.id === relogin.id : known }),
		onCancelled: () => {
			if (closeAfterCancelRef.current || relogin) closeAddAccountDialog();
			else go({ name: "choose" });
		},
		onError: (error) => go({ name: "error", error }),
		// Новое открытие с «Войти снова» само отменит прошлый вход в ядре.
		replaced: () => {
			const next = getAccountDialogs().add;
			return next.open && next.mode !== "add";
		},
	});
	const { cancelling } = login;

	const startLogin = () => {
		if (currentRef.current === "microsoft") return;
		closeAfterCancelRef.current = false;
		go({ name: "microsoft" });
		void login.start();
	};

	const { start } = login;
	useEffect(() => {
		if (relogin || microsoft) void start();
	}, [relogin, microsoft, start]);

	const requestClose = () => {
		if (screen.name === "microsoft") {
			closeAfterCancelRef.current = true;
			login.cancel();
			return;
		}
		closeAddAccountDialog();
	};

	const backFromError = () => {
		if (currentRef.current !== "error") return;
		if (relogin) closeAddAccountDialog();
		else go({ name: "choose" });
	};

	const goBack = () => {
		if (currentRef.current === "microsoft") login.cancel();
		else go({ name: "choose" });
	};

	let body: ReactNode;
	let effect: PixelEffect | null = null;
	let showBack = false;
	let backDisabled = false;
	switch (screen.name) {
		case "choose":
			body = (
				<ChooseMethod
					onMicrosoft={startLogin}
					onOffline={() => {
						if (currentRef.current !== "choose") return;
						setOfflineBusy(false);
						go({ name: "offline" });
					}}
				/>
			);
			break;
		case "offline":
			showBack = true;
			backDisabled = offlineBusy;
			body = (
				<OfflineForm
					onBusyChange={setOfflineBusy}
					onCancel={closeAddAccountDialog}
					onAdded={(account) => {
						applyAddedAccount(account);
						closeAddAccountDialog();
					}}
				/>
			);
			break;
		case "microsoft":
			showBack = !relogin;
			backDisabled = cancelling;
			body = (
				<MicrosoftProgress
					step={login.step}
					cancelling={cancelling}
					relogin={relogin}
					onCancel={login.cancel}
				/>
			);
			break;
		case "success":
			effect = "sparkles";
			body = (
				<MicrosoftSuccess
					account={screen.account}
					refreshed={screen.refreshed}
					containerRef={contentRef}
					onDone={closeAddAccountDialog}
				/>
			);
			break;
		case "error":
			effect = "storm";
			body = <MicrosoftError error={screen.error} onBack={backFromError} onRetry={startLogin} />;
			break;
	}

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) requestClose();
			}}
		>
			{/* Ровно 440: сцена 110×42 при ×4 входит целиком. */}
			<DialogContent
				ref={contentRef}
				size={440}
				showCloseButton={false}
				zoom={false}
				className="gap-0 overflow-clip p-0"
				onCloseAutoFocus={restoreDialogFocus}
			>
				<PixelBanner sprite={screen.name} effect={effect} />
				<AnimatePresence initial={false}>
					{showBack && (
						<motion.div
							key="back"
							className="absolute top-4 left-4"
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							exit={{ opacity: 0 }}
							transition={{ duration: 0.12, ease: easeOut }}
						>
							<BackButton disabled={backDisabled} onClick={goBack} />
						</motion.div>
					)}
				</AnimatePresence>
				<div className="min-h-0 overflow-y-auto">
					<AutoHeight className="px-6 pt-5 pb-6">
						<AnimatePresence mode="wait" initial={false}>
							<motion.div
								key={screen.name}
								variants={screenVariants}
								initial="enter"
								animate="center"
								exit="exit"
							>
								{body}
							</motion.div>
						</AnimatePresence>
					</AutoHeight>
				</div>
				<DialogCloseButton className={cn(overBanner, "top-4 right-4")} />
			</DialogContent>
		</Dialog>
	);
}

/** Кнопки поверх сцены: подложка непрозрачная, иначе значок теряется на рисунке. */
const overBanner = "bg-dialog text-foreground hover:bg-control";

function BackButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
	const { t } = useTranslation();
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					className={cn(
						"inline-flex size-7 items-center justify-center rounded-md transition-[background-color,scale] duration-(--duration-fast) active:scale-[0.98] aria-disabled:text-muted-foreground",
						overBanner,
					)}
					aria-label={t("common.back")}
					aria-disabled={disabled || undefined}
					onClick={() => {
						if (!disabled) onClick();
					}}
				>
					<ArrowLeft />
				</button>
			</TooltipTrigger>
			<TooltipContent>{t("common.back")}</TooltipContent>
		</Tooltip>
	);
}

function ChooseMethod({ onMicrosoft, onOffline }: { onMicrosoft: () => void; onOffline: () => void }) {
	const { t } = useTranslation();
	return (
		<div className="flex flex-col gap-4">
			<ScreenHeader title={t("accounts.add.title")} description={t("accounts.add.description")} quiet />
			<div className="flex flex-col gap-2">
				<MethodButton
					autoFocus
					icon={<MicrosoftLogo className="size-[18px]" />}
					title={t("accounts.add.microsoft.title")}
					description={t("accounts.add.microsoft.description")}
					onClick={onMicrosoft}
				/>
				<MethodButton
					icon={<User />}
					title={t("accounts.add.offline.title")}
					description={t("accounts.add.offline.description")}
					onClick={onOffline}
				/>
			</div>
		</div>
	);
}

function MethodButton({
	icon,
	title,
	description,
	autoFocus,
	onClick,
}: {
	icon: ReactNode;
	title: string;
	description: string;
	autoFocus?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			autoFocus={autoFocus}
			onClick={onClick}
			className="flex w-full items-center gap-3 rounded-lg bg-control p-3 text-left transition-[background-color,scale] duration-(--duration-fast) ease-out hover:bg-control-hover active:scale-[0.98] active:bg-control-press"
		>
			<span className="flex w-6 shrink-0 justify-center [&_svg]:size-[18px]">{icon}</span>
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="text-sm/5 font-medium">{title}</span>
				<span className="text-[13px]/[18px] text-muted-foreground">{description}</span>
			</span>
			<ChevronRight className="shrink-0 text-muted-foreground" />
		</button>
	);
}
