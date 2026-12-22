use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const DEFAULT_PACKS_REPO_NAME: &str = "moondock-packs";
const MAX_REMOTE_PACK_BYTES: u64 = 512 * 1024 * 1024; // 512 MiB
const ALLOWED_PACK_EXTS: &[&str] = &[
    "wav", "mp3", "ogg", "flac", "m4a", "opus", "aac", "png", "jpg", "jpeg", "webp", "gif",
    "json", "txt", "enc",
];

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct RemotePackManifest {
    #[serde(default = "default_schema_v1")]
    pub schema_version: u32,
    pub pack_id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    pub version: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub description: String,
    pub download_url: String,
    pub sha256: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub changelog: String,
    #[serde(default)]
    pub updated_at: u64,
}

fn default_schema_v1() -> u32 {
    1
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PublishPackRequest {
    pub root_dir: String,
    pub pack_id: String,
    pub version: String,
    pub changelog: String,
    #[serde(default)]
    pub repo_name: Option<String>,
    #[serde(default)]
    pub proxy_url: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PublishPackResult {
    pub pack_id: String,
    pub version: String,
    pub repo_full_name: String,
    pub release_url: String,
    pub download_url: String,
    pub update_url: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PackUpdateCheckItem {
    pub pack_id: String,
    pub local_version: String,
    pub remote_version: Option<String>,
    pub has_update: bool,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    pub size_bytes: u64,
    pub changelog: String,
    pub error: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ApplyPackUpdateResult {
    pub pack_id: String,
    pub version: String,
    pub size_bytes: u64,
    pub message: String,
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn b64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() {
            input[i + 1] as u32
        } else {
            0
        };
        let b2 = if i + 2 < input.len() {
            input[i + 2] as u32
        } else {
            0
        };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn validate_github_public_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("更新地址为空或包含非法字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("https://github.com/")
        || lower.starts_with("https://raw.githubusercontent.com/")
        || lower.starts_with("https://objects.githubusercontent.com/");
    if !allowed {
        return Err("安全拦截：资源包更新源仅允许 GitHub 公开仓库 HTTPS 地址".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_sha256_hex(raw: &str) -> Result<String, String> {
    let clean = raw.trim().to_ascii_lowercase();
    if clean.len() != 64 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("远端清单缺少有效的 SHA-256 校验值".to_string());
    }
    Ok(clean)
}

fn parse_version_tuple(raw: &str) -> Vec<u64> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let main = trimmed.split(['-', '+']).next().unwrap_or(trimmed);
    main.split('.')
        .map(|part| {
            let digits: String = part.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<u64>().unwrap_or(0)
        })
        .collect()
}

fn is_remote_version_newer(local: &str, remote: &str) -> bool {
    let l = parse_version_tuple(local);
    let r = parse_version_tuple(remote);
    let max_len = l.len().max(r.len());
    for i in 0..max_len {
        let lv = *l.get(i).unwrap_or(&0);
        let rv = *r.get(i).unwrap_or(&0);
        if rv != lv {
            return rv > lv;
        }
    }
    false
}

fn validate_zip_entries_safe(zip_path: &Path) -> Result<usize, String> {
    let p_str = zip_path.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
         $z = [System.IO.Compression.ZipFile]::OpenRead('{}'); \
         try {{ \
           foreach ($e in $z.Entries) {{ \
             if (-not $e.FullName.EndsWith('/')) {{ Write-Output $e.FullName }} \
           }} \
         }} finally {{ $z.Dispose() }}",
        p_str
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-Command", &script]);
    configure_hidden(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| format!("安全扫描压缩包失败: {}", e))?;
    if !out.status.success() {
        return Err("无法读取压缩包内容（文件可能损坏）".to_string());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut count = 0usize;
    for raw_line in text.lines() {
        let entry = raw_line.trim().replace('\\', "/");
        if entry.is_empty() {
            continue;
        }
        if entry.starts_with('/')
            || entry.contains(':')
            || entry.split('/').any(|seg| seg == "..")
        {
            return Err(format!("安全拦截：资源包含非法路径穿越条目 ({})", entry));
        }
        let ext = Path::new(&entry)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !ALLOWED_PACK_EXTS.contains(&ext.as_str()) {
            return Err(format!(
                "安全拦截：资源包含不允许的文件类型 ({})，仅允许音频、图片与清单文本",
                entry
            ));
        }
        count += 1;
    }
    if count == 0 {
        return Err("压缩包内未包含任何有效文件".to_string());
    }
    Ok(count)
}

fn gh_headers(token: &str) -> Vec<(&'static str, String)> {
    vec![
        ("Accept", "application/vnd.github+json".to_string()),
        ("Authorization", format!("Bearer {}", token)),
        ("X-GitHub-Api-Version", "2022-11-28".to_string()),
        ("Content-Type", "application/json".to_string()),
    ]
}

fn ensure_packs_repo_exists(
    token: &str,
    owner: &str,
    repo_name: &str,
    proxy: Option<&str>,
) -> Result<String, String> {
    let headers = gh_headers(token);
    let check_url = format!("https://api.github.com/repos/{}/{}", owner, repo_name);
    let (code, val) = crate::support::curl_json("GET", &check_url, &headers, None, proxy, 20)?;
    if (200..300).contains(&code) {
        let branch = val
            .get("default_branch")
            .and_then(|v| v.as_str())
            .unwrap_or("main")
            .to_string();
        return Ok(branch);
    }
    if code != 404 {
        let msg = val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("无法访问目标仓库");
        return Err(format!("检查总仓失败 (HTTP {}): {}", code, msg));
    }

    // 不存在则自动创建标准公开总仓
    let create_body = serde_json::json!({
        "name": repo_name,
        "description": "MoonDock 资源包发布总仓（由 MoonDock 自动维护）",
        "private": false,
        "auto_init": true
    })
    .to_string();
    let (c_code, c_val) = crate::support::curl_json(
        "POST",
        "https://api.github.com/user/repos",
        &headers,
        Some(&create_body),
        proxy,
        25,
    )?;
    if !(200..300).contains(&c_code) {
        let msg = c_val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("创建仓库失败");
        return Err(format!(
            "自动创建总仓 {}/{} 失败 (HTTP {}): {}",
            owner, repo_name, c_code, msg
        ));
    }
    let branch = c_val
        .get("default_branch")
        .and_then(|v| v.as_str())
        .unwrap_or("main")
        .to_string();
    Ok(branch)
}

fn put_repo_json_file(
    token: &str,
    owner: &str,
    repo_name: &str,
    branch: &str,
    repo_path: &str,
    commit_msg: &str,
    content_str: &str,
    proxy: Option<&str>,
) -> Result<(), String> {
    let headers = gh_headers(token);
    let url = format!(
        "https://api.github.com/repos/{}/{}/contents/{}",
        owner, repo_name, repo_path
    );

    // 先查已有文件的 sha（更新文件必填）
    let mut existing_sha: Option<String> = None;
    let get_url = format!("{}?ref={}", url, branch);
    if let Ok((g_code, g_val)) =
        crate::support::curl_json("GET", &get_url, &headers, None, proxy, 15)
    {
        if (200..300).contains(&g_code) {
            existing_sha = g_val
                .get("sha")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
        }
    }

    let mut body = serde_json::json!({
        "message": commit_msg,
        "content": b64_encode(content_str.as_bytes()),
        "branch": branch,
    });
    if let Some(sha) = existing_sha {
        if let Some(obj) = body.as_object_mut() {
            obj.insert("sha".to_string(), serde_json::Value::String(sha));
        }
    }

    let (p_code, p_val) = crate::support::curl_json(
        "PUT",
        &url,
        &headers,
        Some(&body.to_string()),
        proxy,
        25,
    )?;
    if !(200..300).contains(&p_code) {
        let msg = p_val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("写入文件失败");
        return Err(format!(
            "写入总仓文件 {} 失败 (HTTP {}): {}",
            repo_path, p_code, msg
        ));
    }
    Ok(())
}

fn create_or_get_release(
    token: &str,
    owner: &str,
    repo_name: &str,
    tag_name: &str,
    release_name: &str,
    changelog: &str,
    proxy: Option<&str>,
) -> Result<(u64, String, String), String> {
    let headers = gh_headers(token);
    let by_tag_url = format!(
        "https://api.github.com/repos/{}/{}/releases/tags/{}",
        owner, repo_name, tag_name
    );
    if let Ok((code, val)) =
        crate::support::curl_json("GET", &by_tag_url, &headers, None, proxy, 15)
    {
        if (200..300).contains(&code) {
            let id = val.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            let upload_tpl = val
                .get("upload_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let html_url = val
                .get("html_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if id > 0 && !upload_tpl.is_empty() {
                return Ok((id, upload_tpl, html_url));
            }
        }
    }

    let create_url = format!(
        "https://api.github.com/repos/{}/{}/releases",
        owner, repo_name
    );
    let body = serde_json::json!({
        "tag_name": tag_name,
        "name": release_name,
        "body": if changelog.trim().is_empty() { "MoonDock 资源包发布" } else { changelog.trim() },
        "draft": false,
        "prerelease": false
    })
    .to_string();
    let (code, val) =
        crate::support::curl_json("POST", &create_url, &headers, Some(&body), proxy, 25)?;
    if !(200..300).contains(&code) {
        let msg = val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("创建 Release 失败");
        return Err(format!("创建 Release {} 失败 (HTTP {}): {}", tag_name, code, msg));
    }
    let id = val
        .get("id")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| "Release 响应缺少 id".to_string())?;
    let upload_tpl = val
        .get("upload_url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Release 响应缺少 upload_url".to_string())?
        .to_string();
    let html_url = val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Ok((id, upload_tpl, html_url))
}

fn delete_existing_asset_if_present(
    token: &str,
    owner: &str,
    repo_name: &str,
    release_id: u64,
    asset_name: &str,
    proxy: Option<&str>,
) {
    let headers = gh_headers(token);
    let list_url = format!(
        "https://api.github.com/repos/{}/{}/releases/{}/assets",
        owner, repo_name, release_id
    );
    if let Ok((code, val)) =
        crate::support::curl_json("GET", &list_url, &headers, None, proxy, 15)
    {
        if (200..300).contains(&code) {
            if let Some(arr) = val.as_array() {
                for item in arr {
                    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    let aid = item.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                    if name == asset_name && aid > 0 {
                        let del_url = format!(
                            "https://api.github.com/repos/{}/{}/releases/assets/{}",
                            owner, repo_name, aid
                        );
                        let _ =
                            crate::support::curl_json("DELETE", &del_url, &headers, None, proxy, 15);
                    }
                }
            }
        }
    }
}

fn upload_release_asset_file(
    token: &str,
    upload_url_template: &str,
    asset_name: &str,
    file_path: &Path,
    proxy: Option<&str>,
) -> Result<String, String> {
    let base_upload = upload_url_template
        .split('{')
        .next()
        .unwrap_or(upload_url_template);
    let full_url = format!("{}?name={}", base_upload, asset_name);

    let effective_proxy = crate::support::resolve_effective_proxy(proxy);
    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-sS",
        "-X",
        "POST",
        "--ssl-no-revoke",
        "--connect-timeout",
        "20",
        "--max-time",
        "600",
        "-A",
        "MoonDock/0.1",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "X-GitHub-Api-Version: 2022-11-28",
        "-H",
        "Content-Type: application/octet-stream",
        "-H",
        &format!("Authorization: Bearer {}", token),
        "--data-binary",
        &format!("@{}", file_path.display()),
    ]);
    if let Some(ref p) = effective_proxy {
        cmd.args(["-x", p]);
    }
    cmd.arg(&full_url);
    configure_hidden(&mut cmd);

    let out = cmd
        .output()
        .map_err(|e| format!("上传附件进程启动失败: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("上传 .mvpack 到 GitHub Release 失败: {}", err));
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("解析 Release 附件响应失败: {}", e))?;
    if let Some(dl) = val.get("browser_download_url").and_then(|v| v.as_str()) {
        return Ok(dl.to_string());
    }
    let msg = val
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("未返回下载地址");
    Err(format!("上传 Release 附件失败: {}", msg))
}

fn create_zip_from_dir(src_dir: &Path, out_zip: &Path) -> Result<(), String> {
    if out_zip.is_file() {
        let _ = fs::remove_file(out_zip);
    }
    let src_ps = src_dir.to_string_lossy().replace('\'', "''");
    let dst_ps = out_zip.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
         [System.IO.Compression.ZipFile]::CreateFromDirectory('{}', '{}')",
        src_ps, dst_ps
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-Command", &script]);
    configure_hidden(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| format!("打包资源包失败: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("打包 .mvpack 失败: {}", err));
    }
    Ok(())
}

fn extract_zip_clean(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    if dest_dir.exists() {
        fs::remove_dir_all(dest_dir).map_err(|e| format!("清理临时目录失败: {}", e))?;
    }
    fs::create_dir_all(dest_dir).map_err(|e| format!("创建临时目录失败: {}", e))?;
    let src = zip_path.to_string_lossy().replace('\'', "''");
    let dst = dest_dir.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
         [System.IO.Compression.ZipFile]::ExtractToDirectory('{}', '{}')",
        src, dst
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-Command", &script]);
    configure_hidden(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| format!("解压资源包失败: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("解压资源包失败: {}", err));
    }
    Ok(())
}

fn fetch_remote_pack_manifest(
    update_url: &str,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
    proxy_url: Option<&str>,
) -> Result<RemotePackManifest, String> {
    let valid_url = validate_github_public_url(update_url)?;
    let candidates =
        crate::support::build_public_candidates(&valid_url, mirror_prefixes, allow_direct_fallback)?;
    let mut last_err = String::new();

    for (label, cand_url) in candidates {
        let bust_url = if cand_url.contains('?') {
            format!("{}&t={}", cand_url, now_secs())
        } else {
            format!("{}?t={}", cand_url, now_secs())
        };
        let headers = [("Cache-Control", "no-cache".to_string())];
        match crate::support::curl_request_bytes("GET", &bust_url, &headers, None, proxy_url, 18) {
            Ok((code, bytes)) if (200..300).contains(&code) => {
                match serde_json::from_slice::<RemotePackManifest>(&bytes) {
                    Ok(m) => {
                        validate_github_public_url(&m.download_url)?;
                        validate_sha256_hex(&m.sha256)?;
                        if m.pack_id.trim().is_empty() || m.version.trim().is_empty() {
                            return Err("远端清单缺少 pack_id 或 version 字段".to_string());
                        }
                        return Ok(m);
                    }
                    Err(e) => last_err = format!("{}: 清单 JSON 解析失败 ({})", label, e),
                }
            }
            Ok((code, _)) => last_err = format!("{}: HTTP {}", label, code),
            Err(e) => last_err = format!("{}: {}", label, e),
        }
    }
    Err(format!("拉取更新清单失败：{}", last_err))
}

fn download_file_with_mirrors(
    raw_url: &str,
    dest_file: &Path,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
    proxy_url: Option<&str>,
) -> Result<u64, String> {
    let valid_url = validate_github_public_url(raw_url)?;
    let candidates =
        crate::support::build_public_candidates(&valid_url, mirror_prefixes, allow_direct_fallback)?;
    let effective_proxy = crate::support::resolve_effective_proxy(proxy_url);
    let mut errors: Vec<String> = Vec::new();

    for (label, cand_url) in candidates {
        let _ = fs::remove_file(dest_file);
        let mut cmd = Command::new("curl.exe");
        cmd.args([
            "-sS",
            "-L",
            "--fail",
            "--max-redirs",
            "8",
            "--connect-timeout",
            "20",
            "--max-time",
            "600",
            "--ssl-no-revoke",
            "-A",
            "MoonDock/0.1",
            "-o",
        ]);
        cmd.arg(dest_file);
        if let Some(ref p) = effective_proxy {
            cmd.args(["-x", p]);
        }
        cmd.arg(&cand_url);
        configure_hidden(&mut cmd);

        match cmd.output() {
            Ok(out) if out.status.success() => {
                let sz = fs::metadata(dest_file).map(|m| m.len()).unwrap_or(0);
                if sz == 0 || sz > MAX_REMOTE_PACK_BYTES {
                    let _ = fs::remove_file(dest_file);
                    errors.push(format!("{}: 下载文件体积异常 ({} 字节)", label, sz));
                    continue;
                }
                return Ok(sz);
            }
            Ok(out) => {
                let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
                errors.push(format!("{}: {}", label, msg));
            }
            Err(e) => errors.push(format!("{}: {}", label, e)),
        }
    }

    Err(format!("下载资源包失败：{}", errors.join("；")))
}

#[tauri::command]
pub async fn publish_pack_to_github(
    req: PublishPackRequest,
) -> Result<PublishPackResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let pack_id = req.pack_id.trim().to_string();
        if pack_id.is_empty()
            || pack_id.contains("..")
            || pack_id.contains('/')
            || pack_id.contains('\\')
        {
            return Err("无效的资源包 ID".to_string());
        }
        let version = if req.version.trim().is_empty() {
            "v1.0.0".to_string()
        } else {
            req.version.trim().to_string()
        };
        let repo_name = req
            .repo_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_PACKS_REPO_NAME)
            .to_string();

        let pack_dir = PathBuf::from(req.root_dir.trim())
            .join("data")
            .join("packs")
            .join(&pack_id);
        if !pack_dir.is_dir() {
            return Err(format!("未找到本地资源包目录: {}", pack_id));
        }

        let manifest_path = pack_dir.join("manifest.json");
        let manifest_raw = fs::read_to_string(&manifest_path)
            .map_err(|e| format!("读取本地 manifest.json 失败: {}", e))?;
        let mut manifest_val: serde_json::Value = serde_json::from_str(&manifest_raw)
            .map_err(|e| format!("解析本地 manifest.json 失败: {}", e))?;

        let visibility = manifest_val
            .get("visibility")
            .and_then(|v| v.as_str())
            .unwrap_or("public");
        if visibility.eq_ignore_ascii_case("hidden") {
            return Err("隐藏扩展包不允许发布到公开 GitHub 仓库".to_string());
        }

        let proxy = req.proxy_url.as_deref();
        let (token, user) = crate::support::get_valid_github_token(proxy)?;
        let owner = user.login.clone();

        // 1. 确保作者账号下存在单一总仓 moondock-packs
        let branch = ensure_packs_repo_exists(&token, &owner, &repo_name, proxy)?;

        // 2. 写入 update_url 与最新 version 到本地 manifest.json（这样导出的包自带更新源）
        let manifest_repo_path = format!("packs/{}/pack-manifest.json", pack_id);
        let update_url = format!(
            "https://raw.githubusercontent.com/{}/{}/{}/{}",
            owner, repo_name, branch, manifest_repo_path
        );
        if let Some(obj) = manifest_val.as_object_mut() {
            obj.insert("version".to_string(), serde_json::Value::String(version.clone()));
            obj.insert(
                "update_url".to_string(),
                serde_json::Value::String(update_url.clone()),
            );
            if obj
                .get("author")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().is_empty())
                .unwrap_or(true)
            {
                obj.insert("author".to_string(), serde_json::Value::String(owner.clone()));
            }
        }
        let updated_manifest_txt = serde_json::to_string_pretty(&manifest_val)
            .map_err(|e| format!("序列化 manifest.json 失败: {}", e))?;
        fs::write(&manifest_path, format!("{}\n", updated_manifest_txt))
            .map_err(|e| format!("写回本地 manifest.json 失败: {}", e))?;

        let pack_name = manifest_val
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&pack_id)
            .to_string();
        let pack_author = manifest_val
            .get("author")
            .and_then(|v| v.as_str())
            .unwrap_or(&owner)
            .to_string();
        let pack_category = manifest_val
            .get("category")
            .and_then(|v| v.as_str())
            .unwrap_or("mixed")
            .to_string();
        let pack_desc = manifest_val
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        // 3. 打包成 .mvpack 并计算 SHA-256 + 体积 + 安全扫描
        let safe_ver = version.replace(
            |c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-',
            "",
        );
        let asset_name = format!("{}-{}.mvpack", pack_id, safe_ver);
        let tmp_zip = std::env::temp_dir().join(format!("moondock-pub-{}-{}", now_secs(), asset_name));
        create_zip_from_dir(&pack_dir, &tmp_zip)?;
        validate_zip_entries_safe(&tmp_zip)?;
        let sha256 = crate::updater::sha256_file(&tmp_zip)?;
        let size_bytes = fs::metadata(&tmp_zip).map(|m| m.len()).unwrap_or(0);
        if size_bytes > MAX_REMOTE_PACK_BYTES {
            let _ = fs::remove_file(&tmp_zip);
            return Err("资源包体积超过 512 MB 发布上限".to_string());
        }

        // 4. 创建/复用 Release 并上传 .mvpack 附件
        let tag_name = format!("{}-{}", pack_id, safe_ver);
        let release_title = format!("{} {}", pack_name, version);
        let (release_id, upload_tpl, release_url) = create_or_get_release(
            &token,
            &owner,
            &repo_name,
            &tag_name,
            &release_title,
            &req.changelog,
            proxy,
        )?;
        delete_existing_asset_if_present(&token, &owner, &repo_name, release_id, &asset_name, proxy);
        let upload_res = upload_release_asset_file(&token, &upload_tpl, &asset_name, &tmp_zip, proxy);
        let _ = fs::remove_file(&tmp_zip);
        let download_url = upload_res?;

        // 5. 写入 packs/<pack_id>/pack-manifest.json 到总仓
        let remote_manifest = RemotePackManifest {
            schema_version: 1,
            pack_id: pack_id.clone(),
            name: pack_name.clone(),
            author: pack_author.clone(),
            version: version.clone(),
            category: pack_category.clone(),
            description: pack_desc.clone(),
            download_url: download_url.clone(),
            sha256: sha256.clone(),
            size_bytes,
            changelog: req.changelog.trim().to_string(),
            updated_at: now_secs(),
        };
        let remote_manifest_txt = serde_json::to_string_pretty(&remote_manifest)
            .map_err(|e| format!("序列化远端清单失败: {}", e))?;
        put_repo_json_file(
            &token,
            &owner,
            &repo_name,
            &branch,
            &manifest_repo_path,
            &format!("chore(pack): publish {} {}", pack_id, version),
            &format!("{}\n", remote_manifest_txt),
            proxy,
        )?;

        // 6. 更新总仓根目录 packs-index.json 汇总索引
        let index_url = format!(
            "https://api.github.com/repos/{}/{}/contents/packs-index.json?ref={}",
            owner, repo_name, branch
        );
        let mut index_entries: Vec<serde_json::Value> = Vec::new();
        if let Ok((code, val)) =
            crate::support::curl_json("GET", &index_url, &gh_headers(&token), None, proxy, 15)
        {
            if (200..300).contains(&code) {
                if let Some(b64_raw) = val.get("content").and_then(|v| v.as_str()) {
                    // 解码已有 packs-index.json
                    let clean: String = b64_raw.chars().filter(|c| !c.is_whitespace()).collect();
                    if let Ok(bytes) = base64_decode_simple(&clean) {
                        if let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            if let Some(arr) = parsed.get("packs").and_then(|v| v.as_array()) {
                                index_entries = arr.clone();
                            }
                        }
                    }
                }
            }
        }
        index_entries.retain(|item| {
            item.get("pack_id").and_then(|v| v.as_str()) != Some(pack_id.as_str())
        });
        index_entries.push(serde_json::json!({
            "pack_id": pack_id,
            "name": pack_name,
            "author": pack_author,
            "version": version,
            "category": pack_category,
            "description": pack_desc,
            "size_bytes": size_bytes,
            "update_url": update_url,
            "updated_at": now_secs(),
        }));
        let index_doc = serde_json::json!({
            "schema_version": 1,
            "owner": owner,
            "repo": repo_name,
            "updated_at": now_secs(),
            "packs": index_entries,
        });
        let index_txt = serde_json::to_string_pretty(&index_doc)
            .map_err(|e| format!("序列化 packs-index.json 失败: {}", e))?;
        let _ = put_repo_json_file(
            &token,
            &owner,
            &repo_name,
            &branch,
            "packs-index.json",
            &format!("chore(index): update {} {}", pack_id, version),
            &format!("{}\n", index_txt),
            proxy,
        );

        Ok(PublishPackResult {
            pack_id,
            version,
            repo_full_name: format!("{}/{}", owner, repo_name),
            release_url,
            download_url,
            update_url,
            sha256,
            size_bytes,
        })
    })
    .await
    .map_err(|e| format!("发布任务执行失败: {}", e))?
}

fn base64_decode_simple(input: &str) -> Result<Vec<u8>, String> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return Err("invalid base64".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0]).ok_or("bad b64")?;
        let b = val(chunk[1]).ok_or("bad b64")?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or("bad b64")?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or("bad b64")?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn check_pack_updates(
    root_dir: String,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<Vec<PackUpdateCheckItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p_root = PathBuf::from(root_dir.trim()).join("data").join("packs");
        let mut results = Vec::new();
        let Ok(rd) = fs::read_dir(&p_root) else {
            return Ok(results);
        };

        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(pack_id) = path.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) else {
                continue;
            };
            if pack_id.starts_with('.') {
                continue;
            }
            let manifest_path = path.join("manifest.json");
            let Ok(txt) = fs::read_to_string(&manifest_path) else {
                continue;
            };
            let Ok(val) = serde_json::from_str::<serde_json::Value>(&txt) else {
                continue;
            };
            let update_url = val
                .get("update_url")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let Some(u_url) = update_url else {
                continue;
            };
            let local_version = val
                .get("version")
                .and_then(|v| v.as_str())
                .unwrap_or("v1.0.0")
                .to_string();

            match fetch_remote_pack_manifest(
                &u_url,
                &mirror_prefixes,
                allow_direct_fallback,
                proxy_url.as_deref(),
            ) {
                Ok(remote) => {
                    if remote.pack_id != pack_id {
                        results.push(PackUpdateCheckItem {
                            pack_id,
                            local_version,
                            remote_version: Some(remote.version),
                            has_update: false,
                            download_url: None,
                            sha256: None,
                            size_bytes: 0,
                            changelog: String::new(),
                            error: Some(format!(
                                "安全拦截：远端清单 pack_id ({}) 与本地不匹配",
                                remote.pack_id
                            )),
                        });
                        continue;
                    }
                    let newer = is_remote_version_newer(&local_version, &remote.version);
                    results.push(PackUpdateCheckItem {
                        pack_id,
                        local_version,
                        remote_version: Some(remote.version),
                        has_update: newer,
                        download_url: Some(remote.download_url),
                        sha256: Some(remote.sha256),
                        size_bytes: remote.size_bytes,
                        changelog: remote.changelog,
                        error: None,
                    });
                }
                Err(err) => {
                    results.push(PackUpdateCheckItem {
                        pack_id,
                        local_version,
                        remote_version: None,
                        has_update: false,
                        download_url: None,
                        sha256: None,
                        size_bytes: 0,
                        changelog: String::new(),
                        error: Some(err),
                    });
                }
            }
        }
        Ok(results)
    })
    .await
    .map_err(|e| format!("检查资源包更新任务失败: {}", e))?
}

#[tauri::command]
pub async fn apply_pack_update(
    root_dir: String,
    pack_id: String,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<ApplyPackUpdateResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clean_id = pack_id.trim().to_string();
        if clean_id.is_empty()
            || clean_id.contains("..")
            || clean_id.contains('/')
            || clean_id.contains('\\')
        {
            return Err("无效的资源包 ID".to_string());
        }
        let pack_dir = PathBuf::from(root_dir.trim())
            .join("data")
            .join("packs")
            .join(&clean_id);
        let manifest_path = pack_dir.join("manifest.json");
        let txt = fs::read_to_string(&manifest_path)
            .map_err(|e| format!("读取本地资源包清单失败: {}", e))?;
        let val: serde_json::Value = serde_json::from_str(&txt)
            .map_err(|e| format!("解析本地资源包清单失败: {}", e))?;
        let update_url = val
            .get("update_url")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "该资源包未配置在线更新地址".to_string())?;

        // 防线 1 & 2：拉取并校验远端清单与 pack_id 匹配
        let remote = fetch_remote_pack_manifest(
            update_url,
            &mirror_prefixes,
            allow_direct_fallback,
            proxy_url.as_deref(),
        )?;
        if remote.pack_id != clean_id {
            return Err(format!(
                "安全拦截：远端清单 pack_id ({}) 与本地 ({}) 不匹配",
                remote.pack_id, clean_id
            ));
        }
        let expected_sha = validate_sha256_hex(&remote.sha256)?;

        // 防线 3：多镜像下载 + SHA-256 完整性校验
        let ts = now_secs();
        let tmp_zip = std::env::temp_dir().join(format!("moondock-upd-{}-{}.mvpack", clean_id, ts));
        let dl_size = download_file_with_mirrors(
            &remote.download_url,
            &tmp_zip,
            &mirror_prefixes,
            allow_direct_fallback,
            proxy_url.as_deref(),
        )?;
        let actual_sha = crate::updater::sha256_file(&tmp_zip)?;
        if actual_sha != expected_sha {
            let _ = fs::remove_file(&tmp_zip);
            return Err(format!(
                "安全拦截：下载文件 SHA-256 校验不通过（期望 {}，实际 {}）",
                &expected_sha[..12],
                &actual_sha[..12]
            ));
        }

        // 防线 4：解包前扫描所有压缩条目，拦截路径穿越与可执行文件
        if let Err(e) = validate_zip_entries_safe(&tmp_zip) {
            let _ = fs::remove_file(&tmp_zip);
            return Err(e);
        }

        let staging_dir = std::env::temp_dir().join(format!("moondock-upd-stage-{}-{}", clean_id, ts));
        let extract_res = extract_zip_clean(&tmp_zip, &staging_dir);
        let _ = fs::remove_file(&tmp_zip);
        extract_res?;

        // 原子替换：先备份旧目录，移动新目录就位，失败则回滚
        let backup_dir = pack_dir.with_file_name(format!(".{}.bak.{}", clean_id, ts));
        if pack_dir.exists() {
            fs::rename(&pack_dir, &backup_dir)
                .map_err(|e| format!("备份旧资源包目录失败: {}", e))?;
        }
        if let Err(e) = fs::rename(&staging_dir, &pack_dir) {
            // 跨盘符 fallback 复制
            if let Err(copy_err) = copy_dir_all(&staging_dir, &pack_dir) {
                let _ = fs::remove_dir_all(&pack_dir);
                let _ = fs::rename(&backup_dir, &pack_dir);
                let _ = fs::remove_dir_all(&staging_dir);
                return Err(format!("替换资源包失败: {} / {}", e, copy_err));
            }
            let _ = fs::remove_dir_all(&staging_dir);
        }
        let _ = fs::remove_dir_all(&backup_dir);

        Ok(ApplyPackUpdateResult {
            pack_id: clean_id,
            version: remote.version.clone(),
            size_bytes: dl_size,
            message: format!("已更新至 {}", remote.version),
        })
    })
    .await
    .map_err(|e| format!("应用更新任务失败: {}", e))?
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败: {}", e))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取目录失败: {}", e))?;
    for entry in rd.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_all(&p, &target)?;
        } else if p.is_file() {
            fs::copy(&p, &target).map_err(|e| format!("复制文件失败: {}", e))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_guard_allows_only_github_public_https() {
        assert!(validate_github_public_url("https://raw.githubusercontent.com/u/moondock-packs/main/packs/a/pack-manifest.json").is_ok());
        assert!(validate_github_public_url("https://github.com/u/moondock-packs/releases/download/a-v1/a.mvpack").is_ok());
        assert!(validate_github_public_url("http://evil.com/a.mvpack").is_err());
        assert!(validate_github_public_url("https://evil.com/a.mvpack").is_err());
    }

    #[test]
    fn semver_comparison_detects_updates() {
        assert!(is_remote_version_newer("v1.0.0", "v1.0.1"));
        assert!(is_remote_version_newer("v1.0.9", "v1.1.0"));
        assert!(!is_remote_version_newer("v1.2.0", "v1.2.0"));
        assert!(!is_remote_version_newer("v2.0.0", "v1.9.9"));
    }
}
