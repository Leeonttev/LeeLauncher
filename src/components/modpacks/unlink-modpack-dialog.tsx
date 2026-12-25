import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Note } from "@/components/dialog-parts";
import { QuestionDialog } from "@/components/question-dialog";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { closeModpackDialog, restoreModpackFocus, unlinkModpack, useModpackDialogs } from "@/lib/modpacks";

export function UnlinkModpackDialog() {
	const { t } = useTranslation();
	const dialog = useModpackDialogs().unlink;
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<{ session: number; value: AppError } | null>(null);
	const shownError = error?.session === dialog.session ? error.value : null;

	const confirm = async () => {
		if (!dialog.instanceId || busy) return;
		setBusy(true);
		try {
			await unlinkModpack(dialog.instanceId);
		} catch (err) {
			setError({ session: dialog.session, value: toAppError(err) });
		} finally {
			setBusy(false);
		}
	};

	return (
		<QuestionDialog
			open={dialog.open}
			onClose={() => closeModpackDialog("unlink")}
			onCloseAutoFocus={(event) => restoreModpackFocus("unlink", event)}
			title={t("modpack.unlink.title")}
			description={t("modpack.unlink.description")}
			note={
				shownError && (
					<Note tone="destructive" role="alert">
						{errorText(shownError)}
					</Note>
				)
			}
			confirm={t("modpack.unlink.confirm")}
			busy={busy}
			onConfirm={() => void confirm()}
		/>
	);
}
