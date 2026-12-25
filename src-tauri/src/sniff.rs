//! Chọn link luồng video trong các yêu cầu mạng mà trang embed gửi đi.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Manifest,
    File,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Stream {
    pub url: String,
    pub referer: String,
    pub user_agent: String,
    pub origin: String,
    pub cookie: String,
}

const AD_HOSTS: &[&str] = &[
    "doubleclick.net", "googlesyndication.com", "googleadservices.com", "googletagservices.com",
    "popads.net", "popcash.net", "propellerads.com", "propellerclick.com", "exoclick.com",
    "exosrv.com", "exdynsrv.com", "juicyads.com", "adsterra.com", "adsterratech.com",
    "onclickads.net", "onclickalgo.com", "hilltopads.net", "trafficjunky.net", "taboola.com",
    "outbrain.com", "mgid.com", "clickadu.com", "monetag.com", "adnxs.com", "amazon-adsystem.com",
];

pub fn is_ad(url: &str) -> bool {
    let Ok(u) = url::Url::parse(url) else { return false };
    let Some(h) = u.host_str() else { return false };
    AD_HOSTS
        .iter()
        .any(|a| h == *a || h.strip_suffix(a).is_some_and(|p| p.ends_with('.')))
}

pub fn classify(url: &str, content_type: &str) -> Option<Kind> {
    let u = url::Url::parse(url).ok()?;
    if !matches!(u.scheme(), "http" | "https") || is_ad(url) {
        return None;
    }
    // YouTube dùng giao thức riêng, link tách lẻ không phát được trong mpv.
    if u.host_str().is_some_and(|h| h.ends_with("googlevideo.com")) {
        return None;
    }
    let ct = content_type.to_ascii_lowercase();
    let path = u.path().to_ascii_lowercase();
    if ct.contains("mpegurl") || ct.contains("dash+xml") || path.contains(".m3u8") || path.ends_with(".mpd") || path.ends_with(".vl") {
        return Some(Kind::Manifest);
    }
    let ext = path.rsplit('/').next().and_then(|f| f.rsplit_once('.')).map_or("", |x| x.1);
    if matches!(ext, "ts" | "m4s" | "aac" | "m4a" | "vtt" | "key" | "jpg" | "png" | "gif") {
        return None;
    }
    let segment = path.contains("/seg") || path.contains("/frag") || path.contains("init.mp4");
    if !segment && (matches!(ext, "mp4" | "mkv" | "webm" | "flv") || matches!(ct.split(';').next(), Some("video/mp4" | "video/webm" | "video/x-matroska"))) {
        return Some(Kind::File);
    }
    None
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

/// Yêu cầu mạng này có phải một file phụ đề trọn vẹn không (bỏ qua các đoạn phụ đề của HLS).
pub fn is_subtitle(url: &str) -> bool {
    let Ok(u) = url::Url::parse(url) else { return false };
    let p = u.path().to_ascii_lowercase();
    let stem = p.rsplit('/').next().and_then(|f| f.rsplit_once('.')).map_or("", |x| x.0);
    let segment = p.contains("/seg") || stem.contains("seg")
        || stem.chars().rev().take_while(char::is_ascii_digit).count() >= 3;
    matches!(u.scheme(), "http" | "https") && sub_path(&p) && !segment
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

/// Gom các ứng viên của một lần mở trang.
#[derive(Default)]
pub struct Collector {
    order: Vec<String>,
    found: HashMap<String, (Kind, Stream, bool)>,
    done: bool,
}

impl Collector {
    /// Trả về thời gian nên chờ (ms) trước khi chốt, hoặc None nếu không liên quan.
    pub fn add(&mut self, s: Stream, content_type: &str, status: Option<i32>) -> Option<u64> {
        if self.done {
            return None;
        }
        let url = s.url.clone();
        if status.is_some_and(|c| !(200..300).contains(&c)) {
            if self.found.remove(&url).is_some() {
                self.order.retain(|u| *u != url);
            }
            return None;
        }
        let kind = classify(&url, content_type)?;
        let confirmed = status.is_some();
        match self.found.get_mut(&url) {
            Some(old) => {
                if confirmed {
                    // Header ở bước phản hồi đầy đủ hơn (có cookie).
                    *old = (kind, s, true);
                }
            }
            None => {
                self.order.push(url.clone());
                self.found.insert(url, (kind, s, confirmed));
            }
        }
        Some(if kind == Kind::Manifest { 700 } else { 2500 })
    }

    /// Chốt: ưu tiên manifest đầu tiên đã được máy chủ trả lời, sau đó mới tới file.
    pub fn take(&mut self, allow_file: bool) -> Option<Stream> {
        if self.done {
            return None;
        }
        let pick = |k: Kind, need: bool| {
            self.order
                .iter()
                .filter_map(|u| self.found.get(u))
                .find(|(kind, _, ok)| *kind == k && (*ok || !need))
                .map(|x| x.1.clone())
        };
        let r = pick(Kind::Manifest, true).or_else(|| pick(Kind::Manifest, false)).or_else(|| {
            allow_file
                .then(|| pick(Kind::File, true).or_else(|| pick(Kind::File, false)))
                .flatten()
        });
        self.done = r.is_some();
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn s(u: &str) -> Stream {
        Stream { url: u.into(), ..Default::default() }
    }

    #[test]
    fn classifies() {
        assert_eq!(classify("https://c.com/a/master.m3u8?t=1", ""), Some(Kind::Manifest));
        assert_eq!(classify("https://c.com/x", "application/vnd.apple.mpegurl"), Some(Kind::Manifest));
        assert_eq!(classify("https://c.com/v.mp4?token=1", ""), Some(Kind::File));
        assert_eq!(classify("https://c.com/a/seg-1.ts", "video/mp2t"), None);
        assert_eq!(classify("https://c.com/player.js?f=a.m3u8", "text/javascript"), None);
        assert_eq!(classify("https://r1.googlevideo.com/videoplayback", "video/mp4"), None);
        assert_eq!(classify("https://ads.popads.net/v.mp4", ""), None);
        assert!(!is_ad("https://notpopads.net/"));
    }

    #[test]
    fn finds_subtitles() {
        let base = url::Url::parse("https://p.com/e/1").unwrap();
        let html = r#"<script>const subtitleUrl = `https://c.com/a/subtitle.vtt`; var o={"file":"https:\/\/c.com\/en.srt?x=1"};
            const t = "/thumbs/1.vtt"; const z = `${base}/x.vtt`; const e = "";</script><track src='/sub/vi.vtt'><a href="https://c.com/a/subtitle.vtt">"#;
        assert_eq!(subtitles_in(html, &base), ["https://c.com/a/subtitle.vtt", "https://c.com/en.srt?x=1", "https://p.com/sub/vi.vtt"]);
        assert!(is_subtitle("https://c.com/subtitle.vtt?t=1"));
        assert!(!is_subtitle("https://c.com/hls/sub-0001.vtt"));
        assert!(!is_subtitle("https://c.com/index.m3u8"));
        assert!(odd_name("https://c.com/manifest-s1/03235.vl?t=1") && odd_name("https://c.com/hls/abc"));
        assert!(!odd_name("https://c.com/a.m3u8?x=1") && !odd_name("https://c.com/a.MP4"));
        assert!(is_hls(b"\xef\xbb\xbf#EXTM3U\n") && is_hls(b"#EXTM3U") && !is_hls(b"<html>") && !is_hls(b""));
    }

    #[test]
    fn prefers_working_manifest() {
        let mut c = Collector::default();
        c.add(s("https://c.com/ad.mp4"), "", Some(200));
        c.add(s("https://c.com/1.m3u8"), "", None);
        c.add(s("https://c.com/1.m3u8"), "", Some(403));
        c.add(s("https://c.com/2.m3u8"), "", None);
        c.add(s("https://c.com/2.m3u8"), "", Some(200));
        assert_eq!(c.take(false).unwrap().url, "https://c.com/2.m3u8");
        assert!(c.take(true).is_none());
    }

    #[test]
    fn file_only_when_allowed() {
        let mut c = Collector::default();
        assert_eq!(c.add(s("https://c.com/v.mp4"), "", Some(206)), Some(2500));
        assert!(c.take(false).is_none());
        assert!(c.take(true).is_some());
    }
}
