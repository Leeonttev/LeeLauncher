import { useState } from "react";
import type { ProjectHit } from "@/lib/api";
import { useStarterPacks } from "@/lib/onboarding-packs";
import { retryVersions, useGameVersions } from "@/lib/versions";
import { useGameVersionOptions, useLoaderVersionOptions } from "@/pages/instances/version-options";

export type StarterChoice = { kind: "vanilla" } | { kind: "modded" } | { kind: "pack"; hit: ProjectHit };

/** Из чего выбрать первую сборку: обычная игра, Fabric или модпак. */
export function useStarterInstances() {
	const [choice, setChoice] = useState<StarterChoice>({ kind: "vanilla" });
	const packs = useStarterPacks();
	const game = useGameVersions();
	const fabric = useGameVersionOptions("fabric", false);
	const loader = useLoaderVersionOptions("fabric", fabric.defaultVersion);

	const vanilla = game?.status === "ready" ? game.value.latest.release || null : null;
	const modded =
		fabric.defaultVersion && loader.recommended
			? { gameVersion: fabric.defaultVersion, loaderVersion: loader.recommended }
			: null;
	const own = {
		vanilla,
		modded,
		vanillaFailed: game?.status === "error" || (game?.status === "ready" && !vanilla),
		moddedFailed: fabric.failed || loader.failed || (!fabric.loading && !loader.loading && !modded),
		retry: () => retryVersions("fabric", fabric.defaultVersion),
	};
	const ready =
		choice.kind === "pack" ||
		(choice.kind === "vanilla" ? vanilla !== null : modded !== null && !own.moddedFailed);
	return { choice, setChoice, packs, own, ready };
}

export type StarterInstances = ReturnType<typeof useStarterInstances>;
