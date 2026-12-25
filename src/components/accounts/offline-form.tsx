import { useId, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { ScreenHeader } from "@/components/accounts/screen-header";
import { CancelButton, FieldLabel, MainButton, Note } from "@/components/dialog-parts";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NICK_MAX, useOfflineNick } from "@/hooks/use-offline-nick";
import type { Account } from "@/lib/api";
import { errorText } from "@/lib/errors";

export function OfflineForm({
	onBusyChange,
	onCancel,
	onAdded,
}: {
	onBusyChange: (busy: boolean) => void;
	onCancel: () => void;
	onAdded: (account: Account) => void;
}) {
	const { t } = useTranslation();
	const inputId = useId();
	const messageId = useId();
	const nick = useOfflineNick((error) => toast.error(errorText(error)));
	const { value, busy, errorMessage } = nick;

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (!nick.valid || busy) {
			void nick.submit();
			return;
		}
		onBusyChange(true);
		const account = await nick.submit();
		if (!account) {
			onBusyChange(false);
			return;
		}
		onAdded(account);
		toast.success(t("accounts.toast.added", { username: account.username }));
	};

	const invalid = Boolean(errorMessage);

	return (
		<form className="flex flex-col gap-5" onSubmit={(e) => void submit(e)} noValidate>
			<ScreenHeader
				title={t("accounts.offline.title")}
				description={t("accounts.offline.description")}
				quiet
			/>
			<div>
				<FieldLabel htmlFor={inputId} end={`${value.length} / ${NICK_MAX}`}>
					{t("accounts.offline.label")}
				</FieldLabel>
				<Input
					id={inputId}
					autoFocus
					value={value}
					maxLength={NICK_MAX}
					spellCheck={false}
					autoComplete="off"
					autoCapitalize="off"
					placeholder={t("accounts.offline.placeholder")}
					aria-invalid={invalid || undefined}
					aria-describedby={messageId}
					readOnly={busy}
					onChange={(e) => nick.change(e.target.value)}
					onPaste={nick.paste}
					onBlur={nick.blur}
				/>
				{invalid ? (
					<Note tone="destructive" id={messageId} className="mt-1.5">
						{errorMessage}
					</Note>
				) : (
					<p id={messageId} className="mt-1.5 text-[13px]/[18px] text-muted-foreground">
						{t("accounts.offline.hint")}
					</p>
				)}
			</div>
			<DialogFooter>
				<CancelButton blocked={busy} onClick={onCancel}>
					{t("common.cancel")}
				</CancelButton>
				<MainButton type="submit" busy={busy} blocked={!value || invalid}>
					{busy ? t("accounts.offline.submitting") : t("accounts.offline.submit")}
				</MainButton>
			</DialogFooter>
		</form>
	);
}
