use std::sync::Arc;

use tauri::State;

use super::redact::Known;
use super::{Feedback, Kind, report};
use crate::accounts::Accounts;
use crate::error::AppError;
use crate::lang;
use crate::launcher::Launcher;

/// Сведения, которые уйдут с сообщением, если человек согласится.
#[tauri::command]
pub async fn feedback_preview(
	launcher: State<'_, Arc<Launcher>>,
	accounts: State<'_, Accounts>,
	instance_id: Option<String>,
	account_id: Option<String>,
	error: Option<String>,
) -> Result<String, AppError> {
	let instance = match &instance_id {
		Some(id) => Some(launcher.instances.get(id).await?),
		None => None,
	};
	let accounts = accounts.state().await.accounts;
	let launcher = launcher.inner().clone();
	tokio::task::spawn_blocking(move || {
		let log = instance.as_ref().and_then(|i| {
			report::game_log(
				&launcher.games.log(&i.id, account_id.as_deref()),
				&launcher.layout.game_dir(&i.id),
			)
		});
		let log = log.unwrap_or_else(|| {
			report::launcher_log(&launcher.layout.logs_dir().join("leelauncher.log"))
		});
		let game = instance.map(|i| report::Game {
			version: i.game_version,
			loader: i.loader,
		});
		let known = Known {
			nicks: accounts.into_iter().map(|a| a.username).collect(),
			..Known::system()
		};
		report::build(game.as_ref(), lang::ui(), &log, error.as_deref(), known)
	})
	.await
	.map_err(|e| AppError::unknown(e.to_string()))?
}

#[tauri::command]
pub async fn feedback_send(
	feedback: State<'_, Feedback>,
	kind: Kind,
	message: String,
	details: Option<String>,
) -> Result<(), AppError> {
	feedback.send(kind, &message, details.as_deref()).await
}
