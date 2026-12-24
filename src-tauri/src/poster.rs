//! Thu nhỏ poster trong Rust để giao diện không phải giữ ảnh gốc trong bộ nhớ.

use image::{imageops::FilterType, ImageReader, Limits};
use std::io::Cursor;
use std::path::Path;
use std::time::Duration;

/// Trả về điểm ảnh RGBA đúng cỡ w x h, cắt giữa cho vừa khung.
pub fn shrink(bytes: &[u8], w: u32, h: u32) -> Result<Vec<u8>, String> {
    let mut r = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|e| e.to_string())?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(8000);
    limits.max_image_height = Some(8000);
    limits.max_alloc = Some(200 << 20);
    r.limits(limits);
    let img = r.decode().map_err(|e| e.to_string())?;
    // thumbnail_exact rất nhanh nhưng thô, nên thu về gấp đôi trước rồi mới lọc mịn.
    let img = if img.width() > w * 4 && img.height() > h * 4 {
        let k = f64::max(f64::from(w * 2) / f64::from(img.width()), f64::from(h * 2) / f64::from(img.height()));
        img.thumbnail_exact((f64::from(img.width()) * k).ceil() as u32, (f64::from(img.height()) * k).ceil() as u32)
    } else {
        img
    };
    Ok(img.resize_to_fill(w, h, FilterType::Triangle).into_rgba8().into_raw())
}

/// Xoá ảnh nhỏ đã lưu quá 14 ngày.
pub fn prune(dir: &Path) {
    let Ok(files) = std::fs::read_dir(dir) else { return };
    for f in files.flatten() {
        let age = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if age.is_some_and(|a| a > Duration::from_secs(14 * 24 * 3600)) {
            let _ = std::fs::remove_file(f.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shrinks_and_crops() {
        let mut big = image::RgbImage::from_pixel(1000, 1500, image::Rgb([200, 30, 30]));
        for y in 0..1500 {
            for x in 0..20 {
                big.put_pixel(x, y, image::Rgb([0, 0, 255]));
            }
        }
        let mut png = Vec::new();
        big.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let out = shrink(&png, 42, 60).unwrap();
        assert_eq!(out.len(), 42 * 60 * 4);
        let mid = &out[(30 * 42 + 21) * 4..][..4];
        assert_eq!(mid, [200, 30, 30, 255]);
        assert!(shrink(b"khong phai anh", 42, 60).is_err());
    }
}
