use crate::{
    configure_hidden_command, emit_service_log, probe_service_status, spawn_and_wait_backend,
    spawn_and_wait_sidecar, stop_managed_backend, stop_managed_sidecar,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

static SKIP_CHANNEL_FLAG: OnceLock<AtomicBool> = OnceLock::new();

fn skip_channel_flag() -> &'static AtomicBool {
    SKIP_CHANNEL_FLAG.get_or_init(|| AtomicBool::new(false))
}

const SKIP_CHANNEL_ERR: &str = "__SKIP_CHANNEL__";

const UPDATES_DIR_NAME: &str = ".updates";
const STATE_FILE_NAME: &str = "state.json";
const STAGING_DIR_NAME: &str = "staging";
const BACKUP_DIR_NAME: &str = "backup";
const MAX_BACKUPS: usize = 2;

const PROTECTED_PREFIXES: &[&str] = &[
    "data",
    "backend/models",
    "backend/runtime/models",
    "backend/server.json",
    "sidecar/pjy",
    ".updates",
];

// ============================================================================
// Pure-Rust streaming FIPS 180-4 SHA-256 (zero external crate dependency)
// ============================================================================

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bits: u64,
}

impl Sha256 {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bits: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bits = self.total_bits.wrapping_add((data.len() as u64) * 8);
        while !data.is_empty() {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                Self::compress(&mut self.state, &self.buf);
                self.buf_len = 0;
            }
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_bits;
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            Self::compress(&mut self.state, &self.buf);
            self.buf_len = 0;
        }
        for b in &mut self.buf[self.buf_len..56] {
            *b = 0;
        }
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        Self::compress(&mut self.state, &self.buf);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{:08x}", word);
        }
        out
    }
}

pub(crate) fn sha256_file(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("打开文件校验失败 {}: {}", path.display(), e))?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut hasher = Sha256::new();
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let n = reader
            .read(&mut chunk)
            .map_err(|e| format!("读取文件校验失败 {}: {}", path.display(), e))?;
        if n == 0 {
            break;
        }
        hasher.update(&chunk[..n]);
    }
    Ok(hasher.finalize_hex())
}

// ============================================================================
// Data models
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateConfig {
    pub manifest_url: String,
    pub mirror_prefixes: Vec<String>,
    pub allow_direct_fallback: bool,
    pub proxy_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestShellInfo {
    pub version: String,
    #[serde(default)]
    pub min_supported: Option<String>,
    #[serde(default)]
    pub release_url: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub fallback_urls: Vec<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestFileEntry {
    pub path: String,
    pub url: String,
    #[serde(default)]
    pub fallback_urls: Vec<String>,
    #[serde(default)]
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestLayer {
    pub version: String,
    #[serde(default)]
    pub files: Vec<ManifestFileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ManifestLayers {
    #[serde(default)]
    pub sidecar: Option<ManifestLayer>,
    #[serde(default)]
    pub runtime: Option<ManifestLayer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangelogEntry {
    pub version: String,
    #[serde(default)]
    pub date: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub generated_at: Option<String>,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub release_notes: Option<String>,
    #[serde(default)]
    pub changelog: Vec<ChangelogEntry>,
    #[serde(default)]
    pub shell: Option<ManifestShellInfo>,
    #[serde(default)]
    pub layers: ManifestLayers,
}

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateFileDiff {
    pub layer: String,
    pub path: String,
    pub url: String,
    #[serde(default)]
    pub fallback_urls: Vec<String>,
    pub size: u64,
    pub expected_sha256: String,
    pub local_sha256: Option<String>,
    pub reason: String, // "missing" | "hash_mismatch"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub checked_at: u64,
    pub used_url: String,
    pub shell_current: String,
    pub shell_latest: Option<String>,
    pub shell_update_available: bool,
    pub shell_release_url: Option<String>,
    pub shell_download_url: Option<String>,
    #[serde(default)]
    pub shell_fallback_urls: Vec<String>,
    pub shell_sha256: Option<String>,
    pub shell_size: Option<u64>,
    pub sidecar_current: Option<String>,
    pub sidecar_latest: Option<String>,
    pub runtime_current: Option<String>,
    pub runtime_latest: Option<String>,
    pub release_notes: Option<String>,
    pub diffs: Vec<UpdateFileDiff>,
    pub unchanged_count: usize,
    pub total_download_bytes: u64,
    pub touches_sidecar: bool,
    pub touches_runtime: bool,
    pub manifest: UpdateManifest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StagedFileRecord {
    pub layer: String,
    pub path: String,
    pub staged_rel: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StagedUpdate {
    pub release_id: String,
    pub staged_at: u64,
    pub sidecar_version: Option<String>,
    pub runtime_version: Option<String>,
    pub release_notes: Option<String>,
    pub touches_sidecar: bool,
    pub touches_runtime: bool,
    pub files: Vec<StagedFileRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupFileRecord {
    pub path: String,
    pub existed: bool,
    pub backup_rel: Option<String>,
    pub prev_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupRecord {
    pub backup_id: String,
    pub created_at: u64,
    pub prev_sidecar_version: Option<String>,
    pub prev_runtime_version: Option<String>,
    pub touches_sidecar: bool,
    pub touches_runtime: bool,
    pub files: Vec<BackupFileRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdaterState {
    pub applied_sidecar_version: Option<String>,
    pub applied_runtime_version: Option<String>,
    pub last_checked_at: Option<u64>,
    pub pending_update: Option<StagedUpdate>,
    pub last_backup: Option<BackupRecord>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdaterStateResponse {
    pub shell_version: String,
    pub state: UpdaterState,
    pub staging_bytes: u64,
    pub backup_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
struct UpdateProgressEvent {
    phase: String, // "checking" | "downloading" | "verifying" | "ready" | "applying" | "rolling_back" | "done" | "error"
    file_path: String,
    file_index: usize,
    total_files: usize,
    file_downloaded_bytes: u64,
    file_total_bytes: u64,
    overall_downloaded_bytes: u64,
    overall_total_bytes: u64,
    speed_bps: u64,
    can_switch_channel: bool,
    mirror_label: String,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ApplyUpdateResult {
    pub success: bool,
    pub rolled_back: bool,
    pub message: String,
    pub touches_sidecar: bool,
    pub touches_runtime: bool,
    pub state: UpdaterStateResponse,
}

// ============================================================================
// Validation & URL helpers
// ============================================================================

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn updates_dir(root: &Path) -> PathBuf {
    root.join(UPDATES_DIR_NAME)
}

fn state_file_path(root: &Path) -> PathBuf {
    updates_dir(root).join(STATE_FILE_NAME)
}

fn staging_root_dir(root: &Path) -> PathBuf {
    updates_dir(root).join(STAGING_DIR_NAME)
}

fn backup_root_dir(root: &Path) -> PathBuf {
    updates_dir(root).join(BACKUP_DIR_NAME)
}

fn normalize_sha256(raw: &str) -> Result<String, String> {
    let clean = raw.trim().to_ascii_lowercase();
    if clean.len() != 64 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("无效的 SHA256 哈希值: {}", raw));
    }
    Ok(clean)
}

/// Hard red-line path validator. Guarantees model/data/config directories can NEVER be touched.
pub(crate) fn validate_update_path(layer: &str, rel_path: &str) -> Result<String, String> {
    if rel_path.is_empty() || rel_path.len() > 260 {
        return Err(format!("非法文件路径长度: {}", rel_path));
    }
    if rel_path.contains('\0') || rel_path.contains(':') {
        return Err(format!("路径包含非法字符: {}", rel_path));
    }
    if rel_path.starts_with('/') || rel_path.starts_with('\\') {
        return Err(format!("禁止使用绝对路径: {}", rel_path));
    }

    let normalized = rel_path.replace('\\', "/");
    let segments: Vec<&str> = normalized.split('/').collect();
    if segments.iter().any(|s| s.is_empty() || *s == "." || *s == "..") {
        return Err(format!("路径包含非法相对跳转: {}", rel_path));
    }

    let lower = normalized.to_ascii_lowercase();
    for protected in PROTECTED_PREFIXES {
        let p_slash = format!("{}/", protected);
        if lower == *protected || lower.starts_with(&p_slash) {
            return Err(format!("安全拦截：禁止覆盖受保护目录或配置 ({})", normalized));
        }
    }

    if lower.ends_with(".gguf") || lower.ends_with(".bak") {
        return Err(format!("安全拦截：禁止覆盖模型权重或备份文件 ({})", normalized));
    }

    match layer {
        "sidecar" => {
            if !lower.starts_with("sidecar/") {
                return Err(format!(
                    "分层越界：sidecar 层仅允许写入 sidecar/ 目录 ({})",
                    normalized
                ));
            }
        }
        "runtime" => {
            if !lower.starts_with("backend/runtime/") {
                return Err(format!(
                    "分层越界：runtime 层仅允许写入 backend/runtime/ 目录 ({})",
                    normalized
                ));
            }
        }
        _ => return Err(format!("未知的更新分层: {}", layer)),
    }

    Ok(normalized)
}

fn validate_download_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(format!("非法下载地址: {}", raw));
    }
    let lower = trimmed.to_ascii_lowercase();
    let is_https = lower.starts_with("https://");
    let is_local_http =
        lower.starts_with("http://127.0.0.1") || lower.starts_with("http://localhost");
    if !is_https && !is_local_http {
        return Err(format!("仅允许 https:// 或本机测试地址: {}", trimmed));
    }
    Ok(trimmed.to_string())
}

fn build_candidate_urls_smart(
    raw_url: &str,
    fallback_urls: &[String],
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
    has_proxy: bool,
) -> Result<Vec<(String, String)>, String> {
    let valid_raw = validate_download_url(raw_url)?;
    crate::support::build_public_candidates_smart(
        &valid_raw,
        fallback_urls,
        mirror_prefixes,
        allow_direct_fallback,
        has_proxy,
    )
}

#[cfg(test)]
fn build_candidate_urls(
    raw_url: &str,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
) -> Result<Vec<(String, String)>, String> {
    build_candidate_urls_smart(raw_url, &[], mirror_prefixes, allow_direct_fallback, false)
}

fn parse_semver(v: &str) -> Vec<u64> {
    v.trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()
        .unwrap_or("")
        .split('.')
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect()
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let a = parse_semver(latest);
    let b = parse_semver(current);
    let max_len = a.len().max(b.len());
    for i in 0..max_len {
        let av = *a.get(i).unwrap_or(&0);
        let bv = *b.get(i).unwrap_or(&0);
        if av > bv {
            return true;
        }
        if av < bv {
            return false;
        }
    }
    false
}

fn rel_to_path(root: &Path, rel: &str) -> PathBuf {
    let mut pb = root.to_path_buf();
    for seg in rel.split('/') {
        pb.push(seg);
    }
    pb
}

fn dir_size_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            total = total.saturating_add(dir_size_bytes(&path));
        } else if let Ok(meta) = entry.metadata() {
            total = total.saturating_add(meta.len());
        }
    }
    total
}

fn read_state(root: &Path) -> UpdaterState {
    let path = state_file_path(root);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<UpdaterState>(&s).ok())
        .unwrap_or_default()
}

fn write_state(root: &Path, state: &UpdaterState) -> Result<(), String> {
    let dir = updates_dir(root);
    fs::create_dir_all(&dir).map_err(|e| format!("创建更新目录失败: {}", e))?;
    let path = state_file_path(root);
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("序列化更新状态失败: {}", e))?;
    fs::write(&path, format!("{}\n", json)).map_err(|e| format!("保存更新状态失败: {}", e))
}

fn build_state_response(root: &Path) -> UpdaterStateResponse {
    UpdaterStateResponse {
        shell_version: env!("CARGO_PKG_VERSION").to_string(),
        state: read_state(root),
        staging_bytes: dir_size_bytes(&staging_root_dir(root)),
        backup_bytes: dir_size_bytes(&backup_root_dir(root)),
    }
}

fn emit_progress(app: &AppHandle, event: UpdateProgressEvent) {
    let _ = app.emit("update-progress", event);
}

fn fetch_url_text(url: &str, proxy: Option<&str>, timeout_secs: u64) -> Result<String, String> {
    let effective_proxy = crate::support::resolve_effective_proxy(proxy);
    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-sS",
        "-L",
        "--fail",
        "--ssl-no-revoke",
        "--connect-timeout",
        "10",
        "--max-time",
        &timeout_secs.to_string(),
        "-H",
        "Cache-Control: no-cache",
    ]);
    crate::support::apply_curl_proxy_args(&mut cmd, url, effective_proxy.as_deref());
    cmd.args(["--url", url])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut cmd);

    let output = cmd
        .output()
        .map_err(|e| format!("调用 curl.exe 失败: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("curl 退出码 {}", output.status)
        } else {
            stderr
        });
    }
    String::from_utf8(output.stdout).map_err(|e| format!("清单编码无效: {}", e))
}

#[allow(clippy::too_many_arguments)]
fn download_file_resumable(
    app: &AppHandle,
    url: &str,
    dest_path: &Path,
    expected_size: u64,
    effective_proxy: Option<&str>,
    file_index: usize,
    total_files: usize,
    file_path_label: &str,
    base_overall_downloaded: u64,
    overall_total_bytes: u64,
    mirror_label: &str,
    resume: bool,
    can_switch_channel: bool,
) -> Result<(), String> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建暂存子目录失败: {}", e))?;
    }

    skip_channel_flag().store(false, Ordering::SeqCst);

    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-sS",
        "-L",
        "--fail",
        "--ssl-no-revoke",
        "--connect-timeout",
        "12",
        "--speed-limit",
        "122880",
        "--speed-time",
        "12",
        "--max-time",
        "900",
    ]);
    if resume {
        cmd.args(["-C", "-"]);
    }
    crate::support::apply_curl_proxy_args(&mut cmd, url, effective_proxy);
    cmd.arg("-o")
        .arg(dest_path)
        .args(["--url", url])
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 curl.exe 下载失败: {}", e))?;

    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_bytes = fs::metadata(dest_path).map(|m| m.len()).unwrap_or(0);
    let mut last_tick = Instant::now();
    let mut smooth_speed: u64 = 0;

    loop {
        if skip_channel_flag().swap(false, Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(SKIP_CHANNEL_ERR.to_string());
        }

        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    let mut err_buf = String::new();
                    if let Some(mut se) = child.stderr.take() {
                        let _ = se.read_to_string(&mut err_buf);
                    }
                    let err_msg = err_buf.trim();
                    return Err(if err_msg.is_empty() {
                        format!("下载失败（curl 退出码: {}）", status)
                    } else {
                        err_msg.to_string()
                    });
                }
                let final_size = fs::metadata(dest_path).map(|m| m.len()).unwrap_or(0);
                emit_progress(
                    app,
                    UpdateProgressEvent {
                        phase: "downloading".to_string(),
                        file_path: file_path_label.to_string(),
                        file_index,
                        total_files,
                        file_downloaded_bytes: final_size,
                        file_total_bytes: expected_size.max(final_size),
                        overall_downloaded_bytes: base_overall_downloaded.saturating_add(final_size),
                        overall_total_bytes,
                        speed_bps: smooth_speed,
                        can_switch_channel: false,
                        mirror_label: mirror_label.to_string(),
                        message: format!("已下载 {}", file_path_label),
                    },
                );
                return Ok(());
            }
            Ok(None) => {
                if last_emit.elapsed() >= Duration::from_millis(300) {
                    let cur = fs::metadata(dest_path).map(|m| m.len()).unwrap_or(0);
                    let elapsed = last_tick.elapsed().as_secs_f64().max(0.1);
                    let delta = cur.saturating_sub(last_bytes);
                    let inst_speed = (delta as f64 / elapsed) as u64;
                    smooth_speed = if smooth_speed == 0 {
                        inst_speed
                    } else {
                        (smooth_speed * 6 + inst_speed * 4) / 10
                    };
                    last_bytes = cur;
                    last_tick = Instant::now();

                    emit_progress(
                        app,
                        UpdateProgressEvent {
                            phase: "downloading".to_string(),
                            file_path: file_path_label.to_string(),
                            file_index,
                            total_files,
                            file_downloaded_bytes: cur,
                            file_total_bytes: expected_size,
                            overall_downloaded_bytes: base_overall_downloaded.saturating_add(cur),
                            overall_total_bytes,
                            speed_bps: smooth_speed,
                            can_switch_channel,
                            mirror_label: mirror_label.to_string(),
                            message: format!("正在通过 {} 下载 {}", mirror_label, file_path_label),
                        },
                    );
                    last_emit = Instant::now();
                }
                thread::sleep(Duration::from_millis(120));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("监控下载进程失败: {}", e));
            }
        }
    }
}

fn rename_or_copy_with_retry(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {}", e))?;
    }
    let mut last_err = String::new();
    for attempt in 0..20 {
        if dst.exists() {
            if let Err(e) = fs::remove_file(dst) {
                last_err = format!("移除旧文件失败 {}: {}", dst.display(), e);
                thread::sleep(Duration::from_millis(150));
                if attempt < 19 {
                    continue;
                }
            }
        }
        match fs::rename(src, dst) {
            Ok(()) => return Ok(()),
            Err(rename_err) => {
                match fs::copy(src, dst) {
                    Ok(_) => {
                        let _ = fs::remove_file(src);
                        return Ok(());
                    }
                    Err(copy_err) => {
                        last_err = format!(
                            "替换文件失败 {} (rename: {}, copy: {})",
                            dst.display(),
                            rename_err,
                            copy_err
                        );
                        thread::sleep(Duration::from_millis(150));
                    }
                }
            }
        }
    }
    Err(last_err)
}

fn copy_with_retry(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建备份目录失败: {}", e))?;
    }
    let mut last_err = String::new();
    for _ in 0..10 {
        match fs::copy(src, dst) {
            Ok(_) => return Ok(()),
            Err(e) => {
                last_err = format!("备份文件失败 {}: {}", src.display(), e);
                thread::sleep(Duration::from_millis(120));
            }
        }
    }
    Err(last_err)
}

fn prune_old_backups(root: &Path) {
    let dir = backup_root_dir(root);
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    let mut dirs: Vec<(String, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.is_dir() {
                Some((e.file_name().to_string_lossy().to_string(), p))
            } else {
                None
            }
        })
        .collect();
    dirs.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, stale_path) in dirs.into_iter().skip(MAX_BACKUPS) {
        let _ = fs::remove_dir_all(stale_path);
    }
}

fn restore_files_from_backup(root: &Path, backup: &BackupRecord) -> Vec<String> {
    let mut warnings = Vec::new();
    let backup_base = backup_root_dir(root).join(&backup.backup_id);

    for entry in &backup.files {
        let Ok(clean_rel) = validate_update_path(
            if entry.path.to_ascii_lowercase().starts_with("sidecar/") {
                "sidecar"
            } else {
                "runtime"
            },
            &entry.path,
        ) else {
            warnings.push(format!("跳过非法回滚路径: {}", entry.path));
            continue;
        };
        let target = rel_to_path(root, &clean_rel);
        if entry.existed {
            if let Some(ref b_rel) = entry.backup_rel {
                let bak_file = rel_to_path(&backup_base, b_rel);
                if bak_file.is_file() {
                    if let Err(e) = copy_with_retry(&bak_file, &target) {
                        warnings.push(format!("还原 {} 失败: {}", clean_rel, e));
                    }
                } else {
                    warnings.push(format!("缺失备份文件: {}", bak_file.display()));
                }
            }
        } else if target.exists() {
            if let Err(e) = fs::remove_file(&target) {
                warnings.push(format!("移除新增文件 {} 失败: {}", clean_rel, e));
            }
        }
    }

    warnings
}

fn validate_and_collect_manifest_files(
    manifest: &UpdateManifest,
) -> Result<Vec<(String, String, String, Vec<String>, u64, String)>, String> {
    let mut items = Vec::new();
    let mut seen_paths = HashSet::new();

    for (layer_name, layer_opt) in [
        ("sidecar", manifest.layers.sidecar.as_ref()),
        ("runtime", manifest.layers.runtime.as_ref()),
    ] {
        let Some(layer) = layer_opt else {
            continue;
        };
        for f in &layer.files {
            let clean_path = validate_update_path(layer_name, &f.path)?;
            let clean_hash = normalize_sha256(&f.sha256)?;
            let clean_url = validate_download_url(&f.url)?;
            let mut clean_fallbacks = Vec::new();
            for fb in &f.fallback_urls {
                if let Ok(valid_fb) = validate_download_url(fb) {
                    clean_fallbacks.push(valid_fb);
                }
            }
            let key = clean_path.to_ascii_lowercase();
            if !seen_paths.insert(key) {
                return Err(format!("清单中存在重复文件路径: {}", clean_path));
            }
            items.push((
                layer_name.to_string(),
                clean_path,
                clean_url,
                clean_fallbacks,
                f.size,
                clean_hash,
            ));
        }
    }
    Ok(items)
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn get_updater_state(root_dir: String) -> UpdaterStateResponse {
    let root = PathBuf::from(root_dir.trim());
    build_state_response(&root)
}

#[tauri::command]
pub async fn check_for_updates(
    app: AppHandle,
    root_dir: String,
    config: UpdateConfig,
) -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }

        let effective_proxy = crate::support::resolve_effective_proxy(config.proxy_url.as_deref());
        let candidates = build_candidate_urls_smart(
            &config.manifest_url,
            &[],
            &config.mirror_prefixes,
            config.allow_direct_fallback,
            effective_proxy.is_some(),
        )?;
        let mut last_err = String::new();
        let mut manifest_text = String::new();
        let mut used_url = String::new();

        for (label, url) in candidates {
            emit_progress(
                &app,
                UpdateProgressEvent {
                    phase: "checking".to_string(),
                    file_path: "manifest.json".to_string(),
                    file_index: 0,
                    total_files: 0,
                    file_downloaded_bytes: 0,
                    file_total_bytes: 0,
                    overall_downloaded_bytes: 0,
                    overall_total_bytes: 0,
                    speed_bps: 0,
                    can_switch_channel: false,
                    mirror_label: label.clone(),
                    message: format!("正在通过 {} 拉取更新清单...", label),
                },
            );
            match fetch_url_text(&url, config.proxy_url.as_deref(), 15) {
                Ok(text) => {
                    manifest_text = text;
                    used_url = url;
                    break;
                }
                Err(e) => {
                    last_err = format!("{}: {}", label, e);
                }
            }
        }

        if manifest_text.is_empty() {
            return Err(format!("拉取更新清单失败（所有源均不可达）：{}", last_err));
        }

        let manifest: UpdateManifest = serde_json::from_str(&manifest_text)
            .map_err(|e| format!("解析 manifest.json 失败: {}", e))?;
        let entries = validate_and_collect_manifest_files(&manifest)?;

        let mut diffs = Vec::new();
        let mut unchanged_count = 0usize;
        let mut total_download_bytes = 0u64;
        let mut touches_sidecar = false;
        let mut touches_runtime = false;

        for (layer, rel_path, url, fallback_urls, size, expected_sha256) in entries {
            let local_file = rel_to_path(&root, &rel_path);
            if !local_file.is_file() {
                total_download_bytes = total_download_bytes.saturating_add(size);
                if layer == "sidecar" {
                    touches_sidecar = true;
                } else {
                    touches_runtime = true;
                }
                diffs.push(UpdateFileDiff {
                    layer,
                    path: rel_path,
                    url,
                    fallback_urls,
                    size,
                    expected_sha256,
                    local_sha256: None,
                    reason: "missing".to_string(),
                });
                continue;
            }

            let local_hash = sha256_file(&local_file)?;
            if local_hash == expected_sha256 {
                unchanged_count += 1;
            } else {
                total_download_bytes = total_download_bytes.saturating_add(size);
                if layer == "sidecar" {
                    touches_sidecar = true;
                } else {
                    touches_runtime = true;
                }
                diffs.push(UpdateFileDiff {
                    layer,
                    path: rel_path,
                    url,
                    fallback_urls,
                    size,
                    expected_sha256,
                    local_sha256: Some(local_hash),
                    reason: "hash_mismatch".to_string(),
                });
            }
        }

        let checked_at = now_unix_secs();
        let mut state = read_state(&root);
        state.last_checked_at = Some(checked_at);
        let _ = write_state(&root, &state);

        let shell_current = env!("CARGO_PKG_VERSION").to_string();
        let shell_latest = manifest.shell.as_ref().map(|s| s.version.clone());
        let shell_update_available = shell_latest
            .as_deref()
            .map(|lv| is_newer_version(lv, &shell_current))
            .unwrap_or(false);
        let shell_release_url = manifest
            .shell
            .as_ref()
            .and_then(|s| s.release_url.clone().filter(|u| !u.is_empty()).or_else(|| s.download_url.clone()));
        let shell_download_url = manifest
            .shell
            .as_ref()
            .and_then(|s| s.download_url.clone().filter(|u| !u.is_empty()));
        let shell_fallback_urls = manifest
            .shell
            .as_ref()
            .map(|s| s.fallback_urls.clone())
            .unwrap_or_default();
        let shell_sha256 = manifest
            .shell
            .as_ref()
            .and_then(|s| s.sha256.clone().filter(|h| !h.trim().is_empty()));
        let shell_size = manifest.shell.as_ref().and_then(|s| s.size);

        emit_service_log(
            &app,
            "info",
            format!(
                "[updater] 检查完成：待更新 {} 个文件（跳过 {} 个一致文件，约 {:.1} MB）",
                diffs.len(),
                unchanged_count,
                (total_download_bytes as f64) / (1024.0 * 1024.0)
            ),
        );

        Ok(UpdateCheckResult {
            checked_at,
            used_url,
            shell_current,
            shell_latest,
            shell_update_available,
            shell_release_url,
            shell_download_url,
            shell_fallback_urls,
            shell_sha256,
            shell_size,
            sidecar_current: state.applied_sidecar_version,
            sidecar_latest: manifest.layers.sidecar.as_ref().map(|l| l.version.clone()),
            runtime_current: state.applied_runtime_version,
            runtime_latest: manifest.layers.runtime.as_ref().map(|l| l.version.clone()),
            release_notes: manifest.release_notes.clone(),
            diffs,
            unchanged_count,
            total_download_bytes,
            touches_sidecar,
            touches_runtime,
            manifest,
        })
    })
    .await
    .map_err(|e| format!("检查更新任务异常: {}", e))?
}

#[tauri::command]
pub async fn stage_updates(
    app: AppHandle,
    root_dir: String,
    config: UpdateConfig,
    manifest: UpdateManifest,
) -> Result<UpdaterStateResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }

        let entries = validate_and_collect_manifest_files(&manifest)?;
        let mut needed: Vec<(String, String, String, Vec<String>, u64, String)> = Vec::new();
        let mut total_bytes = 0u64;

        for (layer, rel_path, url, fallback_urls, size, expected_hash) in entries {
            let local_file = rel_to_path(&root, &rel_path);
            let up_to_date = if local_file.is_file() {
                sha256_file(&local_file)
                    .map(|h| h == expected_hash)
                    .unwrap_or(false)
            } else {
                false
            };
            if !up_to_date {
                total_bytes = total_bytes.saturating_add(size);
                needed.push((layer, rel_path, url, fallback_urls, size, expected_hash));
            }
        }

        if needed.is_empty() {
            return Err("本地侧车与推理后端已是最新版本，无需下载".to_string());
        }

        let effective_proxy = crate::support::resolve_effective_proxy(config.proxy_url.as_deref());
        let release_id = format!(
            "s-{}-r-{}-{}",
            manifest
                .layers
                .sidecar
                .as_ref()
                .map(|l| l.version.as_str())
                .unwrap_or("none"),
            manifest
                .layers
                .runtime
                .as_ref()
                .map(|l| l.version.as_str())
                .unwrap_or("none"),
            now_unix_secs()
        )
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");

        let stage_base = staging_root_dir(&root).join(&release_id);
        fs::create_dir_all(&stage_base).map_err(|e| format!("创建 staging 目录失败: {}", e))?;

        let total_files = needed.len();
        let mut completed_bytes = 0u64;
        let mut staged_files: Vec<StagedFileRecord> = Vec::with_capacity(total_files);
        let mut touches_sidecar = false;
        let mut touches_runtime = false;

        for (idx, (layer, rel_path, raw_url, fallback_urls, expected_size, expected_hash)) in
            needed.into_iter().enumerate()
        {
            if layer == "sidecar" {
                touches_sidecar = true;
            } else {
                touches_runtime = true;
            }

            let staged_rel = rel_path.clone();
            let staged_path = rel_to_path(&stage_base, &staged_rel);

            // Already cached & valid? Skip download.
            if staged_path.is_file() {
                if sha256_file(&staged_path)
                    .map(|h| h == expected_hash)
                    .unwrap_or(false)
                {
                    let real_size = fs::metadata(&staged_path).map(|m| m.len()).unwrap_or(expected_size);
                    completed_bytes = completed_bytes.saturating_add(real_size);
                    staged_files.push(StagedFileRecord {
                        layer,
                        path: rel_path,
                        staged_rel,
                        size: real_size,
                        sha256: expected_hash,
                    });
                    continue;
                }
            }

            let candidates = build_candidate_urls_smart(
                &raw_url,
                &fallback_urls,
                &config.mirror_prefixes,
                config.allow_direct_fallback,
                effective_proxy.is_some(),
            )?;

            let mut verified_ok = false;
            let mut last_err = String::new();
            let cand_total = candidates.len();

            for (cand_idx, (label, candidate_url)) in candidates.into_iter().enumerate() {
                let can_switch = cand_idx + 1 < cand_total;
                let existing_len = fs::metadata(&staged_path).map(|m| m.len()).unwrap_or(0);
                let mut try_resume = existing_len > 0 && (expected_size == 0 || existing_len < expected_size);
                if existing_len > 0 && !try_resume {
                    let _ = fs::remove_file(&staged_path);
                }

                let mut dl_res = download_file_resumable(
                    &app,
                    &candidate_url,
                    &staged_path,
                    expected_size,
                    effective_proxy.as_deref(),
                    idx + 1,
                    total_files,
                    &rel_path,
                    completed_bytes,
                    total_bytes,
                    &label,
                    try_resume,
                    can_switch,
                );

                // 用户主动点击「换个通道」：保留已下载进度直接切换下一个候选源
                if let Err(ref e) = dl_res {
                    if e == SKIP_CHANNEL_ERR {
                        last_err = format!("{}: 已手动切换下一通道", label);
                        emit_service_log(
                            &app,
                            "info",
                            format!("[updater] {} 手动切换下载通道（跳过 {}，保留断点续传）", rel_path, label),
                        );
                        continue;
                    }
                }

                // If resumed download failed (e.g. HTTP 416 or mirror ignores Range), retry clean once.
                if dl_res.is_err() && try_resume {
                    let _ = fs::remove_file(&staged_path);
                    try_resume = false;
                    dl_res = download_file_resumable(
                        &app,
                        &candidate_url,
                        &staged_path,
                        expected_size,
                        effective_proxy.as_deref(),
                        idx + 1,
                        total_files,
                        &rel_path,
                        completed_bytes,
                        total_bytes,
                        &label,
                        try_resume,
                        can_switch,
                    );
                }

                if let Err(e) = dl_res {
                    if e == SKIP_CHANNEL_ERR {
                        last_err = format!("{}: 已手动切换下一通道", label);
                        continue;
                    }
                    last_err = format!("{}: {}", label, e);
                    emit_service_log(
                        &app,
                        "warn",
                        format!("[updater] {} 下载失败 ({})，尝试下一镜像源...", rel_path, last_err),
                    );
                    continue;
                }

                emit_progress(
                    &app,
                    UpdateProgressEvent {
                        phase: "verifying".to_string(),
                        file_path: rel_path.clone(),
                        file_index: idx + 1,
                        total_files,
                        file_downloaded_bytes: expected_size,
                        file_total_bytes: expected_size,
                        overall_downloaded_bytes: completed_bytes.saturating_add(expected_size),
                        overall_total_bytes: total_bytes,
                        speed_bps: 0,
                        can_switch_channel: false,
                        mirror_label: label.clone(),
                        message: format!("正在校验 SHA256: {}", rel_path),
                    },
                );

                let actual_hash = sha256_file(&staged_path)?;
                if actual_hash != expected_hash {
                    let _ = fs::remove_file(&staged_path);
                    last_err = format!(
                        "{}: SHA256 校验不匹配（期望 {}…，实际 {}…）",
                        label,
                        &expected_hash[..8],
                        &actual_hash[..8]
                    );
                    emit_service_log(&app, "warn", format!("[updater] {} {}", rel_path, last_err));
                    continue;
                }

                let real_size = fs::metadata(&staged_path).map(|m| m.len()).unwrap_or(expected_size);
                if expected_size > 0 && real_size != expected_size {
                    let _ = fs::remove_file(&staged_path);
                    last_err = format!("{}: 文件大小不一致", label);
                    continue;
                }

                completed_bytes = completed_bytes.saturating_add(real_size);
                staged_files.push(StagedFileRecord {
                    layer: layer.clone(),
                    path: rel_path.clone(),
                    staged_rel,
                    size: real_size,
                    sha256: expected_hash.clone(),
                });
                verified_ok = true;
                break;
            }

            if !verified_ok {
                return Err(format!("文件 {} 下载或校验失败：{}", rel_path, last_err));
            }
        }

        let mut state = read_state(&root);
        // Clean previous stale staging dir if different
        if let Some(old_pending) = state.pending_update.take() {
            if old_pending.release_id != release_id {
                let _ = fs::remove_dir_all(staging_root_dir(&root).join(old_pending.release_id));
            }
        }

        state.pending_update = Some(StagedUpdate {
            release_id,
            staged_at: now_unix_secs(),
            sidecar_version: manifest.layers.sidecar.as_ref().map(|l| l.version.clone()),
            runtime_version: manifest.layers.runtime.as_ref().map(|l| l.version.clone()),
            release_notes: manifest.release_notes,
            touches_sidecar,
            touches_runtime,
            files: staged_files,
        });
        write_state(&root, &state)?;

        emit_progress(
            &app,
            UpdateProgressEvent {
                phase: "ready".to_string(),
                file_path: String::new(),
                file_index: total_files,
                total_files,
                file_downloaded_bytes: 0,
                file_total_bytes: 0,
                overall_downloaded_bytes: completed_bytes,
                overall_total_bytes: total_bytes.max(completed_bytes),
                speed_bps: 0,
                can_switch_channel: false,
                mirror_label: String::new(),
                message: "更新包已下载至暂存区并通过 SHA256 校验，等待应用".to_string(),
            },
        );
        emit_service_log(
            &app,
            "info",
            format!("[updater] 暂存完成：共 {} 个文件已通过 SHA256 校验，可随时应用", total_files),
        );

        Ok(build_state_response(&root))
    })
    .await
    .map_err(|e| format!("下载暂存任务异常: {}", e))?
}

#[tauri::command]
pub async fn apply_staged_update(
    app: AppHandle,
    root_dir: String,
    lan_mode: bool,
) -> Result<ApplyUpdateResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }

        let mut state = read_state(&root);
        let pending = state
            .pending_update
            .clone()
            .ok_or_else(|| "当前没有已暂存的更新包".to_string())?;

        let stage_base = staging_root_dir(&root).join(&pending.release_id);
        if !stage_base.is_dir() {
            return Err("暂存目录不存在，请重新检查并下载更新".to_string());
        }

        // Defense-in-depth: re-verify every path and SHA256 BEFORE stopping any process.
        for f in &pending.files {
            validate_update_path(&f.layer, &f.path)?;
            let clean_hash = normalize_sha256(&f.sha256)?;
            let src = rel_to_path(&stage_base, &f.staged_rel);
            if !src.is_file() {
                return Err(format!("暂存文件缺失: {}", f.path));
            }
            let actual = sha256_file(&src)?;
            if actual != clean_hash {
                return Err(format!("暂存文件 SHA256 校验失败: {}", f.path));
            }
        }

        let status_before = probe_service_status();
        let was_backend_running = status_before.backend_running;
        let was_sidecar_running = status_before.sidecar_running;
        let touches_sidecar = pending.touches_sidecar;
        let touches_runtime = pending.touches_runtime;

        emit_progress(
            &app,
            UpdateProgressEvent {
                phase: "applying".to_string(),
                file_path: String::new(),
                file_index: 0,
                total_files: pending.files.len(),
                file_downloaded_bytes: 0,
                file_total_bytes: 0,
                overall_downloaded_bytes: 0,
                overall_total_bytes: 0,
                speed_bps: 0,
                can_switch_channel: false,
                mirror_label: String::new(),
                message: if touches_runtime {
                    "正在停止服务并备份旧文件（L3 推理后端有变更）...".to_string()
                } else {
                    "正在热更新侧车网关（保留 :7870 语音后端不重载模型）...".to_string()
                },
            },
        );

        // Stop ONLY the required processes!
        // L2-only updates preserve audiocpp_server.exe (:7870) so the 7GB model stays loaded.
        if touches_runtime {
            if was_sidecar_running {
                stop_managed_sidecar();
            }
            if was_backend_running {
                stop_managed_backend();
            }
            thread::sleep(Duration::from_millis(600));
        } else if touches_sidecar && was_sidecar_running {
            stop_managed_sidecar();
            thread::sleep(Duration::from_millis(500));
        }

        // Create timestamped .bak backup snapshot
        let backup_id = format!("bak-{}", now_unix_secs());
        let backup_base = backup_root_dir(&root).join(&backup_id);
        fs::create_dir_all(&backup_base).map_err(|e| format!("创建备份目录失败: {}", e))?;

        let mut backup_files: Vec<BackupFileRecord> = Vec::with_capacity(pending.files.len());
        for f in &pending.files {
            let target = rel_to_path(&root, &f.path);
            if target.is_file() {
                let backup_rel = format!("{}.bak", f.path);
                let bak_dest = rel_to_path(&backup_base, &backup_rel);
                if let Err(e) = copy_with_retry(&target, &bak_dest) {
                    // Restart services that were stopped before returning error
                    if touches_runtime && was_backend_running {
                        let _ = spawn_and_wait_backend(&app, &root);
                    }
                    if (touches_sidecar || touches_runtime) && was_sidecar_running {
                        let _ = spawn_and_wait_sidecar(&app, &root, lan_mode);
                    }
                    return Err(format!("创建 .bak 备份失败，已中止更新：{}", e));
                }
                let prev_hash = sha256_file(&bak_dest).ok();
                backup_files.push(BackupFileRecord {
                    path: f.path.clone(),
                    existed: true,
                    backup_rel: Some(backup_rel),
                    prev_sha256: prev_hash,
                });
            } else {
                backup_files.push(BackupFileRecord {
                    path: f.path.clone(),
                    existed: false,
                    backup_rel: None,
                    prev_sha256: None,
                });
            }
        }

        let backup_record = BackupRecord {
            backup_id: backup_id.clone(),
            created_at: now_unix_secs(),
            prev_sidecar_version: state.applied_sidecar_version.clone(),
            prev_runtime_version: state.applied_runtime_version.clone(),
            touches_sidecar,
            touches_runtime,
            files: backup_files,
        };

        // Swap staged files into destination
        let mut swapped_count = 0usize;
        let mut swap_err: Option<String> = None;
        for f in &pending.files {
            let src = rel_to_path(&stage_base, &f.staged_rel);
            let dst = rel_to_path(&root, &f.path);
            if let Err(e) = rename_or_copy_with_retry(&src, &dst) {
                swap_err = Some(e);
                break;
            }
            swapped_count += 1;
        }

        if let Some(err_msg) = swap_err {
            emit_service_log(
                &app,
                "error",
                format!("[updater] 替换文件失败（已应用 {}/{}），开始自动回滚: {}", swapped_count, pending.files.len(), err_msg),
            );
            let partial_backup = BackupRecord {
                files: backup_record.files[..swapped_count].to_vec(),
                ..backup_record.clone()
            };
            let _ = restore_files_from_backup(&root, &partial_backup);
            if touches_runtime && was_backend_running {
                let _ = spawn_and_wait_backend(&app, &root);
            }
            if (touches_sidecar || touches_runtime) && was_sidecar_running {
                let _ = spawn_and_wait_sidecar(&app, &root, lan_mode);
            }
            return Ok(ApplyUpdateResult {
                success: false,
                rolled_back: true,
                message: format!("替换文件失败，已自动回滚至 .bak 备份：{}", err_msg),
                touches_sidecar,
                touches_runtime,
                state: build_state_response(&root),
            });
        }

        // Restart services that were running & verify /health
        let mut health_err: Option<String> = None;
        if touches_runtime && was_backend_running {
            if let Err(e) = spawn_and_wait_backend(&app, &root) {
                health_err = Some(format!("推理后端启动失败: {}", e));
            }
        }
        if health_err.is_none() && (touches_sidecar || touches_runtime) && was_sidecar_running {
            if let Err(e) = spawn_and_wait_sidecar(&app, &root, lan_mode) {
                health_err = Some(format!("侧车网关启动失败: {}", e));
            }
        }

        if let Some(err_msg) = health_err {
            emit_progress(
                &app,
                UpdateProgressEvent {
                    phase: "rolling_back".to_string(),
                    file_path: String::new(),
                    file_index: 0,
                    total_files: backup_record.files.len(),
                    file_downloaded_bytes: 0,
                    file_total_bytes: 0,
                    overall_downloaded_bytes: 0,
                    overall_total_bytes: 0,
                    speed_bps: 0,
                    can_switch_channel: false,
                    mirror_label: String::new(),
                    message: "健康检查未通过，正在自动回滚至 .bak 备份...".to_string(),
                },
            );
            emit_service_log(
                &app,
                "error",
                format!("[updater] 新版本健康检查失败，自动回滚至 {}: {}", backup_id, err_msg),
            );
            if touches_sidecar || touches_runtime {
                stop_managed_sidecar();
            }
            if touches_runtime {
                stop_managed_backend();
            }
            thread::sleep(Duration::from_millis(500));
            let warnings = restore_files_from_backup(&root, &backup_record);
            if touches_runtime && was_backend_running {
                let _ = spawn_and_wait_backend(&app, &root);
            }
            if (touches_sidecar || touches_runtime) && was_sidecar_running {
                let _ = spawn_and_wait_sidecar(&app, &root, lan_mode);
            }
            let extra = if warnings.is_empty() {
                String::new()
            } else {
                format!("（部分警告：{}）", warnings.join("；"))
            };
            return Ok(ApplyUpdateResult {
                success: false,
                rolled_back: true,
                message: format!("新版本健康检查未通过，已自动回滚至旧版本：{}{}", err_msg, extra),
                touches_sidecar,
                touches_runtime,
                state: build_state_response(&root),
            });
        }

        // Update persisted state and clean staging directory
        if touches_sidecar {
            if let Some(v) = pending.sidecar_version.clone() {
                state.applied_sidecar_version = Some(v);
            }
        }
        if touches_runtime {
            if let Some(v) = pending.runtime_version.clone() {
                state.applied_runtime_version = Some(v);
            }
        }
        state.pending_update = None;
        state.last_backup = Some(backup_record);
        write_state(&root, &state)?;

        let _ = fs::remove_dir_all(&stage_base);
        prune_old_backups(&root);

        let success_msg = if touches_sidecar && !touches_runtime {
            format!("侧车热更新完成（共 {} 个文件），:7870 语音后端全程保持在线", pending.files.len())
        } else {
            format!("分层更新完成（共 {} 个文件），备份快照已保存为 {}", pending.files.len(), backup_id)
        };
        emit_service_log(&app, "info", format!("[updater] {}", success_msg));
        emit_progress(
            &app,
            UpdateProgressEvent {
                phase: "done".to_string(),
                file_path: String::new(),
                file_index: pending.files.len(),
                total_files: pending.files.len(),
                file_downloaded_bytes: 0,
                file_total_bytes: 0,
                overall_downloaded_bytes: 0,
                overall_total_bytes: 0,
                speed_bps: 0,
                can_switch_channel: false,
                mirror_label: String::new(),
                message: success_msg.clone(),
            },
        );

        Ok(ApplyUpdateResult {
            success: true,
            rolled_back: false,
            message: success_msg,
            touches_sidecar,
            touches_runtime,
            state: build_state_response(&root),
        })
    })
    .await
    .map_err(|e| format!("应用更新任务异常: {}", e))?
}

#[tauri::command]
pub async fn rollback_last_update(
    app: AppHandle,
    root_dir: String,
    lan_mode: bool,
) -> Result<ApplyUpdateResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }

        let mut state = read_state(&root);
        let backup = state
            .last_backup
            .clone()
            .ok_or_else(|| "当前没有可用的 .bak 备份快照".to_string())?;

        let status_before = probe_service_status();
        let was_backend_running = status_before.backend_running;
        let was_sidecar_running = status_before.sidecar_running;

        emit_service_log(
            &app,
            "warn",
            format!("[updater] 正在手动回滚至备份快照 {}...", backup.backup_id),
        );

        if backup.touches_runtime {
            if was_sidecar_running {
                stop_managed_sidecar();
            }
            if was_backend_running {
                stop_managed_backend();
            }
            thread::sleep(Duration::from_millis(600));
        } else if backup.touches_sidecar && was_sidecar_running {
            stop_managed_sidecar();
            thread::sleep(Duration::from_millis(500));
        }

        let warnings = restore_files_from_backup(&root, &backup);

        if backup.touches_runtime && was_backend_running {
            spawn_and_wait_backend(&app, &root)?;
        }
        if (backup.touches_sidecar || backup.touches_runtime) && was_sidecar_running {
            spawn_and_wait_sidecar(&app, &root, lan_mode)?;
        }

        state.applied_sidecar_version = backup.prev_sidecar_version.clone();
        state.applied_runtime_version = backup.prev_runtime_version.clone();
        write_state(&root, &state)?;

        let msg = if warnings.is_empty() {
            format!("已从 {} 回滚 {} 个文件并恢复服务", backup.backup_id, backup.files.len())
        } else {
            format!("回滚完成，但存在警告：{}", warnings.join("；"))
        };
        emit_service_log(&app, "info", format!("[updater] {}", msg));

        Ok(ApplyUpdateResult {
            success: warnings.is_empty(),
            rolled_back: true,
            message: msg,
            touches_sidecar: backup.touches_sidecar,
            touches_runtime: backup.touches_runtime,
            state: build_state_response(&root),
        })
    })
    .await
    .map_err(|e| format!("回滚任务异常: {}", e))?
}

#[tauri::command]
pub fn clear_update_cache(root_dir: String) -> Result<UpdaterStateResponse, String> {
    let root = PathBuf::from(root_dir.trim());
    let staging = staging_root_dir(&root);
    if staging.is_dir() {
        fs::remove_dir_all(&staging).map_err(|e| format!("清理暂存目录失败: {}", e))?;
    }
    let mut state = read_state(&root);
    state.pending_update = None;
    write_state(&root, &state)?;
    Ok(build_state_response(&root))
}

#[tauri::command]
pub fn skip_current_update_channel() -> Result<bool, String> {
    skip_channel_flag().store(true, Ordering::SeqCst);
    Ok(true)
}

#[tauri::command]
pub async fn upgrade_shell_exe(
    app: AppHandle,
    config: UpdateConfig,
    download_url: String,
    fallback_urls: Option<Vec<String>>,
    expected_sha256: Option<String>,
    expected_size: Option<u64>,
    target_version: Option<String>,
) -> Result<String, String> {
    let app_for_task = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let current_exe = std::env::current_exe()
            .map_err(|e| format!("无法获取当前程序路径: {}", e))?;
        let exe_ext = current_exe
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        if !exe_ext.eq_ignore_ascii_case("exe") {
            return Err("当前运行环境不是 Windows 可执行文件，无法执行自替换升级".to_string());
        }
        let exe_dir = current_exe
            .parent()
            .ok_or_else(|| "无法定位程序所在目录".to_string())?;

        let effective_proxy = crate::support::resolve_effective_proxy(config.proxy_url.as_deref());
        let fb_list = fallback_urls.unwrap_or_default();
        let candidates = build_candidate_urls_smart(
            &download_url,
            &fb_list,
            &config.mirror_prefixes,
            config.allow_direct_fallback,
            effective_proxy.is_some(),
        )?;
        let ver_label = target_version
            .as_deref()
            .map(|s| s.trim().trim_start_matches('v'))
            .filter(|s| !s.is_empty())
            .unwrap_or("新版")
            .to_string();

        let ts = now_unix_secs();
        let new_exe_path = exe_dir.join(format!(".moondock-upgrade-{}.exe.new", ts));
        let _ = fs::remove_file(&new_exe_path);

        let est_size = expected_size.unwrap_or(0);
        emit_progress(
            &app_for_task,
            UpdateProgressEvent {
                phase: "downloading".to_string(),
                file_path: "MoonDock.exe".to_string(),
                file_index: 1,
                total_files: 1,
                file_downloaded_bytes: 0,
                file_total_bytes: est_size,
                overall_downloaded_bytes: 0,
                overall_total_bytes: est_size,
                speed_bps: 0,
                can_switch_channel: candidates.len() > 1,
                mirror_label: String::new(),
                message: format!("正在下载 MoonDock v{} 主程序...", ver_label),
            },
        );

        let mut downloaded_ok = false;
        let mut used_mirror = String::new();
        let mut last_err = String::new();
        let cand_total = candidates.len();
        for (cand_idx, (mirror_label, cand_url)) in candidates.iter().enumerate() {
            let can_switch = cand_idx + 1 < cand_total;
            let existing_len = fs::metadata(&new_exe_path).map(|m| m.len()).unwrap_or(0);
            let mut try_resume = existing_len > 0 && (est_size == 0 || existing_len < est_size);
            if existing_len > 0 && !try_resume {
                let _ = fs::remove_file(&new_exe_path);
            }
            emit_service_log(
                &app_for_task,
                "info",
                format!(
                    "[updater] 开始下载 L1 主程序 MoonDock v{}（{}）...",
                    ver_label, mirror_label
                ),
            );
            let mut dl_res = download_file_resumable(
                &app_for_task,
                cand_url,
                &new_exe_path,
                est_size,
                effective_proxy.as_deref(),
                1,
                1,
                "MoonDock.exe",
                0,
                est_size,
                mirror_label,
                try_resume,
                can_switch,
            );
            if let Err(ref e) = dl_res {
                if e == SKIP_CHANNEL_ERR {
                    last_err = format!("{} 已手动切换下一通道", mirror_label);
                    emit_service_log(
                        &app_for_task,
                        "info",
                        format!("[updater] 主程序下载手动切换下一通道（跳过 {}，保留断点续传）", mirror_label),
                    );
                    continue;
                }
            }
            if dl_res.is_err() && try_resume {
                let _ = fs::remove_file(&new_exe_path);
                try_resume = false;
                dl_res = download_file_resumable(
                    &app_for_task,
                    cand_url,
                    &new_exe_path,
                    est_size,
                    effective_proxy.as_deref(),
                    1,
                    1,
                    "MoonDock.exe",
                    0,
                    est_size,
                    mirror_label,
                    try_resume,
                    can_switch,
                );
            }
            match dl_res {
                Ok(()) => {
                    downloaded_ok = true;
                    used_mirror = mirror_label.clone();
                    break;
                }
                Err(e) => {
                    if e == SKIP_CHANNEL_ERR {
                        last_err = format!("{} 已手动切换下一通道", mirror_label);
                        continue;
                    }
                    last_err = format!("{} 失败: {}", mirror_label, e);
                    emit_service_log(
                        &app_for_task,
                        "warn",
                        format!("[updater] 主程序下载源 {} 失败，切换下一源: {}", mirror_label, e),
                    );
                }
            }
        }

        if !downloaded_ok {
            let _ = fs::remove_file(&new_exe_path);
            return Err(format!("下载新版 MoonDock.exe 失败：{}", last_err));
        }

        emit_progress(
            &app_for_task,
            UpdateProgressEvent {
                phase: "verifying".to_string(),
                file_path: "MoonDock.exe".to_string(),
                file_index: 1,
                total_files: 1,
                file_downloaded_bytes: est_size,
                file_total_bytes: est_size,
                overall_downloaded_bytes: est_size,
                overall_total_bytes: est_size,
                speed_bps: 0,
                can_switch_channel: false,
                mirror_label: used_mirror.clone(),
                message: "正在校验新主程序完整性...".to_string(),
            },
        );

        let actual_size = fs::metadata(&new_exe_path).map(|m| m.len()).unwrap_or(0);
        if actual_size < 512 * 1024 {
            let _ = fs::remove_file(&new_exe_path);
            return Err(format!(
                "下载的主程序体积异常（仅 {} 字节），已中止覆盖以保护原程序",
                actual_size
            ));
        }
        let mut magic = [0u8; 2];
        let mut f = File::open(&new_exe_path).map_err(|e| format!("读取下载文件失败: {}", e))?;
        f.read_exact(&mut magic)
            .map_err(|e| format!("校验可执行文件头失败: {}", e))?;
        drop(f);
        if &magic != b"MZ" {
            let _ = fs::remove_file(&new_exe_path);
            return Err("下载文件不是有效的 Windows 可执行文件（可能命中了镜像错误页），已取消替换".to_string());
        }

        if let Some(ref exp_raw) = expected_sha256 {
            let exp = exp_raw.trim().to_ascii_lowercase();
            if exp.len() == 64 {
                let actual_hash = sha256_file(&new_exe_path)?;
                if actual_hash != exp {
                    let _ = fs::remove_file(&new_exe_path);
                    return Err(format!(
                        "SHA-256 校验未通过（期望 {}，实际 {}），已自动丢弃",
                        &exp[..12],
                        &actual_hash[..12]
                    ));
                }
            }
        }

        emit_progress(
            &app_for_task,
            UpdateProgressEvent {
                phase: "applying".to_string(),
                file_path: "MoonDock.exe".to_string(),
                file_index: 1,
                total_files: 1,
                file_downloaded_bytes: actual_size,
                file_total_bytes: actual_size,
                overall_downloaded_bytes: actual_size,
                overall_total_bytes: actual_size,
                speed_bps: 0,
                can_switch_channel: false,
                mirror_label: used_mirror.clone(),
                message: format!("校验通过，正在替换并重启 MoonDock v{}...", ver_label),
            },
        );

        stop_managed_sidecar();
        stop_managed_backend();

        let pid = std::process::id();
        let script_path = std::env::temp_dir().join(format!("moondock-self-update-{}.ps1", ts));
        let target_ps = current_exe.to_string_lossy().replace('\'', "''");
        let new_ps = new_exe_path.to_string_lossy().replace('\'', "''");
        let target_dir = current_exe
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| exe_dir.to_string_lossy().to_string());
        let target_dir_ps = target_dir.replace('\'', "''");
        let backup_ps = format!("{}.old", target_ps);
        let self_ps = script_path.to_string_lossy().replace('\'', "''");

        let ps_script = format!(
            "\u{FEFF}$ErrorActionPreference = 'SilentlyContinue'\r\n\
             $target = '{target}'\r\n\
             $targetDir = '{target_dir}'\r\n\
             $newExe = '{new_exe}'\r\n\
             $bakExe = '{bak_exe}'\r\n\
             $self   = '{self_script}'\r\n\
             for ($i = 0; $i -lt 100; $i++) {{\r\n\
               if (-not (Get-Process -Id {pid} -ErrorAction SilentlyContinue)) {{ break }}\r\n\
               Start-Sleep -Milliseconds 200\r\n\
             }}\r\n\
             Start-Sleep -Milliseconds 350\r\n\
             $replaced = $false\r\n\
             for ($try = 0; $try -lt 20; $try++) {{\r\n\
               try {{\r\n\
                 if (Test-Path -LiteralPath $bakExe) {{ Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }}\r\n\
                 if (Test-Path -LiteralPath $target) {{ Move-Item -LiteralPath $target -Destination $bakExe -Force -ErrorAction Stop }}\r\n\
                 Move-Item -LiteralPath $newExe -Destination $target -Force -ErrorAction Stop\r\n\
                 $replaced = $true\r\n\
                 break\r\n\
               }} catch {{\r\n\
                 if (-not (Test-Path -LiteralPath $target) -and (Test-Path -LiteralPath $bakExe)) {{\r\n\
                   Move-Item -LiteralPath $bakExe -Destination $target -Force -ErrorAction SilentlyContinue\r\n\
                 }}\r\n\
                 Start-Sleep -Milliseconds 300\r\n\
               }}\r\n\
             }}\r\n\
             if ($replaced) {{\r\n\
               if (Test-Path -LiteralPath $bakExe) {{ Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }}\r\n\
               if ($targetDir -and (Test-Path -LiteralPath $targetDir)) {{\r\n\
                 Start-Process -FilePath $target -WorkingDirectory $targetDir\r\n\
               }} else {{\r\n\
                 Start-Process -FilePath $target\r\n\
               }}\r\n\
             }}\r\n\
             Remove-Item -LiteralPath $self -Force -ErrorAction SilentlyContinue\r\n",
            target = target_ps,
            target_dir = target_dir_ps,
            new_exe = new_ps,
            bak_exe = backup_ps,
            self_script = self_ps,
            pid = pid
        );

        fs::write(&script_path, ps_script)
            .map_err(|e| format!("写出自更新脚本失败: {}", e))?;

        let mut helper = Command::new("powershell.exe");
        helper
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
            ])
            .arg(&script_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            helper.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
        }
        helper
            .spawn()
            .map_err(|e| format!("启动自替换进程失败: {}", e))?;

        let app_exit = app_for_task.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(450));
            crate::request_clean_exit(&app_exit);
        });

        Ok(format!(
            "已通过「{}」下载并校验 MoonDock v{}，正在自动覆盖并重启...",
            used_mirror, ver_label
        ))
    })
    .await
    .map_err(|e| format!("主程序自更新任务异常: {}", e))?
}

// ============================================================================
// Portable Relocation Guard (小白防呆：双击新 EXE 自动识别并一键覆盖已有目录)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct LastInstallRecord {
    install_dir: String,
    updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortableRelocationInfo {
    pub should_prompt: bool,
    pub current_exe_dir: String,
    pub suggested_target_dir: String,
    pub candidates: Vec<String>,
    pub reason: String,
}

fn last_install_record_path() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(|base| PathBuf::from(base).join("MoonDock").join("last_install.json"))
}

fn is_dev_target_path(dir: &Path) -> bool {
    let norm = dir.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
    norm.contains("\\src-tauri\\target\\debug") || norm.contains("\\src-tauri\\target\\release")
}

fn is_valid_install_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let has_backend = dir
        .join("backend")
        .join("runtime")
        .join("audiocpp_server.exe")
        .is_file();
    let has_sidecar = dir.join("sidecar").join("moonvoice-sidecar.exe").is_file();
    has_backend || has_sidecar
}

pub(crate) fn record_last_install_dir(dir: &Path) {
    if is_dev_target_path(dir) || !is_valid_install_dir(dir) {
        return;
    }
    let Some(rec_path) = last_install_record_path() else {
        return;
    };
    if let Some(parent) = rec_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let rec = LastInstallRecord {
        install_dir: dir.to_string_lossy().to_string(),
        updated_at: now_unix_secs(),
    };
    if let Ok(json) = serde_json::to_string_pretty(&rec) {
        let _ = fs::write(rec_path, format!("{}\n", json));
    }
}

fn read_last_install_dir() -> Option<PathBuf> {
    let rec_path = last_install_record_path()?;
    let txt = fs::read_to_string(rec_path).ok()?;
    let rec = serde_json::from_str::<LastInstallRecord>(&txt).ok()?;
    let trimmed = rec.install_dir.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

fn same_path_ci(a: &Path, b: &Path) -> bool {
    let na = a
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    let nb = b
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    !na.is_empty() && na == nb
}

#[tauri::command]
pub async fn check_portable_relocation(
    saved_root: Option<String>,
) -> Result<PortableRelocationInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current_exe = match std::env::current_exe() {
            Ok(p) => p,
            Err(_) => {
                return Ok(PortableRelocationInfo {
                    should_prompt: false,
                    current_exe_dir: String::new(),
                    suggested_target_dir: String::new(),
                    candidates: Vec::new(),
                    reason: "无法定位当前程序".to_string(),
                });
            }
        };
        let Some(exe_dir) = current_exe.parent() else {
            return Ok(PortableRelocationInfo {
                should_prompt: false,
                current_exe_dir: String::new(),
                suggested_target_dir: String::new(),
                candidates: Vec::new(),
                reason: "无父目录".to_string(),
            });
        };
        let cur_dir_str = exe_dir.to_string_lossy().to_string();

        // 开发调试目录跳过防呆拦截
        if is_dev_target_path(exe_dir) {
            return Ok(PortableRelocationInfo {
                should_prompt: false,
                current_exe_dir: cur_dir_str,
                suggested_target_dir: String::new(),
                candidates: Vec::new(),
                reason: "dev_mode".to_string(),
            });
        }

        // 如果当前目录（或其父目录）本身就是完整月坞目录，记录它并直接正常启动
        if is_valid_install_dir(exe_dir) {
            record_last_install_dir(exe_dir);
            return Ok(PortableRelocationInfo {
                should_prompt: false,
                current_exe_dir: cur_dir_str,
                suggested_target_dir: String::new(),
                candidates: Vec::new(),
                reason: "already_in_install_dir".to_string(),
            });
        }
        if let Some(parent) = exe_dir.parent() {
            if is_valid_install_dir(parent) {
                record_last_install_dir(parent);
                return Ok(PortableRelocationInfo {
                    should_prompt: false,
                    current_exe_dir: cur_dir_str,
                    suggested_target_dir: String::new(),
                    candidates: Vec::new(),
                    reason: "already_in_install_parent".to_string(),
                });
            }
        }
        // 如果当前目录已经包含本地 data/voices（说明用户正在这里全新使用），也不打扰
        if exe_dir.join("data").join("voices").is_dir() {
            return Ok(PortableRelocationInfo {
                should_prompt: false,
                current_exe_dir: cur_dir_str,
                suggested_target_dir: String::new(),
                candidates: Vec::new(),
                reason: "has_local_data".to_string(),
            });
        }

        // 收集电脑上已有的有效月坞安装目录
        let mut raw_cands: Vec<PathBuf> = Vec::new();
        if let Some(last) = read_last_install_dir() {
            raw_cands.push(last);
        }
        if let Some(saved) = saved_root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            raw_cands.push(PathBuf::from(saved));
        }
        // 扫描桌面与下载目录中已解压的 MoonDock / MoonVoice 文件夹
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let prof_path = PathBuf::from(&profile);
            for sub in ["Desktop", "Downloads"] {
                let parent_dir = prof_path.join(sub);
                if let Ok(rd) = fs::read_dir(&parent_dir) {
                    for entry in rd.flatten() {
                        let p = entry.path();
                        if p.is_dir() {
                            let name_l = entry
                                .file_name()
                                .to_string_lossy()
                                .to_ascii_lowercase();
                            if name_l.contains("moondock") || name_l.contains("moonvoice") {
                                raw_cands.push(p);
                            }
                        }
                    }
                }
            }
            raw_cands.push(prof_path.join("MoonVoice"));
            raw_cands.push(prof_path.join("MoonDock"));
        }
        for fixed in [r"E:\C\MoonVoice", r"D:\MoonVoice", r"C:\MoonVoice", r"D:\MoonDock"] {
            raw_cands.push(PathBuf::from(fixed));
        }

        let mut valid: Vec<String> = Vec::new();
        for cand in raw_cands {
            if same_path_ci(&cand, exe_dir) || is_dev_target_path(&cand) {
                continue;
            }
            if !is_valid_install_dir(&cand) {
                continue;
            }
            let s = cand.to_string_lossy().to_string();
            if !valid.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
                valid.push(s);
            }
        }

        let suggested = valid.first().cloned().unwrap_or_default();
        let should_prompt = !suggested.is_empty();
        Ok(PortableRelocationInfo {
            should_prompt,
            current_exe_dir: cur_dir_str,
            suggested_target_dir: suggested,
            candidates: valid,
            reason: if should_prompt {
                "found_existing_install".to_string()
            } else {
                "fresh_install".to_string()
            },
        })
    })
    .await
    .map_err(|e| format!("检测已有安装目录异常: {}", e))?
}

#[tauri::command]
pub async fn pick_existing_install_dir() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '选择你原有的月坞（MoonDock / MoonVoice）整合包目录'
$dlg.ShowNewFolderButton = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $dlg.SelectedPath
}
"#;
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-STA", "-Command", script]);
        configure_hidden_command(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("打开目录选择器失败: {}", e))?;
        let selected = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if selected.is_empty() {
            Ok(None)
        } else {
            Ok(Some(selected))
        }
    })
    .await
    .map_err(|e| format!("选择安装目录异常: {}", e))?
}

#[tauri::command]
pub async fn relocate_and_upgrade_existing(
    app: AppHandle,
    target_dir: String,
) -> Result<String, String> {
    let app_for_task = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = target_dir.trim();
        if trimmed.is_empty() {
            return Err("请先选择目标月坞目录".to_string());
        }
        let target_path = PathBuf::from(trimmed);
        if !target_path.is_dir() {
            return Err(format!("目标目录不存在: {}", trimmed));
        }

        let current_exe = std::env::current_exe()
            .map_err(|e| format!("无法获取当前程序路径: {}", e))?;
        let exe_ext = current_exe
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        if !exe_ext.eq_ignore_ascii_case("exe") {
            return Err("当前运行环境不是 Windows 可执行文件".to_string());
        }
        if let Some(cur_dir) = current_exe.parent() {
            if same_path_ci(cur_dir, &target_path) {
                return Err("当前程序已经在目标目录中，无需搬家".to_string());
            }
        }

        // 停止托管中的侧车与语音推理后端，释放文件锁
        stop_managed_sidecar();
        stop_managed_backend();

        let target_exe = target_path.join("MoonDock.exe");
        let ts = now_unix_secs();
        let pid = std::process::id();
        let script_path = std::env::temp_dir().join(format!("moondock-relocate-{}.ps1", ts));

        let src_ps = current_exe.to_string_lossy().replace('\'', "''");
        let dst_ps = target_exe.to_string_lossy().replace('\'', "''");
        let dst_dir_ps = target_path.to_string_lossy().replace('\'', "''");
        let bak_ps = format!("{}.old", dst_ps);
        let self_ps = script_path.to_string_lossy().replace('\'', "''");

        // 预先写入 last_install.json
        record_last_install_dir(&target_path);

        let ps_script = format!(
            "\u{FEFF}$ErrorActionPreference = 'SilentlyContinue'\r\n\
             $srcExe = '{src}'\r\n\
             $dstExe = '{dst}'\r\n\
             $dstDir = '{dst_dir}'\r\n\
             $bakExe = '{bak}'\r\n\
             $self   = '{self_script}'\r\n\
             for ($i = 0; $i -lt 80; $i++) {{\r\n\
               if (-not (Get-Process -Id {pid} -ErrorAction SilentlyContinue)) {{ break }}\r\n\
               Start-Sleep -Milliseconds 150\r\n\
             }}\r\n\
             Get-CimInstance Win32_Process -Filter \"Name='MoonDock.exe' OR Name='moondock.exe'\" | ForEach-Object {{\r\n\
               if ($_.ExecutablePath -and $_.ExecutablePath.Equals($dstExe, [System.StringComparison]::OrdinalIgnoreCase)) {{\r\n\
                 Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue\r\n\
               }}\r\n\
             }}\r\n\
             Start-Sleep -Milliseconds 350\r\n\
             $copied = $false\r\n\
             for ($try = 0; $try -lt 20; $try++) {{\r\n\
               try {{\r\n\
                 if (Test-Path -LiteralPath $bakExe) {{ Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }}\r\n\
                 if (Test-Path -LiteralPath $dstExe) {{ Move-Item -LiteralPath $dstExe -Destination $bakExe -Force -ErrorAction Stop }}\r\n\
                 Copy-Item -LiteralPath $srcExe -Destination $dstExe -Force -ErrorAction Stop\r\n\
                 $copied = $true\r\n\
                 break\r\n\
               }} catch {{\r\n\
                 if (-not (Test-Path -LiteralPath $dstExe) -and (Test-Path -LiteralPath $bakExe)) {{\r\n\
                   Move-Item -LiteralPath $bakExe -Destination $dstExe -Force -ErrorAction SilentlyContinue\r\n\
                 }}\r\n\
                 Start-Sleep -Milliseconds 300\r\n\
               }}\r\n\
             }}\r\n\
             if ($copied) {{\r\n\
               if (Test-Path -LiteralPath $bakExe) {{ Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }}\r\n\
               Start-Process -FilePath $dstExe -WorkingDirectory $dstDir\r\n\
             }}\r\n\
             Remove-Item -LiteralPath $self -Force -ErrorAction SilentlyContinue\r\n",
            src = src_ps,
            dst = dst_ps,
            dst_dir = dst_dir_ps,
            bak = bak_ps,
            self_script = self_ps,
            pid = pid
        );

        fs::write(&script_path, ps_script)
            .map_err(|e| format!("写出搬家升级脚本失败: {}", e))?;

        let mut helper = Command::new("powershell.exe");
        helper
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
            ])
            .arg(&script_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            helper.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
        }
        helper
            .spawn()
            .map_err(|e| format!("启动自动覆盖脚本失败: {}", e))?;

        let app_exit = app_for_task.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(450));
            crate::request_clean_exit(&app_exit);
        });

        Ok(format!(
            "正在自动替换 {} 内的 MoonDock.exe 并重启，原有数据完全保留...",
            trimmed
        ))
    })
    .await
    .map_err(|e| format!("覆盖已有目录任务异常: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_nist_vectors() {
        let h1 = Sha256::new();
        assert_eq!(
            h1.finalize_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );

        let mut h2 = Sha256::new();
        h2.update(b"abc");
        assert_eq!(
            h2.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );

        let mut h3 = Sha256::new();
        h3.update(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq");
        assert_eq!(
            h3.finalize_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn path_guard_protects_user_data_and_models() {
        assert!(validate_update_path("sidecar", "sidecar/moonvoice-sidecar.exe").is_ok());
        assert!(validate_update_path("runtime", "backend/runtime/audiocpp_server.exe").is_ok());
        assert!(validate_update_path("runtime", "backend/runtime/ggml-cuda.dll").is_ok());

        // Red-line protections
        assert!(validate_update_path("sidecar", "data/voices/a.wav").is_err());
        assert!(validate_update_path("runtime", "backend/models/breeze-tts-2-q8_0.gguf").is_err());
        assert!(validate_update_path("runtime", "backend/runtime/models/x.gguf").is_err());
        assert!(validate_update_path("runtime", "backend/server.json").is_err());
        assert!(validate_update_path("sidecar", "sidecar/pjy/环境音效/rain.wav").is_err());
        assert!(validate_update_path("sidecar", "sidecar/../data/secret").is_err());
        assert!(validate_update_path("runtime", "backend/runtime/foo.bak").is_err());
        assert!(validate_update_path("sidecar", "backend/runtime/ggml.dll").is_err());
    }

    #[test]
    fn candidate_urls_prepend_mirrors_and_fallback_direct() {
        let mirrors = vec![
            "https://gh-proxy.com/".to_string(),
            "https://gh-proxy.org".to_string(),
        ];
        let raw = "https://github.com/shuoshuo1234/moondock/releases/latest/download/manifest.json";
        let list = build_candidate_urls(raw, &mirrors, true).unwrap();
        assert_eq!(list.len(), 3);
        assert_eq!(
            list[0].1,
            "https://gh-proxy.com/https://github.com/shuoshuo1234/moondock/releases/latest/download/manifest.json"
        );
        assert_eq!(
            list[1].1,
            "https://gh-proxy.org/https://github.com/shuoshuo1234/moondock/releases/latest/download/manifest.json"
        );
        assert_eq!(list[2].1, raw);
    }

    #[test]
    fn semver_comparison_works() {
        assert!(is_newer_version("0.2.0", "0.1.0"));
        assert!(is_newer_version("v1.0.1", "1.0.0"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.1.0", "0.2.0"));
    }
}
