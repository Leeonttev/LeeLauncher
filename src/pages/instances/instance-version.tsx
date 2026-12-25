import { ArrowRight, Info, LoaderCircle, OctagonX, WifiOff } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Note } from "@/components/dialog-parts";
import { FieldNote, FieldRow } from "@/components/instances/field-row";
import { QuestionDialog } from "@/components/question-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LOADER_KINDS, type Instance, type LoaderKind } from "@/lib/api";
import { useDownloads } from "@/lib/downloads";
import {
	cancelInstall,
	changeInstanceVersion,
	statusOf,
	useInstances,
	type VersionChange,
} from "@/lib/instances";
import { LOADER_NAMES } from "@/lib/loaders";
import { readStorage, writeStorage } from "@/lib/storage";
import { retryVersions } from "@/lib/versions";
import { VersionCombobox } from "@/pages/instances/version-combobox";
import { useGameVersionOptions, useLoaderVersionOptions } from "@/pages/instances/version-options";

const SNAPSHOTS_KEY = "show-snapshots";
const BLOCKING_TASKS = new Set(["content", "modpack", "import"]);

function loaderLabel(kind: LoaderKind, version: string | null) {
	return kind === "vanilla" || !version ? LOADER_NAMES[kind] : `${LOADER_NAMES[kind]} ${version}`;
}

/** Снимок на момент открытия подтверждения: окно не меняется, пока закрывается. */
type Confirmation = {
	change: VersionChange;
	fromGame: string;
	fromKind: LoaderKind;
	fromVersion: string | null;
	loaderOrder: string[];
	modpackTitle: string | null;
};

/** Выбор только меняет черновик; в ядро уходит после подтверждения. */
export function InstanceVersionRows({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const ids = useId();
	const store = useInstances();
	const downloads = useDownloads();
	const saved = {
		game: instance.gameVersion,
		kind: instance.loader.kind,
		version: instance.loader.version,
	};

	const [pickedKind, setPickedKind] = useState<LoaderKind | null>(null);
	const [pickedGame, setPickedGame] = useState<string | null>(null);
	const [pickedLoaderVersion, setPickedLoaderVersion] = useState<{ key: string; id: string } | null>(null);
	const [snapshots, setSnapshots] = useState(() => readStorage(SNAPSHOTS_KEY) === "true");
	const [kindOpen, setKindOpen] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
	const [sending, setSending] = useState(false);
	const applyRef = useRef<HTMLButtonElement>(null);
	const secondaryFocused = useRef(false);

	// Версия сборки сменилась (наша смена встала, модпак вернул свою) — черновик больше не о ней.
	const savedKey = `${saved.game}|${saved.kind}|${saved.version ?? ""}`;
	const [seenSaved, setSeenSaved] = useState(savedKey);
	if (seenSaved !== savedKey) {
		setSeenSaved(savedKey);
		setPickedKind(null);
		setPickedGame(null);
		setPickedLoaderVersion(null);
	}

	const kind = pickedKind ?? saved.kind;
	const games = useGameVersionOptions(kind, snapshots, saved.game);
	const wanted = pickedGame ?? saved.game;
	// Текущую версию сборки считаем доступной всегда: она уже стоит.
	const wantedOk =
		!games.options ||
		games.options.some((o) => o.id === wanted) ||
		(wanted === saved.game && kind === saved.kind);
	const game = wantedOk ? wanted : games.defaultVersion;
	const switchedFrom = !wantedOk && games.droppedByLoader(wanted) && game ? wanted : null;

	const loaders = useLoaderVersionOptions(kind, game);
	const loaderKey = `${kind}:${game}`;
	const sameBase = kind === saved.kind && game === saved.game;
	const loaderVersion =
		kind === "vanilla"
			? null
			: pickedLoaderVersion?.key === loaderKey &&
				  loaders.options?.some((o) => o.id === pickedLoaderVersion.id)
				? pickedLoaderVersion.id
				: sameBase
					? (saved.version ?? loaders.recommended)
					: loaders.recommended;

	const savedVersion = saved.version ?? (sameBase ? loaders.recommended : null);
	const changed =
		Boolean(game) &&
		(!sameBase || (kind !== "vanilla" && loaderVersion !== null && loaderVersion !== savedVersion));
	const ready = Boolean(game) && (kind === "vanilla" || Boolean(loaderVersion));

	const status = statusOf(instance, store);
	const taskBusy = downloads.items.some(
		(d) =>
			d.instanceId === instance.id &&
			BLOCKING_TASKS.has(d.kind) &&
			(d.state === "queued" || d.state === "running"),
	);
	const busyText =
		status === "running" || status === "launching"
			? t("instance.settings.busyRunning")
			: status === "queued" || status === "installing"
				? t("instance.settings.busyInstalling")
				: taskBusy
					? t("instance.settings.version.busyContent")
					: null;
	const pending = store.versionChanges[instance.id] ?? null;
	const cancelling = Boolean(store.cancelling[instance.id]);
	const canApply = changed && ready && !busyText && !sending && !pending;
	// Пока ставится новая версия, выбор заморожен: изменения всё равно не были бы видны.
	const locked = Boolean(pending);
	const lockHint = locked ? (busyText ?? t("instance.settings.busyInstalling")) : null;
	const showSecondary = Boolean(pending) || changed;

	const revert = () => {
		setPickedKind(null);
		setPickedGame(null);
		setPickedLoaderVersion(null);
	};

	// «Вернуть»/«Отменить» исчезает вместе с фокусом — отдаём его «Сменить версию».
	useLayoutEffect(() => {
		if (showSecondary || !secondaryFocused.current) return;
		secondaryFocused.current = false;
		const active = document.activeElement;
		if (!active || active === document.body || !active.isConnected) applyRef.current?.focus();
	}, [showSecondary]);

	const openConfirm = () => {
		if (!canApply || !game) return;
		setConfirmation({
			change: {
				gameVersion: game,
				loader: { kind, version: kind === "vanilla" ? null : loaderVersion },
			},
			fromGame: saved.game,
			fromKind: saved.kind,
			fromVersion: savedVersion,
			loaderOrder: loaders.options?.map((o) => o.id) ?? [],
			modpackTitle: instance.modpack?.title ?? null,
		});
		setConfirming(true);
	};

	// Пока команда идёт и пока окно закрывается, сборку занимает наша же задача — это не повод для подсказки.
	const dialogBusy = sending || !confirming ? null : busyText;

	const confirm = async () => {
		if (!confirmation || sending || busyText) return;
		setSending(true);
		const ok = await changeInstanceVersion(instance.id, confirmation.change);
		setSending(false);
		setConfirming(false);
		if (ok) revert();
	};

	const target = `Minecraft ${game ?? wanted} · ${loaderLabel(kind, loaderVersion)}`;
	const current = `Minecraft ${saved.game} · ${loaderLabel(saved.kind, savedVersion)}`;
	const installing = pending
		? `Minecraft ${pending.gameVersion} · ${loaderLabel(pending.loader.kind, pending.loader.version)}`
		: null;
	const applyHint = changed || pending ? busyText : null;
	const offline = games.offline || loaders.offline;

	const kindLabelId = `${ids}-kind`;
	const gameLabelId = `${ids}-game`;
	const loaderLabelId = `${ids}-loader`;

	return (
		<>
			<FieldRow
				title={t("instance.settings.version.loader.title")}
				info={t("instance.settings.version.loader.description")}
				titleId={kindLabelId}
			>
				<Tooltip open={lockHint ? undefined : false}>
					<Select
						value={kind}
						open={kindOpen && !locked}
						onOpenChange={setKindOpen}
						onValueChange={(next) => {
							if (!locked) setPickedKind(next === saved.kind ? null : (next as LoaderKind));
						}}
					>
						<TooltipTrigger asChild>
							<SelectTrigger
								aria-labelledby={kindLabelId}
								aria-disabled={locked || undefined}
								className="w-full aria-disabled:cursor-default aria-disabled:opacity-45"
							>
								<SelectValue />
							</SelectTrigger>
						</TooltipTrigger>
						<SelectContent>
							{LOADER_KINDS.map((item) => (
								<SelectItem key={item} value={item}>
									{LOADER_NAMES[item]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					{lockHint && <TooltipContent>{lockHint}</TooltipContent>}
				</Tooltip>
			</FieldRow>

			<FieldRow
				titleId={gameLabelId}
				title="Minecraft"
				info={t("instance.settings.version.game.description")}
				note={
					<>
						{switchedFrom && game && (
							<FieldNote icon={Info}>
								{t("createInstance.versionSwitched", {
									loader: LOADER_NAMES[kind],
									version: switchedFrom,
									newVersion: game,
								})}
							</FieldNote>
						)}
						{offline && !games.failed && (
							<FieldNote icon={WifiOff}>{t("createInstance.offlineCached")}</FieldNote>
						)}
					</>
				}
			>
				<div>
					{games.failed ? (
						<FailedRow onRetry={() => retryVersions(kind, game)} />
					) : (
						<VersionCombobox
							options={games.options ?? []}
							value={game ?? wanted}
							labelledBy={gameLabelId}
							loading={games.loading && !game}
							inactive={locked}
							hint={lockHint}
							className="mt-0 h-9"
							onChange={(id) => {
								if (!locked) setPickedGame(id === saved.game ? null : id);
							}}
							footer={
								<label className="flex h-11 shrink-0 cursor-pointer items-center justify-between gap-3 px-3 text-sm">
									{t("createInstance.showSnapshots")}
									<Switch
										checked={snapshots}
										onCheckedChange={(checked) => {
											setSnapshots(checked);
											writeStorage(SNAPSHOTS_KEY, checked ? "true" : null);
										}}
									/>
								</label>
							}
						/>
					)}
				</div>
			</FieldRow>

			{kind !== "vanilla" && (
				<FieldRow
					titleId={loaderLabelId}
					title={t("instance.settings.version.loaderVersion.title", { loader: LOADER_NAMES[kind] })}
					info={t("instance.settings.version.loaderVersion.description")}
				>
					<div>
						{loaders.failed ? (
							<FailedRow onRetry={() => retryVersions(kind, game)} />
						) : (
							<VersionCombobox
								options={loaders.options ?? []}
								value={loaderVersion}
								labelledBy={loaderLabelId}
								loading={loaders.loading && !loaderVersion}
								inactive={locked}
								hint={lockHint}
								className="mt-0 h-9"
								onChange={(id) => {
									if (!locked) setPickedLoaderVersion({ key: loaderKey, id });
								}}
							/>
						)}
					</div>
				</FieldRow>
			)}

			<FieldRow
				title={
					installing
						? t("instance.settings.version.installing")
						: changed
							? t("instance.settings.version.pending")
							: t("instance.settings.version.current")
				}
				note={
					instance.modpack && (
						<FieldNote icon={Info}>
							{t("instance.settings.version.modpackNote", { title: instance.modpack.title })}
						</FieldNote>
					)
				}
			>
				<p className="flex min-h-9 items-center text-sm/5">
					{installing ?? (changed ? target : current)}
				</p>
				<div className="mt-1.5 flex flex-wrap justify-end gap-2">
					{showSecondary && (
						<Button
							variant="ghost"
							size="sm"
							aria-disabled={(pending && cancelling) || undefined}
							className="aria-disabled:opacity-45"
							onFocus={() => {
								secondaryFocused.current = true;
							}}
							onBlur={(e) => {
								// Без `relatedTarget` кнопку убрали из DOM: фокус никуда не ушёл.
								if (e.relatedTarget) secondaryFocused.current = false;
							}}
							onClick={() => {
								if (pending) {
									if (!cancelling) void cancelInstall(instance.id);
									return;
								}
								applyRef.current?.focus();
								secondaryFocused.current = false;
								revert();
							}}
						>
							{pending && cancelling && <LoaderCircle className="animate-spin" />}
							{pending
								? t("instance.settings.version.cancel")
								: t("instance.settings.version.revert")}
						</Button>
					)}
					<Tooltip open={applyHint ? undefined : false}>
						<TooltipTrigger asChild>
							<Button
								ref={applyRef}
								variant="outline"
								size="sm"
								aria-disabled={!canApply || undefined}
								className="shrink-0 aria-disabled:opacity-45"
								onClick={openConfirm}
							>
								{t("instance.settings.version.apply")}
							</Button>
						</TooltipTrigger>
						{applyHint && <TooltipContent>{applyHint}</TooltipContent>}
					</Tooltip>
				</div>
			</FieldRow>

			<QuestionDialog
				size={480}
				open={confirming}
				onClose={() => setConfirming(false)}
				title={t("instance.settings.version.confirm.title")}
				description={t("instance.settings.version.confirm.text")}
				note={
					confirmation && (
						<>
							<ChangeLines confirmation={confirmation} />
							<Warnings confirmation={confirmation} />
							{dialogBusy && (
								<Note tone="destructive" role="status">
									{dialogBusy}
								</Note>
							)}
						</>
					)
				}
				confirm={t("instance.settings.version.confirm.submit")}
				busy={sending}
				blocked={Boolean(dialogBusy)}
				onConfirm={() => void confirm()}
			/>
		</>
	);
}

function ChangeLines({ confirmation: c }: { confirmation: Confirmation }) {
	const { t } = useTranslation();
	const { gameVersion, loader } = c.change;
	const rows: [string, string, string][] = [];
	if (gameVersion !== c.fromGame) rows.push(["Minecraft", c.fromGame, gameVersion]);
	if (loader.kind !== c.fromKind || loader.version !== c.fromVersion)
		rows.push([
			t("instance.settings.version.loader.title"),
			loaderLabel(c.fromKind, c.fromVersion),
			loaderLabel(loader.kind, loader.version),
		]);
	return (
		<dl className="flex flex-col">
			{rows.map(([label, from, to]) => (
				<div key={label} className="flex min-h-8 items-center text-sm/5">
					<dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
					<dd className="flex min-w-0 flex-wrap items-center gap-x-2">
						<span className="text-muted-foreground">{from}</span>
						<ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
						<span className="font-semibold">{to}</span>
					</dd>
				</div>
			))}
		</dl>
	);
}

function Warnings({ confirmation: c }: { confirmation: Confirmation }) {
	const { t } = useTranslation();
	const { gameVersion, loader } = c.change;
	const lines: string[] = [];
	if (gameVersion !== c.fromGame)
		lines.push(t("instance.settings.version.confirm.gameWarning", { from: c.fromGame, to: gameVersion }));
	if (loader.kind !== c.fromKind && c.fromKind !== "vanilla")
		lines.push(
			loader.kind === "vanilla"
				? t("instance.settings.version.confirm.vanillaWarning")
				: t("instance.settings.version.confirm.loaderWarning", {
						from: LOADER_NAMES[c.fromKind],
						to: LOADER_NAMES[loader.kind],
					}),
		);
	// Список версий загрузчика идёт от новых к старым.
	const order = c.loaderOrder;
	const older =
		loader.kind === c.fromKind &&
		gameVersion === c.fromGame &&
		loader.version !== null &&
		c.fromVersion !== null &&
		order.includes(c.fromVersion) &&
		order.indexOf(loader.version) > order.indexOf(c.fromVersion);
	if (older)
		lines.push(
			t("instance.settings.version.confirm.downgradeWarning", { loader: LOADER_NAMES[loader.kind] }),
		);
	if (c.modpackTitle) lines.push(t("instance.settings.version.modpackNote", { title: c.modpackTitle }));
	if (!lines.length) return null;
	return (
		<>
			{lines.map((line) => (
				<Note key={line} tone="warning">
					{line}
				</Note>
			))}
		</>
	);
}

function FailedRow({ onRetry }: { onRetry: () => void }) {
	const { t } = useTranslation();
	return (
		<div className="flex h-9 items-center gap-2">
			<OctagonX className="shrink-0 text-destructive" />
			<span className="text-[13px]/[18px]">{t("createInstance.versionsFailed")}</span>
			<Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onRetry}>
				{t("common.retry")}
			</Button>
		</div>
	);
}
