import { useState, type ClipboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAccounts } from "@/lib/accounts";
import { accountsApi, type Account } from "@/lib/api";
import { errorText, toAppError, type AppError } from "@/lib/errors";

export const NICK_MAX = 16;
const NICK_MIN = 3;
const ALLOWED = /^[A-Za-z0-9_]*$/;

type FieldError = "chars" | "duplicate" | "short";

/** Поле ника и добавление офлайн-аккаунта. `onOtherError` — ошибки не про ник; без него они тоже под полем. */
export function useOfflineNick(onOtherError?: (error: AppError) => void) {
	const { t } = useTranslation();
	const { accounts } = useAccounts();
	const [value, setValue] = useState("");
	const [touched, setTouched] = useState(false);
	const [busy, setBusy] = useState(false);
	const [serverError, setServerError] = useState<AppError | null>(null);

	const short = value.length < NICK_MIN;
	const fieldError = ((): FieldError | null => {
		if (!ALLOWED.test(value)) return "chars";
		const lower = value.toLowerCase();
		if (value && accounts.some((a) => a.kind === "offline" && a.username.toLowerCase() === lower))
			return "duplicate";
		if (touched && short) return "short";
		return null;
	})();

	const errorMessage = fieldError
		? {
				chars: t("accounts.offline.errorChars"),
				duplicate: t("accounts.offline.errorDuplicate"),
				short: t("accounts.offline.errorShort"),
			}[fieldError]
		: serverError && errorText(serverError);

	const change = (next: string) => {
		setValue(next.slice(0, NICK_MAX));
		setServerError(null);
	};

	/** Пробелы по краям вставленного ника не считаются ошибкой. */
	const paste = (e: ClipboardEvent<HTMLInputElement>) => {
		const text = e.clipboardData.getData("text");
		const trimmed = text.trim();
		if (trimmed === text) return;
		e.preventDefault();
		const input = e.currentTarget;
		const start = input.selectionStart ?? value.length;
		const end = input.selectionEnd ?? value.length;
		change(value.slice(0, start) + trimmed + value.slice(end));
	};

	/** `null` — ник не подошёл или ядро отказало. */
	const submit = async (): Promise<Account | null> => {
		setTouched(true);
		if (busy || !value || short || fieldError) return null;
		setBusy(true);
		setServerError(null);
		try {
			return await accountsApi.addOffline(value);
		} catch (err) {
			const error = toAppError(err);
			const aboutNick = error.code === "invalid_username" || error.code === "duplicate";
			if (aboutNick || !onOtherError) setServerError(error);
			else onOtherError(error);
			setBusy(false);
			return null;
		}
	};

	const clear = () => {
		setValue("");
		setTouched(false);
		setBusy(false);
		setServerError(null);
	};

	return {
		value,
		busy,
		errorMessage,
		/** Ник можно отправлять. */
		valid: Boolean(value) && !short && !fieldError,
		change,
		paste,
		blur: () => {
			if (value) setTouched(true);
		},
		submit,
		clear,
	};
}
