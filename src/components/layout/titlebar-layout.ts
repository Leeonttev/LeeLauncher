import { isMac } from "@/lib/platform";

/**
 * Пороги ужатия полосы заголовка; расчёт — scripts/measure-titlebar.py (с `--mac` для macOS).
 * На Mac слева место под системные кнопки окна, а своих кнопок справа нет, поэтому пороги другие.
 * `nickWithReminder` — ник прячется (а «Добавить аккаунт» сужается), только пока видна кнопка-напоминание об обновлении.
 * `accountsLabel` — подпись кнопки «Аккаунты» (2+ аккаунта) прячется с порога `compact`, остаются головы.
 * Классы с container query — целыми строками: Tailwind ищет их в исходнике текстом.
 */
export const TITLEBAR_BREAKPOINTS = isMac
	? ({ wordmark: 1088, compact: 960, nickWithReminder: 928, iconsOnly: 888 } as const)
	: ({ wordmark: 1152, compact: 1032, nickWithReminder: 1000, iconsOnly: 960 } as const);

export const titlebarClasses = isMac
	? {
			// pl-[92px] = MAC_TRAFFIC_LIGHTS.
			brand: "w-[246px] pl-[92px] @max-[1088px]/titlebar:w-[125px]",
			lockup: "flex @max-[1088px]/titlebar:hidden",
			spark: "hidden @max-[1088px]/titlebar:flex",
			tab: "@max-[888px]/titlebar:px-2.5",
			tabLabel: "@max-[888px]/titlebar:sr-only",
			nick: "@max-[960px]/titlebar:max-w-20",
			nickWithReminder: "@max-[928px]/titlebar:sr-only",
			addAccount: "@max-[960px]/titlebar:max-w-24",
			addAccountWithReminder: "@max-[928px]/titlebar:max-w-16",
			accountsLabel: "@max-[960px]/titlebar:sr-only",
		}
	: {
			brand: "w-[174px] pl-5 @max-[1152px]/titlebar:w-[53px]",
			lockup: "flex @max-[1152px]/titlebar:hidden",
			spark: "hidden @max-[1152px]/titlebar:flex",
			tab: "@max-[960px]/titlebar:px-2.5",
			tabLabel: "@max-[960px]/titlebar:sr-only",
			nick: "@max-[1032px]/titlebar:max-w-20",
			nickWithReminder: "@max-[1000px]/titlebar:sr-only",
			addAccount: "@max-[1032px]/titlebar:max-w-24",
			addAccountWithReminder: "@max-[1000px]/titlebar:max-w-16",
			accountsLabel: "@max-[1032px]/titlebar:sr-only",
		};
