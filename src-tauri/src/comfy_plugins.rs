use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn validate_folder_name(name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() || clean.len() > 120 {
        return Err("插件目录名无效".to_string());
    }
    if clean == "."
        || clean == ".."
        || clean.contains('/')
        || clean.contains('\\')
        || clean.contains(':')
        || clean.contains('\0')
    {
        return Err(format!("非法的插件目录名: {}", clean));
    }
    Ok(clean.to_string())
}

fn resolve_comfy_base(comfy_root: &Path) -> PathBuf {
    if comfy_root.join("custom_nodes").is_dir() || comfy_root.join("models").is_dir() {
        return comfy_root.to_path_buf();
    }
    let nested = comfy_root.join("ComfyUI");
    if nested.join("custom_nodes").is_dir() || nested.join("models").is_dir() || nested.is_dir() {
        return nested;
    }
    comfy_root.to_path_buf()
}

fn resolve_custom_nodes_dir(comfy_root: &Path) -> PathBuf {
    resolve_comfy_base(comfy_root).join("custom_nodes")
}

fn resolve_models_dir(comfy_root: &Path) -> PathBuf {
    resolve_comfy_base(comfy_root).join("models")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct InstalledNodeMeta {
    #[serde(default)]
    id: String,
    #[serde(default)]
    folder_name: String,
    #[serde(default)]
    install_type: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    sha: String,
    #[serde(default)]
    source_url: String,
    #[serde(default)]
    updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComfyPluginLocalStatus {
    pub folder_name: String,
    pub installed: bool,
    pub install_path: String,
    pub installed_version: String,
    pub installed_sha: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanComfyPluginsResult {
    pub comfy_root: String,
    pub root_valid: bool,
    pub custom_nodes_dir: String,
    pub statuses: Vec<ComfyPluginLocalStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComfyPluginSpec {
    pub id: String,
    pub name: String,
    pub folder_name: String,
    pub install_type: String, // "github" | "zip"
    #[serde(default)]
    pub github_repo: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub zip_url: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub ensure_models_subdir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComfyPluginUpdateStatus {
    pub id: String,
    pub folder_name: String,
    pub installed: bool,
    pub has_update: bool,
    pub local_ref: String,
    pub remote_ref: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComfyPluginInstallResult {
    pub id: String,
    pub folder_name: String,
    pub install_path: String,
    pub installed_version: String,
    pub installed_sha: String,
    pub used_source: String,
    pub message: String,
}

fn read_git_head_sha(dir: &Path) -> String {
    let head_path = dir.join(".git").join("HEAD");
    let Ok(head) = fs::read_to_string(&head_path) else {
        return String::new();
    };
    let trimmed = head.trim();
    if let Some(ref_path) = trimmed.strip_prefix("ref:") {
        let full = dir.join(".git").join(ref_path.trim());
        if let Ok(sha) = fs::read_to_string(full) {
            return sha.trim().to_string();
        }
    } else if trimmed.len() >= 7 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return trimmed.to_string();
    }
    String::new()
}

fn read_local_status(custom_nodes: &Path, folder_name: &str) -> ComfyPluginLocalStatus {
    let dir = custom_nodes.join(folder_name);
    let installed = dir.is_dir()
        && fs::read_dir(&dir)
            .map(|mut rd| rd.next().is_some())
            .unwrap_or(false);
    let mut installed_version = String::new();
    let mut installed_sha = String::new();
    let mut updated_at = 0u64;

    if installed {
        let meta_path = dir.join(".moondock-node.json");
        if let Ok(raw) = fs::read_to_string(&meta_path) {
            if let Ok(meta) = serde_json::from_str::<InstalledNodeMeta>(&raw) {
                installed_version = meta.version;
                installed_sha = meta.sha;
                updated_at = meta.updated_at;
            }
        }
        if installed_sha.is_empty() {
            installed_sha = read_git_head_sha(&dir);
        }
    }

    ComfyPluginLocalStatus {
        folder_name: folder_name.to_string(),
        installed,
        install_path: dir.to_string_lossy().to_string(),
        installed_version,
        installed_sha,
        updated_at,
    }
}

fn build_download_candidates(
    url: &str,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let clean = url.trim();
    if clean.is_empty() {
        return out;
    }
    let is_github = clean.starts_with("https://github.com/")
        || clean.starts_with("https://raw.githubusercontent.com/");

    if is_github {
        for raw_prefix in mirror_prefixes {
            let p = raw_prefix.trim();
            if p.is_empty() {
                continue;
            }
            let norm = if p.ends_with('/') {
                p.to_string()
            } else {
                format!("{}/", p)
            };
            let label = norm
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .trim_end_matches('/')
                .to_string();
            out.push((format!("{}{}", norm, clean), format!("镜像 {}", label)));
        }
    }
    if allow_direct_fallback || !is_github || out.is_empty() {
        out.push((clean.to_string(), "直连".to_string()));
    }
    out
}

fn fetch_github_latest_sha(
    repo: &str,
    branch: &str,
    proxy_url: Option<&str>,
) -> Result<(String, String), String> {
    let clean_repo = repo.trim().trim_matches('/');
    let branches: Vec<&str> = if !branch.trim().is_empty() {
        vec![branch.trim()]
    } else {
        vec!["main", "master"]
    };

    let mut last_err = String::new();
    for br in branches {
        let api_url = format!("https://api.github.com/repos/{}/commits/{}", clean_repo, br);
        let mut cmd = Command::new("curl.exe");
        cmd.args([
            "-fsSL",
            "--connect-timeout",
            "10",
            "--max-time",
            "20",
            "-H",
            "User-Agent: MoonDock-Updater",
            "-H",
            "Accept: application/vnd.github+json",
        ]);
        if let Some(p) = proxy_url.filter(|s| !s.trim().is_empty()) {
            cmd.args(["-x", p.trim()]);
        }
        cmd.arg(&api_url);
        configure_hidden(&mut cmd);

        match cmd.output() {
            Ok(out) if out.status.success() => {
                let text = String::from_utf8_lossy(&out.stdout);
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(sha) = v.get("sha").and_then(|s| s.as_str()) {
                        return Ok((sha.to_string(), br.to_string()));
                    }
                }
                last_err = "GitHub API 返回格式异常".to_string();
            }
            Ok(out) => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                last_err = if err.is_empty() {
                    format!("查询分支 {} 失败", br)
                } else {
                    err
                };
            }
            Err(e) => {
                last_err = format!("调用 curl 失败: {}", e);
            }
        }
    }
    Err(last_err)
}

fn download_file_with_candidates(
    candidates: &[(String, String)],
    dest_file: &Path,
    proxy_url: Option<&str>,
) -> Result<String, String> {
    let mut errors: Vec<String> = Vec::new();
    for (url, label) in candidates {
        let _ = fs::remove_file(dest_file);
        let mut cmd = Command::new("curl.exe");
        cmd.args([
            "-fSL",
            "--retry",
            "1",
            "--connect-timeout",
            "12",
            "--max-time",
            "180",
            "-H",
            "User-Agent: MoonDock-Plugin-Installer",
            "-o",
        ]);
        cmd.arg(dest_file);
        if let Some(p) = proxy_url.filter(|s| !s.trim().is_empty()) {
            cmd.args(["-x", p.trim()]);
        }
        cmd.arg(url);
        configure_hidden(&mut cmd);

        match cmd.output() {
            Ok(out) if out.status.success() => {
                let size = fs::metadata(dest_file).map(|m| m.len()).unwrap_or(0);
                if size > 100 {
                    return Ok(label.clone());
                }
                errors.push(format!("{}: 下载文件过小 ({} B)", label, size));
            }
            Ok(out) => {
                let stderr = String::from_utf8_lossy(&out.stderr);
                let line = stderr.trim().lines().last().unwrap_or("下载失败");
                errors.push(format!("{}: {}", label, line));
            }
            Err(e) => {
                errors.push(format!("{}: 启动 curl 失败 ({})", label, e));
            }
        }
    }
    Err(format!("全部源下载失败：{}", errors.join("；")))
}

fn extract_zip_safe(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir).map_err(|e| format!("创建临时解压目录失败: {}", e))?;
    let src_ps = zip_path.to_string_lossy().replace('\'', "''");
    let dst_ps = dest_dir.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
         $dstRoot = [System.IO.Path]::GetFullPath('{}'); \
         $z = [System.IO.Compression.ZipFile]::OpenRead('{}'); \
         try {{ \
           foreach ($e in $z.Entries) {{ \
             $rel = $e.FullName.Replace('\\\\','/').TrimStart('/'); \
             if ([string]::IsNullOrWhiteSpace($rel) -or $rel.EndsWith('/')) {{ continue }} \
             if ($rel.Contains('..') -or $rel.Contains(':')) {{ throw \"非法路径穿越条目: $rel\" }} \
             $outPath = [System.IO.Path]::GetFullPath((Join-Path $dstRoot $rel)); \
             if (-not $outPath.StartsWith($dstRoot, [System.StringComparison]::OrdinalIgnoreCase)) {{ throw \"路径越界: $rel\" }} \
             $parent = Split-Path -Parent $outPath; \
             if (-not (Test-Path -LiteralPath $parent)) {{ New-Item -ItemType Directory -Path $parent -Force | Out-Null }} \
             [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $outPath, $true); \
           }} \
         }} finally {{ $z.Dispose() }}",
        dst_ps, src_ps
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-Command", &script]);
    configure_hidden(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| format!("启动解压脚本失败: {}", e))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("解压插件包失败: {}", stderr));
    }
    Ok(())
}

fn find_unwrapped_plugin_root(stage_dir: &Path) -> PathBuf {
    let Ok(rd) = fs::read_dir(stage_dir) else {
        return stage_dir.to_path_buf();
    };
    let entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    if entries.len() == 1 && entries[0].is_dir() {
        return entries[0].clone();
    }
    stage_dir.to_path_buf()
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败: {}", e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("读取目录失败: {}", e))? {
        let entry = entry.map_err(|e| format!("遍历目录失败: {}", e))?;
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_recursive(&p, &target)?;
        } else {
            fs::copy(&p, &target).map_err(|e| format!("复制文件失败: {}", e))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn scan_comfy_plugins(
    comfy_root: String,
    folder_names: Vec<String>,
) -> Result<ScanComfyPluginsResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = comfy_root.trim();
        if trimmed.is_empty() {
            return Ok(ScanComfyPluginsResult {
                comfy_root: String::new(),
                root_valid: false,
                custom_nodes_dir: String::new(),
                statuses: Vec::new(),
            });
        }
        let root_path = PathBuf::from(trimmed);
        let root_valid = root_path.is_dir();
        let custom_nodes = resolve_custom_nodes_dir(&root_path);
        let mut statuses = Vec::new();
        for name in folder_names {
            if let Ok(valid_name) = validate_folder_name(&name) {
                statuses.push(read_local_status(&custom_nodes, &valid_name));
            }
        }
        Ok(ScanComfyPluginsResult {
            comfy_root: trimmed.to_string(),
            root_valid,
            custom_nodes_dir: custom_nodes.to_string_lossy().to_string(),
            statuses,
        })
    })
    .await
    .map_err(|e| format!("扫描 ComfyUI 插件异常: {}", e))?
}

#[tauri::command]
pub async fn check_comfy_plugin_updates(
    comfy_root: String,
    plugins: Vec<ComfyPluginSpec>,
    proxy_url: Option<String>,
) -> Result<Vec<ComfyPluginUpdateStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(comfy_root.trim());
        let custom_nodes = resolve_custom_nodes_dir(&root_path);
        let mut results = Vec::new();

        for spec in plugins {
            let Ok(folder) = validate_folder_name(&spec.folder_name) else {
                continue;
            };
            let local = read_local_status(&custom_nodes, &folder);
            if !local.installed {
                results.push(ComfyPluginUpdateStatus {
                    id: spec.id,
                    folder_name: folder,
                    installed: false,
                    has_update: false,
                    local_ref: String::new(),
                    remote_ref: spec.version.unwrap_or_default(),
                    message: "尚未安装".to_string(),
                });
                continue;
            }

            if spec.install_type == "github" {
                let repo = spec.github_repo.clone().unwrap_or_default();
                let branch = spec.branch.clone().unwrap_or_default();
                if repo.trim().is_empty() {
                    results.push(ComfyPluginUpdateStatus {
                        id: spec.id,
                        folder_name: folder,
                        installed: true,
                        has_update: false,
                        local_ref: local.installed_sha.chars().take(7).collect(),
                        remote_ref: String::new(),
                        message: "未配置 GitHub 仓库".to_string(),
                    });
                    continue;
                }
                match fetch_github_latest_sha(&repo, &branch, proxy_url.as_deref()) {
                    Ok((remote_sha, _)) => {
                        let local_short: String = local.installed_sha.chars().take(7).collect();
                        let remote_short: String = remote_sha.chars().take(7).collect();
                        let has_update = !local.installed_sha.is_empty()
                            && !remote_sha.eq_ignore_ascii_case(&local.installed_sha);
                        let msg = if local.installed_sha.is_empty() {
                            format!("已安装（最新提交 {}，可重装以接入版本追踪）", remote_short)
                        } else if has_update {
                            format!("发现新版本：{} → {}", local_short, remote_short)
                        } else {
                            format!("已是最新（{}）", remote_short)
                        };
                        results.push(ComfyPluginUpdateStatus {
                            id: spec.id,
                            folder_name: folder,
                            installed: true,
                            has_update,
                            local_ref: local_short,
                            remote_ref: remote_short,
                            message: msg,
                        });
                    }
                    Err(e) => {
                        results.push(ComfyPluginUpdateStatus {
                            id: spec.id,
                            folder_name: folder,
                            installed: true,
                            has_update: false,
                            local_ref: local.installed_sha.chars().take(7).collect(),
                            remote_ref: String::new(),
                            message: format!("检查更新失败：{}", e),
                        });
                    }
                }
            } else {
                let remote_ver = spec.version.unwrap_or_else(|| "0.1.0".to_string());
                let has_update = !local.installed_version.is_empty()
                    && local.installed_version.trim() != remote_ver.trim();
                let msg = if local.installed_version.is_empty() {
                    format!("已安装（封装版本 v{}）", remote_ver)
                } else if has_update {
                    format!("发现新封装版本：v{} → v{}", local.installed_version, remote_ver)
                } else {
                    format!("已是最新（v{}）", remote_ver)
                };
                results.push(ComfyPluginUpdateStatus {
                    id: spec.id,
                    folder_name: folder,
                    installed: true,
                    has_update,
                    local_ref: local.installed_version,
                    remote_ref: remote_ver,
                    message: msg,
                });
            }
        }

        Ok(results)
    })
    .await
    .map_err(|e| format!("检查 ComfyUI 插件更新异常: {}", e))?
}

#[tauri::command]
pub async fn install_comfy_plugin(
    comfy_root: String,
    spec: ComfyPluginSpec,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<ComfyPluginInstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed_root = comfy_root.trim();
        if trimmed_root.is_empty() {
            return Err("请先指定 ComfyUI 根目录".to_string());
        }
        let root_path = PathBuf::from(trimmed_root);
        if !root_path.is_dir() {
            return Err(format!("ComfyUI 目录不存在: {}", trimmed_root));
        }

        let folder = validate_folder_name(&spec.folder_name)?;
        let custom_nodes = resolve_custom_nodes_dir(&root_path);
        fs::create_dir_all(&custom_nodes)
            .map_err(|e| format!("创建 custom_nodes 目录失败: {}", e))?;

        let mut remote_sha = String::new();
        let mut download_urls: Vec<(String, String)> = Vec::new();

        if spec.install_type == "github" {
            let repo = spec
                .github_repo
                .clone()
                .ok_or_else(|| "缺少 github_repo 配置".to_string())?;
            let clean_repo = repo.trim().trim_matches('/').to_string();
            let pref_branch = spec.branch.clone().unwrap_or_default();

            let resolved_branch = match fetch_github_latest_sha(
                &clean_repo,
                &pref_branch,
                proxy_url.as_deref(),
            ) {
                Ok((sha, br)) => {
                    remote_sha = sha;
                    br
                }
                Err(_) => {
                    if !pref_branch.trim().is_empty() {
                        pref_branch.trim().to_string()
                    } else {
                        "main".to_string()
                    }
                }
            };

            let archive_primary = format!(
                "https://github.com/{}/archive/refs/heads/{}.zip",
                clean_repo, resolved_branch
            );
            download_urls.extend(build_download_candidates(
                &archive_primary,
                &mirror_prefixes,
                allow_direct_fallback,
            ));
            if pref_branch.trim().is_empty() && resolved_branch == "main" {
                let archive_master = format!(
                    "https://github.com/{}/archive/refs/heads/master.zip",
                    clean_repo
                );
                download_urls.extend(build_download_candidates(
                    &archive_master,
                    &mirror_prefixes,
                    allow_direct_fallback,
                ));
            }
        } else {
            let zip_url = spec
                .zip_url
                .clone()
                .ok_or_else(|| "缺少 zip_url 配置".to_string())?;
            download_urls.extend(build_download_candidates(
                &zip_url,
                &mirror_prefixes,
                allow_direct_fallback,
            ));
        }

        if download_urls.is_empty() {
            return Err("未找到可用的插件下载地址".to_string());
        }

        let work_dir = std::env::temp_dir().join(format!(
            "moondock-comfy-plugin-{}-{}",
            folder,
            now_unix_secs()
        ));
        let zip_file = work_dir.join("plugin.zip");
        let stage_dir = work_dir.join("stage");
        let _ = fs::remove_dir_all(&work_dir);
        fs::create_dir_all(&work_dir).map_err(|e| format!("创建临时目录失败: {}", e))?;

        let result = (|| -> Result<ComfyPluginInstallResult, String> {
            let used_source =
                download_file_with_candidates(&download_urls, &zip_file, proxy_url.as_deref())?;
            extract_zip_safe(&zip_file, &stage_dir)?;
            let extracted_root = find_unwrapped_plugin_root(&stage_dir);

            let target_dir = custom_nodes.join(&folder);
            let backup_dir = custom_nodes.join(format!(".{}.moondock-bak", folder));
            let _ = fs::remove_dir_all(&backup_dir);
            if target_dir.exists() {
                fs::rename(&target_dir, &backup_dir)
                    .map_err(|e| format!("备份旧插件目录失败（请先关闭占用文件的 ComfyUI）: {}", e))?;
            }

            if let Err(e) = copy_dir_recursive(&extracted_root, &target_dir) {
                let _ = fs::remove_dir_all(&target_dir);
                if backup_dir.exists() {
                    let _ = fs::rename(&backup_dir, &target_dir);
                }
                return Err(format!("写入插件目录失败: {}", e));
            }
            let _ = fs::remove_dir_all(&backup_dir);

            let installed_version = spec.version.clone().unwrap_or_default();
            let meta = InstalledNodeMeta {
                id: spec.id.clone(),
                folder_name: folder.clone(),
                install_type: spec.install_type.clone(),
                version: installed_version.clone(),
                sha: remote_sha.clone(),
                source_url: spec.source_url.clone().unwrap_or_default(),
                updated_at: now_unix_secs(),
            };
            if let Ok(meta_json) = serde_json::to_string_pretty(&meta) {
                let _ = fs::write(target_dir.join(".moondock-node.json"), meta_json);
            }

            if let Some(ref subdir) = spec.ensure_models_subdir {
                let clean_sub = subdir.trim();
                if !clean_sub.is_empty() && !clean_sub.contains("..") && !clean_sub.contains(':') {
                    let _ = fs::create_dir_all(resolve_models_dir(&root_path).join(clean_sub));
                }
            }

            Ok(ComfyPluginInstallResult {
                id: spec.id,
                folder_name: folder.clone(),
                install_path: target_dir.to_string_lossy().to_string(),
                installed_version,
                installed_sha: remote_sha,
                used_source: used_source.clone(),
                message: format!("已通过「{}」安装至 custom_nodes\\{}，重启 ComfyUI 后生效", used_source, folder),
            })
        })();

        let _ = fs::remove_dir_all(&work_dir);
        result
    })
    .await
    .map_err(|e| format!("安装 ComfyUI 插件异常: {}", e))?
}
