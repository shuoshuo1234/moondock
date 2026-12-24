use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const DEFAULT_BOOTSTRAP_MANIFEST_URL: &str =
    "https://github.com/shuoshuo1234/moondock/releases/latest/download/bootstrap-manifest.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapComponent {
    pub id: String,
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub fallback_urls: Vec<String>,
    #[serde(default)]
    pub size: u64,
    pub sha256: String,
    pub target_dir: String,
    #[serde(default)]
    pub check_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapManifest {
    #[serde(default = "default_schema_v1")]
    pub schema_version: u32,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub components: Vec<BootstrapComponent>,
}

fn default_schema_v1() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvBootstrapProgress {
    pub status: String, // "idle" | "probing" | "downloading" | "extracting" | "completed" | "cancelled" | "error"
    pub component_id: String,
    pub component_label: String,
    pub step_index: usize,
    pub step_total: usize,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_bps: u64,
    pub message: String,
}

impl Default for EnvBootstrapProgress {
    fn default() -> Self {
        Self {
            status: "idle".to_string(),
            component_id: String::new(),
            component_label: String::new(),
            step_index: 0,
            step_total: 0,
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0.0,
            speed_bps: 0,
            message: String::new(),
        }
    }
}

struct BootstrapManager {
    busy: bool,
    cancel_flag: Arc<AtomicBool>,
    active_child_pid: Option<u32>,
    last_progress: EnvBootstrapProgress,
}

impl Default for BootstrapManager {
    fn default() -> Self {
        Self {
            busy: false,
            cancel_flag: Arc::new(AtomicBool::new(false)),
            active_child_pid: None,
            last_progress: EnvBootstrapProgress::default(),
        }
    }
}

static BOOTSTRAP_MANAGER: OnceLock<Mutex<BootstrapManager>> = OnceLock::new();

fn bootstrap_manager() -> &'static Mutex<BootstrapManager> {
    BOOTSTRAP_MANAGER.get_or_init(|| Mutex::new(BootstrapManager::default()))
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn kill_pid(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_hidden(&mut cmd);
        let _ = cmd.status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = pid;
    }
}

fn emit_progress(app: &AppHandle, progress: EnvBootstrapProgress) {
    if let Ok(mut guard) = bootstrap_manager().lock() {
        guard.last_progress = progress.clone();
    }
    let _ = app.emit("env-bootstrap-progress", progress);
}

fn validate_https_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("下载地址为空或包含非法字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://127.0.0.1") {
        return Err(format!("安全拦截：仅允许 HTTPS 地址 ({})", trimmed));
    }
    Ok(trimmed.to_string())
}

fn validate_target_dir(raw: &str) -> Result<String, String> {
    let clean = raw.trim().replace('\\', "/");
    match clean.as_str() {
        "backend" | "sidecar" | "data" | "." => Ok(clean),
        other => Err(format!("安全拦截：不允许的补全目标目录 ({})", other)),
    }
}

fn component_already_present(root: &Path, comp: &BootstrapComponent) -> bool {
    let check = comp.check_file.trim().replace('\\', "/");
    if check.is_empty() || check.contains("..") {
        return false;
    }
    let p = root.join(check);
    if p.is_file() {
        return true;
    }
    if p.is_dir() {
        if let Ok(mut rd) = fs::read_dir(&p) {
            return rd.next().is_some();
        }
    }
    false
}

fn fetch_bootstrap_manifest(
    manifest_url: &str,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
    proxy_url: Option<&str>,
) -> Result<BootstrapManifest, String> {
    let valid = validate_https_url(manifest_url)?;
    let candidates =
        crate::support::build_public_candidates(&valid, mirror_prefixes, allow_direct_fallback)?;
    let mut last_err = String::new();

    for (label, cand_url) in candidates {
        let headers = [("Cache-Control", "no-cache".to_string())];
        match crate::support::curl_request_bytes("GET", &cand_url, &headers, None, proxy_url, 20) {
            Ok((code, bytes)) if (200..300).contains(&code) => {
                match serde_json::from_slice::<BootstrapManifest>(&bytes) {
                    Ok(m) if !m.components.is_empty() => return Ok(m),
                    Ok(_) => last_err = format!("{}: 清单中未包含任何基础组件", label),
                    Err(e) => last_err = format!("{}: 清单 JSON 解析失败 ({})", label, e),
                }
            }
            Ok((code, _)) => last_err = format!("{}: HTTP {}", label, code),
            Err(e) => last_err = format!("{}: {}", label, e),
        }
    }
    Err(format!(
        "拉取基础环境清单失败（请确认 GitHub Release 已上传 bootstrap-manifest.json）：{}",
        last_err
    ))
}

fn download_resumable_component(
    app: &AppHandle,
    comp: &BootstrapComponent,
    step_index: usize,
    step_total: usize,
    part_path: &Path,
    mirror_prefixes: &[String],
    allow_direct_fallback: bool,
    proxy_url: Option<&str>,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<u64, String> {
    let valid_url = validate_https_url(&comp.url)?;
    let effective_proxy = crate::support::resolve_effective_proxy(proxy_url);
    let candidates = crate::support::build_public_candidates_smart(
        &valid_url,
        &comp.fallback_urls,
        mirror_prefixes,
        allow_direct_fallback,
        effective_proxy.is_some(),
    )?;
    let mut errors: Vec<String> = Vec::new();

    for (label, cand_url) in candidates {
        if cancel_flag.load(Ordering::SeqCst) {
            return Err("__CANCELLED__".to_string());
        }

        let mut cmd = Command::new("curl.exe");
        cmd.args([
            "-sS",
            "-L",
            "--fail",
            "-C",
            "-",
            "--max-redirs",
            "10",
            "--connect-timeout",
            "15",
            "--speed-limit",
            "122880",
            "--speed-time",
            "12",
            "--ssl-no-revoke",
            "-A",
            "MoonDock/0.1",
            "-o",
        ]);
        cmd.arg(part_path);
        crate::support::apply_curl_proxy_args(&mut cmd, &cand_url, effective_proxy.as_deref());
        cmd.arg(&cand_url)
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        configure_hidden(&mut cmd);

        let mut child: Child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                errors.push(format!("{}: 启动 curl 失败 ({})", label, e));
                continue;
            }
        };
        let pid = child.id();
        if let Ok(mut guard) = bootstrap_manager().lock() {
            guard.active_child_pid = Some(pid);
        }

        let mut last_bytes = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
        let mut last_tick = Instant::now();
        let mut smooth_speed: u64 = 0;

        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                let _ = child.kill();
                kill_pid(pid);
                let _ = child.wait();
                if let Ok(mut guard) = bootstrap_manager().lock() {
                    if guard.active_child_pid == Some(pid) {
                        guard.active_child_pid = None;
                    }
                }
                return Err("__CANCELLED__".to_string());
            }

            match child.try_wait() {
                Ok(Some(status)) => {
                    if let Ok(mut guard) = bootstrap_manager().lock() {
                        if guard.active_child_pid == Some(pid) {
                            guard.active_child_pid = None;
                        }
                    }
                    if cancel_flag.load(Ordering::SeqCst) {
                        return Err("__CANCELLED__".to_string());
                    }
                    if status.success() {
                        let sz = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
                        return Ok(sz);
                    }
                    let mut err_buf = String::new();
                    if let Some(mut stderr) = child.stderr.take() {
                        use std::io::Read;
                        let _ = stderr.read_to_string(&mut err_buf);
                    }
                    let reason = err_buf
                        .trim()
                        .lines()
                        .last()
                        .unwrap_or("下载中断")
                        .to_string();
                    errors.push(format!("{}: {}", label, reason));
                    break;
                }
                Ok(None) => {
                    for _ in 0..4 {
                        if cancel_flag.load(Ordering::SeqCst) {
                            break;
                        }
                        thread::sleep(Duration::from_millis(100));
                    }
                    if cancel_flag.load(Ordering::SeqCst) {
                        continue;
                    }
                    let cur_bytes = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
                    let elapsed = last_tick.elapsed().as_secs_f64().max(0.1);
                    let delta = cur_bytes.saturating_sub(last_bytes);
                    let inst_speed = (delta as f64 / elapsed) as u64;
                    smooth_speed = if smooth_speed == 0 {
                        inst_speed
                    } else {
                        (smooth_speed * 6 + inst_speed * 4) / 10
                    };
                    last_bytes = cur_bytes;
                    last_tick = Instant::now();

                    let total = comp.size.max(cur_bytes);
                    let pct = if total > 0 {
                        ((cur_bytes as f64 / total as f64) * 100.0).clamp(0.0, 99.9)
                    } else {
                        0.0
                    };
                    if !cancel_flag.load(Ordering::SeqCst) {
                        emit_progress(
                            app,
                            EnvBootstrapProgress {
                                status: "downloading".to_string(),
                                component_id: comp.id.clone(),
                                component_label: comp.label.clone(),
                                step_index,
                                step_total,
                                downloaded_bytes: cur_bytes,
                                total_bytes: total,
                                percent: pct,
                                speed_bps: smooth_speed,
                                message: format!("正在下载 {}（{}）...", comp.label, label),
                            },
                        );
                    }
                }
                Err(e) => {
                    if let Ok(mut guard) = bootstrap_manager().lock() {
                        if guard.active_child_pid == Some(pid) {
                            guard.active_child_pid = None;
                        }
                    }
                    errors.push(format!("{}: {}", label, e));
                    break;
                }
            }
        }
    }

    Err(format!("下载 {} 失败：{}", comp.label, errors.join("；")))
}

fn extract_zip_preserving_user_data(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir).map_err(|e| format!("创建目标目录失败: {}", e))?;
    let src_ps = zip_path.to_string_lossy().replace('\'', "''");
    let dst_ps = dest_dir.to_string_lossy().replace('\'', "''");
    // 逐条安全校验并解压：拦路径穿越，绝不覆盖已有的 server.json / models / packs / portrait_library
    let script = format!(
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
         $dstRoot = [System.IO.Path]::GetFullPath('{}'); \
         $z = [System.IO.Compression.ZipFile]::OpenRead('{}'); \
         try {{ \
           foreach ($e in $z.Entries) {{ \
             $rel = $e.FullName.Replace('\\','/').TrimStart('/'); \
             if ([string]::IsNullOrWhiteSpace($rel) -or $rel.EndsWith('/')) {{ continue }} \
             if ($rel.Contains('..') -or $rel.Contains(':')) {{ throw \"非法路径穿越条目: $rel\" }} \
             $lower = $rel.ToLowerInvariant(); \
             if ($lower.StartsWith('packs/') -or $lower.StartsWith('portrait_library/') -or $lower.StartsWith('models/')) {{ continue }} \
             $outPath = [System.IO.Path]::GetFullPath((Join-Path $dstRoot $rel)); \
             if (-not $outPath.StartsWith($dstRoot, [System.StringComparison]::OrdinalIgnoreCase)) {{ throw \"路径越界: $rel\" }} \
             if ($lower -eq 'server.json' -and (Test-Path -LiteralPath $outPath)) {{ continue }} \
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
        .map_err(|e| format!("解压基础组件失败: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("解压基础组件失败: {}", err));
    }
    Ok(())
}

fn ensure_default_dirs_and_config(root: &Path) {
    let _ = fs::create_dir_all(root.join("backend").join("models").join("Breeze-TTS-2-GGUF"));
    let _ = fs::create_dir_all(root.join("data").join("packs"));
    let _ = fs::create_dir_all(root.join("data").join("portrait_library"));
    let _ = fs::create_dir_all(root.join("data").join("portraits"));

    let server_json = root.join("backend").join("server.json");
    if !server_json.is_file() {
        let default_json = serde_json::json!({
            "backend": "cuda",
            "device": 0,
            "host": "127.0.0.1",
            "idle_unload_ms": 0,
            "lazy_load": false,
            "max_loaded_models": 1,
            "models": [
                {
                    "default_request_options": {
                        "guidance_scale": 1.0,
                        "instruction": "自然清晰的普通话，正常语速。",
                        "max_tokens": 600,
                        "text_chunk_size": 120
                    },
                    "family": "breeze_tts",
                    "id": "breeze-tts-2",
                    "mode": "streaming",
                    "model_spec_override": "runtime/model_specs/breeze_tts.json",
                    "path": "models/Breeze-TTS-2-GGUF/breeze-tts-2-q8_0.gguf",
                    "session_options": {
                        "reference_cache_slots": 6
                    },
                    "task": "tts"
                }
            ],
            "port": 7870,
            "threads": 8
        });
        if let Ok(txt) = serde_json::to_string_pretty(&default_json) {
            let _ = fs::write(&server_json, format!("{}\n", txt));
        }
    }
}

#[tauri::command]
pub fn get_env_bootstrap_status() -> EnvBootstrapProgress {
    bootstrap_manager()
        .lock()
        .map(|g| g.last_progress.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn cancel_env_bootstrap(app: AppHandle) -> Result<String, String> {
    let (pid_opt, prev) = {
        let guard = bootstrap_manager()
            .lock()
            .map_err(|_| "补全状态锁异常".to_string())?;
        if !guard.busy {
            return Ok("当前没有正在进行的环境补全任务".to_string());
        }
        guard.cancel_flag.store(true, Ordering::SeqCst);
        (guard.active_child_pid, guard.last_progress.clone())
    };
    if let Some(pid) = pid_opt {
        kill_pid(pid);
    }
    emit_progress(
        &app,
        EnvBootstrapProgress {
            status: "cancelled".to_string(),
            speed_bps: 0,
            message: "已暂停补全（已保留断点，下次可续传）".to_string(),
            ..prev
        },
    );
    Ok("已暂停环境补全".to_string())
}

#[tauri::command]
pub async fn start_env_bootstrap(
    app: AppHandle,
    root_dir: String,
    manifest_url: Option<String>,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<String, String> {
    let cancel_flag = {
        let mut guard = bootstrap_manager()
            .lock()
            .map_err(|_| "补全状态锁异常".to_string())?;
        if guard.busy {
            return Err("正在补全基础环境中，请勿重复启动".to_string());
        }
        guard.busy = true;
        guard.cancel_flag = Arc::new(AtomicBool::new(false));
        guard.active_child_pid = None;
        guard.cancel_flag.clone()
    };

    let root = PathBuf::from(root_dir.trim());
    let url = manifest_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_BOOTSTRAP_MANIFEST_URL)
        .to_string();

    let app_for_task = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        fs::create_dir_all(&root).map_err(|e| format!("创建运行目录失败: {}", e))?;
        let cache_dir = root.join(".bootstrap_cache");
        fs::create_dir_all(&cache_dir).map_err(|e| format!("创建缓存目录失败: {}", e))?;

        emit_progress(
            &app_for_task,
            EnvBootstrapProgress {
                status: "probing".to_string(),
                message: "正在获取基础环境组件清单...".to_string(),
                ..Default::default()
            },
        );

        let manifest = fetch_bootstrap_manifest(
            &url,
            &mirror_prefixes,
            allow_direct_fallback,
            proxy_url.as_deref(),
        )?;

        let missing: Vec<BootstrapComponent> = manifest
            .components
            .into_iter()
            .filter(|c| !component_already_present(&root, c))
            .collect();

        if missing.is_empty() {
            ensure_default_dirs_and_config(&root);
            emit_progress(
                &app_for_task,
                EnvBootstrapProgress {
                    status: "completed".to_string(),
                    percent: 100.0,
                    message: "基础环境组件均已完整就位".to_string(),
                    ..Default::default()
                },
            );
            return Ok("基础环境组件均已完整就位".to_string());
        }

        let total_steps = missing.len();
        for (idx, comp) in missing.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Err("__CANCELLED__".to_string());
            }
            let target_rel = validate_target_dir(&comp.target_dir)?;
            let expected_sha = comp.sha256.trim().to_ascii_lowercase();
            if expected_sha.len() != 64 || !expected_sha.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(format!("组件 {} 缺少有效的 SHA-256 校验值", comp.label));
            }

            let part_path = cache_dir.join(format!("{}.zip.part", comp.id));
            let dl_bytes = download_resumable_component(
                &app_for_task,
                comp,
                idx + 1,
                total_steps,
                &part_path,
                &mirror_prefixes,
                allow_direct_fallback,
                proxy_url.as_deref(),
                &cancel_flag,
            )?;

            if cancel_flag.load(Ordering::SeqCst) {
                return Err("__CANCELLED__".to_string());
            }

            emit_progress(
                &app_for_task,
                EnvBootstrapProgress {
                    status: "extracting".to_string(),
                    component_id: comp.id.clone(),
                    component_label: comp.label.clone(),
                    step_index: idx + 1,
                    step_total: total_steps,
                    downloaded_bytes: dl_bytes,
                    total_bytes: dl_bytes,
                    percent: 100.0,
                    speed_bps: 0,
                    message: format!("正在校验并解压 {}...", comp.label),
                },
            );

            let actual_sha = crate::updater::sha256_file(&part_path)?;
            if actual_sha != expected_sha {
                let _ = fs::remove_file(&part_path);
                return Err(format!(
                    "组件 {} SHA-256 校验失败（文件可能损坏，已清理缓存请重试）",
                    comp.label
                ));
            }

            let dest = if target_rel == "." {
                root.clone()
            } else {
                root.join(&target_rel)
            };
            extract_zip_preserving_user_data(&part_path, &dest)?;
            let _ = fs::remove_file(&part_path);
        }

        ensure_default_dirs_and_config(&root);
        let _ = fs::remove_dir(&cache_dir);

        let done_msg = format!("已完成 {} 项基础环境组件补全", total_steps);
        emit_progress(
            &app_for_task,
            EnvBootstrapProgress {
                status: "completed".to_string(),
                step_index: total_steps,
                step_total: total_steps,
                percent: 100.0,
                message: done_msg.clone(),
                ..Default::default()
            },
        );
        Ok(done_msg)
    })
    .await;

    if let Ok(mut guard) = bootstrap_manager().lock() {
        guard.busy = false;
        guard.active_child_pid = None;
    }

    match result {
        Ok(Ok(msg)) => Ok(msg),
        Ok(Err(e)) if e == "__CANCELLED__" => Err("已暂停补全（断点已保留，下次可续传）".to_string()),
        Ok(Err(e)) => {
            emit_progress(
                &app,
                EnvBootstrapProgress {
                    status: "error".to_string(),
                    message: e.clone(),
                    ..Default::default()
                },
            );
            Err(e)
        }
        Err(e) => Err(format!("环境补全任务异常退出: {}", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_dir_guard_blocks_outside_paths() {
        assert!(validate_target_dir("backend").is_ok());
        assert!(validate_target_dir("sidecar").is_ok());
        assert!(validate_target_dir("data").is_ok());
        assert!(validate_target_dir("../evil").is_err());
        assert!(validate_target_dir("C:/Windows").is_err());
    }

    #[test]
    fn bootstrap_manifest_parses_components() {
        let raw = r#"{
            "schema_version": 1,
            "version": "v0.1.0",
            "components": [
                {
                    "id": "sidecar",
                    "label": "侧车网关",
                    "url": "https://github.com/shuoshuo1234/moondock/releases/download/v0.1.0/moondock-sidecar.zip",
                    "size": 1024,
                    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    "target_dir": "sidecar",
                    "check_file": "sidecar/moonvoice-sidecar.exe"
                }
            ]
        }"#;
        let parsed: BootstrapManifest = serde_json::from_str(raw).expect("parse ok");
        assert_eq!(parsed.components.len(), 1);
        assert_eq!(parsed.components[0].id, "sidecar");
    }
}
