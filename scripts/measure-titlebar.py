# Ширина полосы заголовка в худшем случае (нужен Pillow). Пороги — TITLEBAR_BREAKPOINTS в src/components/layout/titlebar-layout.ts.
# Запуск: python scripts/measure-titlebar.py [--mac] [wordmark compact nickWithReminder iconsOnly accountsLabel]
import math
import sys
from PIL import ImageFont

base = 'node_modules/@fontsource-variable/onest/files/'
# Поля полосы равны полям страницы (--page-gutter). --mac: слева место под системные кнопки окна (92), справа своих кнопок окна нет.
MAC = '--mac' in sys.argv
args = [int(a) for a in sys.argv[1:] if a != '--mac']
WORDMARK, COMPACT, NICK_REMINDER, ICONS, ACCOUNTS_LABEL = args[:5] if len(args) >= 5 else ((1096, 968, 928, 888, 968) if MAC else (1132, 1000, 964, 924, 1000))  # accountsLabel = compact
LOCKUP = 22 * 747.42 / 116.5
SPARK = 22 * 91.579 / 100
CONTROLS = 3 * 32  # свои кнопки окна
GAP = 12  # от знака до кнопок истории
HISTORY = 32 + 2 + 32  # «Назад» и «Вперёд» по 32, зазор 2
REMINDER = 4 + 36  # кнопка-напоминание об обновлении


def onest(text, size, weight, cyr):
    f = ImageFont.truetype(base + ('onest-cyrillic-wght-normal.woff2' if cyr else 'onest-latin-wght-normal.woff2'), size)
    f.set_variation_by_axes([weight])
    return f.getlength(text)


def tab(label, playing, icons, cyr):
    # Таблетка: 12 + иконка 16 + 6 + подпись + 12; только иконка — 10 + 16 + 10; у «Сборок» во время игры — точка 8.
    w = (10 + 16 + 10) if icons else (12 + 16 + 6 + onest(label, 14, 500, cyr) + 12)
    if playing:
        w += 6 + 8
    return w


widths = sorted({WORDMARK, WORDMARK - 1, COMPACT, COMPACT - 1, NICK_REMINDER, NICK_REMINDER - 1, ICONS, ICONS - 1, ACCOUNTS_LABEL, ACCOUNTS_LABEL - 1, 1100, 1099, 960}, reverse=True)
# Подписи кнопки «Аккаунты» (2+ аккаунта): заголовок 14/500 и худшая вторая строка 12/400 (+ точка 6 и зазор 4 у «в игре»).
ACCOUNTS = {"ru": ("Аккаунты", ["12 аккаунтов"], ["в игре: 12"]), "en": ("Accounts", ["12 accounts"], ["playing: 12"])}
for lang, labels, add, cyr in (("ru", ["Главная", "Сборки", "Каталог", "Скины"], "Добавить аккаунт", True),
                               ("en", ["Home", "Instances", "Catalog", "Skins"], "Add account", False)):
    for width in widths:
        for reminder in (False, True):
            wordmark, compact, icons = width >= WORDMARK, width < COMPACT, width < ICONS
            hidden = reminder and width < NICK_REMINDER
            gutter = 24 if width >= 1100 else 16
            left = 92 if MAC else gutter
            brand = math.ceil(left + (LOCKUP if wordmark else SPARK) + GAP)
            tabs = sum(tab(l, i == 1, icons, cyr) for i, l in enumerate(labels)) + 3 * 2
            nav = 8 + 6 + tabs + 6
            # Таблетка аккаунта: 4 + голова 32 + 10 + ник + 10 + шеврон 16 + 10; ник спрятан — без ника и одного зазора.
            acct = 4 + 32 + 10 + 16 + 10 if hidden else 4 + 32 + 10 + (80 if compact else 112) + 10 + 16 + 10
            # «Аккаунты»: 4 + три головы 32 + 24 + 24 + 10 + подпись + 10 + шеврон 16 + 10; уже порога — без подписи.
            title, counts, plays = ACCOUNTS[lang]
            label = max([onest(title, 14, 500, cyr)] + [onest(c, 12, 400, cyr) for c in counts] + [6 + 4 + onest(c, 12, 400, cyr) for c in plays])
            label_hidden = width < ACCOUNTS_LABEL or hidden
            multi = 4 + 80 + 10 + 16 + 10 if label_hidden else 4 + 80 + 10 + label + 10 + 16 + 10
            acct = max(acct, multi)
            # «Добавить аккаунт»: 4 + пустая голова 32 + 10 + подпись + 10; при напоминании в узкой полосе подпись до 64.
            add_btn = 4 + 32 + 10 + min(onest(add, 14, 600, cyr), 64 if hidden else 96 if compact else 999) + 10
            # Справа «Загрузки» и «Настройки» по 36, напоминание — ещё 40.
            right = max(acct, add_btn) + (REMINDER if reminder else 0) + 4 + 36 + 4 + 36 + (gutter if MAC else 8 + CONTROLS + gutter)
            total = brand + HISTORY + nav + right
            mode = ("lockup" if wordmark else "spark") + (" compact" if compact else "") + (" no-nick" if hidden else "") + (" icons" if icons else "")
            print(f"{lang} {width}{' +reminder' if reminder else ''} [{mode}]: brand {brand} tabs {round(tabs)} total {math.ceil(total)} spare {math.floor(width - total)}")
