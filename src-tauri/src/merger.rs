use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::error::AppError;

const CHUNK_SIZE: usize = 1024 * 1024;
const FASTSTART_SUFFIXES: &[&str] = &["mp4", "m4v", "mov", "m4a"];

/// Locate `ffmpeg` on `PATH` and well-known macOS/Unix install locations.
/// GUI apps launched from Finder often omit `/opt/homebrew/bin` from `PATH`.
pub fn find_ffmpeg() -> Option<PathBuf> {
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let candidate = dir.join(if cfg!(windows) {
                "ffmpeg.exe"
            } else {
                "ffmpeg"
            });
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    for fallback in [
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/usr/bin/ffmpeg",
    ] {
        let p = PathBuf::from(fallback);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn concat_files(parts: &[PathBuf], output: &Path) -> Result<(), AppError> {
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut out = File::create(output)?;
    let mut buf = vec![0u8; CHUNK_SIZE];
    for part in parts {
        let mut inp = File::open(part)?;
        loop {
            let n = inp.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
        }
    }
    out.flush()?;
    Ok(())
}

pub fn merge_media(
    segment_paths: &[PathBuf],
    output_path: &Path,
    init_path: Option<&Path>,
    audio_path: Option<&Path>,
    use_ffmpeg: bool,
) -> Result<(), AppError> {
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let ffmpeg = if use_ffmpeg { find_ffmpeg() } else { None };
    if audio_path.is_some() && ffmpeg.is_none() {
        return Err(AppError::FfmpegError(
            "合并独立音轨需要安装并启用 FFmpeg".into(),
        ));
    }

    let mut parts = Vec::with_capacity(segment_paths.len() + usize::from(init_path.is_some()));
    if let Some(init) = init_path {
        parts.push(init.to_path_buf());
    }
    parts.extend(segment_paths.iter().cloned());

    let raw_name = format!(
        ".{}.raw.tmp",
        output_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("output")
    );
    let raw_path = output_path.with_file_name(raw_name);
    let mut cleanup_raw = true;

    let result = (|| -> Result<(), AppError> {
        concat_files(&parts, &raw_path)?;

        let ext = output_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let is_faststart = FASTSTART_SUFFIXES.contains(&ext.as_str());

        if let Some(audio) = audio_path {
            let ff = ffmpeg.as_ref().unwrap();
            let mut cmd = Command::new(ff);
            cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
                .arg(&raw_path)
                .arg("-i")
                .arg(audio)
                .args(["-c", "copy"]);
            if is_faststart {
                cmd.args(["-movflags", "+faststart"]);
            }
            cmd.arg(output_path);
            run_ffmpeg(&mut cmd)?;
        } else if let Some(ff) = ffmpeg.as_ref().filter(|_| ext != "ts") {
            let mut cmd = Command::new(ff);
            cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
                .arg(&raw_path)
                .args(["-c", "copy"]);
            if is_faststart {
                cmd.args(["-movflags", "+faststart"]);
            }
            cmd.arg(output_path);
            run_ffmpeg(&mut cmd)?;
        } else {
            fs::rename(&raw_path, output_path).or_else(|_| {
                fs::copy(&raw_path, output_path)?;
                fs::remove_file(&raw_path)
            })?;
            cleanup_raw = false;
        }
        Ok(())
    })();

    if cleanup_raw && raw_path.exists() {
        let _ = fs::remove_file(&raw_path);
    }

    result
}

fn run_ffmpeg(cmd: &mut Command) -> Result<(), AppError> {
    let output = cmd
        .output()
        .map_err(|e| AppError::FfmpegError(format!("无法启动 FFmpeg: {e}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::FfmpegError(format!(
            "FFmpeg 执行失败 ({}): {}",
            output.status, stderr
        )));
    }
    Ok(())
}
