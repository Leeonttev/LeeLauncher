import { OctagonX, RotateCcw, Search } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { HomeBlock } from "@/components/home/home-block";
import { BackToInstances, InstanceSide } from "@/components/instances/instance-side";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsContent } from "@/components/ui/tabs";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize } from "@/hooks/use-main-size";
import { contentApi, type Instance } from "@/lib/api";
import { errorText, toAppError } from "@/lib/errors";
import { instanceLayout, PANEL_PADDING, SECTIONS, type InstanceLayout } from "@/lib/instance-layout";
import { INSTANCE_TABS, setInstanceTab, useInstancePageState, type InstanceTab } from "@/lib/instance-page";
import { reloadInstances, useInstances } from "@/lib/instances";
import { instanceIdOf, navigate, useRoute } from "@/lib/router";
import { InstanceSettings } from "@/pages/instances/instance-settings";
import { ContentSkeleton, ContentTab } from "@/pages/instances/tabs/content-tab";
import { LogTab } from "@/pages/instances/tabs/log-tab";
import { ScreenshotsTab } from "@/pages/instances/tabs/screenshots-tab";
import { WorldsTab } from "@/pages/instances/tabs/worlds-tab";

const TABS: Record<InstanceTab, (props: { instance: Instance; layout: InstanceLayout }) => ReactNode> = {
	content: ContentTab,
	worlds: WorldsTab,
	screenshots: ScreenshotsTab,
	log: LogTab,
	settings: InstanceSettings,
};

export function InstancePage() {
	const { t } = useTranslation();
	const id = instanceIdOf(useRoute());
	const store = useInstances();
	const [ref, size] = useMainSize();
	const loading = store.status === "idle" || store.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);
	const instance = store.instances.find((i) => i.id === id) ?? null;
	const exists = instance !== null;

	// Ядро следит за папками открытой сборки и шлёт события изменений.
	useEffect(() => {
		if (!id || !exists) return;
		contentApi.watch(id).catch((err: unknown) => {
			// Сборку удалили, пока страница открыта: страница покажет «не найдена».
			if (toAppError(err).code !== "instance_not_found") console.error("instance_watch", err);
		});
		return () => {
			contentApi.watch(null).catch((err: unknown) => console.error("instance_watch", err));
		};
	}, [id, exists]);

	if (!size) return <div ref={ref} className="flex flex-1" />;
	const layout = instanceLayout(size);

	let body: ReactNode;
	if (instance) body = <InstanceView key={instance.id} instance={instance} layout={layout} />;
	else if (loading) body = showSkeleton && <PageSkeleton layout={layout} />;
	else
		body = (
			<HomeBlock
				rect={{ left: 0, top: 0, width: layout.width, height: layout.height }}
				layout={{ padding: PANEL_PADDING }}
				className="flex flex-col"
			>
				<BackToInstances />
				{store.status === "error" ? (
					<CenteredState
						icon={OctagonX}
						tone="destructive"
						title={t("instances.loadFailed")}
						description={store.error ? errorText(store.error) : t("errors.fallback")}
						action={
							<Button variant="outline" onClick={() => void reloadInstances()}>
								<RotateCcw />
								{t("common.retry")}
							</Button>
						}
					/>
				) : (
					<CenteredState
						icon={Search}
						title={t("instance.notFound.title")}
						description={t("instance.notFound.description")}
						action={
							<Button
								variant="outline"
								onClick={() => navigate("/instances", { replace: true })}
							>
								{t("instance.notFound.action")}
							</Button>
						}
					/>
				)}
			</HomeBlock>
		);

	return (
		<div ref={ref} className="flex flex-1 flex-col px-page" style={{ paddingTop: layout.top }}>
			<div className="relative shrink-0" style={{ width: layout.width, height: layout.height }}>
				{body}
			</div>
		</div>
	);
}

function InstanceView({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const tab = useInstancePageState().tabs[instance.id] ?? "content";
	const { left, width, height } = layout.main;
	return (
		<TabsPrimitive.Root
			data-instance-page
			data-instance-id={instance.id}
			orientation="vertical"
			value={tab}
			onValueChange={(next) => setInstanceTab(instance.id, next as InstanceTab)}
		>
			<InstanceSide instance={instance} layout={layout} tab={tab} />
			{INSTANCE_TABS.map((value) => {
				const Tab = TABS[value];
				return (
					<TabsContent
						key={value}
						value={value}
						className="absolute top-0 data-[state=active]:animate-in data-[state=active]:duration-(--duration-fast) data-[state=active]:fade-in-0"
						style={{ left, width, height }}
					>
						<Tab instance={instance} layout={layout} />
					</TabsContent>
				);
			})}
		</TabsPrimitive.Root>
	);
}

function PageSkeleton({ layout }: { layout: InstanceLayout }) {
	const { side, gap, main, cover, section } = layout;
	return (
		<div aria-busy>
			<HomeBlock
				rect={{ left: 0, top: 0, width: side.width, height: side.upper }}
				layout={{ padding: PANEL_PADDING }}
			>
				<div className="mt-9 flex items-center gap-3">
					<Skeleton className="shrink-0 rounded-lg" style={{ width: cover, height: cover }} />
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-4 w-full" />
						<Skeleton className="h-3 w-2/3" />
					</div>
				</div>
				<Skeleton className="mt-4 w-full rounded-lg" style={{ height: layout.button }} />
				<div className="mt-4">
					{Array.from({ length: SECTIONS }, (_, i) => (
						<div key={i} className="flex items-center" style={{ height: section }}>
							<Skeleton className="h-3.5 w-28" />
						</div>
					))}
				</div>
			</HomeBlock>
			<HomeBlock
				rect={{ left: 0, top: side.upper + gap, width: side.width, height: side.lower }}
				layout={{ padding: PANEL_PADDING }}
			/>
			<div
				className="absolute top-0"
				style={{ left: main.left, width: main.width, height: main.height }}
			>
				<ContentSkeleton layout={layout} />
			</div>
		</div>
	);
}
