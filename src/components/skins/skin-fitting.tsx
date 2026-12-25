import { Check, Footprints, LoaderCircle, LogIn, Pause, RotateCcw, RotateCw, Undo2, X } from "lucide-react";
import { motion } from "motion/react";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Segments } from "@/components/segments";
import { CapeFlat } from "@/components/skins/skin-flat";
import { SkinStage, type SkinStageHandle } from "@/components/skins/skin-stage";
import { isFirstProfileLoad, type SkinsCtx } from "@/components/skins/skins-context";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openReloginDialog } from "@/lib/accounts";
import type { SkinModel } from "@/lib/api";
import { useAppearance } from "@/lib/appearance";
import { errorText } from "@/lib/errors";
import { gamesOfAccount, useInstances } from "@/lib/instances";
import {
	loadProfile,
	revertDraft,
	setDraftCape,
	setDraftModel,
	setSkinWalking,
	skinDisplayName,
	waitTimeText,
	wearDraft,
	type StageView,
} from "@/lib/skins";
import type { SkinsLayout } from "@/lib/skins-layout";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

/** У `SelectItem` не может быть пустого значения. */
const NO_CAPE = "none";
const MAX_FIGURE = 720;

/** Правый блок: что надето или примеряется, фигура, руки, плащ и одна главная кнопка. */
export function SkinFitting({ ctx, layout }: { ctx: SkinsCtx; layout: SkinsLayout }) {
	const { t } = useTranslation();
	const instances = useInstances();
	const { reduceMotion } = useAppearance();
	const { store, account, needsRelogin, view } = ctx;
	const { current, trying } = view;
	const stageRef = useRef<SkinStageHandle>(null);
	const [viewChanged, setViewChanged] = useState(false);
	const [flat, setFlat] = useState(false);
	const [side, setSide] = useState<"front" | "back">("front");
	const small = layout.size === "s";
	const wait = store.waits[account.id];
	const busy = Boolean(store.applying[account.id] || store.resetting[account.id]);
	const firstLoad = isFirstProfileLoad(store, account.id);
	const playing = gamesOfAccount(account.id, instances).length > 0;
	const unknown = !view.texture;
	const loading = unknown && firstLoad && !needsRelogin;
	const error = store.profiles[account.id]?.error ?? null;
	// Рук нет у манекена; обычный скин загружать как свой незачем.
	const armsLocked = unknown || (!view.picked && Boolean(current?.isDefault));

	const revert = () => {
		revertDraft();
		document.querySelector<HTMLElement>("[data-skin-main]")?.focus();
	};
	const name = view.entry ? skinDisplayName(view.entry, account.id) : account.username;

	return (
		<section
			aria-label={t("skins.stage.trying")}
			className="flex shrink-0 flex-col rounded-2xl bg-panel"
			style={{ width: layout.fitting, padding: layout.padding }}
		>
			<div className="flex h-11 shrink-0 items-start gap-1">
				<StatusLine ctx={ctx} name={name} loading={loading} />
				{/* Крайняя слева: когда пропадает, под курсор не встаёт другая кнопка. */}
				{!flat && !unknown && viewChanged && (
					<ViewButton
						label={t("skins.stage.resetView")}
						onClick={() => {
							stageRef.current?.resetView();
							document.querySelector<HTMLElement>("[data-skin-stage]")?.focus();
						}}
					>
						<RotateCcw />
					</ViewButton>
				)}
				{error && !needsRelogin && !firstLoad && !trying && (
					<ViewButton
						label={
							wait ? t("skins.action.wait", { time: waitTimeText(wait) }) : t("common.retry")
						}
						aria-disabled={wait ? true : undefined}
						onClick={() => {
							if (!wait) void loadProfile(account.id, true);
						}}
					>
						<RotateCw />
					</ViewButton>
				)}
				{flat ? (
					<Button
						variant="ghost"
						size="sm"
						onClick={() => setSide(side === "front" ? "back" : "front")}
					>
						{side === "front" ? t("skins.stage.back") : t("skins.stage.front")}
					</Button>
				) : (
					!unknown && (
						<>
							{!reduceMotion && (
								<ViewButton
									label={store.walking ? t("skins.stage.stop") : t("skins.stage.walk")}
									onClick={() => setSkinWalking(!store.walking)}
								>
									{store.walking ? <Pause /> : <Footprints />}
								</ViewButton>
							)}
						</>
					)
				)}
			</div>
			<SkinStage
				ref={stageRef}
				texture={view.texture}
				model={view.model}
				cape={view.capeTexture}
				capeTurn={store.capeTurn}
				opacity={!unknown ? 1 : loading ? 0.35 : 0.5}
				maxHeight={Math.min(MAX_FIGURE, Math.floor(1.5 * (layout.fitting - 2 * layout.padding)))}
				side={side}
				ariaLabel={unknown ? t("skins.stage.ariaEmpty") : t("skins.stage.aria", { name })}
				onEscape={trying && !busy ? revertDraft : undefined}
				onViewChange={setViewChanged}
				onFlat={() => setFlat(true)}
			/>
			{flat && (
				<p className="mt-2 shrink-0 text-center text-[13px]/[18px] text-muted-foreground">
					{t("skins.stage.noWebgl")}
				</p>
			)}
			{playing && (
				<p className="mt-2 shrink-0 text-[13px]/[18px] text-muted-foreground">
					{t("skins.account.inGameHint", { nick: account.username })}
				</p>
			)}
			<div className="mt-3 flex shrink-0 flex-col gap-2">
				{!needsRelogin && (
					<div className="flex h-9 items-center justify-between gap-2">
						<span className={cn("text-sm/5 font-medium", armsLocked && "opacity-50")}>
							{t("skins.model.label")}
						</span>
						<div className={cn(armsLocked && "opacity-50")}>
							<Segments
								label={t("skins.model.label")}
								value={view.model}
								layoutId="skin-model"
								disabled={armsLocked}
								onChange={(value) => setDraftModel(value as SkinModel)}
								options={[
									{ value: "classic", content: t("skins.model.classic") },
									{ value: "slim", content: t("skins.model.slim") },
								]}
							/>
						</div>
					</div>
				)}
				{!needsRelogin && <CapeRow view={view} loading={loading} small={small} />}
				<div className={cn("flex gap-2", !needsRelogin && "mt-2")}>
					<MainButton ctx={ctx} small={small} />
					{trying && !busy && (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="outline"
									size="icon"
									aria-label={t("skins.action.revert")}
									className={small ? "size-9" : "size-11"}
									onClick={revert}
								>
									<Undo2 />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{t("skins.action.revert")}</TooltipContent>
						</Tooltip>
					)}
				</div>
			</div>
		</section>
	);
}

/** Две строки над фигурой: что показано и чьё это имя. */
function StatusLine({ ctx, name, loading }: { ctx: SkinsCtx; name: string; loading: boolean }) {
	const { t } = useTranslation();
	const { store, account, needsRelogin, view } = ctx;
	const { current, trying } = view;
	const error = store.profiles[account.id]?.error ?? null;
	const offline = error?.code === "network";
	let title: string;
	let warning: string | null = null;
	let text: string | null = name;
	if (trying) title = t("skins.stage.trying");
	else if (loading) {
		title = t("skins.stage.loading");
		text = null;
	} else if (!current?.texture) {
		title = t("skins.stage.failed");
		text = needsRelogin
			? t("accounts.needsRelogin")
			: offline
				? t("skins.stage.offline")
				: error
					? errorText(error)
					: null;
	} else {
		if (error && !needsRelogin)
			warning = offline ? t("skins.stage.offline") : t("skins.stage.notUpdated");
		title = current.isDefault
			? t("skins.stage.wornDefault")
			: warning || needsRelogin
				? t("skins.card.worn")
				: t("skins.stage.worn");
	}
	return (
		<div aria-live="polite" className="min-w-0 flex-1">
			<p className="truncate text-sm/[18px] font-semibold" onPointerEnter={titleIfTruncated}>
				{title}
			</p>
			{text && (
				<p
					className="truncate text-[13px]/[18px] text-muted-foreground"
					onPointerEnter={titleIfTruncated}
				>
					{warning && <span className="text-warning">{warning}</span>}
					{warning ? ` · ${text}` : text}
				</p>
			)}
		</div>
	);
}

function ViewButton({
	label,
	children,
	...props
}: { label: string; children: ReactNode } & Omit<ComponentProps<typeof Button>, "variant" | "size">) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button variant="ghost" size="icon-sm" aria-label={label} {...props}>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

/** Плащей у аккаунта нет — строки нет, место отдаётся фигуре. */
function CapeRow({ view, loading, small }: { view: StageView; loading: boolean; small: boolean }) {
	const { t } = useTranslation();
	if (!loading && !view.capes.length) return null;
	const selected = view.capes.find((cape) => cape.id === view.capeId);
	return (
		<div className="flex h-9 items-center justify-between gap-2">
			<span className={cn("text-sm/5 font-medium", loading && "opacity-50")}>
				{t("skins.cape.label")}
			</span>
			<Select
				value={selected?.id ?? NO_CAPE}
				disabled={loading}
				onValueChange={(value) => setDraftCape(value === NO_CAPE ? null : value)}
			>
				<SelectTrigger
					aria-label={t("skins.cape.label")}
					className={small ? "w-[150px]" : "w-[172px]"}
				>
					<SelectValue>
						{selected && <CapeFlat texture={selected.texture} />}
						<span className="truncate">{selected?.name ?? t("skins.cape.none")}</span>
					</SelectValue>
				</SelectTrigger>
				<SelectContent position="popper" align="end">
					<SelectItem value={NO_CAPE} className="h-9">
						<span className="flex h-6 w-[15px] shrink-0 items-center justify-center">
							<X />
						</span>
						{t("skins.cape.none")}
					</SelectItem>
					{view.capes.map((cape) => (
						<SelectItem key={cape.id} value={cape.id} className="h-9">
							<CapeFlat texture={cape.texture} />
							<span className="truncate">{cape.name}</span>
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

type MainState = {
	key: string;
	label: string;
	icon?: ReactNode;
	run?: (button: HTMLElement) => void;
	quiet?: boolean;
};

/** Не пересоздаётся: меняются текст, вид и `aria-disabled`, фокус остаётся на ней. */
function MainButton({ ctx, small }: { ctx: SkinsCtx; small: boolean }) {
	const { t } = useTranslation();
	const { store, account, needsRelogin, view } = ctx;
	const wait = store.waits[account.id];

	const mainState = (): MainState => {
		const spinner = <LoaderCircle className="animate-spin" />;
		if (needsRelogin)
			return {
				key: "relogin",
				label: t("skins.action.relogin"),
				icon: <LogIn />,
				run: (button) => openReloginDialog(account, button),
			};
		if (store.resetting[account.id])
			return { key: "busy", label: t("skins.action.takingOff"), icon: spinner };
		if (store.applying[account.id])
			return { key: "busy", label: t("skins.action.wearing"), icon: spinner };
		if (!view.trying && view.current?.texture)
			return {
				key: "worn",
				label: t("skins.action.worn"),
				icon: <Check className="text-success" />,
				quiet: true,
			};
		if (!view.trying || isFirstProfileLoad(store, account.id))
			return { key: "wear", label: t("skins.action.wear") };
		if (wait) return { key: "wait", label: t("skins.action.wait", { time: waitTimeText(wait) }) };
		return {
			key: "wear",
			label: t("skins.action.wear"),
			run: (button) => wearDraft(account, button),
		};
	};
	const { key, label, icon, run, quiet } = mainState();

	return (
		<>
			<Button
				data-skin-main
				variant={quiet ? "outline" : "default"}
				size={small ? "default" : "xl"}
				aria-disabled={run ? undefined : true}
				className={cn(
					"min-w-0 flex-1 px-3 aria-disabled:cursor-default aria-disabled:active:scale-100",
					quiet
						? "aria-disabled:opacity-100 aria-disabled:hover:bg-control"
						: "aria-disabled:opacity-45 aria-disabled:hover:bg-primary aria-disabled:active:bg-primary",
				)}
				onClick={(event) => run?.(event.currentTarget)}
			>
				<motion.span
					key={key}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					transition={{ duration: 0.15 }}
					className="flex min-w-0 items-center gap-2"
				>
					{icon}
					<span className="truncate">{label}</span>
				</motion.span>
			</Button>
			<span aria-live="polite" className="sr-only">
				{store.done}
			</span>
		</>
	);
}
