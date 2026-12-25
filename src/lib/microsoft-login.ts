import { errorText, type AppError } from "@/lib/errors";
import { i18n } from "@/lib/i18n";

/** Ошибки входа, которые решаются на сайте. */
export const LOGIN_ERROR_LINKS: Partial<
	Record<string, { url: string; label: "createXbox" | "buyMinecraft" }>
> = {
	no_xbox_account: { url: "https://www.xbox.com/live", label: "createXbox" },
	no_minecraft: {
		url: "https://www.minecraft.net/store/minecraft-java-bedrock-edition-pc",
		label: "buyMinecraft",
	},
};

/** Общий текст `rate_limited` — про запросы вообще, при входе — свой. */
export function loginErrorText(error: AppError): string {
	return error.code === "rate_limited" ? i18n.t("accounts.microsoft.error.rateLimited") : errorText(error);
}
