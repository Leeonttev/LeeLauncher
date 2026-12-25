import { ChevronLeft, History } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { FadeScroll } from "@/components/fade-scroll";
import { ReleaseNotes } from "@/components/updates/release-notes";
import { UpdateCheckStatus } from "@/components/updates/update-check";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppVersion } from "@/hooks/use-app-version";
import { useMainSize } from "@/hooks/use-main-size";
import { useAppearance } from "@/lib/appearance";
import { changelogDate, changelogUpTo, parseNotes, type ChangelogEntry } from "@/lib/changelog";
import { formatLongDate } from "@/lib/format";
import { ariaBackShortcut } from "@/lib/platform";
import { goBack } from "@/lib/router";
import { settingsLayout, type SettingsLayout } from "@/lib/settings-layout";
import { cn } from "@/lib/utils";
import { isUnseenVersion, markWhatsNewSeen, useWhatsNew } from "@/lib/whats-new";
import { CheckUpdatesButton } from "@/pages/settings/launcher-block";

/** Клавиши, которыми человек сам листает ленту. */
const SCROLL_KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];

const headingId = (version: string) => `whats-new-${version}`;

/** Год — только если он не нынешний. */
function useShortDate() {
	const { i18n } = useTranslation();
	return (value: string | null) => {
		const date = changelogDate(value);
		if (!date) return null;
		if (date.getFullYear() !== new Date().getFullYear()) return formatLongDate(date);
		return new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long" }).format(date);
	};
}

function Release({
	entry,
	isNew,
	isCurrent,
	columns,
}: {
	entry: ChangelogEntry;
	isNew: boolean;
	isCurrent: boolean;
	columns: number;
}) {
	const { t, i18n } = useTranslation();
	const shortDate = useShortDate();
	const parsed = useMemo(() => parseNotes(entry.notes, i18n.language), [entry.notes, i18n.language]);
	const date = shortDate(entry.date);
	return (
		<article data-version={entry.version} aria-labelledby={headingId(entry.version)}>
			<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
				<h2
					id={headingId(entry.version)}
					tabIndex={-1}
					className="text-[22px]/7 font-semibold tracking-[-0.015em] outline-none"
				>
					{entry.version}
				</h2>
				{date && <span className="text-sm/5 text-muted-foreground">{date}</span>}
				{isNew && <Badge>{t("whatsNew.badgeNew")}</Badge>}
				{isCurrent && <Badge variant="secondary">{t("whatsNew.badgeCurrent")}</Badge>}
			</div>
			<ReleaseNotes parsed={parsed} columns={columns} />
		</article>
	);
}

function Versions({
	entries,
	active,
	item,
	isNew,
	onSelect,
}: {
	entries: ChangelogEntry[];
	active: string;
	item: number;
	isNew: (entry: ChangelogEntry) => boolean;
	onSelect: (version: string, focusHeading: boolean) => void;
}) {
	const { t } = useTranslation();
	const shortDate = useShortDate();

	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (at === -1) return;
		let next: number;
		if (event.key === "ArrowDown") next = Math.min(buttons.length - 1, at + 1);
		else if (event.key === "ArrowUp") next = Math.max(0, at - 1);
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = buttons.length - 1;
		else return;
		event.preventDefault();
		if (next === at) return;
		buttons[next].focus();
		onSelect(entries[next].version, false);
	};

	return (
		<nav aria-label={t("whatsNew.versions")} onKeyDown={onKeyDown}>
			{entries.map((entry) => {
				const current = entry.version === active;
				const fresh = isNew(entry);
				return (
					<button
						key={entry.version}
						type="button"
						tabIndex={current ? 0 : -1}
						aria-current={current ? "true" : undefined}
						aria-label={fresh ? t("whatsNew.versionNew", { version: entry.version }) : undefined}
						onClick={() => onSelect(entry.version, true)}
						className="row-plate flex w-full items-center gap-2 px-2.5 text-left text-sm font-medium [--row-gap:1px] aria-[current]:font-semibold"
						style={{ height: item }}
					>
						{entry.version}
						{fresh && <span aria-hidden className="size-2 rounded-[3px] bg-primary" />}
						<span className="min-w-0 flex-1 truncate text-right text-[13px] font-normal text-muted-foreground">
							{shortDate(entry.date)}
						</span>
					</button>
				);
			})}
		</nav>
	);
}

function WhatsNewScreen({ layout }: { layout: SettingsLayout }) {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	const version = useAppVersion();
	const current = version.status === "ready" ? version.version : null;
	const { seen } = useWhatsNew();
	// Пометки «Новое» — по тому, что было просмотрено до входа: пока страница открыта, они не пропадают.
	const [seenAtOpen] = useState(seen);
	const [active, setActive] = useState<string | null>(null);
	const feedRef = useRef<HTMLDivElement>(null);
	/** Версия, выбранная в списке: отметка на ней, пока ленту не прокрутит сам человек. */
	const chosen = useRef<string | null>(null);
	const byHand = useRef(false);
	const loading = version.status === "loading";
	const narrow = layout.size === "s";

	useEffect(() => () => markWhatsNewSeen(), []);

	const entries = useMemo(() => (loading ? [] : changelogUpTo(current)), [loading, current]);
	const isNew = (entry: ChangelogEntry) => isUnseenVersion(entry.version, seenAtOpen, current);
	const shown = entries.find((entry) => entry.version === active)?.version ?? entries[0]?.version ?? "";

	const feed = layout.main.width - (narrow ? 32 : 48);
	const columns = feed < 800 ? 1 : feed < 1700 ? 2 : 3;

	const scrollToVersion = (next: string, behavior: ScrollBehavior) => {
		const pane = feedRef.current;
		const release = pane?.querySelector<HTMLElement>(`[data-version="${next}"]`);
		if (!pane || !release) return false;
		pane.scrollTo({ top: release.offsetTop - 16, behavior });
		return true;
	};

	// Другой размер — другая разбивка на строки: выбранная версия снова встаёт наверх.
	useLayoutEffect(() => {
		byHand.current = false;
		if (chosen.current) scrollToVersion(chosen.current, "instant");
	}, [layout.main.width, layout.height]);

	const select = (next: string, focusHeading: boolean) => {
		if (!scrollToVersion(next, reduceMotion ? "instant" : "smooth")) return;
		setActive(next);
		chosen.current = next;
		byHand.current = false;
		if (focusHeading) document.getElementById(headingId(next))?.focus({ preventScroll: true });
	};

	const follow = () => {
		const pane = feedRef.current;
		if (!pane || (chosen.current && !byHand.current)) return;
		chosen.current = null;
		const releases = Array.from(pane.querySelectorAll<HTMLElement>("[data-version]"));
		const atEnd = pane.scrollTop >= pane.scrollHeight - pane.clientHeight - 1;
		const at = atEnd
			? releases.at(-1)
			: releases
					.filter((release) => release.offsetTop <= pane.scrollTop + pane.clientHeight / 4)
					.at(-1);
		setActive((at ?? releases[0])?.dataset.version ?? null);
	};

	const takeOver = () => {
		byHand.current = true;
	};

	return (
		<>
			<div
				className="absolute top-0 left-0 flex flex-col rounded-2xl bg-panel select-none"
				style={{ width: layout.side, height: layout.height, padding: layout.padding }}
			>
				<Button
					variant="ghost"
					size="xs"
					aria-keyshortcuts={ariaBackShortcut}
					className="shrink-0 self-start px-1.5 font-normal"
					onClick={() => goBack("/settings")}
				>
					<ChevronLeft />
					{t("nav.settings")}
				</Button>
				<h1
					className={cn(
						"flex shrink-0 items-center px-2.5 font-semibold tracking-[-0.02em]",
						narrow ? "text-xl" : "text-[22px]",
					)}
					style={{ height: layout.title }}
				>
					{t("whatsNew.title")}
				</h1>
				<FadeScroll className="min-h-0 flex-1">
					{loading ? (
						Array.from({ length: 4 }, (_, i) => (
							<div key={i} className="flex items-center px-2.5" style={{ height: layout.item }}>
								<Skeleton className="h-3.5 w-full" />
							</div>
						))
					) : (
						<Versions
							entries={entries}
							active={shown}
							item={layout.item}
							isNew={isNew}
							onSelect={select}
						/>
					)}
				</FadeScroll>
				<div className="shrink-0 px-2.5 pt-3 pb-2">
					{!loading && !current && (
						<p className="text-[13px]/[18px] text-muted-foreground">
							{t("whatsNew.versionUnknown")}
						</p>
					)}
					<UpdateCheckStatus />
				</div>
				<CheckUpdatesButton narrow={narrow} />
			</div>
			<div
				ref={feedRef}
				onScroll={follow}
				onWheel={takeOver}
				onTouchMove={takeOver}
				onPointerDown={takeOver}
				onKeyDown={(event) => {
					if (SCROLL_KEYS.includes(event.key)) takeOver();
				}}
				className="absolute top-0 overflow-x-clip overflow-y-auto rounded-2xl bg-panel"
				style={{ left: layout.main.left, width: layout.main.width, height: layout.height }}
			>
				{loading ? (
					<div className="space-y-3 px-4 py-4 min-[1100px]:px-6">
						<Skeleton className="h-7 w-20" />
						<Skeleton className="h-4 w-full max-w-md" />
						<Skeleton className="h-4 w-full max-w-sm" />
					</div>
				) : entries.length === 0 ? (
					<div className="flex h-full flex-col items-center justify-center gap-3 text-center">
						<History className="size-6 text-muted-foreground" />
						<h2 className="text-[17px]/6 font-semibold">{t("whatsNew.empty")}</h2>
					</div>
				) : (
					<div style={{ width: layout.main.width }}>
						{entries.map((entry) => (
							<div key={entry.version} className="px-4 pt-4 pb-6 min-[1100px]:px-6">
								<Release
									entry={entry}
									isNew={isNew(entry)}
									isCurrent={entry.version === current}
									columns={columns}
								/>
							</div>
						))}
					</div>
				)}
			</div>
		</>
	);
}

export function WhatsNewPage() {
	const [ref, size] = useMainSize();
	if (!size) return <div ref={ref} className="flex flex-1" />;
	const layout = settingsLayout(size);
	return (
		<div ref={ref} className="flex flex-1 flex-col px-page" style={{ paddingTop: layout.top }}>
			<div className="relative shrink-0" style={{ width: layout.width, height: layout.height }}>
				<WhatsNewScreen layout={layout} />
			</div>
		</div>
	);
}
