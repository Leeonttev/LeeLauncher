import {
	Check,
	ChevronLeft,
	ChevronRight,
	CircleAlert,
	Clock,
	Copy,
	Info,
	LoaderCircle,
	Send,
	Unplug,
	WifiOff,
	type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CancelButton, FieldLabel, LogBox, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { Segments } from "@/components/segments";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { feedbackApi, type FeedbackKind } from "@/lib/api";
import {
	cancelFeedback,
	MESSAGE_MAX,
	sendFeedback,
	setFeedbackKind,
	setFeedbackText,
	useFeedback,
	type FeedbackFailure,
} from "@/lib/feedback";
import type { FeedbackText, FeedbackTextKey } from "@/lib/feedback-text";
import { ariaShortcut, isPrimaryMod } from "@/lib/platform";
import { cn } from "@/lib/utils";

const KINDS: readonly FeedbackKind[] = ["bug", "idea", "other"];
/** С этой длины виден счётчик. */
const COUNTER_FROM = MESSAGE_MAX * 0.9;

const LABEL = { bug: "feedback.bugLabel", idea: "feedback.ideaLabel", other: "feedback.otherLabel" } as const;
const HINT = { bug: "feedback.bugHint", idea: "feedback.ideaHint", other: "feedback.otherHint" } as const;

const FAILURE: Record<
	Exclude<FeedbackFailure, "empty">,
	{ tone: "warning" | "destructive"; icon: LucideIcon; text: FeedbackTextKey }
> = {
	network: { tone: "warning", icon: WifiOff, text: "feedback.offline" },
	sending: { tone: "warning", icon: Clock, text: "feedback.stillSending" },
	unconfirmed: { tone: "warning", icon: Unplug, text: "feedback.unconfirmed" },
	rejected: { tone: "destructive", icon: CircleAlert, text: "feedback.failed" },
};

type Details = { status: "idle" | "loading" | "error" } | { status: "ready"; text: string };

type FeedbackFormProps = {
	text: FeedbackText;
	/** Вылет игры: в сведениях её лог. */
	instanceId?: string;
	/** Какая копия сборки вылетела: у каждой свой лог. */
	accountId?: string;
	/** Сбой окна: сообщение и стек. Личное вырежет ядро. */
	error?: string;
	/** Экран ошибки: без Radix, тип всегда «Ошибка». */
	bare?: boolean;
	/** Вместо «Отмены» — «Назад». */
	back?: boolean;
	onClose: () => void;
	onSent: () => void;
};

/** «Написать автору». «Посмотреть» меняет содержимое этого же окна. */
export function FeedbackForm({
	text: tr,
	instanceId,
	accountId,
	error,
	bare,
	back,
	onClose,
	onSent,
}: FeedbackFormProps) {
	const store = useFeedback();
	const { kind, preparing, sending, failure, wait } = store;
	const ids = useId();
	const messageRef = useRef<HTMLTextAreaElement>(null);
	const sendRef = useRef<HTMLButtonElement>(null);
	const viewRef = useRef<HTMLButtonElement>(null);
	const [viewing, setViewing] = useState(false);
	const [attach, setAttach] = useState(false);
	const [details, setDetails] = useState<Details>({ status: "idle" });
	const request = useRef<Promise<string | null> | null>(null);

	useEffect(() => {
		const field = messageRef.current;
		field?.focus();
		field?.setSelectionRange(field.value.length, field.value.length);
		return cancelFeedback;
	}, []);

	const length = store.text.trim().length;
	const extra = length - MESSAGE_MAX;
	const busy = sending || preparing;
	const blocked = extra > 0 || wait > 0;
	const unsure = failure === "unconfirmed";

	/** Текст запрашивается один раз: что показали, то и уйдёт. */
	const loadDetails = () => {
		request.current ??= (async () => {
			setDetails({ status: "loading" });
			try {
				const value = await feedbackApi.preview({ instanceId, accountId, error });
				setDetails({ status: "ready", text: value });
				return value;
			} catch (err) {
				console.error("feedback_preview", err);
				request.current = null;
				setDetails({ status: "error" });
				setAttach(false);
				return null;
			}
		})();
		return request.current;
	};

	const closeView = (next = attach) => {
		setAttach(next);
		setViewing(false);
		requestAnimationFrame(() => viewRef.current?.focus());
	};

	const submit = async () => {
		if (busy || blocked) return;
		// Поля сейчас станут `inert`, фокус из них ушёл бы на body.
		if (length) sendRef.current?.focus();
		if (await sendFeedback(attach ? loadDetails : null)) onSent();
		else if (!length) messageRef.current?.focus();
	};

	if (viewing)
		return (
			<DetailsView
				tr={tr}
				bare={bare}
				details={details}
				onBack={() => closeView()}
				onRetry={() => void loadDetails()}
				onChoose={closeView}
			/>
		);

	const fieldError =
		extra > 0
			? tr("feedback.tooLong", { count: extra })
			: failure === "empty"
				? tr("feedback.empty")
				: null;
	const problem = failure && failure !== "empty" ? FAILURE[failure] : null;
	const formatNumber = new Intl.NumberFormat(document.documentElement.lang || "ru").format;

	return (
		<form
			noValidate
			aria-label={bare ? tr("feedback.title") : undefined}
			className="flex min-h-0 flex-col gap-5"
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<Heading bare={bare} title={tr("feedback.title")}>
				{instanceId && tr("feedback.crashHint")}
			</Heading>

			<div
				inert={busy || undefined}
				className={cn("-m-1 flex min-h-0 flex-col gap-4 overflow-y-auto p-1", busy && "opacity-45")}
			>
				{!bare && (
					<Segments
						fill
						label={tr("feedback.kind")}
						value={kind}
						onChange={(value) => setFeedbackKind(value as FeedbackKind)}
						options={KINDS.map((value) => ({ value, content: tr(`feedback.${value}`) }))}
						layoutId="feedback-kind"
					/>
				)}
				<div>
					<FieldLabel
						htmlFor={`${ids}-message`}
						end={
							length >= COUNTER_FROM && (
								<span className={cn(extra > 0 && "text-destructive")}>
									{tr("feedback.counter", {
										length: formatNumber(length),
										max: formatNumber(MESSAGE_MAX),
									})}
								</span>
							)
						}
					>
						{tr(LABEL[kind])}
					</FieldLabel>
					<Textarea
						ref={messageRef}
						id={`${ids}-message`}
						value={store.text}
						placeholder={tr(HINT[kind])}
						aria-invalid={Boolean(fieldError) || undefined}
						aria-describedby={fieldError ? `${ids}-error` : undefined}
						className="field-sizing-fixed h-26 resize-none"
						onChange={(event) => setFeedbackText(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter" || !isPrimaryMod(event)) return;
							event.preventDefault();
							if (!event.repeat && !event.nativeEvent.isComposing) void submit();
						}}
					/>
					{fieldError && (
						<Note id={`${ids}-error`} tone="destructive" role="alert" className="mt-1.5">
							{fieldError}
						</Note>
					)}
				</div>
				<div className="flex items-center gap-3">
					<label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
						<PlainCheckbox
							checked={attach}
							describedBy={`${ids}-about`}
							onChange={(on) => {
								setAttach(on);
								if (on) void loadDetails();
							}}
						/>
						<span className="min-w-0">
							<span className="block text-sm/5 font-medium">{tr("feedback.attach")}</span>
							<span
								id={`${ids}-about`}
								role={details.status === "error" ? "alert" : undefined}
								className={cn(
									"block text-[13px]/[18px]",
									details.status === "error" ? "text-destructive" : "text-muted-foreground",
								)}
							>
								{details.status === "error"
									? tr("feedback.detailsFailed")
									: tr(
											instanceId
												? "feedback.attachGameHint"
												: error
													? "feedback.attachErrorHint"
													: "feedback.attachHint",
										)}
							</span>
						</span>
					</label>
					<QuietButton
						ref={viewRef}
						onClick={() => {
							void loadDetails();
							setViewing(true);
						}}
					>
						{tr("feedback.view")}
						<ChevronRight />
					</QuietButton>
				</div>
			</div>

			{/* Место на две строки есть всегда: кнопки от смены текста не прыгают. */}
			<div className="flex min-h-9 shrink-0 items-start justify-between gap-3">
				{wait > 0 ? (
					<Note icon={Clock}>{tr("feedback.wait", { count: wait })}</Note>
				) : problem ? (
					<Note tone={problem.tone} icon={problem.icon} role="alert">
						{tr(problem.text)}
					</Note>
				) : (
					<Note icon={Info}>{tr("feedback.about")}</Note>
				)}
				{wait <= 0 && failure === "rejected" && (
					<CopyText
						tr={tr}
						text={store.text}
						label={tr("feedback.copyText")}
						className="-mt-[5px] -mr-2 shrink-0"
					/>
				)}
			</div>

			<Footer>
				<CancelButton
					blocked={sending}
					onClick={() => {
						cancelFeedback();
						onClose();
					}}
				>
					{tr(back ? "common.back" : unsure ? "common.close" : "common.cancel")}
				</CancelButton>
				<MainButton
					ref={sendRef}
					type="submit"
					icon={Send}
					busy={busy}
					blocked={blocked}
					aria-keyshortcuts={ariaShortcut("Enter")}
				>
					{tr(unsure ? "feedback.sendAgain" : "feedback.send")}
				</MainButton>
			</Footer>
		</form>
	);
}

function Heading({
	bare,
	title,
	before,
	children,
}: {
	bare?: boolean;
	title: string;
	before?: ReactNode;
	children?: ReactNode;
}) {
	if (bare)
		return (
			<div className="flex shrink-0 flex-col gap-1.5">
				<div className="flex items-center gap-1.5">
					{before}
					<h2 className="text-lg/6 font-semibold">{title}</h2>
				</div>
				{children && <p className="text-sm/5 text-muted-foreground">{children}</p>}
			</div>
		);
	return (
		<DialogHeader>
			<div className="flex items-center gap-1.5">
				{before}
				<DialogTitle>{title}</DialogTitle>
			</div>
			{children && <DialogDescription>{children}</DialogDescription>}
		</DialogHeader>
	);
}

function Footer({ children }: { children: ReactNode }) {
	return <div className="flex shrink-0 flex-wrap gap-2 *:min-w-max *:flex-[1_1_0]">{children}</div>;
}

/** Обычный флажок браузера в нашем виде: работает и там, где сломалось остальное. */
function PlainCheckbox({
	checked,
	describedBy,
	onChange,
}: {
	checked: boolean;
	describedBy: string;
	onChange: (checked: boolean) => void;
}) {
	return (
		<span className="relative flex size-[18px] shrink-0">
			<input
				type="checkbox"
				checked={checked}
				aria-describedby={describedBy}
				className="size-full cursor-pointer appearance-none rounded-[5px] border border-control-strong transition-[background-color,border-color] duration-(--duration-fast) checked:border-primary checked:bg-primary"
				onChange={(event) => onChange(event.target.checked)}
			/>
			{checked && (
				<Check
					className="pointer-events-none absolute inset-0 m-auto size-3.5 text-primary-foreground"
					strokeWidth={2.5}
				/>
			)}
		</span>
	);
}

function CopyText({
	tr,
	text,
	label,
	className,
}: {
	tr: FeedbackText;
	text: string;
	label: string;
	className?: string;
}) {
	const [result, setResult] = useState<"copied" | "failed" | null>(null);
	useEffect(() => {
		if (!result) return;
		const timer = setTimeout(() => setResult(null), 2000);
		return () => clearTimeout(timer);
	}, [result]);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text);
			setResult("copied");
		} catch {
			setResult("failed");
		}
	};
	return (
		<QuietButton className={className} onClick={() => void copy()}>
			{result === "copied" ? <Check /> : <Copy />}
			<span aria-live="polite">
				{result === "copied"
					? tr("common.copied")
					: result === "failed"
						? tr("feedback.copyFailed")
						: label}
			</span>
		</QuietButton>
	);
}

function DetailsView({
	tr,
	bare,
	details,
	onBack,
	onRetry,
	onChoose,
}: {
	tr: FeedbackText;
	bare?: boolean;
	details: Details;
	onBack: () => void;
	onRetry: () => void;
	onChoose: (attach: boolean) => void;
}) {
	const backRef = useRef<HTMLButtonElement>(null);
	useEffect(() => backRef.current?.focus(), []);
	const ready = details.status === "ready" ? details.text : null;
	return (
		<div className="flex min-h-0 flex-col gap-5">
			<Heading
				bare={bare}
				title={tr("feedback.detailsTitle")}
				before={
					<Button
						ref={backRef}
						type="button"
						variant="ghost"
						size="icon-xs"
						aria-label={tr("common.back")}
						className="-ml-1.5"
						onClick={onBack}
					>
						<ChevronLeft />
					</Button>
				}
			>
				{tr("feedback.detailsHint")}
			</Heading>
			<LogBox
				title={tr("feedback.detailsLabel")}
				className="h-51"
				actions={ready !== null && <CopyText tr={tr} text={ready} label={tr("common.copy")} />}
			>
				{ready ??
					(details.status === "error" ? (
						<span
							role="alert"
							className="flex flex-col items-start gap-2 font-sans text-[13px]/[18px]"
						>
							<span className="text-destructive">{tr("feedback.detailsFailed")}</span>
							<Button type="button" variant="outline" size="sm" onClick={onRetry}>
								{tr("common.retry")}
							</Button>
						</span>
					) : (
						<span
							role="status"
							className="flex items-center gap-2 font-sans text-[13px]/[18px] text-muted-foreground"
						>
							<LoaderCircle className="size-4 animate-spin" />
							{tr("feedback.detailsLoading")}
						</span>
					))}
			</LogBox>
			<Footer>
				<CancelButton onClick={() => onChoose(false)}>{tr("feedback.dontAttach")}</CancelButton>
				<MainButton blocked={ready === null} onClick={() => onChoose(true)}>
					{tr("feedback.doAttach")}
				</MainButton>
			</Footer>
		</div>
	);
}
