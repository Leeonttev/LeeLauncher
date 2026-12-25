import { useSyncExternalStore } from "react";
import { feedbackApi, type FeedbackKind } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { readStorage, writeStorage } from "@/lib/storage";

/*
 * Форма открывается и на экране ошибки, поэтому здесь нет ни i18n, ни тостов.
 */

const DRAFT_KEY = "feedback-draft";

/** Предел ядра, считается без пробелов по краям. */
export const MESSAGE_MAX = 4000;

export type FeedbackFailure =
	| "empty"
	| "network"
	| "rejected"
	/** Прошлое сообщение ещё уходит. */
	| "sending"
	/** Могло дойти: сами не повторяем. */
	| "unconfirmed";

type FeedbackStore = {
	kind: FeedbackKind;
	text: string;
	/** Собираются сведения: ещё ничего не ушло, закрытие формы отменяет отправку. */
	preparing: boolean;
	sending: boolean;
	failure: FeedbackFailure | null;
	/** Сколько секунд ядро ещё не примет следующее сообщение. */
	wait: number;
};

const EMPTY = { kind: "bug", text: "", failure: null } as const;

function isKind(value: unknown): value is FeedbackKind {
	return value === "bug" || value === "idea" || value === "other";
}

function loadDraft(): Pick<FeedbackStore, "kind" | "text" | "failure"> {
	try {
		const draft: unknown = JSON.parse(readStorage(DRAFT_KEY) ?? "null");
		if (typeof draft !== "object" || draft === null) return EMPTY;
		const { kind, text, unsure } = draft as Record<string, unknown>;
		if (!isKind(kind) || typeof text !== "string" || !text.trim()) return EMPTY;
		return { kind, text, failure: unsure === true ? "unconfirmed" : null };
	} catch {
		return EMPTY;
	}
}

let state: FeedbackStore = { ...loadDraft(), preparing: false, sending: false, wait: 0 };
const listeners = new Set<() => void>();

function set(next: Partial<FeedbackStore>) {
	state = { ...state, ...next };
	const { kind, text, sending, failure } = state;
	// Окно закрыли посреди отправки — в следующий раз тоже неизвестно, дошло ли.
	const unsure = sending || failure === "unconfirmed";
	writeStorage(DRAFT_KEY, text.trim() ? JSON.stringify({ kind, text, unsure }) : null);
	for (const listener of listeners) listener();
}

let timer: ReturnType<typeof setInterval> | undefined;

function startWait(seconds: number) {
	const until = Date.now() + seconds * 1000;
	clearInterval(timer);
	timer = setInterval(() => {
		const wait = Math.max(0, Math.ceil((until - Date.now()) / 1000));
		if (wait === 0) clearInterval(timer);
		if (wait !== state.wait) set({ wait });
	}, 250);
	set({ wait: Math.ceil(seconds) });
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useFeedback(): FeedbackStore {
	return useSyncExternalStore(subscribe, () => state);
}

export function hasDraft(store: FeedbackStore): boolean {
	return !store.sending && Boolean(store.text.trim());
}

/** Перед показом формы: прошлые ошибки больше не к месту, кроме «возможно, дошло». */
export function startFeedback() {
	if (state.sending) return;
	if (!state.text.trim()) set(EMPTY);
	else if (state.failure !== "unconfirmed") set({ failure: null });
}

export function setFeedbackKind(kind: FeedbackKind) {
	set({ kind });
}

export function setFeedbackText(text: string) {
	if (!text.trim()) set({ text, failure: null });
	else set({ text, failure: state.failure === "empty" ? null : state.failure });
}

let attempt = 0;

/** Форму закрыли. Отправка, которая уже идёт, не отменяется. */
export function cancelFeedback() {
	if (!state.preparing) return;
	attempt += 1;
	set({ preparing: false });
}

/**
 * `true` — сообщение принято. Черновик при ошибке остаётся.
 * `loadDetails` — если сведения прикладывают; ответила `null` — не отправляем.
 */
export async function sendFeedback(loadDetails: (() => Promise<string | null>) | null): Promise<boolean> {
	if (state.sending || state.preparing) return false;
	// Уходит то, что было на экране в момент нажатия.
	const { kind } = state;
	const message = state.text.trim();
	if (!message) {
		set({ failure: "empty" });
		return false;
	}
	if (message.length > MESSAGE_MAX) return false;
	const before = state.failure;
	let details: string | null = null;
	if (loadDetails) {
		const own = ++attempt;
		set({ preparing: true });
		details = await loadDetails();
		if (own !== attempt) return false;
		set({ preparing: false });
		if (details === null) return false;
	}
	set({ sending: true, failure: null });
	try {
		await feedbackApi.send({ kind, message, ...(details !== null && { details }) });
		set({ ...EMPTY, sending: false });
		return true;
	} catch (err) {
		const error = toAppError(err);
		// Прошлая попытка могла дойти: отказ нынешней этого не отменяет.
		const kept = before === "unconfirmed" ? before : null;
		if (error.code === "feedback_too_often" && error.details !== "sending") {
			const seconds = Number(error.details);
			set({ sending: false, failure: before });
			startWait(Number.isFinite(seconds) && seconds > 0 ? seconds : 30);
		} else if (error.code === "feedback_too_often") set({ sending: false, failure: kept ?? "sending" });
		else if (error.code === "network") set({ sending: false, failure: kept ?? "network" });
		else if (error.code === "feedback_unconfirmed") set({ sending: false, failure: "unconfirmed" });
		else {
			if (error.code !== "feedback_rejected") console.error("feedback_send", error.code, error.details);
			set({ sending: false, failure: kept ?? "rejected" });
		}
		return false;
	}
}
