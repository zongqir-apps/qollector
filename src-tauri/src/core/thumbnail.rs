use fast_image_resize as fir;
use fir::IntoImageView;
use image::DynamicImage;

pub const MAX_SAFE_IMAGE_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_SAFE_IMAGE_DIM: u32 = 16_384;
pub const MAX_SAFE_IMAGE_PIXELS: u64 = 64_000_000;

/// Decode an in-memory image with strict compressed size, dimension, pixel count, and decoder
/// allocation limits so decompression bombs (e.g. tiny 50000x50000 PNGs) cannot exhaust memory.
pub fn decode_image_bounded(
    bytes: &[u8],
    max_bytes: usize,
    max_dim: u32,
    max_pixels: u64,
) -> Result<DynamicImage, String> {
    if bytes.is_empty() {
        return Err("Image data is empty".to_string());
    }
    if bytes.len() > max_bytes {
        return Err(format!("Image data exceeds {} byte limit", max_bytes));
    }

    let (width, height) = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect image format: {}", e))?
        .into_dimensions()
        .map_err(|e| format!("Invalid or unsupported image header: {}", e))?;

    if width == 0 || height == 0 {
        return Err("Image has zero dimensions".to_string());
    }
    let pixels = u64::from(width).saturating_mul(u64::from(height));
    if width > max_dim || height > max_dim || pixels > max_pixels {
        return Err(format!(
            "Image dimensions {}x{} exceed safe decode limits (max {}px per side, {} pixels)",
            width, height, max_dim, max_pixels
        ));
    }

    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect image format: {}", e))?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(max_dim);
    limits.max_image_height = Some(max_dim);
    limits.max_alloc = Some(
        pixels
            .saturating_mul(8)
            .saturating_add(32 * 1024 * 1024)
            .min(512 * 1024 * 1024),
    );
    reader.limits(limits);

    reader
        .decode()
        .map_err(|e| format!("Failed to decode image: {}", e))
}

pub fn decode_image_bounded_default(bytes: &[u8]) -> Result<DynamicImage, String> {
    decode_image_bounded(
        bytes,
        MAX_SAFE_IMAGE_BYTES,
        MAX_SAFE_IMAGE_DIM,
        MAX_SAFE_IMAGE_PIXELS,
    )
}

/// Generate a thumbnail that fits within max_size x max_size, preserving aspect ratio.
/// Uses fast_image_resize with SIMD acceleration for lower memory usage and better speed.
pub fn generate_thumbnail(img: &DynamicImage, max_size: u32) -> DynamicImage {
    let (src_w, src_h) = (img.width(), img.height());
    if src_w == 0 || src_h == 0 || (src_w <= max_size && src_h <= max_size) {
        return img.clone();
    }

    let (dst_w, dst_h) = if src_w > src_h {
        let h = (max_size as f64 * src_h as f64 / src_w as f64).round() as u32;
        (max_size, h.max(1))
    } else {
        let w = (max_size as f64 * src_w as f64 / src_h as f64).round() as u32;
        (w.max(1), max_size)
    };

    let pixel_type = match img.pixel_type() {
        Some(pt) => pt,
        None => return img.thumbnail(max_size, max_size),
    };

    let mut dst_image = fir::images::Image::new(dst_w, dst_h, pixel_type);
    let mut resizer = fir::Resizer::new();

    if resizer.resize(img, &mut dst_image, None).is_err() {
        return img.thumbnail(max_size, max_size);
    }

    let buf = dst_image.into_vec();
    match pixel_type {
        fir::PixelType::U8x4 => image::RgbaImage::from_raw(dst_w, dst_h, buf)
            .map(DynamicImage::ImageRgba8)
            .unwrap_or_else(|| img.thumbnail(max_size, max_size)),
        fir::PixelType::U8x3 => image::RgbImage::from_raw(dst_w, dst_h, buf)
            .map(DynamicImage::ImageRgb8)
            .unwrap_or_else(|| img.thumbnail(max_size, max_size)),
        _ => img.thumbnail(max_size, max_size),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_png_2x2() -> Vec<u8> {
        let img = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            2,
            2,
            image::Rgba([10, 20, 30, 255]),
        ));
        let mut buf = std::io::Cursor::new(Vec::new());
        img.write_to(&mut buf, image::ImageFormat::Png).unwrap();
        buf.into_inner()
    }

    #[test]
    fn bounded_decode_accepts_valid_image_and_rejects_oversized_limits() {
        let png = sample_png_2x2();
        let decoded = decode_image_bounded(&png, 1024 * 1024, 16, 256).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (2, 2));

        assert!(decode_image_bounded(&[], 1024, 16, 256).is_err());
        assert!(decode_image_bounded(&png, 4, 16, 256).is_err());
        assert!(decode_image_bounded(&png, 1024 * 1024, 1, 256).is_err());
        assert!(decode_image_bounded(&png, 1024 * 1024, 16, 3).is_err());
    }
}
