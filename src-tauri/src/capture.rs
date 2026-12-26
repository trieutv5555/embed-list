//! Theo dõi các yêu cầu mạng của trang embed trong WebView2.

use crate::sniff::is_ad;
use crate::surface;
use serde_json::{json, Value};
use std::sync::Arc;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    take_pwstr, ContainsFullScreenElementChangedEventHandler, WebResourceRequestedEventHandler,
    WebResourceResponseReceivedEventHandler, WebResourceResponseViewGetContentCompletedHandler,
};
use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
use windows::Win32::System::Com::IStream;

pub struct Hooks {
    pub start_url: String,
    pub referer: String,
    /// Các tên miền quảng cáo cần chặn, rỗng là không chặn.
    pub ads: Vec<String>,
    pub muted: bool,
    /// Mỗi request của trang, theo dạng ui/finder.js cần: url, kind, type, status, header và nội dung nếu là danh sách phát hoặc JSON.
    pub on_request: Box<dyn Fn(Value) + Send + Sync>,
    pub on_fullscreen: Box<dyn Fn(bool) + Send + Sync>,
}

unsafe fn text(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match f(&mut p) {
        Ok(()) if !p.is_null() => take_pwstr(p),
        _ => String::new(),
    }
}

unsafe fn req_header(h: &ICoreWebView2HttpRequestHeaders, name: &str) -> String {
    text(|p| h.GetHeader(&HSTRING::from(name), p))
}

unsafe fn describe(req: &ICoreWebView2WebResourceRequest, ua: &str) -> Option<Value> {
    let h = req.Headers().ok()?;
    Some(json!({
        "url": text(|p| req.Uri(p)),
        "referer": req_header(&h, "Referer"),
        "origin": req_header(&h, "Origin"),
        "cookie": req_header(&h, "Cookie"),
        "user_agent": ua,
        "type": "",
        "status": 0,
    }))
}

unsafe fn is_get(req: &ICoreWebView2WebResourceRequest) -> bool {
    text(|p| req.Method(p)).eq_ignore_ascii_case("GET")
}

/// Loại request, None là thứ chắc chắn không liên quan tới video.
fn kind_of(c: COREWEBVIEW2_WEB_RESOURCE_CONTEXT) -> Option<&'static str> {
    match c {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT => Some("doc"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA => Some("media"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET
        | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MANIFEST => None,
        _ => Some("xhr"),
    }
}

/// Đáng đọc nội dung: chữ, hoặc không rõ loại nhưng nhỏ. Không đụng vào các đoạn phim.
fn worth(ct: &str, size: i64) -> bool {
    let ct = ct.to_ascii_lowercase();
    if ["mpegurl", "dash+xml", "json", "text/plain", "xml"].iter().any(|t| ct.contains(t)) && !ct.contains("html") {
        return size <= 2 << 20;
    }
    (ct.is_empty() || ct.contains("octet-stream")) && size > 0 && size < 300_000
}

/// Chỉ giữ danh sách phát và JSON nhỏ, thứ khác không cần.
fn keep(b: &[u8]) -> String {
    let t = String::from_utf8_lossy(b);
    let head = t.trim_start_matches('\u{feff}').trim_start();
    let list = head.starts_with("#EXTM3U") || head.chars().take(2000).collect::<String>().contains("<MPD");
    if list || (head.starts_with(['{', '[']) && b.len() < 200_000) { t.into_owned() } else { String::new() }
}

unsafe fn read_all(s: &IStream, max: usize) -> Vec<u8> {
    let (mut out, mut b) = (Vec::new(), vec![0u8; 32 << 10]);
    while out.len() < max {
        let mut n = 0u32;
        if s.Read(b.as_mut_ptr().cast(), b.len() as u32, Some(&mut n)).is_err() || n == 0 {
            break;
        }
        out.extend_from_slice(&b[..n as usize]);
    }
    out
}

pub fn set_muted(ctl: &ICoreWebView2Controller, muted: bool) {
    unsafe {
        if let Ok(c) = ctl.CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_8>()) {
            let _ = c.SetIsMuted(muted);
        }
    }
}

/// Phải gọi trên luồng chính. Gắn bộ theo dõi xong mới mở trang.
pub fn attach(ctl: ICoreWebView2Controller, env: ICoreWebView2Environment, hooks: Hooks) -> windows::core::Result<()> {
    unsafe {
        let mut hwnd = Default::default();
        if ctl.ParentWindow(&mut hwnd).is_ok() {
            surface::raise(hwnd);
        }
        let core = ctl.CoreWebView2()?;
        let ua = core
            .Settings()
            .and_then(|s| s.cast::<ICoreWebView2Settings2>())
            .map(|s| text(|p| s.UserAgent(p)))
            .unwrap_or_default();
        set_muted(&ctl, hooks.muted);

        let hooks = Arc::new(hooks);
        let start = HSTRING::from(hooks.start_url.as_str());
        let mut token = 0i64;

        // Bản mới của WebView2 mới báo cả yêu cầu nằm trong iframe khác tên miền.
        let all = windows::core::w!("*");
        match core.cast::<ICoreWebView2_22>() {
            Ok(c) => c.AddWebResourceRequestedFilterWithRequestSourceKinds(
                all,
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            )?,
            #[allow(deprecated)]
            Err(_) => core.AddWebResourceRequestedFilter(all, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
        }

        let (h, u) = (hooks.clone(), ua.clone());
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let req = args.Request()?;
                let uri = text(|p| req.Uri(p));
                if is_ad(&uri, &h.ads) {
                    let r = env.CreateWebResourceResponse(None, 403, windows::core::w!("Blocked"), PCWSTR::null())?;
                    args.SetResponse(&r)?;
                    return Ok(());
                }
                if !h.referer.is_empty() && uri == h.start_url {
                    req.Headers()?.SetHeader(windows::core::w!("Referer"), &HSTRING::from(h.referer.as_str()))?;
                }
                let mut context = Default::default();
                args.ResourceContext(&mut context)?;
                let Some(kind) = kind_of(context) else { return Ok(()) };
                if is_get(&req) {
                    if let Some(mut v) = describe(&req, &u) {
                        v["kind"] = json!(kind);
                        (h.on_request)(v);
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;

        if let Ok(c2) = core.cast::<ICoreWebView2_2>() {
            let h = hooks.clone();
            c2.add_WebResourceResponseReceived(
                &WebResourceResponseReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let (req, res) = (args.Request()?, args.Response()?);
                    let mut status = 0;
                    res.StatusCode(&mut status)?;
                    // 3xx: link gốc vẫn dùng được, bước chuyển hướng sẽ có phản hồi riêng.
                    if (300..400).contains(&status) || status == 0 {
                        return Ok(());
                    }
                    let headers = res.Headers()?;
                    let ct = text(|p| headers.GetHeader(windows::core::w!("Content-Type"), p));
                    let low = ct.to_ascii_lowercase();
                    // Đoạn phim giả làm ảnh BMP vẫn cần, các loại ảnh khác thì không.
                    if ["image/", "font", "css", "javascript"].iter().any(|t| low.contains(t)) && !low.contains("bmp") {
                        return Ok(());
                    }
                    let get = is_get(&req);
                    // Lệnh POST chỉ đáng quan tâm khi trả về JSON có link.
                    if !get && !low.contains("json") {
                        return Ok(());
                    }
                    let Some(mut v) = describe(&req, &ua) else { return Ok(()) };
                    v["type"] = json!(ct);
                    v["status"] = json!(status);
                    if low.contains("text/html") {
                        v["kind"] = json!("doc");
                    }
                    let size = text(|p| headers.GetHeader(windows::core::w!("Content-Length"), p)).parse().unwrap_or(-1);
                    if status != 200 || !worth(&ct, size) {
                        if get {
                            (h.on_request)(v);
                        }
                        return Ok(());
                    }
                    let h = h.clone();
                    res.GetContent(&WebResourceResponseViewGetContentCompletedHandler::create(Box::new(move |_, s| {
                        let body = s.map(|s| keep(&read_all(&s, 2 << 20))).unwrap_or_default();
                        if get || !body.is_empty() {
                            let mut v = v;
                            v["body"] = json!(body);
                            (h.on_request)(v);
                        }
                        Ok(())
                    })))?;
                    Ok(())
                })),
                &mut token,
            )?;
        }

        core.add_ContainsFullScreenElementChanged(
            &ContainsFullScreenElementChangedEventHandler::create(Box::new(move |wv, _| {
                if let Some(wv) = wv {
                    let mut on = Default::default();
                    wv.ContainsFullScreenElement(&mut on)?;
                    (hooks.on_fullscreen)(on.as_bool());
                }
                Ok(())
            })),
            &mut token,
        )?;
        core.Navigate(&start)
    }
}
