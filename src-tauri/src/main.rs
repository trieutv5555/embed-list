#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod capture;
mod data;
mod mpv;
mod playlist;
mod poster;
mod relay;
mod sniff;
mod surface;
mod update;

use mpv::Mpv;
use playlist::Entry;
use serde_json::{json, Value};
use sniff::Stream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use surface::Bounds;
use tauri::webview::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebviewBuilder};
use tauri::{AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, State, Url, Webview, WebviewUrl};
use tauri_plugin_dialog::DialogExt;

type Res<T> = Result<T, String>;

#[derive(Default)]
struct App {
    /// Khoá giữ suốt lúc mở/đóng để các lần bấm nhanh không chồng nhau.
    embed: tokio::sync::Mutex<Option<Webview>>,
    mpv: tokio::sync::Mutex<Option<Mpv>>,
    mpv_gen: Arc<AtomicU64>,
    embed_id: AtomicU64,
    /// Số thứ tự mới nhất từ giao diện; lệnh đến muộn của mục cũ bị bỏ qua.
    embed_seq: AtomicU64,
    mpv_seq: AtomicU64,
}

fn stale(seq: &AtomicU64, id: u64) -> bool {
    seq.fetch_max(id, Ordering::SeqCst) > id
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Trả bàn phím về giao diện: trang embed bị đóng thì không ô nào còn nhận phím.
fn focus_ui(app: &AppHandle) {
    // Không giành bàn phím khi người dùng đang ở app khác.
    if app.get_window("main").and_then(|w| w.is_focused().ok()) == Some(true) {
        if let Some(w) = app.get_webview("main") {
            let _ = w.set_focus();
        }
    }
}

fn notify(app: &AppHandle, event: &str, payload: Value) {
    let _ = app.emit_to(EventTarget::webview("main"), event, payload);
}

// ---------- Cập nhật ----------

fn exe_dir() -> Res<PathBuf> {
    std::env::current_exe().map_err(err)?.parent().map(Path::to_path_buf).ok_or("Không thấy thư mục của app".into())
}

#[tauri::command]
fn app_info(app: AppHandle) -> Res<Value> {
    let version = app.package_info().version.to_string();
    if is_beta(&app) {
        return Ok(json!({ "version": version, "kind": "", "note": "Bản thử (Beta) không tự cập nhật." }));
    }
    Ok(json!({ "version": version, "kind": update::kind(&exe_dir()?) }))
}

#[tauri::command]
async fn update_install(app: AppHandle, st: State<'_, App>, url: String, size: u64, sha256: String) -> Res<()> {
    if is_beta(&app) || !update::allowed(&url) || size > 300 << 20 {
        return Err("Link cập nhật không hợp lệ".into());
    }
    let mut res = request(http_url(&url)?, "EmbedList", "", "*/*").await?;
    if !res.status().is_success() {
        return Err(format!("Máy chủ trả về lỗi {}", res.status().as_u16()));
    }
    let (mut file, mut told) = (Vec::with_capacity(size as usize), 0);
    while let Some(c) = res.chunk().await.map_err(err)? {
        file.extend_from_slice(&c);
        if file.len() as u64 > size {
            break;
        }
        if file.len() - told > 1 << 20 {
            told = file.len();
            notify(&app, "update", json!({ "done": told, "total": size }));
        }
    }
    if file.len() as u64 != size || update::sha256(&file) != sha256 {
        return Err("File tải về bị hỏng, thử lại sau".into());
    }
    // mpv đang mở thì file của nó bị khoá, không chép đè được.
    if let Some(m) = st.mpv.lock().await.take() {
        m.stop().await;
    }
    update::install(&file, &exe_dir()?, &std::env::temp_dir()).map_err(err)?;
    app.exit(0);
    Ok(())
}

// ---------- Danh sách ----------

fn library_path(app: &AppHandle) -> Res<PathBuf> {
    let d = &app.state::<data::Dirs>().library;
    std::fs::create_dir_all(d).map_err(err)?;
    Ok(d.join("library.json"))
}

/// Bản build từ nhánh thử nghiệm: tên và nơi lưu dữ liệu riêng, cài song song với bản chính.
fn is_beta(app: &AppHandle) -> bool {
    app.config().identifier.ends_with(".beta")
}

#[tauri::command]
fn load_library(app: AppHandle) -> Res<Option<Value>> {
    let p = library_path(&app)?;
    let read = |p: &Path| std::fs::read(p).ok().and_then(|b| serde_json::from_slice(&b).ok());
    let own = read(&p).or_else(|| read(&p.with_extension("bak")));
    // Bản thử mở lần đầu: chép danh sách và nguồn từ bản chính, chỉ đọc chứ không ghi vào đó.
    let main = || app.path().data_dir().ok().map(|d| d.join("vn.embedlist.app").join("library.json"));
    Ok(own.or_else(|| if is_beta(&app) { main().and_then(|m| read(&m)) } else { None }))
}

#[tauri::command]
fn save_library(app: AppHandle, data: Value) -> Res<()> {
    let p = library_path(&app)?;
    let tmp = p.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec(&data).map_err(err)?).map_err(err)?;
    if p.exists() {
        let _ = std::fs::copy(&p, p.with_extension("bak"));
    }
    std::fs::rename(&tmp, &p).map_err(err)
}

#[tauri::command]
fn parse_links(text: String) -> Vec<Entry> {
    playlist::parse(&text)
}

fn read_list(p: &Path) -> Res<Vec<Entry>> {
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !matches!(ext.as_str(), "m3u" | "m3u8" | "txt") {
        return Err("Chỉ nhập được file .m3u, .m3u8 hoặc .txt".into());
    }
    if std::fs::metadata(p).map_err(err)?.len() > 50 << 20 {
        return Err("File lớn hơn 50 MB".into());
    }
    let b = std::fs::read(p).map_err(err)?;
    Ok(playlist::parse(&String::from_utf8_lossy(&b)))
}

#[tauri::command]
async fn import_file(app: AppHandle) -> Res<Option<Vec<Entry>>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().add_filter("Danh sách", &["m3u", "m3u8", "txt"]).pick_file(move |f| {
        let _ = tx.send(f);
    });
    match rx.await.map_err(err)? {
        Some(f) => read_list(&f.into_path().map_err(err)?).map(Some),
        None => Ok(None),
    }
}

#[tauri::command]
async fn import_dropped(paths: Vec<PathBuf>) -> Res<Vec<Entry>> {
    let mut all = Vec::new();
    for p in paths {
        all.extend(read_list(&p)?);
    }
    Ok(all)
}

#[tauri::command]
async fn export_file(app: AppHandle, items: Vec<Entry>) -> Res<bool> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().add_filter("M3U", &["m3u"]).set_file_name("embed-list.m3u").save_file(move |f| {
        let _ = tx.send(f);
    });
    match rx.await.map_err(err)? {
        Some(f) => {
            std::fs::write(f.into_path().map_err(err)?, playlist::to_m3u(&items)).map_err(err)?;
            Ok(true)
        }
        None => Ok(false),
    }
}

// ---------- API phim ----------

async fn request(url: Url, user_agent: &str, referer: &str, accept: &str) -> Res<reqwest::Response> {
    request_with(url, user_agent, referer, accept, None).await
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).cookie_store(true).build().unwrap_or_default())
}

/// Có `form` thì gửi POST giống lệnh gọi ngầm (AJAX) của trang.
async fn request_with(url: Url, user_agent: &str, referer: &str, accept: &str, form: Option<String>) -> Res<reqwest::Response> {
    let client = client();
    let mut req = match form {
        Some(body) => {
            let origin = url.origin().ascii_serialization();
            client.post(url).header("Origin", origin).header("X-Requested-With", "XMLHttpRequest")
                .header("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8").body(body)
        }
        None => client.get(url),
    }
    .header("User-Agent", user_agent)
    .header("Accept", accept);
    if !referer.is_empty() {
        req = req.header("Referer", referer);
    }
    req.send().await.map_err(|e| {
        if e.is_builder() { "Referer hoặc User-Agent có ký tự không hợp lệ".into() } else if e.is_timeout() { "Máy chủ không trả lời sau 20 giây".into() } else { format!("Không kết nối được ({e})") }
    })
}

/// Tải phần đầu của một link, mỗi byte thành một ký tự, để bộ tìm link biết nó thật sự là gì.
#[tauri::command]
async fn peek(url: String, referer: String, origin: String, cookie: String, user_agent: String) -> Res<Value> {
    let limit = Duration::from_secs(8);
    let mut req = client().get(http_url(&url)?).timeout(limit).header("Accept", "*/*");
    for (k, v) in [("Referer", referer), ("Origin", origin), ("Cookie", cookie), ("User-Agent", user_agent)] {
        if !v.is_empty() {
            req = req.header(k, v);
        }
    }
    let mut res = req.send().await.map_err(err)?;
    let (status, size, at) = (res.status(), res.content_length(), res.url().to_string());
    let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let mut head = Vec::new();
    if status.is_success() {
        while !sniff::enough(&head) {
            match res.chunk().await {
                Ok(Some(c)) => head.extend_from_slice(&c),
                Err(e) if head.is_empty() => return Err(err(e)),
                _ => break,
            }
        }
    }
    let head: String = head.iter().map(|b| *b as char).collect();
    Ok(json!({ "status": status.as_u16(), "type": kind, "size": size.map_or(-1, |n| n as i64), "url": at, "head": head }))
}

/// Mã trả lời của máy chủ, để giải thích vì sao mpv không mở được link.
#[tauri::command]
async fn probe(url: String, referer: String, user_agent: String) -> Res<u16> {
    Ok(request(http_url(&url)?, &user_agent, &referer, "*/*").await?.status().as_u16())
}

async fn download(url: Url, user_agent: &str, referer: &str, accept: &str, max: usize) -> Res<Vec<u8>> {
    body(request(url, user_agent, referer, accept).await?, max).await
}

async fn body(mut res: reqwest::Response, max: usize) -> Res<Vec<u8>> {
    if !res.status().is_success() {
        return Err(format!("Máy chủ trả về lỗi {}", res.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(c) = res.chunk().await.map_err(err)? {
        if body.len() + c.len() > max {
            return Err("Nội dung trả về quá lớn".into());
        }
        body.extend_from_slice(&c);
    }
    Ok(body)
}

/// Tải JSON của API hoặc HTML của trang phim, giao diện tự phân biệt.
#[tauri::command]
async fn fetch_text(url: String, referer: String, user_agent: String, body: Option<String>) -> Res<String> {
    let accept = "application/json,text/html;q=0.9,*/*;q=0.8";
    let res = request_with(http_url(&url)?, &user_agent, &referer, accept, body.filter(|b| !b.is_empty())).await?;
    let b = self::body(res, 20 << 20).await?;
    Ok(String::from_utf8_lossy(&b).into_owned())
}

/// Đọc mã trang embed để lấy link phụ đề, không cần mở trang trong WebView.
#[tauri::command]
async fn find_subs(url: String, referer: String, user_agent: String) -> Res<Vec<String>> {
    let u = http_url(&url)?;
    let b = download(u.clone(), &user_agent, &referer, "text/html", 5 << 20).await?;
    Ok(sniff::subtitles_in(&String::from_utf8_lossy(&b), &u))
}

/// Poster đã thu nhỏ (RGBA). Ảnh nhỏ được lưu trên đĩa để lần sau khỏi tải lại.
#[tauri::command]
async fn poster(app: AppHandle, url: String, w: u32, h: u32, referer: String, user_agent: String) -> Res<tauri::ipc::Response> {
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    let (w, h) = (w.clamp(1, 400), h.clamp(1, 600));
    let link = http_url(&url)?;
    let mut key = std::hash::DefaultHasher::new();
    std::hash::Hash::hash(&(&url, w, h), &mut key);
    let dir = app.state::<data::Dirs>().posters.clone();
    let file = dir.join(format!("{:016x}", std::hash::Hasher::finish(&key)));
    let size = (w * h * 4) as usize;
    if let Some(b) = std::fs::read(&file).ok().filter(|b| b.len() == size) {
        return Ok(tauri::ipc::Response::new(b));
    }
    let _slot = SLOTS.acquire().await.map_err(err)?;
    let raw = download(link, &user_agent, &referer, "image/webp,image/png,image/jpeg", 15 << 20).await?;
    let small = tauri::async_runtime::spawn_blocking(move || poster::shrink(&raw, w, h)).await.map_err(err)??;
    let _ = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&file, &small));
    Ok(tauri::ipc::Response::new(small))
}

// ---------- Trang embed ----------

fn http_url(s: &str) -> Res<Url> {
    let u = Url::parse(s).map_err(|_| "Link không hợp lệ".to_string())?;
    if matches!(u.scheme(), "http" | "https") && u.host_str().is_some() {
        Ok(u)
    } else {
        Err("Chỉ mở được link http hoặc https".into())
    }
}

/// Mở trang. `hidden`: đặt ngoài vùng nhìn thấy và tắt tiếng để dò luồng.
#[tauri::command]
async fn embed_open(
    app: AppHandle, st: State<'_, App>, id: u64, url: String, referer: String, user_agent: String,
    bounds: Bounds, hidden: bool, ads: Vec<String>,
) -> Res<()> {
    let target = http_url(&url)?;
    let mut slot = st.embed.lock().await;
    if stale(&st.embed_seq, id) {
        return Ok(());
    }
    if let Some(old) = slot.take() {
        let _ = old.close();
    }
    let window = app.get_window("main").ok_or("Không thấy cửa sổ chính")?;
    let loaded = Arc::new(AtomicBool::new(false));
    let (nav, app2) = (loaded.clone(), app.clone());
    let hosts = Mutex::new(Vec::<String>::new());

    #[cfg(windows)]
    let first = Url::parse("about:blank").unwrap();
    #[cfg(not(windows))]
    let first = target.clone();

    let label = format!("embed-{}", st.embed_id.fetch_add(1, Ordering::Relaxed));
    let mut builder = WebviewBuilder::new(label, WebviewUrl::External(first))
        .data_directory(app.state::<data::Dirs>().embed.clone())
        .focused(!hidden)
        .initialization_script_for_all_frames(include_str!("autoplay.js"))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_navigation(move |u| {
            if u.as_str() == "about:blank" {
                return true;
            }
            if !matches!(u.scheme(), "http" | "https") {
                return false;
            }
            // Trang đã tải xong mà còn nhảy sang tên miền khác thường là quảng cáo.
            let host = u.host_str().unwrap_or("").to_string();
            let mut known = hosts.lock().unwrap();
            if nav.load(Ordering::Relaxed) && !known.contains(&host) {
                return false;
            }
            known.push(host);
            true
        })
        .on_page_load(move |_, p| {
            if p.event() == PageLoadEvent::Finished && p.url().as_str() != "about:blank" {
                loaded.store(true, Ordering::Relaxed);
                notify(&app2, "embed-loaded", json!({ "id": id }));
            }
        });

    if !user_agent.is_empty() {
        builder = builder.user_agent(&user_agent);
    }

    let x = if hidden { -20000.0 } else { bounds.x };
    let wv = window
        .add_child(
            builder,
            PhysicalPosition::new(x, bounds.y),
            PhysicalSize::new(bounds.w.max(320.0), bounds.h.max(180.0)),
        )
        .map_err(err)?;

    #[cfg(windows)]
    {
        let (a1, a2, a3) = (app.clone(), app.clone(), app.clone());
        wv.with_webview(move |p| {
            let hooks = capture::Hooks {
                start_url: target.to_string(),
                referer,
                ads,
                muted: hidden,
                on_request: Box::new(move |mut v| {
                    v["id"] = json!(id);
                    notify(&a3, "request", v);
                }),
                on_fullscreen: Box::new(move |on| notify(&a1, "embed-fullscreen", json!(on))),
            };
            if let Err(e) = capture::attach(p.controller(), p.environment(), hooks) {
                notify(&a2, "embed-error", json!({ "id": id, "message": e.to_string() }));
            }
        })
        .map_err(err)?;
    }
    #[cfg(not(windows))]
    let _ = (referer, ads);

    *slot = Some(wv);
    if hidden {
        focus_ui(&app);
    }
    Ok(())
}

/// Đặt lại vị trí. `bounds` rỗng nghĩa là đẩy ra ngoài vùng nhìn thấy.
#[tauri::command]
async fn embed_place(st: State<'_, App>, bounds: Option<Bounds>, muted: bool) -> Res<()> {
    let slot = st.embed.lock().await;
    let Some(wv) = slot.as_ref() else { return Ok(()) };
    match bounds {
        Some(b) => {
            wv.set_position(PhysicalPosition::new(b.x, b.y)).map_err(err)?;
            wv.set_size(PhysicalSize::new(b.w.max(1.0), b.h.max(1.0))).map_err(err)?;
        }
        None => wv.set_position(PhysicalPosition::new(-20000.0, 0.0)).map_err(err)?,
    }
    #[cfg(windows)]
    wv.with_webview(move |p| capture::set_muted(&p.controller(), muted)).map_err(err)?;
    #[cfg(not(windows))]
    let _ = muted;
    Ok(())
}

#[tauri::command]
async fn embed_close(app: AppHandle, st: State<'_, App>, id: u64) -> Res<()> {
    let mut slot = st.embed.lock().await;
    if stale(&st.embed_seq, id) {
        return Ok(());
    }
    if let Some(wv) = slot.take() {
        wv.close().map_err(err)?;
        focus_ui(&app);
    }
    Ok(())
}

// ---------- mpv ----------

/// Giữ sự kiện của mpv lại trong lúc còn kiểm tra ảnh giả, để lỗi của lần mở thử không lọt ra giao diện.
#[derive(Default)]
struct Held {
    events: Option<Vec<Value>>,
    first: Option<f64>,
}

impl Held {
    /// Trả về những sự kiện được gửi đi ngay.
    fn pass(&mut self, v: Value) -> Vec<Value> {
        let Some(q) = self.events.as_mut() else { return vec![v] };
        let at = if v["name"] == "time-pos" { v["data"].as_f64() } else { None };
        q.push(v);
        // Hình đã chạy thật thì khỏi chờ kết quả kiểm tra.
        match (at, self.first) {
            (Some(t), Some(first)) if t - first >= 1.0 => self.events.take().unwrap_or_default(),
            (Some(t), None) => {
                self.first = Some(t);
                Vec::new()
            }
            _ => Vec::new(),
        }
    }
}

/// Mở một mpv mới cho luồng này. Trả về số thứ tự, hoặc None nếu người dùng đã chuyển sang mục khác.
async fn launch(app: &AppHandle, id: u64, stream: &Stream, start: f64, volume: f64, hls: bool, relay: Option<relay::Relay>, held: Arc<Mutex<Held>>) -> Res<Option<u64>> {
    let st = app.state::<App>();
    let mut slot = st.mpv.lock().await;
    if stale(&st.mpv_seq, id) {
        return Ok(None);
    }
    // Mỗi lần phát dùng một tiến trình mới: không lẫn sự kiện và header của video trước.
    let gen = st.mpv_gen.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(old) = slot.take() {
        tauri::async_runtime::spawn(old.stop());
    }
    #[cfg(windows)]
    let wid = Some(surface::handle()).filter(|h| *h != 0);
    #[cfg(not(windows))]
    let wid = None;
    let (app2, current) = (app.clone(), st.mpv_gen.clone());
    let mut m = Mpv::start(mpv::locate(app.path().resource_dir().ok()), wid, volume, move |mut v| {
        if current.load(Ordering::SeqCst) == gen {
            v["id"] = json!(id);
            let mut held = held.lock().unwrap();
            for v in held.pass(v) {
                notify(&app2, "mpv", v);
            }
        }
    })
    .await?;
    for c in mpv::load_commands(stream, start, hls) {
        m.send(c);
    }
    if !m.alive() {
        return Err("mpv đã thoát bất ngờ".into());
    }
    m.relay = relay;
    *slot = Some(m);
    Ok(Some(gen))
}

/// Phát qua trạm: trạm tự gửi Referer, Cookie tới nguồn, mpv chỉ nói chuyện với trạm.
async fn launch_relayed(app: &AppHandle, id: u64, stream: &Stream, start: f64, volume: f64) -> Res<()> {
    let r = relay::start(stream).await.map_err(err)?;
    let local = Stream { url: r.url.clone(), ..Default::default() };
    launch(app, id, &local, start, volume, false, Some(r), Arc::default()).await.map(|_| ())
}

#[tauri::command]
async fn mpv_play(app: AppHandle, id: u64, stream: Stream, start: f64, volume: f64) -> Res<()> {
    http_url(&stream.url)?;
    let odd = sniff::odd_name(&stream.url);
    let m3u8 = stream.url.to_ascii_lowercase().contains(".m3u8");
    if (odd || m3u8) && relay::known(&stream) {
        return launch_relayed(&app, id, &stream, start, volume).await;
    }
    if odd {
        // Đuôi lạ thì phải biết là gì trước, FFmpeg mới không tự nhận ra HLS.
        let kind = relay::inspect(&stream).await;
        if kind == relay::Kind::Fake {
            relay::remember(&stream);
            return launch_relayed(&app, id, &stream, start, volume).await;
        }
        return launch(&app, id, &stream, start, volume, kind == relay::Kind::Hls, None, Arc::default()).await.map(|_| ());
    }
    if !m3u8 {
        return launch(&app, id, &stream, start, volume, false, None, Arc::default()).await.map(|_| ());
    }
    // Hầu hết luồng m3u8 là bình thường: mở luôn, vừa phát vừa kiểm tra.
    let held = Arc::new(Mutex::new(Held { events: Some(Vec::new()), first: None }));
    let Some(gen) = launch(&app, id, &stream, start, volume, false, None, held.clone()).await? else { return Ok(()) };
    tauri::async_runtime::spawn(async move {
        let fake = relay::inspect(&stream).await == relay::Kind::Fake;
        if app.state::<App>().mpv_gen.load(Ordering::SeqCst) != gen {
            return;
        }
        {
            let mut h = held.lock().unwrap();
            let Some(events) = h.events.take() else { return };
            if !fake {
                for v in events {
                    notify(&app, "mpv", v);
                }
                return;
            }
            // Bỏ hết sự kiện của lần mở thử, kể cả những cái còn đến sau.
            h.events = Some(Vec::new());
            h.first = Some(f64::MAX);
        }
        relay::remember(&stream);
        notify(&app, "mpv", json!({ "id": id, "event": "reopen" }));
        if launch_relayed(&app, id, &stream, start, volume).await.is_err() {
            notify(&app, "mpv", json!({ "id": id, "event": "end-file", "reason": "error" }));
        }
    });
    Ok(())
}

#[tauri::command]
async fn mpv_command(st: State<'_, App>, cmd: Vec<Value>) -> Res<()> {
    if !mpv::allowed(&cmd) {
        return Err("Lệnh không được phép".into());
    }
    if let Some(m) = st.mpv.lock().await.as_ref() {
        m.send(Value::Array(cmd));
    }
    Ok(())
}

#[tauri::command]
async fn mpv_stop(st: State<'_, App>, id: u64) -> Res<()> {
    let mut slot = st.mpv.lock().await;
    if stale(&st.mpv_seq, id) {
        return Ok(());
    }
    let old = slot.take();
    st.mpv_gen.fetch_add(1, Ordering::SeqCst);
    drop(slot);
    if let Some(m) = old {
        m.stop().await;
    }
    Ok(())
}

#[tauri::command]
fn video_place(app: AppHandle, bounds: Option<Bounds>) -> Res<()> {
    app.run_on_main_thread(move || {
        #[cfg(windows)]
        surface::place(bounds);
        #[cfg(not(windows))]
        let _ = bounds;
    })
    .map_err(err)
}

#[tauri::command]
async fn set_fullscreen(app: AppHandle, on: bool) -> Res<()> {
    let w = app.get_window("main").ok_or("Không thấy cửa sổ chính")?;
    w.set_fullscreen(on).map_err(err)
}

fn main() {
    // mpv thiếu DLL thì báo lỗi ngay trong app thay vì bật hộp thoại của Windows và treo ở đó.
    // Tiến trình con thừa hưởng thiết lập này.
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Diagnostics::Debug::{SetErrorMode, SEM_FAILCRITICALERRORS};
        SetErrorMode(SEM_FAILCRITICALERRORS);
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(App::default())
        .setup(|app| {
            let path = app.path();
            let old = data::Old { roaming: path.app_data_dir()?, local: path.app_local_data_dir()?, cache: path.app_cache_dir()? };
            let exe = std::env::current_exe().ok();
            // Phải chuyển dữ liệu trước khi mở cửa sổ, lúc WebView2 chưa giữ file nào.
            let dirs = data::open(exe.as_deref().and_then(Path::parent), &std::env::temp_dir(), &old);
            let conf = app.config().app.windows.first().ok_or("thiếu cấu hình cửa sổ")?.clone();
            let mut win = tauri::WebviewWindowBuilder::from_config(app.handle(), &conf)?;
            if let Some(d) = &dirs.webview {
                win = win.data_directory(d.clone());
            }
            // Kịch bản của tests/smoke, chỉ có trong bản chạy thử.
            #[cfg(debug_assertions)]
            if let Some(js) = std::env::var("SMOKE_JS").ok().and_then(|p| std::fs::read_to_string(p).ok()) {
                win = win.initialization_script(js);
            }
            let posters = dirs.posters.clone();
            app.manage(dirs);
            win.build()?;
            if is_beta(app.handle()) {
                if let Some(w) = app.get_window("main") {
                    let _ = w.set_title("Embed List Beta");
                }
            }
            std::thread::spawn(move || poster::prune(&posters));
            #[cfg(windows)]
            {
                let h = app.handle().clone();
                let win = app.get_window("main").ok_or("thiếu cửa sổ chính")?;
                surface::create(win.hwnd()?, move |kind, v| {
                    if kind == "click" {
                        // Trả bàn phím về giao diện để phím tắt hoạt động.
                        if let Some(w) = h.get_webview("main") {
                            let _ = w.set_focus();
                        }
                    }
                    notify(&h, "video-input", json!({ "kind": kind, "value": v }));
                })?;
            }
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_library, save_library, parse_links, import_file, import_dropped, export_file, fetch_text, find_subs, poster, probe,
            peek, embed_open, embed_place, embed_close, mpv_play, mpv_command, mpv_stop, video_place, set_fullscreen, app_info, update_install
        ])
        .build(tauri::generate_context!())
        .expect("không khởi động được app")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                // Không để mpv chạy ngầm sau khi đóng app.
                tauri::async_runtime::block_on(async {
                    if let Some(m) = app.state::<App>().mpv.lock().await.take() {
                        m.stop().await;
                    }
                });
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn holds_events_until_picture_moves() {
        let at = |t: f64| json!({ "event": "property-change", "name": "time-pos", "data": t });
        let mut h = Held { events: Some(Vec::new()), first: None };
        assert!(h.pass(json!({ "event": "file-loaded" })).is_empty());
        assert!(h.pass(at(60.0)).is_empty() && h.pass(at(60.5)).is_empty());
        assert_eq!(h.pass(at(61.2)).len(), 4);
        assert_eq!(h.pass(at(61.6)).len(), 1);
        assert_eq!(Held::default().pass(at(0.0)).len(), 1);
    }
}
