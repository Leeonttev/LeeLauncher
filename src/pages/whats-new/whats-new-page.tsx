import {
	ArrowLeft,
	Check,
	ChevronDown,
	ChevronUp,
	History,
	Sparkles,
	TrendingUp,
	Wrench,
	type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AutoHeight } from "@/components/auto-height";
import { CenteredState } from "@/components/centered-state";
import { MarkdownView } from "@/components/markdown";
import { UpdateCheckButton, UpdateCheckStatus } from "@/components/updates/update-check";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppVersion } from "@/hooks/use-app-version";
import { APP_NAME } from "@/lib/app-info";
import {
	changeCount,
	changelogDate,
	changelogUpTo,
	parseNotes,
	type ChangeGroup,
	type ChangeGroupKind,
	type ChangelogEntry,
	type ParsedNotes,
} from "@/lib/changelog";
import { formatLongDate } from "@/lib/format";
import { navigate, settingsPath } from "@/lib/router";
import { isUnseenVersion, markWhatsNewSeen, useWhatsNew } from "@/lib/whats-new";
import { cn } from "@/lib/utils";

/** Больше стольких версий — ранние прячутся под одну кнопку. */
const FOLD_AFTER = 15;
const SHOWN_BEFORE_FOLD = 10;

const GROUP_ICONS: Record<ChangeGroupKind, LucideIcon> = {
	new: Sparkles,
	improved: TrendingUp,
	fixed: Wrench,
};

const GRID = "@[840px]/wn:grid-cols-[176px_minmax(0,720px)]";

function rowId(version: string) {
	return `whats-new-row-${version}`;
}

function collapseId(version: string) {
	return `whats-new-collapse-${version}`;
}

function Group({ group, first }: { group: ChangeGroup; first: boolean }) {
	const { t } = useTranslation();
	const Icon = group.kind ? GROUP_ICONS[group.kind] : null;
	const title = group.kind ? t(`whatsNew.groups.${group.kind}`) : group.title;
	return (
		<div className={first ? undefined : "mt-6"}>
			{title && (
				<h3 className="mb-2.5 flex items-center gap-1.5 text-[13px]/[18px] font-semibold text-muted-foreground">
					{Icon && <Icon className="size-3.5 text-primary-text" aria-hidden />}
					{title}
				</h3>
			)}
			<ul className="space-y-1.5">
				{group.items.map((item, index) => (
					<li key={index} className="flex max-w-[68ch] gap-2.5">
						<span
							aria-hidden
							className="mt-[9px] size-[5px] shrink-0 rounded-full bg-muted-foreground"
						/>
						<MarkdownView source={item} className="md-compact min-w-0 flex-1 select-text" />
					</li>
				))}
			</ul>
		</div>
	);
}

function Body({ parsed }: { parsed: ParsedNotes }) {
	return (
		<div className="min-w-0">
			{parsed.lead && (
				<p className="max-w-[60ch] text-lg/6 font-semibold tracking-[-0.01em] text-balance select-text">
					{parsed.lead}
				</p>
			)}
			{parsed.groups.length > 0 && (
				<div className={parsed.lead ? "mt-5" : undefined}>
					{parsed.groups.map((group, index) => (
						<Group key={index} group={group} first={index === 0} />
					))}
				</div>
			)}
		</div>
	);
}

type VersionProps = {
	entry: ChangelogEntry;
	isNew: boolean;
	isCurrent: boolean;
	expanded: boolean;
	/** Раскрыли щелчком: можно свернуть обратно. */
	collapsible: boolean;
	onToggle: () => void;
};

function Version({ entry, isNew, isCurrent, expanded, collapsible, onToggle }: VersionProps) {
	const { t, i18n } = useTranslation();
	const parsed = useMemo(() => parseNotes(entry.notes, i18n.language), [entry.notes, i18n.language]);
	const date = changelogDate(entry.date);
	const dateText = date ? formatLongDate(date) : null;
	const count = changeCount(parsed);
	const summary = parsed.lead ?? parsed.groups[0]?.items[0] ?? "";

	return (
		<li className="border-t border-border">
			<AutoHeight clip>
				{expanded ? (
					<div className={cn("grid gap-x-10 gap-y-4 py-7", GRID)}>
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 @[840px]/wn:sticky @[840px]/wn:top-6 @[840px]/wn:flex-col @[840px]/wn:items-start @[840px]/wn:gap-0 @[840px]/wn:self-start">
							<h2 className="text-[22px]/7 font-semibold tracking-[-0.015em] tabular-nums">
								{entry.version}
							</h2>
							{dateText && (
								<p className="text-[13px]/[18px] text-muted-foreground @[840px]/wn:mt-0.5">
									{dateText}
								</p>
							)}
							{(isNew || isCurrent) && (
								<div className="flex flex-wrap gap-1.5 @[840px]/wn:mt-3">
									{isNew && (
										<Badge>
											<Sparkles />
											{t("whatsNew.badgeNew")}
										</Badge>
									)}
									{isCurrent && (
										<Badge variant="secondary">
											<Check />
											{t("whatsNew.badgeCurrent")}
										</Badge>
									)}
								</div>
							)}
							{collapsible && (
								<Button
									id={collapseId(entry.version)}
									variant="ghost"
									size="xs"
									aria-expanded
									className="-ml-2.5 @[840px]/wn:mt-2"
									onClick={onToggle}
								>
									{t("whatsNew.collapse")}
									<ChevronUp />
								</Button>
							)}
						</div>
						<Body parsed={parsed} />
					</div>
				) : (
					<button
						id={rowId(entry.version)}
						type="button"
						aria-expanded={false}
						onClick={onToggle}
						className={cn(
							"group -mx-3 grid w-[calc(100%+1.5rem)] items-center gap-x-10 gap-y-1 rounded-lg px-3 py-4 text-left transition-colors duration-(--duration-fast) ease-out hover:bg-accent/50",
							GRID,
						)}
					>
						<span className="flex flex-wrap items-baseline gap-x-3 @[840px]/wn:flex-col @[840px]/wn:gap-0">
							<span className="text-base/[22px] font-semibold tabular-nums">
								{entry.version}
							</span>
							{dateText && (
								<span className="text-[13px]/[18px] text-muted-foreground">{dateText}</span>
							)}
						</span>
						<span className="flex min-w-0 items-center gap-4">
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm/5 font-medium">{summary}</span>
								<span className="block text-[13px]/[18px] text-muted-foreground">
									{t("whatsNew.changes", { count })}
								</span>
							</span>
							<ChevronDown
								aria-hidden
								className="shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
							/>
						</span>
					</button>
				)}
			</AutoHeight>
		</li>
	);
}

export function WhatsNewPage() {
	const { t } = useTranslation();
	const version = useAppVersion();
	const current = version.status === "ready" ? version.version : null;
	const { seen } = useWhatsNew();
	// Пометки «Новое» — по тому, что было просмотрено до входа: пока страница открыта, они не пропадают.
	const [seenAtOpen] = useState(seen);
	const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
	const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
	const [showEarly, setShowEarly] = useState(false);
	const pendingFocus = useRef<string | null>(null);

	useEffect(() => () => markWhatsNewSeen(), []);

	const entries = useMemo(
		() => (version.status === "loading" ? [] : changelogUpTo(current)),
		[version.status, current],
	);
	const isNew = (entry: ChangelogEntry) => isUnseenVersion(entry.version, seenAtOpen, current);
	const newCount = entries.filter(isNew).length;
	const folded = entries.length > FOLD_AFTER && !showEarly;
	const visible = folded ? entries.slice(0, SHOWN_BEFORE_FOLD) : entries;

	const openByDefault = (entry: ChangelogEntry, index: number) =>
		current ? entry.version === current || isNew(entry) : index === 0;

	useEffect(() => {
		const id = pendingFocus.current;
		if (!id) return;
		pendingFocus.current = null;
		document.getElementById(id)?.focus();
	});

	const toggle = (entry: ChangelogEntry, expanded: boolean) => {
		const { version: v } = entry;
		pendingFocus.current = expanded ? rowId(v) : collapseId(v);
		if (expanded) {
			setOpened((prev) => without(prev, v));
			setClosed((prev) => new Set(prev).add(v));
		} else {
			setClosed((prev) => without(prev, v));
			setOpened((prev) => new Set(prev).add(v));
		}
	};

	return (
		<div className="@container/wn px-10 pt-5 pb-10">
			<Button variant="ghost" size="sm" className="-ml-3" onClick={() => navigate(settingsPath())}>
				<ArrowLeft />
				{t("nav.settings")}
			</Button>
			<div className="mt-1.5 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
				<div className="min-w-0">
					<h1 className="text-[28px]/[34px] font-semibold tracking-[-0.025em]">
						{t("whatsNew.title")}
					</h1>
					<p className="mt-1 text-[13px]/[18px] text-muted-foreground">
						{t("whatsNew.description")}
					</p>
				</div>
				<div className="flex items-center gap-6">
					<div className="min-w-0 text-right">
						{version.status === "loading" ? (
							<Skeleton className="ml-auto h-4 w-24" />
						) : (
							<p className="text-sm/5 font-semibold">
								{current ? `${APP_NAME} ${current}` : t("whatsNew.versionUnknown")}
							</p>
						)}
						<UpdateCheckStatus align="end" className="mt-0.5" />
					</div>
					<UpdateCheckButton />
				</div>
			</div>
			{newCount > 0 && (
				<p className="mt-5 flex items-center gap-2 text-[13px]/[18px]">
					<Sparkles className="size-4 shrink-0 text-primary-text" aria-hidden />
					{t("whatsNew.since", { count: newCount })}
				</p>
			)}
			{version.status === "loading" ? (
				<div className="mt-5 space-y-3 border-t border-border py-7">
					<Skeleton className="h-7 w-20" />
					<Skeleton className="h-4 w-full max-w-md" />
					<Skeleton className="h-4 w-full max-w-sm" />
				</div>
			) : entries.length === 0 ? (
				<CenteredState
					icon={History}
					heading="h2"
					fill={false}
					className="mt-20"
					title={t("whatsNew.empty")}
				/>
			) : (
				<>
					<ol className="mt-5">
						{visible.map((entry, index) => {
							const byDefault = openByDefault(entry, index);
							const expanded =
								opened.has(entry.version) || (byDefault && !closed.has(entry.version));
							return (
								<Version
									key={entry.version}
									entry={entry}
									isNew={isNew(entry)}
									isCurrent={entry.version === current}
									expanded={expanded}
									collapsible={opened.has(entry.version)}
									onToggle={() => toggle(entry, expanded)}
								/>
							);
						})}
					</ol>
					<div className="border-t border-border pt-5">
						{folded ? (
							<Button
								variant="outline"
								size="sm"
								onClick={() => {
									pendingFocus.current = rowId(entries[SHOWN_BEFORE_FOLD].version);
									setShowEarly(true);
								}}
							>
								{t("whatsNew.earlier", { count: entries.length - SHOWN_BEFORE_FOLD })}
							</Button>
						) : (
							<p
								className={cn(
									"text-[13px]/[18px] text-muted-foreground",
									"@[840px]/wn:pl-[216px]",
								)}
							>
								{t("whatsNew.end")}
							</p>
						)}
					</div>
				</>
			)}
		</div>
	);
}

function without(set: ReadonlySet<string>, value: string): ReadonlySet<string> {
	if (!set.has(value)) return set;
	const next = new Set(set);
	next.delete(value);
	return next;
}
