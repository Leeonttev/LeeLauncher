import {
	ArrowLeft,
	Blocks,
	Check,
	Download,
	LoaderCircle,
	Palette,
	Users,
	type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CoverEditorDialog } from "@/components/instances/cover-editor-dialog";
import { InstallModpackDialog } from "@/components/modpacks/install-modpack-dialog";
import { AccountStep } from "@/components/onboarding/account-step";
import { InstanceStep } from "@/components/onboarding/instance-step";
import { LookStep } from "@/components/onboarding/look-step";
import { Button } from "@/components/ui/button";
import { useMicrosoftLogin } from "@/hooks/use-microsoft-login";
import { useOfflineNick } from "@/hooks/use-offline-nick";
import { useStarterInstances } from "@/hooks/use-starter-instances";
import { useStepBack } from "@/hooks/use-step-back";
import { applyAddedAccount, initAccounts, useAccounts } from "@/lib/accounts";
import { useAppearance } from "@/lib/appearance";
import { initCatalogSources, openModpackCatalog } from "@/lib/catalog";
import { initDownloads } from "@/lib/downloads";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { LANGUAGE_INFO, useLanguage } from "@/lib/i18n";
import { createInstance, getInstances, initInstances, uniqueName } from "@/lib/instances";
import { LOADER_NAMES } from "@/lib/loaders";
import { openInstallModpack, useModpackDialogs } from "@/lib/modpacks";
import { finishOnboarding, setOnboardingStep, type OnboardingStep } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

const STEPS: Array<{ step: OnboardingStep; key: "look" | "account" | "instance"; icon: LucideIcon }> = [
	{ step: 1, key: "look", icon: Palette },
	{ step: 2, key: "account", icon: Users },
	{ step: 3, key: "instance", icon: Blocks },
];

const TITLES = {
	1: "onboarding.step.look",
	2: "onboarding.account.title",
	3: "onboarding.instance.title",
} as const;

const MAIN_ID = "onboarding-main";
/** Второй щелчок двойного приходится уже на новый шаг: столько после смены шага он не считается. */
const SETTLE = 450;

function focusMain() {
	document.getElementById(MAIN_ID)?.focus();
}

export function OnboardingWizard({ step }: { step: OnboardingStep }) {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const { accounts } = useAccounts();
	const contentRef = useRef<HTMLDivElement>(null);

	const [addMore, setAddMore] = useState(false);
	const [loginError, setLoginError] = useState<AppError | null>(null);
	const nick = useOfflineNick();
	const starter = useStarterInstances();
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<AppError | null>(null);

	useEffect(() => {
		initAccounts();
		initInstances();
		initDownloads();
		initCatalogSources();
	}, []);

	/** Ушли с шага во время входа: сначала дождаться его конца. */
	const afterLogin = useRef<(() => void) | null>(null);
	const loginEnded = (stay: () => void) => {
		const leave = afterLogin.current;
		afterLogin.current = null;
		if (leave) leave();
		else stay();
	};
	const login = useMicrosoftLogin({
		onSuccess: () =>
			loginEnded(() => {
				setAddMore(false);
				focusMain();
			}),
		onCancelled: () => loginEnded(() => {}),
		onError: (error) => loginEnded(() => setLoginError(error)),
	});

	const busy = nick.busy || creating;
	const leave = (action: () => void) => {
		if (busy) return;
		if (!login.active) {
			action();
			return;
		}
		afterLogin.current = action;
		login.cancel();
	};

	const changedAt = useRef(-SETTLE);
	const settling = () => performance.now() - changedAt.current < SETTLE;

	const goTo = (next: OnboardingStep) => {
		changedAt.current = performance.now();
		setLoginError(null);
		setAddMore(false);
		nick.clear();
		setCreateError(null);
		if (next === 3) {
			if (starter.packs.status === "error") starter.packs.retry();
			if (starter.own.vanillaFailed || starter.own.moddedFailed) starter.own.retry();
		}
		setOnboardingStep(next);
	};
	const back = () => {
		if (step > 1) leave(() => goTo((step - 1) as OnboardingStep));
	};
	const skipAll = () => leave(() => finishOnboarding());
	const skip = () => {
		if (!settling()) leave(() => (step === 2 ? goTo(3) : finishOnboarding()));
	};

	useStepBack(back);

	const loginActive = login.active;
	const cancelLogin = useRef(login.cancel);
	useLayoutEffect(() => {
		cancelLogin.current = login.cancel;
	});
	useEffect(() => {
		if (!loginActive) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			cancelLogin.current();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [loginActive]);

	const adding = accounts.length === 0 || addMore;
	const typed = nick.value !== "";
	const accountReady = typed ? nick.valid : accounts.length > 0;
	const canNext = !busy && !login.active && (step === 1 || (step === 2 ? accountReady : starter.ready));

	const addNick = async () => {
		const account = await nick.submit();
		if (!account) return;
		applyAddedAccount(account);
		goTo(3);
	};

	const install = async () => {
		const { choice, own } = starter;
		if (choice.kind === "pack") {
			const { source, id, title, iconUrl } = choice.hit;
			openInstallModpack(
				{ kind: "catalog", project: { source, id, title, iconUrl } },
				document.getElementById(MAIN_ID),
			);
			return;
		}
		const loader = choice.kind === "vanilla" ? "vanilla" : "fabric";
		const gameVersion = choice.kind === "vanilla" ? own.vanilla : own.modded?.gameVersion;
		if (!gameVersion) return;
		setCreating(true);
		setCreateError(null);
		focusMain();
		try {
			await createInstance({
				name: uniqueName(`${LOADER_NAMES[loader]} ${gameVersion}`, getInstances().instances),
				gameVersion,
				loader: {
					kind: loader,
					version: choice.kind === "vanilla" ? null : (own.modded?.loaderVersion ?? null),
				},
				coverChoice: { mode: "scene", cover: choice.kind === "vanilla" ? "meadow" : "village" },
				group: null,
			});
			finishOnboarding();
		} catch (err) {
			setCreateError(toAppError(err));
			setCreating(false);
		}
	};

	const next = () => {
		if (settling()) return;
		if (step === 2 && typed && !busy && !login.active) {
			void addNick();
			return;
		}
		if (!canNext) return;
		if (step === 1) goTo(2);
		else if (step === 2) goTo(3);
		else void install();
	};

	useModpackInstalled(finishOnboarding);

	useEffect(() => {
		const target = contentRef.current?.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)");
		if (target) target.focus({ preventScroll: true });
		else focusMain();
	}, [step, adding]);

	// Плитка с фокусом стала недоступной: без переноса он пропал бы.
	const { vanillaFailed, moddedFailed } = starter.own;
	useLayoutEffect(() => {
		const focused = document.activeElement;
		if (
			(vanillaFailed || moddedFailed) &&
			(focused === document.body || focused?.matches("[role=radio]:disabled"))
		)
			focusMain();
	}, [vanillaFailed, moddedFailed]);

	const { setChoice } = starter;
	const chooseInstance = useCallback(
		(choice: Parameters<typeof setChoice>[0]) => {
			setChoice(choice);
			setCreateError(null);
		},
		[setChoice],
	);

	return (
		<div className="flex min-h-0 flex-1 items-center justify-center px-page pt-2 pb-page">
			<div className="flex size-full max-h-180 max-w-360 gap-4">
				<section
					aria-labelledby="onboarding-title"
					className="order-2 flex min-w-0 flex-1 flex-col rounded-2xl bg-panel p-5 min-[1100px]:p-6"
					onKeyDownCapture={(event) => {
						// Удержанный Enter прошёл бы все шаги подряд.
						if (event.key !== "Enter" || !event.repeat) return;
						event.preventDefault();
						event.stopPropagation();
					}}
				>
					<h1
						id="onboarding-title"
						aria-live="polite"
						className="shrink-0 text-[26px]/8 font-semibold tracking-[-0.025em]"
					>
						{t(TITLES[step])}
					</h1>
					{/* Запас по краям — под обводку плиток. */}
					<div className="-mx-1 mt-2.5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-1 min-[1100px]:mt-4">
						<motion.div
							key={step}
							ref={contentRef}
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							transition={{ duration: reduceMotion ? 0 : 0.2 }}
							className="flex h-full flex-col *:shrink-0"
							onKeyDown={(event) => {
								if (event.key !== "Enter") return;
								if ((event.target as HTMLElement).getAttribute("role") !== "radio") return;
								event.preventDefault();
								next();
							}}
						>
							{step === 1 ? (
								<LookStep />
							) : step === 2 ? (
								<AccountStep
									accounts={accounts}
									adding={adding}
									onAddMore={() => setAddMore(true)}
									login={login}
									loginError={loginError}
									onSignIn={() => {
										setLoginError(null);
										void login.start();
									}}
									nick={nick}
									onSubmit={next}
								/>
							) : (
								<InstanceStep
									starter={starter}
									onChoice={chooseInstance}
									onCatalog={() => finishOnboarding(openModpackCatalog)}
									creating={creating}
									error={createError && errorText(createError)}
								/>
							)}
						</motion.div>
					</div>
					<div className="mt-4 flex shrink-0 items-center gap-2">
						{step > 1 && (
							<Button
								variant="ghost"
								size="xl"
								className="px-4"
								aria-disabled={busy || undefined}
								onClick={() => !settling() && back()}
							>
								<ArrowLeft />
								{t("onboarding.back")}
							</Button>
						)}
						<span className="flex-1" />
						{(step === 3 || (step === 2 && accounts.length === 0)) && (
							<Button
								variant="ghost"
								size="xl"
								className="px-4"
								aria-disabled={busy || undefined}
								onClick={skip}
							>
								{t("onboarding.skip")}
							</Button>
						)}
						<Button
							id={MAIN_ID}
							size="xl"
							className="min-w-37"
							aria-disabled={!canNext || undefined}
							onClick={next}
						>
							{busy ? <LoaderCircle className="animate-spin" /> : step === 3 && <Download />}
							{nick.busy
								? t("accounts.offline.submitting")
								: creating
									? t("onboarding.instance.creating")
									: step === 3
										? t("onboarding.instance.install")
										: t("onboarding.next")}
						</Button>
					</div>
				</section>

				<StepList
					current={step}
					nicks={accounts.map((a) => a.username)}
					busy={busy}
					onStep={(target) => leave(() => goTo(target))}
					onSkipAll={skipAll}
				/>
			</div>
			<InstallModpackDialog />
			<CoverEditorDialog />
		</div>
	);
}

function StepList({
	current,
	nicks,
	busy,
	onStep,
	onSkipAll,
}: {
	current: OnboardingStep;
	nicks: string[];
	busy: boolean;
	onStep: (step: OnboardingStep) => void;
	onSkipAll: () => void;
}) {
	const { t } = useTranslation();
	const { resolvedLanguage } = useLanguage();
	const { theme } = useAppearance();
	const chosen: Record<OnboardingStep, string | null> = {
		1: `${LANGUAGE_INFO[resolvedLanguage].name} · ${t(`settings.theme.${theme}`).toLocaleLowerCase(resolvedLanguage)}`,
		2: nicks.length ? nicks.join(", ") : null,
		3: null,
	};
	return (
		<nav
			aria-labelledby="onboarding-welcome"
			className="order-1 flex w-51 shrink-0 flex-col overflow-y-auto rounded-2xl bg-panel p-3 min-[1100px]:w-66 min-[1600px]:w-75"
		>
			<h2
				id="onboarding-welcome"
				className="px-2 pt-2 pb-3 text-xl/[26px] font-semibold tracking-[-0.015em]"
			>
				{t("onboarding.welcome")}
			</h2>
			<ol className="flex flex-col gap-0.5">
				{STEPS.map(({ step, key, icon: Icon }) => {
					const passed = step < current;
					const text = passed ? (chosen[step] ?? t("onboarding.step.skipped")) : null;
					const done = passed && chosen[step] !== null;
					return (
						<li key={step}>
							<button
								type="button"
								aria-current={step === current ? "step" : undefined}
								disabled={step > current}
								aria-disabled={(passed && busy) || undefined}
								onClick={() => passed && onStep(step)}
								className={cn(
									"flex h-14 w-full items-center gap-3 rounded-lg px-3 text-left transition-colors duration-(--duration-fast) focus-visible:-outline-offset-2",
									step === current && "cursor-default bg-control",
									passed && "hover:bg-control",
									step > current && "text-muted-foreground",
								)}
							>
								{done ? (
									<Check className="size-[18px] shrink-0 text-primary-text" />
								) : (
									<Icon className="size-[18px] shrink-0" />
								)}
								<span className="min-w-0">
									<span className="block truncate text-sm/5 font-medium">
										{t(`onboarding.step.${key}`)}
									</span>
									{text && (
										<span className="block truncate text-[13px]/[18px] text-muted-foreground">
											{text}
										</span>
									)}
								</span>
							</button>
						</li>
					);
				})}
			</ol>
			<Button
				variant="ghost"
				className="mt-auto w-full shrink-0"
				aria-disabled={busy || undefined}
				onClick={onSkipAll}
			>
				{t("onboarding.skipAll")}
			</Button>
		</nav>
	);
}

/** Окно установки закрылось, и появилась новая сборка — модпак поставили. */
function useModpackInstalled(onInstalled: () => void) {
	const { open } = useModpackDialogs().install;
	const before = useRef<Set<string> | null>(null);
	const callback = useRef(onInstalled);
	useLayoutEffect(() => {
		callback.current = onInstalled;
	});
	useEffect(() => {
		if (open) {
			before.current = new Set(getInstances().instances.map((i) => i.id));
			return;
		}
		const known = before.current;
		before.current = null;
		if (!known || getInstances().instances.every((i) => known.has(i.id))) return;
		// Установка из файла сама открывает страницу сборки: перебиваем после неё.
		const timer = setTimeout(() => callback.current(), 0);
		return () => clearTimeout(timer);
	}, [open]);
}
