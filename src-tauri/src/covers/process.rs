//! Проверка и подготовка картинки: формат по содержимому, размер из заголовка до распаковки,
//! распаковка с лимитом памяти, на выходе — свои JPEG и PNG без чужих метаданных.

use std::io::{Cursor, Read};
use std::path::Path;

use image::codecs::gif::GifDecoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::webp::WebPDecoder;
use image::imageops::FilterType;
use image::{
	AnimationDecoder, DynamicImage, ExtendedColorType, ImageDecoder, ImageEncoder, ImageFormat,
	ImageReader, Limits, RgbImage, RgbaImage,
};

/// Файл с диска.
pub const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
/// Иконка модпака по адресу.
pub const MAX_URL_BYTES: u64 = 2 * 1024 * 1024;
pub const MAX_SIDE: u32 = 8000;
/// 8000 × 8000 RGBA.
const MAX_ALLOC: u64 = 256 * 1024 * 1024;
const MIN_IMAGE_LONG: u32 = 640;
const MIN_IMAGE_SHORT: u32 = 360;
const MIN_ICON: u32 = 64;
/// Иконки модпаков бывают мельче, чем свои картинки.
const MIN_PACK_ICON: u32 = 32;
const SQUARE_RATIO: f64 = 1.25;
const BIG_SIDE: u32 = 2560;
const SMALL_SIDE: u32 = 960;
const ICON_SIDE: u32 = 512;
const BLUR_SIZE: (u32, u32) = (480, 270);
const BLUR_SIGMA: f32 = 24.0;
/// Фон под прозрачностью: обложки одинаково тёмные в обеих темах.
const BACKDROP: [u8; 3] = [0x11, 0x11, 0x13];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rejection {
	Format,
	TooSmall,
	TooLarge,
	Corrupt,
}

impl Rejection {
	pub fn details(self) -> &'static str {
		match self {
			Self::Format => "format",
			Self::TooSmall => "too_small",
			Self::TooLarge => "too_large",
			Self::Corrupt => "corrupt",
		}
	}
}

/// Что из картинки сделать.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
	/// Своя картинка: «Картинка» и (если почти квадратная) «Значок».
	Any,
	/// Иконка модпака: только «Значок», не квадратная обрезается по центру.
	PackIcon,
}

impl Kind {
	pub fn tag(self) -> &'static [u8] {
		match self {
			Self::Any => b"any\0",
			Self::PackIcon => b"pack\0",
		}
	}
}

pub struct Prepared {
	/// После поворота по EXIF.
	pub width: u32,
	pub height: u32,
	pub square: bool,
	pub low_res: bool,
	pub animated: bool,
	/// Большой и малый JPEG.
	pub image: Option<(Vec<u8>, Vec<u8>)>,
	/// PNG значка и размытый фон JPEG.
	pub icon: Option<(Vec<u8>, Vec<u8>)>,
}

/// Читает обычный файл не больше `max` байт.
pub fn read_file(path: &Path, max: u64) -> Result<Vec<u8>, Rejection> {
	let meta = std::fs::symlink_metadata(path).map_err(|_| Rejection::Corrupt)?;
	if !meta.is_file() {
		return Err(Rejection::Corrupt);
	}
	if meta.len() > max {
		return Err(Rejection::TooLarge);
	}
	let file = std::fs::File::open(path).map_err(|_| Rejection::Corrupt)?;
	// Устройства вроде `NUL` и каналы открываются, но файлами не являются.
	if !file.metadata().is_ok_and(|m| m.is_file()) {
		return Err(Rejection::Corrupt);
	}
	let mut bytes = Vec::new();
	file.take(max + 1)
		.read_to_end(&mut bytes)
		.map_err(|_| Rejection::Corrupt)?;
	if bytes.len() as u64 > max {
		return Err(Rejection::TooLarge);
	}
	Ok(bytes)
}

pub(crate) fn format_of(bytes: &[u8]) -> Result<ImageFormat, Rejection> {
	match image::guess_format(bytes) {
		Ok(f @ (ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Gif)) => {
			Ok(f)
		}
		_ => Err(Rejection::Format),
	}
}

fn reader(bytes: &[u8], format: ImageFormat) -> ImageReader<Cursor<&[u8]>> {
	let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
	let mut limits = Limits::default();
	limits.max_image_width = Some(MAX_SIDE);
	limits.max_image_height = Some(MAX_SIDE);
	limits.max_alloc = Some(MAX_ALLOC);
	reader.limits(limits);
	reader
}

fn decode_error(err: image::ImageError) -> Rejection {
	match err {
		image::ImageError::Limits(_) => Rejection::TooLarge,
		_ => Rejection::Corrupt,
	}
}

/// Размер из заголовка, без распаковки.
pub fn header_size(bytes: &[u8]) -> Result<(u32, u32), Rejection> {
	let format = format_of(bytes)?;
	let (w, h) = ImageReader::with_format(Cursor::new(bytes), format)
		.into_dimensions()
		.map_err(|_| Rejection::Corrupt)?;
	if w == 0 || h == 0 {
		return Err(Rejection::Corrupt);
	}
	if w > MAX_SIDE || h > MAX_SIDE {
		return Err(Rejection::TooLarge);
	}
	Ok((w, h))
}

fn is_animated(bytes: &[u8], format: ImageFormat) -> bool {
	match format {
		ImageFormat::Gif => GifDecoder::new(Cursor::new(bytes))
			.map(|d| d.into_frames().take(2).filter_map(Result::ok).count() > 1)
			.unwrap_or(false),
		ImageFormat::WebP => WebPDecoder::new(Cursor::new(bytes)).is_ok_and(|d| d.has_animation()),
		_ => false,
	}
}

pub(crate) fn decode(bytes: &[u8], format: ImageFormat) -> Result<DynamicImage, Rejection> {
	let mut decoder = reader(bytes, format).into_decoder().map_err(decode_error)?;
	if decoder.total_bytes() > MAX_ALLOC {
		return Err(Rejection::TooLarge);
	}
	let orientation = decoder.orientation().ok();
	let mut image = DynamicImage::from_decoder(decoder).map_err(decode_error)?;
	if let Some(orientation) = orientation {
		image.apply_orientation(orientation);
	}
	Ok(image)
}

pub fn prepare(bytes: &[u8], kind: Kind) -> Result<Prepared, Rejection> {
	let format = format_of(bytes)?;
	header_size(bytes)?;
	let image = decode(bytes, format)?;
	let (width, height) = (image.width(), image.height());
	if width == 0 || height == 0 {
		return Err(Rejection::Corrupt);
	}
	let long = width.max(height);
	let short = width.min(height);
	let square = f64::from(long) / f64::from(short) <= SQUARE_RATIO;
	let (can_image, can_icon) = match kind {
		Kind::Any => (
			long >= MIN_IMAGE_LONG && short >= MIN_IMAGE_SHORT,
			square && short >= MIN_ICON,
		),
		Kind::PackIcon => (false, short >= MIN_PACK_ICON),
	};
	if !can_image && !can_icon {
		return Err(Rejection::TooSmall);
	}
	let image_files = if can_image {
		let flat = flatten(&image.to_rgba8());
		Some((
			encode_jpeg(&fit(&flat, BIG_SIDE), 85)?,
			encode_jpeg(&fit(&flat, SMALL_SIDE), 85)?,
		))
	} else {
		None
	};
	let icon_files = if can_icon {
		let side = short;
		let square_image = image.crop_imm((width - side) / 2, (height - side) / 2, side, side);
		let icon_side = side.min(ICON_SIDE);
		let icon = square_image
			.resize_exact(icon_side, icon_side, FilterType::Lanczos3)
			.to_rgba8();
		let backdrop = DynamicImage::ImageRgb8(flatten(&icon))
			.resize_to_fill(BLUR_SIZE.0, BLUR_SIZE.1, FilterType::Triangle)
			.fast_blur(BLUR_SIGMA)
			.to_rgb8();
		Some((encode_png(&icon)?, encode_jpeg(&darken(backdrop), 80)?))
	} else {
		None
	};
	Ok(Prepared {
		width,
		height,
		square,
		low_res: short < 720 || long < 1280,
		animated: is_animated(bytes, format),
		image: image_files,
		icon: icon_files,
	})
}

fn flatten(image: &RgbaImage) -> RgbImage {
	RgbImage::from_fn(image.width(), image.height(), |x, y| {
		let p = image.get_pixel(x, y).0;
		let a = u32::from(p[3]);
		let mix = |c: u8, bg: u8| ((u32::from(c) * a + u32::from(bg) * (255 - a)) / 255) as u8;
		image::Rgb([
			mix(p[0], BACKDROP[0]),
			mix(p[1], BACKDROP[1]),
			mix(p[2], BACKDROP[2]),
		])
	})
}

/// Длинная сторона не больше `side`; меньшие картинки не увеличиваются.
fn fit(image: &RgbImage, side: u32) -> RgbImage {
	let (w, h) = image.dimensions();
	let long = w.max(h);
	if long <= side {
		return image.clone();
	}
	let scale = f64::from(side) / f64::from(long);
	let nw = ((f64::from(w) * scale).round() as u32).max(1);
	let nh = ((f64::from(h) * scale).round() as u32).max(1);
	image::imageops::resize(image, nw, nh, FilterType::Lanczos3)
}

/// Затемнение фона значка на 25 %.
fn darken(mut image: RgbImage) -> RgbImage {
	for p in image.pixels_mut() {
		for c in &mut p.0 {
			*c = (u32::from(*c) * 3 / 4) as u8;
		}
	}
	image
}

fn encode_jpeg(image: &RgbImage, quality: u8) -> Result<Vec<u8>, Rejection> {
	let mut out = Vec::new();
	JpegEncoder::new_with_quality(&mut out, quality)
		.write_image(
			image.as_raw(),
			image.width(),
			image.height(),
			ExtendedColorType::Rgb8,
		)
		.map_err(|_| Rejection::Corrupt)?;
	Ok(out)
}

fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, Rejection> {
	let mut out = Vec::new();
	PngEncoder::new(&mut out)
		.write_image(
			image.as_raw(),
			image.width(),
			image.height(),
			ExtendedColorType::Rgba8,
		)
		.map_err(|_| Rejection::Corrupt)?;
	Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
	use super::*;

	pub fn png(width: u32, height: u32, alpha: u8) -> Vec<u8> {
		let image = RgbaImage::from_pixel(width, height, image::Rgba([200, 30, 30, alpha]));
		encode_png(&image).unwrap()
	}

	fn jpeg(width: u32, height: u32) -> Vec<u8> {
		encode_jpeg(
			&RgbImage::from_pixel(width, height, image::Rgb([1, 2, 3])),
			90,
		)
		.unwrap()
	}

	fn gif(width: u32, height: u32, frames: usize) -> Vec<u8> {
		let mut out = Vec::new();
		{
			let mut encoder = image::codecs::gif::GifEncoder::new(&mut out);
			for i in 0..frames {
				let frame =
					RgbaImage::from_pixel(width, height, image::Rgba([i as u8 * 50, 0, 0, 255]));
				encoder.encode_frame(image::Frame::new(frame)).unwrap();
			}
		}
		out
	}

	fn webp(width: u32, height: u32) -> Vec<u8> {
		let mut out = Vec::new();
		let image = RgbaImage::from_pixel(width, height, image::Rgba([10, 200, 10, 255]));
		image::codecs::webp::WebPEncoder::new_lossless(&mut out)
			.write_image(image.as_raw(), width, height, ExtendedColorType::Rgba8)
			.unwrap();
		out
	}

	fn decoded(bytes: &[u8]) -> DynamicImage {
		image::load_from_memory(bytes).unwrap()
	}

	#[test]
	fn formats() {
		let wide = prepare(&png(1920, 1080, 255), Kind::Any).unwrap();
		assert!(wide.image.is_some() && wide.icon.is_none() && !wide.square && !wide.low_res);
		let (big, small) = wide.image.unwrap();
		assert_eq!(image::guess_format(&big).unwrap(), ImageFormat::Jpeg);
		assert_eq!(decoded(&big).width(), 1920);
		assert_eq!(decoded(&small).width(), 960);

		let photo = prepare(&jpeg(4000, 1000), Kind::Any).unwrap();
		assert_eq!(decoded(&photo.image.unwrap().0).width(), BIG_SIDE);

		let web = prepare(&webp(800, 400), Kind::Any).unwrap();
		assert!(web.low_res && web.image.is_some());

		let anim = prepare(&gif(700, 400, 2), Kind::Any).unwrap();
		assert!(anim.animated && anim.image.is_some());
		let still = prepare(&gif(700, 400, 1), Kind::Any).unwrap();
		assert!(!still.animated);
	}

	#[test]
	fn square_gets_both_views() {
		let p = prepare(&png(1024, 1000, 255), Kind::Any).unwrap();
		assert!(p.square && p.image.is_some());
		let (icon, blur) = p.icon.unwrap();
		assert_eq!(decoded(&icon).width(), ICON_SIDE);
		assert_eq!(decoded(&icon).height(), ICON_SIDE);
		let blur = decoded(&blur);
		assert_eq!((blur.width(), blur.height()), BLUR_SIZE);

		let small = prepare(&png(64, 64, 255), Kind::Any).unwrap();
		assert!(small.image.is_none() && small.icon.is_some());
	}

	#[test]
	fn rejects() {
		assert_eq!(
			prepare(&png(500, 300, 255), Kind::Any).err(),
			Some(Rejection::TooSmall)
		);
		assert_eq!(
			prepare(&png(48, 48, 255), Kind::Any).err(),
			Some(Rejection::TooSmall)
		);
		assert_eq!(
			prepare(b"GIF? not really", Kind::Any).err(),
			Some(Rejection::Format)
		);
		assert_eq!(
			prepare(b"<svg xmlns='http://www.w3.org/2000/svg'/>", Kind::Any).err(),
			Some(Rejection::Format)
		);
		let mut broken = png(700, 400, 255);
		broken.truncate(60);
		assert_eq!(prepare(&broken, Kind::Any).err(), Some(Rejection::Corrupt));
	}

	/// Заявлено 60000 × 60000 в маленьком файле: отказ по заголовку, без распаковки.
	#[test]
	fn bomb_by_header() {
		let mut bytes = png(1, 1, 255);
		bytes[16..20].copy_from_slice(&60000u32.to_be_bytes());
		bytes[20..24].copy_from_slice(&60000u32.to_be_bytes());
		// Контрольная сумма IHDR верная: отказ именно по размеру.
		let mut crc = flate2::Crc::new();
		crc.update(&bytes[12..29]);
		bytes[29..33].copy_from_slice(&crc.sum().to_be_bytes());
		assert_eq!(header_size(&bytes).err(), Some(Rejection::TooLarge));
		assert_eq!(prepare(&bytes, Kind::Any).err(), Some(Rejection::TooLarge));
	}

	#[test]
	fn transparency_is_filled() {
		let p = prepare(&png(800, 400, 0), Kind::Any).unwrap();
		let big = decoded(&p.image.unwrap().0).to_rgb8();
		let px = big.get_pixel(400, 200).0;
		for (c, bg) in px.iter().zip(BACKDROP) {
			assert!(c.abs_diff(bg) <= 3, "{px:?}");
		}
	}

	#[test]
	fn pack_icon_is_cropped() {
		let p = prepare(&png(96, 48, 255), Kind::PackIcon).unwrap();
		assert!(p.image.is_none());
		let icon = decoded(&p.icon.unwrap().0);
		assert_eq!((icon.width(), icon.height()), (48, 48));
		assert_eq!(
			prepare(&png(16, 16, 255), Kind::PackIcon).err(),
			Some(Rejection::TooSmall)
		);
	}

	/// JPEG с поворотом 6 в EXIF: ширина и высота меняются местами.
	#[test]
	fn exif_rotation() {
		let base = jpeg(800, 600);
		// APP1 сразу после SOI: Exif, TIFF II, один тег Orientation = 6.
		let mut tiff = Vec::new();
		tiff.extend_from_slice(b"II*\0");
		tiff.extend_from_slice(&8u32.to_le_bytes());
		tiff.extend_from_slice(&1u16.to_le_bytes());
		tiff.extend_from_slice(&0x0112u16.to_le_bytes());
		tiff.extend_from_slice(&3u16.to_le_bytes());
		tiff.extend_from_slice(&1u32.to_le_bytes());
		tiff.extend_from_slice(&6u16.to_le_bytes());
		tiff.extend_from_slice(&[0, 0]);
		tiff.extend_from_slice(&0u32.to_le_bytes());
		let mut app1 = b"Exif\0\0".to_vec();
		app1.extend_from_slice(&tiff);
		let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE1];
		bytes.extend_from_slice(&((app1.len() + 2) as u16).to_be_bytes());
		bytes.extend_from_slice(&app1);
		bytes.extend_from_slice(&base[2..]);
		let p = prepare(&bytes, Kind::Any).unwrap();
		assert_eq!((p.width, p.height), (600, 800));
		// В своей копии EXIF нет.
		let big = p.image.unwrap().0;
		assert!(!big.windows(4).any(|w| w == b"Exif"));
	}

	#[test]
	fn read_file_limits() {
		let dir = tempfile::tempdir().unwrap();
		let path = dir.path().join("a.png");
		std::fs::write(&path, png(10, 10, 255)).unwrap();
		assert!(read_file(&path, 1024 * 1024).is_ok());
		assert_eq!(read_file(&path, 10).err(), Some(Rejection::TooLarge));
		assert_eq!(read_file(dir.path(), 1024).err(), Some(Rejection::Corrupt));
	}
}
