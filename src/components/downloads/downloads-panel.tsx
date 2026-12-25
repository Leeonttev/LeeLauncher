import { Download, OctagonX, RotateCcw } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DownloadRow, type DownloadRowKind } from "@/components/downloads/download-row";
import { Panel, PanelState } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useAppearance } from "@/lib/appearance";
import { clearDownloads, downloadSections, reloadDownloads, useDownloads } from "@/lib/downloads";
import { errorText } from "@/lib/errors";
import { useInstances, useNow } from "@/lib/instances";

const easeOut = [0.22, 1, 0.36, 1] as const;

type Entry =
	| { type: "label"; key: string; text: string; clear: boolean }
	| { type: "row"; key: string; kind: DownloadRowKind; node: ReactNode };

export function DownloadsPanel() {
	const { t } = useTranslation();
	const store = useDownloads();
	const instances = useInstances();
	const { reduceMotion } = useAppearance();
	const now = useNow(store.open, 30_000);
	const showSkeleton = useDelayedFlag(store.status !== "ready" && store.status !== "error", 150);
	const { active, queued, done } = downloadSections(store.items);

	const instanceOf = (id: string | undefined) =>
		id ? (instances.instances.find((i) => i.id === id) ?? null) : null;

	const entries: Entry[] = [];
	const addSection = (kind: DownloadRowKind, text: string | null, items: typeof active) => {
		const rows = items.flatMap((download) => {
			// Сборки может ещё не быть в сторе — строка с запасным названием, без ссылки.
			const instance = instanceOf(download.instanceId);
			return [
				{
					type: "row" as const,
					key: download.id,
					kind,
					node: <DownloadRow download={download} kind={kind} instance={instance} now={now} />,
				},
			];
		});
		if (!rows.length) return;
		if (text) entries.push({ type: "label", key: `label-${kind}`, text, clear: kind === "done" });
		entries.push(...rows);
	};
	addSection("active", null, active);
	addSection("queued", t("downloads.section.queued", { count: queued.length }), queued);
	addSection("done", t("downloads.section.done"), done);

	let body: ReactNode;
	if (store.status === "error") {
		body = (
			<PanelState
				icon={<OctagonX className="text-destructive" />}
				title={t("downloads.error.title")}
				text={store.error ? errorText(store.error) : undefined}
				action={
					<Button variant="outline" size="sm" onClick={() => void reloadDownloads()}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				}
			/>
		);
	} else if (store.status !== "ready") {
		body = (
			<div aria-busy className="h-26">
				{showSkeleton &&
					[0, 1].map((i) => (
						<div key={i} className="flex h-13 items-center gap-3 px-2.5">
							<Skeleton className="size-9 shrink-0 rounded-lg" />
							<div>
								<Skeleton className="h-3 w-37.5" />
								<Skeleton className="mt-2 h-2.5 w-52.5" />
							</div>
						</div>
					))}
			</div>
		);
	} else if (!entries.length) {
		body = (
			<PanelState
				icon={<Download />}
				title={t("downloads.empty.title")}
				text={t("downloads.empty.description")}
			/>
		);
	} else {
		const motionOff = reduceMotion;
		// Сдвиг строк — только при смене состава или порядка, а не высоты строки.
		const order = entries.map((entry) => entry.key).join("|");
		body = (
			<div>
				<AnimatePresence initial={false}>
					{entries.map((entry) => (
						<motion.div
							key={entry.key}
							data-panel-row={entry.type === "row" ? "" : undefined}
							layout={motionOff ? false : "position"}
							layoutDependency={order}
							initial={motionOff ? false : { opacity: 0, y: 4 }}
							animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: easeOut } }}
							exit={{ opacity: 0, transition: { duration: motionOff ? 0 : 0.12 } }}
							transition={{ layout: { duration: motionOff ? 0 : 0.2, ease: easeOut } }}
						>
							{entry.type === "label" ? (
								<div className="flex h-7 items-center justify-between pr-1 pl-2.5 text-[13px]/[18px] text-muted-foreground">
									<p>{entry.text}</p>
									{entry.clear && (
										<Button
											variant="ghost"
											size="xs"
											className="font-normal"
											onClick={() => void clearDownloads()}
										>
											{t("downloads.clear")}
										</Button>
									)}
								</div>
							) : (
								entry.node
							)}
						</motion.div>
					))}
				</AnimatePresence>
			</div>
		);
	}

	return (
		<Panel data-downloads-panel title={t("downloads.title")}>
			{body}
		</Panel>
	);
}
