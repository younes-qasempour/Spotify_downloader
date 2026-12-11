mod backend_manager;
#[cfg(target_os = "windows")]
mod taskbar_controls;

use backend_manager::BackendManager;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    Emitter, LogicalSize, Manager, PhysicalPosition, Position, RunEvent, Size, WindowEvent,
};

#[derive(Default)]
struct AppExitState {
    confirmed: AtomicBool,
}

fn clamp_window_to_work_area(window: &tauri::WebviewWindow, logical_w: f64, logical_h: f64) {
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let work = monitor.work_area();
    let scale = window.scale_factor().unwrap_or(1.0);
    let win_w = (logical_w * scale).round() as i32;
    let win_h = (logical_h * scale).round() as i32;
    let pad = (16.0 * scale).round() as i32;

    let min_x = work.position.x + pad;
    let min_y = work.position.y + pad;
    let max_x = (work.position.x + work.size.width as i32 - win_w - pad).max(min_x);
    let max_y = (work.position.y + work.size.height as i32 - win_h - pad).max(min_y);

    let cur_pos = window
        .outer_position()
        .unwrap_or(PhysicalPosition::new(min_x, min_y));
    let clamped_x = cur_pos.x.clamp(min_x, max_x);
    let clamped_y = cur_pos.y.clamp(min_y, max_y);

    if clamped_x != cur_pos.x || clamped_y != cur_pos.y {
        let _ = window.set_position(Position::Physical(PhysicalPosition::new(
            clamped_x, clamped_y,
        )));
    }
}

#[tauri::command]
async fn enter_mini_player(
    app: tauri::AppHandle,
    width: f64,
    height: f64,
    always_on_top: bool,
) -> Result<(), String> {
    let clamped_w = width.clamp(210.0, 960.0);
    let clamped_h = height.clamp(56.0, 960.0);

    if let Some(mini) = app.get_webview_window("mini") {
        let _ = mini.unminimize();
        let _ = mini.show();
        let _ = mini.set_always_on_top(always_on_top);
        let _ = mini.set_size(Size::Logical(LogicalSize::new(clamped_w, clamped_h)));
        let _ = mini.set_focus();
        return Ok(());
    }

    let mini = tauri::WebviewWindowBuilder::new(
        &app,
        "mini",
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("Flacify Mini Player")
    .inner_size(clamped_w, clamped_h)
    .min_inner_size(210.0, 56.0)
    .resizable(true)
    .decorations(false)
    .background_color(tauri::window::Color(9, 10, 15, 255))
    .always_on_top(always_on_top)
    .center()
    .build()
    .map_err(|e| e.to_string())?;

    let _ = mini.set_focus();
    Ok(())
}

#[tauri::command]
async fn exit_mini_player(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(mini) = app.get_webview_window("mini") {
        mini.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn resize_mini_player(window: tauri::WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let clamped_w = width.clamp(210.0, 960.0);
    let clamped_h = height.clamp(56.0, 960.0);
    window
        .set_size(Size::Logical(LogicalSize::new(clamped_w, clamped_h)))
        .map_err(|e| e.to_string())?;
    clamp_window_to_work_area(&window, clamped_w, clamped_h);
    Ok(())
}

#[tauri::command]
fn set_mini_always_on_top(window: tauri::WebviewWindow, pinned: bool) -> Result<(), String> {
    window.set_always_on_top(pinned).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_mini_opacity(window: tauri::WebviewWindow, opacity: f64) {
    #[cfg(target_os = "windows")]
    taskbar_controls::set_window_opacity(&window, opacity);
    #[cfg(not(target_os = "windows"))]
    let _ = (window, opacity);
}

#[tauri::command]
fn set_taskbar_playback_state(
    window: tauri::WebviewWindow,
    is_playing: bool,
    has_track: bool,
) {
    #[cfg(target_os = "windows")]
    taskbar_controls::update_taskbar_playback_state(&window, is_playing, has_track);
    #[cfg(not(target_os = "windows"))]
    let _ = (window, is_playing, has_track);
}

#[tauri::command]
fn quit_app(
    app: tauri::AppHandle,
    backend: tauri::State<'_, Arc<BackendManager>>,
    exit_state: tauri::State<'_, AppExitState>,
) {
    exit_state.confirmed.store(true, Ordering::SeqCst);
    backend.shutdown();
    if let Some(mini) = app.get_webview_window("mini") {
        let _ = mini.close();
    }
    if let Some(tray) = app.tray_by_id("flacify-tray") {
        let _ = tray.set_visible(false);
    }
    app.exit(0);
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn hide_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let backend = BackendManager::new();
    let backend_manage = backend.clone();
    let backend_setup = backend.clone();
    let backend_tray = backend.clone();
    let backend_run = backend.clone();

    let app = tauri::Builder::default()
        .manage(AppExitState::default())
        .manage(backend_manage)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "mini" {
                    let _ = window.app_handle().emit("flacify://exit-mini-player", ());
                    return;
                }

                let confirmed = window
                    .try_state::<AppExitState>()
                    .map(|s| s.confirmed.load(Ordering::SeqCst))
                    .unwrap_or(false);
                if confirmed {
                    return;
                }

                api.prevent_close();
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                let _ = window.emit("flacify://request-close", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            enter_mini_player,
            exit_mini_player,
            resize_mini_player,
            set_mini_always_on_top,
            set_mini_opacity,
            set_taskbar_playback_state,
            quit_app
        ])
        .setup(move |app| {
            backend_setup.start();

            let show_item = MenuItem::with_id(app, "show", "Show Flacify", true, None::<&str>)?;
            let mini_item =
                MenuItem::with_id(app, "mini_player", "Toggle Mini Player", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "Hide to Tray", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Flacify", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&show_item, &mini_item, &hide_item, &separator, &quit_item],
            )?;

            let tray_backend = backend_tray.clone();
            let mut tray_builder = TrayIconBuilder::with_id("flacify-tray")
                .menu(&menu)
                .tooltip("Flacify — Lossless Audio Studio")
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "mini_player" => {
                        show_main_window(app);
                        let _ = app.emit("flacify://toggle-mini-player", ());
                    }
                    "hide" => hide_main_window(app),
                    "quit" => {
                        if let Some(exit_state) = app.try_state::<AppExitState>() {
                            exit_state.confirmed.store(true, Ordering::SeqCst);
                        }
                        tray_backend.shutdown();
                        if let Some(tray) = app.tray_by_id("flacify-tray") {
                            let _ = tray.set_visible(false);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            #[cfg(target_os = "windows")]
            taskbar_controls::init_taskbar_controls(app.handle());

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Flacify Tauri desktop application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            backend_run.shutdown();
        }
    });
}
