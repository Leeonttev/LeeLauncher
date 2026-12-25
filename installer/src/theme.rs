//! Цвета светлой и тёмной темы — те же, что у лаунчера.

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Color {
	pub r: f32,
	pub g: f32,
	pub b: f32,
	pub a: f32,
}

impl Color {
	pub const fn hex(v: u32) -> Color {
		Color {
			r: ((v >> 16) & 0xff) as f32 / 255.0,
			g: ((v >> 8) & 0xff) as f32 / 255.0,
			b: (v & 0xff) as f32 / 255.0,
			a: 1.0,
		}
	}

	pub const fn hexa(v: u32, a: f32) -> Color {
		Color { a, ..Color::hex(v) }
	}

	pub fn alpha(self, a: f32) -> Color {
		Color {
			a: self.a * a,
			..self
		}
	}

	/// От `self` к `other`: `k` от 0 до 1.
	pub fn lerp(self, other: Color, k: f32) -> Color {
		let f = |a: f32, b: f32| a + (b - a) * k;
		Color {
			r: f(self.r, other.r),
			g: f(self.g, other.g),
			b: f(self.b, other.b),
			a: f(self.a, other.a),
		}
	}
}

#[derive(Clone, Copy, Debug)]
pub struct Palette {
	pub background: Color,
	pub foreground: Color,
	pub muted_foreground: Color,
	/// Блок на холсте.
	pub panel: Color,
	pub dialog: Color,
	pub scrim: Color,
	/// Заливка кнопки, поля и группы сегментов.
	pub control: Color,
	pub control_hover: Color,
	pub control_press: Color,
	/// Рамка пустого флажка и радио.
	pub control_strong: Color,
	pub segment_on: Color,
	pub track: Color,
	pub primary: Color,
	pub primary_hover: Color,
	pub primary_press: Color,
	pub primary_foreground: Color,
	pub primary_text: Color,
	pub primary_soft: Color,
	pub destructive: Color,
	pub destructive_soft: Color,
	pub destructive_soft_hover: Color,
	pub warning: Color,
	pub success: Color,
	/// Край окна там, где система его не рисует.
	pub window_edge: Color,
	pub titlebar_close: Color,
	pub brand: Color,
}

impl Palette {
	pub const LIGHT: Palette = Palette {
		background: Color::hex(0xffffff),
		foreground: Color::hex(0x242426),
		muted_foreground: Color::hex(0x68686d),
		panel: Color::hex(0xf5f5f7),
		dialog: Color::hex(0xffffff),
		scrim: Color::hexa(0x000000, 0.35),
		control: Color::hexa(0x000000, 0.05),
		control_hover: Color::hexa(0x000000, 0.09),
		control_press: Color::hexa(0x000000, 0.03),
		control_strong: Color::hex(0x828287),
		segment_on: Color::hex(0xffffff),
		track: Color::hexa(0x242426, 0.14),
		primary: Color::hex(0x0077b3),
		primary_hover: Color::hex(0x006ba1),
		primary_press: Color::hex(0x005f8f),
		primary_foreground: Color::hex(0xffffff),
		primary_text: Color::hex(0x016799),
		primary_soft: Color::hex(0xd9ebf4),
		destructive: Color::hex(0xb8231a),
		destructive_soft: Color::hexa(0xff3b30, 0.18),
		destructive_soft_hover: Color::hexa(0xff3b30, 0.24),
		warning: Color::hex(0x7a4c00),
		success: Color::hex(0x116b2e),
		window_edge: Color::hex(0xd2d2d7),
		titlebar_close: Color::hex(0xc42b1c),
		brand: Color::hex(0x028ecc),
	};

	pub const DARK: Palette = Palette {
		background: Color::hex(0x121214),
		foreground: Color::hex(0xf5f5f7),
		muted_foreground: Color::hex(0xa1a1a6),
		panel: Color::hex(0x1d1d20),
		dialog: Color::hex(0x202023),
		scrim: Color::hexa(0x000000, 0.6),
		control: Color::hexa(0xffffff, 0.07),
		control_hover: Color::hexa(0xffffff, 0.12),
		control_press: Color::hexa(0xffffff, 0.04),
		control_strong: Color::hex(0x737378),
		segment_on: Color::hexa(0xffffff, 0.13),
		track: Color::hexa(0xf5f5f7, 0.14),
		primary: Color::hex(0x32ade6),
		primary_hover: Color::hexa(0x32ade6, 0.9),
		primary_press: Color::hexa(0x32ade6, 0.8),
		primary_foreground: Color::hex(0x1d1d1f),
		primary_text: Color::hex(0x32ade6),
		primary_soft: Color::hex(0x172b36),
		destructive: Color::hex(0xff6b62),
		destructive_soft: Color::hexa(0xff6b62, 0.14),
		destructive_soft_hover: Color::hexa(0xff6b62, 0.2),
		warning: Color::hex(0xe0b04a),
		success: Color::hex(0x3fb950),
		window_edge: Color::hex(0x323236),
		titlebar_close: Color::hex(0xc42b1c),
		brand: Color::hex(0x32ade6),
	};

	pub fn get(dark: bool) -> &'static Palette {
		if dark {
			&Palette::DARK
		} else {
			&Palette::LIGHT
		}
	}
}
