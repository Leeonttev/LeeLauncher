import { FolderOpen, History, OctagonX, RotateCcw, Search, Shirt } from "lucide-react";
import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ErrorDetails } from "@/components/error-details";
import { ScrollContainerContext, useScrollContainer } from "@/components/layout/scroll-container";
import { PanelState } from "@/components/panel";
import { SearchField } from "@/components/search-field";
import { SkinCard, type SkinStep } from "@/components/skins/skin-card";
import { SkinFitting } from "@/components/skins/skin-fitting";
import { isFirstProfileLoad, wearableAccount, type SkinsCtx } from "@/components/skins/skins-context";
import { AddSkinButton, SkinFilterSegments, SkinsSide, type SkinCounts } from "@/components/skins/skins-side";
import { SkinCellsSkeleton } from "@/components/skins/skins-skeleton";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { overlayOpen, typingTarget } from "@/hooks/use-create-shortcut";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMainSize } from "@/hooks/use-main-size";
import { useAccounts } from "@/lib/accounts";
import type { SkinEntry } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { ariaShortcut, isPrimaryMod, noModifiers } from "@/lib/platform";
import {
	inAccountHistory,
	isHistorySkin,
	loadProfile,
	loadSkinLibrary,
	pickSkinFiles,
	refreshSkins,
	setSkinsPageAccount,
	setSkinsQuery,
	skinDisplayName,
	skinsAccount,
	skinRecency,
	stageView,
	tryOnSkin,
	useSkins,
	visibleForAccount,
	wearSkin,
} from "@/lib/skins";
import { skinsLayout, type SkinsLayout } from "@/lib/skins-layout";

const VIRTUAL_FROM = 200;
/** Сколько кадров ждать, пока виртуальный список нарисует нужный ряд. */
const DRAW_FRAMES = 10;

/** Место в списке — до перезапуска: возврат на страницу не начинает его сначала. */
let lastScroll = { key: "", top: 0 };

function savedTop(scrollKey: string) {
	return lastScroll.key === scrollKey ? lastScroll.top : 0;
}

export function SkinsPage() {
	const store = useSkins();
	const accounts = useAccounts();
	const [rootRef, size] = useMainSize();
	const searchRef = useRef<HTMLInputElement>(null);
	const account = skinsAccount(accounts, store.accountChoice);
	const accountId = account?.id ?? null;
	const needsRelogin = Boolean(account && (account.needsRelogin || store.relogin[account.id]));

	useEffect(() => {
		refreshSkins();
	}, []);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const primary = isPrimaryMod(event);
			const find = event.code === "KeyF" && primary;
			const open = event.code === "KeyO" && primary;
			const slash =
				(event.code === "Slash" || event.code === "NumpadDivide") &&
				noModifiers(event) &&
				!event.shiftKey;
			if (!find && !open && !slash) return;
			// Иначе Ctrl+F и Ctrl+O перехватит сам WebView.
			if (find || open) event.preventDefault();
			if (overlayOpen() || event.repeat) return;
			if (open) {
				void pickSkinFiles();
				return;
			}
			if (typingTarget(event.target)) return;
			event.preventDefault();
			searchRef.current?.focus();
			searchRef.current?.select();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	// Профиль — при входе на страницу и смене аккаунта. Частоту запросов бережёт ядро.
	useEffect(() => {
		setSkinsPageAccount(accountId);
		if (accountId && !needsRelogin) void loadProfile(accountId);
		return () => setSkinsPageAccount(null);
	}, [accountId, needsRelogin]);

	const microsoft = accounts.accounts.filter((other) => other.kind === "microsoft");
	const view = stageView(store, accountId);
	// Чужая история скрыта: скин, бывший только на другом аккаунте, здесь не показываем.
	const items = sortedSkins(
		store.items.filter((skin) => visibleForAccount(skin, accountId)),
		view.current?.skinId,
	);
	const counts: SkinCounts = {
		all: items.length,
		uploaded: items.filter((skin) => !isHistorySkin(skin)).length,
		history: items.filter((skin) => inAccountHistory(skin, accountId)).length,
	};
	const layout = size && skinsLayout({ ...size, accounts: microsoft.length, count: items.length });

	return (
		<div
			ref={rootRef}
			className="flex min-h-0 flex-1"
			style={
				layout
					? {
							gap: layout.gap,
							padding: `${layout.top}px ${layout.gutter}px ${layout.bottom}px`,
						}
					: undefined
			}
		>
			{layout && account && (
				<>
					{layout.side > 0 && (
						<SkinsSide
							layout={layout}
							accounts={microsoft}
							selected={account}
							offline={microsoft.length < accounts.accounts.length}
							filter={store.filter}
							counts={store.status === "ready" ? counts : null}
						/>
					)}
					<Library
						ctx={{ store, account, needsRelogin, view }}
						layout={layout}
						items={items}
						counts={counts}
						searchRef={searchRef}
					/>
					<SkinFitting ctx={{ store, account, needsRelogin, view }} layout={layout} />
				</>
			)}
		</div>
	);
}

/** Надетый — первым, дальше новые сверху: по «последний раз видели» или дате добавления. */
function sortedSkins(items: SkinEntry[], wornId: string | null | undefined) {
	return items
		.map((skin, index) => ({ skin, index, recency: skinRecency(skin) }))
		.sort((a, b) => {
			const worn = Number(b.skin.id === wornId) - Number(a.skin.id === wornId);
			return worn || b.recency - a.recency || a.index - b.index;
		})
		.map((entry) => entry.skin);
}

function Library({
	ctx,
	layout,
	items,
	counts,
	searchRef,
}: {
	ctx: SkinsCtx;
	layout: SkinsLayout;
	items: SkinEntry[];
	counts: SkinCounts;
	searchRef: RefObject<HTMLInputElement | null>;
}) {
	const { t } = useTranslation();
	const { store, account } = ctx;
	const { filter } = store;
	const loading = store.status === "idle" || store.status === "loading";
	const lateLoading = useDelayedFlag(loading, 150);
	const alone = layout.side === 0;
	const inFilter =
		filter === "uploaded"
			? items.filter((skin) => !isHistorySkin(skin))
			: filter === "history"
				? items.filter((skin) => inAccountHistory(skin, account.id))
				: items;
	const query = store.query.trim().toLocaleLowerCase();
	const visible = query
		? inFilter.filter((skin) => skinDisplayName(skin, account.id).toLocaleLowerCase().includes(query))
		: inFilter;
	const ready = store.status === "ready";
	const scrollKey = `${account.id}|${filter}|${query}`;
	const searchable = ready && items.length > 0;

	const pickButton = (
		<Button variant="outline" onClick={() => void pickSkinFiles()}>
			<FolderOpen />
			{t("skins.empty.pick")}
		</Button>
	);

	let state: ReactNode = null;
	if (store.status === "error") {
		state = (
			<PanelState
				icon={<OctagonX className="text-destructive" />}
				title={t("skins.libraryError")}
				text={store.error ? errorText(store.error) : t("errors.fallback")}
				action={
					<Button variant="outline" onClick={() => void loadSkinLibrary()}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				}
				footer={store.error?.details ? <ErrorDetails details={store.error.details} /> : undefined}
				className="flex-1"
			/>
		);
	} else if (ready && !items.length) {
		state = (
			<PanelState
				icon={<Shirt />}
				title={t("skins.empty.title")}
				text={t("skins.empty.text")}
				action={pickButton}
				className="flex-1"
			/>
		);
	} else if (ready && !inFilter.length) {
		state =
			filter === "history" ? (
				<PanelState
					icon={<History />}
					title={t("skins.empty.historyTitle")}
					text={t("skins.empty.historyText")}
					className="flex-1"
				/>
			) : (
				<PanelState
					icon={<Shirt />}
					title={t("skins.empty.uploadedTitle")}
					action={pickButton}
					className="flex-1"
				/>
			);
	} else if (ready && !visible.length) {
		state = (
			<PanelState
				icon={<Search />}
				title={t("skins.notFound")}
				action={
					<Button
						variant="outline"
						onClick={() => {
							setSkinsQuery("");
							searchRef.current?.focus();
						}}
					>
						{t("skins.clearSearch")}
					</Button>
				}
				className="flex-1"
			/>
		);
	}

	const search = searchable ? (
		<SearchField
			inputRef={searchRef}
			value={store.query}
			onChange={setSkinsQuery}
			placeholder={t("skins.search")}
			keyShortcuts={`${ariaShortcut("F")} /`}
			className="min-w-0 flex-1"
		/>
	) : loading && lateLoading ? (
		<Skeleton className="h-9 flex-1 rounded-lg" />
	) : (
		<div className="flex-1" />
	);

	return (
		<section
			data-skins-drop-zone
			aria-label={t("skins.title")}
			className="flex shrink-0 flex-col overflow-clip rounded-2xl bg-panel"
			style={{ width: layout.middle, padding: layout.padding, paddingBottom: 0 }}
		>
			{alone ? (
				<div className="flex h-9 shrink-0 items-center gap-3">
					<h1 className="shrink-0 pl-1 text-[22px]/7 font-semibold tracking-[-0.02em]">
						{t("skins.title")}
					</h1>
					{!loading && <SkinFilterSegments filter={filter} counts={counts} />}
					{search}
					<AddSkinButton compact={layout.size === "s"} />
				</div>
			) : (
				(searchable || loading) && <div className="flex h-9 shrink-0">{search}</div>
			)}
			<p role="status" className="sr-only">
				{ready && (query || filter !== "all") ? t("skins.found", { count: visible.length }) : ""}
			</p>
			{loading
				? lateLoading && (
						<div className="flex min-h-0 flex-1 flex-col pt-3">
							<SkinCellsSkeleton layout={layout} />
						</div>
					)
				: (state ?? (
						<SkinScroller layout={layout} scrollKey={scrollKey} addedSeq={store.addedSeq}>
							<SkinGrid items={visible} ctx={ctx} layout={layout} scrollKey={scrollKey} />
						</SkinScroller>
					))}
		</section>
	);
}

/** Полоса прокрутки лежит в отступе блока, поэтому ширина ячеек от неё не зависит. */
function SkinScroller({
	layout,
	scrollKey,
	addedSeq,
	children,
}: {
	layout: SkinsLayout;
	scrollKey: string;
	addedSeq: number;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const lastAdded = useRef(addedSeq);

	useLayoutEffect(() => {
		const node = ref.current;
		if (node) node.scrollTop = savedTop(scrollKey);
	}, [scrollKey]);

	useEffect(() => {
		if (lastAdded.current === addedSeq) return;
		lastAdded.current = addedSeq;
		ref.current?.scrollTo({ top: 0 });
	}, [addedSeq]);

	return (
		<div
			ref={ref}
			tabIndex={-1}
			className="mt-1.5 min-h-0 flex-1 overflow-x-clip overflow-y-auto pt-1.5 outline-none"
			style={{
				marginInline: -layout.padding,
				paddingLeft: layout.padding,
				paddingBottom: layout.padding,
			}}
			onScroll={(event) => {
				lastScroll = { key: scrollKey, top: event.currentTarget.scrollTop };
			}}
		>
			<ScrollContainerContext value={ref}>
				<div style={{ width: layout.inner }}>{children}</div>
			</ScrollContainerContext>
		</div>
	);
}

/** Как и стрелки Radix, сразу примеряет. */
function pickCard(id: string): boolean {
	const card = focusCard(id);
	card?.click();
	return Boolean(card);
}

function focusCard(id: string) {
	const card = document.querySelector<HTMLElement>(`[data-skin-card="${id}"]`);
	card?.focus();
	return card;
}

type Rows = Virtualizer<HTMLElement, Element>;

function SkinGrid({
	items,
	ctx,
	layout,
	scrollKey,
}: {
	items: SkinEntry[];
	ctx: SkinsCtx;
	layout: SkinsLayout;
	scrollKey: string;
}) {
	const { t } = useTranslation();
	const { store, account, view } = ctx;
	const { columns, row } = layout;
	const scrollRef = useScrollContainer();
	const rowsRef = useRef<Rows | null>(null);
	const checkedId = view.entry?.id ?? null;
	const checkedVisible = items.some((skin) => skin.id === checkedId);
	const tabStop = checkedVisible ? checkedId : items[0]?.id;
	const wearable = wearableAccount(ctx);
	const takeOffLocked = isFirstProfileLoad(store, account.id);
	const fresh = new Set(store.fresh);

	const goTo = (index: number, reach: (id: string) => unknown = pickCard) => {
		const id = items[index]?.id;
		if (!id || reach(id)) return;
		rowsRef.current?.scrollToIndex(Math.floor(index / columns));
		let frames = DRAW_FRAMES;
		const wait = () => {
			if (!reach(id) && --frames > 0) requestAnimationFrame(wait);
		};
		requestAnimationFrame(wait);
	};

	// Надели — скин переехал в начало: список и фокус идут за ним, примерка не меняется.
	const focused = useRef<string | null>(null);
	const place = useRef({ index: -1, scrollKey, added: store.addedSeq });
	const focusedPlace = () => ({
		index: items.findIndex((skin) => skin.id === focused.current),
		scrollKey,
		added: store.addedSeq,
	});
	useLayoutEffect(() => {
		const before = place.current;
		const now = focusedPlace();
		place.current = now;
		if (now.index < 0 || before.index < 0 || now.index === before.index) return;
		if (now.scrollKey !== before.scrollKey || now.added !== before.added) return;
		const active = document.activeElement;
		const own = active?.closest("[data-skin-card]")?.getAttribute("data-skin-card") === focused.current;
		if (active !== document.body && !own) return;
		goTo(now.index, (id) => {
			const card = focusCard(id);
			card?.scrollIntoView({ block: "nearest" });
			return card;
		});
	});

	const onStep = (id: string, step: SkinStep) => {
		const index = items.findIndex((other) => other.id === id);
		const last = items.length - 1;
		const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / row)) * columns;
		switch (step) {
			case "up":
				return goTo(index - columns);
			case "down":
				return goTo(index + columns);
			case "pageUp":
				return goTo(index - page < 0 ? index % columns : index - page);
			case "pageDown":
				return goTo(Math.min(last, index + page));
			case "first":
				return goTo(0);
			case "last":
				return goTo(last);
		}
	};

	const card = (skin: SkinEntry) => (
		<SkinCard
			key={skin.id}
			skin={skin}
			scale={layout.scale}
			width={layout.cell}
			model={checkedId === skin.id ? view.model : skin.model}
			accountId={account.id}
			wornBy={view.current?.skinId === skin.id ? account : null}
			takeOffLocked={takeOffLocked}
			onWear={wearable ? (focus) => wearSkin(wearable, skin, focus) : null}
			menuTabbable={tabStop === skin.id}
			fresh={fresh.has(skin.id)}
			onStep={onStep}
		/>
	);
	const grid = {
		gridTemplateColumns: `repeat(${columns}, ${layout.cell}px)`,
		gap: layout.cellGap,
	};

	return (
		<RadioGroupPrimitive.Root
			aria-label={t("skins.title")}
			value={checkedId ?? ""}
			loop={false}
			onFocus={(event) => {
				focused.current =
					(event.target as HTMLElement)
						.closest("[data-skin-card]")
						?.getAttribute("data-skin-card") ?? null;
				place.current = focusedPlace();
			}}
			onBlur={(event) => {
				if (event.relatedTarget) focused.current = null;
			}}
			onValueChange={(id) => {
				const skin = items.find((other) => other.id === id);
				if (skin) tryOnSkin(skin);
			}}
		>
			{items.length >= VIRTUAL_FROM ? (
				<VirtualRows
					rowsRef={rowsRef}
					scrollKey={scrollKey}
					items={items}
					columns={columns}
					height={row}
					grid={grid}
				>
					{card}
				</VirtualRows>
			) : (
				<div className="grid" style={grid}>
					{items.map(card)}
				</div>
			)}
		</RadioGroupPrimitive.Root>
	);
}

function VirtualRows({
	rowsRef,
	scrollKey,
	items,
	columns,
	height,
	grid,
	children,
}: {
	rowsRef: Ref<Rows>;
	scrollKey: string;
	items: SkinEntry[];
	columns: number;
	/** Шаг ряда зависит от размера фигурки. */
	height: number;
	grid: { gridTemplateColumns: string; gap: number };
	children: (skin: SkinEntry) => ReactNode;
}) {
	const scrollRef = useScrollContainer();
	// Компилятор React не мемоизирует компонент с виртуализатором — так и нужно.
	// eslint-disable-next-line react-hooks/incompatible-library
	const virtualizer = useVirtualizer<HTMLElement, Element>({
		count: Math.ceil(items.length / columns),
		getScrollElement: () => scrollRef.current,
		estimateSize: () => height,
		overscan: 3,
		// Иначе при появлении он сам прокрутит список к началу.
		initialOffset: () => savedTop(scrollKey),
	});
	useLayoutEffect(() => virtualizer.measure(), [virtualizer, height]);
	useLayoutEffect(() => {
		if (typeof rowsRef === "object" && rowsRef) rowsRef.current = virtualizer;
	}, [rowsRef, virtualizer]);
	return (
		<div className="relative" style={{ height: virtualizer.getTotalSize() - grid.gap }}>
			{virtualizer.getVirtualItems().map((item) => (
				<div
					key={item.key}
					className="absolute inset-x-0 top-0 grid"
					style={{ ...grid, transform: `translateY(${item.start}px)` }}
				>
					{items.slice(item.index * columns, item.index * columns + columns).map(children)}
				</div>
			))}
		</div>
	);
}
