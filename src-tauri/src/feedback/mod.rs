//! Обратная связь: сообщение уходит в Google Форму.

pub mod commands;
mod redact;
mod report;

use std::time::{Duration, Instant};

use reqwest::redirect::Policy;
use reqwest::{Client, StatusCode, Url};
use serde::Deserialize;
use tokio::sync::Mutex;

use crate::error::{AppError, ErrorCode};

const FORM_URL: &str = "https://docs.google.com/forms/d/e/1FAIpQLSfSKr9XGmfuEUGaY6FDUU-w8vTcWDgOHyR94PReX_RELcBzzg/formResponse";
const FIELD: &str = "entry.89220156";
/// Элемент страницы «ответ записан»; на самой форме его нет.
const ACCEPTED: &str = "class=\"vHW8K\"";

/// Пределы в единицах UTF-16, как `length` в интерфейсе.
const MESSAGE_MAX: usize = 4_000;
const DETAILS_MAX: usize = 15_000;

const PAUSE: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const TIMEOUT: Duration = Duration::from_secs(30);
const PAGE_MAX: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
	Bug,
	Idea,
	Other,
}

impl Kind {
	fn label(self) -> &'static str {
		match self {
			Self::Bug => "Ошибка",
			Self::Idea => "Идея",
			Self::Other => "Другое",
		}
	}
}

pub struct Feedback {
	client: Client,
	url: Url,
	/// Когда сервис в последний раз ответил (или мог получить сообщение).
	last: Mutex<Option<Instant>>,
}

impl Feedback {
	pub fn new() -> Result<Self, AppError> {
		Self::with(FORM_URL, TIMEOUT)
	}

	fn with(url: &str, timeout: Duration) -> Result<Self, AppError> {
		let url = Url::parse(url).map_err(|e| AppError::unknown(e.to_string()))?;
		let origin = url.origin();
		let client = Client::builder()
			.user_agent(crate::http::USER_AGENT)
			.connect_timeout(CONNECT_TIMEOUT)
			.timeout(timeout)
			.pool_max_idle_per_host(0)
			.redirect(Policy::custom(move |attempt| {
				if attempt.url().origin() == origin && attempt.previous().len() < 5 {
					attempt.follow()
				} else {
					attempt.stop()
				}
			}))
			.build()
			.map_err(|e| AppError::unknown(e.to_string()))?;
		Ok(Self {
			client,
			url,
			last: Mutex::new(None),
		})
	}

	pub async fn send(
		&self,
		kind: Kind,
		message: &str,
		details: Option<&str>,
	) -> Result<(), AppError> {
		let text = compose(kind, message, details)?;
		let Ok(mut last) = self.last.try_lock() else {
			return Err(AppError::coded(ErrorCode::FeedbackTooOften, "sending"));
		};
		if let Some(left) = last.and_then(|at| PAUSE.checked_sub(at.elapsed()))
			&& !left.is_zero()
		{
			let secs = left.as_millis().div_ceil(1000);
			return Err(AppError::coded(
				ErrorCode::FeedbackTooOften,
				secs.to_string(),
			));
		}
		let result = self.post(&text).await;
		if !matches!(&result, Err(e) if e.code == ErrorCode::Network) {
			*last = Some(Instant::now());
		}
		match &result {
			Ok(()) => log::info!("обратная связь: отправлено"),
			Err(err) => log::warn!(
				"обратная связь: {:?} {}",
				err.code,
				err.details.as_deref().unwrap_or_default()
			),
		}
		result
	}

	/// Одна попытка: повтор мог бы записать сообщение дважды.
	async fn post(&self, text: &str) -> Result<(), AppError> {
		let mut response = self
			.client
			.post(self.url.clone())
			.form(&[(FIELD, text)])
			.send()
			.await
			.map_err(lost)?;
		let status = response.status();
		if status != StatusCode::OK {
			let code = match status {
				StatusCode::BAD_GATEWAY | StatusCode::GATEWAY_TIMEOUT => {
					ErrorCode::FeedbackUnconfirmed
				}
				_ => ErrorCode::FeedbackRejected,
			};
			return Err(AppError::coded(code, format!("http {}", status.as_u16())));
		}
		let mut page = Vec::new();
		while let Some(chunk) = response.chunk().await.map_err(lost)? {
			page.extend_from_slice(&chunk);
			if page.len() > PAGE_MAX {
				return Err(AppError::coded(ErrorCode::FeedbackUnconfirmed, "answer"));
			}
		}
		let page = String::from_utf8_lossy(&page);
		match (page.contains(FIELD), page.contains(ACCEPTED)) {
			(false, true) => Ok(()),
			(true, _) => Err(AppError::coded(ErrorCode::FeedbackRejected, "form")),
			(false, false) => Err(AppError::coded(ErrorCode::FeedbackUnconfirmed, "answer")),
		}
	}
}

/// Не соединились — точно не дошло. Всё, что оборвалось позже, могло и дойти.
fn lost(err: reqwest::Error) -> AppError {
	if err.is_connect() {
		AppError::new(ErrorCode::Network)
	} else {
		let what = if err.is_timeout() {
			"timeout"
		} else {
			"connection"
		};
		AppError::coded(ErrorCode::FeedbackUnconfirmed, what)
	}
}

fn length(text: &str) -> usize {
	text.encode_utf16().count()
}

fn compose(kind: Kind, message: &str, details: Option<&str>) -> Result<String, AppError> {
	let part = |text: &str, max: usize, name: &str| {
		let text = text.trim();
		if length(text) > max {
			return Err(AppError::coded(ErrorCode::FeedbackTooLong, name));
		}
		// Прочие управляющие символы в тексте формы ни к чему.
		Ok(text
			.replace("\r\n", "\n")
			.replace('\r', "\n")
			.chars()
			.filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
			.collect::<String>())
	};
	let message = part(message, MESSAGE_MAX, "message")?;
	if message.trim().is_empty() {
		return Err(AppError::coded(ErrorCode::InvalidValue, "message"));
	}
	let details = part(details.unwrap_or_default(), DETAILS_MAX, "details")?;
	let mut text = format!("Тип: {}\n\nСообщение:\n{message}", kind.label());
	if !details.is_empty() {
		text.push_str(&format!("\n\nСведения:\n{details}"));
	}
	Ok(text)
}

#[cfg(test)]
mod tests {
	use std::sync::Arc;

	use tokio::io::{AsyncReadExt, AsyncWriteExt};
	use tokio::net::TcpListener;

	use super::*;

	const OK_PAGE: &str = "<html><div class=\"vHW8K\">Saved</div></html>";

	fn page(body: &str) -> String {
		format!(
			"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
			body.len()
		)
	}

	/// Отвечает по очереди; `None` — молчать, пустая строка — сразу закрыть.
	async fn server(answers: Vec<Option<String>>) -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
		let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
		let url = format!("http://{}/form", listener.local_addr().unwrap());
		let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
		let log = seen.clone();
		tokio::spawn(async move {
			for answer in answers {
				let (mut socket, _) = listener.accept().await.unwrap();
				let mut data = Vec::new();
				let mut buf = [0; 8192];
				loop {
					let n = socket.read(&mut buf).await.unwrap();
					data.extend_from_slice(&buf[..n]);
					let text = String::from_utf8_lossy(&data).into_owned();
					let whole = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
						let len = head.lines().find_map(|l| {
							l.to_lowercase()
								.strip_prefix("content-length: ")?
								.parse()
								.ok()
						});
						body.len() >= len.unwrap_or(0)
					});
					if n == 0 || whole {
						log.lock().unwrap().push(text);
						break;
					}
				}
				match answer {
					Some(text) => socket.write_all(text.as_bytes()).await.unwrap(),
					None => tokio::time::sleep(Duration::from_secs(5)).await,
				}
			}
		});
		(url, seen)
	}

	async fn send(url: &str) -> Result<(), AppError> {
		Feedback::with(url, Duration::from_secs(5))
			.unwrap()
			.send(Kind::Bug, "тест", None)
			.await
	}

	fn check<T: std::fmt::Debug>(result: Result<T, AppError>, code: ErrorCode, details: &str) {
		let err = result.unwrap_err();
		assert_eq!((err.code, err.details.as_deref()), (code, Some(details)));
	}

	#[test]
	fn composes_only_what_was_given() {
		assert_eq!(
			compose(Kind::Idea, " a\r\nb\0 ", None).unwrap(),
			"Тип: Идея\n\nСообщение:\na\nb"
		);
		assert_eq!(
			compose(Kind::Other, "a", Some("x: 1")).unwrap(),
			"Тип: Другое\n\nСообщение:\na\n\nСведения:\nx: 1"
		);
	}

	#[test]
	fn limits() {
		let long = |n: usize| "я".repeat(n);
		compose(Kind::Bug, &long(MESSAGE_MAX), Some(&long(DETAILS_MAX))).unwrap();
		check(
			compose(Kind::Bug, &long(MESSAGE_MAX + 1), None),
			ErrorCode::FeedbackTooLong,
			"message",
		);
		check(
			compose(Kind::Bug, "a", Some(&long(DETAILS_MAX + 1))),
			ErrorCode::FeedbackTooLong,
			"details",
		);
		// Символ вне основной плоскости в интерфейсе считается за два.
		check(
			compose(Kind::Bug, &"😀".repeat(MESSAGE_MAX / 2 + 1), None),
			ErrorCode::FeedbackTooLong,
			"message",
		);
		for empty in ["", " \n ", "\0"] {
			check(
				compose(Kind::Bug, empty, None),
				ErrorCode::InvalidValue,
				"message",
			);
		}
	}

	#[tokio::test]
	async fn accepted_then_pause() {
		let (url, seen) = server(vec![Some(page(OK_PAGE)), Some(page(OK_PAGE))]).await;
		let feedback = Feedback::with(&url, TIMEOUT).unwrap();
		feedback.send(Kind::Bug, "a&b=в", Some("x")).await.unwrap();
		let request = seen.lock().unwrap()[0].clone();
		assert!(request.starts_with("POST /form "), "{request}");
		let (_, body) = request.split_once("\r\n\r\n").unwrap();
		let fields: Vec<_> = url::form_urlencoded::parse(body.as_bytes()).collect();
		assert_eq!(fields.len(), 1);
		assert_eq!(fields[0].0, FIELD);
		assert_eq!(
			fields[0].1,
			"Тип: Ошибка\n\nСообщение:\na&b=в\n\nСведения:\nx"
		);

		let err = feedback.send(Kind::Bug, "b", None).await.unwrap_err();
		assert_eq!(err.code, ErrorCode::FeedbackTooOften);
		let secs: u64 = err.details.unwrap().parse().unwrap();
		assert!((25..=30).contains(&secs));
		assert_eq!(seen.lock().unwrap().len(), 1);

		*feedback.last.lock().await = None;
		feedback.send(Kind::Bug, "b", None).await.unwrap();
	}

	#[tokio::test]
	async fn double_press_sends_once() {
		let (url, seen) = server(vec![None, None]).await;
		let feedback = Feedback::with(&url, Duration::from_secs(1)).unwrap();
		let (a, b) = tokio::join!(
			feedback.send(Kind::Bug, "a", None),
			feedback.send(Kind::Bug, "a", None)
		);
		check(a, ErrorCode::FeedbackUnconfirmed, "timeout");
		check(b, ErrorCode::FeedbackTooOften, "sending");
		assert_eq!(seen.lock().unwrap().len(), 1);
	}

	#[tokio::test]
	async fn answers_are_told_apart() {
		use ErrorCode::{FeedbackRejected as Rejected, FeedbackUnconfirmed as Unknown};

		let form = format!("<form class=\"x\"><textarea name=\"{FIELD}\"></form>");
		let status =
			|s: &str| format!("HTTP/1.1 {s}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
		let cut = "HTTP/1.1 200 OK\r\nContent-Length: 900\r\n\r\n<html>".to_owned();
		for (answer, code, details) in [
			(page(&form), Rejected, "form"),
			(page(&format!("{form}{OK_PAGE}")), Rejected, "form"),
			(page("<html>hello</html>"), Unknown, "answer"),
			(status("400 Bad Request"), Rejected, "http 400"),
			(status("429 Too Many Requests"), Rejected, "http 429"),
			(status("502 Bad Gateway"), Unknown, "http 502"),
			(cut, Unknown, "connection"),
			(String::new(), Unknown, "connection"),
		] {
			// Второй ответ — ловушка: повтора быть не должно.
			let (url, seen) = server(vec![Some(answer), Some(page(OK_PAGE))]).await;
			check(send(&url).await, code, details);
			assert_eq!(seen.lock().unwrap().len(), 1, "{details}");
		}
	}

	#[tokio::test]
	async fn no_connection_allows_retry() {
		let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
		let url = format!("http://{}/form", listener.local_addr().unwrap());
		drop(listener);
		let feedback = Feedback::with(&url, TIMEOUT).unwrap();
		for _ in 0..2 {
			let err = feedback.send(Kind::Bug, "a", None).await.unwrap_err();
			assert_eq!(err.code, ErrorCode::Network);
		}
	}

	#[tokio::test]
	async fn redirects_stay_on_the_host() {
		let to = |url: &str| {
			format!(
				"HTTP/1.1 302 Found\r\nLocation: {url}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
			)
		};
		let (url, _) = server(vec![Some(to("/done")), Some(page(OK_PAGE))]).await;
		send(&url).await.unwrap();

		let (other, seen) = server(vec![Some(page(OK_PAGE))]).await;
		let (url, _) = server(vec![Some(to(&other))]).await;
		check(send(&url).await, ErrorCode::FeedbackRejected, "http 302");
		assert!(seen.lock().unwrap().is_empty());
	}

	#[test]
	fn form_address() {
		let feedback = Feedback::new().unwrap();
		assert_eq!(feedback.url.scheme(), "https");
		assert_eq!(feedback.url.host_str(), Some("docs.google.com"));
	}

	/// Настоящая форма: сообщение предельной длины.
	#[tokio::test]
	#[ignore]
	async fn real_form_takes_the_longest_message() {
		let mark = "ТЕСТ, можно удалить. ";
		let fill = |n: usize| format!("{mark}{}", "я".repeat(n - length(mark)));
		Feedback::new()
			.unwrap()
			.send(Kind::Other, &fill(MESSAGE_MAX), Some(&fill(DETAILS_MAX)))
			.await
			.unwrap();
	}
}
