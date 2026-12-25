import { useTranslation } from "react-i18next";
import { SettingSwitchRow } from "@/pages/settings/game-section";

function OffStatus() {
	const { t } = useTranslation();
	return <span className="text-warning">{t("settings.security.off")}</span>;
}

export function Java4ShellRow() {
	const { t } = useTranslation();
	return (
		<SettingSwitchRow
			id="settings-java4shell"
			setting="java4shellMitigation"
			title={t("settings.game.java4shell.title")}
			description={t("settings.game.java4shell.description")}
			details={t("settings.game.java4shell.details")}
			offStatus={<OffStatus />}
		/>
	);
}

export function ProtectPacksRow() {
	const { t } = useTranslation();
	return (
		<SettingSwitchRow
			id="settings-protect-packs"
			setting="protectServerPacks"
			title={t("settings.game.protectPacks.title")}
			description={t("settings.game.protectPacks.description")}
			details={t("settings.game.protectPacks.details")}
			offStatus={<OffStatus />}
		/>
	);
}
