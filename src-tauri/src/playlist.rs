//! Đọc và ghi danh sách: M3U, danh sách link thường, đoạn mã <iframe>.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Entry {
    pub name: String,
    pub url: String,
    pub group: String,
    pub referer: String,
    pub user_agent: String,
}

fn iframe_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?is)<iframe\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>(?:\s*</iframe\s*>)?"#,
        )
        .unwrap()
    })
}

fn attr(line: &str, key: &str) -> Option<String> {
    let start = line.find(&format!("{key}=\""))? + key.len() + 2;
    let end = line[start..].find('"')? + start;
    Some(line[start..end].trim().to_string()).filter(|s| !s.is_empty())
}

/// Tên nằm sau dấu phẩy đầu tiên không nằm trong ngoặc kép.
fn extinf_name(line: &str) -> String {
    let mut quoted = false;
    for (i, c) in line.char_indices() {
        match c {
            '"' => quoted = !quoted,
            ',' if !quoted => return line[i + 1..].trim().to_string(),
            _ => {}
        }
    }
    String::new()
}

fn clean_name(s: &str) -> String {
    s.trim()
        .trim_matches(|c: char| c.is_whitespace() || "|,;:-–\t".contains(c))
        .to_string()
}

fn name_from_url(u: &str) -> String {
    match url::Url::parse(u) {
        Ok(p) => {
            let host = p.host_str().unwrap_or("").trim_start_matches("www.").to_string();
            let last = p
                .path_segments()
                .and_then(|s| s.filter(|x| !x.is_empty()).next_back().map(str::to_string));
            match last {
                Some(l) => format!("{host} · {}", l.chars().take(40).collect::<String>()),
                None => host,
            }
        }
        Err(_) => u.to_string(),
    }
}

fn find_http(line: &str) -> Option<usize> {
    let low = line.to_ascii_lowercase();
    match (low.find("http://"), low.find("https://")) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

pub fn parse(text: &str) -> Vec<Entry> {
    let text = text.trim_start_matches('\u{feff}');
    // Đưa mỗi <iframe> về đúng một dòng chứa link.
    let text = iframe_re().replace_all(text, |c: &regex::Captures| {
        let src = c.get(1).or(c.get(2)).or(c.get(3)).map_or("", |m| m.as_str());
        let src = src.trim().replace("&amp;", "&");
        if src.starts_with("//") {
            format!("\nhttps:{src}\n")
        } else {
            format!("\n{src}\n")
        }
    });

    let mut out = Vec::new();
    let mut next = Entry::default();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            next = Entry {
                name: extinf_name(rest),
                group: attr(line, "group-title").unwrap_or_default(),
                referer: attr(line, "http-referrer").unwrap_or_default(),
                user_agent: attr(line, "http-user-agent").unwrap_or_default(),
                ..Default::default()
            };
            if next.name.is_empty() {
                next.name = attr(line, "tvg-name").unwrap_or_default();
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTGRP:") {
            next.group = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXTVLCOPT:") {
            for k in ["http-referrer=", "http-referer="] {
                if let Some(v) = rest.trim().strip_prefix(k) {
                    next.referer = v.trim().to_string();
                }
            }
            if let Some(v) = rest.trim().strip_prefix("http-user-agent=") {
                next.user_agent = v.trim().to_string();
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        let Some(pos) = find_http(line) else {
            // Dòng chữ không có link: dùng làm tên cho link kế tiếp.
            if !line.starts_with('<') {
                next.name = clean_name(line);
            }
            continue;
        };
        let before = clean_name(&line[..pos]);
        let rest = &line[pos..];
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let (mut link, after) = (&rest[..end], clean_name(&rest[end..]));
        // Kiểu Kodi: link|Referer=...&User-Agent=...  hoặc kiểu "link|tên"
        let mut tail = String::new();
        if let Some(i) = link.find('|') {
            tail = link[i + 1..].to_string();
            link = &link[..i];
        }
        for kv in tail.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v = url::form_urlencoded::parse(format!("v={v}").as_bytes())
                    .next()
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or_default();
                if k.eq_ignore_ascii_case("referer") || k.eq_ignore_ascii_case("referrer") {
                    next.referer = v;
                } else if k.eq_ignore_ascii_case("user-agent") {
                    next.user_agent = v;
                }
            }
        }
        if url::Url::parse(link).ok().and_then(|u| u.host_str().map(str::len)).is_none() {
            continue;
        }
        let mut e = std::mem::take(&mut next);
        e.url = link.to_string();
        if !before.is_empty() {
            e.name = before;
        } else if e.name.is_empty() {
            let t = clean_name(&tail);
            e.name = if !after.is_empty() {
                after
            } else if !t.is_empty() && !t.contains('=') {
                t
            } else {
                name_from_url(link)
            };
        }
        out.push(e);
    }
    out
}

pub fn to_m3u(items: &[Entry]) -> String {
    let one = |s: &str| s.replace(['\r', '\n'], " ");
    let mut s = String::from("#EXTM3U\n");
    for e in items {
        s.push_str("#EXTINF:-1");
        if !e.group.is_empty() {
            s.push_str(&format!(" group-title=\"{}\"", one(&e.group).replace('"', "'")));
        }
        s.push_str(&format!(",{}\n", one(&e.name)));
        if !e.referer.is_empty() {
            s.push_str(&format!("#EXTVLCOPT:http-referrer={}\n", one(&e.referer)));
        }
        if !e.user_agent.is_empty() {
            s.push_str(&format!("#EXTVLCOPT:http-user-agent={}\n", one(&e.user_agent)));
        }
        s.push_str(&one(&e.url));
        s.push('\n');
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn m3u_roundtrip() {
        let src = "\u{feff}#EXTM3U\r\n#EXTINF:-1 tvg-id=\"a\" group-title=\"Phim, bộ\",Tập 1, phần 2\r\n#EXTVLCOPT:http-referrer=https://goc.com/\r\n#EXTVLCOPT:http-user-agent=Mozilla/5.0 (X; Y)\r\nhttps://a.com/embed/1?x=1&y=2\r\n#EXTINF:-1,Kênh 2\nhttps://b.com/live.m3u8\n";
        let v = parse(src);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0].name, "Tập 1, phần 2");
        assert_eq!(v[0].group, "Phim, bộ");
        assert_eq!(v[0].referer, "https://goc.com/");
        assert_eq!(v[0].user_agent, "Mozilla/5.0 (X; Y)");
        assert_eq!(v[1].user_agent, "");
        assert_eq!(v[1].name, "Kênh 2");
        assert_eq!(v[1].referer, "");
        assert_eq!(parse(&to_m3u(&v)), v);
    }

    #[test]
    fn iframes_and_plain_lines() {
        let v = parse(
            "Phim A | https://x.com/e/1\nhttps://x.com/e/2 | Phim B\nhttps://x.com/e/3|Phim-C\nPhim D\n<iframe width=\"1\"\n data-src=\"no\" src=\"//y.com/v?a=1&amp;b=2\" allowfullscreen></iframe>\n<iframe src='https://z.com/q'></iframe><iframe src=https://z.com/w></iframe>\nhttps://k.com/s.m3u8|Referer=https%3A%2F%2Fr.com%2F&User-Agent=x\nchỉ là chữ",
        );
        let n: Vec<_> = v.iter().map(|e| (e.name.as_str(), e.url.as_str())).collect();
        assert_eq!(n[0], ("Phim A", "https://x.com/e/1"));
        assert_eq!(n[1], ("Phim B", "https://x.com/e/2"));
        assert_eq!(n[2], ("Phim-C", "https://x.com/e/3"));
        assert_eq!(n[3], ("Phim D", "https://y.com/v?a=1&b=2"));
        assert_eq!(n[4], ("z.com · q", "https://z.com/q"));
        assert_eq!(n[5], ("z.com · w", "https://z.com/w"));
        assert_eq!(v[6].referer, "https://r.com/");
        assert_eq!(v[6].user_agent, "x");
        assert_eq!(v.len(), 7);
    }
}
