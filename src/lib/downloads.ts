import { useEffect, useSyncExternalStore } from "react";
import { toast } from "@/lib/toast";
import { downloadsApi, type Download, type Instance } from "@/lib/api";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { formatBytes, formatDuration } from "@/lib/format";
import { i18n } from "@/lib/i18n";
import { LOADER_NAMES, javaMajorFor } from "@/lib/loaders";
import { isPrimaryMod } from "@/lib/platform";

/** Столько же хранит ядро. */
const DONE_LIMIT = 20;

export type DownloadsStore = {
	status: "idle" | "loading" | "ready" | "error";
	error: AppError | null;
	items: Download[];
	/** Завершённое позже этого времени ещё не видели: точка на кнопке. */
	seenUntil: number;
	open: boolean;
};

let state: DownloadsStore = { status: "idle", error: null, items: [], seenUntil: Date.now(), open: false };
const listeners = new Set<() => void>();

function set(next: Partial<DownloadsStore>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function applyList(items: Download[]) {
	set({ status: "ready", error: null, items });
}

/** Устаревшее событие не возвращает завершённую задачу в «Сейчас». */
function applyProgress(download: Download) {
	const index = state.items.findIndex((d) => d.id === download.id);
	if (index < 0) return;
	const current = state.items[index];
	if (current.state === "finished" || current.state === "failed") return;
	const items = [...state.items];
	items[index] = download;
	set({ items });
}

const unlisteners: Array<() => void> = [];
let started = false;

function listen(subscribe: Promise<() => void>, name: string) {
	void subscribe
		.then((unlisten) => unlisteners.push(unlisten))
		.catch((err: unknown) => console.error(`Не удалось подписаться на ${name}`, err));
}

export function initDownloads() {
	if (started) return;
	started = true;
	listen(downloadsApi.onChanged(applyList), "downloads-changed");
	listen(downloadsApi.onProgress(applyProgress), "download-progress");
	void reloadDownloads();
}

export async function reloadDownloads() {
	if (state.status !== "ready") set({ status: "loading", error: null });
	try {
		applyList(await downloadsApi.list());
	} catch (err) {
		console.error("downloads_list", err);
		if (state.status !== "ready") set({ status: "error", error: toAppError(err) });
	}
}

function showError(err: unknown) {
	toast.error(errorText(toAppError(err)));
}

function withoutItem(id: string) {
	set({ items: state.items.filter((d) => d.id !== id) });
}

const cancelling = new Set<string>();

export async function cancelDownload(id: string) {
	if (cancelling.has(id)) return;
	cancelling.add(id);
	try {
		await downloadsApi.cancel(id);
	} catch (err) {
		cancelling.delete(id);
		showError(err);
	}
}

/** `onError` — свой показ ошибки вместо общего тоста. */
export async function retryDownload(id: string, onError: (err: unknown) => void = showError) {
	try {
		const next = await downloadsApi.retry(id);
		// Ответ — сразу в список, не дожидаясь `downloads-changed`.
		if (!state.items.some((d) => d.id === next.id)) {
			set({ items: [next, ...state.items.filter((d) => d.id !== id)] });
		}
	} catch (err) {
		onError(err);
	}
}

/** Строку убирает сам лаунчер: ошибка не важна. */
export function dropDownload(id: string) {
	withoutItem(id);
	downloadsApi.dismiss(id).catch((err) => console.info("download_dismiss", err));
}

export async function dismissDownload(id: string) {
	withoutItem(id);
	try {
		await downloadsApi.dismiss(id);
	} catch (err) {
		showError(err);
		void reloadDownloads();
	}
}

export async function clearDownloads() {
	set({ items: state.items.filter((d) => !isDone(d)) });
	try {
		await downloadsApi.clear();
	} catch (err) {
		showError(err);
		void reloadDownloads();
	}
}

/** «310 из 735 МБ · 5 МБ/с · ещё ≈ 1 мин»; `null` — сейчас ничего не качается. */
export function bytesLine(download: Download, withSpeed = true): string | null {
	const parts = bytesParts(download, withSpeed);
	return parts.length ? parts.join(" · ") : null;
}

/** «310 из 735 МБ», скорость, «ещё ≈ 1 мин» — что известно. */
export function bytesParts(download: Download, withSpeed = true): string[] {
	const downloading =
		download.kind === "java" ||
		download.kind === "content" ||
		download.stage === "java" ||
		download.stage === "downloading" ||
		download.stage === "modpack_files";
	if (!downloading) return [];
	if (download.bytesDone <= 0 && download.bytesTotal === null) return [];
	const parts = [
		download.bytesTotal !== null
			? i18n.t("downloads.bytes", {
					done: formatBytes(download.bytesDone),
					total: formatBytes(download.bytesTotal),
				})
			: formatBytes(download.bytesDone),
	];
	if (withSpeed && download.speed !== null && download.speed > 0)
		parts.push(i18n.t("downloads.speed", { value: formatBytes(download.speed) }));
	if (download.etaSecs !== null)
		parts.push(
			i18n.t("downloads.eta", {
				// Вверх до минуты: «ещё ≈ 3 мин» не должно обещать меньше, чем осталось.
				time:
					download.etaSecs < 60
						? i18n.t("downloads.etaSoon")
						: formatDuration(Math.ceil(download.etaSecs / 60) * 60),
			}),
		);
	return parts;
}

export function downloadStage(download: Download, instance: Instance | null): string {
	if (download.kind === "content") {
		const stage = i18n.t("downloads.stage.downloading");
		return download.filesTotal
			? i18n.t("downloads.files", { stage, done: download.filesDone ?? 0, total: download.filesTotal })
			: stage;
	}
	if (download.kind === "java") return i18n.t("downloads.stage.downloading");
	switch (download.stage) {
		case "java": {
			const major = instance
				? (instance.installed?.javaMajor ?? javaMajorFor(instance.gameVersion))
				: null;
			return major
				? i18n.t("install.stage.java", { version: major })
				: i18n.t("install.stage.javaGeneric");
		}
		case "processors": {
			const stage = i18n
				.t("install.stage.loader", { loader: instance ? LOADER_NAMES[instance.loader.kind] : "" })
				.trim();
			return download.stepsTotal
				? i18n.t("downloads.step", {
						stage,
						done: download.stepsDone ?? 0,
						total: download.stepsTotal,
					})
				: stage;
		}
		case "modpack_files":
			return download.filesTotal
				? i18n.t("modpack.stage.filesProgress", {
						done: download.filesDone ?? 0,
						total: download.filesTotal,
					})
				: i18n.t("modpack.stage.files");
		case "metadata":
			return download.kind === "export"
				? i18n.t("export.stage.metadata")
				: i18n.t("install.stage.metadata");
		case "packing":
			return download.filesTotal
				? i18n.t("export.stage.packingProgress", {
						done: download.filesDone ?? 0,
						total: download.filesTotal,
					})
				: i18n.t("export.stage.packing");
		case "copying": {
			const stage = i18n.t("install.stage.copying");
			return download.filesTotal
				? i18n.t("downloads.files", {
						stage,
						done: download.filesDone ?? 0,
						total: download.filesTotal,
					})
				: stage;
		}
		case undefined:
			return i18n.t("install.stage.metadata");
		default:
			return i18n.t(`install.stage.${download.stage}`);
	}
}

export function isDone(download: Download) {
	return download.state === "finished" || download.state === "failed";
}

export function downloadSections(items: Download[]) {
	const active = items.filter((d) => d.state === "running");
	const queued = items.filter((d) => d.state === "queued").sort((a, b) => a.queuedAt - b.queuedAt);
	const done = items
		.filter(isDone)
		.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
		.slice(0, DONE_LIMIT);
	return { active, queued, done };
}

/** Байты по задачам с известным размером, иначе средний `percent`. */
export function overallPercent(items: Download[]): number | null {
	const running = items.filter((d) => d.state === "running");
	const sized = running.filter((d) => d.bytesTotal !== null && d.bytesTotal > 0);
	if (sized.length) {
		const done = sized.reduce((sum, d) => sum + Math.min(d.bytesDone, d.bytesTotal ?? 0), 0);
		const total = sized.reduce((sum, d) => sum + (d.bytesTotal ?? 0), 0);
		return Math.min(100, Math.max(0, (done / total) * 100));
	}
	const known = running.filter((d) => d.percent !== null);
	if (!known.length) return null;
	return known.reduce((sum, d) => sum + (d.percent ?? 0), 0) / known.length;
}

export function buttonState(store: DownloadsStore): "active" | "failed" | "new" | "idle" {
	const items = store.items;
	if (items.some((d) => d.state === "running" || d.state === "queued")) return "active";
	const unseen = items.filter((d) => isDone(d) && (d.finishedAt ?? 0) > store.seenUntil);
	if (unseen.some((d) => d.state === "failed")) return "failed";
	if (unseen.length) return "new";
	return "idle";
}

/** И открытие, и закрытие помечают завершённое просмотренным. */
export function setDownloadsOpen(open: boolean) {
	if (open === state.open) return;
	set({ open, seenUntil: Date.now() });
}

/** Задачу повторили или убрали в другом месте: её «Повторить» в тосте больше ни к чему не относится. */
export function onTaskGone(id: string, callback: () => void) {
	const stop = subscribeDownloads(() => {
		if (state.items.some((d) => d.id === id)) return;
		stop();
		callback();
	});
}

export function subscribeDownloads(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

const subscribe = subscribeDownloads;

export function getDownloads(): DownloadsStore {
	return state;
}

/** `replaces` — прежняя строка, вместо которой запущен повтор. */
export function addDownload(download: Download, replaces?: string) {
	if (state.items.some((d) => d.id === download.id)) return;
	set({ items: [download, ...state.items.filter((d) => d.id !== replaces)] });
}

export function useDownloads(): DownloadsStore {
	return useSyncExternalStore(subscribe, () => state);
}

function blockingOverlay() {
	return Boolean(
		document.querySelector(
			'[role="dialog"]:not([data-downloads-panel]), [role="alertdialog"], [role="menu"]',
		),
	);
}

/** По `event.code`, как в браузерах. */
export function useDownloadsShortcut() {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code !== "KeyJ" || !isPrimaryMod(event)) return;
			// WebView2 по Ctrl+J открывает свои загрузки — гасим всегда.
			event.preventDefault();
			if (event.repeat || blockingOverlay()) return;
			setDownloadsOpen(!state.open);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
}

import.meta.hot?.dispose(() => {
	for (const unlisten of unlisteners) unlisten();
});
