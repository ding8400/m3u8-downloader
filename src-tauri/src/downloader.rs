use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::header::{HeaderMap, RANGE};
use reqwest::{Client, Proxy, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::{Mutex as AsyncMutex, Semaphore};
use url::Url;
use uuid::Uuid;

use crate::crypto::{decode_data_uri, decrypt_aes128_cbc, derive_iv};
use crate::error::AppError;
use crate::headers::{build_header_map, merge_header_entries, HeaderEntry};
use crate::merger::{concat_files, merge_media};
use crate::parser::{parse_m3u8, MediaPlaylist, ParsedPlaylist, Variant};

pub type ProgressCallback = Arc<dyn Fn(TaskSnapshot) + Send + Sync>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbeResult {
    pub is_master: bool,
    pub variants: Vec<Variant>,
    pub segment_count: usize,
    pub total_duration_secs: f64,
    pub is_encrypted: bool,
    pub encryption_method: Option<String>,
    pub has_init_map: bool,
    pub is_endlist: bool,
    pub suggested_filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadRequest {
    pub url: String,
    pub output_dir: String,
    pub filename: String,
    #[serde(default)]
    pub headers: Vec<HeaderEntry>,
    #[serde(default)]
    pub key_headers: Vec<HeaderEntry>,
    #[serde(default = "default_workers")]
    pub workers: usize,
    #[serde(default = "default_retries")]
    pub retries: usize,
    #[serde(default = "default_timeout")]
    pub timeout_secs: u64,
    #[serde(default)]
    pub proxy: Option<String>,
    #[serde(default)]
    pub insecure: bool,
    #[serde(default)]
    pub variant_index: Option<usize>,
    #[serde(default = "default_true")]
    pub use_ffmpeg: bool,
    #[serde(default = "default_true")]
    pub resume: bool,
    #[serde(default = "default_true")]
    pub download_audio_track: bool,
    #[serde(default)]
    pub include_default_ua: bool,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub temp_dir: Option<String>,
    #[serde(default)]
    pub keep_temp: bool,
}

fn default_workers() -> usize {
    8
}
fn default_retries() -> usize {
    3
}
fn default_timeout() -> u64 {
    25
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskStatus {
    Pending,
    Parsing,
    Downloading,
    Merging,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskSnapshot {
    pub id: String,
    pub url: String,
    pub output_path: String,
    pub filename: String,
    pub status: TaskStatus,
    pub message: String,
    pub error: Option<String>,
    pub completed_segments: usize,
    pub total_segments: usize,
    pub downloaded_bytes: u64,
    pub speed_bps: f64,
    pub eta_secs: Option<f64>,
    pub progress: f64,
    pub header_count: usize,
    pub headers: Vec<HeaderEntry>,
    pub created_at_ms: u64,
    pub is_encrypted: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn suggest_filename(url_str: &str) -> String {
    let raw_stem = if let Ok(parsed) = Url::parse(url_str) {
        parsed
            .path_segments()
            .and_then(|mut segs| segs.rfind(|s| !s.is_empty()))
            .unwrap_or("video")
            .to_string()
    } else {
        Path::new(url_str)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("video")
            .to_string()
    };

    let base = raw_stem
        .strip_suffix(".m3u8")
        .or_else(|| raw_stem.strip_suffix(".m3u"))
        .unwrap_or(&raw_stem);
    let sanitized: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    let trimmed = sanitized.trim().trim_matches('.');
    if trimmed.is_empty()
        || matches!(
            trimmed.to_ascii_lowercase().as_str(),
            "index" | "master" | "playlist"
        )
    {
        let mut hasher = Sha256::new();
        hasher.update(url_str.as_bytes());
        let digest = hex::encode(hasher.finalize());
        format!("video_{}.mp4", &digest[..8])
    } else {
        format!("{trimmed}.mp4")
    }
}

pub fn build_http_client(
    headers: &HeaderMap,
    proxy: Option<&str>,
    timeout_secs: u64,
    insecure: bool,
) -> Result<Client, AppError> {
    let mut builder = Client::builder()
        .default_headers(headers.clone())
        .timeout(Duration::from_secs(timeout_secs.max(5)))
        .connect_timeout(Duration::from_secs(timeout_secs.clamp(5, 20)))
        .danger_accept_invalid_certs(insecure)
        .pool_max_idle_per_host(32);

    if let Some(proxy_url) = proxy.map(str::trim).filter(|s| !s.is_empty()) {
        let p = Proxy::all(proxy_url)
            .map_err(|e| AppError::InvalidInput(format!("无效代理地址 '{proxy_url}': {e}")))?;
        builder = builder.proxy(p);
    }

    builder
        .build()
        .map_err(|e| AppError::HttpError(format!("创建 HTTP 客户端失败: {e}")))
}

fn is_retryable_status(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::TOO_MANY_REQUESTS
            | StatusCode::INTERNAL_SERVER_ERROR
            | StatusCode::BAD_GATEWAY
            | StatusCode::SERVICE_UNAVAILABLE
            | StatusCode::GATEWAY_TIMEOUT
    )
}

async fn sleep_with_cancel(
    duration: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<(), AppError> {
    let mut remaining = duration;
    let step = Duration::from_millis(50);
    while remaining > Duration::ZERO {
        if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
            return Err(AppError::Cancelled);
        }
        let nap = remaining.min(step);
        tokio::time::sleep(nap).await;
        remaining = remaining.saturating_sub(nap);
    }
    Ok(())
}

pub async fn fetch_bytes_with_retry(
    client: &Client,
    uri: &str,
    range_header: Option<&str>,
    retries: usize,
    cancel: Option<&AtomicBool>,
    is_key: bool,
) -> Result<Vec<u8>, AppError> {
    if uri.to_ascii_lowercase().starts_with("data:") {
        return decode_data_uri(uri);
    }
    if !uri.starts_with("http://") && !uri.starts_with("https://") {
        let data = tokio::fs::read(uri)
            .await
            .map_err(|e| AppError::IoError(format!("读取本地文件 '{uri}' 失败: {e}")))?;
        return Ok(data);
    }

    let mut last_err: Option<AppError> = None;
    let max_attempts = retries.saturating_add(1);

    for attempt in 0..max_attempts {
        if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
            return Err(AppError::Cancelled);
        }

        let mut req = client.get(uri);
        if let Some(range) = range_header {
            req = req.header(RANGE, range);
        }

        match req.send().await {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    match resp.bytes().await {
                        Ok(bytes) => return Ok(bytes.to_vec()),
                        Err(e) => {
                            last_err =
                                Some(AppError::HttpError(format!("读取响应失败 ({uri}): {e}")));
                        }
                    }
                } else if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
                    let target = if is_key { "密钥" } else { "资源" };
                    return Err(AppError::HttpError(format!(
                        "HTTP {} 访问{}被拒绝 ({uri}) — 请检查自定义请求头（Referer / Cookie / Authorization / 密钥请求头）",
                        status.as_u16(),
                        target
                    )));
                } else if status == StatusCode::NOT_FOUND {
                    return Err(AppError::HttpError(format!("HTTP 404 未找到资源 ({uri})")));
                } else if is_retryable_status(status) {
                    last_err = Some(AppError::HttpError(format!(
                        "HTTP {} ({uri})",
                        status.as_u16()
                    )));
                } else {
                    return Err(AppError::HttpError(format!(
                        "HTTP {} ({uri})",
                        status.as_u16()
                    )));
                }
            }
            Err(e) => {
                last_err = Some(AppError::HttpError(format!("请求失败 ({uri}): {e}")));
            }
        }

        if attempt + 1 < max_attempts {
            let delay_ms = 300u64.saturating_mul(1u64 << attempt.min(5));
            sleep_with_cancel(Duration::from_millis(delay_ms), cancel).await?;
        }
    }

    Err(last_err.unwrap_or_else(|| AppError::HttpError(format!("请求失败: {uri}"))))
}

async fn fetch_text(
    client: &Client,
    uri: &str,
    retries: usize,
    cancel: Option<&AtomicBool>,
) -> Result<String, AppError> {
    let bytes = fetch_bytes_with_retry(client, uri, None, retries, cancel, false).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

pub async fn probe_m3u8(
    url: &str,
    headers: &[HeaderEntry],
    proxy: Option<&str>,
    timeout_secs: u64,
    insecure: bool,
    include_default_ua: bool,
    base_url: Option<&str>,
) -> Result<ProbeResult, AppError> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "请输入 M3U8 链接或本地文件路径".into(),
        ));
    }

    let header_map = build_header_map(headers, include_default_ua)?;
    let client = build_http_client(&header_map, proxy, timeout_secs, insecure)?;
    let content = fetch_text(&client, trimmed, 1, None).await?;
    let effective_base = base_url.filter(|s| !s.trim().is_empty()).or(Some(trimmed));
    let parsed = parse_m3u8(&content, effective_base)?;

    match parsed {
        ParsedPlaylist::Master(master) => Ok(ProbeResult {
            is_master: true,
            variants: master.variants,
            segment_count: 0,
            total_duration_secs: 0.0,
            is_encrypted: false,
            encryption_method: None,
            has_init_map: false,
            is_endlist: true,
            suggested_filename: suggest_filename(trimmed),
        }),
        ParsedPlaylist::Media(media) => {
            let total_duration: f64 = media.segments.iter().map(|s| s.duration).sum();
            let enc_method = media
                .segments
                .iter()
                .find_map(|s| s.key.as_ref().map(|k| k.method.clone()));
            let has_map = media.segments.iter().any(|s| s.map_info.is_some());
            Ok(ProbeResult {
                is_master: false,
                variants: Vec::new(),
                segment_count: media.segments.len(),
                total_duration_secs: total_duration,
                is_encrypted: enc_method.is_some(),
                encryption_method: enc_method,
                has_init_map: has_map,
                is_endlist: media.is_endlist,
                suggested_filename: suggest_filename(trimmed),
            })
        }
    }
}

fn compute_temp_dir(req: &DownloadRequest, output_path: &Path) -> PathBuf {
    if let Some(custom) = req
        .temp_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return PathBuf::from(custom);
    }
    let mut hasher = Sha256::new();
    hasher.update(req.url.trim().as_bytes());
    hasher.update(b"|");
    hasher.update(output_path.to_string_lossy().as_bytes());
    if let Some(idx) = req.variant_index {
        hasher.update(format!("|v{idx}").as_bytes());
    }
    let hash = hex::encode(hasher.finalize());
    output_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!(".m3u8_tmp_{}", &hash[..12]))
}

fn sanitize_output_filename(name: &str, url: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return suggest_filename(url);
    }
    let cleaned: String = trimmed
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.');
    if cleaned.is_empty() {
        suggest_filename(url)
    } else if Path::new(cleaned).extension().is_none() {
        format!("{cleaned}.mp4")
    } else {
        cleaned.to_string()
    }
}

async fn resolve_key(
    key_client: &Client,
    cache: &Arc<AsyncMutex<HashMap<String, Vec<u8>>>>,
    key_uri: &str,
    retries: usize,
    cancel: &AtomicBool,
) -> Result<Vec<u8>, AppError> {
    {
        let guard = cache.lock().await;
        if let Some(existing) = guard.get(key_uri) {
            return Ok(existing.clone());
        }
    }

    let key_bytes =
        fetch_bytes_with_retry(key_client, key_uri, None, retries, Some(cancel), true).await?;
    if key_bytes.len() != 16 {
        return Err(AppError::CryptoError(format!(
            "AES-128 密钥长度异常（期望 16 字节，实际 {} 字节）: {key_uri}",
            key_bytes.len()
        )));
    }

    let mut guard = cache.lock().await;
    guard.insert(key_uri.to_string(), key_bytes.clone());
    Ok(key_bytes)
}

#[allow(clippy::too_many_arguments)]
async fn download_playlist_segments(
    media: &MediaPlaylist,
    target_dir: &Path,
    client: &Client,
    key_client: &Client,
    key_cache: &Arc<AsyncMutex<HashMap<String, Vec<u8>>>>,
    workers: usize,
    retries: usize,
    resume: bool,
    cancel: Arc<AtomicBool>,
    completed_counter: Arc<AtomicUsize>,
    bytes_counter: Arc<AtomicU64>,
    emit_progress: Arc<dyn Fn() + Send + Sync>,
) -> Result<(Option<PathBuf>, Vec<PathBuf>), AppError> {
    tokio::fs::create_dir_all(target_dir).await?;

    // Download #EXT-X-MAP init segment if present on first segment
    let init_path = if let Some(map_info) = media.segments.iter().find_map(|s| s.map_info.as_ref())
    {
        let p = target_dir.join("init.bin");
        let existing_ok = resume
            && tokio::fs::metadata(&p)
                .await
                .map(|m| m.len() > 0)
                .unwrap_or(false);
        if !existing_ok {
            let range = map_info.byte_range.as_ref().map(|r| r.to_http_range());
            let data = fetch_bytes_with_retry(
                client,
                &map_info.uri,
                range.as_deref(),
                retries,
                Some(&cancel),
                false,
            )
            .await?;
            let part = target_dir.join("init.bin.part");
            tokio::fs::write(&part, &data).await?;
            tokio::fs::rename(&part, &p).await?;
            bytes_counter.fetch_add(data.len() as u64, Ordering::Relaxed);
        }
        Some(p)
    } else {
        None
    };

    let sem = Arc::new(Semaphore::new(workers.max(1)));
    let mut handles = Vec::with_capacity(media.segments.len());
    let mut segment_paths = Vec::with_capacity(media.segments.len());

    for seg in &media.segments {
        let out_file = target_dir.join(format!("seg_{:06}.bin", seg.index));
        segment_paths.push(out_file.clone());

        let seg_clone = seg.clone();
        let sem_clone = Arc::clone(&sem);
        let client_clone = client.clone();
        let key_client_clone = key_client.clone();
        let cache_clone = Arc::clone(key_cache);
        let cancel_clone = Arc::clone(&cancel);
        let completed_clone = Arc::clone(&completed_counter);
        let bytes_clone = Arc::clone(&bytes_counter);
        let emit_clone = Arc::clone(&emit_progress);

        handles.push(tokio::spawn(async move {
            let _permit = sem_clone.acquire().await.map_err(|_| AppError::Cancelled)?;

            if cancel_clone.load(Ordering::SeqCst) {
                return Err(AppError::Cancelled);
            }

            if resume {
                if let Ok(meta) = tokio::fs::metadata(&out_file).await {
                    if meta.len() > 0 {
                        completed_clone.fetch_add(1, Ordering::Relaxed);
                        bytes_clone.fetch_add(meta.len(), Ordering::Relaxed);
                        emit_clone();
                        return Ok(());
                    }
                }
            }

            let range = seg_clone.byte_range.as_ref().map(|r| r.to_http_range());
            let mut data = fetch_bytes_with_retry(
                &client_clone,
                &seg_clone.uri,
                range.as_deref(),
                retries,
                Some(&cancel_clone),
                false,
            )
            .await?;

            if let Some(ref key_info) = seg_clone.key {
                match key_info.method.as_str() {
                    "AES-128" => {
                        let key_uri = key_info.uri.as_deref().ok_or_else(|| {
                            AppError::CryptoError(format!(
                                "分片 #{} 缺少 AES-128 密钥 URI",
                                seg_clone.index
                            ))
                        })?;
                        let key_bytes = resolve_key(
                            &key_client_clone,
                            &cache_clone,
                            key_uri,
                            retries,
                            &cancel_clone,
                        )
                        .await?;
                        let iv = derive_iv(key_info, seg_clone.media_sequence);
                        data = decrypt_aes128_cbc(&data, &key_bytes, &iv)?;
                    }
                    "NONE" => {}
                    other => {
                        return Err(AppError::CryptoError(format!(
                            "暂不支持的加密方式: {other}"
                        )));
                    }
                }
            }

            let part_file = out_file.with_extension("bin.part");
            tokio::fs::write(&part_file, &data).await?;
            tokio::fs::rename(&part_file, &out_file).await?;

            completed_clone.fetch_add(1, Ordering::Relaxed);
            bytes_clone.fetch_add(data.len() as u64, Ordering::Relaxed);
            emit_clone();
            Ok(())
        }));
    }

    let mut failed: Vec<String> = Vec::new();
    let mut cancelled = false;
    for (idx, handle) in handles.into_iter().enumerate() {
        match handle.await {
            Ok(Ok(())) => {}
            Ok(Err(AppError::Cancelled)) => {
                cancelled = true;
            }
            Ok(Err(e)) => {
                failed.push(format!("#{idx}: {e}"));
            }
            Err(e) => {
                failed.push(format!("#{idx}: 任务异常终止 ({e})"));
            }
        }
    }

    if cancelled || cancel.load(Ordering::SeqCst) {
        return Err(AppError::Cancelled);
    }
    if !failed.is_empty() {
        let preview = failed
            .iter()
            .take(3)
            .cloned()
            .collect::<Vec<_>>()
            .join("；");
        return Err(AppError::Other(format!(
            "{} 个分片下载失败（可点击重试继续断点续传）：{preview}",
            failed.len()
        )));
    }

    Ok((init_path, segment_paths))
}

/// Core async download routine, decoupled from Tauri `AppHandle` for direct integration testing.
pub async fn execute_download(
    req: DownloadRequest,
    task_id: String,
    cancel: Arc<AtomicBool>,
    on_progress: ProgressCallback,
) -> Result<PathBuf, AppError> {
    let url = req.url.trim().to_string();
    if url.is_empty() {
        return Err(AppError::InvalidInput("URL 不能为空".into()));
    }

    let output_dir = PathBuf::from(req.output_dir.trim());
    if req.output_dir.trim().is_empty() {
        return Err(AppError::InvalidInput("请选择保存目录".into()));
    }
    let filename = sanitize_output_filename(&req.filename, &url);
    let output_path = output_dir.join(&filename);
    let created_at_ms = now_ms();
    let enabled_headers: Vec<HeaderEntry> = req
        .headers
        .iter()
        .filter(|h| h.enabled && !h.key.trim().is_empty())
        .cloned()
        .collect();
    let header_count = enabled_headers.len();

    let emit = |status: TaskStatus,
                message: String,
                error: Option<String>,
                completed: usize,
                total: usize,
                downloaded_bytes: u64,
                speed_bps: f64,
                eta_secs: Option<f64>,
                is_encrypted: bool| {
        let progress = if matches!(status, TaskStatus::Completed) {
            100.0
        } else if total > 0 {
            ((completed as f64) / (total as f64) * 100.0).clamp(0.0, 99.9)
        } else {
            0.0
        };
        on_progress(TaskSnapshot {
            id: task_id.clone(),
            url: url.clone(),
            output_path: output_path.to_string_lossy().to_string(),
            filename: filename.clone(),
            status,
            message,
            error,
            completed_segments: completed,
            total_segments: total,
            downloaded_bytes,
            speed_bps,
            eta_secs,
            progress,
            header_count,
            headers: enabled_headers.clone(),
            created_at_ms,
            is_encrypted,
        });
    };

    emit(
        TaskStatus::Parsing,
        "正在解析播放列表...".into(),
        None,
        0,
        0,
        0,
        0.0,
        None,
        false,
    );

    let main_header_map = build_header_map(&req.headers, req.include_default_ua)?;
    let merged_key_entries = merge_header_entries(&req.headers, &req.key_headers);
    let key_header_map = build_header_map(&merged_key_entries, req.include_default_ua)?;

    let client = build_http_client(
        &main_header_map,
        req.proxy.as_deref(),
        req.timeout_secs,
        req.insecure,
    )?;
    let key_client = build_http_client(
        &key_header_map,
        req.proxy.as_deref(),
        req.timeout_secs,
        req.insecure,
    )?;

    let effective_base = req
        .base_url
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or(Some(url.as_str()));

    let root_text = fetch_text(&client, &url, req.retries, Some(&cancel)).await?;
    let parsed_root = parse_m3u8(&root_text, effective_base)?;

    let (video_media, audio_media_opt) = match parsed_root {
        ParsedPlaylist::Media(media) => (media, None),
        ParsedPlaylist::Master(master) => {
            if master.variants.is_empty() {
                return Err(AppError::ParseError(
                    "Master 播放列表不包含任何清晰度".into(),
                ));
            }
            let selected = match req.variant_index {
                Some(idx) if idx < master.variants.len() => &master.variants[idx],
                _ => master.variants.iter().max_by_key(|v| v.bandwidth).unwrap(),
            };

            let v_text = fetch_text(&client, &selected.uri, req.retries, Some(&cancel)).await?;
            let ParsedPlaylist::Media(v_media) = parse_m3u8(&v_text, Some(&selected.uri))? else {
                return Err(AppError::ParseError(
                    "所选子播放列表不是有效的媒体列表".into(),
                ));
            };

            let audio_media = if req.download_audio_track {
                if let Some(audio_uri) =
                    selected.audio_track.as_ref().and_then(|t| t.uri.as_deref())
                {
                    let a_text = fetch_text(&client, audio_uri, req.retries, Some(&cancel)).await?;
                    match parse_m3u8(&a_text, Some(audio_uri))? {
                        ParsedPlaylist::Media(am) if !am.segments.is_empty() => Some(am),
                        _ => None,
                    }
                } else {
                    None
                }
            } else {
                None
            };

            (v_media, audio_media)
        }
    };

    if video_media.segments.is_empty() {
        return Err(AppError::ParseError("播放列表中没有可下载的分片".into()));
    }

    let is_encrypted = video_media
        .segments
        .iter()
        .any(|s| s.key.as_ref().is_some_and(|k| k.method != "NONE"))
        || audio_media_opt.as_ref().is_some_and(|am| {
            am.segments
                .iter()
                .any(|s| s.key.as_ref().is_some_and(|k| k.method != "NONE"))
        });

    let total_segments = video_media.segments.len()
        + audio_media_opt
            .as_ref()
            .map(|a| a.segments.len())
            .unwrap_or(0);

    let temp_dir = compute_temp_dir(&req, &output_path);
    let video_dir = temp_dir.join("video");
    let audio_dir = temp_dir.join("audio");

    let start = Instant::now();
    let completed_counter = Arc::new(AtomicUsize::new(0));
    let bytes_counter = Arc::new(AtomicU64::new(0));
    let key_cache = Arc::new(AsyncMutex::new(HashMap::new()));

    let emit_progress = {
        let on_progress = Arc::clone(&on_progress);
        let task_id = task_id.clone();
        let url = url.clone();
        let output_path_str = output_path.to_string_lossy().to_string();
        let filename = filename.clone();
        let enabled_headers = enabled_headers.clone();
        let completed_counter = Arc::clone(&completed_counter);
        let bytes_counter = Arc::clone(&bytes_counter);

        Arc::new(move || {
            let done = completed_counter.load(Ordering::Relaxed);
            let bytes = bytes_counter.load(Ordering::Relaxed);
            let elapsed = start.elapsed().as_secs_f64().max(0.001);
            let speed = (bytes as f64) / elapsed;
            let eta = if done > 0 && done < total_segments {
                let per_seg = elapsed / (done as f64);
                Some(per_seg * ((total_segments - done) as f64))
            } else {
                None
            };
            let progress = ((done as f64) / (total_segments as f64) * 100.0).clamp(0.0, 99.5);
            on_progress(TaskSnapshot {
                id: task_id.clone(),
                url: url.clone(),
                output_path: output_path_str.clone(),
                filename: filename.clone(),
                status: TaskStatus::Downloading,
                message: format!("正在下载分片 {done}/{total_segments}"),
                error: None,
                completed_segments: done,
                total_segments,
                downloaded_bytes: bytes,
                speed_bps: speed,
                eta_secs: eta,
                progress,
                header_count,
                headers: enabled_headers.clone(),
                created_at_ms,
                is_encrypted,
            });
        })
    };

    emit(
        TaskStatus::Downloading,
        format!("开始下载 0/{total_segments}"),
        None,
        0,
        total_segments,
        0,
        0.0,
        None,
        is_encrypted,
    );

    let (video_init, video_segs) = download_playlist_segments(
        &video_media,
        &video_dir,
        &client,
        &key_client,
        &key_cache,
        req.workers,
        req.retries,
        req.resume,
        Arc::clone(&cancel),
        Arc::clone(&completed_counter),
        Arc::clone(&bytes_counter),
        emit_progress.clone(),
    )
    .await?;

    let audio_raw_path = if let Some(ref audio_media) = audio_media_opt {
        let (audio_init, audio_segs) = download_playlist_segments(
            audio_media,
            &audio_dir,
            &client,
            &key_client,
            &key_cache,
            req.workers,
            req.retries,
            req.resume,
            Arc::clone(&cancel),
            Arc::clone(&completed_counter),
            Arc::clone(&bytes_counter),
            emit_progress,
        )
        .await?;

        let mut parts = Vec::with_capacity(audio_segs.len() + usize::from(audio_init.is_some()));
        if let Some(ai) = audio_init {
            parts.push(ai);
        }
        parts.extend(audio_segs);
        let raw_audio = temp_dir.join("audio_raw.bin");
        let raw_audio_clone = raw_audio.clone();
        tokio::task::spawn_blocking(move || concat_files(&parts, &raw_audio_clone))
            .await
            .map_err(|e| AppError::Other(format!("音轨拼接线程失败: {e}")))??;
        Some(raw_audio)
    } else {
        None
    };

    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Cancelled);
    }

    let final_bytes = bytes_counter.load(Ordering::Relaxed);
    emit(
        TaskStatus::Merging,
        "正在合并视频分片...".into(),
        None,
        total_segments,
        total_segments,
        final_bytes,
        0.0,
        None,
        is_encrypted,
    );

    let out_clone = output_path.clone();
    let use_ffmpeg = req.use_ffmpeg;
    let audio_for_merge = audio_raw_path.clone();
    tokio::task::spawn_blocking(move || {
        merge_media(
            &video_segs,
            &out_clone,
            video_init.as_deref(),
            audio_for_merge.as_deref(),
            use_ffmpeg,
        )
    })
    .await
    .map_err(|e| AppError::Other(format!("合并线程失败: {e}")))??;

    if !req.keep_temp && temp_dir.exists() {
        let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    }

    let out_size = tokio::fs::metadata(&output_path)
        .await
        .map(|m| m.len())
        .unwrap_or(final_bytes);

    emit(
        TaskStatus::Completed,
        "下载完成".into(),
        None,
        total_segments,
        total_segments,
        out_size,
        0.0,
        None,
        is_encrypted,
    );

    Ok(output_path)
}

struct ManagedTask {
    request: DownloadRequest,
    snapshot: TaskSnapshot,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct TaskManager {
    tasks: Arc<Mutex<HashMap<String, ManagedTask>>>,
}

impl TaskManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list_tasks(&self) -> Vec<TaskSnapshot> {
        let guard = self.tasks.lock().unwrap();
        let mut list: Vec<TaskSnapshot> = guard.values().map(|t| t.snapshot.clone()).collect();
        list.sort_by_key(|b| std::cmp::Reverse(b.created_at_ms));
        list
    }

    pub fn start_task(
        &self,
        req: DownloadRequest,
        on_event: ProgressCallback,
    ) -> Result<TaskSnapshot, AppError> {
        let id = Uuid::new_v4().to_string();
        self.spawn_task(id, req, on_event)
    }

    pub fn retry_task(
        &self,
        id: &str,
        on_event: ProgressCallback,
    ) -> Result<TaskSnapshot, AppError> {
        let req = {
            let guard = self.tasks.lock().unwrap();
            let existing = guard
                .get(id)
                .ok_or_else(|| AppError::TaskNotFound(id.to_string()))?;
            if matches!(
                existing.snapshot.status,
                TaskStatus::Pending
                    | TaskStatus::Parsing
                    | TaskStatus::Downloading
                    | TaskStatus::Merging
            ) {
                return Err(AppError::InvalidInput("任务正在进行中，无法重试".into()));
            }
            existing.request.clone()
        };
        self.spawn_task(id.to_string(), req, on_event)
    }

    fn spawn_task(
        &self,
        id: String,
        req: DownloadRequest,
        on_event: ProgressCallback,
    ) -> Result<TaskSnapshot, AppError> {
        let filename = sanitize_output_filename(&req.filename, &req.url);
        let output_path = PathBuf::from(req.output_dir.trim())
            .join(&filename)
            .to_string_lossy()
            .to_string();
        let enabled_headers: Vec<HeaderEntry> = req
            .headers
            .iter()
            .filter(|h| h.enabled && !h.key.trim().is_empty())
            .cloned()
            .collect();

        let initial_snapshot = TaskSnapshot {
            id: id.clone(),
            url: req.url.trim().to_string(),
            output_path,
            filename,
            status: TaskStatus::Pending,
            message: "等待开始...".into(),
            error: None,
            completed_segments: 0,
            total_segments: 0,
            downloaded_bytes: 0,
            speed_bps: 0.0,
            eta_secs: None,
            progress: 0.0,
            header_count: enabled_headers.len(),
            headers: enabled_headers,
            created_at_ms: now_ms(),
            is_encrypted: false,
        };

        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut guard = self.tasks.lock().unwrap();
            guard.insert(
                id.clone(),
                ManagedTask {
                    request: req.clone(),
                    snapshot: initial_snapshot.clone(),
                    cancel: Arc::clone(&cancel),
                },
            );
        }

        on_event(initial_snapshot.clone());

        let tasks_ref = Arc::clone(&self.tasks);
        let id_clone = id.clone();
        let on_event_inner = Arc::clone(&on_event);
        let progress_cb: ProgressCallback = Arc::new(move |snap| {
            {
                let mut guard = tasks_ref.lock().unwrap();
                if let Some(task) = guard.get_mut(&id_clone) {
                    task.snapshot = snap.clone();
                }
            }
            on_event_inner(snap);
        });

        let tasks_done = Arc::clone(&self.tasks);
        let id_done = id.clone();
        tauri::async_runtime::spawn(async move {
            let result = execute_download(req, id_done.clone(), cancel, progress_cb).await;
            if let Err(err) = result {
                let mut guard = tasks_done.lock().unwrap();
                if let Some(task) = guard.get_mut(&id_done) {
                    match err {
                        AppError::Cancelled => {
                            task.snapshot.status = TaskStatus::Cancelled;
                            task.snapshot.message = "已取消（已下载分片已保留，可重试续传）".into();
                            task.snapshot.error = None;
                        }
                        other => {
                            task.snapshot.status = TaskStatus::Failed;
                            task.snapshot.message = "下载失败".into();
                            task.snapshot.error = Some(other.to_string());
                        }
                    }
                    task.snapshot.speed_bps = 0.0;
                    task.snapshot.eta_secs = None;
                    let snap = task.snapshot.clone();
                    drop(guard);
                    on_event(snap);
                }
            }
        });

        Ok(initial_snapshot)
    }

    pub fn cancel_task(&self, id: &str) -> Result<(), AppError> {
        let guard = self.tasks.lock().unwrap();
        let task = guard
            .get(id)
            .ok_or_else(|| AppError::TaskNotFound(id.to_string()))?;
        task.cancel.store(true, Ordering::SeqCst);
        Ok(())
    }

    pub fn remove_task(&self, id: &str) -> Result<(), AppError> {
        let mut guard = self.tasks.lock().unwrap();
        if let Some(task) = guard.remove(id) {
            task.cancel.store(true, Ordering::SeqCst);
            Ok(())
        } else {
            Err(AppError::TaskNotFound(id.to_string()))
        }
    }
}
