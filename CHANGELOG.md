# Что нового

Раздел `## X.Y.Z — ГГГГ-ММ-ДД` попадает в релиз, на экран обновления и на страницу «Что нового» в лаунчере (версии не новее установленной). Дату пишут при выпуске версии: без неё релиз не соберётся. Внутри раздела — блоки `<!-- ru -->` и `<!-- en -->`, в каждом по желанию первая фраза о главном и группы `### Новое` / `### Улучшено` / `### Исправлено` (`### New` / `### Improved` / `### Fixed`). Старые разделы без даты и групп читаются как раньше.

## 1.0.0 — 2026-12-26

<!-- ru -->

Большая версия 1.0: полностью новый дизайн, новая Главная с новостями Minecraft и экспорт сборок

### Новое

- Весь лаунчер переделан: Главная, сборки, каталог, скины, настройки и все окна теперь выглядят по-новому
- На Главной — последние миры, ваши сборки рядом и новости Minecraft
- При первом запуске лаунчер по шагам поможет выбрать язык и тему, добавить аккаунт и поставить первую сборку
- Сборку можно сохранить в файл .mrpack и поделиться ей с друзьями
- «Написать автору»: расскажите об ошибке или идее прямо из лаунчера
- «Поддержать автора» — для тех, кто хочет помочь лаунчеру
- Загрузочный экран при запуске
- Зимой в лаунчере идёт снег. Его можно выключить в настройках: «Зимнее оформление»

### Улучшено

- Прерванную установку модпака можно продолжить: то, что уже скачалось, не качается заново
- «Другая версия» мода открывается сразу в сборке, без перехода в каталог
- Датапак можно поставить в несколько миров, и в каждом может быть своя версия
- Если сборку, мир, мод, скриншот или скин можно удалить только насовсем, лаунчер сначала спросит
- Головы аккаунтов появляются быстрее и показывают настоящий скин
- Установщик тоже выглядит по-новому, а если установка сорвётся, вернёт прежнюю версию

### Исправлено

- Если обновление мода оборвётся, старая версия не потеряется

<!-- en -->

The big 1.0 release: a completely new design, a new Home with Minecraft news, and instance export

### New

- The whole launcher has been redesigned: Home, instances, the catalog, skins, settings and every dialog
- Home now shows your recent worlds, your instances side by side and Minecraft news
- On first launch, the launcher walks you through picking a language and theme, adding an account and installing your first instance
- You can save an instance to an .mrpack file and share it with friends
- Contact the author: report a problem or suggest an idea right from the launcher
- Support the author, if you'd like to help the launcher
- A loading screen at startup
- It snows in the launcher during winter. You can turn it off in Settings: Winter look

### Improved

- An interrupted modpack installation can be continued without downloading the same files again
- Another version of a mod now opens right in the instance, without going to the catalog
- A data pack can be installed in several worlds, with its own version in each
- If an instance, world, mod, screenshot or skin can only be deleted permanently, the launcher asks first
- Account heads load faster and show the real skin
- The installer has a new look too, and brings the previous version back if something goes wrong

### Fixed

- If a mod update is interrupted, the old version is no longer lost

## 0.3.0 — 2026-12-03

<!-- ru -->

Несколько аккаунтов в одной сборке, свои картинки сборок и смена версии игры

### Новое

- Одну сборку можно запустить сразу с нескольких аккаунтов: при запуске лаунчер спросит, с какого играть, а кнопка «Играть ещё» откроет ещё одну игру
- Новая кнопка «Аккаунты» показывает, во что играет каждый аккаунт, а на Главной появился блок «Сейчас в игре»
- Порядок аккаунтов теперь можно менять
- В «Скинах» можно выбрать аккаунт, и у каждого своя история скинов
- У сборки может быть своя картинка: её можно кадрировать или показать значком. У сборки из модпака по умолчанию — иконка модпака
- Название и значок сборки видны в окне Minecraft
- У готовой сборки можно сменить версию игры и загрузчика
- Кнопки «Назад» и «Вперёд» в полосе сверху
- Страница «Что нового» с историей версий

### Улучшено

- Настройки переделаны: разделы слева, поиск по всем настройкам, Ctrl+, открывает их откуда угодно
- Пиксельные обложки сборок доработаны

### Исправлено

- Моды больше не обновляются на бета-версию, если стоит стабильная
- Кнопка установки на странице мода больше не крутится у всех версий сразу

<!-- en -->

Several accounts in one instance, custom instance pictures and changing the game version

### New

- You can run one instance from several accounts at once: the launcher asks which account to play as, and the Play again button opens another game
- The new Accounts button shows what each account is playing, and Home now has a Playing now block
- You can now reorder your accounts
- In Skins you can pick an account, and each one has its own skin history
- An instance can have its own picture: crop it or show it as an icon. Instances from a modpack use the modpack's icon by default
- The instance name and icon show up in the Minecraft window
- You can change the game and loader version of an existing instance
- Back and Forward buttons in the top bar
- A What's new page with the history of every version

### Improved

- Settings got a new layout: sections on the left, search across all settings, and Ctrl+, opens them from anywhere
- Pixel covers for instances have been polished

### Fixed

- Mods no longer update to a beta when you have a stable version
- The install button on a mod page no longer spins on every version at once

## 0.2.0 — 2026-11-25

<!-- ru -->

LeeLauncher на macOS и защита от уязвимости minecraft2shell

### Новое

- LeeLauncher теперь работает на macOS — на Mac с процессорами Apple и Intel. Старые версии Minecraft на Mac с Apple запускаются через Rosetta, нужная Java скачивается сама
- Защита от уязвимости minecraft2shell (вредоносный шрифт в ресурспаке): уязвимые версии Minecraft отмечены значком и предупреждением, а перед их запуском лаунчер выключает автоматическое принятие ресурспаков с серверов — игра будет спрашивать. Выключается в настройках
- Исправления Mojang для уже установленных сборок теперь приходят сами: лаунчер сверяет описания версий при запуске и докачивает изменившиеся файлы
- Новый вид раздела «Скины», а скины, которые были на аккаунте, сами сохраняются в библиотеку

### Улучшено

- В настройках появилась Java 25 для Minecraft 26.1 и новее
- Поля ввода в тёмной теме стали светлее

### Исправлено

- Исправлена ошибка «По этому пути нет рабочей Java» при первой установке на чистой Windows
- Кнопка «Настройки Java» в ошибках теперь ведёт к нужной настройке

<!-- en -->

LeeLauncher on macOS and protection from the minecraft2shell vulnerability

### New

- LeeLauncher now runs on macOS — on Apple silicon and Intel Macs. Older Minecraft versions run through Rosetta on Apple silicon, and the right Java is downloaded for you
- Protection against the minecraft2shell vulnerability (a malicious font in a resource pack): vulnerable Minecraft versions are marked with a badge and a warning, and before launching them the launcher turns off automatic acceptance of server resource packs, so the game asks you first. Can be turned off in settings
- Mojang's fixes for already installed instances now arrive on their own: the launcher checks version files at startup and downloads what changed
- A new look for the Skins section, and skins that were on your account are saved to your library automatically

### Improved

- Java 25 is now in settings for Minecraft 26.1 and newer
- Input fields in the dark theme are lighter

### Fixed

- Fixed "There's no working Java at this path" on the first install on a clean Windows
- The "Java settings" button in errors now takes you to the right setting

## 0.1.2 — 2026-11-18

<!-- ru -->

Защита от Java4Shell и честные ошибки, когда Modrinth или CurseForge недоступен

- Защита от уязвимости Java4Shell (CVE-2026-114938): для Java 17 и новее лаунчер сам добавляет аргументы, которые отключают уязвимое место. Выключается в настройках
- Java, скачанная лаунчером, теперь обновляется до новой версии
- Новая Java на компьютере видна в списке сразу, без перезапуска лаунчера
- Выход из трея при запущенной игре спрашивает подтверждение и закрывает игру. Если лаунчер закрылся сам, после запуска он снова видит свою игру
- Если Modrinth или CurseForge не открывается, каталог показывает, что загрузилось, и честно пишет, какой сайт недоступен, вместо бесконечной загрузки
- Обновления модов проверяются по каждому сайту отдельно, а при недоступном сайте — через второй
- Библиотека, уже установленная с одного сайта, больше не предлагается к скачиванию с другого
- На пустой странице «Сборки» появилась кнопка «Импорт»

<!-- en -->

Java4Shell protection and honest errors when Modrinth or CurseForge is down

- Protection against the Java4Shell vulnerability (CVE-2026-114938): for Java 17 and newer the launcher adds arguments that disable the vulnerable code. Can be turned off in settings
- Java downloaded by the launcher is now updated to newer versions
- Newly installed Java shows up in the list right away, without restarting the launcher
- Quitting from the tray while a game is running asks for confirmation and closes the game. If the launcher closed on its own, it finds its running game again after restart
- If Modrinth or CurseForge can't be reached, the catalog shows what did load and says which site is unavailable instead of loading forever
- Mod updates are checked per site, and through the other site when one is unavailable
- A library already installed from one site is no longer offered again from the other
- The empty Instances page now has an Import button

## 0.1.1 — 2026-11-16

<!-- ru -->

Видно, с какого ника идёт каждая игра

- Если запущено несколько игр, у каждой видно, с какого ника она идёт: на карточке, на Главной, на странице сборки, в логе и в уведомлениях
- В меню аккаунтов отмечено, какой аккаунт сейчас в игре
- «Играть за…» в меню сборки — запуск с другого аккаунта без переключения
- Предупреждение, если запускаете вторую игру с аккаунта, который уже играет (выключается в настройках)
- Кнопка «Сайт» в статусе Discord ведёт на новый сайт launcher.leeonttev.pro

<!-- en -->

See which account each game is running on

- When several games are running, each one shows which account it's playing as: on the card, on Home, on the instance page, in the log and in notifications
- The account menu marks which accounts are in a game
- "Play as…" in the instance menu starts a game with another account without switching
- A warning when you start a second game with an account that's already playing (can be turned off in settings)
- The "Website" button in the Discord status now opens the new site launcher.leeonttev.pro

## 0.1.0 — 2026-11-16

<!-- ru -->

Первая версия LeeLauncher.

- Вход по нику и через Microsoft, несколько аккаунтов и быстрое переключение
- Сборки на Vanilla, Fabric, Forge, NeoForge и Quilt: установка в один щелчок, Java скачивается сама
- Каталог модов, шейдеров, ресурспаков, датапаков и модпаков из Modrinth и CurseForge, зависимости ставятся вместе с модом
- Страница сборки: моды, миры, скриншоты, лог игры и настройки
- Скины в 3D и выбор плаща для аккаунта Microsoft
- Тёмная и светлая темы, русский и английский языки

<!-- en -->

The first version of LeeLauncher.

- Sign in with a nickname or a Microsoft account, keep several accounts and switch between them quickly
- Instances on Vanilla, Fabric, Forge, NeoForge and Quilt: one-click install, Java is downloaded for you
- Browse mods, shaders, resource packs, data packs and modpacks from Modrinth and CurseForge, dependencies install along with the mod
- Instance page: mods, worlds, screenshots, game log and settings
- 3D skins and cape selection for Microsoft accounts
- Dark and light themes, Russian and English
