import { isMac } from "@/lib/platform";

/**
 * Пороги ужатия полосы заголовка; расчёт — scripts/measure-titlebar.py (с `--mac` для macOS).
 * На Mac слева место под системные кнопки окна, а своих кнопок справа нет, поэтому пороги другие.
 * `nickWithReminder` — ник прячется (а «Добавить аккаунт» сужается), только пока видна кнопка-напоминание об обновлении.
 * `accountsLabel` — подпись кнопки «Аккаунты» (2+ аккаунта) прячется с порога `compact`, остаются головы.
 * Классы с container query — целыми строками: Tailwind ищет их в исходнике текстом.
 */
export const TITLEBAR_BREAKPOINTS = isMac
	? ({ wordmark: 1096, compact: 968, nickWithReminder: 928, iconsOnly: 888 } as const)
	: ({ wordmark: 1132, compact: 1000, nickWithReminder: 964, iconsOnly: 924 } as const);

export const titlebarClasses = isMac
	? {
			// pl-[92px] = MAC_TRAFFIC_LIGHTS.
			brand: "pl-[92px]",
			lockup: "flex w-[154px] @max-[1096px]/titlebar:hidden",
			spark: "hidden w-[33px] @max-[1096px]/titlebar:flex",
			tab: "@max-[888px]/titlebar:px-2.5",
			tabLabel: "@max-[888px]/titlebar:sr-only",
			nick: "@max-[968px]/titlebar:max-w-20",
			nickWithReminder: "@max-[928px]/titlebar:sr-only",
			addAccount: "@max-[968px]/titlebar:max-w-24",
			addAccountWithReminder: "@max-[928px]/titlebar:max-w-16",
			accountsLabel: "@max-[968px]/titlebar:sr-only",
		}
	: {
			brand: "pl-page",
			lockup: "flex w-[154px] @max-[1132px]/titlebar:hidden",
			spark: "hidden w-[33px] @max-[1132px]/titlebar:flex",
			tab: "@max-[924px]/titlebar:px-2.5",
			tabLabel: "@max-[924px]/titlebar:sr-only",
			nick: "@max-[1000px]/titlebar:max-w-20",
			nickWithReminder: "@max-[964px]/titlebar:sr-only",
			addAccount: "@max-[1000px]/titlebar:max-w-24",
			addAccountWithReminder: "@max-[964px]/titlebar:max-w-16",
			accountsLabel: "@max-[1000px]/titlebar:sr-only",
		};
