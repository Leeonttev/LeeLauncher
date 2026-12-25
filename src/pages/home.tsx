import { OctagonX, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ACCOUNT_CTA_HEIGHT, AccountCta } from "@/components/accounts/account-cta";
import { CenteredState } from "@/components/centered-state";
import { HomeBlock } from "@/components/home/home-block";
import { HomeContact } from "@/components/home/home-contact";
import { HomeHero, HomeHeroEmpty, HomeHeroSkeleton } from "@/components/home/home-hero";
import { HomeInstances } from "@/components/home/home-instances";
import { HomeNews } from "@/components/home/home-news";
import { HomePopular } from "@/components/home/home-popular";
import { Button } from "@/components/ui/button";
import { useCreateShortcut } from "@/hooks/use-create-shortcut";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize } from "@/hooks/use-main-size";
import { useAccounts } from "@/lib/accounts";
import type { Instance } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { homeLayout } from "@/lib/home";
import { resolveHomePick, setHomePick, useHomePick } from "@/lib/home-pick";
import { useHomePopular } from "@/lib/home-popular";
import { compareRecent, reloadInstances, useInstances } from "@/lib/instances";
import { useModpackFileShortcut } from "@/lib/modpacks";
import { newsPosts, useNews } from "@/lib/news";

/** Пока список не пришёл, раскладка рассчитана на столько сборок. */
const EXPECTED = 5;

/** Новые встают первыми, удалённые уходят, остальные места на полке не меняются. */
function nextOrder(order: string[] | null, instances: Instance[]): string[] {
	const known = new Set(order);
	const alive = new Set(instances.map((i) => i.id));
	const added = instances.filter((i) => !known.has(i.id)).sort(compareRecent);
	return [...added.map((i) => i.id), ...(order ?? []).filter((id) => alive.has(id))];
}

export function HomePage() {
	const { t } = useTranslation();
	const store = useInstances();
	const accounts = useAccounts();
	const news = useNews();
	const [ref, size] = useMainSize();
	const ready = store.status === "ready";
	const failed = store.status === "error";
	const showSkeleton = useDelayedFlag(!ready && !failed, 150);
	// Без аккаунта над блоками встаёт полоса: пока его состояние неизвестно, блоки не на своих местах.
	const settled = (ready || failed) && (accounts.status === "ready" || accounts.status === "error");
	const cta =
		(accounts.status === "ready" || accounts.status === "error") && accounts.accounts.length === 0;
	const [order, setOrder] = useState<string[] | null>(null);

	useCreateShortcut(ready);
	useModpackFileShortcut(ready && store.instances.length === 0);

	if (ready) {
		const next = nextOrder(order, store.instances);
		if (next.join("|") !== order?.join("|")) setOrder(next);
	}
	const byId = new Map(store.instances.map((i) => [i.id, i]));
	const instances = (order ?? []).flatMap((id) => byId.get(id) ?? []);

	const picked = useHomePick();
	const hero = ready ? resolveHomePick(picked, [...store.instances].sort(compareRecent)) : null;
	const heroId = hero?.id;
	// Закрепляем показанную: иначе конец чужой игры сменил бы её сам.
	useEffect(() => {
		if (heroId && heroId !== picked?.id) setHomePick(heroId);
	}, [heroId, picked]);

	const popular = useHomePopular(hero, ready || failed);
	const stories = newsPosts(news.list);
	const layout =
		size &&
		homeLayout({
			...size,
			count: failed ? null : ready ? instances.length : EXPECTED,
			news: news.list ? stories.length > 0 : news.loading,
			popular: !popular.absent,
			bar: cta ? ACCOUNT_CTA_HEIGHT : 0,
		});

	return (
		<div
			ref={ref}
			data-home={settled ? "ready" : "loading"}
			className="flex flex-1 flex-col pr-page-end pl-page select-none"
			style={
				layout ? { paddingTop: layout.top, paddingBottom: layout.bottom, gap: layout.gap } : undefined
			}
		>
			<h1 className="sr-only">{t("nav.home")}</h1>
			{layout && cta && <AccountCta />}
			{layout && (
				<div className="relative shrink-0" style={{ width: layout.width, height: layout.height }}>
					{failed ? (
						<HomeBlock rect={layout.hero} layout={layout} className="flex overflow-y-auto">
							<CenteredState
								icon={OctagonX}
								tone="destructive"
								heading="h2"
								title={t("instances.loadFailed")}
								description={store.error ? errorText(store.error) : t("errors.fallback")}
								action={
									<Button variant="outline" onClick={() => void reloadInstances()}>
										<RotateCcw />
										{t("common.retry")}
									</Button>
								}
							/>
						</HomeBlock>
					) : !ready ? (
						<HomeBlock rect={layout.hero} layout={layout} aria-busy>
							{showSkeleton && <HomeHeroSkeleton layout={layout} />}
						</HomeBlock>
					) : hero ? (
						<HomeHero instance={hero} instances={instances} layout={layout} />
					) : (
						<HomeHeroEmpty layout={layout} secondary={cta} />
					)}
					{layout.instances && (
						<HomeInstances
							instances={ready ? instances : null}
							selectedId={heroId ?? null}
							layout={layout}
							rect={layout.instances}
							showSkeleton={showSkeleton}
							onPick={setHomePick}
						/>
					)}
					{layout.news && (
						<HomeNews
							list={news.list}
							items={stories}
							seen={news.seen}
							layout={layout}
							rect={layout.news}
						/>
					)}
					{layout.popular && <HomePopular state={popular} layout={layout} rect={layout.popular} />}
					<HomeContact layout={layout} rect={layout.contact} />
				</div>
			)}
		</div>
	);
}
