import { User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { openAddAccountDialog } from "@/lib/accounts";

export const ACCOUNT_CTA_HEIGHT = 64;

/** Призыв добавить аккаунт: полоса постоянной высоты. */
export function AccountCta() {
	const { t } = useTranslation();
	return (
		<section
			data-home-block
			aria-labelledby="account-cta"
			className="flex shrink-0 items-center gap-4 rounded-2xl bg-panel px-5"
			style={{ height: ACCOUNT_CTA_HEIGHT }}
		>
			<div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
				<User />
			</div>
			<div className="min-w-0 flex-1">
				<h2 id="account-cta" className="truncate text-sm/5 font-medium">
					{t("accounts.cta.title")}
				</h2>
				<p className="truncate text-[13px]/[18px] text-muted-foreground">
					{t("accounts.cta.description")}
				</p>
			</div>
			<Button onClick={(e) => openAddAccountDialog(e.currentTarget)}>{t("accounts.cta.action")}</Button>
		</section>
	);
}
