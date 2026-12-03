import { ChevronRight, SearchX } from "lucide-react";
import { motion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { typingTarget } from "@/hooks/use-create-shortcut";
import { useAppVersion } from "@/hooks/use-app-version";
import { useAppearance } from "@/lib/appearance";
import { APP_NAME } from "@/lib/app-info";
import { ariaShortcut, isPrimaryMod, noModifiers, shortcutLabel } from "@/lib/platform";
import {
	navigate,
	SETTINGS_SECTIONS,
	settingsPath,
	settingsSectionOf,
	useRoute,
	type SettingsSection,
} from "@/lib/router";
import { openWhatsNew } from "@/lib/settings-nav";
import { hasUnseen, useWhatsNew } from "@/lib/whats-new";
import { AboutSection } from "@/pages/settings/about-section";
import { AdvancedSection } from "@/pages/settings/advanced-section";
import { AppearanceSection } from "@/pages/settings/appearance-section";
import { GameSection } from "@/pages/settings/game-section";
import { JavaSection } from "@/pages/settings/java-section";
import { SecuritySection } from "@/pages/settings/security-section";
import { SETTINGS_ENTRIES, type SettingsEntry } from "@/pages/settings/settings-index";
import { SettingsNav } from "@/pages/settings/settings-nav";
import { matchesWords, queryWords, SettingsQueryContext } from "@/pages/settings/settings-search";

const SECTION_VIEWS: Record<SettingsSection, (props: { headingId: string }) => ReactNode> = {
	appearance: AppearanceSection,
	game: GameSection,
	java: JavaSection,
	security: SecuritySection,
	advanced: AdvancedSection,
	about: AboutSection,
};

/** Открыт диалог, меню или список: Esc и сочетания поиска принадлежат им. */
function overlayOpen() {
	return Boolean(
		document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'),
	);
}

const headingIdOf = (section: SettingsSection) => `settings-section-${section}`;

function focusHeading(section: SettingsSection) {
	requestAnimationFrame(() => document.getElementById(headingIdOf(section))?.focus());
}

function SearchResults({
	results,
	query,
	onOpenSection,
}: {
	results: SettingsEntry[];
	query: string;
	onOpenSection: (section: SettingsSection) => void;
}) {
	const { t } = useTranslation();
	if (!results.length)
		return (
			<CenteredState
				icon={SearchX}
				heading="h2"
				fill={false}
				className="mt-20"
				title={t("settings.search.empty", { query: query.trim() })}
				description={t("settings.search.emptyHint")}
			/>
		);

	const groups = SETTINGS_SECTIONS.map((section) => ({
		section,
		entries: results.filter((entry) => entry.section === section),
	})).filter((group) => group.entries.length > 0);

	return (
		<>
			<p className="text-[13px]/[18px] text-muted-foreground">
				{t("settings.search.found", { count: results.length })}
			</p>
			{groups.map(({ section, entries }, index) => {
				const title = t(`settings.sections.${section}.title`);
				return (
					<section key={section} aria-label={title} className={index ? "mt-8" : "mt-6"}>
						<div className="flex items-center justify-between gap-4 pb-3">
							<h3 className="text-sm/5 font-semibold">{title}</h3>
							<Button
								variant="more"
								size="sm"
								aria-label={`${t("settings.search.openSection")}: ${title}`}
								onClick={() => onOpenSection(section)}
							>
								{t("settings.search.openSection")}
								<ChevronRight />
							</Button>
						</div>
						<div className="divide-y divide-border border-t border-border">
							{entries.map(({ id, render }) => (
								<Fragment key={id}>{render()}</Fragment>
							))}
						</div>
					</section>
				);
			})}
		</>
	);
}

export function SettingsPage() {
	const { t, i18n } = useTranslation();
	const { reduceMotion } = useAppearance();
	const route = useRoute();
	const section = settingsSectionOf(route) ?? "appearance";
	const version = useAppVersion();
	const unseen = hasUnseen(useWhatsNew());
	const [query, setQuery] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);
	const paneRef = useRef<HTMLDivElement>(null);
	/** Стрелки по меню — один шаг истории на серию, а не на каждый раздел. */
	const keyboardStep = useRef(false);

	// Раздел появляется прозрачностью только при смене, не при входе на страницу.
	const [shown, setShown] = useState(section);
	const [fade, setFade] = useState(false);
	if (shown !== section) {
		setShown(section);
		setFade(true);
		// Раздел открыли извне (ошибка Java, «Назад»): поиск больше не нужен.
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
	useEffect(() => {
		paneRef.current?.scrollTo({ top: 0 });
	}, [section, searching]);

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

	const openSection = (next: SettingsSection, via: "pointer" | "keyboard") => {
		const replace = via === "keyboard" && keyboardStep.current;
		keyboardStep.current = via === "keyboard";
		setQuery("");
		navigate(settingsPath(next), { replace });
	};

	const View = SECTION_VIEWS[section];

	return (
		<div className="flex h-full min-h-0">
			<aside
				className="flex w-55 shrink-0 flex-col border-r border-border px-4 pt-6 pb-4 select-none min-[1100px]:w-62"
				onBlur={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null))
						keyboardStep.current = false;
				}}
			>
				<h1 className="px-1.5 text-[28px]/[34px] font-semibold tracking-[-0.025em]">
					{t("settings.title")}
				</h1>
				<SearchField
					inputRef={searchRef}
					value={query}
					onChange={setQuery}
					placeholder={t("settings.search.placeholder")}
					keyShortcuts={`${ariaShortcut("F")} Slash`}
					className="mt-4"
					extra={
						!query && (
							<kbd className="pointer-events-none mr-2 rounded-md border border-border px-1.5 font-sans text-[11px]/4 text-muted-foreground">
								{shortcutLabel("F")}
							</kbd>
						)
					}
					onKeyDown={(event) => {
						if (event.key === "Escape" && !query) {
							event.preventDefault();
							event.currentTarget.blur();
						}
					}}
				/>
				<SettingsNav
					section={section}
					counts={counts}
					unseen={unseen}
					onSelect={openSection}
					onWhatsNew={openWhatsNew}
				/>
				<p className="mt-auto px-1.5 pt-4 text-xs text-muted-foreground">
					{version.status === "ready" ? (
						`${APP_NAME} ${version.version}`
					) : version.status === "loading" ? (
						<Skeleton className="h-4 w-24" />
					) : (
						APP_NAME
					)}
				</p>
			</aside>
			<div ref={paneRef} className="min-w-0 flex-1 overflow-y-auto">
				<div className="max-w-[840px] px-10 pt-7 pb-10">
					<SettingsQueryContext value={words}>
						{results ? (
							<SearchResults
								results={results}
								query={query}
								onOpenSection={(next) => {
									openSection(next, "pointer");
									focusHeading(next);
								}}
							/>
						) : (
							<motion.div
								key={section}
								initial={fade ? { opacity: 0 } : false}
								animate={{ opacity: 1 }}
								transition={{ duration: reduceMotion ? 0 : 0.12, ease: "easeOut" }}
							>
								<View headingId={headingIdOf(section)} />
							</motion.div>
						)}
					</SettingsQueryContext>
				</div>
			</div>
		</div>
	);
}
