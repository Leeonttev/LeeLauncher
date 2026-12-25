//! Вырезание личного из строк лога. Лучше вырезать лишнее, чем пропустить,
//! но версии, стеки и имена классов должны остаться читаемыми.

use std::net::Ipv6Addr;
use std::sync::LazyLock;

use regex::{Captures, Regex};

const NICK: &str = "<ник>";
const USER: &str = "<имя>";
const COMPUTER: &str = "<компьютер>";
const UUID: &str = "<uuid>";
const TOKEN: &str = "<токен>";
const EMAIL: &str = "<почта>";
const IP: &str = "<IP>";
const SERVER: &str = "<сервер>";
const MESSAGE: &str = "<сообщение>";

/// Имена, которые никого не называют, зато встречаются в логе как обычные слова.
const GENERIC: [&str; 27] = [
	"user",
	"users",
	"admin",
	"administrator",
	"guest",
	"home",
	"game",
	"games",
	"java",
	"minecraft",
	"root",
	"pc",
	"localhost",
	"mac",
	"macbook",
	"imac",
	"laptop",
	"desktop",
	"windows",
	"server",
	"client",
	"main",
	"fabric",
	"forge",
	"rcon",
	"stdout",
	"stderr",
];

/// Адреса служб: их недоступность — частая причина ошибок, и личного в них нет.
const SERVICES: [&str; 14] = [
	"mojang.com",
	"minecraft.net",
	"minecraftservices.com",
	"microsoft.com",
	"live.com",
	"xboxlive.com",
	"modrinth.com",
	"curseforge.com",
	"forgecdn.net",
	"fabricmc.net",
	"minecraftforge.net",
	"neoforged.net",
	"quiltmc.org",
	"github.com",
];

macro_rules! pattern {
	($name:ident, $text:expr) => {
		static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($text).expect("шаблон верен"));
	};
}

/// Начало строки, которую пишет сервер одиночной игры: `[12:00:00] [Server thread/INFO]: `,
/// у Forge между ними ещё дата и имя класса.
macro_rules! server_line {
	($rest:literal) => {
		concat!(
			r"(?s)^((?:\[[^\]\n]*\]\s*)*\[(?:Server thread|Async Chat Thread[^\]/]*)/INFO\](?:\s*\[[^\]\n]*\])?:\s+)",
			$rest
		)
	};
}

pattern!(COLOR, r"\x1b\[[0-9;?]*[A-Za-z]|§[0-9A-Za-z]");
pattern!(CHAT, r"(?is)\[CHAT\].*");
pattern!(
	SERVER_CHAT,
	server_line!(
		r"(?:(?:\[[^\]\n]{1,64}\]|->)\s+)*(?:<([^>\n]{1,64})>\s|\*\s[A-Za-z0-9_]{2,16}\s).*$"
	)
);
pattern!(
	SERVER_SAY,
	server_line!(r"(?:\[Not Secure\]\s+)?\[([^\]\n]{2,32})\]\s.*$")
);
pattern!(COMMAND, r"(?is)( issued server command: ).*");
pattern!(HEAD, r"^\[[^\]\n]*\d\d:\d\d:\d\d[^\]\n]*\]\s*\[");
pattern!(
	TECHNICAL,
	r"^(?:\s+at |\s*\.\.\. \d+ (?:more|common)|Caused by: |Exception in thread|-{2,} |#|(?:[a-z][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error|Throwable)\b)"
);

pattern!(URL_LOGIN, r"://[^/\s@]+@");
pattern!(
	FLAG,
	r#"(?i)(--(?:auth_)?(?:accessToken|access_token|session|token|password|xuid|clientId)[\s,=:"']+)[^\s,"'\]]+"#
);
pattern!(USERNAME_FLAG, r#"(?i)(--username[\s,=:"']+)([^\s,"'\]]+)"#);
pattern!(
	HEADER,
	r#"(?i)(\b(?:(?:set-)?cookie2?|(?:proxy-)?authorization)\\?["']?\s*[:=]\s*)[^\r\n]*"#
);
pattern!(
	SECRET,
	r#"(?i)((?:token|password|passwd|pwd|passphrase|secret|(?:api|private|access)[_-]?key|session[_ -]?id|xuid)\\?["']?\s*[:=]\s*|\bsession(?:\\?["']\s*[:=]|\s*=)\s*)(\\["'][^\\\n]*(?:\\["'])?|"(?:[^"\\\n]|\\.)*"?|'[^'\n]*'?|(?:Bearer\s+|Basic\s+)?[^\s"',;&}\]\\]+)"#
);
pattern!(
	SPOKEN,
	r"(?i)(\b(?:token|password|secret|pwd)\s+)([A-Za-z0-9_~+/=-]{8,})"
);
pattern!(SESSION, r"(?i)(session id is )\S+");
pattern!(
	QUERY,
	r#"(?i)([?&](?:code|key|sig|signature|state|auth)=)[^\s&"']+"#
);
pattern!(BEARER, r"(?i)(\bbearer\s+)[A-Za-z0-9+/=._~-]{3,}");
pattern!(WEBHOOK, r"(?i)(/webhooks/\d+/)[A-Za-z0-9_-]+");
pattern!(XBOX, r#"(?i)XBL3\.0\s+x=[^\s"',]+"#);
pattern!(JWT, r"eyJ[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]*)*");
pattern!(
	MICROSOFT,
	r#"\bM\.[A-Z]\d+_(?:[A-Z0-9]{2,5}\.[^\s"'&,]+|[^\s"'&,]{20,})"#
);
pattern!(
	PREFIXED,
	r"\b(?:(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})"
);
pattern!(BLOB, r"[A-Za-z0-9+/=_-]{80,}");
pattern!(MAIL, r"[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}");
pattern!(
	UUIDS,
	r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}|\[I;\s*-?\d+(?:,\s*-?\d+){3}\]|[0-9A-Fa-f]{32,}"
);
pattern!(IPV4, r"\d{1,3}(?:\.\d{1,3}){3}");
// После таких слов четыре числа — версия: `Java 25.0.1.8`, `freetype-mojang-2.15.0.1`.
pattern!(
	VERSION,
	r#"(?i)(?:\b(?:java|jdk|jre|version|driver)\b[\s:="'/]*|[A-Za-z0-9]-)$"#
);
pattern!(IPV4_DASHED, r"\d{1,3}(?:-\d{1,3}){3}");
pattern!(IPV6, r"[0-9A-Fa-f:]{3,}");
pattern!(
	MAC,
	r"[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}|[0-9A-Fa-f]{4}(?:\.[0-9A-Fa-f]{4}){2}"
);
pattern!(
	UNC,
	r#"(^|[\s"'=(\[,])(\\{2,4}|\\{2,4}\?\\{1,2}UNC\\{1,2})[\p{L}\p{N}_][\p{L}\p{N}._-]{0,62}(\\)"#
);
pattern!(
	CONNECT,
	r"(?i)(\b(?:(?:re)?connect(?:ing|ed|ion)?|ping(?:ing)?|disconnected|transferring)(?: to| from)? (?:(?:the )?server (?:at )?)?)([\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)(\.?(?::|, )\d{1,5}\b)?"
);
pattern!(
	NICKS,
	concat!(
		r#"(?i)setting user:\s*(\S+)"#,
		r#"|--username[\s,=:"']+([^\s,"'\]]+)"#,
		r"|uuid of player (\S+) is",
		r"|([A-Za-z0-9_]{2,16})\[[^\]]*\] logged in",
		r"|([A-Za-z0-9_]{2,16})(?: \([^)]*\))? (?:joined the game|left the game|lost connection|присоединил(?:ся|ась) к игре|покинула? игру|issued server command)",
		r"|([A-Za-z0-9_]{2,16}) \(formerly known as ([A-Za-z0-9_]{2,16})",
		r"|\bid=[^,\]]*,\s*name=([A-Za-z0-9_]{2,16})",
		r"|\[Server thread/INFO\](?:\s*\[[^\]]*\])?:\s+(?:\[[^\]\n:]{1,64}\]\s+)*(?:<|\[)([A-Za-z0-9_]{2,16})(?:>|: )",
	)
);

/// Что известно о человеке заранее.
#[derive(Default)]
pub struct Known {
	pub nicks: Vec<String>,
	pub users: Vec<String>,
	pub computers: Vec<String>,
	pub servers: Vec<String>,
}

impl Known {
	/// Имя пользователя и компьютера из системы.
	pub fn system() -> Self {
		let mut users: Vec<String> = ["USERNAME", "USER", "LOGNAME"]
			.iter()
			.filter_map(std::env::var_os)
			.map(|v| v.to_string_lossy().into_owned())
			.collect();
		if let Some(home) = dirs::home_dir()
			&& let Some(name) = home.file_name()
		{
			users.push(name.to_string_lossy().into_owned());
		}
		Self {
			users,
			computers: computer_names(),
			..Self::default()
		}
	}

	/// Запоминает ники и адреса серверов из этой строки: дальше они встретятся и сами по себе.
	pub fn learn(&mut self, line: &str) {
		let line = COLOR.replace_all(line, "");
		for found in NICKS.captures_iter(&line) {
			self.nicks.extend(
				found
					.iter()
					.skip(1)
					.flatten()
					.map(|m| m.as_str().trim_matches(['.', ',', '"', '\'']))
					.filter(|n| !GENERIC.contains(&n.to_lowercase().as_str()) && *n != "init")
					.map(str::to_owned),
			);
		}
		if CHAT.is_match(&line) {
			return;
		}
		for found in CONNECT.captures_iter(&line) {
			let host = &found[2];
			if host.contains('.') && is_server(host, found.get(3).is_some()) {
				self.servers.push(host.to_owned());
			}
		}
	}
}

/// Имя сети и имена, которые macOS хранит отдельно от него.
fn computer_names() -> Vec<String> {
	let mut names = host_names();
	#[cfg(target_os = "macos")]
	for key in ["ComputerName", "LocalHostName"] {
		if let Ok(out) = std::process::Command::new("/usr/sbin/scutil")
			.args(["--get", key])
			.output()
		{
			names.push(String::from_utf8_lossy(&out.stdout).into_owned());
		}
	}
	let short: Vec<String> = names
		.iter()
		.filter_map(|n| n.split_once('.'))
		.map(|(first, _)| first.to_owned())
		.collect();
	names.extend(short);
	names
}

#[cfg(windows)]
fn host_names() -> Vec<String> {
	use windows_sys::Win32::System::SystemInformation::{
		ComputerNameNetBIOS, ComputerNamePhysicalDnsHostname, GetComputerNameExW,
	};

	[ComputerNameNetBIOS, ComputerNamePhysicalDnsHostname]
		.into_iter()
		.filter_map(|kind| {
			let mut buf = [0u16; 256];
			let mut len = buf.len() as u32;
			// SAFETY: буфер и его длина в символах живут до конца вызова.
			let ok = unsafe { GetComputerNameExW(kind, buf.as_mut_ptr(), &mut len) };
			(ok != 0).then(|| String::from_utf16_lossy(&buf[..(len as usize).min(buf.len())]))
		})
		.collect()
}

#[cfg(unix)]
fn host_names() -> Vec<String> {
	let mut buf = [0u8; 256];
	// SAFETY: последний байт оставлен под ноль, длина передана верно.
	let failed = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len() - 1) };
	let len = buf.iter().position(|b| *b == 0).unwrap_or(0);
	if failed != 0 {
		return Vec::new();
	}
	vec![String::from_utf8_lossy(&buf[..len]).into_owned()]
}

/// Сервер игры, а не слово («to realms»), класс («to com.foo.Bar») или известная служба.
fn is_server(host: &str, port: bool) -> bool {
	let host = host.trim_end_matches('.');
	let lower = host.to_lowercase();
	let service = SERVICES
		.iter()
		.any(|s| lower == *s || lower.strip_suffix(s).is_some_and(|h| h.ends_with('.')));
	let class = host
		.rsplit('.')
		.next()
		.is_some_and(|l| l.starts_with(char::is_uppercase) && l.contains(char::is_lowercase));
	let numeric = host.chars().all(|c| c.is_ascii_digit() || c == '.');
	lower != "localhost" && !service && !class && !numeric && (port || host.contains('.'))
}

/// Строка чата: сообщение может продолжиться на следующих строках.
pub fn is_chat(line: &str) -> bool {
	CHAT.is_match(line) || SERVER_CHAT.is_match(line)
}

/// Строка точно не продолжение чата: у неё своё время или это вывод о сбое.
pub fn starts_entry(line: &str) -> bool {
	HEAD.is_match(line) || TECHNICAL.is_match(line)
}

pub struct Redactor {
	home: Regex,
	nicks: Vec<String>,
	names: Vec<(Regex, &'static str)>,
}

impl Redactor {
	pub fn new(known: Known) -> Result<Self, regex::Error> {
		let users = clean(known.users, 2);
		// Имя с пробелом в конце строки без подсказки не отличить от следующего слова.
		let exact = alternatives(&users)
			.map(|n| format!("{n}|"))
			.unwrap_or_default();
		let sep = r"(?:[\\/]|%(?:25)?(?:5C|2F))";
		let home = Regex::new(&format!(
			r#"(?i)({sep}(?:users|home|volumes|documents(?: |%20)and(?: |%20)settings){sep}+)(?:[^\\/"<>|:;\r\n\t]{{1,200}}?({sep})|(?:{exact}[^\\/\s"'<>|:;,)\]]+))"#
		))?;
		let nicks = clean(known.nicks, 2);
		let mut names = Vec::new();
		for (list, tail, mark) in [
			(clean(known.servers, 4), "", SERVER),
			(nicks.clone(), "", NICK),
			(users, "", USER),
			(clean(known.computers, 3), r"(?:\.local)?", COMPUTER),
		] {
			let list: Vec<String> = list
				.into_iter()
				.filter(|n| mark == NICK || !GENERIC.contains(&n.to_lowercase().as_str()))
				.filter(|n| mark == NICK || !n.chars().all(|c| c.is_ascii_digit()))
				.collect();
			if let Some(any) = alternatives(&list) {
				names.push((Regex::new(&format!("(?i){any}{tail}"))?, mark));
			}
		}
		Ok(Self { home, nicks, names })
	}

	pub fn line(&self, line: &str) -> String {
		// Коды цвета могут разрезать токен или ник надвое.
		let text = COLOR.replace_all(line, "");
		let text: String = text
			.chars()
			.filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
			.collect();
		let mut text = self.chat(&text);
		let mut put = |re: &Regex, with: &str| {
			if let std::borrow::Cow::Owned(new) = re.replace_all(&text, with) {
				text = new;
			}
		};
		put(&URL_LOGIN, &format!("://{TOKEN}@"));
		put(&USERNAME_FLAG, &format!("${{1}}{NICK}"));
		put(&HEADER, &format!("${{1}}{TOKEN}"));
		for re in [&XBOX, &JWT, &MICROSOFT, &PREFIXED] {
			put(re, TOKEN);
		}
		for re in [&FLAG, &SESSION, &QUERY, &BEARER, &WEBHOOK] {
			put(re, &format!("${{1}}{TOKEN}"));
		}
		let text = SECRET.replace_all(&text, |c: &Captures| {
			let value = &c[2];
			let quote = ["\\\"", "\\'", "\"", "'"]
				.into_iter()
				.find(|q| value.starts_with(q))
				.unwrap_or_default();
			format!("{}{quote}{TOKEN}{quote}", &c[1])
		});
		let text = SPOKEN.replace_all(&text, |c: &Captures| {
			let value = &c[2];
			let has = |f: fn(&u8) -> bool| value.bytes().any(|b| f(&b));
			if has(u8::is_ascii_digit) && has(u8::is_ascii_alphabetic) {
				format!("{}{TOKEN}", &c[1])
			} else {
				c[0].to_owned()
			}
		});
		let text = self
			.home
			.replace_all(&text, format!("${{1}}{USER}${{2}}").as_str());
		let text = UNC.replace_all(&text, format!("${{1}}${{2}}{COMPUTER}${{3}}").as_str());
		let text = CONNECT.replace_all(&text, |c: &Captures| {
			let port = c.get(3).map_or("", |m| m.as_str());
			if is_server(&c[2], !port.is_empty()) {
				format!("{}{SERVER}{port}", &c[1])
			} else {
				c[0].to_owned()
			}
		});
		let text = mail(&text);
		let text = BLOB.replace_all(&text, |c: &Captures| {
			let blob = &c[0];
			let has = |f: fn(&u8) -> bool| blob.bytes().any(|b| f(&b));
			if has(u8::is_ascii_uppercase) && has(u8::is_ascii_lowercase) && has(u8::is_ascii_digit)
			{
				TOKEN.to_owned()
			} else {
				blob.to_owned()
			}
		});
		// 40 и больше шестнадцатеричных цифр подряд — хеш файла.
		let text = replace(&UUIDS, &text, |_, found, _| {
			(found.contains(['-', '[']) || found.len() < 40).then(|| UUID.to_owned())
		});
		let text = ipv4(&text);
		let text = ipv6(&text);
		let mut text = replace(&MAC, &text, |before, found, after| {
			let dotted = found.contains('.');
			let part = alnum(before.chars().next_back())
				|| alnum(after.chars().next())
				|| (dotted && (before.ends_with('.') || !found.contains(char::is_alphabetic)));
			(!part).then(|| IP.to_owned())
		});
		for (re, mark) in &self.names {
			text = whole(re, &text, mark);
		}
		text
	}

	fn chat(&self, text: &str) -> String {
		let text = CHAT.replace(text, format!("[CHAT] {MESSAGE}").as_str());
		let text = COMMAND.replace(&text, "${1}<команда>");
		let message = |c: &Captures| format!("{}{MESSAGE}", &c[1]);
		let text = SERVER_CHAT.replace(&text, |c: &Captures| {
			// `<init>` — конструктор, а не игрок.
			if matches!(c.get(2).map(|m| m.as_str()), Some("init" | "clinit")) {
				c[0].to_owned()
			} else {
				message(c)
			}
		});
		// `[Bob] текст` от `/say` не отличить от `[Мод] текст`, пока не знаешь ников.
		let text = SERVER_SAY.replace(&text, |c: &Captures| {
			if self.nicks.iter().any(|n| n.eq_ignore_ascii_case(&c[2])) {
				message(c)
			} else {
				c[0].to_owned()
			}
		});
		text.into_owned()
	}
}

/// Без пустых, коротких и повторов; длинные впереди, чтобы короткое имя не съело начало длинного.
fn clean(names: Vec<String>, min: usize) -> Vec<String> {
	let mut names: Vec<String> = names
		.into_iter()
		.map(|n| n.trim().to_owned())
		.filter(|n| n.chars().count() >= min)
		.collect();
	names.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
	names.dedup();
	names
}

fn alternatives(names: &[String]) -> Option<String> {
	if names.is_empty() {
		return None;
	}
	let list: Vec<String> = names.iter().map(|n| regex::escape(n)).collect();
	Some(format!("(?:{})", list.join("|")))
}

fn alnum(c: Option<char>) -> bool {
	c.is_some_and(char::is_alphanumeric)
}

/// Заменяет только отдельные слова: соседние буквы и цифры значат, что это часть другого слова.
fn whole(re: &Regex, text: &str, mark: &str) -> String {
	replace(re, text, |before, _, after| {
		(!alnum(before.chars().next_back()) && !alnum(after.chars().next()))
			.then(|| mark.to_owned())
	})
}

fn replace(re: &Regex, text: &str, with: impl Fn(&str, &str, &str) -> Option<String>) -> String {
	let mut out = String::with_capacity(text.len());
	let mut end = 0;
	for m in re.find_iter(text) {
		if let Some(new) = with(&text[..m.start()], m.as_str(), &text[m.end()..]) {
			out.push_str(&text[end..m.start()]);
			out.push_str(&new);
			end = m.end();
		}
	}
	out.push_str(&text[end..]);
	out
}

fn mail(text: &str) -> String {
	replace(&MAIL, text, |_, found, _| {
		// Модуль Java с версией: `io.netty.common@4.2.7.Final`.
		let labels: Vec<&str> = found
			.rsplit('@')
			.next()
			.unwrap_or_default()
			.split('.')
			.collect();
		let version = labels.len() > 2
			&& labels[..labels.len() - 1]
				.iter()
				.all(|l| l.bytes().all(|b| b.is_ascii_digit()));
		(!version).then(|| EMAIL.to_owned())
	})
}

fn ipv4(text: &str) -> String {
	let digits = |s: &str| s.bytes().take_while(u8::is_ascii_digit).count();
	let octets = |s: &str, by: char| s.split(by).all(|p| p.parse::<u8>().is_ok());
	let text = replace(&IPV4, text, |before, found, after| {
		// `203.0.113.7.25565` — адрес с портом, `1.2.3.4.5` — версия.
		let port = after.strip_prefix('.').is_some_and(|a| {
			let n = digits(a);
			a[..n].parse::<u16>().is_ok_and(|p| p >= 1000)
				&& !a[n..].starts_with(|c: char| c == '.' || c.is_alphanumeric())
		});
		let longer = after.strip_prefix('.').is_some_and(|a| digits(a) > 0) && !port;
		let part_of_number = alnum(before.chars().next_back())
			|| before
				.strip_suffix('.')
				.is_some_and(|b| b.ends_with(|c: char| c.is_ascii_digit()))
			|| alnum(after.chars().next())
			|| longer;
		let version = [".jar", ".zip", "+"].iter().any(|e| after.starts_with(e))
			|| (VERSION.is_match(before) && !before.ends_with("ip-"));
		let own = matches!(found, "127.0.0.1" | "0.0.0.0");
		(octets(found, '.') && !own && !version && !part_of_number).then(|| IP.to_owned())
	});
	replace(&IPV4_DASHED, &text, |before, found, after| {
		let part = alnum(before.chars().next_back())
			|| alnum(after.chars().next())
			|| after.strip_prefix('-').is_some_and(|a| digits(a) > 0);
		let file = [".jar", ".zip"].iter().any(|e| after.starts_with(e));
		let host = after
			.strip_prefix('.')
			.is_some_and(|a| a.starts_with(char::is_alphabetic));
		// Без имени узла рядом отличить от версии или даты можно только по большому числу.
		let large = found
			.split('-')
			.any(|p| p.parse::<u8>().is_ok_and(|n| n >= 100));
		(octets(found, '-') && !part && !file && (host || large)).then(|| IP.to_owned())
	})
}

fn ipv6(text: &str) -> String {
	replace(&IPV6, text, |before, found, after| {
		let single_start = found.starts_with(':') && !found.starts_with("::");
		let single_end = found.ends_with(':') && !found.ends_with("::");
		if (!single_start && alnum(before.chars().next_back()))
			|| (!single_end && alnum(after.chars().next()))
		{
			return None;
		}
		let start = usize::from(single_start);
		let end = found.len() - usize::from(single_end);
		let body = found.get(start..end)?;
		if body == "::" || body == "::1" || !body.contains(|c: char| c.is_ascii_hexdigit()) {
			return None;
		}
		// Порт после адреса без скобок: `fe80::1:25565`.
		let address = body.parse::<Ipv6Addr>().is_ok()
			|| body.matches(':').count() >= 7
			|| (body.contains("::")
				&& body
					.rsplit_once(':')
					.is_some_and(|(a, _)| a.parse::<Ipv6Addr>().is_ok()));
		address.then(|| format!("{}{IP}{}", &found[..start], &found[end..]))
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn redactor() -> Redactor {
		Redactor::new(Known {
			nicks: vec!["Nightfox_42".into(), "Fox".into()],
			users: vec!["Иван Петров".into(), "ivan.p".into(), "User".into()],
			computers: vec![
				"DESKTOP-AB12CD3".into(),
				"Ivans-MacBook".into(),
				"192".into(),
			],
			servers: Vec::new(),
		})
		.unwrap()
	}

	fn check(cases: &[(&str, &str)]) {
		let r = redactor();
		for (from, to) in cases {
			assert_eq!(r.line(from), *to, "{from}");
		}
	}

	fn same(lines: &[&str]) {
		let r = redactor();
		for line in lines {
			assert_eq!(r.line(line), *line);
		}
	}

	#[test]
	fn user_folders() {
		check(&[
			(
				r"Java: C:\Users\Someone Else\AppData\java.exe",
				r"Java: C:\Users\<имя>\AppData\java.exe",
			),
			(
				r#""C:\\Users\\someone\\mods""#,
				r#""C:\\Users\\<имя>\\mods""#,
			),
			(
				"file:///c:/users/%D0%98%D0%B2/x.jar",
				"file:///c:/users/<имя>/x.jar",
			),
			(
				"at /Users/some.one/Library/Application Support",
				"at /Users/<имя>/Library/Application Support",
			),
			(
				"-cp /Users/some/a.jar:/Users/some/b.jar",
				"-cp /Users/<имя>/a.jar:/Users/<имя>/b.jar",
			),
			("home=/home/someone", "home=/home/<имя>"),
			(
				r"user.home=C:\Users\Иван Петров",
				r"user.home=C:\Users\<имя>",
			),
			(r"C:\Users\someone and more", r"C:\Users\<имя> and more"),
			(r"C:\Users\O'Neil\x", r"C:\Users\<имя>\x"),
			(
				r"C:\Documents and Settings\Some One\x",
				r"C:\Documents and Settings\<имя>\x",
			),
			(
				"C%3A%5CUsers%5Csomeone%5CAppData",
				"C%3A%5CUsers%5C<имя>%5CAppData",
			),
			("u=C%3A%5CUsers%5Csomeone", "u=C%3A%5CUsers%5C<имя>"),
			(
				"file%3a%2f%2f%2fUsers%2fSome%20One%2fmods",
				"file%3a%2f%2f%2fUsers%2f<имя>%2fmods",
			),
			("/Volumes/Some Disk/x", "/Volumes/<имя>/x"),
			(r"D:\Иван Петров\Games", r"D:\<имя>\Games"),
			(r"\\?\C:\Users\Some One\x", r"\\?\C:\Users\<имя>\x"),
			("Setting user agent", "Setting user agent"),
		]);
	}

	#[test]
	fn computers() {
		check(&[
			(
				"Owner: IVAN.P on desktop-ab12cd3",
				"Owner: <имя> on <компьютер>",
			),
			(
				"UnknownHostException: Ivans-MacBook.local: x",
				"UnknownHostException: <компьютер>: x",
			),
			(r"\\SOMEPC\share\mods", r"\\<компьютер>\share\mods"),
			(r#""\\\\some-pc.lan\\share""#, r#""\\\\<компьютер>\\share""#),
			(r"\\?\UNC\somepc\share", r"\\?\UNC\<компьютер>\share"),
			("192 mods, C:\\\\Games\\\\x", "192 mods, C:\\\\Games\\\\x"),
		]);
		let names = computer_names();
		assert!(names.iter().any(|n| !n.trim().is_empty()));
		for name in names.iter().filter(|n| n.contains('.')) {
			let first = name.split('.').next().unwrap();
			assert!(names.iter().any(|n| n == first));
		}
	}

	#[test]
	fn tokens() {
		let blob = format!("{}aB3", "Q".repeat(90));
		check(&[
			(
				"args [--username, Bob, --accessToken, abc.def, --version, 1.21]",
				"args [--username, <ник>, --accessToken, <токен>, --version, 1.21]",
			),
			("--accessToken abc --x 1", "--accessToken <токен> --x 1"),
			(
				r#"{"access_token":"abc","n":1}"#,
				r#"{"access_token":"<токен>","n":1}"#,
			),
			(
				r#"{\"token\":\"abc\",\"n\":1}"#,
				r#"{\"token\":\"<токен>\",\"n\":1}"#,
			),
			(r#"{"session":"ab cd"}"#, r#"{"session":"<токен>"}"#),
			("accessToken=abc123, x", "accessToken=<токен>, x"),
			("sent bearer abcdefgh12", "sent bearer <токен>"),
			("Session ID is token:abc:def", "Session ID is <токен>"),
			("x eyJhbGciOi.eyJzdWIiOiIx.abc-_ y", "x <токен> y"),
			("XBL3.0 x=123;abc end", "<токен> end"),
			("token: XBL3.0 x=123;abc", "token: <токен>"),
			(
				"GET https://a.b/c?code=M.R3&x=1",
				"GET https://a.b/c?code=<токен>&x=1",
			),
			("OAuth code=M.C507_BAY.2.U.abc", "OAuth code=<токен>"),
			("https://me:pass@host.net/x", "https://<токен>@host.net/x"),
			(
				"https://a.b/api/webhooks/12345/AbC-d_1?x=1",
				"https://a.b/api/webhooks/12345/<токен>?x=1",
			),
			(&blob, "<токен>"),
			("password=qwerty pwd=qwerty", "password=<токен> pwd=<токен>"),
			(
				r#"password: "my \"long\" phrase", next"#,
				r#"password: "<токен>", next"#,
			),
			("secret='a b c' next", "secret='<токен>' next"),
			("password: \"never closed", "password: \"<токен>\""),
			("got token abc123def456 ok", "got token <токен> ok"),
			("key sk-proj-abcdefghijklmnopqrstuvwxyz0123", "key <токен>"),
		]);
	}

	#[test]
	fn headers_to_the_end_of_line() {
		check(&[
			("Cookie: SID=abc; HSID=zzz\nnext", "Cookie: <токен>\nnext"),
			("Set-Cookie: session=abc; Path=/", "Set-Cookie: <токен>"),
			(
				"Authorization: Digest username=\"bob\", response=\"abc\"",
				"Authorization: <токен>",
			),
			(
				"authorization=XBL3.0 x=1;eyJabc.def",
				"authorization=<токен>",
			),
		]);
	}

	#[test]
	fn mail_and_ids() {
		check(&[
			("from some.one+x@mail.example.com!", "from <почта>!"),
			("иван@почта.рф", "<почта>"),
			("to me@163.com", "to <почта>"),
			(
				"id 069a79f4-44e9-4726-a5be-fca90e38aaf5, 069a79f444e94726a5befca90e38aaf5",
				"id <uuid>, <uuid>",
			),
			(
				"player069a79f444e94726a5befca90e38aaf5.dat id069a79f4-44e9-4726-a5be-fca90e38aaf5x",
				"player<uuid>.dat id<uuid>x",
			),
			(
				"UUID:[I; 110787060, 1156138790, -1514210135, 238594805]",
				"UUID:<uuid>",
			),
		]);
	}

	#[test]
	fn addresses() {
		check(&[
			("to /203.0.113.7:25565.", "to /<IP>:25565."),
			("at 203.0.113.7. ip-203.0.113.7", "at <IP>. ip-<IP>"),
			("at 203.0.113.7.25565", "at <IP>.25565"),
			("203-0-113-7.dyn.example.net", "<IP>.dyn.example.net"),
			("ip-10-0-0-5.internal 203-0-113-7", "ip-<IP>.internal <IP>"),
			("[2001:db8::7]:25565", "[<IP>]:25565"),
			("/2001:db8:0:0:0:0:0:7:25565", "/<IP>"),
			(
				"/2001:db8::7%3:25565 ::ffff:203.0.113.7",
				"/<IP>%3:25565 <IP>:<IP>",
			),
			("ip:fe80::1:25565 x", "ip:<IP> x"),
			(
				"mac 0a:1b:2c:3d:4e:5f AA-BB-CC-DD-EE-FF aabb.ccdd.ee0f",
				"mac <IP> <IP> <IP>",
			),
		]);
	}

	#[test]
	fn servers() {
		check(&[
			(
				"Connecting to play.example.com, 25565",
				"Connecting to <сервер>, 25565",
			),
			(
				"[PlasmoVoice] Connecting to play.example.com.:32566",
				"[PlasmoVoice] Connecting to <сервер>.:32566",
			),
			(
				"Connecting to myserver, 25565",
				"Connecting to <сервер>, 25565",
			),
			(
				"Connecting to server at play.example.com",
				"Connecting to server at <сервер>",
			),
			(
				"Failed to connect to play.example.com/203.0.113.7:25565",
				"Failed to connect to <сервер>/<IP>:25565",
			),
			(
				"Connection to play.example.com:25565 refused",
				"Connection to <сервер>:25565 refused",
			),
			("Pinging play.example.com", "Pinging <сервер>"),
		]);
		same(&[
			"Couldn't connect to server",
			"Couldn't connect to realms",
			"Connecting to localhost, 25565",
			"Failed to connect to api.modrinth.com:443",
			"Lost connection to net.minecraft.server.Main",
			"Got an error connecting to https://api.minecraftservices.com/friends",
		]);

		let mut known = Known::default();
		known.learn("Connecting to play.example.com, 25565");
		known.learn("Failed to connect to api.mojang.com:443");
		let r = Redactor::new(known).unwrap();
		assert_eq!(
			r.line("UnknownHostException: play.example.com, api.mojang.com"),
			"UnknownHostException: <сервер>, api.mojang.com"
		);
	}

	#[test]
	fn chat() {
		let head = "[12:00:00] [Server thread/INFO]: ";
		let forge = "[26Dec2026 12:00:00.123] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: ";
		let r = redactor();
		for head in [head, forge] {
			for body in [
				"<Bob> my secret",
				"[Not Secure] <Bob> my secret\nline two",
				"[Red Team] <Bob> my secret",
				"* Bob waves",
				"[Not Secure] [Fox] said this",
				"[fox] said this",
			] {
				let line = format!("{head}{body}");
				assert_eq!(r.line(&line), format!("{head}<сообщение>"), "{line}");
			}
			assert!(is_chat(&format!("{head}[Not Secure] <Bob> x")));
			assert_eq!(
				r.line(&format!("{head}Fox issued server command: /login qwerty")),
				format!("{head}<ник> issued server command: <команда>")
			);
		}
		assert_eq!(
			r.line("[12:00:00] [Render thread/INFO]: [System] [CHAT] <Bob> a\nb"),
			"[12:00:00] [Render thread/INFO]: [System] [CHAT] <сообщение>"
		);
		same(&[
			"[12:00:00] [Server thread/INFO]: [ShulkerBoxTooltip] Loaded 3 plugins",
			"[12:00:00] [Server thread/INFO]: <init> was not found",
			"[12:00:00] [Server thread/INFO]: Preparing spawn area: 95%",
			"[12:00:00] [main/INFO]: <Config> loaded",
		]);
	}

	#[test]
	fn nicks() {
		check(&[
			(
				"Loaded nightfox_42's skin, fox; Firefox",
				"Loaded <ник>'s skin, <ник>; Firefox",
			),
			("Night\u{1b}[31mfox_42 §aFox", "<ник> <ник>"),
		]);

		let mut known = Known::default();
		for line in [
			"Setting user: Dave_1",
			"UUID of player Eve22 is x",
			"Mallory[/10.0.0.1:5] logged in with entity id 1",
			"Trent (/10.0.0.1:5) lost connection: x",
			"Peggy присоединилась к игре",
			"[12:00:00] [Server thread/INFO]: [Victor: Set own game mode to Creative]",
			"[12:00:00] [Server thread/INFO]: [Not Secure] <Walter> hi",
			"GameProfile[id=1-2, name=Oscar, properties={}]",
			"[12:00:00] [Server thread/INFO]: [Server: Saved the game]",
		] {
			known.learn(line);
		}
		let r = Redactor::new(known).unwrap();
		assert_eq!(
			r.line("Dave_1 eve22 Mallory Trent Peggy Victor Walter Oscar Steve Server"),
			format!("{}Steve Server", "<ник> ".repeat(8))
		);
	}

	#[test]
	fn keeps_ordinary_lines() {
		same(&[
			"[12:34:56] [Render thread/ERROR]: java.lang.NullPointerException: Cannot invoke \"net.minecraft.class_310.method_1551()\" because \"this.session\" is null",
			"\tat net.fabricmc.loader.impl.launch.knot.Knot.main(Knot.java:23) ~[fabric-loader-0.16.14.jar:?]",
			"\tat TRANSFORMER/minecraft@1.20.1/net.minecraft.client.Minecraft.<init>(Minecraft.java:458) ~[client-1.20.1-20230612.114412-srg.jar%23187!/:?] {re:classloading,pl:mixin:A}",
			"\tat MC-BOOTSTRAP/cpw.mods.securejarhandler@2.1.10/cpw.mods.cl.ModuleClassLoader.loadClass(ModuleClassLoader.java:135)",
			"\tat java.base/jdk.internal.reflect.DirectMethodHandleAccessor.invoke(DirectMethodHandleAccessor.java:103)",
			"\tat io.netty.common@4.2.7.Final/io.netty.util.internal.ThreadExecutorMap$2.run(ThreadExecutorMap.java:74)",
			"Loading 57 mods: sodium 0.6.13+mc1.21.1, iris 1.8.8, forge 47.4.0",
			"- fabric-api 0.116.7+1.21.1 (fabric-api@0.92.0), mod-1.2.3.4.jar, a-1-21-1-4.jar, x 1.2.3.4.5, java 25.0.1.8+2",
			"fabric Some(\"0.20.1\"), Java 25.0.1.8 (x), java.version=21.0.5.11, lwjgl-freetype-3.4.3-mojang-2.15.0.1-natives",
			"[12:34:56] 127.0.0.1 ::1 0.0.0.0 1.21.1 999.1.1.1 2026-12-26-1 1-21-1-4 2024.1225.1000",
			"sha1 da39a3ee5e6b4b0d3255bfef95601890afd80709 java.lang.Object@1a2b3c",
			"Unexpected token BEGIN_OBJECT at line 3, exit code: 1, 5 tokens left",
			"Mixin apply for mod sodium failed: mixins.json:core.TokenMixin -> net.minecraft.class_1",
			"net.minecraft.Util::add at 12:34:56:",
			"Reloading ResourceManager: vanilla, fabric, file/Pack.zip (task-0123456789012345678901)",
			"OpenGL 4.6.0 NVIDIA 566.36, LWJGL version 3.4.3+7",
		]);
	}

	#[test]
	fn entries_and_continuations() {
		for line in [
			"[12:00:00] [main/INFO]: x",
			"[26Dec2026 12:00:00.123] [main/INFO] [a.B/]: x",
			"\tat a.B.c(B.java:1)",
			"Caused by: x",
			"Exception in thread \"main\"",
			"---- Minecraft Crash Report ----",
			"java.lang.IllegalStateException: x",
			"# A fatal error has been detected",
		] {
			assert!(starts_entry(line), "{line}");
		}
		for line in ["second line of a message", "[1] a", "", "I got an Error"] {
			assert!(!starts_entry(line), "{line}");
		}
	}
}
