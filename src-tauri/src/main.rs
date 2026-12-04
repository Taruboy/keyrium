// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod input_hook;
mod state;
mod storage;
mod ui;
mod window_ctrl;

use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use chrono::{Local, Utc};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

use state::Engine;
use storage::{Pos, Settings, WindowMode};

const SCALES: [u32; 3] = [2, 3, 4];
const TICK: Duration = Duration::from_millis(100);
const TRAY_STATS_INTERVAL: Duration = Duration::from_secs(1);

type Shared = Arc<Mutex<Engine>>;

pub(crate) fn engine(app: &AppHandle) -> MutexGuard<'_, Engine> {
    app.state::<Shared>().inner().lock().unwrap_or_else(|e| e.into_inner())
}

/// Releases the engine lock before returning, so callers can then touch the window
/// (window calls may re-enter `on_window_event`, which locks the engine too).
fn update_settings(app: &AppHandle, f: impl FnOnce(&mut Settings)) {
    let mut e = engine(app);
    f(&mut e.save.settings);
    e.mark_dirty();
}

#[tauri::command]
fn is_locked(app: AppHandle) -> bool {
    engine(&app).save.settings.position_locked
}

/// Everything the widget needs to draw a frame; input changes arrive as `input-batch`,
/// jar or display changes as `jar-changed` with a fresh snapshot.
#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    seed: u32,
    biome: storage::Biome,
    energy: f64,
    today_keystrokes: u64,
    dust: u32,
    time_tint_enabled: bool,
    opacity: f64,
}

pub(crate) fn snapshot_of(e: &Engine) -> Snapshot {
    let s = &e.save;
    Snapshot {
        seed: s.active_jar.seed,
        biome: s.active_jar.biome,
        energy: s.active_jar.energy,
        today_keystrokes: s.stats.today_keystrokes,
        dust: e.dust(),
        time_tint_enabled: s.settings.time_tint_enabled,
        opacity: s.settings.opacity,
    }
}

#[tauri::command]
fn snapshot(app: AppHandle) -> Snapshot {
    snapshot_of(&engine(&app))
}

fn main() {
    tauri::Builder::default()
        // A second instance would double-count input and overwrite save.json; it just exits.
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {}))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .invoke_handler(tauri::generate_handler![
            is_locked,
            snapshot,
            ui::get_sub_state,
            ui::archive_jar,
            ui::set_biome,
            ui::set_opacity,
            ui::set_time_tint,
            ui::reset_data,
        ])
        .setup(|app| {
            let path = storage::default_path()?;
            let now = Utc::now();
            let save = storage::load(&path, now)?;
            let settings = save.settings.clone();
            app.manage::<Shared>(Arc::new(Mutex::new(Engine::new(save, path, now))));

            let win = app.get_webview_window("main").expect("main window");
            window_ctrl::install(&win)?;
            let scale = if SCALES.contains(&settings.scale) { settings.scale } else { 3 };
            let size = window_ctrl::size_for(scale);
            win.set_size(size)?;
            let saved = settings.window_pos.map(|p| PhysicalPosition::new(p.x, p.y));
            win.set_position(window_ctrl::initial_position(&win, size, saved)?)?;
            window_ctrl::set_mode(&win, settings.window_mode == WindowMode::Topmost)?;
            win.show()?;

            let stats_item = build_tray(app, win, &settings, scale)?;
            input_hook::spawn();
            spawn_tick(app.handle().clone(), stats_item);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let (WindowEvent::Moved(p), "main") = (event, window.label()) {
                let mut e = engine(window.app_handle());
                e.save.settings.window_pos = Some(Pos { x: p.x, y: p.y });
                e.mark_dirty();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building keyrium")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                engine(app).save_now();
            }
        });
}

/// Every 100ms: drain hook counters, update state, emit `input-batch`, refresh tray stats, save.
fn spawn_tick(app: AppHandle, stats_item: MenuItem<tauri::Wry>) {
    std::thread::spawn(move || {
        let mut shown = None;
        let mut last_tray = Instant::now();
        loop {
            std::thread::sleep(TICK);
            let counts = input_hook::drain();
            let (batch, stats) = {
                let mut e = engine(&app);
                let batch = e.apply(&counts, Utc::now(), Local::now().date_naive());
                e.save_if_due();
                (batch, (e.save.stats.today_keystrokes, e.save.stats.total_keystrokes))
            };
            // Engine lock released: set_text waits on the main thread, which may want the lock.
            if let Some(batch) = batch {
                let _ = app.emit("input-batch", batch);
            }
            if shown != Some(stats) && last_tray.elapsed() >= TRAY_STATS_INTERVAL {
                let _ = stats_item.set_text(stats_label(stats.0, stats.1));
                shown = Some(stats);
                last_tray = Instant::now();
            }
        }
    });
}

fn stats_label(today: u64, total: u64) -> String {
    format!("오늘 {}타 · 누적 {}타", group(today), group(total))
}

fn group(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

fn build_tray(
    app: &App,
    win: WebviewWindow,
    settings: &Settings,
    scale: u32,
) -> tauri::Result<MenuItem<tauri::Wry>> {
    let stats = MenuItem::with_id(app, "stats", stats_label(0, 0), false, None::<&str>)?;
    let shelf = MenuItem::with_id(app, "shelf", "테라리움 선반 열기", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "settings", "설정", true, None::<&str>)?;
    let lock = CheckMenuItem::with_id(app, "lock", "위치 잠금", true, settings.position_locked, None::<&str>)?;

    let topmost = settings.window_mode == WindowMode::Topmost;
    let mode_desktop = CheckMenuItem::with_id(app, "mode_desktop", "바탕화면 고정", true, !topmost, None::<&str>)?;
    let mode_top = CheckMenuItem::with_id(app, "mode_top", "항상 위 (클릭 통과)", true, topmost, None::<&str>)?;
    let mode = Submenu::with_items(app, "창 모드", true, &[&mode_desktop, &mode_top])?;

    let [s2, s3, s4] = SCALES
        .map(|s| CheckMenuItem::with_id(app, format!("scale_{s}"), format!("{s}x"), true, s == scale, None::<&str>));
    let (s2, s3, s4) = (s2?, s3?, s4?);
    let size = Submenu::with_items(app, "크기", true, &[&s2, &s3, &s4])?;

    // The registry entry is the truth (the user can also remove it in Task Manager).
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(settings.auto_start);
    let autostart = CheckMenuItem::with_id(app, "autostart", "윈도우 시작 시 자동 실행", true, autostart_on, None::<&str>)?;

    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let sep = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(
        app,
        &[&stats, &sep()?, &shelf, &settings_item, &sep()?, &lock, &mode, &size, &autostart, &sep()?, &quit],
    )?;

    let scale_items = [(2, s2), (3, s3), (4, s4)];
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("bundled icon").clone())
        .tooltip("Keyrium")
        .menu(&menu)
        .on_menu_event(move |app, event| {
            let result = match event.id().as_ref() {
                tab @ ("shelf" | "settings") => {
                    ui::open(app, if tab == "shelf" { "shelf" } else { "settings" });
                    Ok(())
                }
                "lock" => lock.is_checked().and_then(|on| {
                    update_settings(app, |s| s.position_locked = on);
                    app.emit("lock-changed", on)
                }),
                id @ ("mode_desktop" | "mode_top") => {
                    let topmost = id == "mode_top";
                    update_settings(app, |s| {
                        s.window_mode = if topmost { WindowMode::Topmost } else { WindowMode::Desktop }
                    });
                    mode_desktop
                        .set_checked(!topmost)
                        .and_then(|_| mode_top.set_checked(topmost))
                        .and_then(|_| window_ctrl::set_mode(&win, topmost))
                }
                id if id.starts_with("scale_") => {
                    let picked: u32 = id["scale_".len()..].parse().expect("scale id");
                    update_settings(app, |s| s.scale = picked);
                    scale_items
                        .iter()
                        .try_for_each(|(s, item)| item.set_checked(*s == picked))
                        .and_then(|_| window_ctrl::resize_anchored(&win, window_ctrl::size_for(picked)))
                }
                "autostart" => autostart.is_checked().map(|on| {
                    let launcher = app.autolaunch();
                    match if on { launcher.enable() } else { launcher.disable() } {
                        Ok(()) => update_settings(app, |s| s.auto_start = on),
                        Err(e) => {
                            // Keep the checkmark honest when the registry write fails.
                            let _ = autostart.set_checked(!on);
                            eprintln!("[keyrium] autostart toggle failed: {e}");
                        }
                    }
                }),
                "quit" => {
                    app.exit(0);
                    Ok(())
                }
                _ => Ok(()),
            };
            if let Err(e) = result {
                eprintln!("[keyrium] tray action failed: {e}");
            }
        })
        .build(app)?;
    Ok(stats)
}
