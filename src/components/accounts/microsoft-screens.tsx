import { Check, ChevronRight, ExternalLink, LoaderCircle } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { ScreenHeader } from "@/components/accounts/screen-header";
import { Button } from "@/components/ui/button";
import { CancelButton, LogBox, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { external, LOGIN_STEPS, type Account, type LoginStep } from "@/lib/api";
import type { AppError } from "@/lib/errors";
import { LOGIN_ERROR_LINKS, loginErrorText } from "@/lib/microsoft-login";
import { cn } from "@/lib/utils";

/** Через столько без ответа подсказываем, где искать окно входа. */
const BEHIND_HINT_MS = 5000;

export function MicrosoftProgress({
	step,
	cancelling,
	relogin,
	onCancel,
}: {
	step: LoginStep;
	cancelling: boolean;
	relogin: Account | null;
	onCancel: () => void;
}) {
	const { t } = useTranslation();
	const current = LOGIN_STEPS.indexOf(step);
	const [slow, setSlow] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setSlow(true), BEHIND_HINT_MS);
		return () => clearTimeout(timer);
	}, []);
	return (
		<div className="flex flex-col gap-5">
			<ScreenHeader
				title={relogin ? t("accounts.relogin.title") : t("accounts.microsoft.title")}
				description={
					relogin
						? t("accounts.relogin.description", { username: relogin.username })
						: t("accounts.microsoft.description")
				}
			/>
			<ol aria-live="polite" className="flex flex-col gap-3">
				{LOGIN_STEPS.map((item, index) => {
					const state = index < current ? "done" : index === current ? "current" : "next";
					return (
						<li
							key={item}
							aria-current={state === "current" ? "step" : undefined}
							className={cn(
								"flex items-start gap-3 text-sm/5",
								state === "next" && "text-muted-foreground",
							)}
						>
							<StepIcon state={state} />
							{t(`accounts.microsoft.step.${item}`)}
						</li>
					);
				})}
			</ol>
			{slow && step === "waiting_browser" && (
				<Note role="status">{t("accounts.microsoft.behindHint")}</Note>
			)}
			<DialogFooter>
				<MainButton autoFocus variant="secondary" busy={cancelling} onClick={onCancel}>
					{t("common.cancel")}
				</MainButton>
			</DialogFooter>
		</div>
	);
}

function StepIcon({ state }: { state: "done" | "current" | "next" }) {
	if (state === "done") {
		return (
			<motion.span
				initial={{ opacity: 0 }}
				animate={{ opacity: 1 }}
				transition={{ duration: 0.15 }}
				className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground"
			>
				<Check className="size-3.5" strokeWidth={2.5} />
			</motion.span>
		);
	}
	if (state === "current") {
		return (
			<span className="flex size-5 shrink-0 items-center justify-center">
				<LoaderCircle className="animate-spin text-primary-text" />
			</span>
		);
	}
	return <span className="size-5 shrink-0 rounded-sm bg-control-hover" />;
}

const AUTO_CLOSE_MS = 1500;
const TICK_MS = 100;

export function MicrosoftSuccess({
	account,
	refreshed,
	containerRef,
	onDone,
}: {
	account: Account;
	refreshed: boolean;
	/** Пока курсор над диалогом или им пользуются с клавиатуры, автозакрытие на паузе. */
	containerRef: RefObject<HTMLElement | null>;
	onDone: () => void;
}) {
	const { t } = useTranslation();
	const onDoneRef = useRef(onDone);
	useEffect(() => {
		onDoneRef.current = onDone;
	});

	useEffect(() => {
		const container = containerRef.current;
		let keyboard = false;
		const onKey = () => (keyboard = true);
		container?.addEventListener("keydown", onKey);
		let elapsed = 0;
		const timer = setInterval(() => {
			if (keyboard || container?.matches(":hover")) return;
			elapsed += TICK_MS;
			if (elapsed >= AUTO_CLOSE_MS) {
				clearInterval(timer);
				onDoneRef.current();
			}
		}, TICK_MS);
		return () => {
			clearInterval(timer);
			container?.removeEventListener("keydown", onKey);
		};
	}, [containerRef]);

	return (
		<div className="flex flex-col gap-5">
			<div className="flex min-w-0 items-center gap-3">
				<AccountAvatar account={account} size={40} surface="dialog" />
				<div className="min-w-0">
					<DialogTitle className="truncate">{account.username}</DialogTitle>
					<DialogDescription className="text-[13px]/[18px]">
						{`${t("accounts.kind.microsoft")} · ${
							refreshed
								? t("accounts.microsoft.success.refreshed")
								: t("accounts.microsoft.success.added")
						}`}
					</DialogDescription>
				</div>
			</div>
			<DialogFooter>
				<Button autoFocus type="button" variant="secondary" onClick={onDone}>
					{t("common.done")}
				</Button>
			</DialogFooter>
		</div>
	);
}

export function MicrosoftError({
	error,
	onBack,
	onRetry,
}: {
	error: AppError;
	onBack: () => void;
	onRetry: () => void;
}) {
	const { t } = useTranslation();
	const detailsId = useId();
	const [open, setOpen] = useState(false);
	const link = LOGIN_ERROR_LINKS[error.code];
	return (
		<div className="flex flex-col gap-5">
			<ScreenHeader title={t("accounts.microsoft.error.title")} description={loginErrorText(error)} />
			{(link || error.details) && (
				<div className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center gap-2">
						{link && (
							<Button
								type="button"
								variant="secondary"
								size="sm"
								onClick={() =>
									void external
										.open(link.url)
										.catch(() => toast.error(t("common.openLinkFailed")))
								}
							>
								<ExternalLink />
								{t(`accounts.microsoft.error.${link.label}`)}
							</Button>
						)}
						{error.details && (
							<QuietButton
								aria-expanded={open}
								aria-controls={open ? detailsId : undefined}
								className={cn(!link && "-ml-2")}
								onClick={() => setOpen((value) => !value)}
							>
								<ChevronRight
									className={cn(
										"transition-transform duration-(--duration-fast)",
										open && "rotate-90",
									)}
								/>
								{t("common.details")}
							</QuietButton>
						)}
					</div>
					{open && error.details && (
						<div id={detailsId}>
							<LogBox
								title={t("common.detailsTitle")}
								copy={error.details}
								className="max-h-32"
							>
								{error.details}
							</LogBox>
						</div>
					)}
				</div>
			)}
			<DialogFooter>
				<CancelButton onClick={onBack}>{t("common.back")}</CancelButton>
				<MainButton autoFocus onClick={onRetry}>
					{t("common.tryAgain")}
				</MainButton>
			</DialogFooter>
		</div>
	);
}
