use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use aes::Aes128;
use cbc::Encryptor;
use cipher::block_padding::Pkcs7;
use cipher::{BlockEncryptMut, KeyIvInit};
use m3u8_downloader_lib::downloader::{execute_download, DownloadRequest, TaskSnapshot};
use m3u8_downloader_lib::headers::HeaderEntry;
use m3u8_downloader_lib::merger::find_ffmpeg;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

type Aes128CbcEnc = Encryptor<Aes128>;

fn find_ffprobe() -> Option<PathBuf> {
    if let Some(ff) = find_ffmpeg() {
        let probe = ff.with_file_name(if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        });
        if probe.is_file() {
            return Some(probe);
        }
    }
    None
}

fn encrypt_aes128(data: &[u8], key: &[u8; 16], iv: &[u8; 16]) -> Vec<u8> {
    let mut buf = vec![0u8; data.len() + 16];
    buf[..data.len()].copy_from_slice(data);
    Aes128CbcEnc::new_from_slices(key, iv)
        .unwrap()
        .encrypt_padded_mut::<Pkcs7>(&mut buf, data.len())
        .unwrap()
        .to_vec()
}

fn make_temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "m3u8_dl_test_{name}_{}",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn generate_ts_fixture(dir: &Path, with_video: bool, with_audio: bool, name: &str) -> Vec<u8> {
    let ff = find_ffmpeg().expect("ffmpeg required for integration tests");
    let out = dir.join(name);
    let mut cmd = Command::new(&ff);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error"]);
    if with_video {
        cmd.args(["-f", "lavfi", "-i", "color=c=blue:s=160x120:d=1"]);
    }
    if with_audio {
        cmd.args(["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]);
    }
    if with_video {
        cmd.args(["-c:v", "mpeg2video", "-b:v", "150k"]);
    }
    if with_audio {
        cmd.args(["-c:a", "aac", "-b:a", "64k"]);
    }
    cmd.args(["-f", "mpegts"]).arg(&out);
    let status = cmd.status().unwrap();
    assert!(status.success(), "ffmpeg fixture generation failed");
    std::fs::read(&out).unwrap()
}

fn ffprobe_streams(path: &Path) -> String {
    let probe = find_ffprobe().expect("ffprobe required");
    let output = Command::new(probe)
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "ffprobe failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

#[derive(Clone)]
struct Route {
    body: Vec<u8>,
    content_type: &'static str,
    require_headers: Vec<(String, String)>,
    fail_first_n: Option<Arc<AtomicUsize>>,
    hit_counter: Arc<AtomicUsize>,
}

impl Route {
    fn new(
        body: impl Into<Vec<u8>>,
        content_type: &'static str,
        require_headers: Vec<(&str, &str)>,
    ) -> Self {
        Self {
            body: body.into(),
            content_type,
            require_headers: require_headers
                .into_iter()
                .map(|(k, v)| (k.to_ascii_lowercase(), v.to_string()))
                .collect(),
            fail_first_n: None,
            hit_counter: Arc::new(AtomicUsize::new(0)),
        }
    }
}

async fn handle_conn(mut stream: TcpStream, routes: Arc<HashMap<String, Route>>) {
    let mut buf = vec![0u8; 8192];
    let n = match stream.read(&mut buf).await {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req_text = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req_text.lines();
    let request_line = match lines.next() {
        Some(l) => l,
        None => return,
    };
    let path = request_line
        .split_whitespace()
        .nth(1)
        .unwrap_or("/")
        .split('?')
        .next()
        .unwrap_or("/")
        .to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let Some(route) = routes.get(&path) else {
        let resp =
            "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found";
        let _ = stream.write_all(resp.as_bytes()).await;
        return;
    };

    route.hit_counter.fetch_add(1, Ordering::SeqCst);

    for (req_k, req_v) in &route.require_headers {
        if headers.get(req_k).map(String::as_str) != Some(req_v.as_str()) {
            let msg = format!("Missing or wrong header: {req_k}");
            let resp = format!(
                "HTTP/1.1 403 Forbidden\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{msg}",
                msg.len()
            );
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }
    }

    if let Some(ref fail_left) = route.fail_first_n {
        let prev = fail_left.load(Ordering::SeqCst);
        if prev > 0
            && fail_left
                .compare_exchange(prev, prev - 1, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
        {
            let resp = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 5\r\nConnection: close\r\n\r\nretry";
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }
    }

    // Handle HTTP Range header if present
    let (status_line, slice, extra_hdr) = if let Some(range_val) = headers.get("range") {
        if let Some(spec) = range_val.strip_prefix("bytes=") {
            let (s_str, e_str) = spec.split_once('-').unwrap_or(("0", ""));
            let start = s_str.parse::<usize>().unwrap_or(0);
            let end = e_str
                .parse::<usize>()
                .unwrap_or(route.body.len().saturating_sub(1))
                .min(route.body.len().saturating_sub(1));
            let s = &route.body[start..=end];
            (
                "HTTP/1.1 206 Partial Content",
                s,
                format!(
                    "Content-Range: bytes {start}-{end}/{}\r\n",
                    route.body.len()
                ),
            )
        } else {
            ("HTTP/1.1 200 OK", route.body.as_slice(), String::new())
        }
    } else {
        ("HTTP/1.1 200 OK", route.body.as_slice(), String::new())
    };

    let head = format!(
        "{status_line}\r\nContent-Type: {}\r\n{extra_hdr}Content-Length: {}\r\nConnection: close\r\n\r\n",
        route.content_type,
        slice.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(slice).await;
}

async fn start_server(routes: HashMap<String, Route>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let routes = Arc::new(routes);
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let routes_c = Arc::clone(&routes);
            tokio::spawn(async move {
                handle_conn(stream, routes_c).await;
            });
        }
    });
    format!("http://{addr}")
}

fn base_headers() -> Vec<HeaderEntry> {
    vec![
        HeaderEntry::new("Referer", "https://player.test/"),
        HeaderEntry::new("X-Auth-Token", "secret-token"),
        HeaderEntry::new("Cookie", "sid=abc123"),
        HeaderEntry::new("User-Agent", "CustomDL/1.0"),
    ]
}

fn noop_progress() -> Arc<dyn Fn(TaskSnapshot) + Send + Sync> {
    Arc::new(|_| {})
}

#[tokio::test]
async fn test_missing_headers_returns_403() {
    let tmp = make_temp_dir("missing_hdr");
    let req_hdrs = vec![("referer", "https://player.test/")];
    let mut routes = HashMap::new();
    routes.insert(
        "/index.m3u8".into(),
        Route::new(
            "#EXTM3U\n#EXTINF:1.0,\nseg0.ts\n#EXT-X-ENDLIST\n",
            "application/vnd.apple.mpegurl",
            req_hdrs,
        ),
    );
    let base = start_server(routes).await;

    let req = DownloadRequest {
        url: format!("{base}/index.m3u8"),
        output_dir: tmp.to_string_lossy().to_string(),
        filename: "out.mp4".into(),
        headers: vec![],
        key_headers: vec![],
        workers: 2,
        retries: 1,
        timeout_secs: 5,
        proxy: None,
        insecure: false,
        variant_index: None,
        use_ffmpeg: true,
        resume: true,
        download_audio_track: true,
        include_default_ua: false,
        base_url: None,
        temp_dir: None,
        keep_temp: false,
    };

    let err = execute_download(
        req,
        "t1".into(),
        Arc::new(AtomicBool::new(false)),
        noop_progress(),
    )
    .await
    .unwrap_err();
    assert!(
        err.to_string().contains("403"),
        "expected 403 error, got: {err}"
    );
    let _ = std::fs::remove_dir_all(&tmp);
}

#[tokio::test]
async fn test_master_aes128_rotation_and_key_headers() {
    let tmp = make_temp_dir("aes128");
    let ts_data = generate_ts_fixture(&tmp, true, true, "fixture.ts");

    let key1: [u8; 16] = *b"1111222233334444";
    let key2: [u8; 16] = *b"aaaabbbbccccdddd";
    let explicit_iv: [u8; 16] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7];

    // Segment 0 uses key1 + implicit sequence IV (media_sequence = 5)
    let seg0_enc = encrypt_aes128(&ts_data, &key1, &5u128.to_be_bytes());
    // Segment 1 uses key2 + explicit IV
    let seg1_enc = encrypt_aes128(&ts_data, &key2, &explicit_iv);

    let req_hdrs = vec![
        ("referer", "https://player.test/"),
        ("x-auth-token", "secret-token"),
        ("cookie", "sid=abc123"),
        ("user-agent", "CustomDL/1.0"),
    ];
    let key_req_hdrs = vec![
        ("referer", "https://player.test/"),
        ("x-key-auth", "key-secret"),
    ];

    let master = "#EXTM3U\n\
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=320x240\n\
low.m3u8\n\
#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=640x360\n\
high.m3u8\n";

    let high_media = "#EXTM3U\n\
#EXT-X-MEDIA-SEQUENCE:5\n\
#EXT-X-TARGETDURATION:2\n\
#EXT-X-KEY:METHOD=AES-128,URI=\"/k1.key\"\n\
#EXTINF:1.0,\n\
seg0.ts\n\
#EXT-X-KEY:METHOD=AES-128,URI=\"/k2.key\",IV=0x07\n\
#EXTINF:1.0,\n\
seg1.ts\n\
#EXT-X-ENDLIST\n";

    let mut routes = HashMap::new();
    routes.insert(
        "/master.m3u8".into(),
        Route::new(master, "application/vnd.apple.mpegurl", req_hdrs.clone()),
    );
    routes.insert(
        "/high.m3u8".into(),
        Route::new(
            high_media,
            "application/vnd.apple.mpegurl",
            req_hdrs.clone(),
        ),
    );
    routes.insert(
        "/seg0.ts".into(),
        Route::new(seg0_enc, "video/mp2t", req_hdrs.clone()),
    );
    routes.insert(
        "/seg1.ts".into(),
        Route::new(seg1_enc, "video/mp2t", req_hdrs),
    );
    routes.insert(
        "/k1.key".into(),
        Route::new(
            key1.to_vec(),
            "application/octet-stream",
            key_req_hdrs.clone(),
        ),
    );
    routes.insert(
        "/k2.key".into(),
        Route::new(key2.to_vec(), "application/octet-stream", key_req_hdrs),
    );

    let base = start_server(routes).await;
    let out_dir = tmp.join("out");
    let snapshots = Arc::new(Mutex::new(Vec::<TaskSnapshot>::new()));
    let snap_cb = {
        let s = Arc::clone(&snapshots);
        Arc::new(move |snap: TaskSnapshot| {
            s.lock().unwrap().push(snap);
        })
    };

    let req = DownloadRequest {
        url: format!("{base}/master.m3u8"),
        output_dir: out_dir.to_string_lossy().to_string(),
        filename: "encrypted.mp4".into(),
        headers: base_headers(),
        key_headers: vec![HeaderEntry::new("X-Key-Auth", "key-secret")],
        workers: 2,
        retries: 2,
        timeout_secs: 5,
        proxy: None,
        insecure: false,
        variant_index: None,
        use_ffmpeg: true,
        resume: true,
        download_audio_track: true,
        include_default_ua: false,
        base_url: None,
        temp_dir: None,
        keep_temp: false,
    };

    let out_path = execute_download(req, "t2".into(), Arc::new(AtomicBool::new(false)), snap_cb)
        .await
        .unwrap();
    assert!(out_path.exists());
    let streams = ffprobe_streams(&out_path);
    assert!(streams.contains("video"), "missing video stream: {streams}");
    assert!(streams.contains("audio"), "missing audio stream: {streams}");
    let _ = std::fs::remove_dir_all(&tmp);
}

#[tokio::test]
async fn test_byterange_and_map_exact_bytes() {
    let tmp = make_temp_dir("byterange");
    let init = b"INITHEADER";
    let seg0 = b"SEGMENT_ZERO_DATA";
    let seg1 = b"SEGMENT_ONE_PAYLOAD";
    let mut combined = Vec::new();
    combined.extend_from_slice(init);
    combined.extend_from_slice(seg0);
    combined.extend_from_slice(seg1);

    let playlist = format!(
        "#EXTM3U\n\
#EXT-X-VERSION:7\n\
#EXT-X-MAP:URI=\"media.bin\",BYTERANGE=\"{}@0\"\n\
#EXTINF:1.0,\n\
#EXT-X-BYTERANGE:{}@{}\n\
media.bin\n\
#EXTINF:1.0,\n\
#EXT-X-BYTERANGE:{}\n\
media.bin\n\
#EXT-X-ENDLIST\n",
        init.len(),
        seg0.len(),
        init.len(),
        seg1.len()
    );

    let req_hdrs = vec![("x-auth-token", "secret-token")];
    let mut routes = HashMap::new();
    routes.insert(
        "/br.m3u8".into(),
        Route::new(playlist, "application/vnd.apple.mpegurl", req_hdrs.clone()),
    );
    routes.insert(
        "/media.bin".into(),
        Route::new(combined.clone(), "application/octet-stream", req_hdrs),
    );

    let base = start_server(routes).await;
    let req = DownloadRequest {
        url: format!("{base}/br.m3u8"),
        output_dir: tmp.to_string_lossy().to_string(),
        filename: "exact.ts".into(),
        headers: vec![HeaderEntry::new("X-Auth-Token", "secret-token")],
        key_headers: vec![],
        workers: 2,
        retries: 1,
        timeout_secs: 5,
        proxy: None,
        insecure: false,
        variant_index: None,
        use_ffmpeg: false,
        resume: true,
        download_audio_track: false,
        include_default_ua: false,
        base_url: None,
        temp_dir: None,
        keep_temp: false,
    };

    let out_path = execute_download(
        req,
        "t3".into(),
        Arc::new(AtomicBool::new(false)),
        noop_progress(),
    )
    .await
    .unwrap();
    let got = std::fs::read(&out_path).unwrap();
    assert_eq!(got, combined);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[tokio::test]
async fn test_separate_audio_track_muxing() {
    let tmp = make_temp_dir("audio_mux");
    let v_ts = generate_ts_fixture(&tmp, true, false, "v.ts");
    let a_ts = generate_ts_fixture(&tmp, false, true, "a.ts");

    let master = "#EXTM3U\n\
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",NAME=\"Main\",DEFAULT=YES,URI=\"audio.m3u8\"\n\
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=160x120,AUDIO=\"aud\"\n\
video.m3u8\n";
    let media = "#EXTM3U\n#EXTINF:1.0,\n{file}\n#EXT-X-ENDLIST\n";

    let mut routes = HashMap::new();
    routes.insert(
        "/master.m3u8".into(),
        Route::new(master, "application/vnd.apple.mpegurl", vec![]),
    );
    routes.insert(
        "/video.m3u8".into(),
        Route::new(
            media.replace("{file}", "v.ts"),
            "application/vnd.apple.mpegurl",
            vec![],
        ),
    );
    routes.insert(
        "/audio.m3u8".into(),
        Route::new(
            media.replace("{file}", "a.ts"),
            "application/vnd.apple.mpegurl",
            vec![],
        ),
    );
    routes.insert("/v.ts".into(), Route::new(v_ts, "video/mp2t", vec![]));
    routes.insert("/a.ts".into(), Route::new(a_ts, "video/mp2t", vec![]));

    let base = start_server(routes).await;
    let req = DownloadRequest {
        url: format!("{base}/master.m3u8"),
        output_dir: tmp.to_string_lossy().to_string(),
        filename: "muxed.mp4".into(),
        headers: vec![],
        key_headers: vec![],
        workers: 2,
        retries: 1,
        timeout_secs: 5,
        proxy: None,
        insecure: false,
        variant_index: Some(0),
        use_ffmpeg: true,
        resume: true,
        download_audio_track: true,
        include_default_ua: false,
        base_url: None,
        temp_dir: None,
        keep_temp: false,
    };

    let out_path = execute_download(
        req,
        "t4".into(),
        Arc::new(AtomicBool::new(false)),
        noop_progress(),
    )
    .await
    .unwrap();
    let streams = ffprobe_streams(&out_path);
    assert!(streams.contains("video"), "missing video stream: {streams}");
    assert!(streams.contains("audio"), "missing audio stream: {streams}");
    let _ = std::fs::remove_dir_all(&tmp);
}

#[tokio::test]
async fn test_retry_on_500_and_resume_skips_existing() {
    let tmp = make_temp_dir("retry_resume");
    let custom_tmp = tmp.join("cache");
    std::fs::create_dir_all(custom_tmp.join("video")).unwrap();
    std::fs::write(custom_tmp.join("video/seg_000000.bin"), b"PRE_EXIST").unwrap();

    let mut seg1_route = Route::new(b"SEG1_OK".to_vec(), "video/mp2t", vec![]);
    seg1_route.fail_first_n = Some(Arc::new(AtomicUsize::new(1)));
    let seg0_route = Route::new(b"SHOULD_SKIP".to_vec(), "video/mp2t", vec![]);
    let seg0_hits = Arc::clone(&seg0_route.hit_counter);
    let seg1_hits = Arc::clone(&seg1_route.hit_counter);

    let mut routes = HashMap::new();
    routes.insert(
        "/list.m3u8".into(),
        Route::new(
            "#EXTM3U\n#EXTINF:1.0,\nseg0.ts\n#EXTINF:1.0,\nseg1.ts\n#EXT-X-ENDLIST\n",
            "application/vnd.apple.mpegurl",
            vec![],
        ),
    );
    routes.insert("/seg0.ts".into(), seg0_route);
    routes.insert("/seg1.ts".into(), seg1_route);

    let base = start_server(routes).await;
    let req = DownloadRequest {
        url: format!("{base}/list.m3u8"),
        output_dir: tmp.to_string_lossy().to_string(),
        filename: "resumed.ts".into(),
        headers: vec![],
        key_headers: vec![],
        workers: 2,
        retries: 2,
        timeout_secs: 5,
        proxy: None,
        insecure: false,
        variant_index: None,
        use_ffmpeg: false,
        resume: true,
        download_audio_track: false,
        include_default_ua: false,
        base_url: None,
        temp_dir: Some(custom_tmp.to_string_lossy().to_string()),
        keep_temp: false,
    };

    let out_path = execute_download(
        req,
        "t5".into(),
        Arc::new(AtomicBool::new(false)),
        noop_progress(),
    )
    .await
    .unwrap();
    let got = std::fs::read(&out_path).unwrap();
    assert_eq!(got, b"PRE_EXISTSEG1_OK");
    assert_eq!(
        seg0_hits.load(Ordering::SeqCst),
        0,
        "seg0 should be skipped on resume"
    );
    assert_eq!(
        seg1_hits.load(Ordering::SeqCst),
        2,
        "seg1 should retry once after 500"
    );
    let _ = std::fs::remove_dir_all(&tmp);
}
