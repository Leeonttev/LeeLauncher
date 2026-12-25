import { Download, FolderOpen, LoaderCircle, Play, RotateCcw, Square, StepForward, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShownGameAccounts } from "@/components/instances/instance-text";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccounts } from "@/lib/accounts";
import type { Instance } from "@/lib/api";
import { isPendingLost, isVersionMismatch } from "@/lib/errors";
import {
	canPlayAgain,
	chooseArchive,
	cancelInstall,
	copiesOf,
	copyStarting,
	installInstance,
	launchInstance,
	openInstanceDialog,
	statusOf,
	unfinishedWork,
	useInstances,
} from "@/lib/instances";
import { cn } from "@/lib/utils";

/**
 * `card` и `card-sm` — Главная, 44 и 36 px, во всю ширину своего места.
 * `side` и `side-sm` — страница сборки: остановка там отдельно, поэтому рядом с «Играть ещё» её нет.
 * `row` и `row-sm` — строка списка, 36 и 32 px. В списках кнопки нейтральные.
 */
export type PlayButtonSize = "row" | "row-sm" | "card" | "card-sm" | "side" | "side-sm";

const stopHover = "hover:bg-destructive-soft active:bg-destructive-soft hover:text-destructive";

/** Своя кнопка, не вариант `Button`: тёмная подложка с размытием читается и на снегу, и на песке. */
export const onCoverButton =
	"relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-cover-scrim/60 text-sm font-medium whitespace-nowrap text-on-cover backdrop-blur-md transition-[color,background-color,scale] duration-(--duration-fast) ease-out hover:bg-cover-scrim/75 active:scale-[0.98] [&_svg]:pointer-events-none [&_svg]:shrink-0";

export function PlayButton({
	instance,
	size,
	className,
}: {
	instance: Instance;
	size: PlayButtonSize;
	className?: string;
}) {
	const { t } = useTranslation();
	const store = useInstances();
	const accounts = useAccounts();
	const status = statusOf(instance, store);
	const noAccount =
		accounts.status !== "idle" && accounts.status !== "loading" && !accounts.accounts.length;
	// Сборка идёт, а свободный аккаунт есть: главная кнопка — «Играть ещё», остановка — значком рядом.
	const again = status === "running" && canPlayAgain(instance.id, accounts, store);
	const waiting = again && copyStarting(instance.id, store);
	const stateKey = status === "queued" ? "installing" : again ? "again" : status;
	const containerRef = useRef<HTMLDivElement>(null);
	const cancelling = Boolean(store.cancelling[instance.id]);
	const name = instance.name;
	const copies = copiesOf(instance.id, store).length;
	const gameAccounts = useShownGameAccounts(instance.id, store);
	const stopLabel =
		copies > 1
			? t("instances.card.aria.stopMany", { name, count: copies })
			: gameAccounts.length === 1
				? t("instances.card.aria.stopAs", { name, nick: gameAccounts[0].username })
				: t("instances.card.aria.stop", { name });
	// Кнопка пересоздаётся при смене состояния: переносим фокус на новую, иначе он уйдёт на body.
	useLayoutEffect(() => {
		const container = containerRef.current;
		if (!container?.contains(document.activeElement)) return;
		const next = container.querySelector<HTMLElement>(
			`[data-play-state="${stateKey}"] button:not([disabled])`,
		);
		if (next && !next.contains(document.activeElement)) next.focus({ preventScroll: true });
	}, [stateKey]);

	const launch = (e: MouseEvent<HTMLButtonElement>) => void launchInstance(instance.id, e.currentTarget);
	const install = () => void installInstance(instance.id);
	const unfinished = unfinishedWork(instance) !== null;
	const error = store.installErrors[instance.id];
	/** «Продолжить» ответило бы той же ошибкой: выход — в блоке ниже. */
	const stuck = Boolean(unfinished && error && (isPendingLost(error) || isVersionMismatch(error)));
	const retryLabel = unfinished
		? t("instances.card.aria.continue", { name })
		: t("instances.card.aria.retry", { name });
	const retryContent = (
		<>
			{unfinished ? <StepForward /> : <RotateCcw />}
			{unfinished ? t("instance.continue") : t("common.retry")}
		</>
	);
	const cancel = () => {
		if (!cancelling) void cancelInstall(instance.id);
	};
	const stop = (e: MouseEvent<HTMLButtonElement>) =>
		openInstanceDialog("stop", instance.id, { returnFocus: e.currentTarget });
	const playAgain = (e: MouseEvent<HTMLButtonElement>) => {
		if (!waiting) void launchInstance(instance.id, e.currentTarget);
	};
	const againLabel = t("instances.card.aria.playAgain", { name });

	/** Пока другая копия запускается — кнопка с фокусом и подсказкой, но без действия. */
	const withWaitHint = (button: ReactNode) => (
		<Tooltip open={waiting ? undefined : false}>
			<TooltipTrigger asChild>{button}</TooltipTrigger>
			<TooltipContent>{t("launchPick.waitFirst")}</TooltipContent>
		</Tooltip>
	);

	const stopIcon = (button: ReactNode) => (
		<Tooltip>
			<TooltipTrigger asChild>{button}</TooltipTrigger>
			<TooltipContent>{stopLabel}</TooltipContent>
		</Tooltip>
	);

	const withAccountHint = (button: ReactNode) =>
		noAccount ? (
			<Tooltip>
				<TooltipTrigger asChild>{button}</TooltipTrigger>
				<TooltipContent>{t("instance.needAccount")}</TooltipContent>
			</Tooltip>
		) : (
			button
		);

	const content = plainContent();
	if (content === null) return null;

	function plainContent(): ReactNode {
		const row = size === "row" || size === "row-sm";
		const base = {
			row: "h-9 gap-1.5 px-2.5",
			"row-sm": "h-8 gap-1.5 px-2.5",
			"card-sm": "h-9 w-full px-2.5",
			card: "h-11 w-full px-4 text-[15px]",
			side: "h-11 w-full px-3 text-[15px]",
			"side-sm": "h-9 w-full px-2",
		}[size];
		const square = {
			row: "h-9 w-8",
			"row-sm": "size-8",
			"card-sm": "size-9",
			card: "size-11",
			side: "",
			"side-sm": "",
		}[size];
		const side = size === "side" || size === "side-sm";
		// Без аккаунта главная кнопка экрана — «Добавить аккаунт».
		const variant = row || noAccount ? "secondary" : "default";
		switch (status) {
			case "installed":
				return withAccountHint(
					<Button
						className={base}
						variant={variant}
						aria-label={row ? t("instances.card.aria.play", { name }) : undefined}
						onClick={launch}
					>
						<Play fill="currentColor" />
						{t("instance.play")}
					</Button>,
				);
			case "not_installed":
				return (
					<Button
						className={base}
						variant={variant}
						aria-label={row ? t("instances.card.aria.install", { name }) : undefined}
						onClick={install}
					>
						<Download />
						{t("instance.install")}
					</Button>
				);
			case "install_failed":
				if (store.archives[instance.id])
					return (
						<Button
							className={base}
							variant={variant}
							onClick={() => void chooseArchive(instance.id)}
						>
							{size !== "side-sm" && <FolderOpen />}
							<span className="truncate">{t("install.archive.choose")}</span>
						</Button>
					);
				return (
					<Button
						className={base}
						variant={variant}
						aria-label={row ? retryLabel : undefined}
						aria-disabled={(side && stuck) || undefined}
						onClick={() => {
							if (!side || !stuck) install();
						}}
					>
						{retryContent}
					</Button>
				);
			case "queued":
			case "installing":
				return (
					<Button
						variant="secondary"
						aria-label={t("instances.card.aria.cancel", { name })}
						aria-disabled={cancelling || undefined}
						className={cn(base, "aria-disabled:pointer-events-none aria-disabled:opacity-45")}
						onClick={cancel}
					>
						{cancelling ? <LoaderCircle className="animate-spin" /> : <X />}
						{t("instance.cancel")}
					</Button>
				);
			case "launching":
				return (
					<Button className={cn(base, "pointer-events-none")} variant="secondary" aria-disabled>
						<LoaderCircle className="animate-spin" />
						{t("instance.launching")}
					</Button>
				);
			case "running":
				if (again)
					return (
						<span className={"flex items-center gap-1"}>
							{withWaitHint(
								<Button
									className={cn(
										base,
										!row && "min-w-0 flex-1",
										"aria-disabled:cursor-default aria-disabled:opacity-45 aria-disabled:active:scale-100",
										!row &&
											"aria-disabled:hover:bg-primary aria-disabled:active:bg-primary",
									)}
									variant={variant}
									aria-label={row ? againLabel : undefined}
									aria-disabled={waiting || undefined}
									onClick={playAgain}
								>
									<Play fill="currentColor" />
									{t("instance.playAgain")}
								</Button>,
							)}
							{!side &&
								stopIcon(
									<Button
										variant="secondary"
										size="icon"
										className={cn("shrink-0", square, stopHover)}
										aria-label={stopLabel}
										onClick={stop}
									>
										<Square />
									</Button>,
								)}
						</span>
					);
				return (
					<Button
						className={cn(base, stopHover)}
						variant="secondary"
						aria-label={row || gameAccounts.length || copies > 1 ? stopLabel : t("instance.stop")}
						onClick={stop}
					>
						<Square />
						{row ? t("instance.stopShort") : t("instance.stop")}
					</Button>
				);
		}
	}

	return (
		<div
			ref={containerRef}
			className={cn(
				"relative z-10",
				size === "row" || size === "row-sm" ? "shrink-0" : "min-w-0 flex-1",
				className,
			)}
		>
			<AnimatePresence mode="popLayout" initial={false}>
				<motion.div
					key={stateKey}
					data-play-state={stateKey}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.12 }}
				>
					{content}
				</motion.div>
			</AnimatePresence>
		</div>
	);
}
