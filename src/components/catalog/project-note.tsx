import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ContentVersion, Instance, Project } from "@/lib/api";
import { findProjectItem, useInstanceContent } from "@/lib/content";
import { installButtonState, useInstallUi, type ProjectRef } from "@/lib/content-install";
import { useDownloads } from "@/lib/downloads";
import { errorText } from "@/lib/errors";
import { openInstancePage } from "@/lib/instance-page";
import { useInstances } from "@/lib/instances";
import { targetLabel } from "@/lib/loaders";
import {
	activeModpackTask,
	defaultVersion,
	instancesOfModpack,
	modpackButtonState,
	versionTarget,
} from "@/lib/modpacks";
import { useDeps, type Loaded } from "@/lib/project-page";
import { modpackRefOf } from "@/lib/project-view";
import { titleIfTruncated } from "@/lib/truncate";
import { useInstanceWorlds } from "@/lib/worlds";
import { cn } from "@/lib/utils";

function Note({ error, title, children }: { error?: boolean; title?: string; children: ReactNode }) {
	return (
		<p
			className={cn("line-clamp-2 [overflow-wrap:anywhere]", error && "text-destructive")}
			title={title}
			onPointerEnter={title ? undefined : titleIfTruncated}
		>
			{children}
		</p>
	);
}

/** Под главной кнопкой: что поставится или почему нельзя. */
export function InstallNote({
	project,
	instance,
	version,
}: {
	project: ProjectRef & { install?: Project["install"] };
	instance: Instance;
	version: ContentVersion | undefined;
}) {
	const { t } = useTranslation();
	const instances = useInstances();
	const content = useInstanceContent(instance.id);
	const downloads = useDownloads();
	const ui = useInstallUi();
	const deps = useDeps(version, project.source, "required");
	const worlds = useInstanceWorlds(project.type === "world" ? instance.id : null);
	const state = installButtonState({ project, instance, instances, content, downloads, ui, worlds });
	const target = targetLabel(instance);

	switch (state.kind) {
		case "siteOnly":
			return (
				<Note title={t("catalog.install.siteOnlyNote", { name: instance.name })}>
					{t("project.note.siteOnly")}
				</Note>
			);
		case "incompatible":
			return (
				<Note>
					{state.target === null
						? t("catalog.where.needsLoader")
						: t("catalog.install.noVersionHint", { target })}
				</Note>
			);
		case "waitInstance":
			return <Note>{t("catalog.install.waitInstance")}</Note>;
		case "error":
			return <Note error>{errorText(state.error)}</Note>;
		case "installed":
			return state.item?.project?.versionNumber && <Note>{state.item.project.versionNumber}</Note>;
		case "update":
			return (
				state.item?.update && (
					<Note>
						{[state.item.project?.versionNumber, state.item.update.number]
							.filter(Boolean)
							.join(" → ")}
					</Note>
				)
			);
		case "installing": {
			const ids = [project.id, ...(project.alsoOn ?? []).map((twin) => twin.id)];
			const task = downloads.items.find(
				(d) =>
					d.kind === "content" &&
					d.instanceId === instance.id &&
					d.state === "running" &&
					ids.includes(d.content?.projectId ?? ""),
			);
			return (
				task?.filesTotal && (
					<Note>
						{t("project.note.files", { done: task.filesDone ?? 0, total: task.filesTotal })}
					</Note>
				)
			);
		}
		case "install": {
			if (!version) return null;
			const base = { version: version.number, target };
			if (version.channel !== "release")
				return <Note>{t(`project.note.unstable.${version.channel}`, base)}</Note>;
			const missing =
				deps.status === "ready" ? deps.value.filter((dep) => !findProjectItem(content, dep.id)) : [];
			return (
				<Note>
					{missing.length === 0
						? t("project.note.plain", base)
						: missing.length === 1
							? t("project.note.with", { version: version.number, name: missing[0].title })
							: t("project.note.withMany", { version: version.number, count: missing.length })}
				</Note>
			);
		}
		default:
			return null;
	}
}

export function ModpackNote({ project, versions }: { project: Project; versions: Loaded<ContentVersion[]> }) {
	const { t } = useTranslation();
	const store = useInstances();
	const downloads = useDownloads();
	const state = modpackButtonState(modpackRefOf(project), store, downloads);
	if (state.kind === "error") return <Note error>{errorText(state.error)}</Note>;
	if (state.kind === "installed") {
		const [installed] = state.instances;
		return (
			<button
				type="button"
				className="line-clamp-2 rounded-sm text-primary-text underline-offset-2 hover:underline focus-visible:-outline-offset-2"
				onClick={() => openInstancePage(installed.id, "content")}
				onPointerEnter={titleIfTruncated}
			>
				{t("modpack.alreadyInstalled", { name: installed.name })}
			</button>
		);
	}
	if (state.kind === "installing") {
		const task = instancesOfModpack(store.instances, project.id)
			.map((instance) => activeModpackTask(downloads, instance.id))
			.find((item) => item?.filesTotal);
		return (
			task && (
				<Note>
					{t("project.note.files", { done: task.filesDone ?? 0, total: task.filesTotal ?? 0 })}
				</Note>
			)
		);
	}
	const version = versions.status === "ready" ? defaultVersion(versions.value) : null;
	return (
		version && (
			<Note>
				{t("modpack.willInstall", { version: version.number, target: versionTarget(version) })}
			</Note>
		)
	);
}
