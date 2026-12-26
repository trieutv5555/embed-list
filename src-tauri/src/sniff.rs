//! Các phép nhận dạng link mà phần máy cần. Việc chọn link phát nằm ở ui/finder.js, dùng chung mọi nền tảng.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Stream {
    pub url: String,
    pub referer: String,
    pub user_agent: String,
    pub origin: String,
    pub cookie: String,
}

/// Link thuộc một trong các tên miền `ads`, kể cả tên miền con.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_ad(url: &str, ads: &[String]) -> bool {
    let Ok(u) = url::Url::parse(url) else { return false };
    let Some(h) = u.host_str() else { return false };
    ads.iter().any(|a| h == a || h.strip_suffix(a.as_str()).is_some_and(|p| p.ends_with('.')))
}

/// Đã đọc đủ phần đầu của một link để biết nó là gì chưa: danh sách phát thì lấy trọn, video thì tới chỗ ghi độ dài.
pub fn enough(b: &[u8]) -> bool {
    let has = |at: &[u8], w: &[u8]| at.windows(w.len()).position(|x| x == w);
    let start = &b[..b.len().min(2000)];
    if has(start, b"#EXTM3U").is_some() || has(start, b"<MPD").is_some() {
        return b.len() >= 2 << 20;
    }
    if b.len() > 8 && matches!(&b[4..8], b"ftyp" | b"moov") {
        return b.len() >= 64 << 10 || has(b, b"mvhd").is_some_and(|at| b.len() > at + 44);
    }
    b.len() >= 4096
}

/// Đuôi không quen (.vl, .txt, không đuôi): phải xem nội dung mới biết là gì.
pub fn odd_name(url: &str) -> bool {
    let Ok(u) = url::Url::parse(url) else { return false };
    let path = u.path().to_ascii_lowercase();
    let ext = path.rsplit('/').next().and_then(|f| f.rsplit_once('.')).map_or("", |x| x.1);
    !path.contains(".m3u8") && !matches!(ext, "mpd" | "mp4" | "mkv" | "webm" | "flv" | "ts")
}

/// Nội dung mở đầu bằng dấu hiệu của danh sách phát HLS.
pub fn is_hls(head: &[u8]) -> bool {
    let s = String::from_utf8_lossy(&head[..head.len().min(64)]);
    s.trim_start_matches('\u{feff}').trim_start().starts_with("#EXTM3U")
}

fn sub_path(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    // Các file .vtt này chứa ảnh xem trước của thanh tua, không phải phụ đề.
    let preview = ["thumb", "sprite", "storyboard", "preview"].iter().any(|w| p.contains(w));
    !preview && [".vtt", ".srt", ".ass"].iter().any(|e| p.ends_with(e))
}

/// Tìm link phụ đề viết sẵn trong mã trang, ví dụ `const subtitleUrl = "https://.../a.vtt"`.
pub fn subtitles_in(html: &str, base: &url::Url) -> Vec<String> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r#"(?i)["'`]([^"'`\s<>\\$]+\.(?:vtt|srt|ass)(?:[?\#][^"'`\s<>\\$]*)?)["'`]"#).unwrap()
    });
    let html = html.replace("\\/", "/").replace("\\u002F", "/").replace("&quot;", "\"").replace("&amp;", "&");
    let mut out: Vec<String> = Vec::new();
    for c in re.captures_iter(&html) {
        let Ok(u) = base.join(&c[1]) else { continue };
        if matches!(u.scheme(), "http" | "https") && sub_path(u.path()) && !out.iter().any(|x| x == u.as_str()) {
            out.push(u.into());
        }
    }
    out.truncate(30);
    out
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Bộ ca chung với bản iOS.
    pub fn cases(name: &str) -> Vec<serde_json::Value> {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../tests/shared/cases.json")).unwrap();
        all[name].as_array().unwrap_or_else(|| panic!("Thiếu nhóm {name}")).clone()
    }

    #[test]
    fn ads() {
        let list = vec!["exoclick.com".to_string()];
        assert!(is_ad("https://exoclick.com/a", &list) && is_ad("https://s.exoclick.com/a.m3u8", &list));
        assert!(!is_ad("https://notexoclick.com/a", &list) && !is_ad("https://a.com/?u=exoclick.com", &list));
    }

    #[test]
    fn reads_just_enough() {
        assert!(!enough(b"#EXTM3U") && !enough(&[b"#EXTM3U\n".to_vec(), vec![b'a'; 100_000]].concat()));
        assert!(!enough(&[0; 100]) && enough(&[0; 4096]));
        let mp4 = |gap: usize| [b"\0\0\0\x20ftypisom".to_vec(), vec![0; gap], b"mvhd".to_vec(), vec![0; 60]].concat();
        assert!(enough(&mp4(9000)) && !enough(&[b"\0\0\0\x20ftypisom".to_vec(), vec![0; 9000]].concat()));
    }

    #[test]
    fn shared_subtitles() {
        for c in cases("subtitlesIn") {
            let base = url::Url::parse(c["base"].as_str().unwrap()).unwrap();
            assert_eq!(serde_json::json!(subtitles_in(c["html"].as_str().unwrap(), &base)), c["out"], "{c}");
        }
    }

    #[test]
    fn odd_names() {
        assert!(odd_name("https://c.com/manifest-s1/03235.vl?t=1") && odd_name("https://c.com/hls/abc"));
        assert!(!odd_name("https://c.com/a.m3u8?x=1") && !odd_name("https://c.com/a.MP4"));
    }
}
