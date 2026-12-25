# Privacy Policy / Политика конфиденциальности

[English](#english) · [Русский](#русский)

Effective date: December 26, 2026. / Действует с 26 декабря 2026 года.

---

## English

LeeLauncher is a free, open-source Minecraft launcher. It is developed by an individual (leeonttev) and published under GPL-3.0 at https://github.com/leeonttev/LeeLauncher.

### What we collect

The launcher sends nothing to the developer on its own. There is no telemetry, no analytics, no automatic crash reporting and no ads. The only way something from the launcher reaches the developer is if you write to them yourself.

### Messages to the author

"Contact the author" sends your message to the developer's Google Form when you press the send button. It contains:

- the type (problem, idea or other) and the text you typed, exactly as you typed it;
- details, **only if you choose to attach them**: launcher version, operating system, interface language, the instance's game version and loader, the error text and up to 200 of the latest entries from the game or launcher log. You can view exactly what will be sent before sending.

Before the details are shown to you, the launcher tries to remove your system user name, computer name, nicknames of your accounts, UUIDs, passwords and sign-in tokens, email and IP addresses, chat messages and the address of the server you connected to. **This removal is automatic and not perfect.** Other players' nicknames, server addresses, world names, coordinates and anything a mod wrote to the log in its own words may remain. Look through the text before you attach it, and don't put passwords or personal information in your message.

The launcher doesn't add your name, email or Google account, and the author doesn't reply to messages. Messages are stored in Google Forms and may be kept until the author deletes them. Google processes them under [its own privacy policy](https://policies.google.com/privacy) and, like any online service, sees your IP address.

### What is stored on your computer

The launcher keeps its data on your computer: in its data folder (`%APPDATA%\LeeLauncher` on Windows, the application support folder on macOS) and in the storage of the system web component that draws the interface:

- accounts you added: nicknames, UUIDs, and Microsoft sign-in tokens. On Windows, tokens are encrypted with the Windows Data Protection API (DPAPI), so only your Windows user can decrypt them. On macOS, they are stored in a file readable only by your user;
- your instances, mods, worlds, screenshots, skins and settings;
- logs of the launcher and of the game;
- a draft of a message to the author, if you started one and didn't send it.

Uninstalling LeeLauncher does not delete this data unless you choose to. You can delete it at any time.

### Services the launcher connects to

Requests go directly from your computer to each service, and its own privacy policy applies. Like any website, a service sees your IP address.

**Without any action from you**, while the launcher is running, it checks for its own updates and for corrections to the game versions you installed, and loads Minecraft news, account heads, popular projects for the selected instance and information about updates for its mods. Everything else happens when you use the corresponding feature.

- **Microsoft and Mojang** (Xbox Live, minecraftservices.com, mojang.com, minecraft.net): signing in with a Microsoft account, checking game ownership, reading your profile, changing your skin and cape. Game files and Java. Account heads: the launcher asks Mojang for the skin by nickname or UUID, including for accounts added by nickname. The version list and pictures for the news (launchercontent.mojang.com).
- **Minecraft Wiki** (minecraft.wiki, ru.minecraft.wiki): texts for the news on Home.
- **Modrinth** (modrinth.com and its subdomains): searching, downloading and updating mods, resource packs, shaders, data packs and modpacks; mod loader files. To recognize files and find updates, the launcher sends their checksums, not the files themselves.
- **CurseForge** (api.curseforge.com, forgecdn.net): the same for its catalog.
- **Fabric, Quilt, Forge and NeoForge** servers: mod loader files.
- **BMCLAPI** (bmclapi2.bangbang93.com and the servers it redirects to): a backup mirror for game files, used only when the official servers fail or are too slow.
- **GitHub** (github.com): checking for and downloading launcher updates. Modpacks may also contain files hosted on GitHub and GitLab.
- **Sites with pictures in project descriptions**: the author of a project chooses where the pictures are hosted. They are loaded from there when you open the project page.
- **Google Forms** (docs.google.com): only when you send a message to the author.
- **Discord**: if Discord is running and the "Discord status" setting is on, the launcher passes your game status to Discord through a local connection on your computer. Discord then shows it to others. You can turn it off in Settings.

On Windows the interface is drawn by Microsoft Edge WebView2. If it is missing, the installer downloads it from Microsoft.

Links open in your default browser: project pages, news articles, and the "Support the author" page (dalink.to, DonationAlerts). The launcher takes no payments and doesn't receive your payment details.

### Children

LeeLauncher doesn't ask anyone, including children, for personal information for the developer. Please don't include it in messages to the author.

### Changes

Changes to this policy are published in this file in the repository. Its history is visible on GitHub.

### Contact

Questions about privacy: open an issue at https://github.com/leeonttev/LeeLauncher/issues.

---

## Русский

LeeLauncher — бесплатный лаунчер Minecraft с открытым кодом. Его разрабатывает один человек (leeonttev). Код опубликован под лицензией GPL-3.0: https://github.com/leeonttev/LeeLauncher.

### Что мы собираем

Сам лаунчер ничего не отправляет разработчику. В нём нет телеметрии, аналитики, автоматических отчётов о сбоях и рекламы. Что-то из лаунчера попадает к разработчику, только если вы сами ему напишете.

### Сообщения автору

«Написать автору» отправляет сообщение в Google Форму разработчика, когда вы нажимаете кнопку отправки. В нём:

- тип (ошибка, идея или другое) и ваш текст — ровно такой, каким вы его написали;
- сведения — **только если вы решили их приложить**: версия лаунчера, система, язык интерфейса, версия игры и загрузчик сборки, текст ошибки и до 200 последних записей лога игры или лаунчера. Перед отправкой можно посмотреть, что именно уйдёт.

Прежде чем показать вам сведения, лаунчер старается вырезать из них имя пользователя системы, имя компьютера, ники ваших аккаунтов, UUID, пароли и ключи входа, адреса почты и IP, сообщения чата и адрес сервера, к которому вы подключались. **Это делается автоматически и не идеально.** Могут остаться ники других игроков, адреса серверов, названия миров, координаты и всё, что мод записал в лог своими словами. Просмотрите текст, прежде чем прикладывать, и не пишите в сообщении пароли и личные данные.

Лаунчер не добавляет ваше имя, почту и аккаунт Google, а автор на сообщения не отвечает. Сообщения хранятся в Google Формах и могут лежать там, пока автор их не удалит. Google обрабатывает их по [своей политике конфиденциальности](https://policies.google.com/privacy) и, как любой сервис в интернете, видит ваш IP-адрес.

### Что хранится на вашем компьютере

Свои данные лаунчер хранит на вашем компьютере: в своей папке (`%APPDATA%\LeeLauncher` на Windows, папка Application Support на macOS) и в хранилище системного компонента, который рисует интерфейс:

- добавленные аккаунты: ники, UUID и токены входа Microsoft. На Windows токены зашифрованы через Windows Data Protection API (DPAPI), расшифровать их может только ваш пользователь Windows. На macOS они лежат в файле, который может прочитать только ваш пользователь;
- сборки, моды, миры, скриншоты, скины и настройки;
- логи лаунчера и игры;
- черновик сообщения автору, если вы начали его и не отправили.

При удалении LeeLauncher эти данные не удаляются, если вы сами не выберете это. Удалить их можно в любой момент.

### К каким сервисам подключается лаунчер

Запросы идут напрямую с вашего компьютера к сервису, и действует политика конфиденциальности этого сервиса. Как и любой сайт, он видит ваш IP-адрес.

**Без ваших действий**, пока лаунчер открыт, он проверяет свои обновления и исправления установленных версий игры, загружает новости Minecraft, головы аккаунтов, популярные проекты для выбранной сборки и сведения об обновлениях её модов. Всё остальное происходит, когда вы пользуетесь нужной функцией.

- **Microsoft и Mojang** (Xbox Live, minecraftservices.com, mojang.com, minecraft.net): вход через аккаунт Microsoft, проверка покупки игры, чтение профиля, смена скина и плаща. Файлы игры и Java. Головы аккаунтов: лаунчер спрашивает у Mojang скин по нику или UUID, в том числе для аккаунтов, добавленных по нику. Список версий и картинки для новостей (launchercontent.mojang.com).
- **Minecraft Wiki** (ru.minecraft.wiki, minecraft.wiki): тексты новостей на Главной.
- **Modrinth** (modrinth.com и его поддомены): поиск, скачивание и обновление модов, ресурспаков, шейдеров, датапаков и модпаков; файлы загрузчиков модов. Чтобы узнать файлы и найти обновления, лаунчер отправляет их контрольные суммы, а не сами файлы.
- **CurseForge** (api.curseforge.com, forgecdn.net): то же для его каталога.
- **Серверы Fabric, Quilt, Forge и NeoForge**: файлы загрузчиков модов.
- **BMCLAPI** (bmclapi2.bangbang93.com и серверы, на которые он перенаправляет): запасное зеркало файлов игры. Используется, только если официальные серверы не отвечают или работают слишком медленно.
- **GitHub** (github.com): проверка и скачивание обновлений лаунчера. В модпаках бывают и файлы, которые лежат на GitHub и GitLab.
- **Сайты с картинками из описаний**: где лежат картинки, выбирает автор проекта. Они загружаются оттуда, когда вы открываете страницу проекта.
- **Google Формы** (docs.google.com): только когда вы отправляете сообщение автору.
- **Discord**: если Discord запущен и включена настройка «Статус в Discord», лаунчер передаёт ему статус игры через локальное подключение на вашем компьютере, а Discord показывает его другим. Выключается в настройках.

На Windows интерфейс рисует Microsoft Edge WebView2. Если его нет, установщик скачает его с сайта Microsoft.

Ссылки открываются в вашем браузере по умолчанию: страницы проектов, статьи новостей и страница «Поддержать автора» (dalink.to, DonationAlerts). Лаунчер не принимает платежи и не получает ваши платёжные данные.

### Дети

LeeLauncher ни у кого, в том числе у детей, не спрашивает личные данные для разработчика. Пожалуйста, не пишите их в сообщениях автору.

### Изменения

Изменения политики публикуются в этом файле в репозитории. Их история видна на GitHub.

### Связь

Вопросы о конфиденциальности: создайте issue на https://github.com/leeonttev/LeeLauncher/issues.
