//! Trạm chuyển tiếp trên máy (127.0.0.1) cho luồng HLS giấu video sau phần đầu của một file ảnh.
//! mpv thấy ảnh thì không phát, nên app tải hộ và cắt bỏ phần ảnh. Chỉ bật khi luồng thật sự như vậy.

use crate::sniff::{is_hls, Stream};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

const HEAD: usize = 4096;
const HEAD_MAX: usize = 256 << 10;
const LIST_MAX: usize = 20 << 20;

fn is_image(b: &[u8]) -> bool {
    [&b"\x89PNG"[..], b"\xff\xd8\xff", b"GIF8", b"BM", b"RIFF"].iter().any(|m| b.starts_with(m))
}

/// Số byte ảnh giả đứng trước video MPEG-TS. Gói TS dài 188 byte, gói nào cũng mở đầu bằng 0x47.
pub fn fake_image(b: &[u8]) -> Option<usize> {
    if !is_image(b) {
        return None;
    }
    (1..b.len().saturating_sub(376)).find(|&i| b[i] == 0x47 && b[i + 188] == 0x47 && b[i + 376] == 0x47)
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_default()
    })
}

async fn get(url: &str, s: &Stream, range: Option<&str>) -> Option<reqwest::Response> {
    let mut r = client().get(url).header("Accept", "*/*");
    for (k, v) in [("Referer", &s.referer), ("User-Agent", &s.user_agent), ("Origin", &s.origin), ("Cookie", &s.cookie)] {
        if !v.is_empty() {
            r = r.header(k, v);
        }
    }
    if let Some(v) = range {
        r = r.header("Range", v);
    }
    r.send().await.ok()
}

/// Đọc phần đầu, đủ để biết đây là gì.
async fn head(res: &mut reqwest::Response) -> Option<Vec<u8>> {
    let mut b = Vec::new();
    while b.len() < HEAD || (b.len() < HEAD_MAX && is_image(&b) && fake_image(&b).is_none()) {
        match res.chunk().await.ok()? {
            Some(c) => b.extend_from_slice(&c),
            None => break,
        }
    }
    Some(b)
}

async fn rest(res: &mut reqwest::Response, mut b: Vec<u8>) -> Option<Vec<u8>> {
    while let Some(c) = res.chunk().await.ok()? {
        if b.len() + c.len() > LIST_MAX {
            return None;
        }
        b.extend_from_slice(&c);
    }
    Some(b)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Không phải HLS, hoặc không xem được là gì.
    Other,
    Hls,
    /// HLS mà các đoạn phim nấp sau ảnh giả: phải qua trạm.
    Fake,
}

/// Xem luồng là gì trong một lượt: danh sách phát rồi vài KB của đoạn đầu tiên.
pub async fn inspect(s: &Stream) -> Kind {
    let kind = std::sync::atomic::AtomicBool::new(false);
    let look = async {
        let mut link = s.url.clone();
        for _ in 0..3 {
            let mut res = get(&link, s, None).await.filter(|r| r.status().is_success())?;
            let base = res.url().clone();
            let b = head(&mut res).await?;
            if !is_hls(&b) {
                return fake_image(&b);
            }
            kind.store(true, std::sync::atomic::Ordering::Relaxed);
            let text = rest(&mut res, b).await?;
            let text = String::from_utf8_lossy(&text);
            let first = text.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with(['#', '\u{feff}']))?;
            link = base.join(first).ok()?.into();
        }
        None
    };
    let fake = tokio::time::timeout(Duration::from_secs(10), look).await.ok().flatten().is_some();
    match (kind.into_inner(), fake) {
        (true, true) => Kind::Fake,
        (true, false) => Kind::Hls,
        _ => Kind::Other,
    }
}

/// Trang dẫn tới + hai phần cuối tên miền: kho phim hay đổi tên máy con nhưng cách giấu thì như nhau.
fn site(s: &Stream) -> String {
    let host = |u: &str| Url::parse(u).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
    let h = host(&s.url);
    let tail: Vec<&str> = h.rsplit('.').take(2).collect();
    format!("{} {}", host(&s.referer), if h.parse::<std::net::IpAddr>().is_ok() { h.clone() } else { tail.join(".") })
}

/// Các nơi đã gặp ảnh giả từ lúc mở app: lần sau đi thẳng qua trạm.
fn seen() -> &'static Mutex<std::collections::HashSet<String>> {
    static SEEN: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    SEEN.get_or_init(Mutex::default)
}
pub fn known(s: &Stream) -> bool {
    seen().lock().unwrap().contains(&site(s))
}
pub fn remember(s: &Stream) {
    seen().lock().unwrap().insert(site(s));
}

#[derive(Default)]
struct Links {
    all: Vec<String>,
    index: HashMap<String, usize>,
}

struct Shared {
    stream: Stream,
    token: String,
    links: Mutex<Links>,
}

impl Shared {
    /// Địa chỉ trên trạm cho một link gốc. Đuôi chỉ để trình phát khỏi phàn nàn.
    fn path(&self, url: String, ext: &str) -> String {
        let mut l = self.links.lock().unwrap();
        let n = match l.index.get(&url) {
            Some(n) => *n,
            None => {
                let n = l.all.len();
                l.all.push(url.clone());
                l.index.insert(url, n);
                n
            }
        };
        format!("/{}/{n}.{ext}", self.token)
    }

    /// Viết lại mọi link trong danh sách phát để mpv quay lại trạm này.
    fn rewrite(&self, text: &str, base: &Url) -> String {
        let via = |link: &str, ext: &str| match base.join(link) {
            Ok(u) if matches!(u.scheme(), "http" | "https") => self.path(u.into(), ext),
            _ => link.to_string(),
        };
        let (mut out, mut list) = (String::with_capacity(text.len()), false);
        for l in text.lines() {
            let t = l.trim();
            if t.starts_with("#EXT-X-STREAM-INF") {
                list = true;
            }
            if t.is_empty() || t.starts_with(['#', '\u{feff}']) {
                match t.split_once("URI=\"").and_then(|(a, b)| b.split_once('"').map(|(u, c)| (a, u, c))) {
                    Some((a, u, c)) => {
                        let ext = if t.starts_with("#EXT-X-KEY") { "key" } else if t.starts_with("#EXT-X-MAP") { "mp4" } else { "m3u8" };
                        out += &format!("{a}URI=\"{}\"{c}", via(u, ext));
                    }
                    None => out += l,
                }
            } else {
                out += &via(t, if std::mem::take(&mut list) { "m3u8" } else { "ts" });
            }
            out.push('\n');
        }
        out
    }
}

/// Tắt trạm khi không còn dùng.
pub struct Relay {
    pub url: String,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub async fn start(stream: &Stream) -> std::io::Result<Relay> {
    let server = TcpListener::bind(("127.0.0.1", 0)).await?;
    // Mã ngẫu nhiên trong địa chỉ để trang web khác trên máy không dùng ké được.
    let seed = std::collections::hash_map::RandomState::new();
    let part = |n: u8| std::hash::BuildHasher::hash_one(&seed, n);
    let shared = Arc::new(Shared { stream: stream.clone(), token: format!("{:016x}{:016x}", part(1), part(2)), links: Mutex::default() });
    let url = format!("http://{}{}", server.local_addr()?, shared.path(stream.url.clone(), "m3u8"));
    let task = tokio::spawn(async move {
        loop {
            match server.accept().await {
                Ok((c, _)) => {
                    let shared = shared.clone();
                    tokio::spawn(async move { serve(c, &shared).await });
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
            }
        }
    });
    Ok(Relay { url, task })
}

async fn reply(c: &mut TcpStream, status: &str, headers: &str, body: &[u8]) -> Option<()> {
    let h = format!("HTTP/1.1 {status}\r\n{headers}Connection: close\r\n\r\n");
    c.write_all(h.as_bytes()).await.ok()?;
    c.write_all(body).await.ok()
}

async fn serve(mut c: TcpStream, s: &Shared) -> Option<()> {
    let mut req = Vec::new();
    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
        let mut b = [0; 2048];
        let n = tokio::time::timeout(Duration::from_secs(10), c.read(&mut b)).await.ok()?.ok()?;
        if n == 0 || req.len() > 16 << 10 {
            return None;
        }
        req.extend_from_slice(&b[..n]);
    }
    let req = String::from_utf8_lossy(&req).into_owned();
    let mut first = req.lines().next()?.split(' ');
    let (method, path) = (first.next()?, first.next()?);
    let url = path
        .strip_prefix(&format!("/{}/", s.token))
        .and_then(|p| p.split('.').next()?.parse::<usize>().ok())
        .and_then(|n| s.links.lock().unwrap().all.get(n).cloned());
    let Some(url) = url.filter(|_| method == "GET") else {
        return reply(&mut c, "404 Not Found", "Content-Length: 0\r\n", b"").await;
    };
    // `bytes=0-` là xin cả file; chỉ chuyển tiếp khi xin một khúc.
    let range = req.lines().filter_map(|l| l.split_once(':')).find(|(k, _)| k.eq_ignore_ascii_case("range")).map(|(_, v)| v.trim()).filter(|v| *v != "bytes=0-");
    let Some(mut res) = get(&url, &s.stream, range).await else {
        return reply(&mut c, "502 Bad Gateway", "Content-Length: 0\r\n", b"").await;
    };
    if !res.status().is_success() {
        return reply(&mut c, &format!("{} Error", res.status().as_u16()), "Content-Length: 0\r\n", b"").await;
    }
    let (base, total) = (res.url().clone(), res.content_length());
    let b = head(&mut res).await?;
    if is_hls(&b) {
        let text = s.rewrite(&String::from_utf8_lossy(&rest(&mut res, b).await?), &base);
        let h = format!("Content-Type: application/vnd.apple.mpegurl\r\nContent-Length: {}\r\n", text.len());
        return reply(&mut c, "200 OK", &h, text.as_bytes()).await;
    }
    let skip = fake_image(&b).unwrap_or(0);
    let kind = if skip > 0 { "video/mp2t" } else { res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream") };
    let mut h = format!("Content-Type: {kind}\r\n");
    if let Some(n) = total {
        h += &format!("Content-Length: {}\r\n", n - skip as u64);
    }
    if let Some(r) = res.headers().get("content-range").and_then(|v| v.to_str().ok()) {
        h += &format!("Content-Range: {r}\r\n");
    }
    let status = if res.status().as_u16() == 206 { "206 Partial Content" } else { "200 OK" };
    reply(&mut c, status, &h, &b[skip..]).await?;
    while let Some(b) = res.chunk().await.ok()? {
        c.write_all(&b).await.ok()?;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bmp() -> Vec<u8> {
        // Phần đầu thật của một đoạn phim: ảnh BMP 1x1 dài 58 byte.
        let mut b = vec![0u8; 58];
        b[..3].copy_from_slice(b"BM:");
        (b[10], b[14], b[18], b[22], b[26], b[28]) = (0x36, 0x28, 1, 1, 1, 0x18);
        b
    }
    fn ts(n: usize) -> Vec<u8> {
        (0..188 * n).map(|i| if i % 188 == 0 { 0x47 } else { (i % 251) as u8 & 0x3f }).collect()
    }

    #[test]
    fn finds_video_after_image() {
        assert_eq!(fake_image(&[bmp(), ts(5)].concat()), Some(58));
        assert_eq!(fake_image(&[b"\x89PNG".to_vec(), vec![0; 9000], ts(5)].concat()), Some(9004));
        assert_eq!(fake_image(&ts(5)), None);
        assert_eq!(fake_image(&bmp()), None);
        assert_eq!(fake_image(b""), None);
    }

    #[tokio::test]
    async fn strips_image_through_relay() {
        let up = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = up.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut c, _) = up.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut b = vec![0; 4096];
                    let n = c.read(&mut b).await.unwrap();
                    let r = String::from_utf8_lossy(&b[..n]).to_ascii_lowercase();
                    let body = if !r.contains("referer: https://goc.test/") { b"thieu referer".to_vec() }
                        else if r.starts_with("get /a.vl ") { b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nsub/b.vl?x=1&y=2\n".to_vec() }
                        else if r.starts_with("get /sub/b.vl?x=1&y=2 ") { b"#EXTM3U\r\n#EXT-X-KEY:METHOD=NONE,URI=\"k\"\r\n#EXTINF:4,\r\n../anh\r\n#EXT-X-ENDLIST".to_vec() }
                        else { [bmp(), ts(2000)].concat() };
                    let _ = reply(&mut c, "200 OK", &format!("Content-Type: image/bmp\r\nContent-Length: {}\r\n", body.len()), &body).await;
                });
            }
        });
        let s = Stream { url: format!("http://{at}/a.vl"), referer: "https://goc.test/".into(), ..Default::default() };
        assert_eq!(inspect(&s).await, Kind::Fake);
        assert_eq!(inspect(&Stream { referer: String::new(), ..s.clone() }).await, Kind::Other);
        assert!(!known(&s));
        remember(&s);
        assert!(known(&s) && !known(&Stream { referer: "https://khac.test/".into(), ..s.clone() }));
        let relay = start(&s).await.unwrap();
        let root = Url::parse(&relay.url).unwrap();
        let text = |u: Url| async move { reqwest::get(u).await.unwrap().text().await.unwrap() };
        let pick = |t: &str| t.lines().rfind(|l| l.starts_with('/')).unwrap().to_string();
        let master = text(root.clone()).await;
        assert!(pick(&master).ends_with(".m3u8"), "{master}");
        let list = text(root.join(&pick(&master)).unwrap()).await;
        assert!(list.contains("URI=\"/") && list.contains(".key\"") && pick(&list).ends_with(".ts"), "{list}");
        let r = reqwest::get(root.join(&pick(&list)).unwrap()).await.unwrap();
        assert_eq!(r.headers()["content-type"], "video/mp2t");
        assert_eq!(r.bytes().await.unwrap().to_vec(), ts(2000));
        assert_eq!(reqwest::get(root.join("/sai/0.m3u8").unwrap()).await.unwrap().status(), 404);
        drop(relay);
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(reqwest::get(root).await.is_err());
    }

    /// Mở trạm cho một link để thử bằng mpv thật: RELAY_URL=... cargo test -- --ignored --nocapture relay_for_mpv
    #[tokio::test]
    #[ignore]
    async fn relay_for_mpv() {
        let s = Stream { url: std::env::var("RELAY_URL").unwrap(), ..Default::default() };
        assert_eq!(inspect(&s).await, Kind::Fake);
        let r = start(&s).await.unwrap();
        println!("RELAY {}", r.url);
        tokio::time::sleep(Duration::from_secs(40)).await;
    }
}
