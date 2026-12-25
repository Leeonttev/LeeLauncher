import { toast } from "@/lib/toast";
import { modpackApi, type ModpackPreview } from "@/lib/api";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { i18n } from "@/lib/i18n";

/** Продолжать не из чего: архива модпака нет в кэше, нужен тот же файл. */
export function isArchiveGone(error: AppError): boolean {
	return error.code === "file_not_found" && error.details === "modpack_archive";
}

export function inspectRequestId(): string {
	return `inspect-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Ошибку отмены не показываем: ответ самого чтения станет `cancelled`. */
export function cancelInspect(requestId: string) {
	modpackApi.inspectCancel(requestId).catch(() => {});
}

/** Чтение файла с тостом «Читаем модпак…» и отменой; `null` — отменили. Ошибку пробрасывает. */
export async function inspectFile(path: string): Promise<ModpackPreview | null> {
	const requestId = inspectRequestId();
	let cancelled = false;
	const loading = toast.loading(i18n.t("modpack.dialog.reading"), {
		action: {
			label: i18n.t("common.cancel"),
			onClick: () => {
				cancelled = true;
				cancelInspect(requestId);
			},
		},
	});
	try {
		const preview = await modpackApi.inspect({ requestId, path });
		return cancelled ? null : preview;
	} catch (err) {
		if (cancelled || toAppError(err).code === "cancelled") return null;
		throw err;
	} finally {
		toast.dismiss(loading);
	}
}

let picking = false;

/** Выбрать исходный файл модпака: чтение возвращает его в кэш ядра. Отдаёт `token`, `null` — не выбрали или не прочитался. */
export async function pickArchive(): Promise<string | null> {
	if (picking) return null;
	picking = true;
	try {
		const path = await modpackApi.pickFile(i18n.language === "en" ? "en" : "ru");
		return path === null ? null : ((await inspectFile(path))?.token ?? null);
	} catch (err) {
		toast.error(errorText(toAppError(err)));
		return null;
	} finally {
		picking = false;
	}
}
