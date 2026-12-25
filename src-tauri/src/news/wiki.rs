//! Описания версий из Minecraft Wiki: вступление и первое нововведение. Русский и
//! английский разделы устроены одинаково.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use url::Url;

use super::text::{cut, decode_entities, limited, squash, strip_tags, walk};
use crate::content::timestamp_ms;
use crate::lang::Lang;

pub const RU: &str = "https://ru.minecraft.wiki";
pub const EN: &str = "https://minecraft.wiki";
/// Метка правки, которую потом откатили.
const REVERTED: &str = "mw-reverted";
const INTRO_CHARS: usize = 6000;
const NAME_CHARS: usize = 60;
const ITEM_CHARS: usize = 120;
/// Сколько правок смотреть, когда последняя не годится.
const HISTORY: &str = "20";
/// Подзаголовки «про всё сразу» ничего не говорят без текста под ними.
const VAGUE: [&str; 8] = [
	"общее",
	"общая информация",
	"другое",
	"разное",
	"прочее",
	"general",
	"other",
	"miscellaneous",
];

/// Подзаголовки разделов: набраны как названия, но сами ничего не называют.
const GENERIC: [&str; 67] = [
	"блоки",
	"предметы",
	"мобы",
	"существа",
	"звуки",
	"музыка",
	"пластинки",
	"команды",
	"теги",
	"язык",
	"языки",
	"интерфейс",
	"генерация",
	"мир",
	"биомы",
	"структуры",
	"частицы",
	"эффекты",
	"достижения",
	"графика",
	"текстуры",
	"шейдеры",
	"предикаты",
	"атрибуты",
	"статистика",
	"настройки",
	"модели",
	"realms",
	"генерация мира",
	"игровой процесс",
	"атрибуты окружения",
	"натуральные декорации",
	"данные сущности",
	"blocks",
	"items",
	"mobs",
	"entities",
	"sounds",
	"music",
	"commands",
	"tags",
	"language",
	"languages",
	"interface",
	"ui",
	"world",
	"biomes",
	"structures",
	"particles",
	"effects",
	"advancement",
	"advancements",
	"graphics",
	"textures",
	"shaders",
	"predicates",
	"features",
	"statistics",
	"gameplay",
	"options",
	"models",
	"music disc",
	"music discs",
	"world generation",
	"sound effects",
	"status effect",
	"entity data",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Revision {
	pub id: u64,
	/// Unix, мс.
	pub at: u64,
	pub size: u64,
	pub reverted: bool,
}

/// Страница версии с её последней правкой.
#[derive(Debug, Clone)]
pub struct Page {
	pub title: String,
	pub intro: String,
	pub revision: Revision,
}

/// Возможные названия страницы: у старых предрелизов слово «release» с маленькой буквы.
pub fn page_titles(lang: Lang, version: &str) -> Vec<String> {
	let title = |name: String| match lang {
		Lang::Ru => format!("{name} (Java Edition)"),
		Lang::En => format!("Java Edition {name}"),
	};
	for (mark, names) in [
		("-snapshot", &["Snapshot"][..]),
		("-pre", &["Pre-Release", "Pre-release"]),
		("-rc", &["Release Candidate"]),
	] {
		if let Some((base, number)) = version.split_once(mark) {
			let number = number.trim_start_matches('-');
			return names
				.iter()
				.map(|name| title(format!("{base} {name} {number}")))
				.collect();
		}
	}
	vec![title(version.to_owned())]
}

/// Название без «Java Edition» — так версия названа в самой статье.
fn bare(title: &str) -> &str {
	title
		.trim_end_matches(" (Java Edition)")
		.trim_start_matches("Java Edition ")
}

fn api(base: &Url, params: &[(&str, &str)]) -> Option<Url> {
	let mut url = base.join("/api.php").ok()?;
	url.query_pairs_mut()
		.append_pair("format", "json")
		.append_pair("formatversion", "2")
		.extend_pairs(params);
	Some(url)
}

/// Вступления и последние правки нескольких страниц.
pub fn pages_url(base: &Url, titles: &[String]) -> Option<Url> {
	let params = [
		("action", "query"),
		("redirects", "1"),
		("prop", "extracts|revisions"),
		("exintro", "1"),
		("explaintext", "1"),
		("exlimit", "20"),
		("rvprop", "ids|timestamp|tags|size"),
		("titles", &titles.join("|")),
	];
	api(base, &params)
}

/// Правки страницы не новее `until`, от новых к старым.
pub fn history_url(base: &Url, title: &str, until: u64) -> Option<Url> {
	let until = chrono::DateTime::from_timestamp_millis(i64::try_from(until).ok()?)?;
	let params = [
		("action", "query"),
		("prop", "revisions"),
		("rvprop", "ids|timestamp|tags|size"),
		("rvlimit", HISTORY),
		("rvstart", &until.format("%Y-%m-%dT%H:%M:%SZ").to_string()),
		("titles", title),
	];
	api(base, &params)
}

/// Начало страницы, каким оно было в этой правке.
pub fn intro_url(base: &Url, revision: u64) -> Option<Url> {
	let params = [
		("action", "parse"),
		("oldid", &revision.to_string()),
		("prop", "text"),
		("section", "0"),
		("disablelimitreport", "1"),
		("disableeditsection", "1"),
		("disabletoc", "1"),
	];
	api(base, &params)
}

/// Разметка нескольких правок (любых страниц).
pub fn wikitext_url(base: &Url, revisions: &[u64]) -> Option<Url> {
	let ids: Vec<String> = revisions.iter().map(u64::to_string).collect();
	let params = [
		("action", "query"),
		("prop", "revisions"),
		("rvprop", "ids|content"),
		("rvslots", "main"),
		("revids", &ids.join("|")),
	];
	api(base, &params)
}

/// Страница со списком всех версий Java Edition.
pub fn all_versions_url(lang: Lang) -> Option<String> {
	let title = match lang {
		Lang::Ru => "История версий Java Edition",
		Lang::En => "Java Edition version history",
	};
	page_url(lang, title)
}

/// Адрес страницы для человека.
pub fn page_url(lang: Lang, title: &str) -> Option<String> {
	let base = match lang {
		Lang::Ru => RU,
		Lang::En => EN,
	};
	let mut url = Url::parse(base).ok()?;
	url.path_segments_mut()
		.ok()?
		.push("w")
		.push(&title.replace(' ', "_"));
	Some(url.into())
}

#[derive(Deserialize)]
struct Answer {
	query: Query,
}

#[derive(Deserialize)]
struct Query {
	#[serde(default)]
	normalized: Vec<Rename>,
	#[serde(default)]
	redirects: Vec<Rename>,
	#[serde(default)]
	pages: Vec<RawPage>,
}

#[derive(Deserialize)]
struct Rename {
	from: String,
	to: String,
}

#[derive(Deserialize)]
struct RawPage {
	title: String,
	#[serde(default)]
	missing: bool,
	#[serde(default)]
	extract: String,
	#[serde(default)]
	revisions: Vec<RawRevision>,
}

#[derive(Deserialize)]
struct RawRevision {
	#[serde(default)]
	revid: u64,
	#[serde(default)]
	timestamp: String,
	#[serde(default)]
	size: u64,
	#[serde(default)]
	tags: Vec<String>,
	#[serde(default)]
	slots: HashMap<String, Slot>,
}

#[derive(Deserialize)]
struct Slot {
	#[serde(default)]
	content: String,
}

impl RawRevision {
	fn revision(&self) -> Option<Revision> {
		let at = timestamp_ms(&self.timestamp);
		(self.revid > 0 && at > 0).then(|| Revision {
			id: self.revid,
			at,
			size: self.size,
			reverted: self.tags.iter().any(|t| t == REVERTED),
		})
	}
}

/// Разобранный ответ на [`pages_url`].
pub struct Pages {
	renames: HashMap<String, String>,
	pages: HashMap<String, Page>,
}

fn clean_intro(text: &str) -> String {
	let lines = text.lines().map(squash).filter(|l| !l.is_empty());
	cut(lines.collect::<Vec<_>>().join("\n"), INTRO_CHARS)
}

/// `None` — это не ответ API (ошибка, страница проверки).
pub fn parse_pages(bytes: &[u8]) -> Option<Pages> {
	let query = serde_json::from_slice::<Answer>(bytes).ok()?.query;
	let renames = query
		.normalized
		.into_iter()
		.chain(query.redirects)
		.map(|r| (r.from, r.to))
		.collect();
	let pages = query
		.pages
		.into_iter()
		.filter(|p| !p.missing)
		.filter_map(|p| {
			let page = Page {
				intro: clean_intro(&p.extract),
				revision: p.revisions.first()?.revision()?,
				title: p.title.clone(),
			};
			Some((p.title, page))
		})
		.collect();
	Some(Pages { renames, pages })
}

impl Pages {
	/// Страница версии. Перенаправление на статью о другом — страницы нет.
	pub fn version(&self, lang: Lang, version: &str) -> Option<&Page> {
		page_titles(lang, version).iter().find_map(|asked| {
			let mut title = asked;
			for _ in 0..3 {
				match self.renames.get(title) {
					Some(next) => title = next,
					None => break,
				}
			}
			let page = self.pages.get(title)?;
			bare(&page.title)
				.eq_ignore_ascii_case(bare(asked))
				.then_some(page)
		})
	}
}

pub fn parse_history(bytes: &[u8]) -> Option<Vec<Revision>> {
	let query = serde_json::from_slice::<Answer>(bytes).ok()?.query;
	let page = query.pages.into_iter().next()?;
	Some(
		page.revisions
			.iter()
			.filter_map(RawRevision::revision)
			.collect(),
	)
}

/// Что видно в списках статьи.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Look {
	/// Первое нововведение, если оно понятно само по себе.
	pub headline: Option<String>,
	/// Среди названий есть брань: правка испорчена.
	pub rude: bool,
}

/// Правка → её списки.
pub fn parse_looks(bytes: &[u8]) -> Option<HashMap<u64, Look>> {
	let query = serde_json::from_slice::<Answer>(bytes).ok()?.query;
	let revisions = query.pages.into_iter().flat_map(|p| p.revisions);
	let found: HashMap<_, _> = revisions
		.filter_map(|r| Some((r.revid, look(&r.slots.get("main")?.content))))
		.collect();
	(!found.is_empty()).then_some(found)
}

fn look(wikitext: &str) -> Look {
	let (added, changed) = lists(wikitext);
	Look {
		headline: added.first().filter(|name| is_clear(name)).cloned(),
		rude: added.iter().chain(&changed).any(|name| is_rude(name)),
	}
}

/// Название, а не команда, файл или подзаголовок вроде «Звуки».
fn is_clear(name: &str) -> bool {
	let mut chars = name.chars();
	chars.next().is_some_and(char::is_uppercase)
		&& (3..=NAME_CHARS).contains(&name.chars().count())
		&& chars.all(|c| c.is_alphanumeric() || " -’'".contains(c))
		&& !GENERIC.contains(&name.to_lowercase().as_str())
}

/// Абзацы вне таблиц (карточка версии — таблица) и без сносок.
pub fn parse_intro(bytes: &[u8]) -> Option<String> {
	#[derive(Deserialize)]
	struct Parsed {
		parse: Text,
	}
	#[derive(Deserialize)]
	struct Text {
		text: String,
	}
	let html = serde_json::from_slice::<Parsed>(bytes).ok()?.parse.text;
	let (mut tables, mut notes, mut inside) = (0usize, 0usize, false);
	let mut out = String::new();
	walk(limited(&html), |part| match part {
		Ok(text) if inside && tables == 0 && notes == 0 => {
			out.push_str(&text.replace('\n', " "));
		}
		Ok(_) => {}
		Err(("table", false)) => tables += 1,
		Err(("table", true)) => tables = tables.saturating_sub(1),
		Err(("sup", false)) => notes += 1,
		Err(("sup", true)) => notes = notes.saturating_sub(1),
		Err(("p", close)) => {
			inside = !close;
			out.push('\n');
		}
		Err(_) => {}
	});
	Some(clean_intro(&decode_entities(&out)))
}

/// Похоже ли на вступление статьи об этой версии.
pub fn is_intro_of(title: &str, intro: &str) -> bool {
	let name = bare(title).to_lowercase();
	let head: String = intro.chars().take(60 + name.len()).collect();
	let head = head.to_lowercase();
	let named = head.match_indices(&name).any(|(at, _)| {
		let mut rest = head[at + name.len()..].chars();
		// «26.4» в «26.4.1» и «26.45» — другая версия.
		match rest.next() {
			Some('.') => !rest.next().is_some_and(|c| c.is_ascii_digit()),
			Some(c) => !c.is_alphanumeric(),
			None => true,
		}
	});
	named && intro.chars().count() >= name.chars().count() + 30
}

/// Слова, начинающиеся так, в статьях об игре не встречаются.
const RUDE_STARTS: [&str; 32] = [
	"хуй",
	"хуе",
	"хуя",
	"хуи",
	"нахуй",
	"нахуя",
	"похуй",
	"пизд",
	"спизд",
	"ебан",
	"ебат",
	"ебал",
	"ебуч",
	"ебло",
	"заеб",
	"наеб",
	"уеб",
	"выеб",
	"проеб",
	"долбоеб",
	"бляд",
	"блят",
	"пидор",
	"пидар",
	"гандон",
	"мудак",
	"мудил",
	"шлюх",
	"залуп",
	"дерьм",
	"говно",
	"дроч",
];
const RUDE_EN_STARTS: [&str; 9] = [
	"fuck",
	"motherfuck",
	"bullshit",
	"bitch",
	"cunt",
	"nigger",
	"faggot",
	"asshole",
	"whore",
];
/// Короткие — только целиком: «чмокнуть», «shitake», «retardant».
const RUDE_WORDS: [&str; 10] = [
	"сука", "суки", "бля", "чмо", "жопа", "shit", "shitty", "nigga", "retard", "slut",
];

pub fn is_rude(text: &str) -> bool {
	let text = text.to_lowercase().replace('ё', "е");
	text.split(|c: char| !c.is_alphanumeric()).any(|word| {
		RUDE_WORDS.contains(&word)
			|| RUDE_STARTS
				.iter()
				.chain(&RUDE_EN_STARTS)
				.any(|start| word.starts_with(start))
	})
}

/// Название обновления: «26.4, полный выпуск Deep Freeze, — это…», «26.4, the release of Deep Freeze, is…».
pub fn update_name(intro: &str) -> Option<String> {
	let first = intro.lines().next()?;
	let (_, rest) = first
		.split_once("полный выпуск ")
		.or_else(|| first.split_once(", the release of "))?;
	let rest = rest.strip_prefix("the ").unwrap_or(rest);
	let end = rest.find([',', '—', '.'])?;
	let name = rest[..end].trim().trim_matches(['«', '»']);
	(!name.is_empty() && name.chars().count() <= NAME_CHARS).then(|| name.to_owned())
}

/// Названия из «Нововведений» и «Изменений» (и таких же английских разделов).
fn lists(wikitext: &str) -> (Vec<String>, Vec<String>) {
	let text = drop_between(limited(wikitext), "<!--", "-->");
	let (mut added, mut changed) = (String::new(), String::new());
	let mut current = None;
	for line in text.lines() {
		if let Some(name) = top_heading(line) {
			current = match name.to_lowercase().as_str() {
				"нововведения" | "добавлено" | "новое" | "additions" => {
					Some(&mut added)
				}
				"изменения" | "изменено" | "changes" => Some(&mut changed),
				_ => None,
			};
		} else if let Some(body) = &mut current {
			body.push_str(line);
			body.push('\n');
		}
	}
	(entries(&added), entries(&changed))
}

fn top_heading(line: &str) -> Option<&str> {
	let name = line.trim().strip_prefix("==")?.strip_suffix("==")?;
	(!name.starts_with('=')).then(|| name.trim())
}

/// Названия — строки целиком из жирного текста; подробности под ними не берём.
fn entries(body: &str) -> Vec<String> {
	let text = expand(&drop_between(body, "<ref", "</ref>"));
	let mut seen = HashSet::new();
	text.lines()
		.filter_map(|line| {
			let line = line.trim().trim_end_matches([':', '.', ' ']);
			let inner = line.strip_prefix("'''")?.strip_suffix("'''")?;
			let plain = strip_tags(&inner.replace("'''", "").replace("''", ""));
			let plain = squash(&decode_entities(&plain));
			let plain = plain.trim_matches([':', '.', ' ']);
			let mut chars = plain.chars();
			let first = chars.next()?;
			// `level.dat` и команды пишутся как есть.
			let name: String = if first.is_ascii() {
				plain.to_owned()
			} else {
				first.to_uppercase().chain(chars).collect()
			};
			let key = name.to_lowercase();
			(name.chars().count() <= ITEM_CHARS
				&& !VAGUE.contains(&key.as_str())
				&& seen.insert(key))
			.then_some(name)
		})
		.collect()
}

/// Убирает куски от `open` до `close`; незакрытый (в том числе `<ref name="x" />`) — только сам тег.
fn drop_between(text: &str, open: &str, close: &str) -> String {
	let mut out = String::with_capacity(text.len());
	let mut rest = text;
	// Закрывающих дальше нет: второй раз до конца текста не ищем.
	let mut closed = true;
	while let Some(at) = rest.find(open) {
		out.push_str(&rest[..at]);
		rest = &rest[at..];
		let tag = rest.find('>').map_or(rest.len(), |i| i + 1);
		let single = open != "<!--" && rest[..tag].ends_with("/>");
		let end = (!single && closed)
			.then(|| rest.find(close).map(|i| i + close.len()))
			.flatten();
		closed &= single || end.is_some();
		rest = &rest[end.unwrap_or(tag)..];
	}
	out.push_str(rest);
	out
}

/// Глубже вложенные скобки — просто знаки: текст внутри копируется на каждом уровне.
const MAX_DEPTH: usize = 16;

/// Раскрывает ссылки и шаблоны (с вложенными) в простой текст.
fn expand(text: &str) -> String {
	let mut stack: Vec<(&str, String)> = vec![("", String::new())];
	let mut rest = text;
	while let Some(at) = rest.find(['{', '}', '[', ']']) {
		let push = |stack: &mut Vec<(&str, String)>, part: &str| {
			if let Some((_, top)) = stack.last_mut() {
				top.push_str(part);
			}
		};
		push(&mut stack, &rest[..at]);
		rest = &rest[at..];
		let closes = stack.last().map_or("", |(open, _)| match *open {
			"{{" => "}}",
			"[[" => "]]",
			_ => "",
		});
		let opens = ["{{", "[["].into_iter().find(|t| rest.starts_with(t));
		if let Some(open) = opens.filter(|_| stack.len() <= MAX_DEPTH) {
			stack.push((open, String::new()));
			rest = &rest[2..];
		} else if !closes.is_empty() && rest.starts_with(closes) {
			if let Some((open, inner)) = stack.pop() {
				let plain = if open == "[[" {
					link(&inner)
				} else {
					template(&inner)
				};
				push(&mut stack, &plain);
			}
			rest = &rest[2..];
		} else {
			push(&mut stack, &rest[..1]);
			rest = &rest[1..];
		}
	}
	let mut out: String = stack.into_iter().map(|(_, part)| part).collect();
	out.push_str(rest);
	out
}

fn link(inner: &str) -> String {
	let (target, label) = match inner.split_once('|') {
		Some((target, label)) => (target, label),
		None => (inner, inner),
	};
	let space = target
		.split_once(':')
		.map(|(space, _)| space.trim().to_lowercase());
	match space.as_deref() {
		Some("файл" | "file" | "изображение" | "image" | "категория" | "category") => {
			String::new()
		}
		_ => label.trim_start_matches(':').to_owned(),
	}
}

fn template(inner: &str) -> String {
	let mut parts = inner.split('|').map(str::trim);
	let name = parts.next().unwrap_or_default().to_lowercase();
	let value = parts.find(|p| !p.contains('=')).unwrap_or_default();
	match name.as_str() {
		"cmd" | "команда" | "command" if !value.is_empty() => {
			format!("/{}", value.trim_start_matches('/'))
		}
		"ссылка/биом"
		| "ссылка/блок"
		| "ссылка/предмет"
		| "ссылка/сущность"
		| "ссылка/структура" => value.to_owned(),
		_ => String::new(),
	}
}

#[cfg(test)]
pub mod tests {
	use super::*;

	/// Разметка того же вида, что на вики; тексты свои.
	pub const WIKITEXT: &str = "{{Карточка версии\n|название=Minecraft 26.4\n}}\n'''26.4''' — вступление.\n\n\
		== Нововведения ==\n{{Контейнер|заглавие=Из 26.4\n|Сосулька\n}}\n\
		=== Блоки ===\n'''[[Файл:Icicle.png|32px]] [[Сосулька]]'''\n* Растёт. '''Не название'''\n\
		[[Файл:Bed.png|32px]] '''[[Кровать (блок)|кровать]]'''<ref>{{mcnet|a|b}}</ref>\n\
		'''{{Анимация|A.png;B.png|32px|class=x}} Полка'''\n\
		=== Генерация мира ===\n'''{{Ссылка/Биом|Ледяные пещеры|масштаб=1.5}}'''\n|'''(~1.18 %)'''\n\
		=== Общее ===\n'''Общее'''\n'''[[Тег]]и'''\n'''[[Тег]]и'''\n'''{{cmd|effect}}'''\n'''level.dat'''\n\
		== Изменения ==\n<!-- '''Скрыто''' -->\n'''Кафедра''' и '''проигрыватель'''<ref name=\"x\" />\n* Мелочь\n\
		== Исправления ==\n{{Исправления|проект=MC|исправленов=26.4 Snapshot 1\n|;старый\n|8959|Одно\n|MC-313891|Другое\n|другиеошибки=2}}\n'''Другое'''\n* Третье\n\
		== Видео ==\n'''Не раздел'''\n";

	pub const TITLE: &str = "26.4 (Java Edition)";
	pub const INTRO: &str =
		"26.4, полный выпуск Deep Freeze, — это  игровой дроп.\n\nВторой абзац.";

	#[test]
	fn additions() {
		let first = |items: &[&str]| {
			let body: String = items.iter().map(|i| format!("'''{i}'''\n")).collect();
			look(&format!("== Нововведения ==\n{body}")).headline
		};
		assert_eq!(first(&["Сосулька", "Полка"]).as_deref(), Some("Сосулька"));
		assert_eq!(first(&["Copper Golem"]).as_deref(), Some("Copper Golem"));
		for vague in [
			"/effect",
			"level.dat",
			"Звуки",
			"World generation",
			"a",
			"minecraft_x",
		] {
			assert_eq!(first(&[vague, "Полка"]), None, "{vague}");
		}
		assert_eq!(first(&[]), None);
		let changed = look("== Изменения ==\n'''Полка'''\n");
		assert_eq!(changed, Look::default());
		assert!(look("== Изменения ==\n'''Мудак'''\n").rude);
	}

	#[test]
	fn hostile_wikitext_is_linear() {
		let started = std::time::Instant::now();
		for piece in [
			"<ref>",
			"<ref",
			"<!--",
			"<ref name=x />",
			"{{",
			"[[",
			"[[a|",
			"{{cmd|b",
		] {
			let body = piece.repeat(600_000 / piece.len());
			look(&format!("== Изменения ==\n{body}\n'''Название'''\n"));
		}
		let deep = 100_000;
		let nested = format!("{}{}", "[[".repeat(deep), "]]".repeat(deep));
		look(&format!("== Изменения ==\n'''{nested}'''\n"));
		assert!(started.elapsed().as_secs() < 10, "{:?}", started.elapsed());
		// Незакрытая сноска в начале не прячет остального.
		let (_, found) = lists("== Изменения ==\n<ref>\n'''Полка'''\n<ref>\n'''Кафедра'''\n");
		assert_eq!(found, ["Полка", "Кафедра"]);
		assert_eq!(expand("{{a|{{cmd|b}}}} [[в|г]]"), "/b г".replace("/b", ""));
	}

	#[test]
	fn titles() {
		let ru = |v| page_titles(Lang::Ru, v);
		assert_eq!(ru("26.4.1"), ["26.4.1 (Java Edition)"]);
		assert_eq!(ru("25w41a"), ["25w41a (Java Edition)"]);
		assert_eq!(
			ru("26.4.1-rc-4"),
			["26.4.1 Release Candidate 4 (Java Edition)"]
		);
		assert_eq!(
			page_titles(Lang::En, "26.4-snapshot-8"),
			["Java Edition 26.4 Snapshot 8"]
		);
		assert_eq!(
			page_titles(Lang::En, "1.18-pre5"),
			[
				"Java Edition 1.18 Pre-Release 5",
				"Java Edition 1.18 Pre-release 5"
			]
		);
		assert_eq!(
			page_url(Lang::Ru, TITLE).unwrap(),
			"https://ru.minecraft.wiki/w/26.4_(Java_Edition)"
		);
		assert_eq!(
			page_url(Lang::En, "Java Edition 26.4").unwrap(),
			"https://minecraft.wiki/w/Java_Edition_26.4"
		);
		let odd = page_url(Lang::Ru, "../../x?y#z").unwrap();
		assert!(odd.starts_with("https://ru.minecraft.wiki/w/"));
	}

	#[test]
	fn pages() {
		let page = |title: &str, extract: &str| {
			serde_json::json!({ "ns": 0, "title": title, "extract": extract, "revisions": [
				{ "revid": 5, "timestamp": "2026-12-10T13:06:34Z", "size": 100, "tags": ["mw-reverted"] }
			]})
		};
		let answer = serde_json::json!({ "query": {
			"redirects": [{ "from": "26.4 Snapshot 8 (Java Edition)", "to": TITLE }],
			"pages": [
				{ "ns": 0, "title": "26.4.1 (Java Edition)", "missing": true },
				page(TITLE, INTRO),
				page("1.18 Pre-release 5 (Java Edition)", "Предрелиз.")
			]
		}});
		let pages = parse_pages(&serde_json::to_vec(&answer).unwrap()).unwrap();
		let find = |v| pages.version(Lang::Ru, v);
		let page = find("26.4").unwrap();
		assert_eq!(
			page.intro,
			"26.4, полный выпуск Deep Freeze, — это игровой дроп.\nВторой абзац."
		);
		assert!(page.revision.reverted);
		assert_eq!(update_name(&page.intro).as_deref(), Some("Deep Freeze"));
		let en = "1.13, the release of the Update Aquatic, is a major update.";
		assert_eq!(update_name(en).as_deref(), Some("Update Aquatic"));
		assert_eq!(update_name("26.4.1 — это небольшое обновление."), None);
		assert!(find("26.4.1").is_none());
		assert!(find("26.4-snapshot-8").is_none(), "чужая статья");
		assert!(find("1.18-pre5").is_some());
		assert!(parse_pages(b"<html>check</html>").is_none());
		assert!(parse_pages(b"{\"error\":{\"code\":\"x\"}}").is_none());
	}

	#[test]
	fn old_revision_intro() {
		let html = "<div class=\"mw-parser-output\"><table><tr><td><p>Карточка</p></td></tr></table><style>p{}</style>\n\
			<p><b>26.4</b>&#160;— это <i><a href=\"/w/x\">Java\nEdition</a></i>.<sup class=\"reference\">[1]</sup> Всё.</p>\n<p><br /></p><p>Ещё</p></div>";
		let body = serde_json::json!({ "parse": { "title": "x", "text": html } });
		let intro = parse_intro(&serde_json::to_vec(&body).unwrap()).unwrap();
		assert_eq!(intro, "26.4 — это Java Edition. Всё.\nЕщё");
	}

	#[test]
	fn spoiled_intro() {
		let ok = |intro: &str| is_intro_of(TITLE, intro);
		assert!(ok(
			"26.4 — это обновление для Java Edition, выпущенное зимой."
		));
		assert!(ok(
			"Minecraft 26.4. Это обновление для Java Edition, вот оно."
		));
		assert!(!ok(
			"26.4.1 — это обновление для Java Edition, выпущенное зимой."
		));
		assert!(!ok("26.4 — это всё."));
		assert!(!ok(
			"Здесь был Вася и написал длинный текст ни о чём, просто так."
		));
		assert!(!ok(""));

		for bad in [
			"Вы все МУДАКИ",
			"какая-то хуйня",
			"What the fucking mod",
			"долбоёбы",
		] {
			assert!(is_rude(bad), "{bad}");
		}
		let game = "Сучковатое бревно, гондола, хулиган, скипидар, оглобля, рубля, употреблять, \
			колебание, требуха, чмокает, застрахуй, мандрагора, фиолетовый шалкер, Scunthorpe, shiitake mushroom, \
			fire retardant, cockatrice, assassin, bass, class, grass, Dickens, peacock, Nether wart, witch, shelf";
		assert!(!is_rude(game));
	}

	#[test]
	fn names() {
		let (added, changed) = lists(WIKITEXT);
		let want = [
			"Сосулька",
			"Кровать",
			"Полка",
			"Ледяные пещеры",
			"Теги",
			"/effect",
			"level.dat",
		];
		assert_eq!(added, want);
		assert_eq!(changed, ["Кафедра и проигрыватель"]);
		assert_eq!(lists("просто текст"), (vec![], vec![]));

		let en = "== Additions ==\n=== Blocks ===\n[[File:A.png|w]]''' Calcite block set'''\n'''{{animate|A.png|32px}} [[Copper bars]]'''\n\
			== Changes ==\n=== General ===\n'''General'''\n'''[[Head]]s''' \n\
			== Fixes ==\n'''Other'''\n";
		let (added, changed) = lists(en);
		assert_eq!(added, ["Calcite block set", "Copper bars"]);
		assert_eq!(changed, ["Heads"]);
	}

	#[test]
	fn links() {
		assert_eq!(
			page_url(Lang::Ru, "Весенний дроп (Java Edition)").unwrap(),
			"https://ru.minecraft.wiki/w/%D0%92%D0%B5%D1%81%D0%B5%D0%BD%D0%BD%D0%B8%D0%B9_%D0%B4%D1%80%D0%BE%D0%BF_(Java_Edition)"
		);
		for (lang, base) in [(Lang::Ru, RU), (Lang::En, EN)] {
			for title in ["//evil.example/a", "..", "a@b:80", "100% \"x\"?y#z"] {
				let url = page_url(lang, title).unwrap();
				assert!(url.starts_with(&format!("{base}/w")), "{url}");
				assert!(!url.contains([' ', '"', '?', '#']), "{url}");
			}
		}
		assert_eq!(
			all_versions_url(Lang::Ru).unwrap(),
			"https://ru.minecraft.wiki/w/%D0%98%D1%81%D1%82%D0%BE%D1%80%D0%B8%D1%8F_%D0%B2%D0%B5%D1%80%D1%81%D0%B8%D0%B9_Java_Edition"
		);
		assert_eq!(
			all_versions_url(Lang::En).unwrap(),
			"https://minecraft.wiki/w/Java_Edition_version_history"
		);
	}

	#[test]
	fn broken_markup() {
		assert_eq!(expand("a {{b|c [[d"), "a b|c d");
		assert_eq!(expand("}} ]] [x] {y}"), "}} ]] [x] {y}");
		assert_eq!(drop_between("a<ref>b", "<ref", "</ref>"), "ab");
		assert_eq!(drop_between("a<!-- b", "<!--", "-->"), "a");
	}
}
