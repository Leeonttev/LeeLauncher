import { Shirt } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CenteredState } from "@/components/centered-state";
import { Button } from "@/components/ui/button";
import { openMicrosoftLoginDialog } from "@/lib/accounts";

/** Аккаунтов Microsoft нет совсем. */
export function SkinsLocked() {
	const { t } = useTranslation();
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<CenteredState
				icon={Shirt}
				title={t("skins.locked.title")}
				description={t("skins.locked.text")}
				action={
					<Button onClick={(event) => openMicrosoftLoginDialog(event.currentTarget)}>
						{t("skins.locked.add")}
					</Button>
				}
			/>
		</div>
	);
}
