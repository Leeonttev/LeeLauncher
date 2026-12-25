import { ChevronRight, Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
	Fragment,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
	type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { typingTarget } from "@/hooks/use-create-shortcut";
import { useMainSize } from "@/hooks/use-main-size";
import { useAppearance } from "@/lib/appearance";
import { initGameSettings, SETTINGS_JAVA_ROWS_ID, useGameSettings } from "@/lib/game-settings";
import { ariaShortcut, isPrimaryMod, noModifiers, shortcutLabel } from "@/lib/platform";
import { SETTINGS_SECTIONS, settingsSectionOf, useRoute, type SettingsSection } from "@/lib/router";
import { settingsLayout, type SettingsLayout } from "@/lib/settings-layout";
import { openSettings, takeJumpFocus, useSettingsJump } from "@/lib/settings-nav";
import { cn } from "@/lib/utils";
import { FolderButtons } from "@/pages/settings/folders-section";
import { SettingsLoadError } from "@/pages/settings/game-section";
import { JavaRescan } from "@/pages/settings/java-section";
import { LauncherBlock } from "@/pages/settings/launcher-block";
import { SETTINGS_ENTRIES, type SettingsEntry } from "@/pages/settings/settings-index";
import { SettingsNav } from "@/pages/settings/settings-nav";
import { matchesWords, queryWords, SettingsQueryContext } from "@/pages/settings/settings-search";
import { SettingsViewContext, type SettingsView } from "@/pages/settings/settings-view";

/** Блоки по столбцам, слева направо. */
const COLUMNS: SettingsSection[][] = [
	["appearance", "game", "discord"],
	["java", "security", "folders"],
];

const FLASH_MS = 1200;
/** Плавная прокрутка дольше не идёт. */
const JUMP_MS = 900;

/** Место на странице — до перезапуска. */
let savedScroll = 0;

const headingIdOf = (section: SettingsSection) => `settings-section-${section}`;

/** Открыт диалог, меню или список: Esc и сочетания поиска принадлежат им. */
function overlayOpen() {
	return Boolean(
		document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'),
	);
}

function Rows({ entries }: { entries: SettingsEntry[] }) {
	return entries.map(({ id, render }) => <Fragment key={id}>{render()}</Fragment>);
}

function BlockHeader({ id, title, children }: { id?: string; title: string; children?: ReactNode }) {
	return (
		<div className="flex h-9 items-center justify-between gap-4">
			<h2
				id={id}
				tabIndex={id ? -1 : undefined}
				className="min-w-0 truncate text-base/6 font-semibold tracking-[-0.01em] outline-none"
			>
				{title}
			</h2>
			{children}
		</div>
	);
}

function BlockRows({ section, found }: { section: SettingsSection; found?: SettingsEntry[] }) {
	const { roomy } = useContext(SettingsViewContext);
	const failed = useGameSettings().settings.status === "error";
	if (section === "game" && failed) return <SettingsLoadError />;
	if (found) return <Rows entries={found} />;
	if (section === "folders" && !roomy) return <FolderButtons />;
	return <Rows entries={SETTINGS_ENTRIES.filter((entry) => entry.section === section)} />;
}

function Block({ section, flash }: { section: SettingsSection; flash: number | null }) {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const headingId = headingIdOf(section);
	return (
		<section
			id={section === "java" ? SETTINGS_JAVA_ROWS_ID : undefined}
			data-settings-block={section}
			aria-labelledby={headingId}
			className="relative rounded-2xl bg-panel px-3 pt-2 pb-3 min-[1100px]:px-4"
		>
			<BlockHeader id={headingId} title={t(`settings.sections.${section}.title`)}>
				{section === "java" && <JavaRescan />}
			</BlockHeader>
			<BlockRows section={section} />
			<AnimatePresence>
				{flash !== null && (
					<motion.span
						key={flash}
						aria-hidden
						initial={{ opacity: 0 }}
						animate={{ opacity: 1, transition: { duration: reduceMotion ? 0 : 0.12 } }}
						exit={{ opacity: 0, transition: { duration: reduceMotion ? 0 : 0.4 } }}
						className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-primary"
					/>
				)}
			</AnimatePresence>
		</section>
	);
}

function columnOf(section: SettingsSection) {
	return COLUMNS.findIndex((column) => column.includes(section));
}

/** Переходы к блокам, их обводка и отметка в списке разделов, которая идёт следом за прокруткой. */
function useBlocks(paneRef: RefObject<HTMLDivElement | null>, searching: boolean) {
	const { reduceMotion } = useAppearance();
	const target = settingsSectionOf(useRoute());
	const jump = useSettingsJump();
	const [active, setActive] = useState<SettingsSection>(target ?? "appearance");
	const [flash, setFlash] = useState<{ section: SettingsSection; key: number } | null>(null);
	const picked = useRef<SettingsSection>(active);
	const travelling = useRef(false);
	const flashKey = useRef(0);

	const blockOf = (section: SettingsSection) =>
		paneRef.current?.querySelector<HTMLElement>(`[data-settings-block="${section}"]`) ?? null;

	const follow = () => {
		const pane = paneRef.current;
		if (!pane) return;
		savedScroll = pane.scrollTop;
		const max = pane.scrollHeight - pane.clientHeight;
		if (travelling.current || max <= 1) return;
		const own = blockOf(picked.current);
		// Внизу страницы верх блока до края не доходит: отметка остаётся на выбранном.
		if (own && pane.scrollTop >= max - 1 && own.offsetTop + own.offsetHeight > pane.scrollTop)
			return setActive(picked.current);
		const column = COLUMNS[Math.max(0, columnOf(picked.current))];
		let best = column[0];
		let distance = Infinity;
		for (const section of column) {
			const block = blockOf(section);
			if (!block) continue;
			const away = Math.abs(block.offsetTop - pane.scrollTop);
			if (away < distance) {
				distance = away;
				best = section;
			}
		}
		setActive(best);
	};

	// До первого кадра: возврат на прежнее место.
	useLayoutEffect(() => {
		const pane = paneRef.current;
		if (pane && !searching) pane.scrollTop = savedScroll;
	}, [paneRef, searching]);

	useEffect(() => {
		const pane = paneRef.current;
		const block = target && blockOf(target);
		if (!pane || !target || !block) return;
		const focus = takeJumpFocus();
		picked.current = target;
		setActive(target);
		setFlash({ section: target, key: ++flashKey.current });
		travelling.current = true;
		const end = () => {
			travelling.current = false;
		};
		pane.addEventListener("scrollend", end, { once: true });
		const max = pane.scrollHeight - pane.clientHeight;
		if (Math.abs(Math.min(block.offsetTop, max) - pane.scrollTop) < 1) end();
		pane.scrollTo({
			top: block.offsetTop,
			behavior: reduceMotion || focus === "field" ? "instant" : "smooth",
		});
		if (focus === "heading") document.getElementById(headingIdOf(target))?.focus({ preventScroll: true });
		const stop = setTimeout(end, JUMP_MS);
		const fade = setTimeout(() => setFlash(null), FLASH_MS);
		return () => {
			clearTimeout(stop);
			clearTimeout(fade);
			pane.removeEventListener("scrollend", end);
		};
		// Только сам переход: смена «Меньше анимаций» прокручивать не должна.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [target, jump]);

	return { active, flash, follow };
}

function Blocks({
	layout,
	paneRef,
	flash,
	onScroll,
}: {
	layout: SettingsLayout;
	paneRef: RefObject<HTMLDivElement | null>;
	flash: { section: SettingsSection; key: number } | null;
	onScroll: () => void;
}) {
	const { main, gutter, gap, height, column } = layout;
	return (
		// Полоса прокрутки — в поле страницы, правее блоков.
		<div
			ref={paneRef}
			onScroll={onScroll}
			className="absolute top-0 overflow-x-clip overflow-y-auto"
			style={{ left: main.left, width: main.width + gutter, height }}
		>
			<div className="relative flex items-start" style={{ width: main.width, gap }}>
				{COLUMNS.map((sections) => (
					<div key={sections[0]} className="flex flex-col" style={{ width: column, gap }}>
						{sections.map((section) => (
							<Block
								key={section}
								section={section}
								flash={flash?.section === section ? flash.key : null}
							/>
						))}
					</div>
				))}
			</div>
		</div>
	);
}

function SearchResults({
	layout,
	results,
	query,
	onShow,
	onClear,
}: {
	layout: SettingsLayout;
	results: SettingsEntry[];
	query: string;
	onShow: (section: SettingsSection) => void;
	onClear: () => void;
}) {
	const { t } = useTranslation();
	const groups = SETTINGS_SECTIONS.map((section) => ({
		section,
		entries: results.filter((entry) => entry.section === section),
	})).filter((group) => group.entries.length > 0);

	return (
		<div
			className="absolute top-0 overflow-x-clip overflow-y-auto rounded-2xl bg-panel px-3 pt-2 pb-3 min-[1100px]:px-4"
			style={{ left: layout.main.left, width: layout.main.width, height: layout.height }}
		>
			<p role="status" className="sr-only">
				{results.length
					? t("settings.search.found", { count: results.length })
					: t("settings.search.empty")}
			</p>
			{groups.length === 0 ? (
				<div className="flex h-full flex-col items-center justify-center text-center">
					<Search className="size-6 text-muted-foreground" />
					<h2 className="mt-3 text-[17px]/6 font-semibold">{t("settings.search.empty")}</h2>
					<p className="mt-1 max-w-full truncate text-[13px]/[18px] text-muted-foreground">
						{t("settings.search.emptyQuery", { query: query.trim() })}
					</p>
					<Button variant="outline" className="mt-4" onClick={onClear}>
						{t("settings.search.clear")}
					</Button>
				</div>
			) : (
				<div className="flex max-w-[800px] flex-col gap-4">
					{groups.map(({ section, entries }) => {
						const title = t(`settings.sections.${section}.title`);
						return (
							<section key={section} aria-label={title}>
								<BlockHeader title={title}>
									<Button
										variant="ghost"
										size="sm"
										aria-label={`${t("settings.search.show")}: ${title}`}
										className="-mr-2 px-2"
										onClick={() => onShow(section)}
									>
										{t("settings.search.show")}
										<ChevronRight />
									</Button>
								</BlockHeader>
								<BlockRows section={section} found={entries} />
							</section>
						);
					})}
				</div>
			)}
		</div>
	);
}

function SettingsScreen({ layout }: { layout: SettingsLayout }) {
	const { t, i18n } = useTranslation();
	const [query, setQuery] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);
	const paneRef = useRef<HTMLDivElement>(null);
	const jump = useSettingsJump();
	const narrow = layout.size === "s";

	// Просят показать блок — поиск больше не нужен. В рендере, чтобы блоки были на месте раньше перехода.
	const [seenJump, setSeenJump] = useState(jump);
	if (seenJump !== jump) {
		setSeenJump(jump);
		setQuery("");
	}

	const words = useMemo(() => queryWords(query), [query]);
	const results = useMemo(
		() => (words.length ? SETTINGS_ENTRIES.filter((entry) => matchesWords(entry.texts(), words)) : null),
		// Тексты строк зависят от языка.
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[words, i18n.language],
	);
	const counts = useMemo(() => {
		if (!results) return null;
		const next: Partial<Record<SettingsSection, number>> = {};
		for (const entry of results) next[entry.section] = (next[entry.section] ?? 0) + 1;
		return next;
	}, [results]);
	const searching = results !== null;
	const { active, flash, follow } = useBlocks(paneRef, searching);

	useEffect(() => initGameSettings(), []);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const ctrlF = event.code === "KeyF" && isPrimaryMod(event);
			const slash =
				(event.code === "Slash" || event.code === "NumpadDivide") &&
				noModifiers(event) &&
				!event.shiftKey;
			if ((ctrlF || slash) && !overlayOpen()) {
				if (slash && typingTarget(event.target)) return;
				event.preventDefault();
				searchRef.current?.focus();
				searchRef.current?.select();
				return;
			}
			if (event.key === "Escape" && !event.defaultPrevented && !overlayOpen()) {
				if (typingTarget(event.target)) return;
				const input = searchRef.current;
				if (!input?.value) return;
				event.preventDefault();
				setQuery("");
				input.focus();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	const show = (section: SettingsSection, focus = true) =>
		openSettings(section, undefined, undefined, { replace: true, focus });

	const view = useMemo<SettingsView>(
		() => ({ roomy: layout.roomy || searching, narrow, found: searching }),
		[layout.roomy, narrow, searching],
	);

	return (
		<SettingsQueryContext value={words}>
			<SettingsViewContext value={view}>
				<div
					className="absolute top-0 left-0 flex flex-col select-none"
					style={{ width: layout.side, height: layout.height, gap: layout.gap }}
				>
					<div
						className="shrink-0 rounded-2xl bg-panel"
						style={{ height: layout.upper, padding: layout.padding }}
					>
						<h1
							className={cn(
								"flex items-center px-2.5 font-semibold tracking-[-0.02em]",
								narrow ? "text-xl" : "text-[22px]",
							)}
							style={{ height: layout.title }}
						>
							{t("settings.title")}
						</h1>
						<SearchField
							inputRef={searchRef}
							value={query}
							onChange={setQuery}
							placeholder={t("settings.search.placeholder")}
							keyShortcuts={`${ariaShortcut("F")} /`}
							className="mb-3"
							extra={!query && <Kbd className="mr-2">{shortcutLabel("F")}</Kbd>}
							onKeyDown={(event) => {
								if (event.key === "Escape" && !query) {
									event.preventDefault();
									event.currentTarget.blur();
								}
							}}
						/>
						<SettingsNav section={active} counts={counts} item={layout.item} onSelect={show} />
					</div>
					<LauncherBlock layout={layout} />
				</div>
				{results ? (
					<SearchResults
						layout={layout}
						results={results}
						query={query}
						onShow={show}
						onClear={() => {
							setQuery("");
							searchRef.current?.focus();
						}}
					/>
				) : (
					<Blocks layout={layout} paneRef={paneRef} flash={flash} onScroll={follow} />
				)}
			</SettingsViewContext>
		</SettingsQueryContext>
	);
}

export function SettingsPage() {
	const [ref, size] = useMainSize();
	if (!size) return <div ref={ref} className="flex flex-1" />;
	const layout = settingsLayout({ ...size, columns: COLUMNS.length });
	return (
		<div ref={ref} className="flex flex-1 flex-col px-page" style={{ paddingTop: layout.top }}>
			<div className="relative shrink-0" style={{ width: layout.width, height: layout.height }}>
				<SettingsScreen layout={layout} />
			</div>
		</div>
	);
}
