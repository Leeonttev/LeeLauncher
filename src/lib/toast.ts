import { createElement } from "react";
import { toast as sonner, type ExternalToast } from "sonner";
import { ToastActions, ToastMark, type ToastTone } from "@/components/ui/toast-mark";

type Message = Parameters<typeof sonner.success>[0];

export type ToastOptions = Omit<ExternalToast, "action"> & {
	/** `вид:владелец[:…]` — новый тост с тем же ключом сменяет прежний. */
	key?: string;
	/** Действие исправляет ошибку: тост ждёт человека. Без ключа не ставить — устареет. */
	sticky?: boolean;
	action?: { label: string; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void };
};

const DURATION = 5000;
const ERROR_DURATION = 8000;

let calls = 0;
const byKey = new Map<string, string | number>();

function durationOf(tone: ToastTone, options: ToastOptions): number {
	if (tone === "loading" || options.sticky) return Infinity;
	const duration = options.duration ?? (tone === "error" ? ERROR_DURATION : DURATION);
	// sonner заводит таймер заново, только если длительность другая: добавляем доли миллисекунды.
	return duration + (calls % 1000) / 1000;
}

function show(tone: ToastTone, message: Message, options: ToastOptions = {}) {
	const { key, action, icon, ...rest } = options;
	delete rest.sticky;
	calls += 1;
	const id = options.id ?? `toast-${calls}`;
	if (key !== undefined) {
		// Не обновление по тому же id: закрывающийся тост унёс бы новый с собой.
		if (byKey.get(key) !== id) clear(key);
		byKey.set(key, id);
	}
	const duration = durationOf(tone, options);
	return sonner[tone](message, {
		// При обновлении sonner сливает поля: прежние сбрасываем явно.
		description: undefined,
		onDismiss: undefined,
		classNames: undefined,
		...rest,
		id,
		duration,
		icon: createElement(ToastMark, {
			key: calls,
			tone,
			icon,
			duration: tone !== "error" && Number.isFinite(duration) ? duration : null,
		}),
		action: createElement(ToastActions, {
			action,
			closable: tone !== "loading",
			onClose: () => sonner.dismiss(id),
		}),
	});
}

/** `only` — снять, только если под ключом всё ещё этот тост. */
function clear(key: string, only?: string | number) {
	const id = byKey.get(key);
	if (id === undefined || (only !== undefined && id !== only)) return;
	byKey.delete(key);
	sonner.dismiss(id);
}

/** Аккаунт или сборку удалили: их тосты больше ни к чему не относятся. */
function clearOwner(owner: string) {
	for (const key of [...byKey.keys()]) if (key.split(":")[1] === owner) clear(key);
}

/** Уведомления: значок на плитке тона, крестик и полоска времени. Напрямую из `sonner` не вызывать. */
export const toast = Object.assign(
	(message: Message, options?: ToastOptions) => show("info", message, options),
	{
		success: (message: Message, options?: ToastOptions) => show("success", message, options),
		info: (message: Message, options?: ToastOptions) => show("info", message, options),
		warning: (message: Message, options?: ToastOptions) => show("warning", message, options),
		error: (message: Message, options?: ToastOptions) => show("error", message, options),
		loading: (message: Message, options?: ToastOptions) => show("loading", message, options),
		dismiss: sonner.dismiss,
		clear,
		clearOwner,
	},
);
