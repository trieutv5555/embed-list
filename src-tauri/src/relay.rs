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
async fn head(res: &mut reqwest::Response, mut b: Vec<u8>) -> Option<Vec<u8>> {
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
            let b = head(&mut res, Vec::new()).await?;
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
    let tail = h.rmatch_indices('.').nth(1).map_or(h.as_str(), |(i, _)| &h[i + 1..]);
    format!("{} {}", host(&s.referer), if h.parse::<std::net::IpAddr>().is_ok() { &h } else { tail })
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

/// Một link gốc. `part` là khúc (vị trí, độ dài) trong file gốc, khi nhiều đoạn phim nằm chung một file.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Link {
    url: String,
    part: Option<(u64, u64)>,
}

/// Điều đã biết về một đoạn sau lần tải đầu: ảnh giả dài bao nhiêu, phần còn lại dài bao nhiêu.
#[derive(Clone)]
struct Info {
    skip: u64,
    len: u64,
    kind: String,
}

#[derive(Default)]
struct Links {
    all: Vec<(Link, Option<Info>)>,
    index: HashMap<Link, usize>,
}

/// Range mà trình phát xin. Kiểu lạ (nhiều khúc, ngược đầu đuôi) thì coi như không có, đúng theo RFC 9110.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Ask {
    From(u64, Option<u64>),
    Last(u64),
}

fn ask(v: &str) -> Option<Ask> {
    let num = |s: &str| if s.bytes().all(|b| b.is_ascii_digit()) { s.parse::<u64>().ok() } else { None };
    let (a, b) = v.trim().strip_prefix("bytes=")?.split_once('-')?;
    match (a, b) {
        ("", n) => num(n).map(Ask::Last),
        (a, "") => num(a).map(|a| Ask::From(a, None)),
        (a, b) => num(a).zip(num(b)).filter(|(a, b)| a <= b).map(|(a, b)| Ask::From(a, Some(b))),
    }
}

impl Ask {
    /// Byte đầu và byte cuối trong nội dung dài `len`, None nếu nằm ngoài.
    fn within(self, len: u64) -> Option<(u64, u64)> {
        let last = len.checked_sub(1)?;
        match self {
            Ask::From(a, b) => (a <= last).then(|| (a, b.map_or(last, |b| b.min(last)))),
            Ask::Last(n) => (n > 0).then(|| (len.saturating_sub(n), last)),
        }
    }
}

/// Đọc `dài@vị trí` của EXT-X-BYTERANGE. Không ghi vị trí thì nối tiếp khúc trước của cùng file.
fn byte_range(v: &str) -> Option<(u64, Option<u64>)> {
    let (n, at) = v.trim().split_once('@').map_or((v.trim(), None), |(n, at)| (n, Some(at)));
    Some((n.parse().ok().filter(|n| *n > 0)?, at.map(str::parse).transpose().ok()?))
}

/// Gỡ thuộc tính BYTERANGE="..." khỏi một thẻ như EXT-X-MAP.
fn take_range(tag: &str) -> (String, Option<(u64, Option<u64>)>) {
    let cut = tag.split_once(",BYTERANGE=\"").and_then(|(a, b)| b.split_once('"').map(|(v, c)| (a, v, c)));
    match cut.and_then(|(a, v, c)| byte_range(v).map(|v| (format!("{a}{c}"), v))) {
        Some((rest, v)) => (rest, Some(v)),
        None => (tag.to_string(), None),
    }
}

/// Nội dung đang tải: `buf` là phần đã đọc mà chưa dùng.
struct Body {
    res: reqwest::Response,
    buf: Vec<u8>,
}

impl Body {
    async fn skip(&mut self, mut n: u64) -> Option<()> {
        while n >= self.buf.len() as u64 && n > 0 {
            n -= self.buf.len() as u64;
            self.buf.clear();
            if n > 0 {
                self.buf.extend_from_slice(&self.res.chunk().await.ok()??);
            }
        }
        self.buf.drain(..n as usize);
        Some(())
    }
    /// Gửi tiếp đúng `left` byte, hoặc tới hết nếu không biết trước.
    async fn send(mut self, c: &mut TcpStream, left: Option<u64>) -> Option<()> {
        let mut left = left.unwrap_or(u64::MAX);
        loop {
            let n = left.min(self.buf.len() as u64);
            c.write_all(&self.buf[..n as usize]).await.ok()?;
            left -= n;
            if left == 0 {
                return Some(());
            }
            self.buf = self.res.chunk().await.ok()??.into();
        }
    }
}

/// Đọc `Content-Range: bytes 5-9/100` thành (5, 9).
fn content_range(res: &reqwest::Response) -> Option<(u64, u64)> {
    let (a, b) = res.headers().get("content-range")?.to_str().ok()?.trim().strip_prefix("bytes ")?.split('/').next()?.split_once('-')?;
    Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}

struct Shared {
    stream: Stream,
    token: String,
    links: Mutex<Links>,
}

impl Shared {
    /// Địa chỉ trên trạm cho một link gốc. Đuôi chỉ để trình phát khỏi phàn nàn.
    fn path(&self, url: String, part: Option<(u64, u64)>, ext: &str) -> String {
        let link = Link { url, part };
        let mut l = self.links.lock().unwrap();
        let n = match l.index.get(&link) {
            Some(n) => *n,
            None => {
                let n = l.all.len();
                l.all.push((link.clone(), None));
                l.index.insert(link, n);
                n
            }
        };
        format!("/{}/{n}.{ext}", self.token)
    }

    /// Viết lại mọi link trong danh sách phát để mpv quay lại trạm này.
    /// Đoạn có BYTERANGE được tách thành địa chỉ riêng: vị trí ghi trong danh sách tính cả ảnh giả, còn trạm thì đã cắt ảnh.
    fn rewrite(&self, text: &str, base: &Url) -> String {
        let mut ends: HashMap<Url, u64> = HashMap::new();
        let mut via = |link: &str, range: Option<(u64, Option<u64>)>, ext: &str| match base.join(link) {
            Ok(u) if matches!(u.scheme(), "http" | "https") => {
                let part = range.map(|(n, at)| (at.unwrap_or_else(|| ends.get(&u).copied().unwrap_or(0)), n));
                if let Some((at, n)) = part {
                    ends.insert(u.clone(), at.saturating_add(n));
                }
                self.path(u.into(), part, ext)
            }
            _ => link.to_string(),
        };
        let (mut out, mut list, mut range) = (String::with_capacity(text.len()), false, None);
        for l in text.lines() {
            let t = l.trim();
            if t.starts_with("#EXT-X-STREAM-INF") {
                list = true;
            }
            if let Some(v) = t.strip_prefix("#EXT-X-BYTERANGE:").and_then(byte_range) {
                range = Some(v);
                continue;
            }
            if t.is_empty() || t.starts_with(['#', '\u{feff}']) {
                let (tag, own) = if t.contains("URI=\"") { take_range(t) } else { (t.to_string(), None) };
                match tag.split_once("URI=\"").and_then(|(a, b)| b.split_once('"').map(|(u, c)| (a, u, c))) {
                    Some((a, u, c)) => {
                        let ext = if t.starts_with("#EXT-X-KEY") { "key" } else if t.starts_with("#EXT-X-MAP") { "mp4" } else { "m3u8" };
                        out += &format!("{a}URI=\"{}\"{c}", via(u, own, ext));
                    }
                    None => out += l,
                }
            } else {
                out += &via(t, range.take(), if std::mem::take(&mut list) { "m3u8" } else { "ts" });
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
    let url = format!("http://{}{}", server.local_addr()?, shared.path(stream.url.clone(), None, "m3u8"));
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
    let found = path
        .strip_prefix(&format!("/{}/", s.token))
        .and_then(|p| p.split('.').next()?.parse::<usize>().ok())
        .and_then(|n| Some((n, s.links.lock().unwrap().all.get(n).cloned()?)));
    let Some((n, (link, info))) = found.filter(|_| method == "GET") else {
        return reply(&mut c, "404 Not Found", "Content-Length: 0\r\n", b"").await;
    };
    let want = req.lines().filter_map(|l| l.split_once(':')).find(|(k, _)| k.eq_ignore_ascii_case("range")).and_then(|(_, v)| ask(v));

    // Vị trí trong file gốc cần tải. Đã biết ảnh giả dài bao nhiêu thì xin đúng khúc, chưa biết thì phải đọc từ đầu.
    let lead = link.part.map_or(0, |p| p.0);
    let mut span = link.part.map(|(at, n)| (at, at.saturating_add(n - 1)));
    let mut jump = None;
    if let (Some(i), Some(w)) = (&info, want) {
        let Some((from, to)) = w.within(i.len) else { return outside(&mut c, i.len).await };
        if from > 0 {
            span = Some((lead + i.skip + from, lead + i.skip + to));
            jump = Some((from, to));
        }
    }
    let range = span.map(|(a, b)| format!("bytes={a}-{b}"));
    let Some(res) = get(&link.url, &s.stream, range.as_deref()).await else {
        return reply(&mut c, "502 Bad Gateway", "Content-Length: 0\r\n", b"").await;
    };
    if !res.status().is_success() {
        return reply(&mut c, &format!("{} Error", res.status().as_u16()), "Content-Length: 0\r\n", b"").await;
    }
    let start = span.map_or(0, |p| p.0);
    let got = if res.status().as_u16() == 206 { Some(content_range(&res).unwrap_or(span.unwrap_or_default())) } else { None };
    let (base, size, type_) = (res.url().clone(), res.content_length(), res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string());
    let mut body = Body { res, buf: Vec::new() };
    // Máy chủ lờ Range đi thì trả cả file từ đầu: tự bỏ phần thừa.
    let Some(extra) = start.checked_sub(got.map_or(0, |g| g.0)) else {
        return reply(&mut c, "502 Bad Gateway", "Content-Length: 0\r\n", b"").await;
    };
    body.skip(extra).await?;

    if let (Some((from, to)), Some(i)) = (jump, &info) {
        let h = format!("Content-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes {from}-{to}/{}\r\n", i.kind, to - from + 1, i.len);
        reply(&mut c, "206 Partial Content", &h, b"").await?;
        return body.send(&mut c, Some(to - from + 1)).await;
    }

    body.buf = head(&mut body.res, body.buf).await?;
    if link.part.is_none() && is_hls(&body.buf) {
        let text = s.rewrite(&String::from_utf8_lossy(&rest(&mut body.res, body.buf).await?), &base);
        let h = format!("Content-Type: application/vnd.apple.mpegurl\r\nContent-Length: {}\r\n", text.len());
        return reply(&mut c, "200 OK", &h, text.as_bytes()).await;
    }
    let skip = fake_image(&body.buf).unwrap_or(0) as u64;
    let kind = if skip > 0 { "video/mp2t".to_string() } else { type_ };
    // Phần xem được dài bao nhiêu, nếu máy chủ có cho biết.
    let left = got.map(|(a, b)| b.saturating_add(1).saturating_sub(a)).or(size).map(|n| n.saturating_sub(extra));
    let len = match (left, link.part) {
        (Some(n), Some((_, max))) => Some(n.min(max)),
        (n, _) => n,
    }
    .map(|n| n.saturating_sub(skip));
    let Some(len) = len else {
        // Không biết độ dài thì không trả lời được một khúc: gửi tất cả, RFC 9110 cho phép.
        body.skip(skip).await?;
        reply(&mut c, "200 OK", &format!("Content-Type: {kind}\r\n"), b"").await?;
        return body.send(&mut c, link.part.map(|p| p.1.saturating_sub(skip))).await;
    };
    s.links.lock().unwrap().all[n].1 = Some(Info { skip, len, kind: kind.clone() });
    let (status, from, to, h) = match want {
        None => ("200 OK", 0, len, format!("Accept-Ranges: bytes\r\nContent-Length: {len}\r\n")),
        Some(w) => {
            let Some((a, b)) = w.within(len) else { return outside(&mut c, len).await };
            ("206 Partial Content", a, b + 1, format!("Content-Length: {}\r\nContent-Range: bytes {a}-{b}/{len}\r\n", b + 1 - a))
        }
    };
    body.skip(skip + from).await?;
    reply(&mut c, status, &format!("Content-Type: {kind}\r\n{h}"), b"").await?;
    body.send(&mut c, Some(to - from)).await
}

/// Xin khúc nằm ngoài nội dung.
async fn outside(c: &mut TcpStream, len: u64) -> Option<()> {
    reply(c, "416 Range Not Satisfiable", &format!("Content-Length: 0\r\nContent-Range: bytes */{len}\r\n"), b"").await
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

    /// Ghép nội dung mẫu của bộ ca chung, cách viết ghi trong cases.json.
    fn bytes(parts: &serde_json::Value) -> Vec<u8> {
        let one = |p: &serde_json::Value| {
            let p = p.as_str().unwrap();
            match p.split_once(':') {
                Some(("hex", h)) => (0..h.len()).step_by(2).map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap()).collect(),
                Some(("zero", n)) => vec![0; n.parse().unwrap()],
                Some(("ts", n)) => ts(n.parse().unwrap()),
                _ => p.as_bytes().to_vec(),
            }
        };
        parts.as_array().unwrap().iter().flat_map(one).collect()
    }

    #[test]
    fn shared_bytes() {
        use crate::sniff::tests::cases;
        for c in cases("isHls") {
            assert_eq!(is_hls(&bytes(&c[0])), c[1], "{c}");
        }
        for c in cases("fakeImage") {
            assert_eq!(fake_image(&bytes(&c[0])).map(|n| n as u64), c[1].as_u64(), "{c}");
        }
        for c in cases("site") {
            let s = Stream { url: c[0].as_str().unwrap().into(), referer: c[1].as_str().unwrap().into(), ..Default::default() };
            assert_eq!(site(&s), c[2].as_str().unwrap(), "{c}");
        }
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

    /// Mở trạm cho một link để thử từ bên ngoài: tests/shared/relay.sh, hoặc bằng mpv thật.
    #[tokio::test]
    #[ignore]
    async fn relay_for_test() {
        let var = |k: &str| std::env::var(k).unwrap_or_default();
        let r = start(&Stream { url: var("RELAY_URL"), referer: var("RELAY_REFERER"), ..Default::default() }).await.unwrap();
        println!("RELAY {}", r.url);
        std::future::pending::<()>().await;
    }
}
