import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { LoaderKind } from "@/lib/api";
import { useGameVersions, useLoaderGameVersions, useLoaderVersions } from "@/lib/versions";
import type { VersionOption } from "@/pages/instances/version-combobox";

/** Версии игры, которые поддерживает загрузчик. `keep` — показать всегда (текущая версия сборки). */
export function useGameVersionOptions(loader: LoaderKind, snapshots: boolean, keep?: string | null) {
	const { t } = useTranslation();
	const gameVersions = useGameVersions();
	const loaderGames = useLoaderGameVersions(loader);

	const options = useMemo<VersionOption[] | null>(() => {
		if (gameVersions?.status !== "ready" || loaderGames?.status !== "ready") return null;
		const supported = loader === "vanilla" ? null : new Set(loaderGames.value.items);
		const latest = gameVersions.value.latest.release;
		return gameVersions.value.versions
			.filter((v) => v.kind === "release" || (snapshots && v.kind === "snapshot") || v.id === keep)
			.filter((v) => !supported || supported.has(v.id))
			.map((v) => ({
				id: v.id,
				badges: [
					...(v.id === latest ? [{ label: t("createInstance.badge.latest"), accent: true }] : []),
					...(v.kind === "snapshot" ? [{ label: t("createInstance.badge.snapshot") }] : []),
					...(v.downloaded ? [{ label: t("createInstance.badge.downloaded") }] : []),
				],
			}));
	}, [gameVersions, loaderGames, loader, snapshots, keep, t]);

	const defaultVersion = useMemo(() => {
		if (!options || gameVersions?.status !== "ready") return null;
		const releases = new Set(
			gameVersions.value.versions.filter((v) => v.kind === "release").map((v) => v.id),
		);
		return options.find((o) => releases.has(o.id))?.id ?? options[0]?.id ?? null;
	}, [options, gameVersions]);

	const failed = gameVersions?.status === "error" || loaderGames?.status === "error";
	const offline =
		(gameVersions?.status === "ready" && gameVersions.value.offline) ||
		(loaderGames?.status === "ready" && loaderGames.value.offline);
	/** Версию убрал загрузчик, а не фильтр снапшотов. */
	const droppedByLoader = (version: string | null) =>
		loader !== "vanilla" &&
		loaderGames?.status === "ready" &&
		!loaderGames.value.items.includes(version ?? "");

	return {
		options,
		defaultVersion,
		failed,
		loading: !failed && !options,
		offline,
		droppedByLoader,
	};
}

/** Версии загрузчика с бейджами «Рекомендуемая» и «Бета»; рекомендуемая — первая стабильная. */
export function useLoaderVersionOptions(loader: LoaderKind, gameVersion: string | null) {
	const { t } = useTranslation();
	const loaderVersions = useLoaderVersions(loader, gameVersion);

	const options = useMemo<VersionOption[] | null>(() => {
		if (loaderVersions?.status !== "ready") return null;
		const hasStability = loaderVersions.value.items.some((v) => v.stable);
		return loaderVersions.value.items.map((v) => ({
			id: v.id,
			badges: [
				...(v.recommended ? [{ label: t("createInstance.badge.recommended"), accent: true }] : []),
				...(hasStability && !v.stable ? [{ label: t("createInstance.badge.beta") }] : []),
			],
		}));
	}, [loaderVersions, t]);

	const recommended =
		loaderVersions?.status === "ready"
			? ((loaderVersions.value.items.find((v) => v.recommended) ?? loaderVersions.value.items[0])?.id ??
				null)
			: null;
	const failed = loader !== "vanilla" && loaderVersions?.status === "error";

	return {
		options,
		recommended,
		failed,
		loading: loader !== "vanilla" && !failed && !options,
		offline: loader !== "vanilla" && loaderVersions?.status === "ready" && loaderVersions.value.offline,
	};
}
