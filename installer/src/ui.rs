//! Простые виджеты в стиле лаунчера. Каждый кадр рисуется заново, а области щелчка
//! запоминаются для следующего ввода.

use crate::gfx::{Align, Canvas, Rect, TextStyle, Weight};
use crate::text::{Lang, t};
use crate::theme::{Color, Palette};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
	/// Нажимается: кнопка, флажок, строка выбора.
	Press,
	/// Перетаскивает окно.
	Drag,
	/// Перекрывает всё под собой (подложка подтверждения).
	Block,
}

#[derive(Clone, Debug)]
pub struct Region {
	pub id: String,
	pub rect: Rect,
	pub kind: Kind,
	pub enabled: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
	Primary,
	Quiet,
	Control,
	Destructive,
}

/// Что известно о вводе к началу кадра.
#[derive(Clone, Debug, Default)]
pub struct Input {
	pub hover: Option<String>,
	pub pressed: Option<String>,
	pub focus: Option<String>,
	/// Откуда ушёл указатель и когда сменилось наведение.
	pub left: Option<String>,
	pub hover_at: f64,
	/// Фокус виден только после клавиатуры.
	pub focus_visible: bool,
}

pub struct Ui<'a> {
	pub c: Canvas<'a>,
	pub p: &'static Palette,
	pub lang: Lang,
	pub input: &'a Input,
	pub now: f64,
	pub reduced: bool,
	pub regions: Vec<Region>,
	pub focusable: Vec<String>,
	/// В кадре есть движение: нужен следующий кадр.
	pub animating: bool,
	pub win10: bool,
}

pub const BUTTON_H: f32 = 36.0;
const SMALL_H: f32 = 28.0;

/// Строка списка: значок, название, значение справа, состояние.
pub struct Row<'a> {
	pub icon: Option<&'a str>,
	pub title: &'a str,
	pub value: String,
	pub status: Option<Status>,
	/// Кнопка справа: id и подпись.
	pub action: Option<(&'a str, &'a str)>,
}

impl<'a> Ui<'a> {
	pub fn t(&self, key: &str) -> &'static str {
		t(self.lang, key)
	}

	pub fn style(&self, size: f32, line: f32, weight: Weight, color: Color) -> TextStyle {
		TextStyle::new(size, line, weight, color)
	}

	fn hovered(&self, id: &str) -> bool {
		self.input.hover.as_deref() == Some(id)
	}

	/// Плавность наведения: 0 — обычный вид, 1 — под указателем.
	fn hover_k(&mut self, id: &str) -> f32 {
		let on = self.hovered(id);
		if !on && self.input.left.as_deref() != Some(id) {
			return 0.0;
		}
		let k = if self.reduced {
			1.0
		} else {
			((self.now - self.input.hover_at) / 0.12).clamp(0.0, 1.0) as f32
		};
		self.animating |= k < 1.0;
		if on { k } else { 1.0 - k }
	}

	fn pressed(&self, id: &str) -> bool {
		self.input.pressed.as_deref() == Some(id) && self.hovered(id)
	}

	pub fn focused(&self, id: &str) -> bool {
		self.input.focus_visible && self.input.focus.as_deref() == Some(id)
	}

	pub fn region(&mut self, id: &str, rect: Rect, kind: Kind, enabled: bool, focusable: bool) {
		self.regions.push(Region {
			id: id.to_owned(),
			rect,
			kind,
			enabled,
		});
		if focusable && enabled {
			self.focusable.push(id.to_owned());
		}
	}

	pub fn drag(&mut self, rect: Rect) {
		self.region("", rect, Kind::Drag, true, false);
	}

	/// Начало подтверждения поверх окна: всё, что было раньше, недоступно.
	pub fn modal(&mut self, rect: Rect) {
		self.focusable.clear();
		self.region("", rect, Kind::Block, true, false);
	}

	/// Кольцо фокуса снаружи: просвет 2, толщина 2.
	fn ring(&self, r: Rect, radius: f32) {
		self.c
			.stroke_round(r.inset(-4.0), radius + 4.0, 2.0, self.p.primary);
	}

	fn button_style(&self, small: bool, color: Color) -> TextStyle {
		if small {
			self.style(13.0, 18.0, Weight::Medium, color)
		} else {
			self.style(14.0, 20.0, Weight::Medium, color)
		}
	}

	fn width_of(&self, label: &str, icon: bool, small: bool) -> f32 {
		let style = self.button_style(small, self.p.foreground);
		let pad = if small { 20.0 } else { 28.0 };
		(self.c.g.width(label, &style) + pad + if icon { 24.0 } else { 0.0 }).ceil()
	}

	pub fn button_width(&self, label: &str, icon: bool) -> f32 {
		self.width_of(label, icon, false)
	}

	/// Кнопка. `icon` — иконка слева, `spin` — вместо неё крутится ожидание.
	#[allow(clippy::too_many_arguments)]
	pub fn button(
		&mut self,
		id: &str,
		r: Rect,
		label: &str,
		variant: Variant,
		enabled: bool,
		icon: Option<&str>,
		spin: bool,
	) {
		self.region(id, r, Kind::Press, enabled, true);
		let p = self.p;
		let small = r.h <= SMALL_H;
		let pressed = enabled && self.pressed(id);
		let k = if enabled { self.hover_k(id) } else { 0.0 };
		// Обычная заливка, под указателем, нажатая и цвет надписи.
		let (bg, over, down, fg) = match variant {
			Variant::Primary => (
				p.primary,
				p.primary_hover,
				p.primary_press,
				p.primary_foreground,
			),
			Variant::Quiet => (
				p.control.alpha(0.0),
				p.control,
				p.control_press,
				p.muted_foreground.lerp(p.foreground, k),
			),
			Variant::Control => (p.control, p.control_hover, p.control_press, p.foreground),
			Variant::Destructive => (
				p.destructive_soft,
				p.destructive_soft_hover,
				p.destructive_soft_hover,
				p.destructive,
			),
		};
		let before = self.c.opacity;
		if !enabled {
			self.c.opacity *= 0.45;
		}
		let radius = if small { 8.0 } else { 10.0 };
		let bg = if pressed { down } else { bg.lerp(over, k) };
		self.c.fill_round(r, radius, bg);
		// Надпись гаснет вместе с заливкой, а не поверх неё, иначе её не прочитать.
		self.c.opacity = before;
		let fg = if enabled {
			fg
		} else {
			p.background.lerp(fg, 0.45)
		};
		let style = self.button_style(small, fg);
		let tw = self.c.g.width(label, &style);
		let icon_w = if icon.is_some() || spin { 24.0 } else { 0.0 };
		let left = r.x + (r.w - tw - icon_w) / 2.0;
		let iy = r.y + (r.h - 16.0) / 2.0;
		if spin {
			self.spinner(left, iy, 16.0, fg);
		} else if let Some(name) = icon {
			if name == "play" {
				self.c.icon_filled(name, left, iy, 16.0, fg);
			} else {
				self.c.icon(name, left, iy, 16.0, fg, 0.0);
			}
		}
		self.c
			.text_mid(label, Rect::new(left + icon_w, r.y, tw + 2.0, r.h), &style);
		if self.focused(id) {
			self.ring(r, radius);
		}
	}

	pub fn spinner(&mut self, x: f32, y: f32, size: f32, color: Color) {
		let angle = ((self.now % 1.0) * 360.0) as f32;
		self.c.icon("loader-circle", x, y, size, color, angle);
		self.animating = true;
	}

	fn check_mark(&self, b: Rect, checked: bool, hover: bool) {
		let p = self.p;
		if checked {
			self.c.fill_round(b, 5.0, p.primary);
			self.c.icon(
				"check",
				b.x + 3.0,
				b.y + 3.0,
				12.0,
				p.primary_foreground,
				0.0,
			);
		} else {
			let edge = if hover {
				p.foreground
			} else {
				p.control_strong
			};
			self.c.stroke_round(b, 5.0, 1.5, edge);
		}
	}

	/// Флажок с подписью в строке высотой 32.
	pub fn checkbox(&mut self, id: &str, x: f32, y: f32, label: &str, checked: bool) {
		let style = self.style(14.0, 20.0, Weight::Regular, self.p.foreground);
		let w = self.c.g.width(label, &style).ceil();
		self.region(id, Rect::new(x, y, 28.0 + w, 32.0), Kind::Press, true, true);
		let b = Rect::new(x, y + 7.0, 18.0, 18.0);
		self.check_mark(b, checked, self.hovered(id));
		self.c
			.text_mid(label, Rect::new(x + 28.0, y, w + 2.0, 32.0), &style);
		if self.focused(id) {
			self.ring(b, 5.0);
		}
	}

	/// Плитка: заголовок и пояснение.
	fn tile_text(&self, r: Rect, title: &str, text: &str) {
		let p = self.p;
		let top = r.y + (r.h - 38.0) / 2.0;
		self.c.text(
			title,
			Rect::new(r.x + 48.0, top, r.w - 64.0, 20.0),
			&self.style(14.0, 20.0, Weight::SemiBold, p.foreground),
		);
		self.c.text(
			text,
			Rect::new(r.x + 48.0, top + 20.0, r.w - 64.0, 18.0),
			&self.style(13.0, 18.0, Weight::Regular, p.muted_foreground),
		);
	}

	/// Плитка-вариант с радио. Выбранная обведена.
	pub fn choice(&mut self, id: &str, r: Rect, title: &str, text: &str, selected: bool) {
		// Плитки обходятся стрелками, для Tab это одна остановка.
		self.region(id, r, Kind::Press, true, selected);
		let p = self.p;
		let hover = self.hovered(id);
		let k = self.hover_k(id);
		let mark = Rect::new(r.x + 16.0, r.y + (r.h - 18.0) / 2.0, 18.0, 18.0);
		if selected {
			self.c.fill_round(r, 12.0, p.primary_soft);
			self.c.stroke_round(r, 12.0, 2.0, p.primary);
			self.c.fill_round(mark, 6.0, p.primary);
			self.c
				.fill_round(mark.inset(5.0), 2.5, p.primary_foreground);
		} else {
			self.c
				.fill_round(r, 12.0, p.control.lerp(p.control_hover, k));
			let edge = if hover {
				p.foreground
			} else {
				p.control_strong
			};
			self.c.stroke_round(mark, 6.0, 1.5, edge);
		}
		self.tile_text(r, title, text);
		if self.focused(id) {
			self.ring(r, 12.0);
		}
	}

	/// Плитка с флажком.
	pub fn check_tile(&mut self, id: &str, r: Rect, title: &str, text: &str, checked: bool) {
		self.region(id, r, Kind::Press, true, true);
		let p = self.p;
		let hover = self.hovered(id);
		let k = self.hover_k(id);
		self.c
			.fill_round(r, 12.0, p.control.lerp(p.control_hover, k));
		self.check_mark(
			Rect::new(r.x + 16.0, r.y + (r.h - 18.0) / 2.0, 18.0, 18.0),
			checked,
			hover,
		);
		self.tile_text(r, title, text);
		if self.focused(id) {
			self.ring(r, 12.0);
		}
	}

	/// Сегменты, прижатые правым краем к `right`.
	pub fn segments(&mut self, id: &str, right: f32, y: f32, items: &[&str], selected: usize) {
		let p = self.p;
		let base = self.style(13.0, 18.0, Weight::Medium, p.muted_foreground);
		let widths: Vec<f32> = items
			.iter()
			.map(|s| (self.c.g.width(s, &base) + 28.0).ceil())
			.collect();
		let total = widths.iter().sum::<f32>() + 8.0;
		let group = Rect::new(right - total, y, total, 36.0);
		self.c.fill_round(group, 10.0, p.control);
		let mut x = group.x + 4.0;
		for (i, label) in items.iter().enumerate() {
			let rid = format!("{id}:{i}");
			let r = Rect::new(x, y + 4.0, widths[i], 28.0);
			x += widths[i];
			let on = i == selected;
			self.region(&rid, r, Kind::Press, true, on);
			if on {
				self.c.fill_round(r, 6.0, p.segment_on);
			}
			let color = if on || self.hovered(&rid) {
				p.foreground
			} else {
				p.muted_foreground
			};
			let style = self
				.style(13.0, 18.0, Weight::Medium, color)
				.align(Align::Center);
			self.c.text_mid(label, r, &style);
			if self.focused(&rid) {
				self.c.stroke_round(r, 6.0, 2.0, p.primary);
			}
		}
	}

	/// Тонкая полоса с неизвестным ходом: отрезок бежит слева направо.
	pub fn wait_line(&mut self, x: f32, y: f32, w: f32) {
		let p = self.p;
		self.c.fill_round(Rect::new(x, y, w, 4.0), 2.0, p.track);
		let seg = w * 0.32;
		let left = if self.reduced {
			x + w * 0.3
		} else {
			self.animating = true;
			x - seg + (w + seg) * ((self.now % 1.4) / 1.4) as f32
		};
		let from = left.max(x);
		let to = (left + seg).min(x + w);
		if to > from {
			self.c
				.fill_round(Rect::new(from, y, to - from, 4.0), 2.0, p.primary);
		}
	}

	/// «Свернуть» и «Закрыть» 40×36 у правого края окна шириной `w`.
	pub fn window_buttons(&mut self, w: f32) {
		let p = self.p;
		let close = Rect::new(w - 48.0, 8.0, 40.0, 36.0);
		let min = Rect::new(w - 88.0, 8.0, 40.0, 36.0);
		self.region("win:min", min, Kind::Press, true, true);
		if self.hovered("win:min") {
			self.c.fill_round(min, 10.0, p.control_hover);
		}
		let (cx, cy) = (min.x + 20.0, min.y + 18.0);
		self.c
			.line(cx - 5.0, cy + 0.5, cx + 5.0, cy + 0.5, 1.0, p.foreground);
		// Щелчок в самый угол окна тоже закрывает.
		self.region(
			"win:close",
			Rect::new(close.x, 0.0, 48.0, 44.0),
			Kind::Press,
			true,
			true,
		);
		let ink = if self.hovered("win:close") {
			self.c.fill_round(close, 10.0, p.titlebar_close);
			Color::hex(0xffffff)
		} else {
			p.foreground
		};
		let (cx, cy) = (close.x + 20.0, close.y + 18.0);
		self.c
			.line(cx - 5.0, cy - 5.0, cx + 5.0, cy + 5.0, 1.0, ink);
		self.c
			.line(cx - 5.0, cy + 5.0, cx + 5.0, cy - 5.0, 1.0, ink);
		for (id, r) in [("win:min", min), ("win:close", close)] {
			if self.focused(id) {
				self.c.stroke_round(r, 10.0, 2.0, p.primary);
			}
		}
	}

	/// Кнопка-ссылка 13 px с иконкой слева.
	pub fn link(&mut self, id: &str, x: f32, y: f32, label: &str, icon: &str, color: Color) {
		let color = if self.hovered(id) {
			self.p.foreground
		} else {
			color
		};
		let style = self.style(13.0, 18.0, Weight::Medium, color);
		let w = self.c.g.width(label, &style).ceil();
		let r = Rect::new(x, y, w + 20.0, 18.0);
		self.region(id, r.inset(-3.0), Kind::Press, true, true);
		self.c.icon(icon, x, y + 2.0, 14.0, color, 0.0);
		self.c
			.text(label, Rect::new(x + 20.0, y, w + 2.0, 18.0), &style);
		if self.focused(id) {
			self.ring(r, 4.0);
		}
	}

	/// Поле с путём только для чтения.
	pub fn path_field(&self, r: Rect, path: &str, error: bool) {
		let p = self.p;
		self.c.fill_round(r, 10.0, p.control);
		if error {
			self.c.stroke_round(r, 10.0, 1.0, p.destructive);
		}
		let style = self.style(13.0, 18.0, Weight::Regular, p.foreground).mono();
		let inner = Rect::new(r.x + 12.0, r.y, r.w - 24.0, r.h);
		self.c
			.text_mid(&self.fit_path(path, &style, inner.w), inner, &style);
	}

	pub fn fit_path(&self, path: &str, style: &TextStyle, w: f32) -> String {
		short_path(path, |s| self.c.g.width(s, style) <= w)
	}

	/// Ошибка: заголовок, текст, «Подробнее». Возвращает, на сколько прокручиваются подробности.
	#[allow(clippy::too_many_arguments)]
	pub fn error_block(
		&mut self,
		x: f32,
		y: f32,
		w: f32,
		title: &str,
		text: &str,
		details: Option<&str>,
		open: bool,
		scroll: f32,
		copied: bool,
	) -> f32 {
		let p = self.p;
		self.c
			.icon("octagon-x", x, y + 3.0, 18.0, p.destructive, 0.0);
		self.c.text(
			title,
			Rect::new(x + 26.0, y, w - 26.0, 24.0),
			&self.style(16.0, 24.0, Weight::SemiBold, p.destructive),
		);
		let mut cy = y + 32.0;
		cy += self.c.text(
			text,
			Rect::new(x, cy, w.min(440.0), 200.0),
			&self
				.style(14.0, 20.0, Weight::Regular, p.muted_foreground)
				.wrap(),
		) + 14.0;
		let Some(details) = details else {
			return 0.0;
		};
		let chevron = if open {
			"chevron-down"
		} else {
			"chevron-right"
		};
		let label = self.t("common.details");
		self.link("details", x, cy, label, chevron, p.muted_foreground);
		if !open {
			return 0.0;
		}
		cy += 26.0;
		let style = self
			.style(12.0, 18.0, Weight::Regular, p.foreground)
			.mono()
			.wrap();
		let (_, th) = self.c.g.measure(details, &style, w - 28.0);
		let shown = th.min(108.0);
		let max = th - shown;
		let scroll = scroll.min(max);
		self.c
			.fill_round(Rect::new(x, cy, w, shown + 50.0), 14.0, p.panel);
		let text = Rect::new(x + 14.0, cy + 12.0, w - 28.0, shown);
		self.c.clip(text);
		self.c.text(
			details,
			Rect::new(text.x, text.y - scroll, text.w, th),
			&style,
		);
		self.c.unclip();
		if max > 0.0 {
			let h = (shown * shown / th).max(16.0);
			let top = text.y + (shown - h) * scroll / max;
			self.c
				.fill_round(Rect::new(x + w - 8.0, top, 4.0, h), 2.0, p.control_strong);
		}
		let (copy, icon) = if copied {
			(self.t("common.copied"), "check")
		} else {
			(self.t("common.copy"), "copy")
		};
		self.link(
			"copy",
			x + 14.0,
			cy + 12.0 + shown + 8.0,
			copy,
			icon,
			p.primary_text,
		);
		max
	}

	/// Список строк в блоке. Возвращает высоту.
	pub fn list(&mut self, x: f32, y: f32, w: f32, row_h: f32, rows: &[Row]) -> f32 {
		let p = self.p;
		let height = rows.len() as f32 * row_h + 8.0;
		self.c.fill_round(Rect::new(x, y, w, height), 14.0, p.panel);
		let base = self.c.opacity;
		for (i, row) in rows.iter().enumerate() {
			let r = Rect::new(x + 14.0, y + 4.0 + i as f32 * row_h, w - 28.0, row_h);
			if row.status == Some(Status::Waiting) {
				self.c.opacity = base * 0.6;
			}
			let mid = r.y + (r.h - 18.0) / 2.0;
			let mut left = r.x;
			if let Some(icon) = row.icon {
				self.c.icon(icon, left, mid, 18.0, p.muted_foreground, 0.0);
				left += 30.0;
			}
			let style = self.style(14.0, 20.0, Weight::Medium, p.foreground);
			let tw = self.c.g.width(row.title, &style).ceil() + 1.0;
			self.c
				.text_mid(row.title, Rect::new(left, r.y, tw, r.h), &style);
			left += tw + 12.0;
			let mut right = r.right();
			let sx = right - 18.0;
			let mark = match row.status {
				Some(Status::Ok) => Some(("circle-check", p.success)),
				Some(Status::Warn) => Some(("triangle-exclamation-point", p.warning)),
				Some(Status::Error) => Some(("octagon-x", p.destructive)),
				Some(Status::Running) => {
					self.spinner(sx, mid, 18.0, p.primary_text);
					right = sx - 12.0;
					None
				}
				_ => None,
			};
			if let Some((name, color)) = mark {
				self.c.icon(name, sx, mid, 18.0, color, 0.0);
				right = sx - 12.0;
			}
			if let Some((id, label)) = row.action {
				let bw = self.width_of(label, false, true);
				let b = Rect::new(right - bw, r.y + (r.h - SMALL_H) / 2.0, bw, SMALL_H);
				self.button(id, b, label, Variant::Control, true, None, false);
				right = b.x - 12.0;
			}
			let color = match row.status {
				Some(Status::Error) => p.destructive,
				Some(Status::Warn) => p.warning,
				_ => p.muted_foreground,
			};
			self.c.text_mid(
				&row.value,
				Rect::new(left, r.y, right - left, r.h),
				&self
					.style(13.0, 18.0, Weight::Regular, color)
					.align(Align::End),
			);
			self.c.opacity = base;
		}
		height
	}
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
	Waiting,
	Running,
	Ok,
	Warn,
	Error,
}

/// Путь, который влезает по `fits`: сначала пропускаем папки в середине, потом знаки.
pub fn short_path(path: &str, fits: impl Fn(&str) -> bool) -> String {
	if fits(path) {
		return path.to_owned();
	}
	let parts: Vec<&str> = path.split('\\').collect();
	for (head, tail) in [(3, 2), (2, 2), (1, 2), (1, 1)] {
		if parts.len() > head + tail {
			let s = format!(
				"{}\\…\\{}",
				parts[..head].join("\\"),
				parts[parts.len() - tail..].join("\\")
			);
			if fits(&s) {
				return s;
			}
		}
	}
	let mut max = path.chars().count();
	while max > 8 {
		max -= 1;
		let s = middle_ellipsis(path, max);
		if fits(&s) {
			return s;
		}
	}
	middle_ellipsis(path, 8)
}

fn middle_ellipsis(path: &str, max: usize) -> String {
	let chars: Vec<char> = path.chars().collect();
	if chars.len() <= max || max < 8 {
		return path.to_owned();
	}
	let tail = max * 3 / 5;
	let head = max - tail - 1;
	let mut s: String = chars[..head].iter().collect();
	s.push('…');
	s.extend(&chars[chars.len() - tail..]);
	s
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn shortens_paths_by_folders() {
		let max = |n: usize| move |s: &str| s.chars().count() <= n;
		let path = r"C:\Users\someone\AppData\Local\Programs\LeeLauncher";
		assert_eq!(short_path(r"C:\a", max(20)), r"C:\a");
		assert_eq!(
			short_path(path, max(45)),
			r"C:\Users\someone\…\Programs\LeeLauncher"
		);
		assert_eq!(short_path(path, max(26)), r"C:\…\Programs\LeeLauncher");
		assert_eq!(short_path(path, max(17)), r"C:\…\LeeLauncher");
	}

	#[test]
	fn shortens_long_names_by_letters() {
		let s = short_path(&format!(r"C:\{}", "x".repeat(200)), |s| {
			s.chars().count() <= 30
		});
		assert_eq!(s.chars().count(), 30);
		assert!(s.starts_with(r"C:\") && s.contains('…'));
	}
}
