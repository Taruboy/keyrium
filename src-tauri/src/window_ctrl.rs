//! Win32 window behaviour for the desktop widget: hidden from Alt+Tab, never steals focus,
//! pinned to the desktop layer (surviving Win+D) or always-on-top with click-through.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering::Relaxed};
use std::time::Duration;

use tauri::{Emitter, PhysicalPosition, PhysicalSize, WebviewWindow};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_MENU};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    EVENT_SYSTEM_FOREGROUND, GWL_EXSTYLE, GetClassNameW, GetCursorPos, GetWindowLongPtrW, GetWindowRect, GWLP_HWNDPARENT, HWND_BOTTOM, HWND_TOP,
    MA_NOACTIVATE, STYLESTRUCT, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    SetWindowLongPtrW, SetWindowPos, WINDOWPOS, WINEVENT_OUTOFCONTEXT, WM_MOUSEACTIVATE,
    WM_STYLECHANGING, WM_WINDOWPOSCHANGING, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

pub const ART_W: u32 = 96;
pub const ART_H: u32 = 112;
const EDGE_MARGIN: i32 = 24;

// The WinEvent callback and subclass proc carry no context, so shared state lives here.
static HWND_RAW: AtomicIsize = AtomicIsize::new(0);
static TOPMOST: AtomicBool = AtomicBool::new(false);
static DESKTOP_FOREGROUND: AtomicBool = AtomicBool::new(false);
static PASSTHROUGH: AtomicBool = AtomicBool::new(false);
static ALT_HOVER: AtomicBool = AtomicBool::new(false);

fn own_hwnd() -> HWND {
    HWND(HWND_RAW.load(Relaxed) as *mut _)
}

const FORCED_EX_STYLE: isize = (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) as isize;

/// Applies base styles and installs the subclass, Win+D hook and Alt poller.
/// Must run on the main (window-owning) thread, before the window is shown.
pub fn install(win: &WebviewWindow) -> tauri::Result<()> {
    HWND_RAW.store(win.hwnd()?.0 as isize, Relaxed);
    let hwnd = own_hwnd();
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | FORCED_EX_STYLE);
        let _ = SetWindowSubclass(hwnd, Some(subclass_proc), 1, 0);
        SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            None,
            Some(on_foreground),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        );
    }
    spawn_alt_poll(win.clone());
    Ok(())
}

unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    match msg {
        // Clicks land on the WebView2 child; refuse activation so the user's app keeps focus.
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        // tao rewrites GWL_EXSTYLE on always-on-top / click-through changes; keep our bits.
        WM_STYLECHANGING if wp.0 as i32 == GWL_EXSTYLE.0 => {
            let ss = unsafe { &mut *(lp.0 as *mut STYLESTRUCT) };
            ss.styleNew |= FORCED_EX_STYLE as u32;
        }
        WM_WINDOWPOSCHANGING if !TOPMOST.load(Relaxed) && !DESKTOP_FOREGROUND.load(Relaxed) => {
            let pos = unsafe { &mut *(lp.0 as *mut WINDOWPOS) };
            if !pos.flags.contains(SWP_NOZORDER) {
                pos.hwndInsertAfter = HWND_BOTTOM;
            }
        }
        _ => {}
    }
    unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
}

/// Win+D raises Progman into the topmost band, and the OS refuses to z-order us above it.
/// Owned windows always sit above their owner, so borrow the desktop as owner while it is
/// foreground and release it afterwards (a permanent owner would take our window down
/// with it when Explorer restarts).
unsafe extern "system" fn on_foreground(
    _hook: HWINEVENTHOOK,
    _event: u32,
    fg: HWND,
    _obj: i32,
    _child: i32,
    _thread: u32,
    _time: u32,
) {
    if TOPMOST.load(Relaxed) {
        return;
    }
    // Only the class name is compared and dropped; window titles are never read.
    let mut buf = [0u16; 16];
    let n = unsafe { GetClassNameW(fg, &mut buf) }.max(0) as usize;
    let class = &buf[..n];
    let is_desktop = class == "WorkerW".encode_utf16().collect::<Vec<_>>()
        || class == "Progman".encode_utf16().collect::<Vec<_>>();
    DESKTOP_FOREGROUND.store(is_desktop, Relaxed);
    let owner = if is_desktop { fg.0 as isize } else { 0 };
    unsafe { SetWindowLongPtrW(own_hwnd(), GWLP_HWNDPARENT, owner) };
    let after = if is_desktop { HWND_TOP } else { HWND_BOTTOM };
    let _ = unsafe {
        SetWindowPos(own_hwnd(), Some(after), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
    };
}

fn send_to_bottom() {
    let _ = unsafe {
        SetWindowPos(own_hwnd(), Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
    };
}

/// `topmost == false`: desktop-pinned. `true`: always on top with click-through.
pub fn set_mode(win: &WebviewWindow, topmost: bool) -> tauri::Result<()> {
    TOPMOST.store(topmost, Relaxed);
    PASSTHROUGH.store(topmost, Relaxed);
    win.set_always_on_top(topmost)?;
    win.set_ignore_cursor_events(topmost)?;
    if !topmost {
        send_to_bottom();
    }
    Ok(())
}

// Polling (not the input hook) decides click-through: holding Alt makes the widget
// interactive. Polling also self-heals when a secure desktop (UAC, Ctrl+Alt+Del) eats the KeyUp.
fn spawn_alt_poll(win: WebviewWindow) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let mut hover = false;
            if TOPMOST.load(Relaxed) {
                let alt_down = unsafe { GetAsyncKeyState(VK_MENU.0 as i32) } as u16 & 0x8000 != 0;
                let want = !alt_down;
                if PASSTHROUGH.swap(want, Relaxed) != want {
                    let _ = win.set_ignore_cursor_events(want);
                }
                hover = alt_down && cursor_over_widget();
            }
            // The webview sees no mouseenter until the cursor moves, and no mouseleave once
            // click-through is back on, so Alt-hover is reported from here.
            if ALT_HOVER.swap(hover, Relaxed) != hover {
                let _ = win.emit("alt-hover", hover);
            }
        }
    });
}

/// Privacy: the cursor position is only compared with our own window rect, never kept.
fn cursor_over_widget() -> bool {
    let mut pt = POINT::default();
    let mut rect = RECT::default();
    let ok = unsafe { GetCursorPos(&mut pt).is_ok() && GetWindowRect(own_hwnd(), &mut rect).is_ok() };
    ok && pt.x >= rect.left
        && pt.x < rect.right
        && pt.y >= rect.top
        && pt.y < rect.bottom
}

pub fn size_for(scale: u32) -> PhysicalSize<u32> {
    PhysicalSize::new(ART_W * scale, ART_H * scale)
}

/// Resizes around the bottom-right corner (where the jar sits by default) and keeps the
/// widget inside its monitor's work area.
pub fn resize_anchored(win: &WebviewWindow, size: PhysicalSize<u32>) -> tauri::Result<()> {
    let pos = win.outer_position()?;
    let old = win.outer_size()?;
    let (w, h) = (size.width as i32, size.height as i32);
    let mut x = pos.x + old.width as i32 - w;
    let mut y = pos.y + old.height as i32 - h;
    if let Some(m) = win.current_monitor()? {
        let wa = m.work_area();
        x = x.min(wa.position.x + wa.size.width as i32 - w).max(wa.position.x);
        y = y.min(wa.position.y + wa.size.height as i32 - h).max(wa.position.y);
    }
    win.set_size(size)?;
    win.set_position(PhysicalPosition::new(x, y))
}

/// Keeps `saved` if the whole widget fits inside some monitor's work area,
/// otherwise the bottom-right corner of the primary monitor.
pub fn initial_position(
    win: &WebviewWindow,
    size: PhysicalSize<u32>,
    saved: Option<PhysicalPosition<i32>>,
) -> tauri::Result<PhysicalPosition<i32>> {
    let (w, h) = (size.width as i32, size.height as i32);
    if let Some(p) = saved {
        let fits = win.available_monitors()?.iter().any(|m| {
            let wa = m.work_area();
            p.x >= wa.position.x
                && p.y >= wa.position.y
                && p.x + w <= wa.position.x + wa.size.width as i32
                && p.y + h <= wa.position.y + wa.size.height as i32
        });
        if fits {
            return Ok(p);
        }
    }
    let monitor = match win.primary_monitor()? {
        Some(m) => m,
        None => win.current_monitor()?.expect("no monitor attached"),
    };
    let wa = monitor.work_area();
    Ok(PhysicalPosition::new(
        wa.position.x + wa.size.width as i32 - w - EDGE_MARGIN,
        wa.position.y + wa.size.height as i32 - h - EDGE_MARGIN,
    ))
}
