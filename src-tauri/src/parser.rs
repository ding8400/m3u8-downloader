use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use url::Url;

use crate::error::AppError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ByteRange {
    pub length: u64,
    pub offset: u64,
}

impl ByteRange {
    pub fn to_http_range(&self) -> String {
        let end = self.offset.saturating_add(self.length.saturating_sub(1));
        format!("bytes={}-{}", self.offset, end)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyInfo {
    pub method: String,
    pub uri: Option<String>,
    pub iv: Option<[u8; 16]>,
    pub keyformat: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MapInfo {
    pub uri: String,
    pub byte_range: Option<ByteRange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Segment {
    pub index: usize,
    pub media_sequence: u64,
    pub uri: String,
    pub duration: f64,
    pub key: Option<KeyInfo>,
    pub byte_range: Option<ByteRange>,
    pub map_info: Option<MapInfo>,
    pub discontinuity: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioTrack {
    pub group_id: String,
    pub name: String,
    pub uri: Option<String>,
    pub language: Option<String>,
    pub is_default: bool,
    pub autoselect: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Variant {
    pub index: usize,
    pub uri: String,
    pub bandwidth: u64,
    pub resolution: Option<String>,
    pub codecs: Option<String>,
    pub audio_group: Option<String>,
    pub audio_track: Option<AudioTrack>,
}

#[derive(Debug, Clone)]
pub struct MasterPlaylist {
    pub variants: Vec<Variant>,
    pub audio_tracks: Vec<AudioTrack>,
}

#[derive(Debug, Clone)]
pub struct MediaPlaylist {
    pub segments: Vec<Segment>,
    pub media_sequence: u64,
    pub target_duration: f64,
    pub is_endlist: bool,
}

#[derive(Debug, Clone)]
pub enum ParsedPlaylist {
    Master(MasterPlaylist),
    Media(MediaPlaylist),
}

/// Quote-aware RFC 8216 attribute list parser.
/// Never splits on commas inside double-quoted values.
pub fn parse_attributes(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let chars: Vec<char> = raw.chars().collect();
    let len = chars.len();
    let mut i = 0;

    while i < len {
        // Skip leading whitespace or commas
        while i < len && (chars[i].is_whitespace() || chars[i] == ',') {
            i += 1;
        }
        if i >= len {
            break;
        }

        // Read attribute key up to '='
        let key_start = i;
        while i < len && chars[i] != '=' && chars[i] != ',' {
            i += 1;
        }
        let key: String = chars[key_start..i].iter().collect();
        let key = key.trim().to_string();
        if i >= len || chars[i] != '=' {
            continue;
        }
        i += 1; // skip '='

        // Read value (quoted or unquoted)
        let value = if i < len && chars[i] == '"' {
            i += 1; // skip opening quote
            let val_start = i;
            while i < len && chars[i] != '"' {
                i += 1;
            }
            let val: String = chars[val_start..i].iter().collect();
            if i < len && chars[i] == '"' {
                i += 1; // skip closing quote
            }
            val
        } else {
            let val_start = i;
            while i < len && chars[i] != ',' {
                i += 1;
            }
            chars[val_start..i]
                .iter()
                .collect::<String>()
                .trim()
                .to_string()
        };

        if !key.is_empty() {
            map.insert(key, value);
        }
    }

    map
}

pub fn resolve_uri(base_url: Option<&str>, uri: &str) -> Result<String, AppError> {
    let trimmed = uri.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("data:") {
        return Ok(trimmed.to_string());
    }

    let Some(base) = base_url else {
        return Ok(trimmed.to_string());
    };

    if base.starts_with("http://") || base.starts_with("https://") {
        let base_parsed = Url::parse(base)
            .map_err(|e| AppError::ParseError(format!("无效基础 URL '{base}': {e}")))?;
        let joined = base_parsed
            .join(trimmed)
            .map_err(|e| AppError::ParseError(format!("无法解析相对 URI '{trimmed}': {e}")))?;
        return Ok(joined.to_string());
    }

    let base_path = Path::new(base);
    let base_dir = if base_path.extension().is_some() || base_path.is_file() {
        base_path.parent().unwrap_or(base_path)
    } else {
        base_path
    };
    Ok(base_dir.join(trimmed).to_string_lossy().to_string())
}

fn parse_iv(raw: Option<&String>) -> Result<Option<[u8; 16]>, AppError> {
    let Some(raw_iv) = raw else {
        return Ok(None);
    };
    let mut hex_str = raw_iv.trim();
    if let Some(stripped) = hex_str
        .strip_prefix("0x")
        .or_else(|| hex_str.strip_prefix("0X"))
    {
        hex_str = stripped;
    }
    if hex_str.is_empty() {
        return Ok(None);
    }
    if hex_str.len() > 32 {
        return Err(AppError::ParseError(format!("IV 超过 16 字节: {raw_iv}")));
    }
    let padded = format!("{hex_str:0>32}");
    let bytes = hex::decode(&padded)
        .map_err(|e| AppError::ParseError(format!("无效 IV 十六进制值 '{raw_iv}': {e}")))?;
    let mut arr = [0u8; 16];
    arr.copy_from_slice(&bytes);
    Ok(Some(arr))
}

fn parse_byterange(raw: &str, previous_end: u64) -> Result<ByteRange, AppError> {
    let spec = raw.trim();
    let (length, offset) = if let Some((len_s, off_s)) = spec.split_once('@') {
        let len = len_s
            .trim()
            .parse::<u64>()
            .map_err(|_| AppError::ParseError(format!("无效 BYTERANGE 长度: {raw}")))?;
        let off = off_s
            .trim()
            .parse::<u64>()
            .map_err(|_| AppError::ParseError(format!("无效 BYTERANGE 偏移: {raw}")))?;
        (len, off)
    } else {
        let len = spec
            .parse::<u64>()
            .map_err(|_| AppError::ParseError(format!("无效 BYTERANGE 长度: {raw}")))?;
        (len, previous_end)
    };
    Ok(ByteRange { length, offset })
}

fn select_audio_track(
    audio_tracks: &[AudioTrack],
    audio_group: Option<&str>,
) -> Option<AudioTrack> {
    let group = audio_group?;
    let candidates: Vec<&AudioTrack> = audio_tracks
        .iter()
        .filter(|t| t.group_id == group)
        .collect();
    if candidates.is_empty() {
        return None;
    }
    let with_uri: Vec<&AudioTrack> = candidates
        .iter()
        .copied()
        .filter(|t| t.uri.is_some())
        .collect();
    let pool = if with_uri.is_empty() {
        candidates
    } else {
        with_uri
    };

    if let Some(t) = pool.iter().find(|t| t.is_default) {
        return Some((*t).clone());
    }
    if let Some(t) = pool.iter().find(|t| t.autoselect) {
        return Some((*t).clone());
    }
    pool.first().map(|t| (*t).clone())
}

pub fn parse_m3u8(content: &str, base_url: Option<&str>) -> Result<ParsedPlaylist, AppError> {
    let lines: Vec<&str> = content
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return Err(AppError::ParseError("M3U8 内容为空".into()));
    }

    let is_master = lines.iter().any(|l| l.starts_with("#EXT-X-STREAM-INF:"));
    if is_master {
        parse_master(&lines, base_url).map(ParsedPlaylist::Master)
    } else {
        parse_media(&lines, base_url).map(ParsedPlaylist::Media)
    }
}

fn parse_master(lines: &[&str], base_url: Option<&str>) -> Result<MasterPlaylist, AppError> {
    let mut audio_tracks: Vec<AudioTrack> = Vec::new();
    let mut pending_attrs: Option<HashMap<String, String>> = None;
    let mut raw_variants: Vec<Variant> = Vec::new();

    for line in lines {
        if let Some(rest) = line.strip_prefix("#EXT-X-MEDIA:") {
            let attrs = parse_attributes(rest);
            if attrs
                .get("TYPE")
                .is_some_and(|t| t.eq_ignore_ascii_case("AUDIO"))
            {
                let uri = match attrs.get("URI") {
                    Some(u) if !u.is_empty() => Some(resolve_uri(base_url, u)?),
                    _ => None,
                };
                audio_tracks.push(AudioTrack {
                    group_id: attrs.get("GROUP-ID").cloned().unwrap_or_default(),
                    name: attrs.get("NAME").cloned().unwrap_or_default(),
                    uri,
                    language: attrs.get("LANGUAGE").cloned(),
                    is_default: attrs
                        .get("DEFAULT")
                        .is_some_and(|v| v.eq_ignore_ascii_case("YES")),
                    autoselect: attrs
                        .get("AUTOSELECT")
                        .is_some_and(|v| v.eq_ignore_ascii_case("YES")),
                });
            }
        } else if let Some(rest) = line.strip_prefix("#EXT-X-STREAM-INF:") {
            pending_attrs = Some(parse_attributes(rest));
        } else if line.starts_with('#') {
            continue;
        } else if let Some(attrs) = pending_attrs.take() {
            let bandwidth = attrs
                .get("BANDWIDTH")
                .or_else(|| attrs.get("AVERAGE-BANDWIDTH"))
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            raw_variants.push(Variant {
                index: raw_variants.len(),
                uri: resolve_uri(base_url, line)?,
                bandwidth,
                resolution: attrs.get("RESOLUTION").cloned(),
                codecs: attrs.get("CODECS").cloned(),
                audio_group: attrs.get("AUDIO").cloned(),
                audio_track: None,
            });
        }
    }

    let variants = raw_variants
        .into_iter()
        .map(|mut v| {
            v.audio_track = select_audio_track(&audio_tracks, v.audio_group.as_deref());
            v
        })
        .collect();

    Ok(MasterPlaylist {
        variants,
        audio_tracks,
    })
}

fn parse_media(lines: &[&str], base_url: Option<&str>) -> Result<MediaPlaylist, AppError> {
    let mut media_sequence: u64 = 0;
    let mut target_duration: f64 = 0.0;
    let mut is_endlist = false;

    let mut current_key: Option<KeyInfo> = None;
    let mut current_map: Option<MapInfo> = None;
    let mut pending_duration: Option<f64> = None;
    let mut pending_byterange: Option<ByteRange> = None;
    let mut pending_discontinuity = false;
    let mut last_byterange_end: u64 = 0;

    let mut segments: Vec<Segment> = Vec::new();

    for line in lines {
        if let Some(rest) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            media_sequence = rest
                .trim()
                .parse::<u64>()
                .map_err(|_| AppError::ParseError(format!("无效 MEDIA-SEQUENCE: {line}")))?;
        } else if let Some(rest) = line.strip_prefix("#EXT-X-TARGETDURATION:") {
            target_duration = rest.trim().parse::<f64>().unwrap_or(0.0);
        } else if let Some(rest) = line.strip_prefix("#EXT-X-KEY:") {
            let attrs = parse_attributes(rest);
            let method = attrs
                .get("METHOD")
                .map(|m| m.to_ascii_uppercase())
                .unwrap_or_else(|| "NONE".into());
            if method == "NONE" {
                current_key = None;
            } else {
                let uri = match attrs.get("URI") {
                    Some(u) if !u.is_empty() => Some(resolve_uri(base_url, u)?),
                    _ => None,
                };
                current_key = Some(KeyInfo {
                    method,
                    uri,
                    iv: parse_iv(attrs.get("IV"))?,
                    keyformat: attrs.get("KEYFORMAT").cloned(),
                });
            }
        } else if let Some(rest) = line.strip_prefix("#EXT-X-MAP:") {
            let attrs = parse_attributes(rest);
            let raw_uri = attrs
                .get("URI")
                .ok_or_else(|| AppError::ParseError(format!("#EXT-X-MAP 缺少 URI: {line}")))?;
            let byte_range = match attrs.get("BYTERANGE") {
                Some(br) => Some(parse_byterange(br, 0)?),
                None => None,
            };
            current_map = Some(MapInfo {
                uri: resolve_uri(base_url, raw_uri)?,
                byte_range,
            });
        } else if let Some(rest) = line.strip_prefix("#EXT-X-BYTERANGE:") {
            let br = parse_byterange(rest, last_byterange_end)?;
            last_byterange_end = br.offset.saturating_add(br.length);
            pending_byterange = Some(br);
        } else if line.starts_with("#EXT-X-DISCONTINUITY")
            && !line.starts_with("#EXT-X-DISCONTINUITY-SEQUENCE:")
        {
            pending_discontinuity = true;
        } else if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let dur_str = rest.split(',').next().unwrap_or("0").trim();
            pending_duration = Some(dur_str.parse::<f64>().unwrap_or(0.0));
        } else if *line == "#EXT-X-ENDLIST" {
            is_endlist = true;
        } else if line.starts_with('#') {
            continue;
        } else {
            let idx = segments.len();
            segments.push(Segment {
                index: idx,
                media_sequence: media_sequence + idx as u64,
                uri: resolve_uri(base_url, line)?,
                duration: pending_duration.unwrap_or(0.0),
                key: current_key.clone(),
                byte_range: pending_byterange.take(),
                map_info: current_map.clone(),
                discontinuity: pending_discontinuity,
            });
            pending_duration = None;
            pending_discontinuity = false;
        }
    }

    Ok(MediaPlaylist {
        segments,
        media_sequence,
        target_duration,
        is_endlist,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_attributes_with_quoted_commas() {
        let raw = r#"BANDWIDTH=2400000,CODECS="avc1.640028,mp4a.40.2",URI="https://a.com/k?x=1,y=2",RESOLUTION=1920x1080"#;
        let attrs = parse_attributes(raw);
        assert_eq!(attrs.get("BANDWIDTH").unwrap(), "2400000");
        assert_eq!(attrs.get("CODECS").unwrap(), "avc1.640028,mp4a.40.2");
        assert_eq!(attrs.get("URI").unwrap(), "https://a.com/k?x=1,y=2");
        assert_eq!(attrs.get("RESOLUTION").unwrap(), "1920x1080");
    }

    #[test]
    fn test_parse_master_with_audio() {
        let content = r#"#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="audio_en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Chinese",LANGUAGE="zh",DEFAULT=YES,AUTOSELECT=YES,URI="audio_zh.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aud"
video/720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"
video/1080p.m3u8
"#;
        let parsed = parse_m3u8(content, Some("https://cdn.example.com/hls/master.m3u8")).unwrap();
        let ParsedPlaylist::Master(master) = parsed else {
            panic!("expected master playlist");
        };
        assert_eq!(master.variants.len(), 2);
        assert_eq!(
            master.variants[1].uri,
            "https://cdn.example.com/hls/video/1080p.m3u8"
        );
        let audio = master.variants[1].audio_track.as_ref().unwrap();
        assert_eq!(audio.name, "Chinese");
        assert_eq!(
            audio.uri.as_deref(),
            Some("https://cdn.example.com/hls/audio_zh.m3u8")
        );
    }

    #[test]
    fn test_parse_media_keys_byterange_map() {
        let content = r#"#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:10
#EXT-X-MAP:URI="init.mp4",BYTERANGE="100@0"
#EXT-X-KEY:METHOD=AES-128,URI="/keys/k1.key"
#EXTINF:5.0,
#EXT-X-BYTERANGE:500@100
media.mp4
#EXTINF:5.0,
#EXT-X-BYTERANGE:400
media.mp4
#EXT-X-KEY:METHOD=AES-128,URI="k2.key",IV=0x0001
#EXT-X-DISCONTINUITY
#EXTINF:4.0,
seg3.ts
#EXT-X-KEY:METHOD=NONE
#EXTINF:3.0,
seg4.ts
#EXT-X-ENDLIST
"#;
        let parsed = parse_m3u8(content, Some("https://cdn.example.com/a/b/index.m3u8")).unwrap();
        let ParsedPlaylist::Media(media) = parsed else {
            panic!("expected media playlist");
        };
        assert!(media.is_endlist);
        assert_eq!(media.media_sequence, 10);
        assert_eq!(media.segments.len(), 4);

        let s0 = &media.segments[0];
        assert_eq!(s0.media_sequence, 10);
        assert_eq!(
            s0.map_info.as_ref().unwrap().byte_range,
            Some(ByteRange {
                length: 100,
                offset: 0
            })
        );
        assert_eq!(
            s0.byte_range,
            Some(ByteRange {
                length: 500,
                offset: 100
            })
        );
        assert_eq!(
            s0.key.as_ref().unwrap().uri.as_deref(),
            Some("https://cdn.example.com/keys/k1.key")
        );
        assert_eq!(s0.key.as_ref().unwrap().iv, None);

        let s1 = &media.segments[1];
        assert_eq!(s1.media_sequence, 11);
        assert_eq!(
            s1.byte_range,
            Some(ByteRange {
                length: 400,
                offset: 600
            })
        );

        let s2 = &media.segments[2];
        assert!(s2.discontinuity);
        let expected_iv = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
        assert_eq!(s2.key.as_ref().unwrap().iv, Some(expected_iv));
        assert_eq!(
            s2.key.as_ref().unwrap().uri.as_deref(),
            Some("https://cdn.example.com/a/b/k2.key")
        );

        let s3 = &media.segments[3];
        assert!(s3.key.is_none());
    }
}
