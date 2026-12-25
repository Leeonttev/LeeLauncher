import { Info, WifiOff } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { CancelButton, FieldLabel, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { SplitContent, SplitMain, SplitRow, VersionSide } from "@/components/dialog-split";
import { CoverPickField } from "@/components/instances/cover-field";
import { GroupCombobox } from "@/components/instances/group-combobox";
import { SquareCover } from "@/components/instances/instance-cover";
import { segmentGroup, segmentItem, segmentThumb } from "@/components/segment";
import { SlidingMarker } from "@/components/sliding-marker";
import { Dialog, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { LOADER_KINDS, type LoaderKind } from "@/lib/api";
import { useCoverStudio } from "@/lib/cover-editor";
import { leastUsedCover } from "@/lib/covers";
import { toAppError } from "@/lib/errors";
import { groupErrorText } from "@/lib/groups";
import {
	closeInstanceDialog,
	createInstance,
	getInstanceDialogs,
	getInstances,
	restoreInstanceDialogFocus,
	uniqueName,
	useInstanceDialogs,
	useInstances,
} from "@/lib/instances";
import { LOADER_NAMES } from "@/lib/loaders";
import { instancePath, navigate } from "@/lib/router";
import { readStorage, writeStorage } from "@/lib/storage";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { prefetchLoaderGameVersions, retryVersions } from "@/lib/versions";
import { VersionCombobox } from "@/pages/instances/version-combobox";
import { useGameVersionOptions, useLoaderVersionOptions } from "@/pages/instances/version-options";

const SNAPSHOTS_KEY = "show-snapshots";
const CONFIRM_ID = "create-instance-confirm";

function defaultLoader(): LoaderKind {
	const last = [...getInstances().instances].sort(
		(a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
	)[0];
	return last?.loader.kind ?? "fabric";
}

export function CreateInstanceDialog() {
	const dialogs = useInstanceDialogs();
	const open = dialogs.open && dialogs.kind === "create";
	const [busy, setBusy] = useState(false);
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) closeInstanceDialog();
			}}
		>
			<SplitContent
				zoom={false}
				onCloseAutoFocus={restoreInstanceDialogFocus}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					const input = document.getElementById("create-instance-name") as HTMLInputElement | null;
					input?.focus();
					input?.select();
				}}
			>
				{dialogs.kind === "create" && (
					<CreateForm key={dialogs.session} busy={busy} setBusy={setBusy} />
				)}
			</SplitContent>
		</Dialog>
	);
}

function CreateForm({ busy, setBusy }: { busy: boolean; setBusy: (busy: boolean) => void }) {
	const { t } = useTranslation();
	const store = useInstances();
	const ids = useId();
	// Предвыбор читается один раз: у формы `key={session}`.
	const [preset] = useState(() => getInstanceDialogs().createPreset);
	// Наименее занятая обложка, уходит в ядро явно.
	const studio = useCoverStudio(
		useState(() => preset?.cover ?? leastUsedCover(getInstances().instances))[0],
	);
	const [loader, setLoader] = useState<LoaderKind>(() => preset?.loader ?? defaultLoader());
	// Только на эту сессию: в настройку пишет лишь переключатель.
	const [snapshots, setSnapshots] = useState(
		() => Boolean(preset?.showSnapshots) || readStorage(SNAPSHOTS_KEY) === "true",
	);
	const [pickedVersion, setPickedVersion] = useState<string | null>(() => preset?.gameVersion ?? null);
	const [group, setGroup] = useState<string | null>(() => preset?.group ?? null);
	const [pickedLoaderVersion, setPickedLoaderVersion] = useState<{ key: string; id: string } | null>(null);
	const [customName, setCustomName] = useState<string | null>(null);
	const [nameBlurred, setNameBlurred] = useState(false);
	const [submitted, setSubmitted] = useState(false);
	const focusAfterBusy = useRef<string | null>(null);

	useEffect(() => {
		if (busy || !focusAfterBusy.current) return;
		document.getElementById(focusAfterBusy.current)?.focus();
		focusAfterBusy.current = null;
	}, [busy]);

	// Заранее, чтобы смена загрузчика сразу знала версию и форма менялась один раз.
	useEffect(prefetchLoaderGameVersions, []);

	const games = useGameVersionOptions(loader, snapshots);
	const versionOptions = games.options;
	const defaultVersion = games.defaultVersion;

	const pickedSupported = Boolean(pickedVersion && versionOptions?.some((o) => o.id === pickedVersion));
	const gameVersion = pickedSupported ? pickedVersion : defaultVersion;
	const switchedFrom =
		pickedVersion && versionOptions && !pickedSupported && games.droppedByLoader(pickedVersion)
			? pickedVersion
			: null;

	const loaders = useLoaderVersionOptions(loader, gameVersion);
	const loaderKey = `${loader}:${gameVersion}`;
	const loaderOptions = loaders.options;
	const loaderVersion =
		pickedLoaderVersion?.key === loaderKey && loaderOptions?.some((o) => o.id === pickedLoaderVersion.id)
			? pickedLoaderVersion.id
			: loaders.recommended;

	const listsFailed = games.failed;
	const listsLoading = games.loading;

	// Пока грузятся версии нового загрузчика, автоназвание держится на прошлой, а не пустеет.
	const [heldVersion, setHeldVersion] = useState<string | null>(null);
	if (gameVersion && gameVersion !== heldVersion) setHeldVersion(gameVersion);
	const nameVersion = gameVersion ?? (listsLoading ? heldVersion : null);
	const autoName = nameVersion ? uniqueName(`${LOADER_NAMES[loader]} ${nameVersion}`, store.instances) : "";
	const name = customName ?? autoName;
	const nameEmpty = name.trim() === "";
	// Пустое автоназвание, пока грузятся списки, — не ошибка.
	const showNameError = customName !== null && nameEmpty && (nameBlurred || submitted);
	const loaderFailed = loaders.failed;
	const loaderLoading = loaders.loading;
	const offlineNow = games.offline || loaders.offline;
	// Пока списки грузятся, держим последнее известное значение.
	const [heldOffline, setHeldOffline] = useState(false);
	const offlineKnown = !listsLoading && !loaderLoading;
	if (offlineKnown && offlineNow !== heldOffline) setHeldOffline(offlineNow);
	const offline = offlineKnown ? offlineNow : heldOffline;
	const ready = Boolean(gameVersion) && (loader === "vanilla" || Boolean(loaderVersion));
	const canSubmit = ready && !nameEmpty && !busy;

	const rearmName = () => {
		if (customName === "") setCustomName(null);
	};

	const mainRef = useRef<HTMLDivElement>(null);

	const submit = async (event?: FormEvent) => {
		event?.preventDefault();
		setSubmitted(true);
		if (!canSubmit || !gameVersion) return;
		// Поля сейчас станут `inert`, фокус из них ушёл бы на body.
		document.getElementById(CONFIRM_ID)?.focus();
		setBusy(true);
		const session = getInstanceDialogs().session;
		try {
			const instance = await createInstance({
				name: name.trim(),
				gameVersion,
				loader: { kind: loader, version: loader === "vanilla" ? null : loaderVersion },
				coverChoice: studio.choice(),
				group,
			});
			preset?.afterCreate?.(instance);
			// Диалог закрыли или открыли заново, пока сборка создавалась.
			const dialogs = getInstanceDialogs();
			if (!dialogs.open || dialogs.session !== session) return;
			closeInstanceDialog();
			navigate(instancePath(instance.id));
		} catch (err) {
			const error = toAppError(err);
			toast.error(groupErrorText(error));
			focusAfterBusy.current =
				error.code === "invalid_name" ? (error.details === "group" ? groupId : nameId) : CONFIRM_ID;
			setBusy(false);
		}
	};

	const nameId = "create-instance-name";
	const nameErrorId = `${ids}-name-error`;
	const loaderLabelId = `${ids}-loader`;
	const loaderVersionLabelId = `${ids}-loader-version`;
	const groupLabelId = `${ids}-group`;
	const groupId = `${ids}-group-field`;

	return (
		<form onSubmit={(e) => void submit(e)} noValidate className="contents">
			<VersionSide
				title={t("createInstance.title")}
				items={versionOptions}
				keyOf={(o) => o.id}
				searchText={(o) => o.id}
				searchPlaceholder={t("createInstance.searchVersion")}
				notFound={t("createInstance.versionNotFound")}
				value={gameVersion}
				rowHeight={36}
				disabled={busy}
				error={
					listsFailed
						? {
								text: t("createInstance.versionsFailed"),
								onRetry: () => retryVersions(loader, gameVersion),
							}
						: null
				}
				note={offline && <Note icon={WifiOff}>{t("createInstance.offlineCached")}</Note>}
				toggle={{
					label: t("createInstance.showSnapshots"),
					checked: snapshots,
					onChange: (checked) => {
						setSnapshots(checked);
						writeStorage(SNAPSHOTS_KEY, checked ? "true" : null);
						rearmName();
					},
				}}
				onChange={(id) => {
					setPickedVersion(id);
					rearmName();
				}}
				onEnter={() => void submit()}
			>
				{(option, selected) => (
					<SplitRow title={option.id} end={option.badges[0]?.label} selected={selected} />
				)}
			</VersionSide>

			<SplitMain ref={mainRef} busy={busy}>
				<DialogDescription className="sr-only">{t("createInstance.description")}</DialogDescription>
				{/* Кнопки вне `inert`, чтобы фокус не терялся. */}
				<div inert={busy || undefined} className={cn("shrink-0", busy && "opacity-45")}>
					<div className="flex gap-4">
						<SquareCover art={studio.art} size={64} scale={2} className="rounded-lg" />
						<div className="min-w-0 flex-1">
							<FieldLabel htmlFor={nameId}>{t("createInstance.name")}</FieldLabel>
							<Input
								id={nameId}
								value={name}
								maxLength={64}
								spellCheck={false}
								autoComplete="off"
								aria-invalid={showNameError || undefined}
								aria-describedby={showNameError ? nameErrorId : undefined}
								onChange={(e) => setCustomName(e.target.value)}
								onBlur={() => setNameBlurred(true)}
							/>
							{showNameError && (
								<Note tone="destructive" id={nameErrorId} className="mt-1.5">
									{t("createInstance.nameRequired")}
								</Note>
							)}
						</div>
					</div>

					<div className={showNameError ? "mt-2" : "mt-5"}>
						<FieldLabel id={loaderLabelId}>{t("createInstance.loader")}</FieldLabel>
						<RadioGroupPrimitive.Root
							aria-labelledby={loaderLabelId}
							value={loader}
							orientation="horizontal"
							onValueChange={(next) => {
								setLoader(next as LoaderKind);
								rearmName();
							}}
							className={cn(segmentGroup, "grid w-full grid-cols-5")}
						>
							{LOADER_KINDS.map((kind) => (
								<RadioGroupPrimitive.Item key={kind} value={kind} className={segmentItem}>
									{kind === loader && (
										<SlidingMarker
											group={`${ids}loader`}
											value={loader}
											className={segmentThumb}
										/>
									)}
									<span className="relative">{LOADER_NAMES[kind]}</span>
								</RadioGroupPrimitive.Item>
							))}
						</RadioGroupPrimitive.Root>
						{switchedFrom && gameVersion && (
							<Note icon={Info} role="status" className="mt-1.5">
								{t("createInstance.versionSwitched", {
									loader: LOADER_NAMES[loader],
									version: switchedFrom,
									newVersion: gameVersion,
								})}
							</Note>
						)}
					</div>

					<div
						className={cn(
							"grid grid-cols-2 gap-3",
							switchedFrom && gameVersion ? "mt-2.5" : "mt-5",
						)}
					>
						<div className="min-w-0">
							<FieldLabel id={loaderVersionLabelId}>
								{loader === "vanilla"
									? t("createInstance.loaderVersionNone")
									: t("createInstance.loaderVersion", { loader: LOADER_NAMES[loader] })}
							</FieldLabel>
							{loaderFailed && !listsFailed ? (
								<div className="flex h-9 items-center gap-1">
									<span
										role="alert"
										className="min-w-0 flex-1 truncate text-[13px]/[18px] text-destructive"
									>
										{t("createInstance.versionsFailed")}
									</span>
									<QuietButton onClick={() => retryVersions(loader, gameVersion)}>
										{t("common.retry")}
									</QuietButton>
								</div>
							) : (
								<VersionCombobox
									options={loader === "vanilla" ? [] : (loaderOptions ?? [])}
									value={
										loader === "vanilla"
											? t("createInstance.loaderNotNeeded")
											: loaderLoading || listsFailed
												? "—"
												: loaderVersion
									}
									labelledBy={loaderVersionLabelId}
									disabled={loader === "vanilla" || loaderLoading || listsFailed}
									className="mt-0 h-9"
									onChange={(id) => setPickedLoaderVersion({ key: loaderKey, id })}
								/>
							)}
						</div>
						<div className="min-w-0">
							<FieldLabel id={groupLabelId}>{t("groups.field.label")}</FieldLabel>
							<GroupCombobox
								id={groupId}
								value={group}
								labelledBy={groupLabelId}
								className="h-9 w-full"
								side="top"
								onChange={setGroup}
							/>
						</div>
					</div>

					<CoverPickField studio={studio} dropArea={mainRef} dropEnabled={!busy} className="mt-5" />
				</div>

				<DialogFooter className="mt-auto pt-3">
					<CancelButton blocked={busy} onClick={closeInstanceDialog}>
						{t("common.cancel")}
					</CancelButton>
					<MainButton id={CONFIRM_ID} type="submit" busy={busy} blocked={!canSubmit}>
						{busy ? t("createInstance.submitting") : t("createInstance.submit")}
					</MainButton>
				</DialogFooter>
			</SplitMain>
		</form>
	);
}
