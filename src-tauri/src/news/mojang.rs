//! Список версий Mojang: названия, даты и картинки. Тексты Mojang не берутся.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::NewsKind;
use super::text::{cut, decode_entities, squash};
use crate::content::timestamp_ms;
use crate::fs_util;

pub const BASE: &str = "https://launchercontent.mojang.com";
pub const LIST_PATH: &str = "/v2/javaPatchNotes.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
	pub version: String,
	pub kind: NewsKind,
	pub title: String,
	/// Unix, мс.
	pub date: u64,
	pub image_url: Option<String>,
}

#[derive(Deserialize)]
struct RawList {
	entries: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEntry {
	version: String,
	title: String,
	#[serde(rename = "type")]
	kind: String,
	date: String,
	#[serde(default)]
	image: Option<RawImage>,
}

#[derive(Deserialize)]
struct RawImage {
	#[serde(default)]
	url: String,
}

/// Записи от новых к старым. `None` — это не список версий.
pub fn parse_list(bytes: &[u8]) -> Option<Vec<Entry>> {
	let raw: RawList = serde_json::from_slice(bytes).ok()?;
	let mut raw: Vec<(u64, RawEntry)> = raw
		.entries
		.into_iter()
		.filter_map(|v| serde_json::from_value::<RawEntry>(v).ok())
		.filter(|e| fs_util::is_safe_id(&e.version))
		.map(|e| (timestamp_ms(&e.date), e))
		.filter(|(date, _)| *date > 0)
		.collect();
	raw.sort_by_key(|(date, _)| std::cmp::Reverse(*date));
	let mut seen = std::collections::HashSet::new();
	let entries: Vec<Entry> = raw
		.into_iter()
		.filter(|(_, e)| seen.insert(e.version.clone()))
		.map(|(date, e)| entry(date, e))
		.collect();
	(!entries.is_empty()).then_some(entries)
}

fn entry(date: u64, raw: RawEntry) -> Entry {
	let kind = if raw.kind == "release" {
		NewsKind::Release
	} else if raw.version.contains("-rc") {
		NewsKind::Rc
	} else if raw.version.contains("-pre") {
		NewsKind::Pre
	} else {
		NewsKind::Snapshot
	};
	let title = cut(squash(&decode_entities(&raw.title)), 120);
	Entry {
		kind,
		title,
		date,
		image_url: raw
			.image
			.and_then(|i| safe_path(&i.url))
			.map(|path| format!("{BASE}{path}")),
		version: raw.version,
	}
}

/// Путь от корня сайта: только простые имена, поэтому ни другого хоста, ни выхода наверх.
fn safe_path(path: &str) -> Option<String> {
	let parts = path.strip_prefix("/v2/")?;
	let simple = |part: &str| {
		!part.is_empty()
			&& !part.starts_with('.')
			&& !part.contains("..")
			&& part
				.bytes()
				.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
	};
	(path.len() <= 300 && parts.split('/').all(simple)).then(|| path.to_owned())
}

#[cfg(test)]
pub mod tests {
	use super::*;

	/// Ответ того же вида, что у Mojang; тексты свои.
	pub fn sample() -> Vec<u8> {
		let entry = |version: &str, title: &str, kind: &str, date: &str, id: &str, image: &str| {
			serde_json::json!({
				"title": title, "version": version, "type": kind, "date": date, "id": id,
				"image": { "title": "x", "url": image },
				"contentPath": format!("javaPatchNotes/{id}.json"),
				"shortText": "Fish &#x26; chips.\r\n\r\nBye!", "needsTranslation": false
			})
		};
		let hash = "ab4c469ad1328c1949d845ba7c0d0022f7929483988dc89b683b51fbe5e8b341";
		let list = serde_json::json!({ "version": 1, "entries": [
			entry("26.4", "Minecraft: Java Edition 26.4", "release", "2026-12-08T09:55:40.000Z", "26-4", "/v2/images/header540x540.jpg"),
			entry("26.4.1", "Minecraft: Java Edition 26.4.1", "release", "2026-12-17T14:36:40.000Z", "26-4-1", "/v2/images/26.4.1540x540.jpg"),
			entry("26.4.1-rc-4", "Minecraft 26.4.1 Release Candidate 4", "snapshot", "2026-12-16T13:12:00.000Z", "26-4-1-release-candidate-4", "/v2/images/../a.jpg"),
			entry("26.4-pre-1", "Minecraft 26.4 Pre-Release 1", "snapshot", "2026-11-24T12:48:31.000Z", "26-4-pre-release-1", "https://evil.example/a.jpg"),
			entry("26.4-snapshot-10", "Minecraft 26.4 Snapshot 10", "snapshot", "2026-11-17T16:02:02.000Z", hash, "/v2/images/a b.jpg"),
			entry("26.4-snapshot-9", "Minecraft 26.4 Snapshot 9", "snapshot", "2026-11-17T12:58:45.000Z", "26-4-snapshot-9", "/v2//evil.example/a.jpg"),
			entry("26.3", "Minecraft: Java Edition 26.3", "release", "2026-09-15T10:00:00.000Z", hash, "/v2/images/a.jpg?x=1"),
			entry("1.13", "Minecraft: Java Edition 1.13 Aquatic", "release", "2018-07-18T15:11:46.000Z", "2s08MG8wMvdFOIE4MhTQpn", ""),
			entry("../x", "Minecraft", "release", "2018-07-18T15:11:46.000Z", "a", ""),
			{ "version": 5 }
		]});
		serde_json::to_vec(&list).unwrap()
	}

	#[test]
	fn list() {
		let list = parse_list(&sample()).unwrap();
		let versions: Vec<_> = list.iter().map(|e| e.version.as_str()).collect();
		let want = [
			"26.4.1",
			"26.4.1-rc-4",
			"26.4",
			"26.4-pre-1",
			"26.4-snapshot-10",
			"26.4-snapshot-9",
			"26.3",
			"1.13",
		];
		assert_eq!(versions, want);
		let kinds: Vec<_> = list.iter().take(5).map(|e| e.kind).collect();
		let want = [
			NewsKind::Release,
			NewsKind::Rc,
			NewsKind::Release,
			NewsKind::Pre,
			NewsKind::Snapshot,
		];
		assert_eq!(kinds, want);
		assert_eq!(
			list[0].image_url.as_deref(),
			Some("https://launchercontent.mojang.com/v2/images/26.4.1540x540.jpg")
		);
		let with_image: Vec<_> = list.iter().filter(|e| e.image_url.is_some()).collect();
		assert_eq!(with_image.len(), 2);
		assert!(parse_list(b"{}").is_none());
		assert!(parse_list(b"{\"entries\":[]}").is_none());
	}
}
