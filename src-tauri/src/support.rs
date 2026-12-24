use crate::configure_hidden_command;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const AUTH_FILE_NAME: &str = "github_auth.json";
const MAX_QR_IMAGE_BYTES: usize = 4 * 1024 * 1024;

static AUTH_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn auth_lock() -> &'static Mutex<()> {
    AUTH_LOCK.get_or_init(|| Mutex::new(()))
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn auth_file_path() -> Result<PathBuf, String> {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|_| std::env::var("USERPROFILE").map(|u| PathBuf::from(u).join(".moondock")))
        .or_else(|_| std::env::var("HOME").map(|h| PathBuf::from(h).join(".moondock")))
        .map_err(|_| "无法定位本地应用数据目录".to_string())?;
    let dir = base.join("MoonDock");
    fs::create_dir_all(&dir).map_err(|e| format!("创建本地配置目录失败: {}", e))?;
    Ok(dir.join(AUTH_FILE_NAME))
}

fn sanitize_proxy(proxy: Option<&str>) -> Option<String> {
    let p = proxy?.trim();
    if p.is_empty() {
        return None;
    }
    let lower = p.to_ascii_lowercase();
    if (lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("socks5://")
        || lower.starts_with("socks5h://"))
        && !p.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Some(p.to_string());
    }
    None
}

#[cfg(target_os = "windows")]
fn parse_windows_proxy_server(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    // 形式 1: "127.0.0.1:7890" 或 "http://127.0.0.1:7890"
    if !trimmed.contains('=') {
        if trimmed.contains("://") {
            return sanitize_proxy(Some(trimmed));
        }
        return sanitize_proxy(Some(&format!("http://{}", trimmed)));
    }
    // 形式 2: "http=127.0.0.1:7890;https=127.0.0.1:7890;socks=127.0.0.1:7891"
    let mut https_val: Option<&str> = None;
    let mut http_val: Option<&str> = None;
    let mut socks_val: Option<&str> = None;
    for part in trimmed.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if val.is_empty() {
                continue;
            }
            match key.as_str() {
                "https" => https_val = Some(val),
                "http" => http_val = Some(val),
                "socks" | "socks5" => socks_val = Some(val),
                _ => {}
            }
        }
    }
    if let Some(v) = https_val.or(http_val) {
        let full = if v.contains("://") {
            v.to_string()
        } else {
            format!("http://{}", v)
        };
        return sanitize_proxy(Some(&full));
    }
    if let Some(v) = socks_val {
        let full = if v.contains("://") {
            v.to_string()
        } else {
            format!("socks5h://{}", v)
        };
        return sanitize_proxy(Some(&full));
    }
    None
}

#[cfg(target_os = "windows")]
fn detect_windows_system_proxy() -> Option<String> {
    let mut cmd = Command::new("reg.exe");
    cmd.args([
        "query",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    configure_hidden_command(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut enabled = false;
    let mut server: Option<String> = None;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("ProxyEnable") {
            if let Some(val) = t.split_whitespace().last() {
                enabled = val == "0x1" || val == "1";
            }
        } else if t.starts_with("ProxyServer") {
            // 格式: ProxyServer    REG_SZ    127.0.0.1:7890
            if let Some(idx) = t.find("REG_SZ") {
                let val = t[idx + "REG_SZ".len()..].trim();
                if !val.is_empty() {
                    server = Some(val.to_string());
                }
            }
        }
    }
    if !enabled {
        return None;
    }
    parse_windows_proxy_server(server.as_deref()?)
}

pub(crate) fn resolve_effective_proxy(explicit: Option<&str>) -> Option<String> {
    if let Some(p) = sanitize_proxy(explicit) {
        return Some(p);
    }
    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
        "HTTP_PROXY",
        "http_proxy",
    ] {
        if let Ok(val) = std::env::var(key) {
            if let Some(p) = sanitize_proxy(Some(&val)) {
                return Some(p);
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(p) = detect_windows_system_proxy() {
            return Some(p);
        }
    }
    None
}

fn validate_https_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("无效的网络地址".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://")
        && !lower.starts_with("http://127.0.0.1")
        && !lower.starts_with("http://localhost")
    {
        return Err(format!("仅支持 https:// 地址: {}", trimmed));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn is_domestic_direct_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("https://www.modelscope.cn/")
        || lower.starts_with("https://modelscope.cn/")
        || lower.starts_with("https://hf-mirror.com/")
        || lower.starts_with("https://www.hf-mirror.com/")
        || lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
}

pub(crate) fn is_github_public_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("https://github.com/")
        || lower.starts_with("https://raw.githubusercontent.com/")
        || lower.starts_with("https://objects.githubusercontent.com/")
        || lower.starts_with("https://api.github.com/")
}

pub(crate) fn apply_curl_proxy_args(cmd: &mut Command, url: &str, effective_proxy: Option<&str>) {
    if is_domestic_direct_url(url) {
        cmd.args(["--noproxy", "*"]);
    } else if let Some(px) = effective_proxy {
        cmd.args(["--proxy", px]);
    }
}

pub(crate) fn label_for_direct_url(url: &str, has_proxy: bool) -> String {
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("https://www.modelscope.cn/") || lower.starts_with("https://modelscope.cn/")
    {
        "魔搭国内直连".to_string()
    } else if lower.starts_with("https://hf-mirror.com/")
        || lower.starts_with("https://www.hf-mirror.com/")
    {
        "HF 国内镜像".to_string()
    } else if is_github_public_url(&lower) {
        if has_proxy {
            "GitHub 代理直连".to_string()
        } else {
            "GitHub 直连".to_string()
        }
    } else {
        "直连下载".to_string()
    }
}

pub(crate) fn build_public_candidates_smart(
    primary_url: &str,
    fallback_urls: &[String],
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
    has_proxy: bool,
) -> Result<Vec<(String, String)>, String> {
    let valid_primary = validate_https_url(primary_url)?;
    let mut source_urls = vec![valid_primary];
    for fb in fallback_urls {
        if let Ok(v) = validate_https_url(fb) {
            if !source_urls.iter().any(|x| x == &v) {
                source_urls.push(v);
            }
        }
    }

    let mut out = Vec::new();
    let mut seen = HashSet::new();

    for raw in source_urls {
        if is_github_public_url(&raw) {
            // 有系统/手动代理时，优先走 GitHub 代理直连，绕开经常限速的 gh-proxy
            if has_proxy && allow_direct_fallback && seen.insert(raw.clone()) {
                out.push((label_for_direct_url(&raw, true), raw.clone()));
            }
            for raw_prefix in mirror_prefixes {
                let trimmed = raw_prefix.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let Ok(mut prefix) = validate_https_url(trimmed) else {
                    continue;
                };
                if !prefix.ends_with('/') {
                    prefix.push('/');
                }
                let candidate = format!("{}{}", prefix, raw);
                if seen.insert(candidate.clone()) {
                    let label = prefix
                        .trim_start_matches("https://")
                        .trim_start_matches("http://")
                        .trim_end_matches('/')
                        .to_string();
                    out.push((label, candidate));
                }
            }
            if !has_proxy && (allow_direct_fallback || out.is_empty()) && seen.insert(raw.clone()) {
                out.push((label_for_direct_url(&raw, false), raw));
            }
        } else if seen.insert(raw.clone()) {
            out.push((label_for_direct_url(&raw, has_proxy), raw));
        }
    }

    Ok(out)
}

pub(crate) fn build_public_candidates(
    raw_url: &str,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
) -> Result<Vec<(String, String)>, String> {
    let has_proxy = resolve_effective_proxy(None).is_some();
    build_public_candidates_smart(raw_url, &[], mirror_prefixes, allow_direct_fallback, has_proxy)
}

fn validate_repo_slug(repo: &str) -> Result<String, String> {
    let clean = repo.trim().trim_matches('/');
    let parts: Vec<&str> = clean.split('/').collect();
    if parts.len() != 2
        || parts.iter().any(|p| {
            p.is_empty()
                || !p
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
    {
        return Err(format!("非法 GitHub 仓库标识: {}", repo));
    }
    Ok(clean.to_string())
}

fn url_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push_str("%20"),
            other => {
                use std::fmt::Write;
                let _ = write!(&mut out, "%{:02X}", other);
            }
        }
    }
    out
}

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode_base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        out.push(B64_TABLE[(b0 >> 2) & 0x3f] as char);
        out.push(B64_TABLE[((b0 << 4) | (b1 >> 4)) & 0x3f] as char);
        if chunk.len() > 1 {
            out.push(B64_TABLE[((b1 << 2) | (b2 >> 6)) & 0x3f] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_TABLE[b2 & 0x3f] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn is_transient_curl_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("curl: (35)")
        || lower.contains("curl: (56)")
        || lower.contains("curl: (28)")
        || lower.contains("curl: (52)")
        || lower.contains("schannel")
        || lower.contains("ssl/tls")
        || lower.contains("connection reset")
        || lower.contains("timed out")
        || lower.contains("recv failure")
}

fn curl_request_bytes_once(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body_json: Option<&str>,
    effective_proxy: Option<&str>,
    timeout_secs: u64,
) -> Result<(u16, Vec<u8>), String> {
    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-sS",
        "-L",
        "--ssl-no-revoke",
        "--connect-timeout",
        "10",
        "--max-time",
        &timeout_secs.to_string(),
        "-X",
        method,
        "-w",
        "\n__MOONDOCK_HTTP_STATUS__:%{http_code}",
        "-H",
        "User-Agent: MoonDock/0.1",
    ]);

    for (k, v) in headers {
        cmd.args(["-H", &format!("{}: {}", k, v)]);
    }
    apply_curl_proxy_args(&mut cmd, url, effective_proxy);
    if body_json.is_some() {
        cmd.args(["--data-binary", "@-"]);
    }
    cmd.args(["--url", url])
        .stdin(if body_json.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("调用 curl.exe 失败: {}", e))?;

    if let Some(body) = body_json {
        if let Some(mut stdin) = child.stdin.take() {
            use std::io::Write;
            let _ = stdin.write_all(body.as_bytes());
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("等待网络请求失败: {}", e))?;

    if !output.status.success() {
        let err_text = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err_text.is_empty() {
            format!("网络请求失败（退出码: {}）", output.status)
        } else {
            err_text
        });
    }

    let marker = b"\n__MOONDOCK_HTTP_STATUS__:";
    let stdout = output.stdout;
    if let Some(pos) = stdout.windows(marker.len()).rposition(|w| w == marker) {
        let code_str = String::from_utf8_lossy(&stdout[pos + marker.len()..])
            .trim()
            .to_string();
        let code = code_str.parse::<u16>().unwrap_or(0);
        Ok((code, stdout[..pos].to_vec()))
    } else {
        Ok((200, stdout))
    }
}

pub(crate) fn curl_request_bytes(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body_json: Option<&str>,
    proxy: Option<&str>,
    timeout_secs: u64,
) -> Result<(u16, Vec<u8>), String> {
    let effective_proxy = resolve_effective_proxy(proxy);
    let mut last_err = String::new();
    for attempt in 0..3 {
        match curl_request_bytes_once(
            method,
            url,
            headers,
            body_json,
            effective_proxy.as_deref(),
            timeout_secs,
        ) {
            Ok(res) => return Ok(res),
            Err(err) => {
                let retryable = is_transient_curl_error(&err);
                last_err = err;
                if !retryable || attempt == 2 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(400 * (attempt as u64 + 1)));
            }
        }
    }
    Err(last_err)
}

pub(crate) fn curl_json(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body_json: Option<&str>,
    proxy: Option<&str>,
    timeout_secs: u64,
) -> Result<(u16, serde_json::Value), String> {
    let (code, bytes) = curl_request_bytes(method, url, headers, body_json, proxy, timeout_secs)?;
    let val = serde_json::from_slice::<serde_json::Value>(&bytes).unwrap_or_else(|_| {
        serde_json::json!({
            "raw": String::from_utf8_lossy(&bytes).chars().take(400).collect::<String>()
        })
    });
    Ok((code, val))
}

// ============================================================================
// Support Config & Repo Stats (Public)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportQrChannel {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub image_url: String,
    #[serde(default)]
    pub qr_payload: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub link_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SponsorEntry {
    pub name: String,
    #[serde(default = "default_tier")]
    pub tier: String, // "patron" | "coffee"
    #[serde(default)]
    pub badge: String,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub date: String,
}

fn default_tier() -> String {
    "coffee".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SupportConfig {
    #[serde(default = "default_schema")]
    pub schema_version: u32,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub notice: String,
    #[serde(default)]
    pub github_oauth_client_id: String,
    #[serde(default)]
    pub qr_channels: Vec<SupportQrChannel>,
    #[serde(default)]
    pub sponsors: Vec<SponsorEntry>,
}

fn default_schema() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize)]
pub struct SupportConfigFetchResult {
    pub used_url: String,
    pub fetched_at: u64,
    pub config: SupportConfig,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepoStat {
    pub repo: String,
    pub stars: Option<u64>,
    pub open_issues: Option<u64>,
    pub html_url: String,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn fetch_support_config(
    raw_url: String,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<SupportConfigFetchResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let candidates =
            build_public_candidates(&raw_url, &mirror_prefixes, allow_direct_fallback)?;
        let mut last_err = String::new();
        for (label, url) in candidates {
            let headers = [("Cache-Control", "no-cache".to_string())];
            match curl_request_bytes("GET", &url, &headers, None, proxy_url.as_deref(), 15) {
                Ok((code, bytes)) if (200..300).contains(&code) => {
                    match serde_json::from_slice::<SupportConfig>(&bytes) {
                        Ok(cfg) => {
                            return Ok(SupportConfigFetchResult {
                                used_url: url,
                                fetched_at: now_secs(),
                                config: cfg,
                            });
                        }
                        Err(e) => {
                            last_err = format!("{}: JSON 解析失败 ({})", label, e);
                        }
                    }
                }
                Ok((code, _)) => {
                    last_err = format!("{}: HTTP {}", label, code);
                }
                Err(e) => {
                    last_err = format!("{}: {}", label, e);
                }
            }
        }
        Err(format!("拉取支持配置失败：{}", last_err))
    })
    .await
    .map_err(|e| format!("任务执行异常: {}", e))?
}

#[tauri::command]
pub async fn fetch_support_image_data_url(
    image_url: String,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let candidates =
            build_public_candidates(&image_url, &mirror_prefixes, allow_direct_fallback)?;
        let mut last_err = String::new();
        for (label, url) in candidates {
            match curl_request_bytes("GET", &url, &[], None, proxy_url.as_deref(), 20) {
                Ok((code, bytes)) if (200..300).contains(&code) && !bytes.is_empty() => {
                    if bytes.len() > MAX_QR_IMAGE_BYTES {
                        return Err("二维码图片体积超过 4 MB".to_string());
                    }
                    let mime = if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
                        "image/png"
                    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
                        "image/jpeg"
                    } else if bytes.starts_with(b"RIFF") && bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
                        "image/webp"
                    } else {
                        last_err = format!("{}: 返回内容不是有效图片", label);
                        continue;
                    };
                    return Ok(format!("data:{};base64,{}", mime, encode_base64(&bytes)));
                }
                Ok((code, _)) => last_err = format!("{}: HTTP {}", label, code),
                Err(e) => last_err = format!("{}: {}", label, e),
            }
        }
        Err(format!("拉取二维码图片失败：{}", last_err))
    })
    .await
    .map_err(|e| format!("任务执行异常: {}", e))?
}

#[tauri::command]
pub async fn fetch_github_repo_stats(
    repos: Vec<String>,
    proxy_url: Option<String>,
) -> Vec<RepoStat> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::with_capacity(repos.len());
        let headers = [
            ("Accept", "application/vnd.github+json".to_string()),
            ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ];
        for raw_repo in repos {
            let Ok(slug) = validate_repo_slug(&raw_repo) else {
                out.push(RepoStat {
                    repo: raw_repo,
                    stars: None,
                    open_issues: None,
                    html_url: String::new(),
                    error: Some("无效仓库名".to_string()),
                });
                continue;
            };
            let api_url = format!("https://api.github.com/repos/{}", slug);
            let fallback_html = format!("https://github.com/{}", slug);
            match curl_json("GET", &api_url, &headers, None, proxy_url.as_deref(), 12) {
                Ok((code, val)) if (200..300).contains(&code) => {
                    let stars = val.get("stargazers_count").and_then(|v| v.as_u64());
                    let open_issues = val.get("open_issues_count").and_then(|v| v.as_u64());
                    let html_url = val
                        .get("html_url")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&fallback_html)
                        .to_string();
                    out.push(RepoStat {
                        repo: slug,
                        stars,
                        open_issues,
                        html_url,
                        error: None,
                    });
                }
                Ok((code, val)) => {
                    let msg = val
                        .get("message")
                        .and_then(|v| v.as_str())
                        .map(|s| format!("HTTP {}: {}", code, s))
                        .unwrap_or_else(|| format!("HTTP {}", code));
                    out.push(RepoStat {
                        repo: slug,
                        stars: None,
                        open_issues: None,
                        html_url: fallback_html,
                        error: Some(msg),
                    });
                }
                Err(e) => {
                    out.push(RepoStat {
                        repo: slug,
                        stars: None,
                        open_issues: None,
                        html_url: fallback_html,
                        error: Some(e),
                    });
                }
            }
        }
        out
    })
    .await
    .unwrap_or_default()
}

// ============================================================================
// GitHub OAuth Device Flow + Issues (Official GitHub API only, NEVER mirror!)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GithubUserInfo {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredGithubAuth {
    client_id: String,
    access_token: String,
    refresh_token: Option<String>,
    expires_at: Option<u64>,
    refresh_token_expires_at: Option<u64>,
    user: GithubUserInfo,
}

#[derive(Debug, Clone, Serialize)]
pub struct GithubSavedSession {
    pub logged_in: bool,
    pub client_id: String,
    pub user: Option<GithubUserInfo>,
    pub expires_at: Option<u64>,
    pub has_refresh_token: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeviceFlowPollResult {
    pub status: String, // "pending" | "slow_down" | "authorized" | "expired" | "denied" | "error"
    pub interval: Option<u64>,
    pub message: String,
    pub session: Option<GithubSavedSession>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GithubIssueSummary {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub html_url: String,
    pub labels: Vec<String>,
    pub comments_count: u64,
    pub author: String,
    pub created_at: String,
    pub updated_at: String,
    pub body_preview: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GithubCommentItem {
    pub id: u64,
    pub author: String,
    pub avatar_url: String,
    pub is_owner: bool,
    pub body: String,
    pub created_at: String,
    pub html_url: String,
}

fn read_stored_auth() -> Option<StoredGithubAuth> {
    let path = auth_file_path().ok()?;
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<StoredGithubAuth>(&text).ok()
}

fn write_stored_auth(auth: &StoredGithubAuth) -> Result<(), String> {
    let path = auth_file_path()?;
    let text = serde_json::to_string_pretty(auth)
        .map_err(|e| format!("序列化登录会话失败: {}", e))?;
    fs::write(&path, format!("{}\n", text))
        .map_err(|e| format!("保存登录会话失败: {}", e))
}

fn to_public_session(auth: &StoredGithubAuth) -> GithubSavedSession {
    GithubSavedSession {
        logged_in: true,
        client_id: auth.client_id.clone(),
        user: Some(auth.user.clone()),
        expires_at: auth.expires_at,
        has_refresh_token: auth.refresh_token.is_some(),
    }
}

fn fetch_github_user_with_token(
    access_token: &str,
    proxy: Option<&str>,
) -> Result<GithubUserInfo, String> {
    let headers = [
        ("Accept", "application/vnd.github+json".to_string()),
        ("Authorization", format!("Bearer {}", access_token)),
        ("X-GitHub-Api-Version", "2022-11-28".to_string()),
    ];
    let (code, val) = curl_json("GET", "https://api.github.com/user", &headers, None, proxy, 15)?;
    if !(200..300).contains(&code) {
        let msg = val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Token 无效或已过期");
        return Err(format!("获取 GitHub 用户信息失败 (HTTP {}): {}", code, msg));
    }
    let login = val
        .get("login")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "GitHub 响应缺少 login 字段".to_string())?
        .to_string();
    Ok(GithubUserInfo {
        login,
        name: val.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()),
        avatar_url: val
            .get("avatar_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        html_url: val
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    })
}

/// Serialized token refresh: rotates access_token & single-use refresh_token and persists before use.
pub(crate) fn get_valid_github_token(proxy: Option<&str>) -> Result<(String, GithubUserInfo), String> {
    let auth = ensure_valid_token(proxy)?;
    Ok((auth.access_token, auth.user))
}

fn ensure_valid_token(proxy: Option<&str>) -> Result<StoredGithubAuth, String> {
    let _guard = auth_lock().lock().map_err(|_| "会话锁异常".to_string())?;
    let auth = read_stored_auth().ok_or_else(|| "尚未登录 GitHub，请先授权登录".to_string())?;
    let now = now_secs();
    let needs_refresh = auth
        .expires_at
        .map(|exp| now.saturating_add(120) >= exp)
        .unwrap_or(false);

    if !needs_refresh {
        return Ok(auth);
    }

    let Some(ref refresh_tok) = auth.refresh_token else {
        return Err("GitHub 登录令牌已过期，请重新登录".to_string());
    };

    let body = serde_json::json!({
        "client_id": auth.client_id,
        "grant_type": "refresh_token",
        "refresh_token": refresh_tok,
    })
    .to_string();
    let headers = [
        ("Accept", "application/json".to_string()),
        ("Content-Type", "application/json".to_string()),
    ];
    let (code, val) = curl_json(
        "POST",
        "https://github.com/login/oauth/access_token",
        &headers,
        Some(&body),
        proxy,
        15,
    )?;
    if !(200..300).contains(&code) {
        return Err(format!("刷新 GitHub 令牌失败 (HTTP {})，请重新登录", code));
    }
    if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
        let desc = val
            .get("error_description")
            .and_then(|v| v.as_str())
            .unwrap_or(err);
        return Err(format!("刷新令牌失败（{}），请重新登录", desc));
    }
    let new_access = val
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "刷新响应缺少 access_token，请重新登录".to_string())?
        .to_string();
    let new_refresh = val
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| auth.refresh_token.clone());
    let new_exp = val
        .get("expires_in")
        .and_then(|v| v.as_u64())
        .map(|s| now_secs().saturating_add(s));
    let new_rexp = val
        .get("refresh_token_expires_in")
        .and_then(|v| v.as_u64())
        .map(|s| now_secs().saturating_add(s))
        .or(auth.refresh_token_expires_at);

    let updated = StoredGithubAuth {
        client_id: auth.client_id,
        access_token: new_access,
        refresh_token: new_refresh,
        expires_at: new_exp,
        refresh_token_expires_at: new_rexp,
        user: auth.user,
    };
    write_stored_auth(&updated)?;
    Ok(updated)
}

fn parse_issue_summary(v: &serde_json::Value) -> Option<GithubIssueSummary> {
    // Skip Pull Requests returned by /issues endpoints
    if v.get("pull_request").is_some() {
        return None;
    }
    let number = v.get("number").and_then(|x| x.as_u64())?;
    let title = v
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let state = v
        .get("state")
        .and_then(|x| x.as_str())
        .unwrap_or("open")
        .to_string();
    let html_url = v
        .get("html_url")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let labels = v
        .get("labels")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|l| l.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let comments_count = v.get("comments").and_then(|x| x.as_u64()).unwrap_or(0);
    let author = v
        .get("user")
        .and_then(|u| u.get("login"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let created_at = v
        .get("created_at")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let updated_at = v
        .get("updated_at")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let body_preview = v
        .get("body")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .chars()
        .take(220)
        .collect();

    Some(GithubIssueSummary {
        number,
        title,
        state,
        html_url,
        labels,
        comments_count,
        author,
        created_at,
        updated_at,
        body_preview,
    })
}

#[tauri::command]
pub fn github_load_session() -> GithubSavedSession {
    match read_stored_auth() {
        Some(auth) => to_public_session(&auth),
        None => GithubSavedSession {
            logged_in: false,
            client_id: String::new(),
            user: None,
            expires_at: None,
            has_refresh_token: false,
        },
    }
}

#[tauri::command]
pub fn github_logout() -> Result<(), String> {
    let _guard = auth_lock().lock().map_err(|_| "会话锁异常".to_string())?;
    let path = auth_file_path()?;
    if path.is_file() {
        fs::remove_file(&path).map_err(|e| format!("清除本地会话失败: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn github_device_start(
    client_id: String,
    proxy_url: Option<String>,
) -> Result<DeviceFlowStart, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cid = client_id.trim().to_string();
        if cid.is_empty() {
            return Err("未配置 GitHub OAuth Client ID，请先填写或在浏览器中直接提交".to_string());
        }
        let body = serde_json::json!({
            "client_id": cid,
            "scope": "public_repo"
        })
        .to_string();
        let headers = [
            ("Accept", "application/json".to_string()),
            ("Content-Type", "application/json".to_string()),
        ];
        let (code, val) = curl_json(
            "POST",
            "https://github.com/login/device/code",
            &headers,
            Some(&body),
            proxy_url.as_deref(),
            15,
        )?;
        if !(200..300).contains(&code) {
            return Err(format!("申请设备配对码失败 (HTTP {})", code));
        }
        if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
            let desc = val
                .get("error_description")
                .and_then(|v| v.as_str())
                .unwrap_or(err);
            return Err(format!("GitHub 授权发起失败：{}", desc));
        }
        Ok(DeviceFlowStart {
            device_code: val
                .get("device_code")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "响应缺少 device_code".to_string())?
                .to_string(),
            user_code: val
                .get("user_code")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "响应缺少 user_code".to_string())?
                .to_string(),
            verification_uri: val
                .get("verification_uri")
                .and_then(|v| v.as_str())
                .unwrap_or("https://github.com/login/device")
                .to_string(),
            expires_in: val.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(900),
            interval: val.get("interval").and_then(|v| v.as_u64()).unwrap_or(5),
        })
    })
    .await
    .map_err(|e| format!("授权任务异常: {}", e))?
}

#[tauri::command]
pub async fn github_device_poll(
    client_id: String,
    device_code: String,
    proxy_url: Option<String>,
) -> Result<DeviceFlowPollResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cid = client_id.trim().to_string();
        let body = serde_json::json!({
            "client_id": cid,
            "device_code": device_code.trim(),
            "grant_type": "urn:ietf:params:oauth:grant-type:device_code"
        })
        .to_string();
        let headers = [
            ("Accept", "application/json".to_string()),
            ("Content-Type", "application/json".to_string()),
        ];
        let (code, val) = curl_json(
            "POST",
            "https://github.com/login/oauth/access_token",
            &headers,
            Some(&body),
            proxy_url.as_deref(),
            15,
        )?;
        if !(200..300).contains(&code) {
            return Err(format!("轮询授权状态失败 (HTTP {})", code));
        }

        if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
            let interval = val.get("interval").and_then(|v| v.as_u64());
            let (status, msg) = match err {
                "authorization_pending" => ("pending", "等待在浏览器中完成授权..."),
                "slow_down" => ("slow_down", "放慢轮询频率，继续等待授权..."),
                "expired_token" => ("expired", "配对码已过期，请重新发起登录"),
                "access_denied" => ("denied", "已取消 GitHub 授权"),
                _ => ("error", val.get("error_description").and_then(|v| v.as_str()).unwrap_or(err)),
            };
            return Ok(DeviceFlowPollResult {
                status: status.to_string(),
                interval,
                message: msg.to_string(),
                session: None,
            });
        }

        let access_token = val
            .get("access_token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "授权响应缺少 access_token".to_string())?
            .to_string();
        let refresh_token = val
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let expires_at = val
            .get("expires_in")
            .and_then(|v| v.as_u64())
            .map(|s| now_secs().saturating_add(s));
        let refresh_token_expires_at = val
            .get("refresh_token_expires_in")
            .and_then(|v| v.as_u64())
            .map(|s| now_secs().saturating_add(s));

        let user = fetch_github_user_with_token(&access_token, proxy_url.as_deref())?;
        let stored = StoredGithubAuth {
            client_id: cid,
            access_token,
            refresh_token,
            expires_at,
            refresh_token_expires_at,
            user,
        };
        {
            let _guard = auth_lock().lock().map_err(|_| "会话锁异常".to_string())?;
            write_stored_auth(&stored)?;
        }

        Ok(DeviceFlowPollResult {
            status: "authorized".to_string(),
            interval: None,
            message: format!("已登录 GitHub：{}", stored.user.login),
            session: Some(to_public_session(&stored)),
        })
    })
    .await
    .map_err(|e| format!("轮询任务异常: {}", e))?
}

#[tauri::command]
pub async fn github_refresh_session(
    proxy_url: Option<String>,
) -> Result<GithubSavedSession, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let auth = ensure_valid_token(proxy_url.as_deref())?;
        Ok(to_public_session(&auth))
    })
    .await
    .map_err(|e| format!("刷新任务异常: {}", e))?
}

#[tauri::command]
pub async fn github_search_issues(
    repo: String,
    query: String,
    proxy_url: Option<String>,
) -> Result<Vec<GithubIssueSummary>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let slug = validate_repo_slug(&repo)?;
        let clean_q = query.trim();
        if clean_q.chars().count() < 2 {
            return Ok(Vec::new());
        }
        let search_q = format!("repo:{} is:issue {}", slug, clean_q);
        let url = format!(
            "https://api.github.com/search/issues?q={}&per_page=5",
            url_encode_query(&search_q)
        );
        let headers = [
            ("Accept", "application/vnd.github+json".to_string()),
            ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ];
        let (code, val) = curl_json("GET", &url, &headers, None, proxy_url.as_deref(), 10)?;
        if !(200..300).contains(&code) {
            return Ok(Vec::new());
        }
        let items = val
            .get("items")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(parse_issue_summary).collect())
            .unwrap_or_default();
        Ok(items)
    })
    .await
    .map_err(|e| format!("搜索任务异常: {}", e))?
}

#[tauri::command]
pub async fn github_create_issue(
    repo: String,
    title: String,
    body: String,
    labels: Vec<String>,
    proxy_url: Option<String>,
) -> Result<GithubIssueSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let slug = validate_repo_slug(&repo)?;
        let clean_title = title.trim();
        if clean_title.is_empty() {
            return Err("反馈标题不能为空".to_string());
        }
        let auth = ensure_valid_token(proxy_url.as_deref())?;
        let url = format!("https://api.github.com/repos/{}/issues", slug);
        let headers = [
            ("Accept", "application/vnd.github+json".to_string()),
            ("Content-Type", "application/json".to_string()),
            ("Authorization", format!("Bearer {}", auth.access_token)),
            ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ];
        let payload = serde_json::json!({
            "title": clean_title,
            "body": body,
            "labels": labels,
        })
        .to_string();

        let (code, val) = curl_json("POST", &url, &headers, Some(&payload), proxy_url.as_deref(), 20)?;
        if !(200..300).contains(&code) {
            let msg = val
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("提交失败");
            return Err(format!("提交反馈失败 (HTTP {}): {}", code, msg));
        }
        parse_issue_summary(&val).ok_or_else(|| "已提交但无法解析返回 Issue".to_string())
    })
    .await
    .map_err(|e| format!("提交任务异常: {}", e))?
}

#[tauri::command]
pub async fn github_list_my_issues(
    repo: String,
    tracked_numbers: Vec<u64>,
    proxy_url: Option<String>,
) -> Result<Vec<GithubIssueSummary>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let slug = validate_repo_slug(&repo)?;
        let auth_opt = ensure_valid_token(proxy_url.as_deref()).ok();
        let mut by_num: HashMap<u64, GithubIssueSummary> = HashMap::new();

        let mut base_headers = vec![
            ("Accept", "application/vnd.github+json".to_string()),
            ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ];
        if let Some(ref auth) = auth_opt {
            base_headers.push(("Authorization", format!("Bearer {}", auth.access_token)));
            let creator_url = format!(
                "https://api.github.com/repos/{}/issues?state=all&creator={}&per_page=20&sort=updated&direction=desc",
                slug,
                url_encode_query(&auth.user.login)
            );
            if let Ok((code, val)) =
                curl_json("GET", &creator_url, &base_headers, None, proxy_url.as_deref(), 15)
            {
                if (200..300).contains(&code) {
                    if let Some(arr) = val.as_array() {
                        for item in arr.iter().filter_map(parse_issue_summary) {
                            by_num.insert(item.number, item);
                        }
                    }
                }
            }
        }

        // Also fetch any locally tracked issue numbers not already returned
        for num in tracked_numbers.into_iter().take(12) {
            if by_num.contains_key(&num) {
                continue;
            }
            let item_url = format!("https://api.github.com/repos/{}/issues/{}", slug, num);
            if let Ok((code, val)) =
                curl_json("GET", &item_url, &base_headers, None, proxy_url.as_deref(), 12)
            {
                if (200..300).contains(&code) {
                    if let Some(item) = parse_issue_summary(&val) {
                        by_num.insert(item.number, item);
                    }
                }
            }
        }

        let mut list: Vec<GithubIssueSummary> = by_num.into_values().collect();
        list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(list)
    })
    .await
    .map_err(|e| format!("拉取反馈列表异常: {}", e))?
}

#[tauri::command]
pub async fn github_get_issue_comments(
    repo: String,
    issue_number: u64,
    proxy_url: Option<String>,
) -> Result<Vec<GithubCommentItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let slug = validate_repo_slug(&repo)?;
        let owner = slug.split('/').next().unwrap_or("").to_string();
        let auth_opt = ensure_valid_token(proxy_url.as_deref()).ok();
        let mut headers = vec![
            ("Accept", "application/vnd.github+json".to_string()),
            ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ];
        if let Some(ref auth) = auth_opt {
            headers.push(("Authorization", format!("Bearer {}", auth.access_token)));
        }

        let url = format!(
            "https://api.github.com/repos/{}/issues/{}/comments?per_page=50",
            slug, issue_number
        );
        let (code, val) = curl_json("GET", &url, &headers, None, proxy_url.as_deref(), 15)?;
        if !(200..300).contains(&code) {
            let msg = val
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("拉取回复失败");
            return Err(format!("拉取回复失败 (HTTP {}): {}", code, msg));
        }
        let comments = val
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|c| {
                        let id = c.get("id").and_then(|x| x.as_u64())?;
                        let author = c
                            .get("user")
                            .and_then(|u| u.get("login"))
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        let avatar_url = c
                            .get("user")
                            .and_then(|u| u.get("avatar_url"))
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        let assoc = c
                            .get("author_association")
                            .and_then(|x| x.as_str())
                            .unwrap_or("");
                        let is_owner =
                            author.eq_ignore_ascii_case(&owner) || assoc == "OWNER" || assoc == "COLLABORATOR";
                        Some(GithubCommentItem {
                            id,
                            author,
                            avatar_url,
                            is_owner,
                            body: c
                                .get("body")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .to_string(),
                            created_at: c
                                .get("created_at")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .to_string(),
                            html_url: c
                                .get("html_url")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .to_string(),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(comments)
    })
    .await
    .map_err(|e| format!("拉取回复异常: {}", e))?
}

#[tauri::command]
pub async fn github_add_issue_comment(
    repo: String,
    issue_number: u64,
    body: String,
    proxy_url: Option<String>,
) -> Result<GithubCommentItem, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let slug = validate_repo_slug(&repo)?;
        let owner = slug.split('/').next().unwrap_or("").to_string();
        let clean_body = body.trim();
        if clean_body.is_empty() {
            return Err("补充说明不能为空".to_string());
        }
        let auth = ensure_valid_token(proxy_url.as_deref())?;
        let url = format!(
            "https://api.github.com/repos/{}/issues/{}/comments",
            slug, issue_number
        );
        let headers = [
            ("Accept", "application/vnd.github+json".to_string()),
            ("Content-Type", "application/json".to_string()),
            ("Authorization", format!("Bearer {}", auth.access_token)),
            ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ];
        let payload = serde_json::json!({ "body": clean_body }).to_string();
        let (code, val) = curl_json("POST", &url, &headers, Some(&payload), proxy_url.as_deref(), 15)?;
        if !(200..300).contains(&code) {
            let msg = val
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("发送回复失败");
            return Err(format!("发送回复失败 (HTTP {}): {}", code, msg));
        }
        let id = val.get("id").and_then(|x| x.as_u64()).unwrap_or(0);
        let author = val
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(|x| x.as_str())
            .unwrap_or(&auth.user.login)
            .to_string();
        let avatar_url = val
            .get("user")
            .and_then(|u| u.get("avatar_url"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        Ok(GithubCommentItem {
            id,
            is_owner: author.eq_ignore_ascii_case(&owner),
            author,
            avatar_url,
            body: val
                .get("body")
                .and_then(|x| x.as_str())
                .unwrap_or(clean_body)
                .to_string(),
            created_at: val
                .get("created_at")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            html_url: val
                .get("html_url")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
        })
    })
    .await
    .map_err(|e| format!("回复任务异常: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_slug_validation() {
        assert!(validate_repo_slug("shuoshuo1234/moondock").is_ok());
        assert!(validate_repo_slug("shuoshuo1234/st-moonvoice-tts").is_ok());
        assert!(validate_repo_slug("../bad/repo").is_err());
        assert!(validate_repo_slug("onlyone").is_err());
        assert!(validate_repo_slug("a/b/c").is_err());
    }

    #[test]
    fn support_json_parses_default_schema() {
        let raw = r#"{
          "schema_version": 1,
          "updated_at": "2026-12-21",
          "notice": "hello",
          "qr_channels": [{"id":"wechat","label":"微信","image_url":""}],
          "sponsors": [{"name":"匿名","tier":"coffee","badge":"☕","message":"加油","date":"2026-12-21"}]
        }"#;
        let parsed: SupportConfig = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed.qr_channels.len(), 1);
        assert_eq!(parsed.sponsors.len(), 1);
        assert_eq!(parsed.sponsors[0].tier, "coffee");
    }
}
