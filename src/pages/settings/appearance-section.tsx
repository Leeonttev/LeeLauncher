import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { setReduceMotion, useAppearance } from "@/lib/appearance";
import { setWinterLook, useWinter } from "@/lib/winter";
import { LanguagePicker } from "@/pages/settings/language-picker";
import { Highlight, SettingsItem } from "@/pages/settings/setting-row";
import { SettingsViewContext } from "@/pages/settings/settings-view";
import { ThemePicker } from "@/pages/settings/theme-picker";

export function ThemeRow() {
	const { t } = useTranslation();
	const { found } = useContext(SettingsViewContext);
	return (
		<div className="pt-1 pb-2">
			<h3 id="setting-theme" className={found ? "pt-1 pb-3 text-sm/5 font-medium" : "sr-only"}>
				<Highlight text={t("settings.theme.title")} />
			</h3>
			<ThemePicker labelledBy="setting-theme" />
		</div>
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
			{() => <LanguagePicker labelledBy="setting-language" />}
		</SettingsItem>
	);
}

/** Вне зимы строки нет. */
export function WinterRow() {
	const { t } = useTranslation();
	const { season, enabled } = useWinter();
	if (!season) return null;
	return (
		<SettingsItem
			htmlFor="winter-look"
			title={t("settings.winter.title")}
			description={t("settings.winter.description")}
		>
			{(describedBy) => (
				<Switch
					id="winter-look"
					aria-describedby={describedBy}
					checked={enabled}
					onCheckedChange={setWinterLook}
				/>
			)}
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
			{(describedBy) => (
				<Switch
					id="reduce-motion"
					aria-describedby={describedBy}
					checked={reduceMotion}
					onCheckedChange={setReduceMotion}
				/>
			)}
		</SettingsItem>
	);
}
