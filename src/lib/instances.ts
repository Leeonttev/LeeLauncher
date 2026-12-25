import { useEffect, useState, useSyncExternalStore } from "react";
import { setHomePick } from "@/lib/home-pick";
import { toast } from "@/lib/toast";
import {
	getAccountDialogs,
	getAccounts,
	onAccountLogin,
	openAddAccountDialog,
	openReloginDialog,
	rememberLaunchAccount,
	soleAccount,
	subscribeAccountDialogs,
	type AccountsStore,
} from "@/lib/accounts";
import {
	instancesApi,
	type Account,
	type Download,
	type GameAccountInfo,
	type InstallFinished,
	type InstallMode,
	type InstallProgress,
	type InstallStage,
	type Instance,
	type InstanceProcessEvent,
	type InstancePatch,
	type InstanceSubfolder,
	type LoaderKind,
	type LogBatch,
	type LogLine,
	type VersionChange,
} from "@/lib/api";
import type { InstanceCover } from "@/lib/covers";
import { dropDownload, getDownloads, subscribeDownloads } from "@/lib/downloads";
import {
	errorText,
	isNothingToRetry,
	isPendingLost,
	isVersionMismatch,
	toAppError,
	type AppError,
} from "@/lib/errors";
import { formatDuration, formatMemory } from "@/lib/format";
import {
	defaultMemory,
	ensureMemoryInfo,
	JAVA_MAJORS,
	openAppFolder,
	SETTINGS_JAVA_ROWS_ID,
	settingsJavaFieldId,
} from "@/lib/game-settings";
import {
	beginGroupRename,
	findGroup,
	flashFolder,
	folderPick,
	getGroupVisibilityProbe,
	normalizeGroupName,
	selectFolder,
} from "@/lib/groups";
import { i18n } from "@/lib/i18n";
import { openInstancePage, setInstanceTab } from "@/lib/instance-page";
import { LOADER_NAMES, instanceJavaMajor, javaMajorFor } from "@/lib/loaders";
import { isArchiveGone, pickArchive } from "@/lib/modpack-file";
import { forgetRoute, getRoute, instancePath, navigate } from "@/lib/router";
import { openSettings } from "@/lib/settings-nav";
import { readStorage, writeStorage } from "@/lib/storage";
import { invalidateGameVersions, revalidateVersions } from "@/lib/versions";

export type InstanceStatus =
	"not_installed" | "queued" | "installing" | "install_failed" | "installed" | "launching" | "running";

/** Копия игры: сборка + аккаунт. */
export type ProcessInfo = {
	/** `account.id`; `""` — игра из старой записи `running.json` без аккаунта. */
	key: string;
	/** `launching` — команда ушла в ядро, `starting` — ядро готовит запуск. */
	phase: "launching" | "starting" | "running";
	startedAt: number | null;
	account: GameAccountInfo | null;
	/** Запущена прошлым экземпляром лаунчера: лога нет. */
	recovered?: boolean;
};

export type InstancesStore = {
	status: "idle" | "loading" | "ready" | "error";
	error: AppError | null;
	instances: Instance[];
	progress: Record<string, InstallProgress>;
	/** Сборка → ключ копии → копия. */
	processes: Record<string, Record<string, ProcessInfo>>;
	/** Живут до перезапуска лаунчера. */
	installErrors: Record<string, AppError>;
	/** Продолжить не из чего: нужен исходный файл модпака; `wrong` — выбрали не тот. */
	archives: Record<string, ArchiveNeed>;
	/** Ждём `instance-install-finished`. */
	cancelling: Record<string, true>;
	/** Секунды. */
	lastSessions: Record<string, number>;
	/** Сборка → ключ копии → последний выход этой копии. */
	lastExits: Record<string, Record<string, LastExit>>;
	/** Идущие смены версии: сборка остаётся на прежней, пока новая не встала. */
	versionChanges: Record<string, VersionChange>;
};

export type ArchiveNeed = "missing" | "wrong";

export type LastExit = {
	key: string;
	exitCode: number | null;
	crashed: boolean;
	at: number;
	durationSecs: number;
	account: GameAccountInfo | null;
	/** Игра прошлого экземпляра лаунчера: её лога нет. */
	recovered: boolean;
};

let state: InstancesStore = {
	status: "idle",
	error: null,
	instances: [],
	progress: {},
	processes: {},
	installErrors: {},
	archives: {},
	cancelling: {},
	lastSessions: {},
	lastExits: {},
	versionChanges: {},
};
const listeners = new Set<() => void>();

function set(next: Partial<InstancesStore>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function without<T>(record: Record<string, T>, id: string): Record<string, T> {
	if (!(id in record)) return record;
	const next = { ...record };
	delete next[id];
	return next;
}

function findInstance(id: string): Instance | undefined {
	return state.instances.find((i) => i.id === id);
}

/* Копии игр. */

export function copyKey(account: { id: string } | null | undefined): string {
	return account?.id ?? "";
}

function pairKey(id: string, key: string) {
	return `${id}\n${key}`;
}

function putCopy(processes: InstancesStore["processes"], id: string, info: ProcessInfo) {
	return { ...processes, [id]: { ...processes[id], [info.key]: info } };
}

function dropCopy(processes: InstancesStore["processes"], id: string, key: string) {
	const copies = processes[id];
	if (!copies || !(key in copies)) return processes;
	const rest = without(copies, key);
	return Object.keys(rest).length ? { ...processes, [id]: rest } : without(processes, id);
}

/** Копии сборки по порядку запуска (ещё не запущенные — в конце). */
export function copiesOf(id: string, store: InstancesStore = state): ProcessInfo[] {
	return Object.values(store.processes[id] ?? {}).sort(
		(a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity),
	);
}

export function processOf(id: string, key: string, store: InstancesStore = state): ProcessInfo | null {
	return store.processes[id]?.[key] ?? null;
}

export function hasProcess(id: string, store: InstancesStore = state): boolean {
	return store.processes[id] !== undefined;
}

/** Другая копия ещё не запустила процесс: следующую ядро не примет. */
export function copyStarting(id: string, store: InstancesStore = state): boolean {
	return copiesOf(id, store).some((copy) => copy.phase !== "running");
}

/** Все копии всех сборок. */
export function allCopies(store: InstancesStore = state): Array<{ instanceId: string; copy: ProcessInfo }> {
	return Object.keys(store.processes).flatMap((instanceId) =>
		copiesOf(instanceId, store).map((copy) => ({ instanceId, copy })),
	);
}

export type GameSession = { instance: Instance; copy: ProcessInfo };

/**
 * Все идущие и запускающиеся копии: по порядку аккаунтов (удалённые — в конце),
 * у одного аккаунта новые сверху (ещё не запущенные — самые новые).
 */
export function gameSessions(
	store: InstancesStore = state,
	accounts: AccountsStore = getAccounts(),
): GameSession[] {
	const at = (copy: ProcessInfo) => copy.startedAt ?? Number.MAX_SAFE_INTEGER;
	const place = (copy: ProcessInfo) => {
		const index = accounts.accounts.findIndex((a) => a.id === copy.key);
		return index < 0 ? accounts.accounts.length : index;
	};
	return allCopies(store)
		.flatMap(({ instanceId, copy }) => {
			const instance = store.instances.find((i) => i.id === instanceId);
			return instance ? [{ instance, copy }] : [];
		})
		.sort((a, b) => place(a.copy) - place(b.copy) || at(b.copy) - at(a.copy));
}

/** Сколько копий игр уже идёт (не запускается). */
/** Запускается или идёт хоть одна игра. */
export const hasAnyProcess = () => Object.keys(state.processes).length > 0;

export function runningCopyCount(store: InstancesStore = state): number {
	return allCopies(store).filter(({ copy }) => copy.phase === "running").length;
}

/** Последний выход копии; без ключа — самый поздний выход любой копии. */
export function lastExitOf(id: string, key?: string, store: InstancesStore = state): LastExit | null {
	const exits = store.lastExits[id];
	if (!exits) return null;
	if (key !== undefined) return exits[key] ?? null;
	return Object.values(exits).reduce<LastExit | null>(
		(last, e) => (!last || e.at > last.at ? e : last),
		null,
	);
}

const LOG_TAIL = 40;
/** По копиям: `pairKey`. */
const logTails = new Map<string, LogLine[]>();

function applyList(instances: Instance[]) {
	const ids = new Set(instances.map((i) => i.id));
	for (const { id } of state.instances) if (!ids.has(id)) toast.clearOwner(id);
	// Страница пропавшей сборки — «не найдена»: «Назад» туда не ведёт.
	for (const instance of state.instances) {
		if (!ids.has(instance.id)) forgetRoute(instancePath(instance.id));
	}
	const progress: Record<string, InstallProgress> = {};
	for (const [id, value] of Object.entries(state.progress)) {
		const instance = instances.find((i) => i.id === id);
		if (instance && (instance.installState === "installing" || hasProcess(id))) progress[id] = value;
	}
	const cancelling: Record<string, true> = {};
	for (const id of Object.keys(state.cancelling)) {
		if (instances.find((i) => i.id === id)?.installState === "installing") cancelling[id] = true;
	}
	const installErrors = Object.fromEntries(
		Object.entries(state.installErrors).filter(
			([id]) => ids.has(id) && instances.find((i) => i.id === id)?.installState === "failed",
		),
	);
	const archives = Object.fromEntries(
		Object.entries(state.archives).filter(([id]) => instances.find((i) => i.id === id)?.unfinished),
	);
	for (const id of Object.keys(state.archives)) if (!(id in archives)) toast.clear(`archive:${id}`);
	const versionChanges = Object.fromEntries(
		Object.entries(state.versionChanges).filter(([id]) => ids.has(id)),
	);
	set({
		status: "ready",
		error: null,
		instances,
		progress,
		cancelling,
		installErrors,
		archives,
		versionChanges,
	});
}

function onProgress(next: InstallProgress) {
	const previous = state.progress[next.instanceId];
	// Внутри этапа прогресс только растёт.
	const percent =
		previous && previous.stage === next.stage ? Math.max(previous.percent, next.percent) : next.percent;
	set({ progress: { ...state.progress, [next.instanceId]: { ...next, percent } } });
}

function onFinished(finished: InstallFinished) {
	const id = finished.instanceId;
	const instance = findInstance(id);
	const duringLaunch = hasProcess(id);
	if (finished.result === "installed") invalidateGameVersions();
	const change = state.versionChanges[id] ?? missedVersionChange(id);
	if (change) {
		onVersionChanged(finished, change, instance);
		return;
	}
	set({
		progress: without(state.progress, id),
		cancelling: without(state.cancelling, id),
		installErrors:
			finished.result === "failed" && finished.error
				? { ...state.installErrors, [id]: finished.error }
				: without(state.installErrors, id),
	});
	const resumed = resuming.get(id);
	resuming.delete(id);
	if (instance && finished.result === "failed" && finished.error && isArchiveGone(finished.error)) {
		noteArchive(instance);
		return;
	}
	if (instance && resumed) {
		showResumed(finished, instance, resumed);
		return;
	}
	if (!instance || duringLaunch || getRoute() === instancePath(id)) return;
	// У обновления модпака свой тост.
	if (modpackUpdating(id)) return;
	if (finished.result === "installed") {
		toast.success(i18n.t("toasts.installed", { name: instance.name }), {
			key: `install:${id}`,
			action: {
				label: i18n.t("instance.play"),
				onClick: () => void launchInstance(id),
			},
		});
	} else if (finished.result === "failed") {
		toast.error(i18n.t("toasts.installFailed", { name: instance.name }), {
			key: `install:${id}`,
			description: errorText(finished.error ?? toAppError(null)),
			action: { label: i18n.t("common.open"), onClick: () => navigate(instancePath(id)) },
		});
	}
}

/** Итог продолженной работы. На странице сборки его видно и так, кроме неудачной починки. */
function showResumed(
	finished: InstallFinished,
	instance: Instance,
	work: NonNullable<Instance["unfinished"]>,
) {
	const { id, name } = instance;
	const onPage = getRoute() === instancePath(id);
	if (finished.result === "failed") {
		if (onPage && instance.installState === "failed") return;
		toast.error(i18n.t("toasts.resumeFailed", { name }), {
			key: `install:${id}`,
			description: installErrorText(finished.error ?? toAppError(null), instance),
			action: onPage
				? undefined
				: { label: i18n.t("common.open"), onClick: () => navigate(instancePath(id)) },
		});
		return;
	}
	if (finished.result !== "installed") return;
	const message =
		work === "update"
			? i18n.t("modpack.update.done", { version: instance.modpack?.versionNumber ?? "" })
			: work === "suspected"
				? i18n.t("toasts.repairFinished", { name })
				: i18n.t("toasts.installed", { name });
	toast.success(message, {
		key: `install:${id}`,
		description: work === "update" ? name : undefined,
		action: { label: i18n.t("instance.play"), onClick: () => void launchInstance(id) },
	});
}

/** Неудачная смена версии сборку не трогает: ошибка — тостом, а не блоком «Не удалось установить». */
function onVersionChanged(finished: InstallFinished, change: VersionChange, instance: Instance | undefined) {
	const id = finished.instanceId;
	const version = versionChangeLabel(change);
	set({
		versionChanges: without(state.versionChanges, id),
		progress: without(state.progress, id),
		cancelling: without(state.cancelling, id),
		installErrors:
			finished.result === "installed" ? without(state.installErrors, id) : state.installErrors,
	});
	if (!instance) return;
	if (finished.result === "installed") {
		toast.success(i18n.t("toasts.versionChanged", { name: instance.name, version }), {
			key: `install:${id}`,
		});
	} else if (finished.result === "failed") {
		toast.error(i18n.t("toasts.versionChangeFailed", { name: instance.name }), {
			key: `install:${id}`,
			description: errorText(finished.error ?? toAppError(null)),
		});
	}
}

function modpackUpdating(id: string) {
	const recent = Date.now() - 10_000;
	return getDownloads().items.some(
		(d) =>
			d.kind === "modpack" &&
			d.mode === "update" &&
			d.instanceId === id &&
			(d.finishedAt === undefined || d.finishedAt > recent),
	);
}

function onProcess(event: InstanceProcessEvent) {
	const id = event.instanceId;
	const key = copyKey(event.account);
	processSeen.add(pairKey(id, key));
	const current = processOf(id, key);
	if (event.state === "starting") {
		// Второе `starting` (сменился ник) — тот же запуск.
		if (!current || current.phase === "launching") setHomePick(id);
		if (event.account) {
			rememberAccount(id, event.account.id);
			rememberLaunchAccount(event.account.id);
		}
		set({
			processes: putCopy(state.processes, id, {
				key,
				phase: "starting",
				startedAt: current?.startedAt ?? null,
				account: event.account ?? current?.account ?? null,
			}),
		});
		return;
	}
	if (event.state === "running") {
		set({
			processes: putCopy(state.processes, id, {
				key,
				phase: "running",
				startedAt: current?.startedAt ?? Date.now(),
				account: event.account ?? current?.account ?? null,
				recovered: current?.recovered,
			}),
			progress: without(state.progress, id),
		});
		return;
	}
	// Ошибку запуска показывает `launchInstance`: команда вернула ту же.
	const startedAt = current?.startedAt ?? null;
	const account = event.account ?? current?.account ?? null;
	const ran = !event.error && (event.exitCode !== undefined || startedAt !== null);
	const seconds = event.durationSecs ?? (startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0);
	const processes = dropCopy(state.processes, id, key);
	set({
		processes,
		progress: processes[id] ? state.progress : without(state.progress, id),
		lastSessions: ran ? { ...state.lastSessions, [id]: seconds } : state.lastSessions,
		lastExits: ran
			? {
					...state.lastExits,
					[id]: {
						...state.lastExits[id],
						[key]: {
							key,
							exitCode: event.exitCode ?? null,
							crashed: Boolean(event.crashed),
							at: Date.now(),
							durationSecs: seconds,
							account,
							recovered: current?.recovered === true,
						},
					},
				}
			: state.lastExits,
	});
	if (!ran) return;
	const instanceName = findInstance(id)?.name ?? "";
	const name =
		account && showGameAccount(account, getAccounts())
			? i18n.t("toasts.sessionAs", { name: instanceName, nick: account.username })
			: instanceName;
	if (event.crashed) {
		const exitCode = event.exitCode ?? null;
		toast.error(i18n.t("toasts.crashed"), {
			key: `launch:${id}`,
			description: name,
			duration: 10000,
			action: {
				label: i18n.t("common.details"),
				onClick: () => void openCrashDialog(id, exitCode, key),
			},
		});
	} else if (seconds >= 60) {
		toast(i18n.t("toasts.session", { duration: formatDuration(seconds) }), { description: name });
	}
}

function onLog(event: LogBatch) {
	const pair = pairKey(event.instanceId, event.accountId);
	const tail = [...(logTails.get(pair) ?? []), ...event.lines];
	logTails.set(pair, tail.slice(-LOG_TAIL));
}

const unlisteners: Array<() => void> = [];
let started = false;
/** Копии (`pairKey`), по которым уже пришло `instance-process`: ответ `instances_running` их не трогает. */
const processSeen = new Set<string>();

function listen(subscribe: Promise<() => void>, name: string) {
	void subscribe
		.then((unlisten) => unlisteners.push(unlisten))
		.catch((err: unknown) => console.error(`Не удалось подписаться на ${name}`, err));
}

export function initInstances() {
	if (started) return;
	started = true;
	listen(instancesApi.onChanged(applyList), "instances-changed");
	listen(instancesApi.onInstallProgress(onProgress), "instance-install-progress");
	listen(instancesApi.onInstallFinished(onFinished), "instance-install-finished");
	listen(instancesApi.onProcess(onProcess), "instance-process");
	listen(instancesApi.onLog(onLog), "instance-log");
	unlisteners.push(subscribeDownloads(adoptVersionChanges));
	unlisteners.push(onAccountLogin(resumeLaunch));
	unlisteners.push(
		subscribeAccountDialogs(() => {
			// Окно входа закрыли без входа: запуск не продолжаем.
			if (pendingLaunch && !getAccountDialogs().add.open) pendingLaunch = null;
		}),
	);
	adoptVersionChanges();
	void reloadInstances();
	void restoreRunning();
}

/** Задачи смены версии, которые уже видели: устаревшая строка «Загрузок» не вернёт законченную смену. */
const adoptedChanges = new Set<string>();

/** Смена версии, начатая не отсюда (повтор из «Загрузок», окно перезагрузили), идёт тем же путём. */
function adoptVersionChanges() {
	let next: Record<string, VersionChange> | null = null;
	for (const task of getDownloads().items) {
		if (task.kind !== "instance_install" || !task.change || !task.instanceId) continue;
		if (task.state !== "queued" && task.state !== "running") continue;
		if (adoptedChanges.has(task.id)) continue;
		adoptedChanges.add(task.id);
		const current: Record<string, VersionChange> = next ?? state.versionChanges;
		if (current[task.instanceId]) continue;
		next = { ...current, [task.instanceId]: task.change };
	}
	if (next) set({ versionChanges: next });
}

/** Повтор смены версии мог закончиться раньше, чем «Загрузки» показали его в работе: берём самую новую задачу сборки. */
function missedVersionChange(id: string): VersionChange | null {
	let latest: Download | null = null;
	for (const task of getDownloads().items) {
		if (task.kind !== "instance_install" || task.instanceId !== id) continue;
		if (!latest || task.queuedAt > latest.queuedAt) latest = task;
	}
	if (!latest?.change || adoptedChanges.has(latest.id)) return null;
	adoptedChanges.add(latest.id);
	return latest.change;
}

/** Игры, запущенные до перезагрузки окна: ядро о них знает, интерфейс — нет. */
async function restoreRunning() {
	try {
		const running = await instancesApi.running();
		if (!running.length) return;
		let processes = state.processes;
		for (const game of running) {
			const key = copyKey(game.account);
			if (processes[game.instanceId]?.[key] || processSeen.has(pairKey(game.instanceId, key))) continue;
			const startedAt = Date.parse(game.startedAt);
			processes = putCopy(processes, game.instanceId, {
				key,
				phase: game.state,
				startedAt: Number.isNaN(startedAt) ? Date.now() : startedAt,
				account: game.account ?? null,
				recovered: game.recovered === true,
			});
		}
		set({ processes });
	} catch (err) {
		console.error("instances_running", err);
	}
}

export async function reloadInstances() {
	if (state.status !== "ready") set({ status: "loading", error: null });
	try {
		applyList(await instancesApi.list());
	} catch (err) {
		console.error("instances_list", err);
		if (state.status !== "ready") set({ status: "error", error: toAppError(err) });
	}
}

export function upsertInstance(instance: Instance) {
	upsert(instance);
}

function upsert(instance: Instance) {
	upsertMany([instance]);
}

function upsertMany(changed: Instance[]) {
	if (!changed.length) return;
	const byId = new Map(changed.map((i) => [i.id, i]));
	const next = state.instances.map((i) => byId.get(i.id) ?? i);
	for (const instance of changed) {
		if (!state.instances.some((i) => i.id === instance.id)) next.push(instance);
	}
	applyList(next);
}

export function statusOf(instance: Instance, store: InstancesStore = state): InstanceStatus {
	const copies = copiesOf(instance.id, store);
	if (copies.length) return copies.some((copy) => copy.phase === "running") ? "running" : "launching";
	switch (instance.installState) {
		case "installing":
			return store.progress[instance.id]?.stage === "queued" ? "queued" : "installing";
		case "failed":
			return "install_failed";
		default:
			return instance.installState;
	}
}

export type UnfinishedWork = "install" | "update" | "import";

/** Что продолжит `instance_install` вместо обычной установки; у запускающейся сборки — `null`. */
export function unfinishedWork(instance: Instance): UnfinishedWork | null {
	if (instance.installState !== "failed" || !instance.unfinished) return null;
	return instance.unfinished === "suspected" ? "install" : instance.unfinished;
}

export function isBusy(status: InstanceStatus) {
	return status === "queued" || status === "installing" || status === "launching" || status === "running";
}

export function stageText(instance: Instance, store: InstancesStore = state): string {
	const progress = store.progress[instance.id];
	const process = launchingCopy(instance.id, store);
	if (process && !progress) {
		return i18n.t(process.phase === "launching" ? "install.stage.verifying" : "install.stage.starting");
	}
	return installStageText(progress?.stage ?? "metadata", instance);
}

export function stageShortText(instance: Instance, store: InstancesStore = state): string {
	const progress = store.progress[instance.id];
	const process = launchingCopy(instance.id, store);
	if (process && !progress) {
		return i18n.t(
			process.phase === "launching" ? "install.stageShort.verifying" : "install.stageShort.starting",
		);
	}
	const stage = progress?.stage ?? "metadata";
	return stage === "processors"
		? i18n.t("install.stageShort.processors", { loader: LOADER_NAMES[instance.loader.kind] })
		: i18n.t(`install.stageShort.${stage}`);
}

function launchingCopy(id: string, store: InstancesStore): ProcessInfo | null {
	const copies = copiesOf(id, store);
	return copies.find((copy) => copy.phase !== "running") ?? copies[0] ?? null;
}

function installStageText(stage: InstallStage, instance: Instance): string {
	switch (stage) {
		case "java": {
			const major = instance.installed?.javaMajor ?? javaMajorFor(instance.gameVersion);
			return major
				? i18n.t("install.stage.java", { version: major })
				: i18n.t("install.stage.javaGeneric");
		}
		case "processors":
			return i18n.t("install.stage.loader", { loader: LOADER_NAMES[instance.loader.kind] });
		default:
			return i18n.t(`install.stage.${stage}`);
	}
}

export function progressValue(instance: Instance, store: InstancesStore = state): number | null {
	const progress = store.progress[instance.id];
	if (!progress || progress.stage === "queued") return null;
	return Math.min(1, Math.max(0, progress.percent / 100));
}

/* Действия. Ошибки показываются тостом. */

function showError(err: unknown) {
	toast.error(errorText(toAppError(err)));
}

/* Аккаунт игры. */

export function toGameAccount(account: Account): GameAccountInfo {
	return { id: account.id, uuid: account.uuid, username: account.username, kind: account.kind };
}

/** Ник показываем, когда есть что различать: аккаунтов несколько или игра идёт с уже удалённого. */
export function showGameAccount(account: GameAccountInfo | null, accounts: AccountsStore): boolean {
	// До загрузки списка не знаем, сколько аккаунтов: иначе ник мелькнёт и пропадёт.
	if (!account || accounts.status !== "ready") return false;
	return accounts.accounts.length >= 2 || soleAccount(accounts)?.id !== account.id;
}

/** Аккаунты идущих копий сборки, по порядку запуска. */
export function gameAccountsOf(id: string, store: InstancesStore = state): GameAccountInfo[] {
	return copiesOf(id, store).flatMap((copy) => (copy.account ? [copy.account] : []));
}

/** «Играть ещё»: сборка идёт, а среди 2+ аккаунтов есть ещё не играющий в ней. */
export function canPlayAgain(id: string, accounts: AccountsStore, store: InstancesStore = state): boolean {
	if (accounts.status !== "ready" || accounts.accounts.length < 2) return false;
	if (!copiesOf(id, store).some((copy) => copy.phase === "running")) return false;
	return accounts.accounts.some((account) => !processOf(id, account.id, store));
}

/** Можно ли сейчас войти в мир: в идущую сборку — ещё одной копией. */
export function canEnterWorld(
	instance: Instance,
	accounts: AccountsStore,
	store: InstancesStore = state,
): boolean {
	return (
		statusOf(instance, store) === "installed" ||
		(canPlayAgain(instance.id, accounts, store) && !copyStarting(instance.id, store))
	);
}

/** Сборки, которые сейчас идут или запускаются с этого аккаунта. */
export function gamesOfAccount(
	accountId: string,
	store: InstancesStore = state,
	exceptId?: string,
): Instance[] {
	return store.instances.filter((i) => i.id !== exceptId && processOf(i.id, accountId, store) !== null);
}

type LaunchOptions = {
	world?: string;
	/** Выбран в окне выбора аккаунта (или единственный). Без него при 2+ аккаунтах открывается окно. */
	accountId?: string;
};

/** Запуск, упёршийся во «Войти снова»: после входа этого аккаунта продолжается сам. */
let pendingLaunch: {
	instanceId: string;
	accountId: string;
	world?: string;
	returnFocus: HTMLElement | null;
} | null = null;

function askRelogin(account: Account, id: string, returnFocus: HTMLElement | null, world?: string) {
	openReloginDialog(account, returnFocus);
	pendingLaunch = { instanceId: id, accountId: account.id, world, returnFocus };
}

function resumeLaunch(accountId: string) {
	const pending = pendingLaunch;
	if (!pending || pending.accountId !== accountId) return;
	pendingLaunch = null;
	void launchInstance(pending.instanceId, pending.returnFocus, { accountId, world: pending.world });
}

/** `returnFocus` — куда вернуть фокус после диалога. Без `accountId` при 2+ аккаунтах — окно выбора аккаунта. */
export async function launchInstance(id: string, returnFocus?: HTMLElement | null, options?: LaunchOptions) {
	const accounts = getAccounts();
	if (!options?.accountId && accounts.status === "ready" && accounts.accounts.length >= 2) {
		openLaunchPick(id, options?.world ?? null, returnFocus ?? null);
		return;
	}
	const account = options?.accountId
		? (accounts.accounts.find((a) => a.id === options.accountId) ?? null)
		: soleAccount(accounts);
	if (!account) {
		openAddAccountDialog(returnFocus);
		return;
	}
	if (account.needsRelogin) {
		askRelogin(account, id, returnFocus ?? null, options?.world);
		return;
	}
	if (processOf(id, account.id)) {
		showSameAccountHere(account.username);
		return;
	}
	if (copyStarting(id)) {
		toast(i18n.t("launchPick.waitFirst"));
		return;
	}
	const another = hasProcess(id);
	toast.clear(`launch:${id}`);
	logTails.delete(pairKey(id, account.id));
	set({
		processes: putCopy(state.processes, id, {
			key: account.id,
			phase: "launching",
			startedAt: null,
			account: toGameAccount(account),
		}),
		installErrors: without(state.installErrors, id),
	});
	try {
		await instancesApi.launch(id, { world: options?.world, accountId: account.id });
		if (another) void warnMemory();
	} catch (err) {
		// Копию, до которой уже дошли события ядра, уберёт её `exited`.
		const processes =
			processOf(id, account.id)?.phase === "launching"
				? dropCopy(state.processes, id, account.id)
				: state.processes;
		set({ processes, progress: processes[id] ? state.progress : without(state.progress, id) });
		const error = toAppError(err);
		if (error.code === "needs_relogin") {
			const current = getAccounts().accounts.find((a) => a.id === account.id);
			if (current) askRelogin(current, id, returnFocus ?? null, options?.world);
			return;
		}
		if (error.code === "no_account") {
			openAddAccountDialog(returnFocus);
			return;
		}
		// Игру остановили, пока шла подготовка.
		if (error.code === "cancelled") return;
		if (error.code === "already_running" && error.details === "account") {
			showSameAccountHere(account.username);
			// Копия идёт, а мы о ней не знали.
			void restoreRunning();
			return;
		}
		if (error.code === "instance_busy" && error.details === "starting") {
			toast(i18n.t("launchPick.waitFirst"));
			return;
		}
		toast.error(errorText(error), { key: `launch:${id}`, ...launchToastAction(error, id) });
	}
}

function showSameAccountHere(nick: string) {
	toast.error(i18n.t("toasts.sameAccountHere", { nick }), {
		description: i18n.t("toasts.sameAccountHereHint"),
	});
}

/** Каждая копия берёт свою «память сборки»: больше 80 % ОЗУ — предупреждаем, запуск не держим. */
async function warnMemory() {
	const settings = await ensureMemoryInfo();
	const total = settings.memory.value?.totalMb;
	const fallback = defaultMemory(settings)?.maxMb;
	if (!total || !fallback) return;
	let used = 0;
	for (const { instanceId } of allCopies()) {
		used += findInstance(instanceId)?.memory?.maxMb ?? fallback;
	}
	if (used <= total * 0.8) return;
	toast.warning(i18n.t("toasts.memory"), {
		description: i18n.t("toasts.memoryHint", { used: formatMemory(used), total: formatMemory(total) }),
	});
}

export function isDiskProblem(error: AppError) {
	return error.code === "storage" || error.code === "disk_full" || error.code === "permission_denied";
}

function launchToastAction(error: AppError, id: string) {
	if (error.code === "files_missing") {
		return {
			sticky: true,
			action: { label: i18n.t("instance.repair"), onClick: () => void installInstance(id, "repair") },
		};
	}
	if (error.code === "java_not_found" || error.code === "java_invalid") {
		return { action: { label: i18n.t("install.javaSettings"), onClick: () => focusJavaSetting(id) } };
	}
	if (isDiskProblem(error)) {
		return {
			action: { label: i18n.t("install.openDataFolder"), onClick: () => void openAppFolder("data") },
		};
	}
	return undefined;
}

export const INSTANCE_JAVA_FIELD_ID = "instance-java";

let javaFocusSeq = 0;

/** Ведёт туда, где Java этой сборки можно поменять: своя Java — настройки сборки, общая — Настройки → «Java». */
export function focusJavaSetting(id: string) {
	const instance = state.instances.find((item) => item.id === id);
	const major = instance ? instanceJavaMajor(instance) : null;
	const globalMajor =
		instance && !instance.javaPath ? JAVA_MAJORS.find((item) => item === major) : undefined;
	const seq = ++javaFocusSeq;

	if (globalMajor === undefined) {
		setInstanceTab(id, "settings");
		const route = instancePath(id);
		navigate(route);
		waitForElement(seq, route, () => {
			const field = document.getElementById(INSTANCE_JAVA_FIELD_ID);
			return field?.closest(`[data-instance-id="${CSS.escape(id)}"]`) ? field : null;
		});
		return;
	}

	openSettings("java", settingsJavaFieldId(globalMajor), SETTINGS_JAVA_ROWS_ID);
}

/** Страница появляется после анимации ухода прежней: ждём до 10 с. */
function waitForElement(seq: number, route: string, find: () => HTMLElement | null) {
	let tries = 0;
	const tick = () => {
		if (seq !== javaFocusSeq || getRoute() !== route) return;
		const field = find();
		if (field) {
			field.scrollIntoView({ block: "center" });
			field.focus({ preventScroll: true });
			return;
		}
		if (++tries < 200) setTimeout(tick, 50);
	};
	setTimeout(tick, 0);
}

/** Прерванные работы, которые продолжили отсюда: у них свои тосты. */
const resuming = new Map<string, NonNullable<Instance["unfinished"]>>();
/** Сборки, которым исходный файл уже выбирали: снова не нашёлся — значит, файл не тот. */
const archiveChosen = new Set<string>();

/** Прерванную установку модпака, обновление или перенос ядро продолжит само. */
export async function installInstance(id: string, mode?: InstallMode, withArchive = false) {
	const unfinished = findInstance(id)?.unfinished;
	for (const kind of ["install", "launch", "archive"]) toast.clear(`${kind}:${id}`);
	if (unfinished) resuming.set(id, unfinished);
	else resuming.delete(id);
	if (withArchive) archiveChosen.add(id);
	else archiveChosen.delete(id);
	set({
		installErrors: without(state.installErrors, id),
		archives: without(state.archives, id),
	});
	try {
		await instancesApi.install(id, mode);
	} catch (err) {
		resuming.delete(id);
		showInstallError(id, err);
	}
}

/** Ошибка команды установки или повтора: без архива модпака предлагаем выбрать файл. */
export function showInstallError(id: string | undefined, err: unknown) {
	const error = toAppError(err);
	const instance = id === undefined ? undefined : findInstance(id);
	if (instance && isArchiveGone(error)) {
		noteArchive(instance);
		return;
	}
	const stuck = isVersionMismatch(error) || isPendingLost(error);
	// Что с этим делать, показывает страница сборки.
	if (instance && stuck) set({ installErrors: { ...state.installErrors, [instance.id]: error } });
	const elsewhere = instance && getRoute() !== instancePath(instance.id);
	toast.error(instance ? installErrorText(error, instance) : errorText(error), {
		key: id === undefined ? undefined : `install:${id}`,
		// Текст длинный.
		duration: stuck ? 12000 : undefined,
		action:
			stuck && elsewhere
				? { label: i18n.t("install.openInstance"), onClick: () => openInstancePage(instance.id) }
				: undefined,
	});
}

/** Ошибка «Повторить» у задачи модпака. Повторять нечего — строка в «Загрузках» больше не нужна. */
export function showRetryError(taskId: string, id: string | undefined, err: unknown) {
	const error = toAppError(err);
	if (!isNothingToRetry(error)) {
		showInstallError(id, err);
		return;
	}
	dropDownload(taskId);
	toast.info(i18n.t(error.code === "modpack_not_linked" ? "install.unlinked" : "install.nothingToRetry"), {
		key: id === undefined ? undefined : `install:${id}`,
	});
}

export function installErrorText(error: AppError, instance: Instance): string {
	// У переноса пропадает не файл, а папка, из которой копировали.
	if (instance.unfinished === "import" && error.code === "file_not_found")
		return i18n.t("install.sourceGone");
	// Сборку отвязали, а старая задача модпака осталась в «Загрузках».
	if (error.code === "modpack_not_linked") return i18n.t("install.unlinked");
	return errorText(error);
}

export function archiveText(instance: Instance, need: ArchiveNeed) {
	const link = instance.modpack;
	const pack = [link?.title, link?.versionNumber].filter(Boolean).join(" ") || instance.name;
	return {
		title: i18n.t(`install.archive.${need}.title`),
		description: i18n.t(`install.archive.${need}.description`, { pack }),
	};
}

/** Почему установка не удалась — одной фразой. */
export function failureText(instance: Instance, store: InstancesStore = state): string | null {
	const need = store.archives[instance.id];
	if (need) return archiveText(instance, need).title;
	const error = store.installErrors[instance.id];
	if (!error && unfinishedWork(instance)) return null;
	return installErrorText(error ?? toAppError(null), instance);
}

function noteArchive(instance: Instance) {
	showArchiveNeed(instance, archiveChosen.delete(instance.id) ? "wrong" : "missing");
}

function showArchiveNeed(instance: Instance, need: ArchiveNeed) {
	const { id } = instance;
	set({ archives: { ...state.archives, [id]: need } });
	const { title, description } = archiveText(instance, need);
	toast.warning(title, {
		key: `archive:${id}`,
		sticky: true,
		description,
		action: { label: i18n.t("install.archive.choose"), onClick: () => void chooseArchive(id) },
	});
}

/** Выбрать исходный файл модпака и продолжить ту же сборку. */
export async function chooseArchive(id: string) {
	const token = await pickArchive();
	const instance = findInstance(id);
	if (!token || !instance) return;
	const expected = instance.packArchive;
	if (expected && expected.toLowerCase() !== token.toLowerCase()) {
		showArchiveNeed(instance, "wrong");
		return;
	}
	await installInstance(id, instance.unfinished === "suspected" ? "repair" : undefined, true);
}

export type { VersionChange };

/** Новая версия ставится задачей установки; до её успеха сборка остаётся на прежней. */
function versionChangeLabel(change: VersionChange) {
	const loader = change.loader.kind === "vanilla" ? null : change.loader;
	return loader
		? `${change.gameVersion} · ${LOADER_NAMES[loader.kind]} ${loader.version ?? ""}`.trim()
		: `${change.gameVersion} · ${LOADER_NAMES.vanilla}`;
}

export async function changeInstanceVersion(id: string, change: VersionChange): Promise<boolean> {
	toast.clear(`install:${id}`);
	// До вызова: ядро шлёт события задачи раньше ответа команды.
	set({ versionChanges: { ...state.versionChanges, [id]: change } });
	try {
		await instancesApi.changeVersion(id, change);
		return true;
	} catch (err) {
		set({ versionChanges: without(state.versionChanges, id) });
		showError(err);
		return false;
	}
}

export async function cancelInstall(id: string) {
	set({ cancelling: { ...state.cancelling, [id]: true } });
	try {
		await instancesApi.cancelInstall(id);
	} catch (err) {
		set({ cancelling: without(state.cancelling, id) });
		showError(err);
	}
}

/** Без `accountId` — все копии сборки. */
export async function stopInstance(id: string, accountId?: string): Promise<boolean> {
	try {
		await instancesApi.kill(id, accountId);
		return true;
	} catch (err) {
		showError(err);
		return false;
	}
}

/** Все копии всех сборок; ошибку показываем одну. */
export async function stopAllGames(): Promise<boolean> {
	const results = await Promise.allSettled(Object.keys(state.processes).map((id) => instancesApi.kill(id)));
	const failed = results.find((result) => result.status === "rejected");
	if (failed) showError(failed.reason);
	return !failed;
}

export async function openInstanceFolder(id: string, sub?: InstanceSubfolder, select?: string) {
	try {
		await instancesApi.openFolder(id, { sub, select });
	} catch (err) {
		console.error("instance_open_folder", err);
		toast.error(i18n.t("common.openFolderFailed"));
	}
}

export async function updateInstance(id: string, patch: InstancePatch): Promise<Instance | null> {
	try {
		const instance = await instancesApi.update(id, patch);
		upsert(instance);
		return instance;
	} catch (err) {
		showError(err);
		return null;
	}
}

/** Ошибку пробрасывает: диалог остаётся открытым. */
export async function createInstance(args: Parameters<typeof instancesApi.create>[0]): Promise<Instance> {
	const instance = await instancesApi.create(args);
	upsert(instance);
	void installInstance(instance.id);
	return instance;
}

/** Если сборку теперь не видно на странице «Сборки» — тост. Ошибку пробрасывает. */
export async function moveInstanceToGroup(id: string, group: string | null) {
	const updated = await instancesApi.update(id, { group });
	upsert(updated);
	flashFolder(folderPick(updated.group));
	const probe = getGroupVisibilityProbe();
	if (probe && probe(updated)) return;
	toast(
		updated.group
			? i18n.t("groups.toast.moved", { name: updated.name, group: updated.group })
			: i18n.t("groups.toast.removed", { name: updated.name }),
	);
}

/** По одной: при ошибке уже перенесённые остаются. Папка открывается, когда переехали все. */
export async function moveInstancesToGroup(ids: string[], group: string) {
	let target = group;
	for (const id of ids) {
		const updated = await instancesApi.update(id, { group: target });
		upsert(updated);
		// Ядро могло взять написание существующей группы — остальные идут туда же.
		if (updated.group) target = updated.group;
	}
	selectFolder(folderPick(target));
}

/** При `storage` часть сборок могла измениться — список перечитывается. */
export async function renameGroup(from: string, to: string) {
	const target = findGroup(state.instances, to) ?? normalizeGroupName(to);
	const finish = beginGroupRename(from, target);
	try {
		upsertMany(await instancesApi.renameGroup(from, to));
		finish(true);
	} catch (err) {
		const error = toAppError(err);
		// Часть сборок могла переехать: выбранной остаётся папка с новым именем.
		finish(error.code === "storage");
		if (error.code === "storage") void reloadInstances();
		throw error;
	}
}

export async function removeGroup(name: string) {
	try {
		upsertMany(await instancesApi.removeGroup(name));
	} catch (err) {
		const error = toAppError(err);
		if (error.code === "storage") void reloadInstances();
		throw error;
	}
}

export async function duplicateInstance(id: string) {
	const source = findInstance(id);
	if (!source) return;
	const name = uniqueName(i18n.t("instance.copyName", { name: source.name }).slice(0, 64));
	try {
		const copy = await instancesApi.duplicate(id, name);
		upsert(copy);
		toast.success(i18n.t("toasts.duplicated"), {
			description: copy.name,
			action: { label: i18n.t("common.open"), onClick: () => navigate(instancePath(copy.id)) },
		});
	} catch (err) {
		showError(err);
	}
}

/** Ошибку отдаёт: её показывает окно удаления. */
export async function removeInstance(id: string, allowPermanent: boolean): Promise<AppError | null> {
	const instance = findInstance(id);
	try {
		await instancesApi.remove(id, allowPermanent);
		applyList(state.instances.filter((i) => i.id !== id));
		for (const pair of [...logTails.keys()]) if (pair.startsWith(`${id}\n`)) logTails.delete(pair);
		forgetAccount(id);
		if (instance) toast(i18n.t("toasts.deleted", { name: instance.name }));
		return null;
	} catch (err) {
		return toAppError(err);
	}
}

export function uniqueName(base: string, instances: Instance[] = state.instances): string {
	const taken = new Set(instances.map((i) => i.name.toLocaleLowerCase()));
	if (!taken.has(base.toLocaleLowerCase())) return base;
	for (let n = 2; ; n++) {
		const candidate = `${base} (${n})`;
		if (!taken.has(candidate.toLocaleLowerCase())) return candidate;
	}
}

export function compareRecent(a: Instance, b: Instance): number {
	const pa = a.lastPlayedAt ? Date.parse(a.lastPlayedAt) : 0;
	const pb = b.lastPlayedAt ? Date.parse(b.lastPlayedAt) : 0;
	if (pa !== pb) return pb - pa;
	return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export const subscribeInstances = subscribe;

export function useInstances(): InstancesStore {
	return useSyncExternalStore(subscribe, () => state);
}

export function getInstances(): InstancesStore {
	return state;
}

export function useNow(active: boolean, interval = 60_000): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		const update = () => setNow(Date.now());
		const timer = setInterval(update, interval);
		const frame = requestAnimationFrame(update);
		return () => {
			clearInterval(timer);
			cancelAnimationFrame(frame);
		};
	}, [active, interval]);
	return now;
}

/* Диалоги сборок открываются с разных страниц и из тостов, поэтому общие. */

/** `stopMany` — остановка, когда идёт несколько копий: список копий. */
export type InstanceDialogKind =
	"create" | "rename" | "reinstall" | "remove" | "stop" | "stopMany" | "stopAll" | "crash";

export type CreatePreset = {
	gameVersion?: string;
	loader?: LoaderKind;
	/** Нет — обложка по умолчанию. */
	cover?: InstanceCover;
	/** Только на эту сессию диалога. */
	showSnapshots?: boolean;
	group?: string;
	afterCreate?: (instance: Instance) => void;
};

export type InstanceDialogs = {
	open: boolean;
	kind: InstanceDialogKind | null;
	instanceId: string | null;
	/** Меняется при каждом открытии: содержимое диалога начинается заново. */
	session: number;
	crash: {
		/** Копия игры; `null` — неизвестна. */
		key: string | null;
		exitCode: number | null;
		lines: string[];
		account: GameAccountInfo | null;
		recovered: boolean;
	} | null;
	leaveAfterRemove: boolean;
	returnFocus: HTMLElement | null;
	createPreset: CreatePreset | null;
	/** `stop` с одной копией: какую останавливать, даже если за это время запустится вторая. */
	stopKey: string | null;
};

let dialogs: InstanceDialogs = {
	open: false,
	kind: null,
	instanceId: null,
	session: 0,
	crash: null,
	leaveAfterRemove: false,
	returnFocus: null,
	createPreset: null,
	stopKey: null,
};
const dialogListeners = new Set<() => void>();

function setDialogs(next: InstanceDialogs) {
	dialogs = next;
	for (const listener of dialogListeners) listener();
}

export function openInstanceDialog(
	kind: Exclude<InstanceDialogKind, "crash" | "stopMany">,
	instanceId: string | null,
	options?: {
		returnFocus?: HTMLElement | null;
		leaveAfterRemove?: boolean;
		createPreset?: CreatePreset | null;
		/** `stop` одной копии — даже если у сборки идут другие. */
		stopKey?: string;
	},
) {
	if (kind === "create") revalidateVersions();
	const copies = kind === "stop" && instanceId ? copiesOf(instanceId) : [];
	const single = options?.stopKey !== undefined;
	setDialogs({
		open: true,
		kind: !single && copies.length > 1 ? "stopMany" : kind,
		stopKey: options?.stopKey ?? (copies.length === 1 ? copies[0].key : null),
		instanceId,
		session: dialogs.session + 1,
		crash: null,
		leaveAfterRemove: options?.leaveAfterRemove ?? false,
		returnFocus: options?.returnFocus ?? (document.activeElement as HTMLElement | null),
		createPreset: kind === "create" ? (options?.createPreset ?? null) : null,
	});
}

export function openCreateInstanceDialog(returnFocus?: HTMLElement | null, preset?: CreatePreset) {
	openInstanceDialog("create", null, { returnFocus, createPreset: preset ?? null });
}

/** «Остановить все»: все копии всех сборок. */
export function openStopAllDialog(returnFocus?: HTMLElement | null) {
	setDialogs({
		...dialogs,
		open: true,
		kind: "stopAll",
		instanceId: null,
		session: dialogs.session + 1,
		crash: null,
		leaveAfterRemove: false,
		returnFocus: returnFocus ?? (document.activeElement as HTMLElement | null),
		createPreset: null,
		stopKey: null,
	});
}

function logText(line: LogLine) {
	return line.time ? `[${line.time}] ${line.text}` : line.text;
}

/** `key` — копия игры; без него — последняя вышедшая. */
export async function openCrashDialog(id: string, exitCode: number | null, key?: string) {
	const exit = lastExitOf(id, key);
	const copy = key ?? exit?.key;
	let lines = (copy !== undefined ? (logTails.get(pairKey(id, copy)) ?? []) : []).map(logText);
	try {
		const log = await instancesApi.log(id, copy);
		if (log.length) lines = log.slice(-LOG_TAIL).map(logText);
	} catch (err) {
		console.error("instance_log", err);
	}
	setDialogs({
		open: true,
		kind: "crash",
		instanceId: id,
		session: dialogs.session + 1,
		crash: {
			key: copy ?? null,
			exitCode,
			lines,
			account: exit?.account ?? null,
			recovered: exit?.recovered === true,
		},
		leaveAfterRemove: false,
		returnFocus: null,
		createPreset: null,
		stopKey: null,
	});
}

export function closeInstanceDialog() {
	setDialogs({ ...dialogs, open: false });
}

/** На Главной: выбранная клетка полки, название в карточке или «Создать сборку». */
function homeFocusTarget(): HTMLElement | null {
	const item = document.querySelector<HTMLElement>('[data-home-item][aria-checked="true"]');
	if (item) return item;
	const titles = [...document.querySelectorAll<HTMLElement>("[data-home-title]")];
	return titles.find((node) => node.dataset.homeTitle !== dialogs.instanceId) ?? null;
}

export function restoreInstanceDialogFocus(event: Event) {
	// Сборки уже нет: её кнопка исчезла или доигрывает уход.
	const removed = dialogs.kind === "remove" && !state.instances.some((i) => i.id === dialogs.instanceId);
	const lost = removed || !dialogs.returnFocus?.isConnected;
	const target = (lost && homeFocusTarget()) || dialogs.returnFocus;
	if (!target?.isConnected) return;
	event.preventDefault();
	target.focus();
}

function subscribeDialogs(listener: () => void) {
	dialogListeners.add(listener);
	return () => dialogListeners.delete(listener);
}

export function useInstanceDialogs(): InstanceDialogs {
	return useSyncExternalStore(subscribeDialogs, () => dialogs);
}

export function getInstanceDialogs(): InstanceDialogs {
	return dialogs;
}

/* С какого аккаунта сборку запускали последний раз: ядро этого не хранит. */

const LAST_ACCOUNTS_KEY = "instance-accounts";
// Устаревшая настройка «Предупреждать о второй игре с того же аккаунта»: её заменило окно выбора аккаунта.
writeStorage("warn-same-account", null);

function readLastAccounts(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(readStorage(LAST_ACCOUNTS_KEY) ?? "{}");
		return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
	} catch {
		return {};
	}
}

function rememberAccount(instanceId: string, accountId: string) {
	const all = readLastAccounts();
	if (all[instanceId] === accountId) return;
	writeStorage(LAST_ACCOUNTS_KEY, JSON.stringify({ ...all, [instanceId]: accountId }));
}

function forgetAccount(instanceId: string) {
	const all = readLastAccounts();
	if (!(instanceId in all)) return;
	delete all[instanceId];
	writeStorage(LAST_ACCOUNTS_KEY, JSON.stringify(all));
}

export function lastAccountOf(instanceId: string): string | null {
	return readLastAccounts()[instanceId] ?? null;
}

/* Окно «Играть в {name}»: выбор аккаунта при 2+ аккаунтах. */

export type LaunchPick = {
	open: boolean;
	session: number;
	instanceId: string | null;
	world: string | null;
	returnFocus: HTMLElement | null;
};

let launchPick: LaunchPick = {
	open: false,
	session: 0,
	instanceId: null,
	world: null,
	returnFocus: null,
};
const launchPickListeners = new Set<() => void>();

function setLaunchPick(next: LaunchPick) {
	launchPick = next;
	for (const listener of launchPickListeners) listener();
}

function openLaunchPick(instanceId: string, world: string | null, returnFocus: HTMLElement | null) {
	setLaunchPick({
		open: true,
		session: launchPick.session + 1,
		instanceId,
		world,
		returnFocus: returnFocus ?? (document.activeElement as HTMLElement | null),
	});
}

export function closeLaunchPick() {
	setLaunchPick({ ...launchPick, open: false });
}

export function useLaunchPick(): LaunchPick {
	return useSyncExternalStore(
		(listener) => {
			launchPickListeners.add(listener);
			return () => launchPickListeners.delete(listener);
		},
		() => launchPick,
	);
}

import.meta.hot?.dispose(() => {
	for (const unlisten of unlisteners) unlisten();
});
