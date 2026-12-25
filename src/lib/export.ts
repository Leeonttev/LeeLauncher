import { LoaderCircle } from "lucide-react";
import { createElement, useSyncExternalStore } from "react";
import { ExportProgress } from "@/components/export/export-progress";
import { downloadsApi, exportApi, type Download, type ExportCategory, type Instance } from "@/lib/api";
import {
	addDownload,
	getDownloads,
	isDone,
	onTaskGone,
	setDownloadsOpen,
	subscribeDownloads,
} from "@/lib/downloads";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { i18n } from "@/lib/i18n";
import { getInstances, statusOf, useInstances } from "@/lib/instances";
import { activeModpackTask, openFailedFiles } from "@/lib/modpacks";
import { toast, type ToastOptions } from "@/lib/toast";

export type ExportDialog = {
	open: boolean;
	session: number;
	instanceId: string | null;
	returnFocus: HTMLElement | null;
};

let dialog: ExportDialog = { open: false, session: 0, instanceId: null, returnFocus: null };
const listeners = new Set<() => void>();

function setDialog(next: ExportDialog) {
	dialog = next;
	for (const listener of listeners) listener();
}

export function openExportDialog(instanceId: string, returnFocus?: HTMLElement | null) {
	setDialog({
		open: true,
		session: dialog.session + 1,
		instanceId,
		returnFocus: returnFocus ?? (document.activeElement as HTMLElement | null),
	});
}

export function closeExportDialog() {
	setDialog({ ...dialog, open: false });
}

export function restoreExportFocus(event: Event) {
	const target = dialog.returnFocus;
	if (!target?.isConnected) return;
	event.preventDefault();
	target.focus();
}

export function useExportDialog(): ExportDialog {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		() => dialog,
	);
}

/** Почему сборку сейчас нельзя экспортировать; `null` — можно. */
export function useExportBlock(instance: Instance): "installing" | "notInstalled" | null {
	const store = useInstances();
	const updating = useSyncExternalStore(subscribeDownloads, () =>
		Boolean(activeModpackTask(getDownloads(), instance.id)),
	);
	const status = statusOf(instance, store);
	if (updating || status === "queued" || status === "installing" || store.versionChanges[instance.id])
		return "installing";
	return instance.installState === "installed" ? null : "notInstalled";
}

function lang(): "ru" | "en" {
	return i18n.language === "en" ? "en" : "ru";
}

export type ExportRequest = {
	id: string;
	name: string;
	version: string;
	summary: string;
	include: ExportCategory[];
	includeDisabled: boolean;
};

/** Окно «Сохранить как», затем задача. `false` — окно закрыли. Ошибку пробрасывает. */
export async function runExport(request: ExportRequest): Promise<boolean> {
	const path = await exportApi.pickPath({
		id: request.id,
		lang: lang(),
		name: request.name,
		version: request.version,
	});
	if (!path) return false;
	const download = await exportApi.start({
		id: request.id,
		name: request.name,
		version: request.version,
		summary: request.summary || undefined,
		include: request.include,
		includeDisabled: request.includeDisabled || undefined,
		path,
	});
	files.set(download.id, fileName(path));
	track(download);
	closeExportDialog();
	return true;
}

/** Ошибки полей формы: `invalid_name` — название, `invalid_value` с `version`/`summary` — свои поля. */
export function exportFieldOf(error: AppError): "name" | "version" | "summary" | null {
	if (error.code === "invalid_name") return "name";
	if (error.code !== "invalid_value") return null;
	if (error.details === "version") return "version";
	if (error.details === "summary") return "summary";
	return null;
}

/** Повторять нечего: задачу уже убрали из «Загрузок». */
function isTaskGone(error: AppError): boolean {
	return error.code === "invalid_value" && Boolean(error.details?.startsWith("download:"));
}

/** Текст ошибки экспорта: у `instance_busy` и пути свои пояснения. */
export function exportErrorText(error: AppError): string {
	if (error.code === "instance_busy")
		return error.details?.startsWith("path:")
			? i18n.t("export.error.pathBusy")
			: i18n.t("export.error.busy");
	if (isTaskGone(error)) return i18n.t("export.error.gone");
	if (error.code === "invalid_value" && error.details?.startsWith("path:"))
		return i18n.t("export.error.path");
	return errorText(error);
}

export function fileName(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}

export async function revealDownload(id: string) {
	try {
		await downloadsApi.reveal(id);
	} catch (err) {
		toast.error(errorText(toAppError(err)));
	}
}

/* Тосты задач, начатых в этом окне: ход, затем итог */

/** Список мог прийти без только что начатой задачи: отменённой считаем её не сразу. */
const GONE_AFTER = 1000;

const tracked = new Set<string>();
/** Задачи, у которых тост с ходом сейчас на экране: человек его не закрыл. */
const visible = new Set<string>();
/** Имя файла по задаче: до успеха ядро путь не отдаёт. */
const files = new Map<string, string>();
let trackingStarted = false;

function ensureTracking() {
	if (trackingStarted) return;
	trackingStarted = true;
	subscribeDownloads(() => {
		if (!tracked.size) return;
		for (const id of [...tracked]) {
			const download = findTask(id);
			if (!download) {
				if (!goneTimers.has(id))
					goneTimers.set(
						id,
						setTimeout(() => forgetGone(id), GONE_AFTER),
					);
			} else if (isDone(download)) {
				tracked.delete(id);
				onDone(download);
			}
		}
	});
}

const goneTimers = new Map<string, ReturnType<typeof setTimeout>>();

function findTask(id: string): Download | undefined {
	return getDownloads().items.find((d) => d.id === id);
}

/** Отменённая задача пропадает из списка — вместе с ней и тост. */
function forgetGone(id: string) {
	goneTimers.delete(id);
	if (findTask(id) || !tracked.delete(id)) return;
	files.delete(id);
	hideProgress(id);
}

function toastId(id: string) {
	return `export:${id}`;
}

function showProgress(download: Download) {
	const { id } = download;
	visible.add(id);
	toast(i18n.t("export.toast.saving"), {
		id: toastId(id),
		description: createElement(ExportProgress, { id, file: files.get(id) ?? download.title ?? "" }),
		icon: createElement(LoaderCircle, { className: "animate-spin" }),
		duration: Infinity,
		onDismiss: () => visible.delete(id),
		action: {
			label: i18n.t("downloads.title"),
			onClick: (event) => {
				// Тост остаётся до конца экспорта.
				event.preventDefault();
				setDownloadsOpen(true);
			},
		},
	});
}

function hideProgress(id: string) {
	if (visible.delete(id)) toast.dismiss(toastId(id));
}

/** Итог встаёт на место хода; ход закрыли — новым тостом. */
function resultToast({ id, instanceId }: Download, options: ToastOptions): ToastOptions {
	return {
		key: `export:${instanceId}`,
		...options,
		...(visible.delete(id) ? { id: toastId(id) } : {}),
	};
}

function track(download: Download, replaces?: string) {
	ensureTracking();
	toast.clear(`export:${download.instanceId}`);
	addDownload(download, replaces);
	const current = findTask(download.id);
	if (current && isDone(current)) {
		onDone(current);
		return;
	}
	tracked.add(download.id);
	showProgress(download);
}

export async function retryExport(id: string, instanceId?: string): Promise<boolean> {
	try {
		const previous = findTask(id);
		const file = files.get(id) ?? (previous?.outputPath ? fileName(previous.outputPath) : undefined);
		const next = await downloadsApi.retry(id);
		files.delete(id);
		if (file) files.set(next.id, file);
		// Итог прошлой попытки больше не нужен.
		toast.dismiss(toastId(id));
		track(next, id);
		return true;
	} catch (err) {
		const error = toAppError(err);
		const instance = getInstances().instances.find((i) => i.id === instanceId);
		toast.error(exportErrorText(error), {
			key: instanceId === undefined ? undefined : `export:${instanceId}`,
			action:
				isTaskGone(error) && instance?.installState === "installed"
					? { label: i18n.t("export.menu"), onClick: () => openExportDialog(instance.id) }
					: undefined,
		});
		return false;
	}
}

function onDone(download: Download) {
	if (download.state === "failed") {
		const error = download.error ?? toAppError(null);
		if (error.code === "cancelled") {
			hideProgress(download.id);
			return;
		}
		const shown = toast.error(
			i18n.t("export.toast.failed"),
			resultToast(download, {
				sticky: true,
				description: exportErrorText(error),
				action: {
					label: i18n.t("common.retry"),
					onClick: () => void retryExport(download.id, download.instanceId),
				},
			}),
		);
		onTaskGone(download.id, () => toast.clear(`export:${download.instanceId}`, shown));
		return;
	}
	const file = download.outputPath ? fileName(download.outputPath) : (download.title ?? "");
	const skipped = download.warnings?.failed.length ?? 0;
	const unlinked = download.warnings?.unlinked ? i18n.t("export.toast.unlinked") : undefined;
	if (skipped) {
		toast.warning(
			i18n.t("export.toast.savedPartial", { file, count: skipped }),
			resultToast(download, {
				description: unlinked,
				action: { label: i18n.t("common.details"), onClick: () => openFailedFiles(download.id) },
			}),
		);
		return;
	}
	const show = unlinked ? toast.warning : toast.success;
	show(
		i18n.t("export.toast.saved", { file }),
		resultToast(download, {
			description: unlinked,
			action: { label: i18n.t("export.reveal"), onClick: () => void revealDownload(download.id) },
		}),
	);
}
