import { useState } from "react";
import { useTranslation } from "react-i18next";
import { QuestionDialog } from "@/components/question-dialog";
import {
	applyAccountsState,
	closeRemoveAccountDialog,
	reloadAccounts,
	restoreDialogFocus,
	useAccountDialogs,
} from "@/lib/accounts";
import { accountsApi } from "@/lib/api";
import { errorText, toAppError } from "@/lib/errors";
import { toast } from "@/lib/toast";

export function RemoveAccountDialog() {
	const { t } = useTranslation();
	const { remove } = useAccountDialogs();
	const [busy, setBusy] = useState(false);
	const account = remove.account;
	if (!account) return null;

	const confirm = async () => {
		setBusy(true);
		try {
			applyAccountsState(await accountsApi.remove(account.id));
			closeRemoveAccountDialog();
			toast(t("accounts.toast.removed", { username: account.username }));
		} catch (err) {
			closeRemoveAccountDialog();
			toast.error(errorText(toAppError(err)));
			void reloadAccounts();
		} finally {
			setBusy(false);
		}
	};

	return (
		<QuestionDialog
			open={remove.open}
			onClose={closeRemoveAccountDialog}
			onCloseAutoFocus={restoreDialogFocus}
			title={t("accounts.remove.title", { username: account.username })}
			description={
				account.kind === "microsoft"
					? t("accounts.remove.descriptionMicrosoft")
					: t("accounts.remove.descriptionOffline")
			}
			confirm={t("accounts.remove.confirm")}
			destructive
			busy={busy}
			onConfirm={() => void confirm()}
		/>
	);
}
