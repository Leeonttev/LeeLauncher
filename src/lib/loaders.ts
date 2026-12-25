import type { Instance, LoaderKind, ProjectHit } from "@/lib/api";

export const LOADER_NAMES: Record<LoaderKind, string> = {
	vanilla: "Vanilla",
	fabric: "Fabric",
	forge: "Forge",
	neoforge: "NeoForge",
	quilt: "Quilt",
};

export function versionLabel(instance: Instance, withLoaderVersion = false): string {
	const loader = LOADER_NAMES[instance.loader.kind];
	const loaderVersion =
		withLoaderVersion && instance.loader.kind !== "vanilla" && instance.loader.version
			? ` ${instance.loader.version}`
			: "";
	return `${instance.gameVersion} · ${loader}${loaderVersion}`;
}

function parseRelease(id: string): number[] | null {
	const match = /^1\.(\d+)(?:\.(\d+))?$/.exec(id);
	if (!match) return null;
	return [Number(match[1]), Number(match[2] ?? 0)];
}

/** «26.2 Fabric» — для чего ищем версию. */
export function targetLabel(instance: Instance): string {
	const { kind } = instance.loader;
	return kind === "vanilla" ? instance.gameVersion : `${instance.gameVersion} ${LOADER_NAMES[kind]}`;
}

/** Снапшоты и непонятные id — `null`: точный номер знает ядро после установки. */
export function javaMajorFor(gameVersion: string): number | null {
	// Номера с годом (26.1 и новее) идут на Java 25.
	const year = /^(\d{2})\.\d+(?:\.\d+)?$/.exec(gameVersion);
	if (year && Number(year[1]) >= 26) return 25;
	const release = parseRelease(gameVersion);
	if (!release) return null;
	const [minor, patch] = release;
	if (minor <= 16) return 8;
	if (minor < 20 || (minor === 20 && patch <= 4)) return 17;
	return 21;
}

export function instanceJavaMajor(instance: Instance): number | null {
	return instance.installed?.javaMajor ?? javaMajorFor(instance.gameVersion);
}

/** И старые `1.21.11`, и новые `26.1.2` (первая часть — год). */
function releaseParts(id: string): number[] | null {
	const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(id);
	if (!match) return null;
	return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

export function compareGameVersions(a: string, b: string): number {
	const ra = releaseParts(a);
	const rb = releaseParts(b);
	if (ra && rb) return rb[0] - ra[0] || rb[1] - ra[1] || rb[2] - ra[2];
	if (ra) return -1;
	if (rb) return 1;
	return b.localeCompare(a);
}

const PLAIN_RELEASE = /^\d+\.\d+(\.\d+)?$/;

/** Поиск не отдаёт новейшую версию модпака, берём новейший релиз игры и загрузчик из списков проекта. */
export function modpackTarget(hit: Pick<ProjectHit, "gameVersions" | "loaders">): string | null {
	const releases = hit.gameVersions.filter((v) => PLAIN_RELEASE.test(v));
	const game = [...(releases.length ? releases : hit.gameVersions)].sort(compareGameVersions)[0];
	const loader = hit.loaders.find(
		(l): l is keyof typeof LOADER_NAMES => l in LOADER_NAMES && l !== "vanilla",
	);
	const parts = [game, loader ? LOADER_NAMES[loader] : null].filter(Boolean);
	return parts.length ? parts.join(" · ") : null;
}
