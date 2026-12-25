//! Chạy mpv như tiến trình con và điều khiển qua JSON IPC.

use crate::sniff::Stream;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::mpsc;

type Pipe = (Box<dyn AsyncRead + Send + Unpin>, Box<dyn AsyncWrite + Send + Unpin>);

const OBSERVE: &[&str] = &[
    "time-pos", "duration", "pause", "volume", "mute", "track-list", "paused-for-cache",
    "seekable", "speed", "hwdec-current",
];

pub struct Mpv {
    child: Child,
    tx: mpsc::UnboundedSender<Value>,
    /// Sống cùng mpv, tắt theo mpv.
    pub relay: Option<crate::relay::Relay>,
}

fn exe_name() -> &'static str {
    if cfg!(windows) { "mpv.exe" } else { "mpv" }
}

/// Tìm mpv cạnh app trước, sau đó mới tới PATH.
pub fn locate(resource_dir: Option<PathBuf>) -> PathBuf {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from));
    for d in [exe_dir, resource_dir].into_iter().flatten() {
        for p in [d.join("mpv").join(exe_name()), d.join(exe_name())] {
            if p.is_file() {
                return p;
            }
        }
    }
    PathBuf::from(exe_name())
}

pub fn args(ipc: &str, wid: Option<isize>, volume: f64) -> Vec<String> {
    let mut a: Vec<String> = [
        "--no-config", "--idle=yes", "--no-terminal", "--profile=fast", "--hwdec=auto-safe",
        "--ytdl=no", "--load-scripts=no", "--osc=no", "--input-default-bindings=no",
        "--input-vo-keyboard=no", "--keep-open=no", "--stop-screensaver=yes",
        "--cache=yes", "--demuxer-max-bytes=64MiB", "--demuxer-max-back-bytes=16MiB",
        "--network-timeout=20", "--hls-bitrate=max", "--osd-level=0",
        // Nhiều trang đặt đuôi .jpg/.png cho đoạn video HLS.
        "--demuxer-lavf-o=allowed_extensions=ALL,extension_picky=0",
    ]
    .map(String::from)
    .into();
    a.push(format!("--volume={}", volume.clamp(0.0, 100.0)));
    a.push(format!("--input-ipc-server={ipc}"));
    if let Some(w) = wid {
        a.push(format!("--wid={w}"));
    }
    a
}

#[cfg(windows)]
async fn connect(path: &str) -> std::io::Result<Pipe> {
    let c = tokio::net::windows::named_pipe::ClientOptions::new().open(path)?;
    let (r, w) = tokio::io::split(c);
    Ok((Box::new(r), Box::new(w)))
}

#[cfg(unix)]
async fn connect(path: &str) -> std::io::Result<Pipe> {
    let (r, w) = tokio::net::UnixStream::connect(path).await?.into_split();
    Ok((Box::new(r), Box::new(w)))
}

fn ipc_path() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let id = format!("embed-list-{}-{}-{t:x}", std::process::id(), N.fetch_add(1, Ordering::Relaxed));
    if cfg!(windows) {
        format!(r"\\.\pipe\{id}")
    } else {
        std::env::temp_dir().join(id).to_string_lossy().into_owned()
    }
}

/// Bỏ ký tự xuống dòng để không chèn được header lạ.
fn header(name: &str, v: &str) -> Option<String> {
    let v: String = v.chars().filter(|c| !c.is_control()).collect();
    (!v.is_empty()).then(|| format!("{name}: {v}"))
}

pub fn load_commands(s: &Stream, start: f64, hls: bool) -> Vec<Value> {
    let one = |v: &str| v.chars().filter(|c| !c.is_control()).collect::<String>();
    let fields: Vec<String> =
        [header("Origin", &s.origin), header("Cookie", &s.cookie)].into_iter().flatten().collect();
    let mut v = vec![
        json!(["set_property", "referrer", one(&s.referer)]),
        json!(["set_property", "http-header-fields", fields]),
        json!(["set_property", "start", if start > 0.0 { format!("{start:.1}") } else { "none".into() }]),
        json!(["set_property", "demuxer-lavf-format", if hls { "hls" } else { "" }]),
        json!(["set_property", "pause", false]),
        json!(["set_property", "vid", "auto"]),
        json!(["set_property", "aid", "auto"]),
        json!(["set_property", "sid", "auto"]),
    ];
    if !s.user_agent.is_empty() {
        v.push(json!(["set_property", "user-agent", one(&s.user_agent)]));
    }
    v.push(json!(["loadfile", s.url, "replace"]));
    v
}

/// Giao diện chỉ được dùng một số lệnh, tránh các lệnh như `run`.
pub fn allowed(cmd: &[Value]) -> bool {
    let s = |i: usize| cmd.get(i).and_then(Value::as_str).unwrap_or("");
    match s(0) {
        "seek" => true,
        "set_property" => matches!(s(1), "pause" | "volume" | "mute" | "speed" | "aid" | "sid" | "vid" | "time-pos"),
        "sub-add" => cmd.len() <= 4 && (s(1).starts_with("https://") || s(1).starts_with("http://")),
        "cycle" => matches!(s(1), "pause" | "mute"),
        _ => false,
    }
}

impl Mpv {
    pub async fn start(
        exe: PathBuf,
        wid: Option<isize>,
        volume: f64,
        on_event: impl Fn(Value) + Send + 'static,
    ) -> Result<Self, String> {
        let path = ipc_path();
        let mut cmd = Command::new(&exe);
        cmd.args(args(&path, wid, volume)).kill_on_drop(true);
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = cmd.spawn().map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => "Không tìm thấy mpv.exe. Hãy đặt nó trong thư mục mpv cạnh app.".to_string(),
            _ => format!("Không chạy được mpv: {e}"),
        })?;

        let began = Instant::now();
        let (r, mut w) = loop {
            match connect(&path).await {
                Ok(p) => break p,
                Err(e) => {
                    if let Ok(Some(st)) = child.try_wait() {
                        return Err(match st.code().map(|c| c as u32) {
                            // STATUS_DLL_NOT_FOUND
                            Some(0xC000_0135) => "mpv.exe thiếu file DLL, thường là vulkan-1.dll. Hãy chép vulkan-1.dll vào thư mục mpv.".into(),
                            _ => format!("mpv thoát ngay khi mở ({st})."),
                        });
                    }
                    if began.elapsed() > Duration::from_secs(10) {
                        return Err(format!("Không kết nối được với mpv: {e}"));
                    }
                    tokio::time::sleep(Duration::from_millis(40)).await;
                }
            }
        };

        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        for (i, p) in OBSERVE.iter().enumerate() {
            let _ = tx.send(json!(["observe_property", i + 1, p]));
        }
        tokio::spawn(async move {
            while let Some(c) = rx.recv().await {
                let line = format!("{}\n", json!({ "command": c }));
                if w.write_all(line.as_bytes()).await.is_err() || w.flush().await.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            let mut lines = BufReader::new(r).lines();
            let (mut last, mut last_at) = (f64::MIN, Instant::now());
            while let Ok(Some(l)) = lines.next_line().await {
                let Ok(v) = serde_json::from_str::<Value>(&l) else { continue };
                match v["event"].as_str() {
                    Some("property-change") => {
                        if v["name"] == "time-pos" {
                            // mpv báo theo từng khung hình; giao diện chỉ cần vài lần mỗi giây.
                            if let Some(t) = v["data"].as_f64() {
                                if (t - last).abs() < 0.5 && last_at.elapsed() < Duration::from_millis(400) {
                                    continue;
                                }
                                (last, last_at) = (t, Instant::now());
                            }
                        }
                        on_event(v);
                    }
                    Some("file-loaded" | "end-file") => on_event(v),
                    _ => {}
                }
            }
            on_event(json!({ "event": "exit" }));
        });
        Ok(Self { child, tx, relay: None })
    }

    pub fn send(&self, cmd: Value) -> bool {
        self.tx.send(cmd).is_ok()
    }

    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None)) && !self.tx.is_closed()
    }

    pub async fn stop(mut self) {
        self.send(json!(["quit"]));
        if tokio::time::timeout(Duration::from_millis(1500), self.child.wait()).await.is_err() {
            let _ = self.child.kill().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whitelist() {
        assert!(allowed(&[json!("seek"), json!(5)]));
        assert!(allowed(&[json!("set_property"), json!("pause"), json!(true)]));
        assert!(allowed(&[json!("sub-add"), json!("https://a/b.vtt"), json!("select")]));
        assert!(!allowed(&[json!("sub-add"), json!("C:\\\\a.srt")]));
        assert!(!allowed(&[json!("run"), json!("calc.exe")]));
        assert!(!allowed(&[json!("set_property"), json!("ytdl-path"), json!("x")]));
    }

    #[test]
    fn no_header_injection() {
        let s = Stream { url: "https://a/b.m3u8".into(), cookie: "a=1\r\nX: y".into(), ..Default::default() };
        let c = load_commands(&s, 0.0, false);
        assert_eq!(c[1][2], json!(["Cookie: a=1X: y"]));
    }

    /// Chạy với mpv thật và máy chủ HLS giả đòi đúng Referer (xem tests/hls_server.py).
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn plays_real_stream() {
        let url = std::env::var("TEST_HLS").unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let m = Mpv::start(locate(None), None, 50.0, move |v| { let _ = tx.send(v); }).await.unwrap();
        async fn until(rx: &mut mpsc::UnboundedReceiver<Value>, f: impl Fn(&Value) -> bool) -> Value {
            tokio::time::timeout(Duration::from_secs(30), async {
                loop {
                    let v = rx.recv().await.unwrap();
                    if f(&v) { return v; }
                }
            }).await.expect("hết giờ chờ")
        }
        // Thiếu referer: máy chủ trả 403, mpv phải báo lỗi.
        for c in load_commands(&Stream { url: url.clone(), ..Default::default() }, 0.0, false) { m.send(c); }
        let e = until(&mut rx, |v| v["event"] == "end-file").await;
        assert_eq!(e["reason"], "error");
        // Đủ referer, cookie: phát được, bắt đầu từ giây thứ 4.
        let s = Stream { url, referer: "https://goc.test/".into(), cookie: "k=1".into(), user_agent: "UA-Test".into(), ..Default::default() };
        for c in load_commands(&s, 4.0, false) { m.send(c); }
        until(&mut rx, |v| v["event"] == "file-loaded").await;
        let t = until(&mut rx, |v| v["name"] == "time-pos" && v["data"].as_f64().is_some_and(|t| t > 0.5)).await;
        assert!(t["data"].as_f64().unwrap() >= 3.0, "{t}");
        m.send(json!(["seek", 9, "absolute"]));
        let e = until(&mut rx, |v| v["event"] == "end-file").await;
        assert_eq!(e["reason"], "eof");
        m.stop().await;
        until(&mut rx, |v| v["event"] == "exit").await;
    }
}
