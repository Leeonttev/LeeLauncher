import { AnimatePresence, motion } from "motion/react";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import { RemoveAccountDialog } from "@/components/accounts/remove-account-dialog";
import { ContentVersionDialog } from "@/components/catalog/content-version-dialog";
import { DepsDialog } from "@/components/catalog/deps-dialog";
import { DropOverlay } from "@/components/drop-overlay";
import { ErrorBoundary } from "@/components/error-boundary";
import { ExportDialog } from "@/components/export/export-dialog";
import { useHistoryNavigation } from "@/hooks/use-history-navigation";
import { useSettingsShortcut } from "@/hooks/use-settings-shortcut";
import { ScrollContainerContext } from "@/components/layout/scroll-container";
import { ManualDialog } from "@/components/manual/manual-dialog";
import { CoverEditorDialog } from "@/components/instances/cover-editor-dialog";
import { SkinDialogs } from "@/components/skins/skin-dialogs";
import { SkinsLocked } from "@/components/skins/skins-locked";
import { SkinsPageSkeleton } from "@/components/skins/skins-skeleton";
import { FailedFilesDialog } from "@/components/modpacks/failed-files-dialog";
import { InstallModpackDialog } from "@/components/modpacks/install-modpack-dialog";
import { UnlinkModpackDialog } from "@/components/modpacks/unlink-modpack-dialog";
import { UpdateModpackDialog } from "@/components/modpacks/update-modpack-dialog";
import { initAccounts, useAccounts } from "@/lib/accounts";
import { initCatalogSources } from "@/lib/catalog";
import { initContent } from "@/lib/content";
import { initGameLog } from "@/lib/game-log";
import { initScreenshots } from "@/lib/screenshots";
import { initWorlds } from "@/lib/worlds";
import { initDownloads } from "@/lib/downloads";
import { useAppearance } from "@/lib/appearance";
import { initInstances } from "@/lib/instances";
import { initManual } from "@/lib/manual";
import { initMigrationNotice } from "@/lib/migration";
import {
	getRoute,
	scrollForCurrentRoute,
	setScrollReader,
	useRoute,
	type RoutePath,
	type SectionPath,
} from "@/lib/router";
import { initSkins } from "@/lib/skins";
import { initServerPacksNotice } from "@/lib/security";
import { initTrayNotice } from "@/lib/tray";
import { initWhatsNew } from "@/lib/whats-new";
import { cn } from "@/lib/utils";
import { CatalogPage } from "@/pages/catalog/catalog-page";
import { ProjectPage } from "@/pages/catalog/project-page";
import { HomePage } from "@/pages/home";
import { CreateInstanceDialog } from "@/pages/instances/create-instance-dialog";
import { GroupDialogs } from "@/pages/instances/group-dialogs";
import { InstanceDialogs } from "@/pages/instances/instance-dialogs";
import { InstancePage } from "@/pages/instances/instance-page";
import { InstancesPage } from "@/pages/instances/instances-page";
import { LaunchPickDialog } from "@/pages/instances/launch-pick-dialog";
import { SettingsPage } from "@/pages/settings/settings-page";
import { WhatsNewPage } from "@/pages/whats-new/whats-new-page";

/** Просмотр в 3D тяжёлый: грузится при первом входе на страницу. */
const LazySkinsPage = lazy(() =>
	import("@/pages/skins/skins-page").then((module) => ({ default: module.SkinsPage })),
);

/** Без аккаунтов Microsoft раздел закрыт, код страницы не грузится. */
function SkinsRoute() {
	const accounts = useAccounts();
	if (accounts.status === "idle" || accounts.status === "loading") return <SkinsPageSkeleton />;
	if (!accounts.accounts.some((account) => account.kind === "microsoft")) return <SkinsLocked />;
	return (
		<Suspense fallback={<SkinsPageSkeleton />}>
			<LazySkinsPage />
		</Suspense>
	);
}

const pages: Record<SectionPath, ComponentType> = {
	"/": HomePage,
	"/instances": InstancesPage,
	"/catalog": CatalogPage,
	"/skins": SkinsRoute,
	"/settings": SettingsPage,
};

const easeOut = [0.22, 1, 0.36, 1] as const;

const SCROLL_RESTORE_MS = 1000;

/** Прокручиваются части страницы, а не холст. */
function isFullHeight(route: RoutePath) {
	return (
		route.startsWith("/instances") ||
		route.startsWith("/catalog") ||
		route === "/skins" ||
		route.startsWith("/settings") ||
		route === "/whats-new"
	);
}

/** Блоки настроек — одна страница: при смене раздела она не появляется заново. */
function pageKey(route: RoutePath) {
	return route.startsWith("/settings") ? "/settings" : route;
}

/**
 * Возвращает холст к месту после шага назад/вперёд. Содержимое может догружаться:
 * пока высоты не хватает, повторяем по мере роста, не дольше секунды и до первой прокрутки пользователем.
 */
function restoreScroll(main: HTMLElement, top: number): () => void {
	main.scrollTo({ top, behavior: "instant" });
	if (top === 0) return () => {};
	const content = main.firstElementChild;
	const observer = new ResizeObserver(() => main.scrollTo({ top, behavior: "instant" }));
	if (content) observer.observe(content);
	const events = ["wheel", "keydown", "pointerdown", "touchstart"] as const;
	const stop = () => {
		observer.disconnect();
		clearTimeout(timer);
		for (const name of events) window.removeEventListener(name, stop, true);
	};
	const timer = setTimeout(stop, SCROLL_RESTORE_MS);
	for (const name of events) window.addEventListener(name, stop, { capture: true, passive: true });
	return stop;
}

/** Срабатывает до кадра, когда новая страница встала на место прежней. */
function PageMounted({ onMount }: { onMount: () => void }) {
	const callback = useRef(onMount);
	useLayoutEffect(() => callback.current(), []);
	return null;
}

export function AppShell() {
	const { reduceMotion } = useAppearance();
	const route = useRoute();
	const scrollRef = useRef<HTMLElement>(null);
	const stopRestore = useRef<(() => void) | null>(null);
	const Page = route.startsWith("/instances/")
		? InstancePage
		: route.startsWith("/catalog/")
			? ProjectPage
			: route.startsWith("/settings")
				? SettingsPage
				: route === "/whats-new"
					? WhatsNewPage
					: pages[route as SectionPath];
	// Эти страницы рисуют отступы сами.
	const fullBleed =
		route === "/" ||
		route === "/skins" ||
		route.startsWith("/instances") ||
		route.startsWith("/catalog") ||
		route.startsWith("/settings") ||
		route === "/whats-new";
	const fullHeight = isFullHeight(route);
	// Вид холста меняется вместе со страницей, а не с маршрутом: иначе уходящая страница сдвинулась бы.
	const [shownFullHeight, setShownFullHeight] = useState(fullHeight);

	useEffect(() => {
		initAccounts();
		initInstances();
		initDownloads();
		initContent();
		initWorlds();
		initScreenshots();
		initGameLog();
		initCatalogSources();
		initManual();
		initSkins();
		void initMigrationNotice();
		initTrayNotice();
		initServerPacksNotice();
		initWhatsNew();
	}, []);

	useHistoryNavigation();
	useSettingsShortcut();

	useEffect(() => {
		setScrollReader(() => scrollRef.current?.scrollTop ?? 0);
		return () => {
			setScrollReader(null);
			stopRestore.current?.();
		};
	}, []);

	const onPageExited = () => {
		stopRestore.current?.();
		stopRestore.current = null;
		const main = scrollRef.current;
		if (!main) return;
		// У страниц на всю высоту холст не прокручивается, у них своя прокрутка.
		stopRestore.current = restoreScroll(main, isFullHeight(getRoute()) ? 0 : scrollForCurrentRoute());
	};

	return (
		<ScrollContainerContext value={scrollRef}>
			<div className="flex min-h-0 flex-1 flex-col">
				<main
					ref={scrollRef}
					className={cn(
						"min-h-0 flex-1 bg-background",
						// Место под полосу прокрутки занято всегда, `pr-page-end` его учитывает.
						shownFullHeight ? "overflow-hidden" : "[scrollbar-gutter:stable] overflow-y-auto",
					)}
				>
					{/* Сдвиг страницы при появлении не должен давать полосу прокрутки. */}
					<div
						className={cn(
							"flex flex-col overflow-clip",
							shownFullHeight ? "h-full" : "min-h-full",
						)}
					>
						<AnimatePresence mode="wait" onExitComplete={onPageExited}>
							<motion.div
								key={pageKey(route)}
								initial={{ opacity: 0, y: 8 }}
								animate={{
									opacity: 1,
									y: 0,
									transition: { duration: reduceMotion ? 0.12 : 0.22, ease: easeOut },
								}}
								exit={{ opacity: 0, transition: { duration: 0.12, ease: easeOut } }}
								className={cn(
									"flex min-h-0 flex-1 flex-col",
									!fullBleed &&
										(fullHeight ? "px-page pt-7" : "pt-7 pr-page-end pb-10 pl-page"),
								)}
							>
								<PageMounted onMount={() => setShownFullHeight(fullHeight)} />
								<ErrorBoundary>
									<Page />
								</ErrorBoundary>
							</motion.div>
						</AnimatePresence>
					</div>
				</main>
				<AddAccountDialog />
				<RemoveAccountDialog />
				<CreateInstanceDialog />
				<InstanceDialogs />
				<LaunchPickDialog />
				<GroupDialogs />
				<ContentVersionDialog />
				<DepsDialog />
				<InstallModpackDialog />
				<UpdateModpackDialog />
				<UnlinkModpackDialog />
				<FailedFilesDialog />
				<ExportDialog />
				<ManualDialog />
				<CoverEditorDialog />
				<SkinDialogs />
				<DropOverlay />
			</div>
		</ScrollContainerContext>
	);
}
