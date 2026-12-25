import { external, type ContentVersion, type Project, type ProjectHit, type Side } from "@/lib/api";
import { LOADER_FILTER_NAMES, visibleLoaders } from "@/lib/catalog";
import type { ProjectRef } from "@/lib/content-install";
import { i18n } from "@/lib/i18n";
import { compareGameVersions, LOADER_NAMES } from "@/lib/loaders";
import type { ModpackRef } from "@/lib/modpacks";
import { toast } from "@/lib/toast";

const RELEASE = /^\d+\.\d+(\.\d+)?$/;
/** Описание короче — на большом окне под ним есть место. */
const SHORT_BODY = 1500;

export function openExternal(url: string) {
	external.open(url).catch((err: unknown) => {
		console.error("open-url", err);
		toast.error(i18n.t("common.openLinkFailed"));
	});
}

export function loaderName(loader: string) {
	return (LOADER_NAMES as Record<string, string>)[loader] ?? LOADER_FILTER_NAMES[loader] ?? loader;
}

export function loaderList(loaders: string[]) {
	return visibleLoaders(loaders).map(loaderName).join(", ");
}

/** От старой к новой, по релизам; нет релизов — как есть, через запятую. */
export function versionRange(versions: string[]): string {
	const releases = versions.filter((v) => RELEASE.test(v)).sort(compareGameVersions);
	if (releases.length === 0) return versions.slice(0, 3).join(", ");
	if (releases.length === 1) return releases[0];
	return `${releases[releases.length - 1]}–${releases[0]}`;
}

/** Если источник не указывает это у проекта — берём метки версии. */
export function envText(project: Project, version: ContentVersion | undefined): string | null {
	let clientSide: Side = project.clientSide;
	let serverSide: Side = project.serverSide;
	if (clientSide === "unknown" && serverSide === "unknown" && version?.side) {
		clientSide = version.side.client;
		serverSide = version.side.server;
	}
	const client = clientSide === "required" || clientSide === "optional";
	const server = serverSide === "required" || serverSide === "optional";
	if (client && server) return i18n.t("project.facts.envBoth");
	if (client) return i18n.t("project.facts.envClient");
	if (server) return i18n.t("project.facts.envServer");
	return null;
}

function plainText(markdown: string) {
	return markdown
		.replace(/<[^>]*>/g, " ")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[#*_`>~|-]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function isShortBody(body: string) {
	return !/!\[|<img\b/i.test(body) && plainText(body).length < SHORT_BODY;
}

export function repeatsLead(body: string, lead: string) {
	const text = plainText(lead).toLowerCase();
	return !text || plainText(body).toLowerCase().startsWith(text);
}

export function modpackRefOf(project: Project): ModpackRef {
	return { source: project.source, id: project.id, title: project.title, iconUrl: project.iconUrl };
}

export function contentRefOf(
	project: Project,
	type: ProjectHit["type"] = project.type,
): ProjectRef & { install?: Project["install"] } {
	return {
		source: project.source,
		id: project.id,
		title: project.title,
		type: type === "modpack" ? "mod" : type,
		iconUrl: project.iconUrl,
		gameVersions: project.gameVersions,
		loaders: project.loaders,
		siteOnly: project.siteOnly,
		install: project.install,
	};
}
