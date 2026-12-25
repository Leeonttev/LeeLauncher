import { useSyncExternalStore } from "react";
import { toast } from "@/lib/toast";
import {
	catalogApi,
	contentApi,
	downloadsApi,
	type AlsoOn,
	type ContentInstallState,
	type ContentItem,
	type ContentSource,
	type ContentType,
	type Download,
	type FailedSource,
	type Instance,
	type InstallRequest,
	type InstallResult,
	type ProjectHit,
	type ResolveView,
} from "@/lib/api";
import {
	checkContentUpdates,
	fileRef,
	getContentCache,
	loadContent,
	uniqueFailures,
	type InstanceContent,
} from "@/lib/content";
import {
	addDownload,
	getDownloads,
	isDone,
	onTaskGone,
	subscribeDownloads,
	type DownloadsStore,
} from "@/lib/downloads";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { SOURCE_NAMES, instanceLoaders } from "@/lib/catalog";
import { formatList } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { getInstances, statusOf, type InstancesStore } from "@/lib/instances";
import type { InstanceWorlds } from "@/lib/worlds";
import { LOADER_NAMES } from "@/lib/loaders";
import { loadManual, openManualDialog } from "@/lib/manual";

export type ProjectRef = {
	source: ContentSource;
	id: string;
	title: string;
	type: ContentType;
	iconUrl: string | null;
	gameVersions?: string[];
	loaders?: string[];
	siteOnly?: boolean;
	/** Стоит двойник — кнопка показывает «Установлен». */
	alsoOn?: AlsoOn[];
};

export function projectRefOf(
	hit: ProjectHit,
	type: ContentType,
): ProjectRef & { install?: ContentInstallState } {
	return {
		source: hit.source,
		id: hit.id,
		title: hit.title,
		type,
		iconUrl: hit.iconUrl,
		gameVersions: hit.gameVersions,
		loaders: hit.loaders,
		siteOnly: hit.siteOnly,
		install: hit.install,
		alsoOn: hit.alsoOn,
	};
}

export type InstallTarget = {
	instanceId: string;
	project: ProjectRef;
	/** Нет — лучшая подходящая. */
	versionId?: string;
	world?: string;
};

export type DepsDialog = {
	open: boolean;
	session: number;
	target: InstallTarget | null;
	view: ResolveView | null;
	returnFocus: HTMLElement | null;
};

/** `versionId: null` — версия ещё не выбрана (лучшая подходящая) или их несколько. */
type Pending = { versionId: string | null };
type PendingError = { error: AppError; versionId: string | null; retry: () => void };

type UiState = {
	/** Ключ `сборка:проект`; проверять наличие ключа. */
	pending: Record<string, Pending>;
	/** Ошибка до появления задачи загрузок. */
	errors: Record<string, PendingError>;
	dialog: DepsDialog;
};

let ui: UiState = {
	pending: {},
	errors: {},
	dialog: { open: false, session: 0, target: null, view: null, returnFocus: null },
};
const listeners = new Set<() => void>();

function set(next: Partial<UiState>) {
	ui = { ...ui, ...next };
	for (const listener of listeners) listener();
}

function keyOf(instanceId: string, projectId: string) {
	return `${instanceId}:${projectId}`;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
	if (!(key in record)) return record;
	const next = { ...record };
	delete next[key];
	return next;
}

function requestOf(target: InstallTarget, optional?: string[]): InstallRequest {
	return {
		source: target.project.source,
		projectId: target.project.id,
		versionId: target.versionId,
		type: target.project.type,
		world: target.world,
		optional: optional?.length ? optional : undefined,
	};
}

type TrackInfo = { instanceId: string; title: string; key: string };

function toastKey(key: string) {
	return `content:${key}`;
}

/* Задачи загрузок, запущенные отсюда: по их завершению — тосты. */
const tracked = new Map<string, TrackInfo>();
let trackingStarted = false;

function ensureTracking() {
	if (trackingStarted) return;
	trackingStarted = true;
	subscribeDownloads(() => {
		if (!tracked.size) return;
		for (const download of getDownloads().items) {
			const info = tracked.get(download.id);
			if (!info || !isDone(download)) continue;
			tracked.delete(download.id);
			onTaskDone(download, info);
		}
	});
}

function gameRunning(instanceId: string) {
	const store = getInstances();
	const instance = store.instances.find((i) => i.id === instanceId);
	return instance ? statusOf(instance, store) === "running" : false;
}

function onTaskDone(download: Download, info: TrackInfo) {
	void loadContent(info.instanceId);
	if (download.state === "failed") {
		const shown = toast.error(errorText(download.error ?? toAppError(null)), {
			key: toastKey(info.key),
			sticky: true,
			action: {
				label: i18n.t("catalog.install.retry"),
				onClick: () => void retryTask(download.id, info),
			},
		});
		onTaskGone(download.id, () => toast.clear(toastKey(info.key), shown));
		return;
	}
	toast.clear(toastKey(info.key));
	if (gameRunning(info.instanceId)) toast(i18n.t("catalog.install.restartHint", { title: info.title }));
}

async function retryTask(id: string, info: TrackInfo) {
	toast.clear(toastKey(info.key));
	try {
		startTracking(await downloadsApi.retry(id), info, id);
	} catch (err) {
		toast.error(errorText(toAppError(err)), { key: toastKey(info.key) });
	}
}

function startTracking(download: Download, info: TrackInfo, replaces?: string) {
	ensureTracking();
	addDownload(download, replaces);
	// `downloads-changed` мог прийти раньше ответа команды — задача уже завершилась.
	const current = getDownloads().items.find((d) => d.id === download.id);
	if (current && isDone(current)) onTaskDone(current, info);
	else tracked.set(download.id, info);
}

function begin(key: string, versionId: string | null) {
	toast.clear(toastKey(key));
	set({ pending: { ...ui.pending, [key]: { versionId } }, errors: without(ui.errors, key) });
}

function failed(key: string, versionId: string | null, err: unknown, retry: () => void) {
	const error = toAppError(err);
	set({
		pending: without(ui.pending, key),
		errors: { ...ui.errors, [key]: { error, versionId, retry } },
	});
	toast.error(errorText(error), {
		key: toastKey(key),
		sticky: true,
		action: { label: i18n.t("catalog.install.retry"), onClick: retry },
	});
}

/** `pass` — передать файлы «только с сайта» в сеанс: у `content_install` их ещё нет в ждущих. */
function applyResult(
	result: InstallResult,
	info: TrackInfo,
	pass: boolean,
	returnFocus?: HTMLElement | null,
	targets: ContentItem[] = [],
) {
	const { instanceId } = info;
	if (result.download) startTracking(result.download, info);
	if (result.manual.length)
		void openManualDialog(instanceId, pass ? result.manual : undefined, returnFocus);
	else if (!result.download) {
		void loadContent(instanceId);
		// Обновлять было нечего: записанное обновление ядро сняло — ищем настоящее заново.
		if (!pass && !result.failedSources?.length) void checkContentUpdates(instanceId, true);
	}
	if (!pass && result.manual.length) void loadManual(instanceId);
	const text = failuresText(
		uniqueFailures(result.failedSources),
		(source) => sourceTotal(targets, source, "update"),
		"update",
	);
	if (text) toast.warning(text);
}

/** Сколько файлов каталога нужно было проверить или обновить; при обновлении файл с `update.via` относится к `via`. */
export function sourceTotal(items: ContentItem[], source: ContentSource, mode: "check" | "update") {
	return items.filter(
		(item) =>
			(mode === "update" ? (item.update?.via ?? item.project?.source) : item.project?.source) ===
			source,
	).length;
}

/**
 * Текст о каталогах, которые не ответили. Подстраховка другим каталогом (`coveredBy`) называется отдельно;
 * `total` — сколько файлов каталога было нужно, чтобы сказать «остальные не проверены».
 */
export function failuresText(
	failed: FailedSource[],
	total: (source: ContentSource) => number,
	mode: "check" | "update",
): string | null {
	if (!failed.length) return null;
	if (!failed.some((f) => (f.coveredBy?.files ?? 0) > 0)) {
		const names = failed.map((f) => SOURCE_NAMES[f.source]);
		if (mode === "check")
			return names.length === 1
				? i18n.t("content.sourceUnreachable", { source: names[0] })
				: i18n.t("content.sourcesUnreachable", { sources: formatList(names) });
		return names.length === 1
			? i18n.t("content.updateSkipped", { source: names[0] })
			: i18n.t("content.updateSkippedMany", { sources: formatList(names) });
	}
	return failed
		.map((f) => {
			const source = SOURCE_NAMES[f.source];
			const covered = f.coveredBy;
			if (!covered || covered.files <= 0)
				return mode === "check"
					? i18n.t("content.sourceUnreachable", { source })
					: i18n.t("content.updateSkipped", { source });
			const args = { source, via: SOURCE_NAMES[covered.source], count: covered.files };
			if (covered.files >= total(f.source)) return i18n.t("content.sourceCovered", args);
			return mode === "check"
				? i18n.t("content.sourceCoveredPartial", args)
				: i18n.t("content.updateCoveredPartial", args);
		})
		.join("; ");
}

async function runInstall(target: InstallTarget, optional?: string[], returnFocus?: HTMLElement | null) {
	const key = keyOf(target.instanceId, target.project.id);
	const versionId = target.versionId ?? null;
	begin(key, versionId);
	try {
		const result = await catalogApi.install(target.instanceId, requestOf(target, optional));
		set({ pending: without(ui.pending, key) });
		applyResult(
			result,
			{ instanceId: target.instanceId, title: target.project.title, key },
			true,
			returnFocus,
		);
	} catch (err) {
		failed(key, versionId, err, () => void runInstall(target, optional));
	}
}

export function manualDependencies(view: ResolveView) {
	return view.manual.filter(
		(file) => !(file.source === view.project.source && file.projectId === view.project.id),
	);
}

/** Проект уже ставится в сборку (запрос, окно зависимостей или задача): вторую версию не запускаем. */
function projectBusy(instanceId: string, project: ProjectRef) {
	if (keyOf(instanceId, project.id) in ui.pending) return true;
	const dialog = ui.dialog.open ? ui.dialog.target : null;
	if (dialog?.instanceId === instanceId && dialog.project.id === project.id) return true;
	const downloads = getDownloads();
	return projectIds(project).some((id) => activeTask(downloads, instanceId, id));
}

/** Окно зависимостей — только если есть что выбрать, конфликты, недостающее или файлы «только с сайта». */
export async function installProject(target: InstallTarget, returnFocus?: HTMLElement | null) {
	if (projectBusy(target.instanceId, target.project)) return;
	const key = keyOf(target.instanceId, target.project.id);
	const versionId = target.versionId ?? null;
	begin(key, versionId);
	let view: ResolveView;
	try {
		view = await catalogApi.resolve(target.instanceId, requestOf(target));
	} catch (err) {
		failed(key, versionId, err, () => void installProject(target));
		return;
	}
	set({ pending: without(ui.pending, key) });
	if (
		view.optional.length ||
		view.conflicts.length ||
		view.missing.length ||
		manualDependencies(view).length
	) {
		set({
			dialog: {
				open: true,
				session: ui.dialog.session + 1,
				target,
				view,
				returnFocus: returnFocus ?? (document.activeElement as HTMLElement | null),
			},
		});
		return;
	}
	await runInstall(target, undefined, returnFocus);
}

export function confirmDeps(optional: string[]) {
	const { target, returnFocus } = ui.dialog;
	set({ dialog: { ...ui.dialog, open: false } });
	if (target) void runInstall(target, optional, returnFocus);
}

export function closeDepsDialog() {
	set({ dialog: { ...ui.dialog, open: false } });
}

export async function updateProjectItem(
	instanceId: string,
	item: ContentItem,
	returnFocus?: HTMLElement | null,
) {
	const projectId = item.project?.id;
	if (!projectId) return;
	const key = keyOf(instanceId, projectId);
	const versionId = item.update?.versionId ?? null;
	begin(key, versionId);
	try {
		const result = await contentApi.update(instanceId, [fileRef(item)]);
		set({ pending: without(ui.pending, key) });
		applyResult(
			result,
			{ instanceId, title: item.project?.title ?? item.file, key },
			false,
			returnFocus,
			[item],
		);
	} catch (err) {
		failed(key, versionId, err, () => void updateProjectItem(instanceId, item, returnFocus));
	}
}

export function updateAllKey(instanceId: string) {
	return keyOf(instanceId, "*");
}

export async function updateAllContent(instanceId: string, returnFocus?: HTMLElement | null) {
	const key = updateAllKey(instanceId);
	if (key in ui.pending) return;
	begin(key, null);
	const entry = getContentCache()[instanceId];
	const targets = entry?.status === "ready" ? entry.items.filter((item) => item.update) : [];
	try {
		const result = await contentApi.update(instanceId);
		set({ pending: without(ui.pending, key) });
		applyResult(
			result,
			{ instanceId, title: result.download?.content?.projectTitle ?? "", key },
			false,
			returnFocus,
			targets,
		);
	} catch (err) {
		failed(key, null, err, () => void updateAllContent(instanceId, returnFocus));
	}
}

export function contentBusy(ui: UiState, downloads: DownloadsStore, instanceId: string, projectId: string) {
	if (keyOf(instanceId, projectId) in ui.pending || updateAllKey(instanceId) in ui.pending) return true;
	return downloads.items.some(
		(d) =>
			d.kind === "content" &&
			d.instanceId === instanceId &&
			(d.state === "queued" || d.state === "running") &&
			(d.content?.projectId === projectId || (d.content?.action === "update" && !d.content.projectId)),
	);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useInstallUi(): UiState {
	return useSyncExternalStore(subscribe, () => ui);
}

/* Состояние кнопки установки */

export type InstallButtonState =
	| { kind: "pick" }
	/** `replaces` — у строки версии: какую установленную версию она заменит. */
	| { kind: "install"; replaces?: string | null }
	| { kind: "installing"; percent: number | null }
	/** Ставится другая версия этого проекта; `versionNumber` — какая, если известно. */
	| { kind: "busy"; versionNumber: string | null }
	| { kind: "installed"; item: ContentItem | null }
	| { kind: "update"; item: ContentItem | null }
	/** `null` — нужен загрузчик модов (ванильная сборка). */
	| { kind: "incompatible"; target: string | null }
	| { kind: "error"; error: AppError; retry: () => void }
	| { kind: "waitInstance" }
	| { kind: "siteOnly" };

export type Incompatibility = { kind: "needs_loader" } | { kind: "no_version"; target: string };

/** Оценка по спискам проекта, без запроса к ядру; точный ответ — `install` в результатах поиска. */
export function incompatibilityOf(
	project: { type: ContentType; gameVersions?: string[]; loaders?: string[] },
	instance: Instance,
): Incompatibility | null {
	const needsLoader = project.type === "mod" || project.type === "shader";
	if (needsLoader && instance.loader.kind === "vanilla") return { kind: "needs_loader" };
	const versions = project.gameVersions ?? [];
	if (versions.length && !versions.includes(instance.gameVersion))
		return { kind: "no_version", target: instance.gameVersion };
	const loaders = project.loaders ?? [];
	if (
		project.type === "mod" &&
		loaders.length &&
		!instanceLoaders("mod", instance).some((l) => loaders.includes(l))
	)
		return { kind: "no_version", target: LOADER_NAMES[instance.loader.kind] };
	return null;
}

/** `null` — нужен загрузчик, `undefined` — подходит. */
function incompatibleTarget(
	state: ContentInstallState | undefined,
	instance: Instance,
): string | null | undefined {
	if (state?.kind !== "incompatible") return undefined;
	if (state.reason === "needs_loader") return null;
	if (state.reason === "loader") return LOADER_NAMES[instance.loader.kind];
	return instance.gameVersion;
}

function projectIds(project: ProjectRef) {
	return [project.id, ...(project.alsoOn ?? []).map((twin) => twin.id)];
}

/** Все файлы проекта в сборке, из любого каталога: датапак бывает в нескольких мирах. */
export function projectItems(
	content: InstanceContent | null | undefined,
	project: ProjectRef,
): ContentItem[] {
	if (content?.status !== "ready") return [];
	const ids = projectIds(project);
	return content.items.filter((item) => item.project && ids.includes(item.project.id));
}

function activeTask(downloads: DownloadsStore, instanceId: string, projectId: string) {
	return downloads.items.find(
		(d) =>
			d.kind === "content" &&
			d.instanceId === instanceId &&
			d.content?.projectId === projectId &&
			(d.state === "queued" || d.state === "running"),
	);
}

function failedTask(downloads: DownloadsStore, instanceId: string, projectId: string) {
	return downloads.items.find(
		(d) =>
			d.kind === "content" &&
			d.instanceId === instanceId &&
			d.content?.projectId === projectId &&
			d.state === "failed",
	);
}

/**
 * С `versionId` — кнопка строки версии: «Установлена» — только если стоит именно эта версия,
 * спиннер — только у версии, которая ставится, у остальных строк — «занято».
 */
export function installButtonState(args: {
	project: ProjectRef & { install?: ContentInstallState };
	instance: Instance | null;
	instances: InstancesStore;
	content: InstanceContent | null;
	worlds?: InstanceWorlds | null;
	downloads: DownloadsStore;
	ui: UiState;
	versionId?: string;
	versionInstalled?: boolean;
}): InstallButtonState {
	const { project, instance, content, downloads, versionId } = args;
	if (!instance) return { kind: "pick" };
	const status = statusOf(instance, args.instances);
	if (status === "queued" || status === "installing") return { kind: "waitInstance" };

	const key = keyOf(instance.id, project.id);
	const twins = project.alsoOn ?? [];
	// Проект мог встать из другого каталога.
	const items = projectItems(content, project);
	const item =
		items.find((i) => i.update) ?? items.find((i) => i.project?.id === project.id) ?? items[0] ?? null;
	const ready = content?.status === "ready";
	// `version.installed` из списка версий после установки не перечитывается: верим ему, пока нет списка сборки.
	const rowInstalled =
		versionId !== undefined &&
		project.type !== "world" &&
		(items.some((i) => i.project?.versionId === versionId) || (!ready && Boolean(args.versionInstalled)));

	const task = projectIds(project)
		.map((id) => activeTask(downloads, instance.id, id))
		.find(Boolean);
	const pending = key in args.ui.pending ? args.ui.pending[key] : undefined;
	if (task || pending) {
		const installing: InstallButtonState = {
			kind: "installing",
			percent: task?.state === "running" ? task.percent : null,
		};
		if (versionId === undefined) return installing;
		// `undefined` — ядро версию не сообщает; `null` — лучшая версия ещё выбирается.
		const busyVersion = task ? task.content?.versionId : pending?.versionId;
		if (busyVersion === versionId) return installing;
		if (rowInstalled) return { kind: "installed", item };
		return { kind: "busy", versionNumber: task?.content?.versionNumber ?? null };
	}

	if (project.type === "world") {
		// Мир ставится копией; «Установлен» — если в сборке есть мир из этого проекта.
		const worlds = args.worlds;
		const placed =
			worlds?.status === "ready"
				? worlds.items.some(
						(w) => w.source?.projectId === project.id && w.source.source === project.source,
					)
				: project.install?.kind === "installed";
		if (placed && versionId === undefined) return { kind: "installed", item: null };
	} else if (versionId !== undefined) {
		if (rowInstalled) return { kind: "installed", item };
	} else if (item) {
		return item.update ? { kind: "update", item } : { kind: "installed", item };
	} else if (!ready) {
		// Список сборки ещё не прочитан — верим поиску.
		const kinds = [project.install?.kind, ...twins.map((twin) => twin.install?.kind)];
		if (kinds.includes("installed")) return { kind: "installed", item: null };
		if (kinds.includes("update")) return { kind: "update", item: null };
	}

	// Ошибка версии — только в её строке (и в шапке, где версии нет).
	const error = args.ui.errors[key];
	if (error && (versionId === undefined || error.versionId === versionId))
		return { kind: "error", error: error.error, retry: error.retry };
	const failedDownload = failedTask(downloads, instance.id, project.id);
	if (failedDownload && (versionId === undefined || failedDownload.content?.versionId === versionId)) {
		return {
			kind: "error",
			error: failedDownload.error ?? toAppError(null),
			retry: () =>
				void retryTask(failedDownload.id, { instanceId: instance.id, title: project.title, key }),
		};
	}

	const fromSearch = versionId !== undefined ? undefined : incompatibleTarget(project.install, instance);
	if (fromSearch !== undefined) return { kind: "incompatible", target: fromSearch };
	if (!project.install) {
		const guess = incompatibilityOf(project, instance);
		if (guess)
			return { kind: "incompatible", target: guess.kind === "needs_loader" ? null : guess.target };
	}
	if (project.siteOnly) return { kind: "siteOnly" };
	// Что заменит датапак, зависит от мира: это видно в выборе мира.
	const replaces =
		versionId !== undefined && project.type !== "world" && project.type !== "datapack"
			? (item?.project?.versionNumber ?? null)
			: null;
	return { kind: "install", replaces };
}
