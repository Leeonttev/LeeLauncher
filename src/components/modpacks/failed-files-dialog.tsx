import { RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CancelButton, CopyButton, MainButton, ResultHeader } from "@/components/dialog-parts";
import { FadeScroll } from "@/components/fade-scroll";
import { Dialog, DialogContent, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useDownloads } from "@/lib/downloads";
import { errorText } from "@/lib/errors";
import { retryExport } from "@/lib/export";
import { useInstances } from "@/lib/instances";
import { closeModpackDialog, restoreModpackFocus, retryModpackTask, useModpackDialogs } from "@/lib/modpacks";

export function FailedFilesDialog() {
	const { t } = useTranslation();
	const dialog = useModpackDialogs().failed;
	const downloads = useDownloads();
	const store = useInstances();
	const download = downloads.items.find((d) => d.id === dialog.downloadId) ?? null;
	const failed = download?.warnings?.failed ?? [];
	const instance = store.instances.find((i) => i.id === download?.instanceId) ?? null;
	const name = instance?.name ?? download?.title ?? "";
	const exported = download?.kind === "export";
	const retryRef = useRef<HTMLButtonElement>(null);
	const [retrying, setRetrying] = useState(false);

	const list = failed.map((file) => `${file.path} — ${errorText(file.error)}`).join("\n");

	const retry = async () => {
		if (!download || retrying) return;
		setRetrying(true);
		const ok = exported
			? await retryExport(download.id, download.instanceId)
			: await retryModpackTask(download.id);
		setRetrying(false);
		if (ok) closeModpackDialog("failed");
	};

	return (
		<Dialog
			open={dialog.open && Boolean(download)}
			onOpenChange={(next) => {
				if (!next) closeModpackDialog("failed");
			}}
		>
			<DialogContent
				size={560}
				dismissOutside
				onCloseAutoFocus={(e) => restoreModpackFocus("failed", e)}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					retryRef.current?.focus();
				}}
			>
				<ResultHeader
					tone="warning"
					title={
						exported
							? t("export.failed.title", { count: failed.length })
							: t("modpack.failed.title", { count: failed.length })
					}
				>
					<DialogDescription>
						{exported
							? t("export.failed.description")
							: t("modpack.failed.description", { name })}
					</DialogDescription>
				</ResultHeader>
				<div className="flex min-h-0 flex-col">
					<div className="-mr-2 flex h-7 shrink-0 items-center justify-between text-[13px]/[18px] text-muted-foreground">
						{t("modpack.failed.files")}
						<CopyButton text={list} />
					</div>
					<FadeScroll className="max-h-56 select-text">
						{failed.map((file) => (
							<div
								key={file.path}
								className="flex h-7 min-w-0 items-center justify-between gap-4 text-[13px]/[18px]"
							>
								<span className="min-w-0 truncate font-mono" title={file.path}>
									{file.path}
								</span>
								<span
									className="max-w-1/2 shrink-0 truncate text-muted-foreground"
									title={errorText(file.error)}
								>
									{errorText(file.error)}
								</span>
							</div>
						))}
					</FadeScroll>
				</div>
				<DialogFooter>
					<CancelButton onClick={() => closeModpackDialog("failed")}>
						{t("common.close")}
					</CancelButton>
					<MainButton ref={retryRef} busy={retrying} icon={RotateCcw} onClick={() => void retry()}>
						{exported ? t("export.failed.retry") : t("common.retry")}
					</MainButton>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
