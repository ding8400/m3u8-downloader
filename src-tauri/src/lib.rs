pub mod crypto;
pub mod downloader;
pub mod error;
pub mod headers;
pub mod merger;
pub mod parser;

use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::downloader::{
    probe_m3u8 as run_probe, DownloadRequest, ProbeResult, ProgressCallback, TaskManager,
    TaskSnapshot,
};
use crate::error::AppError;
use crate::headers::{
    parse_curl, parse_raw_headers, CurlParseResult, HeaderEntry, DEFAULT_USER_AGENT,
};
use crate::merger::find_ffmpeg;

#[derive(Debug, Clone, Serialize)]
pub struct AppEnv {
    pub platform: String,
    pub app_version: String,
    pub ffmpeg_available: bool,
    pub ffmpeg_path: Option<String>,
    pub default_download_dir: String,
    pub default_user_agent: String,
}

#[tauri::command]
fn get_app_env() -> AppEnv {
    let ffmpeg = find_ffmpeg();
    let download_dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| ".".into());
    AppEnv {
        platform: std::env::consts::OS.to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        ffmpeg_available: ffmpeg.is_some(),
        ffmpeg_path: ffmpeg.map(|p| p.to_string_lossy().to_string()),
        default_download_dir: download_dir,
        default_user_agent: DEFAULT_USER_AGENT.to_string(),
    }
}

#[tauri::command]
fn parse_curl_command(raw: String) -> Result<CurlParseResult, AppError> {
    parse_curl(&raw)
}

#[tauri::command]
fn parse_headers_text(raw: String) -> Result<Vec<HeaderEntry>, AppError> {
    parse_raw_headers(&raw)
}

#[tauri::command]
async fn probe_m3u8(
    url: String,
    headers: Vec<HeaderEntry>,
    proxy: Option<String>,
    timeout_secs: Option<u64>,
    insecure: Option<bool>,
    include_default_ua: Option<bool>,
    base_url: Option<String>,
) -> Result<ProbeResult, AppError> {
    run_probe(
        &url,
        &headers,
        proxy.as_deref(),
        timeout_secs.unwrap_or(20),
        insecure.unwrap_or(false),
        include_default_ua.unwrap_or(false),
        base_url.as_deref(),
    )
    .await
}

fn make_emitter(app: AppHandle) -> ProgressCallback {
    Arc::new(move |snapshot: TaskSnapshot| {
        let _ = app.emit("download-progress", snapshot);
    })
}

#[tauri::command]
fn start_download(
    app: AppHandle,
    manager: State<'_, Arc<TaskManager>>,
    request: DownloadRequest,
) -> Result<TaskSnapshot, AppError> {
    manager.start_task(request, make_emitter(app))
}

#[tauri::command]
fn cancel_download(manager: State<'_, Arc<TaskManager>>, id: String) -> Result<(), AppError> {
    manager.cancel_task(&id)
}

#[tauri::command]
fn retry_download(
    app: AppHandle,
    manager: State<'_, Arc<TaskManager>>,
    id: String,
) -> Result<TaskSnapshot, AppError> {
    manager.retry_task(&id, make_emitter(app))
}

#[tauri::command]
fn cancel_all_downloads(manager: State<'_, Arc<TaskManager>>) -> usize {
    manager.cancel_all_active()
}

#[tauri::command]
fn retry_all_downloads(app: AppHandle, manager: State<'_, Arc<TaskManager>>) -> usize {
    manager.retry_all_stopped(make_emitter(app))
}

#[tauri::command]
fn remove_task(
    manager: State<'_, Arc<TaskManager>>,
    id: String,
    delete_temp: Option<bool>,
) -> Result<(), AppError> {
    manager.remove_task(&id, delete_temp.unwrap_or(false))
}

#[tauri::command]
fn list_tasks(manager: State<'_, Arc<TaskManager>>) -> Vec<TaskSnapshot> {
    manager.list_tasks()
}

#[tauri::command]
fn open_path_in_folder(app: AppHandle, path: String) -> Result<(), AppError> {
    let target = Path::new(&path);
    if !target.exists() {
        if let Some(parent) = target.parent().filter(|p| p.exists()) {
            app.opener()
                .reveal_item_in_dir(parent)
                .map_err(|e| AppError::Other(format!("无法打开目录: {e}")))?;
            return Ok(());
        }
        return Err(AppError::IoError(format!("文件或目录不存在: {path}")));
    }
    app.opener()
        .reveal_item_in_dir(target)
        .map_err(|e| AppError::Other(format!("无法在访达/资源管理器中定位: {e}")))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let manager = Arc::new(TaskManager::new());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(manager)
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                {
                    let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
                }
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = window.set_decorations(false);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_env,
            parse_curl_command,
            parse_headers_text,
            probe_m3u8,
            start_download,
            cancel_download,
            cancel_all_downloads,
            retry_download,
            retry_all_downloads,
            remove_task,
            list_tasks,
            open_path_in_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
