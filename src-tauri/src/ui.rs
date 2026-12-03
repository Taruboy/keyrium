//! Shelf & settings sub window: created from the tray on demand and destroyed on close,
//! so it costs no memory while unused.

use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::storage::{Biome, Jar, ShelfJar};
use crate::{engine, snapshot_of};

const LABEL: &str = "sub";
const OPACITY_RANGE: (f64, f64) = (0.6, 1.0);
// Must match tauri.conf.json: WebView2 rejects a second window with different browser args.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-gpu";

pub fn open(app: &AppHandle, tab: &'static str) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.emit("sub-tab", tab);
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let app = app.clone();
    // Creating a webview synchronously inside a menu handler can deadlock on Windows.
    std::thread::spawn(move || {
        let url = WebviewUrl::App(format!("subwindow.html#{tab}").into());
        let built = WebviewWindowBuilder::new(&app, LABEL, url)
            .title("Keyrium")
            .inner_size(480.0, 360.0)
            .resizable(false)
            .maximizable(false)
            .center()
            .additional_browser_args(BROWSER_ARGS)
            .build();
        if let Err(e) = built {
            eprintln!("[keyrium] sub window failed: {e}");
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubState {
    active_jar: Jar,
    shelf: Vec<ShelfJar>,
    unlocked_biomes: Vec<Biome>,
    completed_count: u32,
    opacity: f64,
    time_tint_enabled: bool,
    can_archive: bool,
}

fn sub_state(app: &AppHandle) -> SubState {
    let e = engine(app);
    let s = &e.save;
    SubState {
        active_jar: s.active_jar.clone(),
        shelf: s.shelf.clone(),
        unlocked_biomes: s.unlocked_biomes.clone(),
        completed_count: s.stats.completed_count,
        opacity: s.settings.opacity,
        time_tint_enabled: s.settings.time_tint_enabled,
        can_archive: e.can_archive(),
    }
}

/// The widget redraws from a fresh snapshot after any jar or display change.
fn notify_widget(app: &AppHandle) -> SubState {
    let snap = snapshot_of(&engine(app));
    let _ = app.emit_to("main", "jar-changed", snap);
    sub_state(app)
}

#[tauri::command]
pub fn get_sub_state(app: AppHandle) -> SubState {
    sub_state(&app)
}

#[tauri::command]
pub fn archive_jar(app: AppHandle) -> Result<SubState, String> {
    if !engine(&app).archive(Utc::now()) {
        return Err("jar is not complete yet".into());
    }
    Ok(notify_widget(&app))
}

#[tauri::command]
pub fn set_biome(app: AppHandle, biome: Biome) -> Result<SubState, String> {
    if !engine(&app).set_biome(biome) {
        return Err("biome is locked".into());
    }
    Ok(notify_widget(&app))
}

#[tauri::command]
pub fn set_opacity(app: AppHandle, opacity: f64) -> SubState {
    {
        let mut e = engine(&app);
        e.save.settings.opacity = opacity.clamp(OPACITY_RANGE.0, OPACITY_RANGE.1);
        e.mark_dirty();
    }
    notify_widget(&app)
}

#[tauri::command]
pub fn set_time_tint(app: AppHandle, enabled: bool) -> SubState {
    {
        let mut e = engine(&app);
        e.save.settings.time_tint_enabled = enabled;
        e.mark_dirty();
    }
    notify_widget(&app)
}

#[tauri::command]
pub fn reset_data(app: AppHandle) -> SubState {
    engine(&app).reset(Utc::now());
    notify_widget(&app)
}
