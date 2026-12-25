import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Progress } from "@/components/ui/progress";
import { getDownloads, subscribeDownloads } from "@/lib/downloads";
import { formatPercent } from "@/lib/format";

/**
 * Ход экспорта в тосте: сам следит за задачей, тост при этом не пересоздаётся.
 * Процент скрыт от экранного диктора: область тостов зачитывала бы каждое изменение текста.
 */
export function ExportProgress({ id, file }: { id: string; file: string }) {
	const { t } = useTranslation();
	const percent = useSyncExternalStore(subscribeDownloads, () => {
		const value = getDownloads().items.find((d) => d.id === id)?.percent ?? null;
		return value === null ? null : Math.min(100, Math.max(0, Math.round(value)));
	});
	return (
		<>
			<span className="flex gap-2">
				<span className="min-w-0 truncate">{file}</span>
				{percent !== null && (
					<span aria-hidden className="ml-auto shrink-0 tabular-nums">
						{formatPercent(percent)}
					</span>
				)}
			</span>
			<Progress
				value={percent === null ? null : percent / 100}
				role="progressbar"
				aria-live="off"
				aria-label={t("export.toast.saving")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent ?? undefined}
				className="mt-1 h-1.5"
			/>
		</>
	);
}
