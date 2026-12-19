mod attachments;
mod clipboard;
pub mod commands;
pub mod extensions;
pub mod models;
mod panel;
mod platform;
pub mod storage;
pub mod tray;

use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log::info!(target: "floatick::panel", "second instance requested foreground");
            tray::hide_ball(app);
            tray::show_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("floatick-img", |_, request, responder| {
            let name = request.uri().path().trim_start_matches('/').to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(attachments::response(&name));
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .setup(|app| {
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .build(),
            )?;

            if let Err(error) =
                storage::get_storage_dir().and_then(|dir| attachments::prepare(&dir))
            {
                log::warn!("Image migration or cleanup skipped: {error}");
            }
            // Set up the macOS menu bar or Windows notification-area tray.
            tray::setup_tray(app.handle())?;
            clipboard::start_clipboard_watcher(app.handle().clone());

            // Blur / Click-outside handling & initial window position
            if let Some(window) = app.get_webview_window(tray::MAIN_WINDOW_LABEL) {
                platform::prepare_transparent_window(&window);
                if let Ok(Some((width, height))) = storage::load_window_state().map(|s| s.main_size)
                {
                    let _ = window.set_size(tauri::LogicalSize::new(width, height));
                }

                let is_autostart = std::env::args().any(|arg| arg == "--autostart");
                let initial_mode = storage::load_settings()
                    .map(|s| s.presentation_mode)
                    .unwrap_or_else(|_| "transient".to_string());
                if !is_autostart && initial_mode != "ballPersistent" {
                    let app_handle = app.handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(120));
                        let h = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            tray::show_window(&h);
                        });
                    });
                } else if initial_mode == "ballPersistent" {
                    tray::show_ball(app.handle());
                }

                let w_clone = window.clone();
                window.on_window_event(move |event| match event {
                    WindowEvent::Focused(focused) => {
                        panel::on_focus_changed(&w_clone, *focused);
                    }
                    WindowEvent::Resized(size)
                        if size.width > 0
                            && size.height > 0
                            && !w_clone.is_maximized().unwrap_or(false) =>
                    {
                        if let Ok(scale) = w_clone.scale_factor() {
                            tray::record_main_size(size.to_logical(scale));
                        }
                    }
                    WindowEvent::Moved(position)
                        if !w_clone.is_maximized().unwrap_or(false)
                            && !w_clone.is_minimized().unwrap_or(false) =>
                    {
                        tray::record_window_position(tray::MAIN_WINDOW_LABEL, *position);

                        // Calling set_position from a Windows WM_MOVE callback can
                        // create an endless native message loop after display/DPI
                        // changes. Tray placement already keeps the panel visible.
                        #[cfg(not(target_os = "windows"))]
                        tray::constrain_window_to_visible_area(&w_clone, Some(*position));
                    }
                    _ => {}
                });
            }

            if let Some(window) = app.get_webview_window(tray::BALL_WINDOW_LABEL) {
                platform::prepare_transparent_window(&window);

                #[cfg(target_os = "windows")]
                window.on_window_event(|event| {
                    if let WindowEvent::Moved(position) = event {
                        tray::record_window_position(tray::BALL_WINDOW_LABEL, *position);
                    }
                });

                #[cfg(not(target_os = "windows"))]
                {
                    let w_clone = window.clone();
                    window.on_window_event(move |event| {
                        if let WindowEvent::Moved(position) = event {
                            tray::record_window_position(tray::BALL_WINDOW_LABEL, *position);
                            tray::constrain_window_to_visible_area(&w_clone, Some(*position));
                        }
                    });
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            attachments::store_image,
            commands::export_document,
            commands::get_todos,
            commands::save_todos,
            commands::get_tags,
            commands::save_tags,
            commands::get_notes,
            commands::save_notes,
            commands::get_clipboard_items,
            commands::save_clipboard_items,
            commands::get_settings,
            commands::get_storage_path,
            commands::save_settings,
            commands::list_extensions,
            commands::import_extension,
            commands::add_url_extension,
            commands::rename_extension,
            commands::remove_extension,
            commands::open_extension_external,
            commands::set_auto_hide_suspended,
            commands::apply_presentation_mode,
            commands::show_main_window,
            commands::start_window_drag,
            commands::get_window_label,
            commands::hide_window,
            commands::toggle_window,
            commands::set_always_on_top,
            commands::is_autostart_enabled,
            commands::set_autostart_enabled,
            commands::update_tray_count,
            commands::quit_app,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            {
                if let tauri::RunEvent::Reopen { .. } = event {
                    log::info!(target: "floatick::panel", "reopen");
                    tray::show_window(app_handle);
                }
            }

            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}
