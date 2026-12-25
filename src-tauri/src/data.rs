//! Nơi lưu dữ liệu: thư mục `data` nằm cạnh file chạy, cho cả bản cài lẫn bản portable.
//! Không ghi được vào đó (ổ chỉ đọc, chạy thẳng trong file zip) thì dùng thư mục người dùng như trước.

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub struct Dirs {
    /// Danh sách, nguồn phim, cài đặt.
    pub library: PathBuf,
    pub posters: PathBuf,
    /// Lịch sử xem và danh sách phim lưu tạm của giao diện. None: để mặc định.
    pub webview: Option<PathBuf>,
    /// Cookie của các trang phim đã mở.
    pub embed: PathBuf,
}

/// Thư mục người dùng mà các bản tới 0.7.3 đã dùng.
pub struct Old {
    pub roaming: PathBuf,
    pub local: PathBuf,
    pub cache: PathBuf,
}

fn writable(d: &Path) -> bool {
    let t = d.join(".thu-ghi");
    let ok = std::fs::create_dir_all(d).is_ok() && std::fs::write(&t, b"1").is_ok();
    let _ = std::fs::remove_file(&t);
    ok
}

pub fn open(exe_dir: Option<&Path>, temp: &Path, old: &Old) -> Dirs {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    // Mở file chạy ngay trong zip thì Windows giải nén ra thư mục tạm, để dữ liệu ở đó là mất.
    let root = exe_dir.filter(|d| !real(d).starts_with(real(temp))).map(|d| d.join("data")).filter(|d| writable(d));
    match root {
        Some(root) => {
            migrate(old, &root);
            Dirs { posters: root.join("posters"), webview: Some(root.join("webview")), embed: root.join("embed-profile"), library: root }
        }
        None => Dirs { library: old.roaming.clone(), posters: old.cache.join("posters"), webview: None, embed: old.local.join("embed-profile") },
    }
}

/// Chuyển dữ liệu cũ sang chỗ mới, chỉ khi chỗ mới còn trống. Bản cũ được đổi tên thay vì xoá:
/// vẫn còn để cứu, nhưng một bản portable giải nén mới sẽ không tự lấy lại nữa.
fn migrate(old: &Old, root: &Path) {
    let to = root.join("library.json");
    if to.exists() || root.join("library.bak").exists() {
        return;
    }
    let from = ["library.json", "library.bak"].map(|n| old.roaming.join(n));
    let good = from.iter().find_map(|p| std::fs::read(p).ok().filter(|b| serde_json::from_slice::<serde_json::Value>(b).is_ok()));
    let Some(good) = good else { return };
    let tmp = root.join("library.tmp");
    if std::fs::write(&tmp, &good).and_then(|_| std::fs::rename(&tmp, &to)).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return;
    }
    for (p, n) in from.iter().zip(["library.moved.json", "library.moved.bak"]) {
        let _ = std::fs::rename(p, old.roaming.join(n));
    }
    let _ = shift(&old.local.join("EBWebView"), &root.join("webview").join("EBWebView"));
    let _ = shift(&old.local.join("embed-profile"), &root.join("embed-profile"));
    // Poster tự tải lại được.
    let _ = std::fs::remove_dir_all(old.cache.join("posters"));
}

/// Dời thư mục. Khác ổ đĩa thì chép rồi xoá; chép lỗi thì giữ nguyên bản cũ.
fn shift(from: &Path, to: &Path) -> io::Result<()> {
    if !from.is_dir() || to.exists() {
        return Ok(());
    }
    if let Some(p) = to.parent() {
        std::fs::create_dir_all(p)?;
    }
    // Vừa đóng app cũ thì WebView2 có thể còn giữ file thêm một lúc.
    for _ in 0..8 {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::CrossesDevices => break,
            Err(_) => std::thread::sleep(Duration::from_millis(250)),
        }
    }
    if let Err(e) = copy(from, to) {
        let _ = std::fs::remove_dir_all(to);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(from);
    Ok(())
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let (name, kind) = (e.file_name(), e.file_type()?);
        if kind.is_dir() {
            // Bộ nhớ đệm có thể rất lớn mà không cần giữ.
            if !name.to_string_lossy().ends_with("Cache") {
                copy(&e.path(), &to.join(name))?;
            }
        } else if kind.is_file() {
            std::fs::copy(e.path(), to.join(name))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Box(PathBuf);
    impl Drop for Box {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn setup(name: &str) -> (Box, PathBuf, Old) {
        let b = std::env::temp_dir().join(format!("embed-data-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&b);
        let old = Old { roaming: b.join("Roaming/app"), local: b.join("Local/app"), cache: b.join("Local/app") };
        std::fs::create_dir_all(&old.roaming).unwrap();
        for d in ["EBWebView/Default/IndexedDB", "EBWebView/Default/Code Cache", "embed-profile", "posters"] {
            std::fs::create_dir_all(old.local.join(d)).unwrap();
            std::fs::write(old.local.join(d).join("f"), d).unwrap();
        }
        std::fs::write(old.roaming.join("library.json"), br#"{"items":[1]}"#).unwrap();
        std::fs::write(old.roaming.join("library.bak"), b"{}").unwrap();
        (Box(b.clone()), b, old)
    }
    const NO: &str = "/khong/phai/tam";

    #[test]
    fn moves_once_then_fresh_copy_is_empty() {
        let (_b, b, old) = setup("move");
        let d = open(Some(&b.join("p1")), Path::new(NO), &old);
        assert_eq!(d.library, b.join("p1/data"));
        assert_eq!(std::fs::read(d.library.join("library.json")).unwrap(), br#"{"items":[1]}"#);
        assert!(b.join("p1/data/webview/EBWebView/Default/IndexedDB/f").exists() && d.embed.join("f").exists());
        assert!(!old.roaming.join("library.json").exists() && old.roaming.join("library.moved.json").exists());
        assert!(!old.local.join("EBWebView").exists() && !old.local.join("posters").exists());
        // Mở lại không đụng gì; bản giải nén khác bắt đầu trống.
        std::fs::write(d.library.join("library.json"), b"[2]").unwrap();
        open(Some(&b.join("p1")), Path::new(NO), &old);
        assert_eq!(std::fs::read(d.library.join("library.json")).unwrap(), b"[2]");
        let d2 = open(Some(&b.join("p2")), Path::new(NO), &old);
        assert!(!d2.library.join("library.json").exists());
    }

    #[test]
    fn broken_or_unusable_places() {
        let (_b, b, old) = setup("bad");
        // Chạy từ thư mục tạm, hoặc không ghi được: giữ chỗ cũ, không động vào dữ liệu.
        std::fs::write(b.join("file"), b"").unwrap();
        std::fs::create_dir_all(b.join("p")).unwrap();
        for d in [open(Some(&b.join("p")), &b, &old), open(Some(&b.join("file")), Path::new(NO), &old), open(None, &b, &old)] {
            assert_eq!(d.library, old.roaming);
            assert!(d.webview.is_none() && old.roaming.join("library.json").exists() && old.local.join("EBWebView").exists());
        }
        // library.json hỏng thì lấy bản lưu trước.
        std::fs::write(old.roaming.join("library.json"), b"{hong").unwrap();
        let d = open(Some(&b.join("p")), Path::new(NO), &old);
        assert_eq!(std::fs::read(d.library.join("library.json")).unwrap(), b"{}");
    }

    #[test]
    fn copies_across_drives_without_cache() {
        let (_b, b, old) = setup("copy");
        copy(&old.local.join("EBWebView"), &b.join("x")).unwrap();
        assert!(b.join("x/Default/IndexedDB/f").exists() && !b.join("x/Default/Code Cache").exists());
    }
}
