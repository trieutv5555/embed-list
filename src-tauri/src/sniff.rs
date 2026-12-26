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
pub mod tests {
    use super::*;

    /// Bộ ca chung với bản iOS.
    pub fn cases(name: &str) -> Vec<serde_json::Value> {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../tests/shared/cases.json")).unwrap();
        all[name].as_array().unwrap_or_else(|| panic!("Thiếu nhóm {name}")).clone()
    }

    #[test]
    fn shared_classify() {
        for c in cases("classify") {
            let got = classify(c[0].as_str().unwrap(), c[1].as_str().unwrap()).map(|k| if k == Kind::Manifest { "manifest" } else { "file" });
            assert_eq!(got, c[2].as_str(), "{c}");
        }
        for c in cases("isAd") {
            assert_eq!(is_ad(c[0].as_str().unwrap()), c[1], "{c}");
        }
    }

    #[test]
    fn shared_subtitles() {
        for c in cases("isSubtitle") {
            assert_eq!(is_subtitle(c[0].as_str().unwrap()), c[1], "{c}");
        }
        for c in cases("subtitlesIn") {
            let base = url::Url::parse(c["base"].as_str().unwrap()).unwrap();
            assert_eq!(serde_json::json!(subtitles_in(c["html"].as_str().unwrap(), &base)), c["out"], "{c}");
        }
    }

    #[test]
    fn shared_collector() {
        for t in cases("collector") {
            let mut c = Collector::default();
            for a in t["add"].as_array().unwrap() {
                let s = Stream { url: a[0].as_str().unwrap().into(), ..Default::default() };
                let wait = c.add(s, a[1].as_str().unwrap(), a[2].as_i64().map(|n| n as i32));
                assert_eq!(wait.map(|n| n as u64), a[3].as_u64(), "{t} {a}");
            }
            assert_eq!(c.take(false).map(|s| s.url).as_deref(), t["take"][0].as_str(), "{t}");
            assert_eq!(c.take(true).map(|s| s.url).as_deref(), t["take"][1].as_str(), "{t}");
        }
    }

    #[test]
    fn odd_names() {
        assert!(odd_name("https://c.com/manifest-s1/03235.vl?t=1") && odd_name("https://c.com/hls/abc"));
        assert!(!odd_name("https://c.com/a.m3u8?x=1") && !odd_name("https://c.com/a.MP4"));
    }
}
