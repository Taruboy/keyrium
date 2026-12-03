//! Global low-level keyboard/mouse hooks on a dedicated thread.
//!
//! Privacy: callbacks read only the virtual-key code (to classify and filter auto-repeat),
//! the wheel delta sign and the event timestamp. Characters (`ToUnicode`), cursor
//! coordinates (`pt`) and window titles are never read. Only counters leave this module.

use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering::Relaxed};

use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, HC_ACTION, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, SetWindowsHookExW,
    WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_MOUSEWHEEL, WM_RBUTTONDOWN,
    WM_SYSKEYDOWN, WM_SYSKEYUP,
};

const CLICKS_PER_SECOND: u32 = 3;
const WHEEL_COOLDOWN_MS: u32 = 200;

static NORMAL: AtomicU32 = AtomicU32::new(0);
static ENTER: AtomicU32 = AtomicU32::new(0);
static ERASE: AtomicU32 = AtomicU32::new(0);
static CLICKS: AtomicU32 = AtomicU32::new(0);
static WHEEL_UP: AtomicU32 = AtomicU32::new(0);
static WHEEL_DOWN: AtomicU32 = AtomicU32::new(0);

/// Currently held keys, one bit per vk code: a KEYDOWN counts only on the up→down edge.
static PRESSED: [AtomicU64; 4] = [const { AtomicU64::new(0) }; 4];
static MOUSE_GATE: Mutex<MouseGate> = Mutex::new(MouseGate::new());

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Counts {
    pub normal: u32,
    pub enter: u32,
    pub erase: u32,
    pub clicks: u32,
    pub wheel_up: u32,
    pub wheel_down: u32,
}

impl Counts {
    pub fn keystrokes(&self) -> u32 {
        self.normal + self.enter + self.erase
    }

    pub fn is_empty(&self) -> bool {
        *self == Counts::default()
    }
}

/// Takes and resets the counters accumulated since the last call.
pub fn drain() -> Counts {
    Counts {
        normal: NORMAL.swap(0, Relaxed),
        enter: ENTER.swap(0, Relaxed),
        erase: ERASE.swap(0, Relaxed),
        clicks: CLICKS.swap(0, Relaxed),
        wheel_up: WHEEL_UP.swap(0, Relaxed),
        wheel_down: WHEEL_DOWN.swap(0, Relaxed),
    }
}

pub fn spawn() {
    std::thread::spawn(|| unsafe {
        let hmod = GetModuleHandleW(None).ok().map(|m| HINSTANCE(m.0));
        if let Err(e) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), hmod, 0) {
            eprintln!("[keyrium] keyboard hook failed: {e}");
        }
        if let Err(e) = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), hmod, 0) {
            eprintln!("[keyrium] mouse hook failed: {e}");
        }
        // Low-level hooks are delivered through this thread's message loop.
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {}
    });
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Key {
    Normal,
    Enter,
    Erase,
}

/// Typing keys only; modifiers, function, navigation, media and IME toggle keys are ignored.
pub fn classify(vk: u32) -> Option<Key> {
    match vk {
        0x0D => Some(Key::Enter),
        0x08 | 0x2E => Some(Key::Erase), // Backspace, Delete
        0x20 | 0x30..=0x39 | 0x41..=0x5A | 0x60..=0x6F | 0xBA..=0xC0 | 0xDB..=0xDF | 0xE2 => {
            Some(Key::Normal)
        }
        _ => None,
    }
}

/// Returns true only on the up→down edge, filtering auto-repeat.
fn press(vk: u32) -> bool {
    let (word, bit) = ((vk as usize & 0xFF) / 64, 1u64 << (vk % 64));
    PRESSED[word].fetch_or(bit, Relaxed) & bit == 0
}

fn release(vk: u32) {
    let (word, bit) = ((vk as usize & 0xFF) / 64, 1u64 << (vk % 64));
    PRESSED[word].fetch_and(!bit, Relaxed);
}

unsafe extern "system" fn keyboard_proc(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let vk = unsafe { (*(lp.0 as *const KBDLLHOOKSTRUCT)).vkCode };
        match wp.0 as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN if press(vk) => match classify(vk) {
                Some(Key::Normal) => _ = NORMAL.fetch_add(1, Relaxed),
                Some(Key::Enter) => _ = ENTER.fetch_add(1, Relaxed),
                Some(Key::Erase) => _ = ERASE.fetch_add(1, Relaxed),
                None => {}
            },
            WM_KEYUP | WM_SYSKEYUP => release(vk),
            _ => {}
        }
    }
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

unsafe extern "system" fn mouse_proc(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let info = unsafe { &*(lp.0 as *const MSLLHOOKSTRUCT) };
        let mut gate = MOUSE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        match wp.0 as u32 {
            WM_LBUTTONDOWN | WM_RBUTTONDOWN if gate.allow_click(info.time) => {
                CLICKS.fetch_add(1, Relaxed);
            }
            WM_MOUSEWHEEL if gate.allow_wheel(info.time) => {
                let delta = (info.mouseData >> 16) as u16 as i16;
                if delta > 0 {
                    WHEEL_UP.fetch_add(1, Relaxed);
                } else if delta < 0 {
                    WHEEL_DOWN.fetch_add(1, Relaxed);
                }
            }
            _ => {}
        }
    }
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

/// Click and wheel throttling, driven by the hook's millisecond timestamps (wrapping u32).
#[derive(Debug)]
pub struct MouseGate {
    window_start: Option<u32>,
    clicks_in_window: u32,
    last_wheel: Option<u32>,
}

impl MouseGate {
    pub const fn new() -> Self {
        Self { window_start: None, clicks_in_window: 0, last_wheel: None }
    }

    pub fn allow_click(&mut self, t: u32) -> bool {
        if self.window_start.is_none_or(|s| t.wrapping_sub(s) >= 1000) {
            self.window_start = Some(t);
            self.clicks_in_window = 0;
        }
        self.clicks_in_window += 1;
        self.clicks_in_window <= CLICKS_PER_SECOND
    }

    pub fn allow_wheel(&mut self, t: u32) -> bool {
        if self.last_wheel.is_some_and(|last| t.wrapping_sub(last) < WHEEL_COOLDOWN_MS) {
            return false;
        }
        self.last_wheel = Some(t);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_typing_keys_only() {
        assert_eq!(classify(0x41), Some(Key::Normal)); // A
        assert_eq!(classify(0x20), Some(Key::Normal)); // Space
        assert_eq!(classify(0x0D), Some(Key::Enter));
        assert_eq!(classify(0x08), Some(Key::Erase));
        assert_eq!(classify(0x10), None); // Shift
        assert_eq!(classify(0x70), None); // F1
        assert_eq!(classify(0x25), None); // Left arrow
        assert_eq!(classify(0x15), None); // Hangul toggle
    }

    #[test]
    fn auto_repeat_counts_once_until_release() {
        let vk = 0xFE;
        assert!(press(vk));
        assert!(!press(vk));
        assert!(!press(vk));
        release(vk);
        assert!(press(vk));
        release(vk);
    }

    #[test]
    fn clicks_capped_per_second_and_wheel_cooled_down() {
        let mut g = MouseGate::new();
        let allowed = (0..10).filter(|i| g.allow_click(5_000 + i * 50)).count();
        assert_eq!(allowed, 3);
        assert!(g.allow_click(6_000));

        assert!(g.allow_wheel(u32::MAX - 50)); // across the u32 wrap
        assert!(!g.allow_wheel(100));
        assert!(g.allow_wheel(200));
    }
}
