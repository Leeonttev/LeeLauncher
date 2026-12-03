use serde::{Deserialize, Serialize};

/// Откуда качать файлы игры. Настройка лаунчера `downloadSource`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadSource {
	/// Сначала официальный адрес, при ошибке или слишком медленной скорости — зеркало.
	#[default]
	Auto,
	/// Только официальные адреса.
	Official,
	/// Сначала зеркало, потом официальный адрес. Файлы без sha1 и корни доверия
	/// ([`is_trust_root`]) — всё равно только с официального адреса.
	Mirror,
}

const BMCLAPI: &str = "https://bmclapi2.bangbang93.com";

/// Официальный префикс адреса → префикс на зеркале BMCLAPI. Путь после префикса сохраняется.
const BMCLAPI_RULES: &[(&str, &str)] = &[
	("https://piston-meta.mojang.com/", "/"),
	("https://launchermeta.mojang.com/", "/"),
	("https://piston-data.mojang.com/", "/"),
	("https://launcher.mojang.com/", "/"),
	("https://resources.download.minecraft.net/", "/assets/"),
	("https://libraries.minecraft.net/", "/maven/"),
	("https://maven.minecraftforge.net/", "/maven/"),
	("https://files.minecraftforge.net/maven/", "/maven/"),
	("https://maven.neoforged.net/releases/", "/maven/"),
	("https://maven.fabricmc.net/", "/maven/"),
	("https://maven.quiltmc.org/repository/release/", "/maven/"),
	// Библиотеки загрузчиков. `com.modrinth.daedalus:*` на BMCLAPI нет.
	("https://launcher-meta.modrinth.com/maven/", "/maven/"),
];

pub fn mirror_url(url: &str) -> Option<String> {
	BMCLAPI_RULES.iter().find_map(|(from, to)| {
		url.strip_prefix(from)
			.map(|rest| format!("{BMCLAPI}{to}{rest}"))
	})
}

/// Корень цепочки доверия: по нему проверяется всё остальное, поэтому только с официального
/// адреса, даже с хешем. Манифест версий Mojang, индекс Java, метаданные загрузчиков Modrinth.
pub fn is_trust_root(url: &str) -> bool {
	let Ok(parsed) = url::Url::parse(url) else {
		return true;
	};
	let path = parsed.path();
	let name = path.rsplit('/').next().unwrap_or_default();
	if name.starts_with("version_manifest")
		|| (path.contains("/java-runtime/") && name == "all.json")
	{
		return true;
	}
	parsed
		.host_str()
		.is_some_and(|h| h.eq_ignore_ascii_case("launcher-meta.modrinth.com"))
		&& !path.starts_with("/maven/")
}

/// Адреса для попыток по порядку. Зеркало — только для файлов, которые проверяются по sha1
/// (`verified`): чего не проверить, то качается лишь с официального адреса, в любом режиме.
pub fn order(
	url: &str,
	mirror: Option<String>,
	source: DownloadSource,
	verified: bool,
) -> Vec<String> {
	match (source, mirror) {
		(DownloadSource::Auto, Some(m)) if verified => vec![url.to_owned(), m],
		(DownloadSource::Mirror, Some(m)) if verified => vec![m, url.to_owned()],
		_ => vec![url.to_owned()],
	}
}

/// [`order`] с зеркалом BMCLAPI.
#[cfg(test)]
fn candidates(url: &str, source: DownloadSource, verified: bool) -> Vec<String> {
	order(url, mirror_url(url), source, verified)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn maps_known_hosts() {
		assert_eq!(
			mirror_url("https://resources.download.minecraft.net/ab/abcdef").as_deref(),
			Some("https://bmclapi2.bangbang93.com/assets/ab/abcdef")
		);
		assert_eq!(
			mirror_url("https://libraries.minecraft.net/a/b/1/b-1.jar").as_deref(),
			Some("https://bmclapi2.bangbang93.com/maven/a/b/1/b-1.jar")
		);
		assert_eq!(
			mirror_url("https://piston-data.mojang.com/v1/objects/x/client.jar").as_deref(),
			Some("https://bmclapi2.bangbang93.com/v1/objects/x/client.jar")
		);
		assert_eq!(mirror_url("https://example.com/x"), None);
	}

	#[test]
	fn candidate_order() {
		let url = "https://libraries.minecraft.net/x.jar";
		assert_eq!(candidates(url, DownloadSource::Official, true), vec![url]);
		let auto = candidates(url, DownloadSource::Auto, true);
		assert_eq!(auto[0], url);
		assert!(auto[1].starts_with(BMCLAPI));
		let mirror = candidates(url, DownloadSource::Mirror, true);
		assert!(mirror[0].starts_with(BMCLAPI));
		assert_eq!(mirror[1], url);
		assert_eq!(
			candidates("https://example.com/x", DownloadSource::Mirror, true).len(),
			1
		);
		// Без хеша — только официальный адрес, даже в режиме «зеркало».
		for source in [DownloadSource::Auto, DownloadSource::Mirror] {
			assert_eq!(candidates(url, source, false), vec![url]);
		}
	}

	#[test]
	fn trust_roots() {
		for root in [
			"https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
			"https://launchermeta.mojang.com/mc/game/version_manifest.json",
			"https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json",
			"https://launcher-meta.modrinth.com/fabric/v0/manifest.json",
			"https://launcher-meta.modrinth.com/forge/v0/versions/1.20.1-47.4.0.json",
			"not a url",
		] {
			assert!(is_trust_root(root), "{root}");
		}
		for file in [
			"https://piston-meta.mojang.com/v1/packages/abc/1.21.4.json",
			"https://piston-data.mojang.com/v1/objects/x/client.jar",
			"https://launcher-meta.modrinth.com/maven/net/fabricmc/fabric-loader/0.16.14/fabric-loader-0.16.14.jar",
			"https://piston-meta.mojang.com/v1/packages/abc/manifest.json",
		] {
			assert!(!is_trust_root(file), "{file}");
		}
	}
}
