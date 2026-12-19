use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

use crate::models::{AppSettings, ClipboardItem, NoteItem, TagWorkspace, TodoItem};
use crate::storage;

#[tauri::command]
pub fn get_todos() -> Result<Vec<TodoItem>, String> {
    storage::load_todos()
}

#[tauri::command]
pub fn save_todos(app_handle: AppHandle, todos: Vec<TodoItem>) -> Result<(), String> {
    let active_count = todos
        .iter()
        .filter(|t| t.completed_at.is_none() && t.archived_at.is_none())
        .count();
    crate::tray::update_tray_todo_count(&app_handle, active_count);
    storage::save_todos(&todos)
}

#[tauri::command]
pub fn update_tray_count(app_handle: AppHandle, count: usize) {
    crate::tray::update_tray_todo_count(&app_handle, count);
}

#[tauri::command]
pub fn get_tags() -> Result<TagWorkspace, String> {
    storage::load_tags()
}

#[tauri::command]
pub fn save_tags(workspace: TagWorkspace) -> Result<(), String> {
    storage::save_tags(&workspace)
}

#[tauri::command]
pub fn get_notes() -> Result<Vec<NoteItem>, String> {
    storage::load_notes()
}

#[tauri::command]
pub fn save_notes(notes: Vec<NoteItem>) -> Result<(), String> {
    storage::save_notes(&notes)
}

#[tauri::command]
pub fn get_clipboard_items() -> Result<Vec<ClipboardItem>, String> {
    storage::load_clipboard_items()
}

#[tauri::command]
pub fn save_clipboard_items(items: Vec<ClipboardItem>) -> Result<(), String> {
    storage::save_clipboard_items(&items)
}

#[tauri::command]
pub fn get_settings() -> Result<AppSettings, String> {
    storage::load_settings()
}

#[tauri::command]
pub fn get_storage_path() -> Result<String, String> {
    storage::get_storage_dir().map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn save_settings(settings: AppSettings) -> Result<(), String> {
    storage::save_settings(&settings)
}

#[tauri::command]
pub fn list_extensions() -> Result<Vec<crate::extensions::LocalExtension>, String> {
    crate::extensions::list_extensions()
}

#[tauri::command]
pub fn import_extension(
    source_path: String,
    name: String,
) -> Result<crate::extensions::LocalExtension, String> {
    crate::extensions::import_extension(&source_path, &name)
}

#[tauri::command]
pub fn add_url_extension(
    url: String,
    name: String,
) -> Result<crate::extensions::LocalExtension, String> {
    crate::extensions::add_url_extension(&url, &name)
}

#[tauri::command]
pub fn rename_extension(
    id: String,
    name: String,
) -> Result<crate::extensions::LocalExtension, String> {
    crate::extensions::rename_extension(&id, &name)
}

#[tauri::command]
pub fn remove_extension(id: String) -> Result<(), String> {
    crate::extensions::remove_extension(&id)
}

#[tauri::command]
pub fn open_extension_external(app_handle: AppHandle, id: String) -> Result<(), String> {
    crate::extensions::open_extension_external(&app_handle, &id)
}

#[tauri::command]
pub fn set_auto_hide_suspended(suspended: bool) {
    crate::panel::set_auto_hide_suspended(suspended);
}

#[tauri::command]
pub fn apply_presentation_mode(app_handle: AppHandle, presentation_mode: String) {
    crate::tray::apply_presentation_mode(&app_handle, &presentation_mode);
}

#[tauri::command]
pub fn show_main_window(app_handle: AppHandle) {
    crate::tray::hide_ball(&app_handle);
    crate::tray::show_window(&app_handle);
}

#[tauri::command]
pub fn start_window_drag(window: WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_window_label(window: WebviewWindow) -> String {
    window.label().to_string()
}

#[tauri::command]
pub fn hide_window(app_handle: AppHandle) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        crate::panel::hide_window(&window).map_err(|e| e.to_string())?;
        let mode = storage::load_settings()
            .map(|s| s.presentation_mode)
            .unwrap_or_else(|_| "transient".to_string());
        if mode == "ballPersistent" {
            crate::tray::show_ball(&app_handle);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn toggle_window(app_handle: AppHandle) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            crate::panel::hide_window(&window).map_err(|e| e.to_string())?;
        } else {
            crate::tray::show_window(&app_handle);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn set_always_on_top(app_handle: AppHandle, always_on_top: bool) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        window
            .set_always_on_top(always_on_top)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn is_autostart_enabled(app_handle: AppHandle) -> Result<bool, String> {
    app_handle
        .autolaunch()
        .is_enabled()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_autostart_enabled(app_handle: AppHandle, enabled: bool) -> Result<(), String> {
    let autolaunch = app_handle.autolaunch();
    if enabled {
        autolaunch.enable().map_err(|e| e.to_string())?;
    } else {
        autolaunch.disable().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn quit_app(app_handle: AppHandle) {
    app_handle.exit(0);
}

#[tauri::command]
pub async fn export_document(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    use tauri_plugin_dialog::DialogExt;

    let encoded = request
        .headers()
        .get("x-filename")
        .and_then(|value| value.to_str().ok())
        .ok_or("Missing filename")?;
    let name = url::form_urlencoded::parse(encoded.as_bytes())
        .next()
        .ok_or("Invalid filename")?
        .0
        .into_owned();
    let (_, ext) = name.rsplit_once('.').ok_or("Missing extension")?;
    if name.contains(['/', '\\', ':']) || !matches!(ext, "md" | "zip" | "pdf") {
        return Err("Invalid export name".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected binary data".into());
    };
    let target = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(ext.to_uppercase(), &[ext])
        .set_file_name(&name)
        .blocking_save_file();
    if let Some(target) = target {
        let path = target.into_path().map_err(|err| err.to_string())?;
        std::fs::write(path, bytes).map_err(|err| err.to_string())?;
    }
    Ok(())
}
