//! Простой текст из чужой разметки.

/// Разметка длиннее не разбирается: настоящие статьи меньше.
const MAX_MARKUP: usize = 1024 * 1024;

pub fn limited(markup: &str) -> &str {
	&markup[..markup.floor_char_boundary(MAX_MARKUP)]
}

/// Пробелы и переводы строк — в один пробел.
pub fn squash(text: &str) -> String {
	text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn cut(text: String, max: usize) -> String {
	match text.char_indices().nth(max) {
		Some((at, _)) => format!("{}…", text[..at].trim_end()),
		None => text,
	}
}

pub fn decode_entities(text: &str) -> String {
	let mut out = String::with_capacity(text.len());
	let mut rest = text;
	while let Some(at) = rest.find('&') {
		out.push_str(&rest[..at]);
		rest = &rest[at..];
		let end = rest
			.char_indices()
			.take(12)
			.find(|(_, c)| *c == ';')
			.map(|(i, _)| i);
		match end.and_then(|end| Some((entity(&rest[1..end])?, end))) {
			Some((c, end)) => {
				out.push(c);
				rest = &rest[end + 1..];
			}
			None => {
				out.push('&');
				rest = &rest[1..];
			}
		}
	}
	out.push_str(rest);
	out
}

fn entity(name: &str) -> Option<char> {
	if let Some(number) = name.strip_prefix('#') {
		let code = match number.strip_prefix(['x', 'X']) {
			Some(hex) => u32::from_str_radix(hex, 16).ok()?,
			None => number.parse().ok()?,
		};
		return char::from_u32(code).filter(|c| !c.is_control());
	}
	Some(match name {
		"amp" => '&',
		"lt" => '<',
		"gt" => '>',
		"quot" => '"',
		"apos" => '\'',
		"nbsp" => '\u{a0}',
		"ndash" => '–',
		"mdash" => '—',
		"hellip" => '…',
		"lsquo" => '‘',
		"rsquo" => '’',
		"ldquo" => '“',
		"rdquo" => '”',
		"laquo" => '«',
		"raquo" => '»',
		"times" => '×',
		"copy" => '©',
		_ => return None,
	})
}

/// Конец тега, начатого с `<`: `>` внутри кавычек не считается.
fn tag_end(text: &str) -> Option<usize> {
	let mut quote = None;
	for (i, c) in text.char_indices() {
		match (quote, c) {
			(None, '>') => return Some(i),
			(None, '"' | '\'') => quote = Some(c),
			(Some(q), c) if q == c => quote = None,
			_ => {}
		}
	}
	None
}

/// Идёт по HTML: `on(Ok(текст))` и `on(Err((имя, закрывающий)))`.
pub fn walk<'a>(html: &'a str, mut on: impl FnMut(Result<&'a str, (&str, bool)>)) {
	let mut rest = html;
	while let Some(at) = rest.find('<') {
		let after = &rest[at + 1..];
		let is_tag = after.starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!');
		if !is_tag {
			on(Ok(&rest[..=at]));
			rest = after;
			continue;
		}
		on(Ok(&rest[..at]));
		rest = &rest[at..];
		if let Some(comment) = rest.strip_prefix("<!--") {
			rest = comment.split_once("-->").map_or("", |(_, r)| r);
			continue;
		}
		let Some(end) = tag_end(rest) else {
			return;
		};
		let tag = &rest[1..end];
		rest = &rest[end + 1..];
		let close = tag.starts_with('/');
		let name = tag
			.trim_start_matches('/')
			.split(|c: char| !c.is_ascii_alphanumeric())
			.next()
			.unwrap_or_default()
			.to_ascii_lowercase();
		if !close && matches!(name.as_str(), "script" | "style") {
			let end = rest.match_indices("</").find(|(i, _)| {
				let found = rest.as_bytes().get(i + 2..i + 2 + name.len());
				found.is_some_and(|f| f.eq_ignore_ascii_case(name.as_bytes()))
			});
			rest = end.map_or("", |(i, _)| &rest[i..]);
			continue;
		}
		on(Err((&name, close)));
	}
	on(Ok(rest));
}

pub fn strip_tags(html: &str) -> String {
	let mut out = String::new();
	walk(html, |part| {
		if let Ok(text) = part {
			out.push_str(text);
		}
	});
	out
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn long_input_is_linear() {
		let started = std::time::Instant::now();
		for piece in [
			"<script></script>",
			"<style>",
			"<p '",
			"<!--",
			"<",
			"&",
			"<b",
		] {
			let html = piece.repeat(MAX_MARKUP / piece.len());
			decode_entities(&strip_tags(&html));
		}
		assert!(started.elapsed().as_secs() < 10);
		assert_eq!(limited(&"я".repeat(MAX_MARKUP)).len(), MAX_MARKUP);
	}

	#[test]
	fn hostile_input() {
		let html = "<p>a <b>b</b><a href=\"x>y\" target=_blank>c</a> 1 < 2<script>alert('<p>')</script>\
			<!-- <p>no --><STYLE>p{}</p></Style>d";
		assert_eq!(strip_tags(html), "a bc 1 < 2d");
		for lost in ["<p", "<!-- нет конца", "<style>p{}"] {
			assert_eq!(strip_tags(lost), "");
		}
		assert_eq!(decode_entities("End&#x26;&bogus;"), "End&&bogus;");
		assert_eq!(decode_entities("&#0;&#xFFFFFFFF;&"), "&#0;&#xFFFFFFFF;&");
		assert_eq!(decode_entities("&ёёёёёёёёёёё;"), "&ёёёёёёёёёёё;");
		assert_eq!(cut("абвг".into(), 2), "аб…");
	}
}
