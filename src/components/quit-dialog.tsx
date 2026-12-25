import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { QuestionDialog } from "@/components/question-dialog";
import { appApi } from "@/lib/api";
import { errorText, toAppError } from "@/lib/errors";
import { allCopies, useInstances } from "@/lib/instances";

/** «Выйти» в трее, пока идут игры. Живёт в `AppFrame`: оболочки может не быть (экран обновления). */
export function QuitDialog() {
	const { t } = useTranslation();
	const [games, setGames] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);
	const store = useInstances();

	useEffect(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		appApi
			.onQuitRequested((payload) => setGames(Math.max(1, payload.games)))
			.then((off) => {
				if (disposed) off();
				else unlisten = off;
			})
			.catch((err: unknown) => console.error("app-quit-requested", err));
		return () => {
			disposed = true;
			unlisten?.();
		};
	}, []);

	// `games` от ядра — число копий; одна известная копия — с названием и ником.
	const copies = allCopies(store);
	const only = games === 1 && copies.length === 1 ? copies[0] : null;
	const single = only ? store.instances.find((i) => i.id === only.instanceId) : undefined;
	const account = only?.copy.account ?? null;
	const description = single
		? account
			? t("quit.descriptionNamedAs", { name: single.name, nick: account.username })
			: t("quit.descriptionNamed", { name: single.name })
		: t("quit.description", { count: games ?? 1 });

	const confirm = async () => {
		setBusy(true);
		try {
			await appApi.quit();
		} catch (err) {
			toast.error(errorText(toAppError(err)));
			setBusy(false);
		}
	};

	return (
		<QuestionDialog
			open={games !== null}
			onClose={() => setGames(null)}
			title={t("quit.title")}
			description={description}
			confirm={busy ? t("quit.closing") : t("quit.confirm")}
			destructive
			busy={busy}
			onConfirm={() => void confirm()}
		/>
	);
}
