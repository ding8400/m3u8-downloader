use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::AppError;

pub const DEFAULT_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) \
AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeaderEntry {
    pub key: String,
    pub value: String,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

fn default_enabled() -> bool {
    true
}

impl HeaderEntry {
    pub fn new(key: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            key: key.into(),
            value: value.into(),
            enabled: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CurlParseResult {
    pub url: String,
    pub headers: Vec<HeaderEntry>,
}

/// Merge enabled header entries with case-insensitive deduplication.
/// Later entries override earlier entries and preserve the winning key casing.
pub fn merge_header_entries(base: &[HeaderEntry], overrides: &[HeaderEntry]) -> Vec<HeaderEntry> {
    let mut result: Vec<HeaderEntry> = Vec::new();
    for entry in base.iter().chain(overrides.iter()) {
        if !entry.enabled {
            continue;
        }
        let key = entry.key.trim();
        if key.is_empty() {
            continue;
        }
        let value = entry.value.trim();
        if let Some(pos) = result
            .iter()
            .position(|existing| existing.key.eq_ignore_ascii_case(key))
        {
            result.remove(pos);
        }
        result.push(HeaderEntry::new(key, value));
    }
    result
}

/// Build a `reqwest::header::HeaderMap` from header entries.
/// Later enabled entries override earlier ones case-insensitively.
pub fn build_header_map(
    entries: &[HeaderEntry],
    include_default_ua: bool,
) -> Result<HeaderMap, AppError> {
    let mut map = HeaderMap::new();
    if include_default_ua {
        let name = HeaderName::from_static("user-agent");
        let val = HeaderValue::from_static(DEFAULT_USER_AGENT);
        map.insert(name, val);
    }

    for entry in entries {
        if !entry.enabled {
            continue;
        }
        let key = entry.key.trim();
        if key.is_empty() {
            continue;
        }
        let name = HeaderName::from_bytes(key.as_bytes())
            .map_err(|e| AppError::HeaderError(format!("无效请求头名称 '{key}': {e}")))?;
        let val = HeaderValue::from_str(entry.value.trim())
            .map_err(|e| AppError::HeaderError(format!("无效请求头值 '{key}': {e}")))?;
        map.insert(name, val);
    }

    Ok(map)
}

/// Parse headers from either a JSON object string or `Name: Value` lines.
pub fn parse_raw_headers(text: &str) -> Result<Vec<HeaderEntry>, AppError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    if trimmed.starts_with('{') {
        let value: Value = serde_json::from_str(trimmed)
            .map_err(|e| AppError::HeaderError(format!("JSON 解析失败: {e}")))?;
        let obj = value
            .as_object()
            .ok_or_else(|| AppError::HeaderError("JSON 必须是键值对象".into()))?;
        let mut entries = Vec::with_capacity(obj.len());
        for (k, v) in obj {
            let key = k.trim();
            if key.is_empty() {
                return Err(AppError::HeaderError("JSON 中存在空的请求头名称".into()));
            }
            let val_str = match v {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => b.to_string(),
                Value::Null => String::new(),
                Value::Array(_) | Value::Object(_) => {
                    return Err(AppError::HeaderError(format!(
                        "请求头 '{key}' 的值必须是字符串或标量"
                    )));
                }
            };
            entries.push(HeaderEntry::new(key, val_str));
        }
        return Ok(dedup_entries(entries));
    }

    let mut entries = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        let stripped = line.trim();
        if stripped.is_empty() || stripped.starts_with('#') {
            continue;
        }
        let (key, value) = stripped.split_once(':').ok_or_else(|| {
            AppError::HeaderError(format!("第 {} 行格式无效（缺少冒号）: {stripped}", idx + 1))
        })?;
        let key = key.trim();
        if key.is_empty() {
            return Err(AppError::HeaderError(format!(
                "第 {} 行请求头名称为空: {stripped}",
                idx + 1
            )));
        }
        entries.push(HeaderEntry::new(key, value.trim()));
    }
    Ok(dedup_entries(entries))
}

fn dedup_entries(entries: Vec<HeaderEntry>) -> Vec<HeaderEntry> {
    merge_header_entries(&[], &entries)
}

/// Tokenize a shell-style command string handling line continuations, `'...'`, `"..."`, `$'...'`,
/// and backslash escapes.
fn tokenize_shell(raw: &str) -> Result<Vec<String>, AppError> {
    // Strip backslash line continuations (both \n and \r\n)
    let mut cleaned = String::with_capacity(raw.len());
    let chars: Vec<char> = raw.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' {
            if i + 1 < chars.len() && chars[i + 1] == '\n' {
                i += 2;
                continue;
            }
            if i + 2 < chars.len() && chars[i + 1] == '\r' && chars[i + 2] == '\n' {
                i += 3;
                continue;
            }
        }
        cleaned.push(chars[i]);
        i += 1;
    }

    let input: Vec<char> = cleaned.chars().collect();
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_token = false;
    let mut idx = 0;

    while idx < input.len() {
        let c = input[idx];
        if c.is_whitespace() {
            if in_token {
                tokens.push(std::mem::take(&mut current));
                in_token = false;
            }
            idx += 1;
            continue;
        }

        // ANSI-C quoting: $'...'
        if c == '$' && idx + 1 < input.len() && input[idx + 1] == '\'' {
            in_token = true;
            idx += 2;
            while idx < input.len() && input[idx] != '\'' {
                if input[idx] == '\\' && idx + 1 < input.len() {
                    idx += 1;
                    match input[idx] {
                        'n' => current.push('\n'),
                        'r' => current.push('\r'),
                        't' => current.push('\t'),
                        '\\' => current.push('\\'),
                        '\'' => current.push('\''),
                        '"' => current.push('"'),
                        'x' if idx + 2 < input.len() => {
                            let h: String = input[idx + 1..idx + 3].iter().collect();
                            if let Ok(byte) = u8::from_str_radix(&h, 16) {
                                current.push(byte as char);
                                idx += 2;
                            } else {
                                current.push('x');
                            }
                        }
                        other => current.push(other),
                    }
                } else {
                    current.push(input[idx]);
                }
                idx += 1;
            }
            if idx < input.len() && input[idx] == '\'' {
                idx += 1;
            }
            continue;
        }

        // Single-quoted string
        if c == '\'' {
            in_token = true;
            idx += 1;
            while idx < input.len() && input[idx] != '\'' {
                current.push(input[idx]);
                idx += 1;
            }
            if idx >= input.len() {
                return Err(AppError::HeaderError(
                    "cURL 命令中存在未闭合的单引号".into(),
                ));
            }
            idx += 1;
            continue;
        }

        // Double-quoted string
        if c == '"' {
            in_token = true;
            idx += 1;
            while idx < input.len() && input[idx] != '"' {
                if input[idx] == '\\' && idx + 1 < input.len() {
                    let next = input[idx + 1];
                    if matches!(next, '"' | '\\' | '$' | '`') {
                        current.push(next);
                        idx += 2;
                        continue;
                    }
                }
                current.push(input[idx]);
                idx += 1;
            }
            if idx >= input.len() {
                return Err(AppError::HeaderError(
                    "cURL 命令中存在未闭合的双引号".into(),
                ));
            }
            idx += 1;
            continue;
        }

        // Backslash escape outside quotes
        if c == '\\' && idx + 1 < input.len() {
            in_token = true;
            current.push(input[idx + 1]);
            idx += 2;
            continue;
        }

        in_token = true;
        current.push(c);
        idx += 1;
    }

    if in_token {
        tokens.push(current);
    }
    Ok(tokens)
}

/// Parse a `curl` command copied from browser DevTools into URL and headers.
pub fn parse_curl(raw: &str) -> Result<CurlParseResult, AppError> {
    let tokens = tokenize_shell(raw.trim())?;
    if tokens.is_empty() {
        return Err(AppError::HeaderError("cURL 命令为空".into()));
    }

    let mut url: Option<String> = None;
    let mut headers: Vec<HeaderEntry> = Vec::new();
    let mut i = 0;

    // Skip leading `curl` executable token
    let first_base = tokens[0].rsplit('/').next().unwrap_or(&tokens[0]);
    if first_base.eq_ignore_ascii_case("curl") || first_base.eq_ignore_ascii_case("curl.exe") {
        i = 1;
    }

    while i < tokens.len() {
        let tok = &tokens[i];
        match tok.as_str() {
            "-H" | "--header" => {
                if i + 1 < tokens.len() {
                    push_header_line(&mut headers, &tokens[i + 1])?;
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "-b" | "--cookie" => {
                if i + 1 < tokens.len() {
                    headers.push(HeaderEntry::new("Cookie", tokens[i + 1].trim()));
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "-A" | "--user-agent" => {
                if i + 1 < tokens.len() {
                    headers.push(HeaderEntry::new("User-Agent", tokens[i + 1].trim()));
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "-e" | "--referer" => {
                if i + 1 < tokens.len() {
                    let ref_val = tokens[i + 1].split(";auto").next().unwrap_or("").trim();
                    if !ref_val.is_empty() {
                        headers.push(HeaderEntry::new("Referer", ref_val));
                    }
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "--url" => {
                if i + 1 < tokens.len() {
                    url = Some(tokens[i + 1].trim().to_string());
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "-X" | "--request" | "-d" | "--data" | "--data-raw" | "--data-binary"
            | "--data-urlencode" | "-u" | "--user" | "-o" | "--output" | "-x" | "--proxy"
            | "--connect-timeout" | "-m" | "--max-time" => {
                // Skip option with argument
                i += 2;
            }
            other if other.starts_with("--header=") => {
                push_header_line(&mut headers, &other["--header=".len()..])?;
                i += 1;
            }
            other if other.starts_with("--cookie=") => {
                headers.push(HeaderEntry::new(
                    "Cookie",
                    other["--cookie=".len()..].trim(),
                ));
                i += 1;
            }
            other if other.starts_with("--user-agent=") => {
                headers.push(HeaderEntry::new(
                    "User-Agent",
                    other["--user-agent=".len()..].trim(),
                ));
                i += 1;
            }
            other if other.starts_with("--referer=") => {
                let ref_val = other["--referer=".len()..]
                    .split(";auto")
                    .next()
                    .unwrap_or("")
                    .trim();
                if !ref_val.is_empty() {
                    headers.push(HeaderEntry::new("Referer", ref_val));
                }
                i += 1;
            }
            other if other.starts_with("--url=") => {
                url = Some(other["--url=".len()..].trim().to_string());
                i += 1;
            }
            other if other.starts_with('-') => {
                i += 1;
            }
            other => {
                if url.is_none() && (other.starts_with("http://") || other.starts_with("https://"))
                {
                    url = Some(other.to_string());
                }
                i += 1;
            }
        }
    }

    let final_url =
        url.ok_or_else(|| AppError::HeaderError("未在 cURL 命令中找到 http/https URL".into()))?;

    Ok(CurlParseResult {
        url: final_url,
        headers: dedup_entries(headers),
    })
}

fn push_header_line(headers: &mut Vec<HeaderEntry>, raw: &str) -> Result<(), AppError> {
    if let Some((k, v)) = raw.split_once(':') {
        let key = k.trim();
        let val = v.trim();
        if !key.is_empty() && !val.is_empty() {
            // Skip pseudo-headers copied from HTTP/2 devtools (e.g. :authority)
            if key.starts_with(':') {
                return Ok(());
            }
            headers.push(HeaderEntry::new(key, val));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_raw_headers_text_and_json() {
        let text = "# comment\nReferer: https://example.com/a\nX-Token: abc:123\n\nreferer: https://override.example/";
        let parsed = parse_raw_headers(text).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0], HeaderEntry::new("X-Token", "abc:123"));
        assert_eq!(
            parsed[1],
            HeaderEntry::new("referer", "https://override.example/")
        );

        let json = r#"{"Authorization": "Bearer xyz", "X-Num": 42, "X-Flag": true}"#;
        let parsed_json = parse_raw_headers(json).unwrap();
        assert_eq!(parsed_json.len(), 3);
        assert!(parsed_json.contains(&HeaderEntry::new("Authorization", "Bearer xyz")));
        assert!(parsed_json.contains(&HeaderEntry::new("X-Num", "42")));
        assert!(parsed_json.contains(&HeaderEntry::new("X-Flag", "true")));
    }

    #[test]
    fn test_build_header_map_precedence() {
        let entries = vec![
            HeaderEntry::new("User-Agent", "CustomUA/1.0"),
            HeaderEntry {
                key: "X-Disabled".into(),
                value: "nope".into(),
                enabled: false,
            },
            HeaderEntry::new("x-token", "first"),
            HeaderEntry::new("X-Token", "second"),
        ];
        let map = build_header_map(&entries, true).unwrap();
        assert_eq!(map.get("user-agent").unwrap(), "CustomUA/1.0");
        assert!(map.get("x-disabled").is_none());
        assert_eq!(map.get("x-token").unwrap(), "second");
    }

    #[test]
    fn test_parse_curl_chrome_multiline() {
        let cmd = r#"curl 'https://cdn.example.com/video/master.m3u8?token=a&b=2' \
  -H 'accept: */*' \
  -H 'referer: https://player.example.com/' \
  -H 'X-Auth-Token: secret-123' \
  -b 'sid=xyz; theme=dark' \
  -A 'MyBrowser/2.0' \
  --compressed"#;

        let res = parse_curl(cmd).unwrap();
        assert_eq!(
            res.url,
            "https://cdn.example.com/video/master.m3u8?token=a&b=2"
        );
        assert!(res
            .headers
            .iter()
            .any(|h| h.key == "referer" && h.value == "https://player.example.com/"));
        assert!(res
            .headers
            .iter()
            .any(|h| h.key == "X-Auth-Token" && h.value == "secret-123"));
        assert!(res
            .headers
            .iter()
            .any(|h| h.key == "Cookie" && h.value == "sid=xyz; theme=dark"));
        assert!(res
            .headers
            .iter()
            .any(|h| h.key == "User-Agent" && h.value == "MyBrowser/2.0"));
    }

    #[test]
    fn test_parse_curl_ansi_c_and_referer_flag() {
        let cmd = r#"curl --url "https://example.com/stream.m3u8" -e "https://site.example/;auto" -H $'X-Custom: val\x201'"#;
        let res = parse_curl(cmd).unwrap();
        assert_eq!(res.url, "https://example.com/stream.m3u8");
        assert!(res
            .headers
            .iter()
            .any(|h| h.key == "Referer" && h.value == "https://site.example/"));
        assert!(res
            .headers
            .iter()
            .any(|h| h.key == "X-Custom" && h.value == "val 1"));
    }
}
