//! Theo dõi các yêu cầu mạng của trang embed trong WebView2.

use crate::sniff::{is_ad, Stream};
use crate::surface;
use std::sync::Arc;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    take_pwstr, ContainsFullScreenElementChangedEventHandler, WebResourceRequestedEventHandler,
    WebResourceResponseReceivedEventHandler,
};
use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};

pub struct Hooks {
    pub start_url: String,
    pub referer: String,
    pub block_ads: bool,
    pub muted: bool,
    /// (luồng, content-type, mã phản hồi)
    pub on_request: Box<dyn Fn(Stream, &str, Option<i32>) + Send + Sync>,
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

unsafe fn describe(req: &ICoreWebView2WebResourceRequest, ua: &str) -> Option<Stream> {
    if !text(|p| req.Method(p)).eq_ignore_ascii_case("GET") {
        return None;
    }
    let h = req.Headers().ok()?;
    Some(Stream {
        url: text(|p| req.Uri(p)),
        referer: req_header(&h, "Referer"),
        origin: req_header(&h, "Origin"),
        cookie: req_header(&h, "Cookie"),
        user_agent: ua.to_string(),
    })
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
                if h.block_ads && is_ad(&uri) {
                    let r = env.CreateWebResourceResponse(None, 403, windows::core::w!("Blocked"), PCWSTR::null())?;
                    args.SetResponse(&r)?;
                    return Ok(());
                }
                if !h.referer.is_empty() && uri == h.start_url {
                    req.Headers()?.SetHeader(windows::core::w!("Referer"), &HSTRING::from(h.referer.as_str()))?;
                }
                if let Some(s) = describe(&req, &u) {
                    (h.on_request)(s, "", None);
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
                    if let Some(s) = describe(&req, &ua) {
                        (h.on_request)(s, &ct, Some(status));
                    }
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
