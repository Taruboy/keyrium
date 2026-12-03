// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod window_ctrl;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{App, Emitter, Manager, WebviewWindow, WindowEvent};

const DEFAULT_SCALE: u32 = 3;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let win = app.get_webview_window("main").expect("main window");
            window_ctrl::install(&win)?;
            let size = window_ctrl::size_for(DEFAULT_SCALE);
            win.set_size(size)?;
            // ponytail: saved position arrives with storage.rs in Phase 2
            win.set_position(window_ctrl::initial_position(&win, size, None)?)?;
            window_ctrl::set_mode(&win, false)?;
            win.show()?;
            build_tray(app, win)?;
            Ok(())
        })
        .on_window_event(|_, event| {
            if let WindowEvent::Resized(size) = event {
                println!("[keyrium] inner size {}x{}", size.width, size.height);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running keyrium");
}

fn build_tray(app: &App, win: WebviewWindow) -> tauri::Result<()> {
    let stats = MenuItem::with_id(app, "stats", "오늘 0타 · 누적 0타", false, None::<&str>)?;
    // Phase 4 wires these to the sub window.
    let shelf = MenuItem::with_id(app, "shelf", "테라리움 선반 열기", false, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "설정", false, None::<&str>)?;
    let lock = CheckMenuItem::with_id(app, "lock", "위치 잠금", true, true, None::<&str>)?;

    let mode_desktop = CheckMenuItem::with_id(app, "mode_desktop", "바탕화면 고정", true, true, None::<&str>)?;
    let mode_top = CheckMenuItem::with_id(app, "mode_top", "항상 위 (클릭 통과)", true, false, None::<&str>)?;
    let mode = Submenu::with_items(app, "창 모드", true, &[&mode_desktop, &mode_top])?;

    let scale_items = [2, 3, 4].map(|s| {
        CheckMenuItem::with_id(app, format!("scale_{s}"), format!("{s}x"), true, s == DEFAULT_SCALE, None::<&str>)
    });
    let [s2, s3, s4] = scale_items;
    let (s2, s3, s4) = (s2?, s3?, s4?);
    let size = Submenu::with_items(app, "크기", true, &[&s2, &s3, &s4])?;

    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let sep = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(
        app,
        &[&stats, &sep()?, &shelf, &settings, &sep()?, &lock, &mode, &size, &sep()?, &quit],
    )?;

    let scales = [(2, s2), (3, s3), (4, s4)];
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("bundled icon").clone())
        .tooltip("Keyrium")
        .menu(&menu)
        .on_menu_event(move |app, event| {
            let result = match event.id().as_ref() {
                "lock" => lock.is_checked().and_then(|on| app.emit("lock-changed", on)),
                id @ ("mode_desktop" | "mode_top") => {
                    let topmost = id == "mode_top";
                    mode_desktop
                        .set_checked(!topmost)
                        .and_then(|_| mode_top.set_checked(topmost))
                        .and_then(|_| window_ctrl::set_mode(&win, topmost))
                }
                id if id.starts_with("scale_") => {
                    let picked: u32 = id["scale_".len()..].parse().expect("scale id");
                    scales
                        .iter()
                        .try_for_each(|(s, item)| item.set_checked(*s == picked))
                        .and_then(|_| window_ctrl::resize_anchored(&win, window_ctrl::size_for(picked)))
                }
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
    Ok(())
}
