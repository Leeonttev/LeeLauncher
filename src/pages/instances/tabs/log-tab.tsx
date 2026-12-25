import {
	ArrowUpRight,
	Copy,
	FolderOpen,
	Info,
	OctagonX,
	Play,
	RotateCcw,
	ScrollText,
	type LucideIcon,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { CenteredState } from "@/components/centered-state";
import { GameAccount } from "@/components/instances/game-account";
import { InstancePanel } from "@/components/instances/instance-panel";
import { useShownAccount } from "@/components/instances/instance-text";
import { SearchField } from "@/components/search-field";
import { Segments } from "@/components/segments";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { ariaSearchShortcuts, useSearchShortcut } from "@/hooks/use-search-shortcut";
import { contentApi, type GameAccountInfo, type Instance, type LogLine } from "@/lib/api";
import { errorText, toAppError } from "@/lib/errors";
import { formatDateTime, formatDuration, formatNumber } from "@/lib/format";
import { loadGameLog, useGameLog } from "@/lib/game-log";
import type { InstanceLayout } from "@/lib/instance-layout";
import { setLogCopy, useInstancePageState } from "@/lib/instance-page";
import {
	copiesOf,
	lastExitOf,
	launchInstance,
	openCrashDialog,
	openInstanceFolder,
	processOf,
	statusOf,
	useInstances,
	useNow,
	type InstancesStore,
} from "@/lib/instances";
import { cn } from "@/lib/utils";

type Level = "all" | "info" | "warn" | "error";

function levelOf(line: LogLine): Exclude<Level, "all"> {
	return line.level === "warn" ? "warn" : line.level === "error" ? "error" : "info";
}

function lineText(line: LogLine) {
	const head = [
		line.time && `[${line.time}]`,
		line.thread || line.level
			? `[${line.thread ?? ""}${line.level ? `/${line.level.toUpperCase()}` : ""}]`
			: null,
	]
		.filter(Boolean)
		.join(" ");
	return head ? `${head}: ${line.text}` : line.text;
}

type Match = { line: number; nth: number };

function countIn(text: string, needle: string) {
	let count = 0;
	for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count++;
	return count;
}

type SessionCopy = { key: string; account: GameAccountInfo | null; at: number };

/** Копии сборки за сессию лаунчера: идущие и вышедшие, по времени запуска. */
function sessionCopies(instance: Instance, store: InstancesStore): SessionCopy[] {
	const byKey = new Map<string, SessionCopy>();
	for (const exit of Object.values(store.lastExits[instance.id] ?? {})) {
		byKey.set(exit.key, { key: exit.key, account: exit.account, at: exit.at - exit.durationSecs * 1000 });
	}
	for (const copy of copiesOf(instance.id, store)) {
		byKey.set(copy.key, {
			key: copy.key,
			account: copy.account,
			at: copy.startedAt ?? Number.MAX_SAFE_INTEGER,
		});
	}
	return [...byKey.values()].sort((a, b) => a.at - b.at);
}

/** Уже — без столбца потока. */
const THREAD_FROM = 900;
/** Столько копий с никами помещается сегментами. */
const COPY_SEGMENT = 130;

export function LogTab({ instance, layout }: { instance: Instance; layout: InstanceLayout }) {
	const { t } = useTranslation();
	const store = useInstances();
	const copies = sessionCopies(instance, store);
	// Выбор копии — на время работы лаунчера; не выбрана или её уже нет — последняя запущенная.
	const picked = useInstancePageState().logCopies[instance.id] ?? null;
	const setPicked = (key: string) => setLogCopy(instance.id, key);
	const selected =
		picked !== null && copies.some((copy) => copy.key === picked)
			? picked
			: (copies[copies.length - 1]?.key ?? null);
	const log = useGameLog(instance.id, selected, true);
	const status = statusOf(instance, store);
	const copy = selected !== null ? processOf(instance.id, selected, store) : null;
	const running = copy !== null;
	// Игру запустил прошлый экземпляр лаунчера: её вывода у нас нет.
	const recovered = copy?.recovered === true && log?.source !== "live";
	const [level, setLevel] = useState<Level>("all");
	const [query, setQuery] = useState("");
	const [current, setCurrent] = useState(0);
	const [follow, setFollow] = useState(true);
	const searchRef = useRef<HTMLInputElement>(null);
	const loading = !log || log.status === "loading";
	const showSkeleton = useDelayedFlag(loading, 150);

	const lines = log?.status === "ready" ? log.lines : [];
	const counts = { warn: 0, error: 0 };
	for (const line of lines) {
		const l = levelOf(line);
		if (l !== "info") counts[l]++;
	}
	const filtered = level === "all" ? lines : lines.filter((line) => levelOf(line) === level);
	const needle = query.trim().toLocaleLowerCase();
	const matches: Match[] = [];
	if (needle) {
		filtered.forEach((line, index) => {
			const n = countIn(line.text.toLocaleLowerCase(), needle);
			for (let nth = 0; nth < n; nth++) matches.push({ line: index, nth });
		});
	}
	const active = matches.length ? Math.min(current, matches.length - 1) : -1;

	const copyAll = () => {
		navigator.clipboard.writeText(lines.map(lineText).join("\n")).then(
			() => toast.success(t("common.copied")),
			() => toast.error(t("errors.fallback")),
		);
	};
	const openFile = () => {
		contentApi.openLogFile(instance.id).catch((err: unknown) => toast.error(errorText(toAppError(err))));
	};

	const step = (delta: number) => {
		if (!matches.length) return;
		setFollow(false);
		setCurrent((active + delta + matches.length) % matches.length);
	};

	let body: ReactNode;
	if (log?.status === "error") {
		body = (
			<CenteredState
				icon={OctagonX}
				tone="destructive"
				heading="h2"
				title={t("log.error.title")}
				description={log.error ? errorText(log.error) : t("errors.fallback")}
				action={
					<Button variant="outline" onClick={() => void loadGameLog(instance.id, selected)}>
						<RotateCcw />
						{t("common.retry")}
					</Button>
				}
			/>
		);
	} else if (recovered) {
		body = (
			<p className="mt-3 flex max-w-prose items-start gap-2 text-[13px]/[18px] text-muted-foreground">
				<Info className="mt-px shrink-0" />
				{t("log.recovered")}
			</p>
		);
	} else if (loading) {
		body = showSkeleton ? <LogSkeleton /> : null;
	} else if (!lines.length && !running) {
		body = (
			<CenteredState
				icon={ScrollText}
				heading="h2"
				title={t("log.empty.title")}
				description={t("log.empty.description")}
				action={
					status === "installed" && (
						<Button
							variant="outline"
							onClick={(e) => void launchInstance(instance.id, e.currentTarget)}
						>
							<Play fill="currentColor" />
							{t("instance.play")}
						</Button>
					)
				}
			/>
		);
	} else {
		body = (
			<LogArea
				lines={filtered}
				needle={needle}
				matches={matches}
				active={active}
				follow={follow}
				threads={layout.main.width >= THREAD_FROM}
				onFollowChange={setFollow}
			/>
		);
	}

	const hasLog = !recovered && log?.status === "ready" && (lines.length > 0 || running);
	useSearchShortcut(searchRef, hasLog);

	const levels = [
		{ value: "all", label: t("log.level.all"), count: 0 },
		{ value: "info", label: t("log.level.info"), count: 0 },
		{ value: "warn", label: t("log.level.warn"), count: counts.warn },
		{ value: "error", label: t("log.level.error"), count: counts.error },
	];
	const showStatus = hasLog || recovered || copies.length > 1;
	return (
		<InstancePanel layout={layout} aria-label={t("instance.tabs.log")}>
			{hasLog && (
				<div className="flex h-9 shrink-0 items-center gap-2">
					{layout.size === "s" ? (
						<Select value={level} onValueChange={(value) => setLevel(value as Level)}>
							<SelectTrigger aria-label={t("log.levelLabel")} className="w-40 shrink-0">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{levels.map(({ value, label, count }) => (
									<SelectItem key={value} value={value}>
										{count > 0 ? `${label} · ${formatNumber(count)}` : label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					) : (
						<Segments
							label={t("log.levelLabel")}
							value={level}
							onChange={(value) => setLevel(value as Level)}
							layoutId="log-level"
							options={levels.map(({ value, label, count }) => ({
								value,
								content: <LevelLabel label={label} count={count} />,
							}))}
						/>
					)}
					<SearchField
						value={query}
						onChange={(value) => {
							setQuery(value);
							setCurrent(0);
							// Совпадение показывает поиск, а не конец лога.
							const next = value.trim().toLocaleLowerCase();
							if (next && filtered.some((line) => line.text.toLocaleLowerCase().includes(next)))
								setFollow(false);
						}}
						placeholder={t("log.search")}
						inputRef={searchRef}
						keyShortcuts={ariaSearchShortcuts}
						className="min-w-0 flex-1"
						extra={
							needle && (
								<span
									aria-live="polite"
									className="shrink-0 px-1 text-[13px]/[18px] whitespace-nowrap text-muted-foreground"
								>
									{matches.length
										? t("log.matches", { current: active + 1, total: matches.length })
										: t("log.noMatches")}
								</span>
							)
						}
						onKeyDown={(event) => {
							if (event.key !== "Enter") return;
							event.preventDefault();
							step(event.shiftKey ? -1 : 1);
						}}
					/>
					<div className="flex shrink-0 items-center gap-1">
						<IconAction icon={Copy} label={t("log.copyAll")} onClick={copyAll} />
						<IconAction icon={ArrowUpRight} label={t("log.openFile")} onClick={openFile} />
						<IconAction
							icon={FolderOpen}
							label={t("log.folder")}
							onClick={() => void openInstanceFolder(instance.id, "logs")}
						/>
					</div>
				</div>
			)}
			{showStatus && (
				<div className="mt-1.5 flex min-h-8 shrink-0 items-center gap-3">
					{copies.length > 1 && selected !== null && (
						<CopyPicker
							copies={copies}
							value={selected}
							compact={copies.length * COPY_SEGMENT > layout.main.width / 2}
							onChange={setPicked}
						/>
					)}
					<div className="min-w-0 flex-1">
						<LogStatus
							instance={instance}
							store={store}
							copyKey={selected}
							lineCount={lines.length}
							recovered={recovered}
						/>
					</div>
					{hasLog && (
						<div className="flex shrink-0 items-center gap-2">
							<Label htmlFor="log-follow" className="text-[13px] font-medium">
								{t("log.follow")}
							</Label>
							<Switch id="log-follow" checked={follow} onCheckedChange={setFollow} />
						</div>
					)}
				</div>
			)}
			{body}
		</InstancePanel>
	);
}

function CopyPicker({
	copies,
	value,
	compact,
	onChange,
}: {
	copies: SessionCopy[];
	value: string;
	compact: boolean;
	onChange: (key: string) => void;
}) {
	const { t } = useTranslation();
	const options = copies.map(({ key, account }) => ({
		value: key,
		content: (
			<>
				{account && <GameAccount account={account} />}
				<span className={account ? "sr-only" : undefined}>
					{account?.username ?? t("instance.stopMany.unknown")}
				</span>
			</>
		),
	}));
	if (!compact)
		return (
			<Segments
				label={t("log.copies")}
				value={value}
				onChange={onChange}
				layoutId="log-copy"
				options={options}
			/>
		);
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger size="sm" aria-label={t("log.copies")} className="w-44 shrink-0">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.content}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function LogSkeleton() {
	return (
		<div aria-busy className="flex flex-col gap-2.5 pt-20">
			{Array.from({ length: 10 }, (_, i) => (
				<Skeleton key={i} className="h-3" style={{ width: `${40 + ((i * 23) % 50)}%` }} />
			))}
		</div>
	);
}

function LevelLabel({ label, count }: { label: string; count: number }) {
	return (
		<span className="flex items-center gap-1.5">
			{label}
			{count > 0 && <span className="text-muted-foreground tabular-nums">{formatNumber(count)}</span>}
		</span>
	);
}

function IconAction({
	icon: Icon,
	label,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	onClick: () => void;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button variant="ghost" size="icon" aria-label={label} onClick={onClick}>
					<Icon />
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

/** Статус выбранной копии; `copyKey: null` — копий в этой сессии не было. */
function LogStatus({
	instance,
	store,
	copyKey,
	lineCount,
	recovered = false,
}: {
	instance: Instance;
	store: InstancesStore;
	copyKey: string | null;
	lineCount: number;
	recovered?: boolean;
}) {
	const { t } = useTranslation();
	const log = useGameLog(instance.id, copyKey, false);
	const copy = copyKey !== null ? processOf(instance.id, copyKey, store) : null;
	const startedAt = copy?.startedAt ?? null;
	const now = useNow(startedAt !== null);
	const session = startedAt !== null ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
	const exit = copyKey !== null ? lastExitOf(instance.id, copyKey, store) : null;
	const runningAccount = useShownAccount(copy?.account ?? null);
	const exitAccount = useShownAccount(exit?.account ?? null);

	if (copy) {
		return (
			<p className="flex items-center gap-2 text-[13px]/[18px] text-primary-text">
				{runningAccount ? (
					<AccountPrefix account={runningAccount} />
				) : (
					<span aria-hidden className="size-2 shrink-0 rounded-[3px] bg-primary" />
				)}
				<span className="truncate">
					{recovered
						? t("log.runningNoLog", { duration: formatDuration(session) })
						: t("log.running", { duration: formatDuration(session), count: lineCount })}
				</span>
			</p>
		);
	}
	if (log?.source === "live" && exit?.crashed) {
		return (
			<div className="flex items-center gap-2 text-[13px]/[18px] text-destructive">
				<OctagonX className="shrink-0" />
				{exitAccount && <AccountPrefix account={exitAccount} />}
				<span className="truncate">
					{exit.exitCode !== null
						? t("log.crashed", { code: exit.exitCode })
						: t("log.crashedNoCode")}
				</span>
				<Button
					variant="ghost"
					size="sm"
					onClick={() => void openCrashDialog(instance.id, exit.exitCode, exit.key)}
				>
					{t("common.details")}
				</Button>
			</div>
		);
	}
	let text: string | null = null;
	if (log?.source === "live" && exit) {
		text = t("log.last", { when: formatDateTime(exit.at), duration: formatDuration(exit.durationSecs) });
	} else if (log?.source === "file" && log.file) {
		text = t("log.lastShort", { when: formatDateTime(log.file.modified) });
	} else if (instance.lastPlayedAt) {
		text = t("log.lastShort", { when: formatDateTime(Date.parse(instance.lastPlayedAt)) });
	}
	if (!text) return null;
	return <p className="truncate text-[13px]/[18px] text-muted-foreground">{text}</p>;
}

/** «◼ ник ·» перед статусом: обрезается ник, а не статус. */
function AccountPrefix({ account }: { account: GameAccountInfo }) {
	return (
		<span className="flex max-w-[45%] min-w-0 shrink items-center gap-2 text-muted-foreground">
			<GameAccount account={account} />
			<span aria-hidden className="shrink-0">
				{"·"}
			</span>
			<span className="sr-only">{account.username}</span>
		</span>
	);
}

const SCROLL_KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];

function LogArea({
	lines,
	needle,
	matches,
	active,
	follow,
	threads,
	onFollowChange,
}: {
	lines: LogLine[];
	needle: string;
	matches: Match[];
	active: number;
	follow: boolean;
	threads: boolean;
	onFollowChange: (follow: boolean) => void;
}) {
	const { t } = useTranslation();
	const scrollRef = useRef<HTMLDivElement>(null);
	const activeMatch = active >= 0 ? matches[active] : null;

	// Компилятор React не мемоизирует компонент с виртуализатором — так и нужно.
	// eslint-disable-next-line react-hooks/incompatible-library
	const virtualizer = useVirtualizer({
		count: lines.length,
		getScrollElement: () => scrollRef.current,
		estimateSize: () => 20,
		overscan: 20,
		paddingStart: 8,
		paddingEnd: 8,
	});

	const followRef = useRef(follow);
	const lastTop = useRef(0);
	/** Прокручивает человек: до этого времени, `Infinity` — держит полосу или текст. */
	const userUntil = useRef(0);
	const total = virtualizer.getTotalSize();

	const toEnd = () => {
		const el = scrollRef.current;
		if (el && followRef.current) el.scrollTop = el.scrollHeight;
	};

	// Строки с переносом измеряются после показа, и высота списка растёт.
	useLayoutEffect(() => {
		followRef.current = follow;
		toEnd();
	}, [follow, total, lines.length]);

	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const observer = new ResizeObserver(toEnd);
		observer.observe(el);
		// После полосы прокрутки `pointerup` приходит не всегда.
		const release = (event: PointerEvent) => {
			if (userUntil.current === Infinity && !event.buttons) userUntil.current = performance.now() + 300;
		};
		window.addEventListener("pointerup", release);
		window.addEventListener("pointermove", release);
		return () => {
			observer.disconnect();
			window.removeEventListener("pointerup", release);
			window.removeEventListener("pointermove", release);
		};
	}, []);

	const byUser = () => {
		userUntil.current = Math.max(userUntil.current, performance.now() + 500);
	};
	const leaveEnd = () => {
		const el = scrollRef.current;
		if (follow && el && el.scrollTop > 0) onFollowChange(false);
	};

	const matchLine = activeMatch?.line ?? -1;
	const matchNth = activeMatch?.nth ?? -1;
	useEffect(() => {
		if (matchLine >= 0 && !followRef.current) virtualizer.scrollToIndex(matchLine, { align: "center" });
	}, [matchLine, matchNth, needle, virtualizer]);

	return (
		<div
			ref={scrollRef}
			role="log"
			aria-label={t("log.areaLabel")}
			tabIndex={0}
			className="-mx-4 mt-1.5 -mb-4 min-h-0 flex-1 overflow-y-auto overscroll-contain font-mono text-[13px]/5 select-text focus-visible:-outline-offset-2"
			onWheel={(event) => {
				if (event.ctrlKey) return;
				byUser();
				if (event.deltaY < 0) leaveEnd();
			}}
			onTouchMove={byUser}
			onPointerDown={() => (userUntil.current = Infinity)}
			onKeyDown={(event) => {
				if (!SCROLL_KEYS.includes(event.key)) return;
				byUser();
				if (["ArrowUp", "PageUp", "Home"].includes(event.key)) leaveEnd();
			}}
			onScroll={(event) => {
				const el = event.currentTarget;
				const up = el.scrollTop < lastTop.current;
				lastTop.current = el.scrollTop;
				const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
				// Сама прокрутка сдвигается и от измерения строк, и от размера окна.
				if (performance.now() > userUntil.current) return;
				if (follow ? up && !atBottom : !up && atBottom) onFollowChange(!follow);
			}}
		>
			<div className="relative w-full" style={{ height: total }}>
				{virtualizer.getVirtualItems().map((item) => (
					<div
						key={item.index}
						ref={virtualizer.measureElement}
						data-index={item.index}
						className="absolute inset-x-0 top-0 flex gap-3 px-4"
						style={{ transform: `translateY(${item.start}px)` }}
					>
						<Line
							line={lines[item.index]}
							needle={needle}
							thread={threads}
							activeNth={activeMatch?.line === item.index ? activeMatch.nth : -1}
						/>
					</div>
				))}
			</div>
		</div>
	);
}

const LEVEL_CLASS: Record<string, string> = {
	info: "text-muted-foreground",
	debug: "text-muted-foreground",
	warn: "text-warning",
	error: "text-destructive",
};

function Line({
	line,
	needle,
	thread,
	activeNth,
}: {
	line: LogLine;
	needle: string;
	thread: boolean;
	activeNth: number;
}) {
	const tone =
		line.level === "warn" ? "text-warning" : line.level === "error" ? "text-destructive" : undefined;
	return (
		<>
			<span
				className="w-16 shrink-0 text-muted-foreground"
				title={thread ? undefined : (line.thread ?? undefined)}
			>
				{line.time ?? ""}
			</span>
			<span className={cn("w-12 shrink-0 font-semibold", line.level && LEVEL_CLASS[line.level])}>
				{line.level?.toUpperCase() ?? ""}
			</span>
			{thread && (
				<span
					className="w-30 shrink-0 truncate text-muted-foreground"
					title={line.thread ?? undefined}
				>
					{line.thread ?? ""}
				</span>
			)}
			<span className={cn("min-w-0 flex-1 break-all whitespace-pre-wrap", tone)}>
				<Highlight text={line.text} needle={needle} activeNth={activeNth} />
			</span>
		</>
	);
}

function Highlight({ text, needle, activeNth }: { text: string; needle: string; activeNth: number }) {
	if (!needle) return text;
	const lower = text.toLocaleLowerCase();
	const parts: ReactNode[] = [];
	let from = 0;
	let nth = 0;
	for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) {
		if (at > from) parts.push(text.slice(from, at));
		parts.push(
			<mark
				key={at}
				className={
					nth === activeNth ? "bg-primary text-primary-foreground" : "bg-primary-soft text-inherit"
				}
			>
				{text.slice(at, at + needle.length)}
			</mark>,
		);
		from = at + needle.length;
		nth++;
	}
	if (from < text.length) parts.push(text.slice(from));
	return parts;
}
