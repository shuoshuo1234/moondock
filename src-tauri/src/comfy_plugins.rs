use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(target_os = "windows")]
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
#[cfg(target_os = "windows")]
const DETACHED_PROCESS: u32 = 0x0000_0008;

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

fn is_comfy_base_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    dir.join("custom_nodes").is_dir()
        || dir.join("models").is_dir()
        || (dir.join("main.py").is_file() && dir.join("comfy").is_dir())
}

fn resolve_comfy_base(comfy_root: &Path) -> PathBuf {
    if is_comfy_base_dir(comfy_root) {
        return comfy_root.to_path_buf();
    }
    for sub in ["ComfyUI", "comfyui"] {
        let nested = comfy_root.join(sub);
        if is_comfy_base_dir(&nested) {
            return nested;
        }
    }
    comfy_root.to_path_buf()
}

fn find_comfy_root_near(start: &Path) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let base = if start.is_file() {
        start.parent().map(|p| p.to_path_buf())
    } else {
        Some(start.to_path_buf())
    }?;
    candidates.push(base.clone());
    for sub in ["ComfyUI", "comfyui"] {
        candidates.push(base.join(sub));
    }
    if let Some(p1) = base.parent() {
        candidates.push(p1.to_path_buf());
        for sub in ["ComfyUI", "comfyui"] {
            candidates.push(p1.join(sub));
        }
        if let Some(p2) = p1.parent() {
            candidates.push(p2.to_path_buf());
            for sub in ["ComfyUI", "comfyui"] {
                candidates.push(p2.join(sub));
            }
        }
    }
    for cand in candidates {
        if is_comfy_base_dir(&cand) {
            return Some(cand);
        }
    }
    None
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
pub struct ComfyPluginScanQuery {
    pub id: String,
    pub folder_name: String,
    #[serde(default)]
    pub alt_folder_names: Vec<String>,
    #[serde(default)]
    pub required_node: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComfyPluginLocalStatus {
    pub id: String,
    pub folder_name: String,
    pub matched_folder: String,
    pub installed: bool,
    pub disk_installed: bool,
    pub node_loaded: bool,
    pub needs_restart: bool,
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
pub struct DetectComfyRootResult {
    pub found: bool,
    pub is_local: bool,
    pub comfy_root: String,
    pub custom_nodes_dir: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedLauncherInfo {
    pub launcher_path: String,
    pub display_name: String,
    pub target_path: String,
    pub working_dir: String,
    pub detected_comfy_root: String,
    #[serde(default)]
    pub icon_data_url: String,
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

fn is_non_empty_dir(dir: &Path) -> bool {
    dir.is_dir()
        && fs::read_dir(dir)
            .map(|mut rd| rd.next().is_some())
            .unwrap_or(false)
}

fn check_comfy_node_loaded(comfy_url: &str, node_name: &str) -> bool {
    let base = comfy_url.trim().trim_end_matches('/');
    let node = node_name.trim();
    if base.is_empty() || node.is_empty() {
        return false;
    }
    let url = format!("{}/object_info/{}", base, node);
    let mut cmd = Command::new("curl.exe");
    cmd.args(["-sS", "--connect-timeout", "2", "--max-time", "4", &url]);
    configure_hidden(&mut cmd);
    let Ok(out) = cmd.output() else {
        return false;
    };
    if !out.status.success() {
        return false;
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return false;
    };
    val.get(node).is_some()
}

fn read_local_status(
    custom_nodes: &Path,
    id: &str,
    folder_name: &str,
    alt_folder_names: &[String],
    comfy_url: Option<&str>,
    required_node: Option<&str>,
) -> ComfyPluginLocalStatus {
    let mut matched_folder = folder_name.to_string();
    let mut matched_dir = custom_nodes.join(folder_name);
    let mut disk_installed = is_non_empty_dir(&matched_dir);

    if !disk_installed {
        for alt in alt_folder_names {
            if let Ok(valid_alt) = validate_folder_name(alt) {
                let cand = custom_nodes.join(&valid_alt);
                if is_non_empty_dir(&cand) {
                    disk_installed = true;
                    matched_folder = valid_alt;
                    matched_dir = cand;
                    break;
                }
            }
        }
    }

    let mut installed_version = String::new();
    let mut installed_sha = String::new();
    let mut updated_at = 0u64;

    if disk_installed {
        let meta_path = matched_dir.join(".moondock-node.json");
        if let Ok(raw) = fs::read_to_string(&meta_path) {
            if let Ok(meta) = serde_json::from_str::<InstalledNodeMeta>(&raw) {
                installed_version = meta.version;
                installed_sha = meta.sha;
                updated_at = meta.updated_at;
            }
        }
        if installed_sha.is_empty() {
            installed_sha = read_git_head_sha(&matched_dir);
        }
    }

    let node_loaded = match (comfy_url, required_node) {
        (Some(url), Some(node)) if !url.trim().is_empty() && !node.trim().is_empty() => {
            check_comfy_node_loaded(url, node)
        }
        _ => false,
    };

    let installed = disk_installed || node_loaded;
    let needs_restart = disk_installed && !node_loaded && required_node.is_some() && comfy_url.is_some();

    ComfyPluginLocalStatus {
        id: id.to_string(),
        folder_name: folder_name.to_string(),
        matched_folder,
        installed,
        disk_installed,
        node_loaded,
        needs_restart,
        install_path: matched_dir.to_string_lossy().to_string(),
        installed_version,
        installed_sha,
        updated_at,
    }
}

fn parse_host_and_port(raw_url: &str) -> (String, u16) {
    let trimmed = raw_url.trim();
    let without_scheme = trimmed
        .strip_prefix("http://")
        .or_else(|| trimmed.strip_prefix("https://"))
        .unwrap_or(trimmed);
    let host_port = without_scheme.split('/').next().unwrap_or("");
    if let Some((h, p)) = host_port.rsplit_once(':') {
        let port = p.parse::<u16>().unwrap_or(8188);
        (h.trim_matches(['[', ']']).to_ascii_lowercase(), port)
    } else {
        (host_port.trim_matches(['[', ']']).to_ascii_lowercase(), 8188)
    }
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "" | "127.0.0.1" | "localhost" | "::1" | "0.0.0.0")
}

fn extract_paths_from_cmdline(cmdline: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let lower = cmdline.to_ascii_lowercase();
    if let Some(idx) = lower.find("main.py") {
        let end = idx + "main.py".len();
        let before = &cmdline[..idx];
        // 先找紧邻的引号起点
        let start = if let Some(q) = before.rfind('"') {
            q + 1
        } else if let Some(q) = before.rfind('\'') {
            q + 1
        } else {
            // 查找盘符起点如 D:\ 或 E:\
            let mut drive_pos = None;
            let bytes = before.as_bytes();
            for i in (0..bytes.len().saturating_sub(2)).rev() {
                if bytes[i].is_ascii_alphabetic()
                    && bytes[i + 1] == b':'
                    && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
                {
                    drive_pos = Some(i);
                    break;
                }
            }
            drive_pos.unwrap_or_else(|| before.rfind(' ').map(|p| p + 1).unwrap_or(0))
        };
        if start < end {
            let candidate = cmdline[start..end].trim().trim_matches('"').trim_matches('\'');
            let p = PathBuf::from(candidate);
            if let Some(parent) = p.parent() {
                found.push(parent.to_path_buf());
            }
        }
    }
    found
}

#[tauri::command]
pub async fn detect_running_comfy_root(
    comfy_url: String,
) -> Result<DetectComfyRootResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (host, port) = parse_host_and_port(&comfy_url);
        if !is_loopback_host(&host) {
            return Ok(DetectComfyRootResult {
                found: false,
                is_local: false,
                comfy_root: String::new(),
                custom_nodes_dir: String::new(),
                reason: "remote_host".to_string(),
            });
        }

        let ps_script = format!(
            "$ErrorActionPreference = 'SilentlyContinue'\r\n\
             $pids = @()\r\n\
             $conns = Get-NetTCPConnection -LocalPort {port} -State Listen\r\n\
             if ($conns) {{ $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique }}\r\n\
             if (-not $pids -or $pids.Count -eq 0) {{\r\n\
               $lines = netstat -ano -p tcp | Select-String ':{port}\\s+.*LISTENING'\r\n\
               foreach ($l in $lines) {{\r\n\
                 $parts = ($l.ToString().Trim() -split '\\s+')\r\n\
                 if ($parts.Length -ge 5) {{ $pids += [int]$parts[-1] }}\r\n\
               }}\r\n\
               $pids = $pids | Select-Object -Unique\r\n\
             }}\r\n\
             foreach ($procId in $pids) {{\r\n\
               $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$procId\"\r\n\
               if ($p) {{\r\n\
                 Write-Output ('EXE=' + ($p.ExecutablePath -replace '[\\r\\n]+', ' '))\r\n\
                 Write-Output ('CMD=' + ($p.CommandLine -replace '[\\r\\n]+', ' '))\r\n\
               }}\r\n\
             }}",
            port = port
        );

        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-Command", &ps_script]);
        configure_hidden(&mut cmd);

        let Ok(out) = cmd.output() else {
            return Ok(DetectComfyRootResult {
                found: false,
                is_local: true,
                comfy_root: String::new(),
                custom_nodes_dir: String::new(),
                reason: "probe_failed".to_string(),
            });
        };

        let stdout = String::from_utf8_lossy(&out.stdout);
        let mut candidate_roots: Vec<PathBuf> = Vec::new();
        let mut exe_paths: Vec<PathBuf> = Vec::new();

        for line in stdout.lines() {
            if let Some(rest) = line.strip_prefix("CMD=") {
                for p in extract_paths_from_cmdline(rest) {
                    candidate_roots.push(p);
                }
            } else if let Some(rest) = line.strip_prefix("EXE=") {
                let t = rest.trim();
                if !t.is_empty() {
                    exe_paths.push(PathBuf::from(t));
                }
            }
        }

        // 先尝试从命令行直接提取到的 main.py 目录
        for cand in &candidate_roots {
            if let Some(root) = find_comfy_root_near(cand) {
                let cn = resolve_custom_nodes_dir(&root);
                return Ok(DetectComfyRootResult {
                    found: true,
                    is_local: true,
                    comfy_root: root.to_string_lossy().to_string(),
                    custom_nodes_dir: cn.to_string_lossy().to_string(),
                    reason: "cmdline".to_string(),
                });
            }
        }

        // 再尝试从 python.exe 所在路径向上探测（如 python_embeded\python.exe -> 上级的 ComfyUI）
        for exe in &exe_paths {
            if let Some(root) = find_comfy_root_near(exe) {
                let cn = resolve_custom_nodes_dir(&root);
                return Ok(DetectComfyRootResult {
                    found: true,
                    is_local: true,
                    comfy_root: root.to_string_lossy().to_string(),
                    custom_nodes_dir: cn.to_string_lossy().to_string(),
                    reason: "exe_neighbor".to_string(),
                });
            }
        }

        Ok(DetectComfyRootResult {
            found: false,
            is_local: true,
            comfy_root: String::new(),
            custom_nodes_dir: String::new(),
            reason: "not_found".to_string(),
        })
    })
    .await
    .map_err(|e| format!("反查 ComfyUI 根目录异常: {}", e))?
}

fn extract_launcher_icon_data_url_sync(raw_path: &str, target_path: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        let raw_trimmed = raw_path.trim().trim_matches('"');
        let target_trimmed = target_path.trim().trim_matches('"');
        if raw_trimmed.is_empty() && target_trimmed.is_empty() {
            return String::new();
        }
        let raw_esc = raw_trimmed.replace('\'', "''");
        let target_esc = target_trimmed.replace('\'', "''");
        let script = format!(
            r#"
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$raw = '{raw}'
$target = '{target}'
$candidates = @()
if ($raw -and $raw.ToLowerInvariant().EndsWith('.lnk') -and (Test-Path -LiteralPath $raw)) {{
  try {{
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($raw)
    if ($sc.IconLocation) {{
      $iconLoc = ($sc.IconLocation -split ',')[0].Trim().Trim('"')
      if ($iconLoc -and (Test-Path -LiteralPath $iconLoc)) {{ $candidates += $iconLoc }}
    }}
    if ($sc.TargetPath -and (Test-Path -LiteralPath $sc.TargetPath)) {{ $candidates += $sc.TargetPath }}
  }} catch {{}}
}}
if ($target -and (Test-Path -LiteralPath $target)) {{ $candidates += $target }}
if ($raw -and (Test-Path -LiteralPath $raw)) {{ $candidates += $raw }}
foreach ($p in ($candidates | Select-Object -Unique)) {{
  try {{
    $ext = [System.IO.Path]::GetExtension($p).ToLowerInvariant()
    if ($ext -in @('.bat', '.cmd')) {{ continue }}
    $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($p)
    if ($ico) {{
      $bmp = $ico.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $b64 = [Convert]::ToBase64String($ms.ToArray())
      $ms.Dispose()
      $bmp.Dispose()
      $ico.Dispose()
      if ($b64) {{
        Write-Output ('data:image/png;base64,' + $b64)
        break
      }}
    }}
  }} catch {{}}
}}
"#,
            raw = raw_esc,
            target = target_esc
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-Command", &script]);
        configure_hidden(&mut cmd);
        if let Ok(out) = cmd.output() {
            let line = String::from_utf8_lossy(&out.stdout)
                .lines()
                .find(|l| l.starts_with("data:image/png;base64,"))
                .unwrap_or("")
                .trim()
                .to_string();
            return line;
        }
        String::new()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (raw_path, target_path);
        String::new()
    }
}

fn resolve_launcher_sync(raw_path: &str) -> Result<ResolvedLauncherInfo, String> {
    let trimmed = raw_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("启动器路径为空".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_file() {
        return Err(format!("未找到启动器文件: {}", trimmed));
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "lnk" | "exe" | "bat" | "cmd") {
        return Err("仅支持 .lnk 快捷方式、.exe 启动器或 .bat/.cmd 启动脚本".to_string());
    }

    let display_name = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("ComfyUI 启动器")
        .to_string();

    let mut target_path = path.to_string_lossy().to_string();
    let mut working_dir = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    if ext == "lnk" {
        let escaped = trimmed.replace('\'', "''");
        let script = format!(
            "$ws = New-Object -ComObject WScript.Shell; \
             $sc = $ws.CreateShortcut('{p}'); \
             Write-Output ('TARGET=' + $sc.TargetPath); \
             Write-Output ('WORKDIR=' + $sc.WorkingDirectory)",
            p = escaped
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-Command", &script]);
        configure_hidden(&mut cmd);
        if let Ok(out) = cmd.output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            for line in txt.lines() {
                if let Some(t) = line.strip_prefix("TARGET=") {
                    let clean = t.trim();
                    if !clean.is_empty() {
                        target_path = clean.to_string();
                    }
                } else if let Some(w) = line.strip_prefix("WORKDIR=") {
                    let clean = w.trim();
                    if !clean.is_empty() {
                        working_dir = clean.to_string();
                    }
                }
            }
        }
        if working_dir.is_empty() {
            if let Some(parent) = Path::new(&target_path).parent() {
                working_dir = parent.to_string_lossy().to_string();
            }
        }
    }

    let detected_root = find_comfy_root_near(Path::new(&target_path))
        .or_else(|| {
            if !working_dir.is_empty() {
                find_comfy_root_near(Path::new(&working_dir))
            } else {
                None
            }
        })
        .or_else(|| find_comfy_root_near(&path))
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let icon_data_url =
        extract_launcher_icon_data_url_sync(&path.to_string_lossy(), &target_path);

    Ok(ResolvedLauncherInfo {
        launcher_path: path.to_string_lossy().to_string(),
        display_name,
        target_path,
        working_dir,
        detected_comfy_root: detected_root,
        icon_data_url,
    })
}

#[tauri::command]
pub async fn get_launcher_icon(path: String) -> String {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = path.trim().trim_matches('"').to_string();
        if trimmed.is_empty() {
            return String::new();
        }
        extract_launcher_icon_data_url_sync(&trimmed, "")
    })
    .await
    .unwrap_or_default()
}

fn extract_choices_from_input_spec(spec: &serde_json::Value) -> Vec<String> {
    let Some(arr) = spec.as_array() else {
        return Vec::new();
    };
    // 经典 ComfyUI 格式: [["a.safetensors", "b.safetensors"], {...}]
    if let Some(list) = arr.first().and_then(|v| v.as_array()) {
        return list
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect();
    }
    // 新版 ComfyUI COMBO 格式: ["COMBO", {"options": ["a.safetensors", ...]}]
    if let Some(opts) = arr
        .get(1)
        .and_then(|v| v.get("options"))
        .and_then(|v| v.as_array())
    {
        return opts
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect();
    }
    Vec::new()
}

fn fetch_node_input_choices(base: &str, node: &str, field: &str) -> Vec<String> {
    let url = format!("{}/object_info/{}", base, node);
    let mut cmd = Command::new("curl.exe");
    cmd.args(["-sS", "--connect-timeout", "2", "--max-time", "4", &url]);
    configure_hidden(&mut cmd);
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return Vec::new();
    };
    val.get(node)
        .and_then(|n| n.get("input"))
        .and_then(|i| i.get("required"))
        .and_then(|r| r.get(field))
        .map(extract_choices_from_input_spec)
        .unwrap_or_default()
}

#[tauri::command]
pub async fn fetch_comfy_loras(comfy_url: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = comfy_url.trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Ok(Vec::new());
        }
        for node in ["LoraLoaderModelOnly", "LoraLoader"] {
            let list = fetch_node_input_choices(&base, node, "lora_name");
            if !list.is_empty() {
                return Ok(list);
            }
        }
        Ok(Vec::new())
    })
    .await
    .map_err(|e| format!("拉取 ComfyUI LoRA 列表失败: {}", e))?
}

#[tauri::command]
pub fn save_comfy_model_overrides(
    root_dir: String,
    overrides: std::collections::HashMap<String, String>,
) -> Result<(), String> {
    let root = PathBuf::from(root_dir.trim());
    if !root.is_dir() {
        return Ok(());
    }
    let data_dir = root.join("data");
    fs::create_dir_all(&data_dir).map_err(|e| format!("创建数据目录失败: {}", e))?;
    let target = data_dir.join("comfy_model_overrides.json");
    let mut cleaned = std::collections::BTreeMap::new();
    for (k, v) in overrides {
        let tk = k.trim().to_string();
        let tv = v.trim().to_string();
        if !tk.is_empty() && !tv.is_empty() {
            cleaned.insert(tk, tv);
        }
    }
    let text = serde_json::to_string_pretty(&cleaned)
        .map_err(|e| format!("序列化模型映射失败: {}", e))?;
    fs::write(&target, format!("{}\n", text))
        .map_err(|e| format!("写入模型映射失败: {}", e))?;
    Ok(())
}

#[tauri::command]
pub async fn fetch_comfy_model_lists(
    comfy_url: String,
) -> Result<std::collections::HashMap<String, Vec<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = comfy_url.trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Ok(std::collections::HashMap::new());
        }
        let mut map = std::collections::HashMap::new();
        for (key, node, field) in [
            ("UNETLoader.unet_name", "UNETLoader", "unet_name"),
            ("CLIPLoader.clip_name", "CLIPLoader", "clip_name"),
            ("VAELoader.vae_name", "VAELoader", "vae_name"),
            ("LoraLoaderModelOnly.lora_name", "LoraLoaderModelOnly", "lora_name"),
            ("SnapRefMoss.adapter", "SnapRefMoss", "adapter"),
        ] {
            let list = fetch_node_input_choices(&base, node, field);
            if !list.is_empty() {
                map.insert(key.to_string(), list);
            }
        }
        Ok(map)
    })
    .await
    .map_err(|e| format!("拉取 ComfyUI 模型列表失败: {}", e))?
}

#[tauri::command]
pub async fn resolve_comfy_launcher(path: String) -> Result<ResolvedLauncherInfo, String> {
    tauri::async_runtime::spawn_blocking(move || resolve_launcher_sync(&path))
        .await
        .map_err(|e| format!("解析启动器失败: {}", e))?
}

#[tauri::command]
pub async fn pick_comfy_launcher() -> Result<Option<ResolvedLauncherInfo>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择常用的 ComfyUI 启动器或桌面快捷方式'
$dlg.Filter = 'ComfyUI 启动器 (*.lnk;*.exe;*.bat;*.cmd)|*.lnk;*.exe;*.bat;*.cmd|所有文件 (*.*)|*.*'
$dlg.DereferenceLinks = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $dlg.FileName
}
"#;
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-STA", "-Command", script]);
        configure_hidden(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("打开文件选择框失败: {}", e))?;
        let selected = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if selected.is_empty() {
            return Ok(None);
        }
        resolve_launcher_sync(&selected).map(Some)
    })
    .await
    .map_err(|e| format!("选择启动器异常: {}", e))?
}

#[tauri::command]
pub async fn launch_comfy_launcher(launcher_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = launcher_path.trim().trim_matches('"');
        if trimmed.is_empty() {
            return Err("启动器路径为空".to_string());
        }
        let path = PathBuf::from(trimmed);
        if !path.is_file() {
            return Err(format!("未找到启动器文件: {}", trimmed));
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "lnk" | "exe" | "bat" | "cmd") {
            return Err("仅支持 .lnk 快捷方式、.exe 启动器或 .bat/.cmd 启动脚本".to_string());
        }

        let display_name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("ComfyUI 启动器")
            .to_string();
        let work_dir = path
            .parent()
            .filter(|p| p.is_dir())
            .map(|p| p.to_path_buf());

        // 真正的 Fire-and-Forget 脱手拉起：不等待子进程、不接管 stdio 管道、不重复提取图标
        if ext == "exe" {
            let mut cmd = Command::new(&path);
            if let Some(ref wd) = work_dir {
                cmd.current_dir(wd);
            }
            cmd.stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            #[cfg(target_os = "windows")]
            {
                cmd.creation_flags(CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS);
            }
            cmd.spawn()
                .map_err(|e| format!("启动 ComfyUI 失败: {}", e))?;
        } else {
            let mut cmd = Command::new("cmd.exe");
            cmd.arg("/C").arg("start").arg("");
            if let Some(ref wd) = work_dir {
                cmd.arg("/D").arg(wd);
            }
            cmd.arg(&path)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            #[cfg(target_os = "windows")]
            {
                cmd.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
            }
            cmd.spawn()
                .map_err(|e| format!("启动 ComfyUI 失败: {}", e))?;
        }

        Ok(format!(
            "已触发启动「{}」，ComfyUI 将在后台独立初始化",
            display_name
        ))
    })
    .await
    .map_err(|e| format!("启动 ComfyUI 任务异常: {}", e))?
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
    comfy_url: Option<String>,
    queries: Vec<ComfyPluginScanQuery>,
) -> Result<ScanComfyPluginsResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = comfy_root.trim();
        let root_path = PathBuf::from(trimmed);
        let root_valid = !trimmed.is_empty() && root_path.is_dir();
        let custom_nodes = if root_valid {
            resolve_custom_nodes_dir(&root_path)
        } else {
            PathBuf::new()
        };
        let mut statuses = Vec::new();
        for q in queries {
            if let Ok(valid_name) = validate_folder_name(&q.folder_name) {
                statuses.push(read_local_status(
                    &custom_nodes,
                    &q.id,
                    &valid_name,
                    &q.alt_folder_names,
                    comfy_url.as_deref(),
                    q.required_node.as_deref(),
                ));
            }
        }
        Ok(ScanComfyPluginsResult {
            comfy_root: trimmed.to_string(),
            root_valid,
            custom_nodes_dir: if root_valid {
                custom_nodes.to_string_lossy().to_string()
            } else {
                String::new()
            },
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
            let local = read_local_status(&custom_nodes, &spec.id, &folder, &[], None, None);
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
                            format!("已安装（最新提交 {}）", remote_short)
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
