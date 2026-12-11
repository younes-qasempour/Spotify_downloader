#![cfg(target_os = "windows")]

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};
use windows::core::w;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateBitmap, CreateDIBSection, DeleteObject, GetDC, ReleaseDC, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::{
    ITaskbarList3, TaskbarList, THBF_DISABLED, THBF_ENABLED, THB_FLAGS, THB_ICON, THB_TOOLTIP,
    THUMBBUTTON, THBN_CLICKED,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, CreateIconIndirect, DefWindowProcW, GetWindowLongW, RegisterWindowMessageW,
    SetLayeredWindowAttributes, SetWindowLongPtrW, SetWindowLongW, GWLP_WNDPROC, GWL_EXSTYLE,
    HICON, ICONINFO, LWA_ALPHA, WM_COMMAND, WNDPROC, WS_EX_LAYERED,
};

const BTN_PREV: u32 = 1001;
const BTN_PLAY_PAUSE: u32 = 1002;
const BTN_NEXT: u32 = 1003;

struct TaskbarIcons {
    prev: HICON,
    play: HICON,
    pause: HICON,
    next: HICON,
}

unsafe impl Send for TaskbarIcons {}
unsafe impl Sync for TaskbarIcons {}

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static TASKBAR_MSG_ID: OnceLock<u32> = OnceLock::new();
static PREV_WNDPROC: AtomicIsize = AtomicIsize::new(0);
static ICONS: OnceLock<TaskbarIcons> = OnceLock::new();
static CURRENT_PLAYING: AtomicBool = AtomicBool::new(false);
static CURRENT_HAS_TRACK: AtomicBool = AtomicBool::new(false);

fn create_rgba_icon(size: i32, draw: impl Fn(i32, i32) -> bool) -> HICON {
    unsafe {
        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = size;
        bmi.bmiHeader.biHeight = -size; // top-down
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB.0;

        let hdc = GetDC(None);
        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm_color: HBITMAP =
            CreateDIBSection(Some(hdc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
                .unwrap_or_default();
        ReleaseDC(None, hdc);

        if !hbm_color.is_invalid() && !bits.is_null() {
            let pixels =
                std::slice::from_raw_parts_mut(bits as *mut u32, (size * size) as usize);
            for y in 0..size {
                for x in 0..size {
                    let idx = (y * size + x) as usize;
                    if draw(x, y) {
                        // BGRA with full alpha (white)
                        pixels[idx] = 0xFFFFFFFF;
                    } else {
                        pixels[idx] = 0x00000000;
                    }
                }
            }
        }

        let hbm_mask = CreateBitmap(size, size, 1, 1, None);
        let info = ICONINFO {
            fIcon: true.into(),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: hbm_mask,
            hbmColor: hbm_color,
        };
        let icon = CreateIconIndirect(&info).unwrap_or_default();
        if !hbm_color.is_invalid() {
            let _ = DeleteObject(hbm_color.into());
        }
        if !hbm_mask.is_invalid() {
            let _ = DeleteObject(hbm_mask.into());
        }
        icon
    }
}

fn get_icons() -> &'static TaskbarIcons {
    ICONS.get_or_init(|| {
        let s = 20;
        // Previous: bar (x: 4..6, y: 4..16) + left triangle (x: 7..16)
        let prev = create_rgba_icon(s, |x, y| {
            if (4..=5).contains(&x) && (4..=15).contains(&y) {
                return true;
            }
            if (7..=15).contains(&x) {
                let half = (x - 7) as f32 * 0.65;
                let dy = (y as f32 - 9.5).abs();
                return dy <= half;
            }
            false
        });

        // Play: right triangle (x: 5..15)
        let play = create_rgba_icon(s, |x, y| {
            if (5..=15).contains(&x) {
                let half = (15 - x) as f32 * 0.6;
                let dy = (y as f32 - 9.5).abs();
                return dy <= half;
            }
            false
        });

        // Pause: two vertical bars (x: 5..8, 11..14, y: 4..15)
        let pause = create_rgba_icon(s, |x, y| {
            ((5..=7).contains(&x) || (12..=14).contains(&x)) && (4..=15).contains(&y)
        });

        // Next: right triangle (x: 4..12) + bar (x: 14..15)
        let next = create_rgba_icon(s, |x, y| {
            if (14..=15).contains(&x) && (4..=15).contains(&y) {
                return true;
            }
            if (4..=12).contains(&x) {
                let half = (12 - x) as f32 * 0.65;
                let dy = (y as f32 - 9.5).abs();
                return dy <= half;
            }
            false
        });

        TaskbarIcons {
            prev,
            play,
            pause,
            next,
        }
    })
}

fn fill_tooltip(dst: &mut [u16; 260], text: &str) {
    dst.fill(0);
    for (i, ch) in text.encode_utf16().take(259).enumerate() {
        dst[i] = ch;
    }
}

fn build_buttons(is_playing: bool, has_track: bool) -> [THUMBBUTTON; 3] {
    let icons = get_icons();
    let flags = if has_track {
        THBF_ENABLED
    } else {
        THBF_DISABLED
    };

    let mut b_prev = THUMBBUTTON::default();
    b_prev.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
    b_prev.iId = BTN_PREV;
    b_prev.hIcon = icons.prev;
    b_prev.dwFlags = flags;
    fill_tooltip(&mut b_prev.szTip, "Previous");

    let mut b_play = THUMBBUTTON::default();
    b_play.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
    b_play.iId = BTN_PLAY_PAUSE;
    b_play.hIcon = if is_playing { icons.pause } else { icons.play };
    b_play.dwFlags = flags;
    fill_tooltip(&mut b_play.szTip, if is_playing { "Pause" } else { "Play" });

    let mut b_next = THUMBBUTTON::default();
    b_next.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
    b_next.iId = BTN_NEXT;
    b_next.hIcon = icons.next;
    b_next.dwFlags = flags;
    fill_tooltip(&mut b_next.szTip, "Next");

    [b_prev, b_play, b_next]
}

unsafe fn with_taskbar_list(f: impl FnOnce(&ITaskbarList3)) {
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    if let Ok(tb) = CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER) {
        if tb.HrInit().is_ok() {
            f(&tb);
        }
    }
}

unsafe fn add_buttons_to_hwnd(hwnd: HWND) {
    let is_playing = CURRENT_PLAYING.load(Ordering::SeqCst);
    let has_track = CURRENT_HAS_TRACK.load(Ordering::SeqCst);
    let buttons = build_buttons(is_playing, has_track);
    with_taskbar_list(|tb| {
        let _ = tb.ThumbBarAddButtons(hwnd, &buttons);
    });
}

unsafe extern "system" fn taskbar_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if let Some(&tb_msg) = TASKBAR_MSG_ID.get() {
        if msg == tb_msg && tb_msg != 0 {
            add_buttons_to_hwnd(hwnd);
        }
    }

    if msg == WM_COMMAND {
        let hi = ((wparam.0 >> 16) & 0xFFFF) as u32;
        let lo = (wparam.0 & 0xFFFF) as u32;
        if hi == THBN_CLICKED {
            if let Some(app) = APP_HANDLE.get() {
                match lo {
                    BTN_PREV => {
                        let _ = app.emit("flacify://media-prev", ());
                        return LRESULT(0);
                    }
                    BTN_PLAY_PAUSE => {
                        let _ = app.emit("flacify://media-toggle", ());
                        return LRESULT(0);
                    }
                    BTN_NEXT => {
                        let _ = app.emit("flacify://media-next", ());
                        return LRESULT(0);
                    }
                    _ => {}
                }
            }
        }
    }

    let prev = PREV_WNDPROC.load(Ordering::SeqCst);
    if prev != 0 {
        let prev_fn: WNDPROC = std::mem::transmute(prev);
        CallWindowProcW(prev_fn, hwnd, msg, wparam, lparam)
    } else {
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }
}

pub fn init_taskbar_controls(app: &AppHandle) {
    let _ = APP_HANDLE.set(app.clone());
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(raw_hwnd) = win.hwnd() else {
        return;
    };
    let hwnd = HWND(raw_hwnd.0);

    unsafe {
        let msg_id = RegisterWindowMessageW(w!("TaskbarButtonCreated"));
        let _ = TASKBAR_MSG_ID.set(msg_id);

        if PREV_WNDPROC.load(Ordering::SeqCst) == 0 {
            let prev = SetWindowLongPtrW(
                hwnd,
                GWLP_WNDPROC,
                taskbar_wnd_proc as *const () as isize,
            );
            PREV_WNDPROC.store(prev, Ordering::SeqCst);
        }

        add_buttons_to_hwnd(hwnd);
    }
}

pub fn update_taskbar_playback_state(window: &tauri::WebviewWindow, is_playing: bool, has_track: bool) {
    CURRENT_PLAYING.store(is_playing, Ordering::SeqCst);
    CURRENT_HAS_TRACK.store(has_track, Ordering::SeqCst);
    let Ok(raw_hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(raw_hwnd.0);
    let buttons = build_buttons(is_playing, has_track);
    unsafe {
        with_taskbar_list(|tb| {
            let _ = tb.ThumbBarUpdateButtons(hwnd, &buttons);
        });
    }
}

pub fn set_window_opacity(window: &tauri::WebviewWindow, opacity: f64) {
    let Ok(raw_hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(raw_hwnd.0);
    let alpha = (opacity.clamp(0.25, 1.0) * 255.0).round() as u8;
    unsafe {
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if alpha < 255 {
            if (ex_style & WS_EX_LAYERED.0 as i32) == 0 {
                SetWindowLongW(hwnd, GWL_EXSTYLE, ex_style | WS_EX_LAYERED.0 as i32);
            }
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), alpha, LWA_ALPHA);
        } else if (ex_style & WS_EX_LAYERED.0 as i32) != 0 {
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
            SetWindowLongW(hwnd, GWL_EXSTYLE, ex_style & !(WS_EX_LAYERED.0 as i32));
        }
    }
}
