import {
	Check,
	ChevronDown,
	ChevronRight,
	CircleCheck,
	Copy,
	FolderOpen,
	MessageSquareText,
	OctagonX,
	RotateCw,
} from "lucide-react";
import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { Spark } from "@/components/brand/identity";
import { FeedbackForm } from "@/components/feedback/feedback-form";
import { WindowButton, windowControlsClass, WindowGlyph } from "@/components/layout/window-controls";
import { Button } from "@/components/ui/button";
import { appApi, appWindow } from "@/lib/api";
import { startFeedback } from "@/lib/feedback";
import { dictionaryText } from "@/lib/feedback-text";
import { isMac } from "@/lib/platform";
import { getRoute, type RoutePath } from "@/lib/router";
import { cn } from "@/lib/utils";
import { en } from "@/locales/en";
import { ru } from "@/locales/ru";

type ErrorBoundaryProps = {
	children: ReactNode;
	/** У запасного экрана своя полоса заголовка: окно без рамки иначе не сдвинуть и не закрыть. */
	root?: boolean;
};

type ErrorBoundaryState = { failed: boolean; details: string | null };

const OK: ErrorBoundaryState = { failed: false, details: null };

function describeError(error: unknown, componentStack?: string | null): string {
	const lines = (text: string) => text.split("\n").filter((line) => line.trim());
	const parts: string[] = [];
	if (error instanceof Error) {
		const stack = lines(error.stack ?? "");
		const head = `${error.name}: ${error.message}`;
		parts.push((stack[0]?.includes(error.message) ? stack : [head, ...stack]).slice(0, 9).join("\n"));
	} else {
		parts.push(String(error));
	}
	const components = lines(componentStack ?? "").slice(0, 6);
	if (components.length) parts.push(components.map((line) => line.trim()).join("\n"));
	return parts.join("\n\n");
}

/** Ядро могло сломаться вместе с окном: и вызов, и его ответ молча пропускаются. */
function quietly(call: () => Promise<unknown>) {
	try {
		call().catch(() => {});
	} catch {
		// Показать уже нечем.
	}
}

/** Тексты прямо из словарей, без подсказок и тостов: сломаться могло и это. */
function dictionary() {
	return document.documentElement.lang === "en" ? en : ru;
}

function ErrorScreen({ details }: { details: string | null }) {
	const dict = dictionary();
	const text = dict.errorBoundary;
	const reloadRef = useRef<HTMLButtonElement>(null);
	const [open, setOpen] = useState(false);
	const writeRef = useRef<HTMLButtonElement>(null);
	const [writing, setWriting] = useState(false);
	const [sent, setSent] = useState(false);
	useEffect(() => reloadRef.current?.focus({ preventScroll: true }), []);
	const closeForm = () => {
		setWriting(false);
		requestAnimationFrame(() => writeRef.current?.focus());
	};
	if (writing)
		return (
			<div className="flex min-h-0 flex-1 overflow-y-auto">
				<div className="m-auto w-full max-w-128 px-4 pt-2 pb-6">
					<div className="rounded-2xl bg-panel p-6">
						<FeedbackForm
							bare
							back
							text={dictionaryText()}
							error={details ?? undefined}
							onClose={closeForm}
							onSent={() => {
								setSent(true);
								closeForm();
							}}
						/>
					</div>
				</div>
			</div>
		);
	return (
		<div className="flex min-h-0 flex-1 overflow-y-auto">
			<div
				role="alert"
				className="m-auto flex w-full max-w-172 flex-col items-center px-6 pt-6 pb-18 text-center"
			>
				<span className="flex size-14 items-center justify-center rounded-xl bg-destructive-soft text-destructive">
					<OctagonX className="size-6" />
				</span>
				<h1 className="mt-5 text-[26px]/8 font-semibold tracking-[-0.025em]">{text.title}</h1>
				<p className="mt-2 text-sm text-muted-foreground">{text.description}</p>
				<div className="mt-5 flex flex-wrap justify-center gap-2">
					<Button ref={reloadRef} size="xl" onClick={() => location.reload()}>
						<RotateCw />
						{text.reload}
					</Button>
					<Button
						variant="outline"
						size="xl"
						onClick={() => quietly(() => appApi.openFolder("logs"))}
					>
						<FolderOpen />
						{text.logs}
					</Button>
					<Button
						ref={writeRef}
						variant="outline"
						size="xl"
						onClick={() => {
							startFeedback();
							setSent(false);
							setWriting(true);
						}}
					>
						<MessageSquareText />
						{dict.feedback.title}
					</Button>
				</div>
				{sent && (
					<p role="status" className="mt-4 flex items-center gap-2 text-sm text-success">
						<CircleCheck className="size-4 shrink-0" />
						{dict.feedback.sent}
					</p>
				)}
				{details && (
					<>
						<Button
							variant="ghost"
							size="sm"
							className="mt-5"
							aria-expanded={open}
							onClick={() => setOpen(!open)}
						>
							{open ? <ChevronDown /> : <ChevronRight />}
							{dict.common.details}
						</Button>
						{open && <Details text={details} />}
					</>
				)}
			</div>
		</div>
	);
}

function Details({ text }: { text: string }) {
	const { copy, copied: copiedLabel } = dictionary().common;
	const textRef = useRef<HTMLPreElement>(null);
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timer);
	}, [copied]);

	/** Не скопировалось — выделяем текст, дальше справится Ctrl+C. */
	const selectText = () => {
		if (textRef.current) window.getSelection()?.selectAllChildren(textRef.current);
	};
	const onCopy = async () => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
		} catch {
			selectText();
		}
	};

	return (
		<div className="mt-2 flex w-full max-w-160 flex-col items-end gap-3 rounded-2xl bg-panel p-4">
			<pre
				ref={textRef}
				tabIndex={0}
				className="max-h-[40vh] w-full overflow-auto rounded-sm text-left font-mono text-xs/[18px] break-all whitespace-pre-wrap select-text"
			>
				{text}
			</pre>
			<Button variant="outline" size="sm" onClick={() => void onCopy()}>
				{copied ? <Check /> : <Copy />}
				{copied ? copiedLabel : copy}
			</Button>
		</div>
	);
}

function RootFallback({ details }: { details: string | null }) {
	const labels = dictionary().window;
	return (
		<div className="flex h-svh flex-col bg-background">
			<header data-tauri-drag-region className="flex h-14 shrink-0 items-center bg-sidebar select-none">
				<span
					data-tauri-drag-region
					className={cn(
						"flex h-full items-center text-foreground [&>*]:pointer-events-none",
						// pl-[92px] = MAC_TRAFFIC_LIGHTS: место под системные кнопки окна.
						isMac ? "pl-[92px]" : "pl-page",
					)}
				>
					<Spark accent size={22} />
				</span>
				<div data-tauri-drag-region className="h-full flex-1" />
				{!isMac && (
					<div className={windowControlsClass}>
						<WindowButton
							label={labels.minimize}
							onClick={() => quietly(() => appWindow.minimize())}
						>
							<WindowGlyph name="minimize" />
						</WindowButton>
						<WindowButton
							label={labels.close}
							danger
							onClick={() => quietly(() => appWindow.close())}
						>
							<WindowGlyph name="close" />
						</WindowButton>
					</div>
				)}
			</header>
			<ErrorScreen details={details} />
		</div>
	);
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
	state = OK;
	private failedRoute: RoutePath | null = null;

	static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
		return { failed: true, details: describeError(error) };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error("ErrorBoundary", error, info.componentStack);
		this.failedRoute = getRoute();
		this.setState({ details: describeError(error, info.componentStack) });
	}

	componentDidUpdate() {
		// Разделы настроек — одна страница, при переходе между ними граница не создаётся заново.
		if (this.props.root || !this.state.failed || !this.failedRoute) return;
		const route = getRoute();
		if (route === this.failedRoute) return;
		if (!route.startsWith("/settings") || !this.failedRoute.startsWith("/settings")) return;
		this.failedRoute = null;
		this.setState(OK);
	}

	render() {
		if (!this.state.failed) return this.props.children;
		const { details } = this.state;
		return this.props.root ? <RootFallback details={details} /> : <ErrorScreen details={details} />;
	}
}
