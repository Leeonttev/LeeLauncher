import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Instance } from "@/lib/api";
import { formatDuration, formatWhenCapitalized } from "@/lib/format";
import { hasProcess, runningCopyCount, useInstances, useNow } from "@/lib/instances";
import { instancePath, navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";

const totalOf = (instances: Instance[]) => formatDuration(instances.reduce((sum, i) => sum + i.playtime, 0));

/** «сыграно 143 ч» рядом с заголовком «Сборки», когда для столбца нет места. */
export function HomePlayed({ instances }: { instances: Instance[] }) {
	const { t } = useTranslation();
	const text = t("home.playedAll", { total: totalOf(instances) });
	const hint = t("home.playedAllHint");
	return (
		<span title={hint} className="truncate text-[13px]/6 text-muted-foreground">
			{text}
			<span className="sr-only">{`, ${hint}`}</span>
		</span>
	);
}

/** Столбец «Время игры» в блоке сборки. */
export function HomeStats({ instances, width }: { instances: Instance[]; width: number }) {
	const { t } = useTranslation();
	const store = useInstances();
	const playing = instances.some((i) => hasProcess(i.id, store));
	// Раз в минуту: «Сегодня» сменится на «Вчера» и без новых данных.
	const now = useNow(true);
	const last = instances.reduce<string | null>(
		(latest, i) =>
			i.lastPlayedAt && (!latest || Date.parse(i.lastPlayedAt) > Date.parse(latest))
				? i.lastPlayedAt
				: latest,
		null,
	);
	const favorite = instances.reduce<Instance | null>(
		(best, i) => (i.playtime > (best?.playtime ?? 0) ? i : best),
		null,
	);
	return (
		<div className="shrink-0" style={{ width }}>
			<h3 className="text-[13px]/[18px] text-muted-foreground">{t("home.line.label")}</h3>
			<div className="mt-3 flex flex-col gap-5">
				<Fact value={totalOf(instances)} hint={t("home.line.total")} />
				<Fact
					value={
						playing
							? t("home.line.now")
							: last
								? formatWhenCapitalized(last, now)
								: t("time.never")
					}
					hint={
						playing
							? t("home.line.playing", { count: Math.max(1, runningCopyCount(store)) })
							: t("home.line.last")
					}
				/>
				{favorite && (
					<Fact
						value={
							<button
								type="button"
								aria-label={t("home.line.favoriteAria", {
									name: favorite.name,
									total: formatDuration(favorite.playtime),
								})}
								className="block max-w-full truncate rounded-sm hover:underline hover:underline-offset-4"
								onClick={() => navigate(instancePath(favorite.id))}
								onPointerEnter={titleIfTruncated}
							>
								{favorite.name}
							</button>
						}
						hint={t("home.line.favoriteShort")}
					/>
				)}
			</div>
		</div>
	);
}

function Fact({ value, hint }: { value: ReactNode; hint: string }) {
	return (
		<div className="min-w-0">
			<div className="text-base/5 font-semibold">{value}</div>
			<div className="truncate text-xs/4 text-muted-foreground">{hint}</div>
		</div>
	);
}
