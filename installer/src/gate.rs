//! Какие нажатия принимать, когда экран только что сменился.

/// Новый экран должен побыть на виду, прежде чем его кнопки начнут работать.
const SETTLE: f64 = 0.25;
/// Насколько может сдвинуться курсор между щелчками двойного щелчка.
const NEAR: f32 = 8.0;

/// Кнопки соседних экранов стоят на одном месте, и второй щелчок двойного попадает
/// в кнопку, которую человек ещё не видел.
#[derive(Default)]
pub struct Gate {
	/// Когда нарисован текущий экран.
	shown: Option<f64>,
	/// Прошлое принятое нажатие: время и место (у клавиатуры места нет).
	last: Option<(f64, Option<(f32, f32)>)>,
	/// После прошлого принятого нажатия экран сменился.
	changed: bool,
}

impl Gate {
	/// Экран сменился, но ещё не нарисован.
	pub fn changed(&mut self) {
		self.shown = None;
		self.changed = true;
	}

	/// Кадр нарисован.
	pub fn drawn(&mut self, now: f64) {
		self.shown.get_or_insert(now);
	}

	/// Принять нажатие? `double` — время двойного щелчка в Windows.
	pub fn press(&mut self, now: f64, at: Option<(f32, f32)>, double: f64) -> bool {
		let settled = self.shown.is_some_and(|s| now - s >= SETTLE);
		let repeated = self.changed
			&& self.last.is_some_and(|(t, p)| {
				let near = match (p, at) {
					(Some(a), Some(b)) => (a.0 - b.0).abs() <= NEAR && (a.1 - b.1).abs() <= NEAR,
					(None, None) => true,
					_ => false,
				};
				near && now - t <= double
			});
		let ok = settled && !repeated;
		if ok {
			self.changed = false;
			self.last = Some((now, at));
		}
		ok
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const AT: Option<(f32, f32)> = Some((700.0, 440.0));

	fn shown() -> Gate {
		let mut g = Gate::default();
		g.drawn(0.0);
		g
	}

	#[test]
	fn second_click_does_not_reach_the_new_screen() {
		let mut g = shown();
		assert!(g.press(1.0, AT, 0.5));
		g.changed();
		// Новый экран ещё не нарисован.
		assert!(!g.press(1.01, AT, 0.5));
		g.drawn(1.02);
		assert!(!g.press(1.1, AT, 0.5));
		// Медленный двойной щелчок: экран уже виден, но это тот же щелчок.
		assert!(!g.press(1.45, AT, 0.5));
		// Отклонённые нажатия срок не продлевают.
		assert!(g.press(1.55, AT, 0.5));
	}

	#[test]
	fn clicks_on_the_same_screen_all_count() {
		let mut g = shown();
		assert!(g.press(1.0, AT, 0.5) && g.press(1.1, AT, 0.5));
	}

	#[test]
	fn another_button_works_after_a_short_pause() {
		let mut g = shown();
		assert!(g.press(1.0, AT, 0.5));
		g.changed();
		g.drawn(1.0);
		assert!(!g.press(1.1, Some((300.0, 200.0)), 0.5));
		assert!(g.press(1.4, Some((400.0, 200.0)), 0.5));
	}

	#[test]
	fn repeated_enter_is_ignored_too() {
		let mut g = shown();
		assert!(g.press(1.0, None, 0.5));
		g.changed();
		g.drawn(1.0);
		assert!(!g.press(1.3, None, 0.5));
		assert!(g.press(1.9, None, 0.5));
	}
}
