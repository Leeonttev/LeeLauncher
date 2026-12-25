import { createContext } from "react";

export type SettingsView = {
	/** Пояснения видны под подписями; иначе они за значком. */
	roomy: boolean;
	/** Узкое окно: короткие подписи. */
	narrow: boolean;
	/** Строка — среди найденных, а не в своём блоке. */
	found: boolean;
};

export const SettingsViewContext = createContext<SettingsView>({
	roomy: false,
	narrow: false,
	found: false,
});
