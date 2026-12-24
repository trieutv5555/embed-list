//! Cửa sổ con để mpv vẽ video, nằm đè lên vùng trình phát của giao diện.

use serde::Deserialize;

#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[cfg(windows)]
pub use win::*;

#[cfg(windows)]
mod win {
    use super::Bounds;
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::sync::OnceLock;
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{GetStockObject, BLACK_BRUSH, HBRUSH};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::*;

    static HANDLE: AtomicIsize = AtomicIsize::new(0);
    static LAST_POS: AtomicIsize = AtomicIsize::new(0);
    static ON_INPUT: OnceLock<Box<dyn Fn(&'static str, i32) + Send + Sync>> = OnceLock::new();

    /// mpv tắt nhận chuột ở cửa sổ của nó khi được nhúng, nên chuột rơi vào cửa sổ này.
    unsafe extern "system" fn proc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        let emit = |k, v| {
            if let Some(f) = ON_INPUT.get() {
                f(k, v)
            }
        };
        match msg {
            WM_LBUTTONUP => emit("click", 0),
            WM_LBUTTONDBLCLK => emit("dblclick", 0),
            WM_MOUSEWHEEL => {
                emit("wheel", ((wp.0 >> 16) as u16 as i16).signum() as i32);
                return LRESULT(0);
            }
            WM_MOUSEMOVE => {
                // Windows gửi lại sự kiện này cả khi chuột đứng yên.
                if LAST_POS.swap(lp.0, Ordering::Relaxed) != lp.0 {
                    emit("move", 0);
                }
            }
            _ => {}
        }
        DefWindowProcW(h, msg, wp, lp)
    }

    /// Phải gọi trên luồng chính.
    pub fn create(parent: HWND, on_input: impl Fn(&'static str, i32) + Send + Sync + 'static) -> Result<(), String> {
        let _ = ON_INPUT.set(Box::new(on_input));
        unsafe {
            let inst = GetModuleHandleW(None).map_err(|e| e.to_string())?;
            let class = w!("EmbedListVideo");
            let wc = WNDCLASSW {
                style: CS_DBLCLKS,
                lpfnWndProc: Some(proc),
                hInstance: inst.into(),
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
                lpszClassName: class,
                ..Default::default()
            };
            RegisterClassW(&wc);
            let h = CreateWindowExW(
                WINDOW_EX_STYLE(0), class, w!(""),
                WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
                0, 0, 640, 360, Some(parent), None, Some(inst.into()), None,
            )
            .map_err(|e| e.to_string())?;
            HANDLE.store(h.0 as isize, Ordering::SeqCst);
        }
        Ok(())
    }

    pub fn handle() -> isize {
        HANDLE.load(Ordering::SeqCst)
    }

    pub fn raise(h: HWND) {
        unsafe {
            let _ = SetWindowPos(h, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }

    pub fn place(b: Option<Bounds>) {
        let h = HWND(handle() as *mut _);
        if h.is_invalid() {
            return;
        }
        unsafe {
            match b {
                Some(b) if b.w >= 1.0 && b.h >= 1.0 => {
                    let _ = SetWindowPos(
                        h, Some(HWND_TOP), b.x as i32, b.y as i32, b.w as i32, b.h as i32,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS,
                    );
                }
                _ => {
                    let _ = ShowWindowAsync(h, SW_HIDE);
                }
            }
        }
    }
}
