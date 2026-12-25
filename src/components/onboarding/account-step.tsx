import {
	Check,
	CircleAlert,
	ExternalLink,
	LoaderCircle,
	LogIn,
	OctagonX,
	Plus,
	RotateCw,
	User,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import offlineSprite from "@/assets/pixel/sprite-offline.png";
import microsoftSprite from "@/assets/pixel/sprite-microsoft.png";
import { AccountAvatar } from "@/components/accounts/account-avatar";
import { ErrorDetails } from "@/components/error-details";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { useMicrosoftLogin } from "@/hooks/use-microsoft-login";
import { NICK_MAX, type useOfflineNick } from "@/hooks/use-offline-nick";
import { external, type Account } from "@/lib/api";
import type { AppError } from "@/lib/errors";
import { LOGIN_ERROR_LINKS, loginErrorText } from "@/lib/microsoft-login";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

type AccountStepProps = {
	accounts: Account[];
	/** Плитки входа вместо списка добавленных. */
	adding: boolean;
	onAddMore: () => void;
	login: ReturnType<typeof useMicrosoftLogin>;
	loginError: AppError | null;
	onSignIn: () => void;
	nick: ReturnType<typeof useOfflineNick>;
	/** Enter в поле ника. */
	onSubmit: () => void;
};

export function AccountStep(props: AccountStepProps) {
	return props.adding ? <Methods {...props} /> : <Added {...props} />;
}

function Added({ accounts, onAddMore }: AccountStepProps) {
	const { t } = useTranslation();
	const listRef = useRef<HTMLUListElement>(null);
	const count = accounts.length;
	useEffect(() => {
		listRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
	}, [count]);
	return (
		<div>
			{/* Три строки, дальше прокрутка. */}
			<ul ref={listRef} className="-m-1 flex max-h-[244px] flex-col gap-2 overflow-y-auto p-1">
				{accounts.map((account, index) => (
					<li
						key={account.id}
						className={cn(
							"flex h-18 shrink-0 items-center gap-3.5 rounded-xl px-4",
							index === accounts.length - 1
								? "bg-primary-soft outline-2 outline-primary"
								: "bg-control",
						)}
					>
						<AccountAvatar account={account} size={40} showStatus={false} />
						<span className="min-w-0 flex-1">
							<span className="block truncate text-sm/5 font-semibold">{account.username}</span>
							<span className="block text-[13px]/[18px] text-muted-foreground">
								{t(`onboarding.account.${account.kind}`)}
							</span>
						</span>
						<Check className="shrink-0 text-primary-text" />
					</li>
				))}
			</ul>
			<Button variant="ghost" className="mt-3 px-3" onClick={onAddMore}>
				<Plus />
				{t("onboarding.account.more")}
			</Button>
		</div>
	);
}

function Methods({ login, loginError, onSignIn, nick, onSubmit }: AccountStepProps) {
	const { t } = useTranslation();
	const invalid = Boolean(nick.errorMessage);
	return (
		<div className="grid min-h-[min(100%,352px)] grid-cols-2 gap-3 min-[1600px]:min-h-[min(100%,520px)]">
			<Method
				sprite={microsoftSprite}
				title={t("onboarding.account.microsoft")}
				lines={[
					t("onboarding.account.msOwned"),
					t("onboarding.account.msSkin"),
					t("onboarding.account.msServers"),
				]}
				selected={login.active}
				inactive={nick.busy}
				crowded={loginError !== null && !login.active}
			>
				<MicrosoftControl login={login} error={loginError} onSignIn={onSignIn} />
			</Method>
			<Method
				sprite={offlineSprite}
				title={t("onboarding.account.offline")}
				lines={[
					t("onboarding.account.offFree"),
					t("onboarding.account.offSingle"),
					t("onboarding.account.offServers"),
				]}
				selected={nick.value !== "" && !login.active}
				inactive={login.active}
			>
				<Input
					data-autofocus
					value={nick.value}
					maxLength={NICK_MAX}
					spellCheck={false}
					autoComplete="off"
					autoCapitalize="off"
					placeholder={t("onboarding.account.placeholder")}
					aria-label={t("onboarding.account.placeholder")}
					aria-invalid={invalid || undefined}
					aria-describedby="onboarding-nick-error"
					readOnly={nick.busy}
					start={<User aria-hidden className="ml-3 shrink-0 text-muted-foreground" />}
					inputClassName="pl-2.5"
					className="h-9 min-[1600px]:h-11"
					onChange={(e) => nick.change(e.target.value)}
					onPaste={nick.paste}
					onBlur={nick.blur}
					onKeyDown={(e) => {
						if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
						e.preventDefault();
						onSubmit();
					}}
				/>
				<p
					id="onboarding-nick-error"
					role="status"
					className={cn(
						"flex items-start gap-1.5 text-[13px]/[18px] text-destructive",
						invalid && "mt-2",
					)}
				>
					{invalid && <CircleAlert className="mt-px shrink-0" />}
					{nick.errorMessage}
				</p>
			</Method>
		</div>
	);
}

function Method({
	sprite,
	title,
	lines,
	selected,
	inactive,
	crowded,
	children,
}: {
	sprite: string;
	title: string;
	lines: string[];
	selected: boolean;
	inactive: boolean;
	/** Внизу ошибка с кнопками: в низком окне они важнее списка преимуществ. */
	crowded?: boolean;
	children: ReactNode;
}) {
	return (
		<section
			inert={inactive || undefined}
			className={cn(
				"flex min-w-0 flex-col rounded-xl p-5 transition-[background-color,opacity] duration-(--duration-fast) min-[1100px]:p-6 min-[1600px]:p-8",
				selected ? "bg-primary-soft outline-2 outline-primary" : "bg-control",
				inactive && "opacity-45",
			)}
		>
			{/* Только целый масштаб: 16 × 4 и 16 × 8. */}
			<img
				src={sprite}
				alt=""
				draggable={false}
				className="size-16 max-w-none shrink-0 [image-rendering:pixelated] min-[1600px]:size-32"
			/>
			<h2 className="mt-3 text-base/[22px] font-semibold min-[1600px]:mt-5 min-[1600px]:text-[22px]/7 min-[1600px]:tracking-[-0.015em]">
				{title}
			</h2>
			<ul
				className={cn(
					"mt-2 flex flex-col gap-2 text-sm/5 min-[1600px]:mt-3 min-[1600px]:gap-2.5 min-[1600px]:text-base/6",
					crowded &&
						"[@media(max-height:700px)]:hidden [@media(min-width:1600px)_and_(max-height:880px)]:hidden",
				)}
			>
				{lines.map((line) => (
					<li key={line} className="flex items-center gap-2.5">
						<Check className="shrink-0 text-muted-foreground" />
						{line}
					</li>
				))}
			</ul>
			<div className="mt-auto pt-4">{children}</div>
		</section>
	);
}

/** «Войти» и «Отменить» — одна кнопка: двойной щелчок не должен сразу отменять вход. */
const DOUBLE_CLICK = 500;

function MicrosoftControl({
	login,
	error,
	onSignIn,
}: {
	login: AccountStepProps["login"];
	error: AppError | null;
	onSignIn: () => void;
}) {
	const { t } = useTranslation();
	const { active, cancelling, step } = login;
	const shown = active ? null : error;
	const link = shown && LOGIN_ERROR_LINKS[shown.code];
	const waiting = step === "waiting_browser" && !cancelling;
	const pressedAt = useRef(-DOUBLE_CLICK);
	const size = "h-9 w-full min-[1600px]:h-11 min-[1600px]:text-[15px]";
	return (
		<>
			<div aria-live="polite">
				{active && (
					<div className="mb-3.5 flex items-center gap-3">
						<LoaderCircle className="shrink-0 animate-spin" />
						<div className="min-w-0">
							<p className="text-sm/5 font-medium">
								{cancelling
									? t("onboarding.account.cancelling")
									: waiting
										? t("onboarding.account.waiting")
										: t(`accounts.microsoft.step.${step}`)}
							</p>
							{waiting && (
								<p className="text-[13px]/[18px] text-muted-foreground">
									{t("onboarding.account.behind")}
								</p>
							)}
						</div>
					</div>
				)}
				{shown && (
					<div className="mb-3">
						<p className="flex items-center gap-2 text-sm/5 font-semibold text-destructive">
							<OctagonX className="shrink-0" />
							{t("accounts.microsoft.error.title")}
						</p>
						<p className="mt-1 text-[13px]/[18px] text-muted-foreground">
							{loginErrorText(shown)}
						</p>
						{shown.details && <ErrorDetails details={shown.details} className="mt-1" />}
					</div>
				)}
			</div>
			{link && (
				<Button
					variant="outline"
					className={cn(size, "mb-2")}
					onClick={() =>
						void external.open(link.url).catch(() => toast.error(t("common.openLinkFailed")))
					}
				>
					{t(`accounts.microsoft.error.${link.label}`)}
					<ExternalLink />
				</Button>
			)}
			{/* Кнопка одна на все состояния: фокус с неё не пропадает. */}
			<Button
				variant="outline"
				className={size}
				aria-disabled={cancelling || undefined}
				onClick={() => {
					if (cancelling || performance.now() - pressedAt.current < DOUBLE_CLICK) return;
					pressedAt.current = performance.now();
					if (active) login.cancel();
					else onSignIn();
				}}
			>
				{active ? null : shown ? <RotateCw /> : <LogIn />}
				{active
					? t("onboarding.account.cancel")
					: shown
						? t("onboarding.account.signInAgain")
						: t("onboarding.account.signIn")}
			</Button>
		</>
	);
}
