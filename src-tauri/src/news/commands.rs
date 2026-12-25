use std::sync::Arc;

use tauri::State;

use super::NewsList;
use crate::error::AppError;
use crate::lang::Lang;
use crate::launcher::Launcher;

/// Список версий; `count` — сколько постов с описаниями отобрать в `featured` (до 14, без него 3).
#[tauri::command]
pub async fn news_list(
	launcher: State<'_, Arc<Launcher>>,
	lang: Lang,
	count: Option<usize>,
) -> Result<NewsList, AppError> {
	launcher.news.list(lang, count).await
}
