import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { setReduceMotion, useAppearance } from "@/lib/appearance";
import { LanguagePicker } from "@/pages/settings/language-picker";
import { SettingsItem, SettingsRows, SettingsSectionView } from "@/pages/settings/setting-row";
import { ThemePicker } from "@/pages/settings/theme-picker";

export function ThemeRow() {
	const { t } = useTranslation();
	return (
		<SettingsItem
			titleId="setting-theme"
			title={t("settings.theme.title")}
			description={t("settings.theme.description")}
			below={<ThemePicker labelledBy="setting-theme" />}
		/>
	);
}

export function LanguageRow() {
	const { t } = useTranslation();
	return (
		<SettingsItem
			titleId="setting-language"
			title={t("settings.language.title")}
			description={t("settings.language.description")}
		>
			<LanguagePicker labelledBy="setting-language" />
		</SettingsItem>
	);
}

export function ReduceMotionRow() {
	const { t } = useTranslation();
	const { reduceMotion } = useAppearance();
	return (
		<SettingsItem
			htmlFor="reduce-motion"
			title={t("settings.reduceMotion.title")}
			description={t("settings.reduceMotion.description")}
		>
			<Switch id="reduce-motion" checked={reduceMotion} onCheckedChange={setReduceMotion} />
		</SettingsItem>
	);
}

export function AppearanceSection({ headingId }: { headingId: string }) {
	const { t } = useTranslation();
	return (
		<SettingsSectionView
			id={headingId}
			title={t("settings.sections.appearance.title")}
			description={t("settings.sections.appearance.description")}
		>
			<SettingsRows>
				<ThemeRow />
				<LanguageRow />
				<ReduceMotionRow />
			</SettingsRows>
		</SettingsSectionView>
	);
}
