import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { applyAddedAccount, getAccounts } from "@/lib/accounts";
import { accountsApi, LOGIN_STEPS, type Account, type LoginStep } from "@/lib/api";
import { toAppError, type AppError } from "@/lib/errors";
import { i18n } from "@/lib/i18n";

type Handlers = {
	/** `known` — аккаунт уже был в списке: вход обновлён. */
	onSuccess: (account: Account, known: boolean) => void;
	/** Отменили или закрыли окно входа. */
	onCancelled: () => void;
	onError: (error: AppError) => void;
	/** Вход уже начат в другом месте и сам отменил прошлый: поздняя отмена отсюда оборвала бы новый. */
	replaced?: () => boolean;
};

/** Вход через Microsoft: одна попытка за раз, ответы прошлых попыток не применяются. */
export function useMicrosoftLogin(handlers: Handlers) {
	const [step, setStep] = useState<LoginStep>("waiting_browser");
	const [active, setActive] = useState(false);
	const [cancelling, setCancelling] = useState(false);
	const attemptRef = useRef(0);
	/** Команда ушла в ядро: отменять надо его, а не только попытку. */
	const runningRef = useRef(false);
	const handlersRef = useRef(handlers);
	useLayoutEffect(() => {
		handlersRef.current = handlers;
	});

	const start = useCallback(async () => {
		const attempt = ++attemptRef.current;
		const current = () => attemptRef.current === attempt;
		setCancelling(false);
		setStep("waiting_browser");
		setActive(true);
		const known = new Set(getAccounts().accounts.map((a) => a.id));

		const unlisten = await accountsApi
			.onLoginProgress((next) => {
				if (!current()) return;
				setStep((prev) => (LOGIN_STEPS.indexOf(next) > LOGIN_STEPS.indexOf(prev) ? next : prev));
			})
			.catch(() => null);
		if (!current()) {
			unlisten?.();
			return;
		}

		runningRef.current = true;
		const settle = () => {
			runningRef.current = false;
			setActive(false);
			setCancelling(false);
		};
		try {
			const account = await accountsApi.loginMicrosoft(i18n.language === "en" ? "en" : "ru");
			if (!current()) return;
			settle();
			applyAddedAccount(account);
			handlersRef.current.onSuccess(account, known.has(account.id));
		} catch (err) {
			if (!current()) return;
			settle();
			const error = toAppError(err);
			if (error.code === "cancelled") handlersRef.current.onCancelled();
			else handlersRef.current.onError(error);
		} finally {
			unlisten?.();
		}
	}, []);

	/** Итог придёт в `onCancelled`, а если вход успел закончиться — в `onSuccess` или `onError`. */
	const cancel = () => {
		if (cancelling) return;
		if (!runningRef.current) {
			attemptRef.current++;
			setActive(false);
			handlersRef.current.onCancelled();
			return;
		}
		setCancelling(true);
		void accountsApi.cancelMicrosoftLogin().catch(() => {});
	};

	useEffect(() => {
		const attempts = attemptRef;
		const running = runningRef;
		const latest = handlersRef;
		return () => {
			attempts.current++;
			if (!running.current) return;
			running.current = false;
			if (latest.current.replaced?.()) return;
			void accountsApi.cancelMicrosoftLogin().catch(() => {});
		};
	}, []);

	return { step, active, cancelling, start, cancel };
}
