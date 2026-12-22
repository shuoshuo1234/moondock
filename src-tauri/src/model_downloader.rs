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

const MODELS_SUBDIR: &str = "Breeze-TTS-2-GGUF";
const MIN_VALID_MODEL_BYTES: u64 = 100 * 1024 * 1024; // 100 MiB 防误下 HTML 错误页

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ModelDownloadSource {
    pub id: String,
    pub label: String,
    pub url: String,
    pub region: String, // "cn" | "global" | "custom"
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct VoiceModelCatalogItem {
    pub id: String,
    pub name: String,
    pub filename: String,
    pub rel_path: String,
    pub approx_bytes: u64,
    pub vram_hint: String,
    pub summary: String,
    pub recommended: bool,
    pub installed: bool,
    pub installed_bytes: u64,
    pub partial_bytes: u64,
    pub sources: Vec<ModelDownloadSource>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ModelDownloadProgress {
    pub status: String, // "idle" | "probing" | "downloading" | "verifying" | "completed" | "cancelled" | "error"
    pub model_id: String,
    pub filename: String,
    pub source_id: String,
    pub source_label: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_bps: u64,
    pub message: String,
}

impl Default for ModelDownloadProgress {
    fn default() -> Self {
        Self {
            status: "idle".to_string(),
            model_id: String::new(),
            filename: String::new(),
            source_id: String::new(),
            source_label: String::new(),
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0.0,
            speed_bps: 0,
            message: String::new(),
        }
    }
}

struct DownloadManagerState {
    busy: bool,
    cancel_flag: Arc<AtomicBool>,
    active_child_pid: Option<u32>,
    last_progress: ModelDownloadProgress,
}

static DOWNLOAD_MANAGER: OnceLock<Mutex<DownloadManagerState>> = OnceLock::new();

fn download_manager() -> &'static Mutex<DownloadManagerState> {
    DOWNLOAD_MANAGER.get_or_init(|| {
        Mutex::new(DownloadManagerState {
            busy: false,
            cancel_flag: Arc::new(AtomicBool::new(false)),
            active_child_pid: None,
            last_progress: ModelDownloadProgress::default(),
        })
    })
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

struct PresetModelDef {
    id: &'static str,
    name: &'static str,
    filename: &'static str,
    approx_bytes: u64,
    vram_hint: &'static str,
    summary: &'static str,
    recommended: bool,
}

const PRESET_MODELS: &[PresetModelDef] = &[
    PresetModelDef {
        id: "breeze-tts-2-q8_0",
        name: "Breeze-TTS-2 Q8_0（推荐）",
        filename: "breeze-tts-2-q8_0.gguf",
        approx_bytes: 5_080_000_000,
        vram_hint: "8–12 GB 显存推荐",
        summary: "音质几乎无损，速度与效果最均衡的首选版本",
        recommended: true,
    },
    PresetModelDef {
        id: "breeze-tts-2-q4_k",
        name: "Breeze-TTS-2 Q4_K",
        filename: "breeze-tts-2-q4_k.gguf",
        approx_bytes: 4_460_000_000,
        vram_hint: "8 GB 显存稳跑",
        summary: "均衡量化版，在 8GB 显存下留出更多余量",
        recommended: false,
    },
    PresetModelDef {
        id: "breeze-tts-2-q4_0",
        name: "Breeze-TTS-2 Q4_0（轻量）",
        filename: "breeze-tts-2-q4_0.gguf",
        approx_bytes: 3_790_000_000,
        vram_hint: "6–8 GB 显存适用",
        summary: "体积最小、显存占用最低，适合入门独显",
        recommended: false,
    },
    PresetModelDef {
        id: "breeze-tts-2-bf16",
        name: "Breeze-TTS-2 BF16（原版）",
        filename: "breeze-tts-2-bf16.gguf",
        approx_bytes: 7_340_000_000,
        vram_hint: "12 GB+ 显存适用",
        summary: "完整半精度原版权重，适合高显存追求极致音色还原",
        recommended: false,
    },
];

fn build_preset_sources(filename: &str) -> Vec<ModelDownloadSource> {
    vec![
        ModelDownloadSource {
            id: "modelscope".to_string(),
            label: "魔搭 ModelScope（国内免梯首选）".to_string(),
            url: format!(
                "https://www.modelscope.cn/models/HereIsMark/audio.cpp-gguf/resolve/master/{}/{}",
                MODELS_SUBDIR, filename
            ),
            region: "cn".to_string(),
        },
        ModelDownloadSource {
            id: "hf-mirror".to_string(),
            label: "HF-Mirror（国内镜像备选）".to_string(),
            url: format!(
                "https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/main/{}/{}",
                MODELS_SUBDIR, filename
            ),
            region: "cn".to_string(),
        },
        ModelDownloadSource {
            id: "huggingface".to_string(),
            label: "Hugging Face（官方直连）".to_string(),
            url: format!(
                "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/{}/{}",
                MODELS_SUBDIR, filename
            ),
            region: "global".to_string(),
        },
    ]
}

fn validate_custom_download_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("自定义下载地址无效或包含空白字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("自定义下载地址必须以 https:// 或 http:// 开头".to_string());
    }
    Ok(trimmed.to_string())
}

fn build_ordered_candidates(
    filename: &str,
    source_preference: Option<&str>,
    custom_url: Option<&str>,
) -> Result<Vec<ModelDownloadSource>, String> {
    let pref = source_preference.unwrap_or("auto").trim().to_ascii_lowercase();
    let presets = build_preset_sources(filename);
    let mut out = Vec::new();

    if let Some(raw_custom) = custom_url.map(str::trim).filter(|s| !s.is_empty()) {
        let valid = validate_custom_download_url(raw_custom)?;
        out.push(ModelDownloadSource {
            id: "custom".to_string(),
            label: "自定义直链".to_string(),
            url: valid,
            region: "custom".to_string(),
        });
        if pref == "custom" {
            return Ok(out);
        }
    } else if pref == "custom" {
        return Err("已选择自定义直链，但未填写下载 URL".to_string());
    }

    if pref.is_empty() || pref == "auto" {
        out.extend(presets);
        return Ok(out);
    }

    if let Some(found) = presets.iter().find(|s| s.id == pref) {
        out.push(found.clone());
        for s in presets {
            if s.id != pref {
                out.push(s);
            }
        }
        return Ok(out);
    }

    out.extend(presets);
    Ok(out)
}

fn emit_progress(app: &AppHandle, progress: ModelDownloadProgress) {
    if let Ok(mut guard) = download_manager().lock() {
        guard.last_progress = progress.clone();
    }
    let _ = app.emit("model-download-progress", progress);
}

fn probe_content_length(url: &str, proxy: Option<&str>, cancel_flag: &Arc<AtomicBool>) -> Option<u64> {
    if cancel_flag.load(Ordering::SeqCst) {
        return None;
    }
    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-sS",
        "-I",
        "-L",
        "--max-redirs",
        "8",
        "--connect-timeout",
        "10",
        "--max-time",
        "15",
        "--ssl-no-revoke",
        "-A",
        "MoonDock/0.1",
    ]);
    if let Some(p) = proxy {
        cmd.args(["-x", p]);
    }
    cmd.arg(url)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_hidden(&mut cmd);

    let mut child = cmd.spawn().ok()?;
    let pid = child.id();
    if let Ok(mut guard) = download_manager().lock() {
        guard.active_child_pid = Some(pid);
    }

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            kill_pid(pid);
            let _ = child.wait();
            if let Ok(mut guard) = download_manager().lock() {
                if guard.active_child_pid == Some(pid) {
                    guard.active_child_pid = None;
                }
            }
            return None;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                if let Ok(mut guard) = download_manager().lock() {
                    if guard.active_child_pid == Some(pid) {
                        guard.active_child_pid = None;
                    }
                }
                if !status.success() {
                    return None;
                }
                let mut stdout_buf = String::new();
                if let Some(mut stdout) = child.stdout.take() {
                    use std::io::Read;
                    let _ = stdout.read_to_string(&mut stdout_buf);
                }
                let mut last_len: Option<u64> = None;
                for line in stdout_buf.lines() {
                    let lower = line.to_ascii_lowercase();
                    if let Some(rest) = lower.strip_prefix("content-length:") {
                        if let Ok(v) = rest.trim().parse::<u64>() {
                            if v > 0 {
                                last_len = Some(v);
                            }
                        }
                    }
                }
                return last_len;
            }
            Ok(None) => thread::sleep(Duration::from_millis(80)),
            Err(_) => {
                if let Ok(mut guard) = download_manager().lock() {
                    if guard.active_child_pid == Some(pid) {
                        guard.active_child_pid = None;
                    }
                }
                return None;
            }
        }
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

fn run_curl_download_attempt(
    app: &AppHandle,
    model_id: &str,
    filename: &str,
    source: &ModelDownloadSource,
    part_path: &Path,
    expected_total: u64,
    proxy: Option<&str>,
    cancel_flag: &Arc<AtomicBool>,
) -> Result<u64, String> {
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
        "20",
        "--speed-limit",
        "8192",
        "--speed-time",
        "35",
        "--ssl-no-revoke",
        "-A",
        "MoonDock/0.1",
        "-o",
    ]);
    cmd.arg(part_path);
    if let Some(p) = proxy {
        cmd.args(["-x", p]);
    }
    cmd.arg(&source.url)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    configure_hidden(&mut cmd);

    let mut child: Child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 curl.exe: {}", e))?;
    let child_pid = child.id();
    if let Ok(mut guard) = download_manager().lock() {
        guard.active_child_pid = Some(child_pid);
    }

    let mut last_bytes = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
    let mut last_tick = Instant::now();
    let mut smooth_speed: u64 = 0;

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            kill_pid(child_pid);
            let _ = child.wait();
            if let Ok(mut guard) = download_manager().lock() {
                if guard.active_child_pid == Some(child_pid) {
                    guard.active_child_pid = None;
                }
            }
            return Err("__CANCELLED__".to_string());
        }

        match child.try_wait() {
            Ok(Some(status)) => {
                if let Ok(mut guard) = download_manager().lock() {
                    if guard.active_child_pid == Some(child_pid) {
                        guard.active_child_pid = None;
                    }
                }
                if cancel_flag.load(Ordering::SeqCst) {
                    return Err("__CANCELLED__".to_string());
                }
                let final_bytes = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
                if status.success() {
                    return Ok(final_bytes);
                }
                let mut err_buf = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    use std::io::Read;
                    let _ = stderr.read_to_string(&mut err_buf);
                }
                let reason = err_buf.trim();
                let short = if reason.is_empty() {
                    format!("退出码 {}", status)
                } else {
                    reason.lines().last().unwrap_or(reason).to_string()
                };
                return Err(short);
            }
            Ok(None) => {
                // 分 4 次 100ms 休眠，点击暂停时 100ms 内即可中断，避免覆盖 cancelled 状态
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

                let total = expected_total.max(cur_bytes);
                let percent = if total > 0 {
                    ((cur_bytes as f64 / total as f64) * 100.0).clamp(0.0, 99.9)
                } else {
                    0.0
                };
                let proxy_note = if proxy.is_some() { "（经代理）" } else { "" };
                if !cancel_flag.load(Ordering::SeqCst) {
                    emit_progress(
                        app,
                        ModelDownloadProgress {
                            status: "downloading".to_string(),
                            model_id: model_id.to_string(),
                            filename: filename.to_string(),
                            source_id: source.id.clone(),
                            source_label: format!("{}{}", source.label, proxy_note),
                            downloaded_bytes: cur_bytes,
                            total_bytes: total,
                            percent,
                            speed_bps: smooth_speed,
                            message: format!("正在从 {}{} 下载...", source.label, proxy_note),
                        },
                    );
                }
            }
            Err(e) => {
                if let Ok(mut guard) = download_manager().lock() {
                    if guard.active_child_pid == Some(child_pid) {
                        guard.active_child_pid = None;
                    }
                }
                return Err(format!("轮询下载进程失败: {}", e));
            }
        }
    }
}

fn ensure_server_json_points_to_model(root: &Path, model_rel_path: &str, force: bool) -> Result<(), String> {
    let backend_dir = root.join("backend");
    let server_json = backend_dir.join("server.json");
    let normalized = model_rel_path.replace('\\', "/");

    if !server_json.is_file() {
        fs::create_dir_all(&backend_dir)
            .map_err(|e| format!("创建 backend 目录失败: {}", e))?;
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
                    "path": normalized,
                    "session_options": {
                        "reference_cache_slots": 6
                    },
                    "task": "tts"
                }
            ],
            "port": 7870,
            "threads": 8
        });
        let formatted = serde_json::to_string_pretty(&default_json)
            .map_err(|e| format!("序列化默认 server.json 失败: {}", e))?;
        fs::write(&server_json, format!("{}\n", formatted))
            .map_err(|e| format!("写入默认 server.json 失败: {}", e))?;
        return Ok(());
    }

    let content = fs::read_to_string(&server_json)
        .map_err(|e| format!("读取 server.json 失败: {}", e))?;
    let mut json: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("解析 server.json 失败: {}", e))?;

    let current_rel = json
        .get("models")
        .and_then(|m| m.as_array())
        .and_then(|arr| arr.first())
        .and_then(|obj| obj.get("path"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let current_exists = !current_rel.is_empty() && backend_dir.join(&current_rel).is_file();
    if !force && current_exists {
        return Ok(());
    }

    if let Some(first_model) = json
        .get_mut("models")
        .and_then(|m| m.as_array_mut())
        .and_then(|arr| arr.first_mut())
        .and_then(|obj| obj.as_object_mut())
    {
        first_model.insert("path".to_string(), serde_json::Value::String(normalized));
        let formatted = serde_json::to_string_pretty(&json)
            .map_err(|e| format!("序列化 server.json 失败: {}", e))?;
        fs::write(&server_json, format!("{}\n", formatted))
            .map_err(|e| format!("写入 server.json 失败: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_voice_model_catalog(root_dir: String) -> Vec<VoiceModelCatalogItem> {
    let models_base = PathBuf::from(root_dir.trim())
        .join("backend")
        .join("models")
        .join(MODELS_SUBDIR);

    PRESET_MODELS
        .iter()
        .map(|def| {
            let final_path = models_base.join(def.filename);
            let part_path = models_base.join(format!("{}.part", def.filename));
            let installed_bytes = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
            let installed = final_path.is_file() && installed_bytes >= MIN_VALID_MODEL_BYTES;
            let partial_bytes = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

            VoiceModelCatalogItem {
                id: def.id.to_string(),
                name: def.name.to_string(),
                filename: def.filename.to_string(),
                rel_path: format!("models/{}/{}", MODELS_SUBDIR, def.filename),
                approx_bytes: def.approx_bytes,
                vram_hint: def.vram_hint.to_string(),
                summary: def.summary.to_string(),
                recommended: def.recommended,
                installed,
                installed_bytes,
                partial_bytes,
                sources: build_preset_sources(def.filename),
            }
        })
        .collect()
}

#[tauri::command]
pub fn get_model_download_status() -> ModelDownloadProgress {
    download_manager()
        .lock()
        .map(|g| g.last_progress.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn cancel_voice_model_download(app: AppHandle) -> Result<String, String> {
    let (pid_opt, prev_progress) = {
        let guard = download_manager()
            .lock()
            .map_err(|_| "下载状态锁异常".to_string())?;
        if !guard.busy {
            return Ok("当前没有正在进行的模型下载任务".to_string());
        }
        guard.cancel_flag.store(true, Ordering::SeqCst);
        (guard.active_child_pid, guard.last_progress.clone())
    };
    if let Some(pid) = pid_opt {
        kill_pid(pid);
    }
    emit_progress(
        &app,
        ModelDownloadProgress {
            status: "cancelled".to_string(),
            model_id: prev_progress.model_id,
            filename: prev_progress.filename,
            source_id: prev_progress.source_id,
            source_label: prev_progress.source_label,
            downloaded_bytes: prev_progress.downloaded_bytes,
            total_bytes: prev_progress.total_bytes,
            percent: prev_progress.percent,
            speed_bps: 0,
            message: "已暂停下载（已保存断点，下次可续传）".to_string(),
        },
    );
    Ok("已暂停下载".to_string())
}

#[tauri::command]
pub fn clear_model_download_part(root_dir: String, model_id: String) -> Result<String, String> {
    let def = PRESET_MODELS
        .iter()
        .find(|m| m.id == model_id.trim())
        .ok_or_else(|| format!("未知的模型 ID: {}", model_id))?;
    let part_path = PathBuf::from(root_dir.trim())
        .join("backend")
        .join("models")
        .join(MODELS_SUBDIR)
        .join(format!("{}.part", def.filename));
    if part_path.is_file() {
        fs::remove_file(&part_path).map_err(|e| format!("清理断点文件失败: {}", e))?;
        return Ok("已清理未完成的缓存文件".to_string());
    }
    Ok("没有可清理的断点文件".to_string())
}

#[tauri::command]
pub async fn start_voice_model_download(
    app: AppHandle,
    root_dir: String,
    model_id: String,
    source_preference: Option<String>,
    custom_url: Option<String>,
    proxy_url: Option<String>,
    auto_activate: Option<bool>,
) -> Result<String, String> {
    let def = PRESET_MODELS
        .iter()
        .find(|m| m.id == model_id.trim())
        .ok_or_else(|| format!("未知的模型 ID: {}", model_id))?;

    let candidates = build_ordered_candidates(
        def.filename,
        source_preference.as_deref(),
        custom_url.as_deref(),
    )?;

    let cancel_flag = {
        let mut guard = download_manager()
            .lock()
            .map_err(|_| "下载状态锁异常".to_string())?;
        if guard.busy {
            return Err("已有模型正在下载中，请等待完成或先取消当前任务".to_string());
        }
        guard.busy = true;
        guard.cancel_flag = Arc::new(AtomicBool::new(false));
        guard.active_child_pid = None;
        guard.cancel_flag.clone()
    };

    let root = PathBuf::from(root_dir.trim());
    let target_dir = root.join("backend").join("models").join(MODELS_SUBDIR);
    let final_path = target_dir.join(def.filename);
    let part_path = target_dir.join(format!("{}.part", def.filename));
    let rel_path = format!("models/{}/{}", MODELS_SUBDIR, def.filename);
    let model_id_owned = def.id.to_string();
    let filename_owned = def.filename.to_string();
    let approx_bytes = def.approx_bytes;
    let should_activate = auto_activate.unwrap_or(true);

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("创建模型目录失败 ({}): {}", target_dir.display(), e))?;

        let effective_proxy = crate::support::resolve_effective_proxy(proxy_url.as_deref());
        let mut errors: Vec<String> = Vec::new();

        for source in &candidates {
            if cancel_flag.load(Ordering::SeqCst) {
                return Err("__CANCELLED__".to_string());
            }

            let proxy_modes: Vec<Option<&str>> = if source.region == "cn" {
                match effective_proxy.as_deref() {
                    Some(p) => vec![None, Some(p)],
                    None => vec![None],
                }
            } else {
                match effective_proxy.as_deref() {
                    Some(p) => vec![Some(p), None],
                    None => vec![None],
                }
            };

            for p_opt in proxy_modes {
                if cancel_flag.load(Ordering::SeqCst) {
                    return Err("__CANCELLED__".to_string());
                }

                let existing_part = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
                emit_progress(
                    &app,
                    ModelDownloadProgress {
                        status: "probing".to_string(),
                        model_id: model_id_owned.clone(),
                        filename: filename_owned.clone(),
                        source_id: source.id.clone(),
                        source_label: source.label.clone(),
                        downloaded_bytes: existing_part,
                        total_bytes: approx_bytes,
                        percent: if approx_bytes > 0 {
                            ((existing_part as f64 / approx_bytes as f64) * 100.0).clamp(0.0, 99.0)
                        } else {
                            0.0
                        },
                        speed_bps: 0,
                        message: format!("正在连接 {} ...", source.label),
                    },
                );

                let expected_total =
                    probe_content_length(&source.url, p_opt, &cancel_flag).unwrap_or(approx_bytes);
                if cancel_flag.load(Ordering::SeqCst) {
                    return Err("__CANCELLED__".to_string());
                }

                match run_curl_download_attempt(
                    &app,
                    &model_id_owned,
                    &filename_owned,
                    source,
                    &part_path,
                    expected_total,
                    p_opt,
                    &cancel_flag,
                ) {
                    Ok(final_bytes) => {
                        if final_bytes < MIN_VALID_MODEL_BYTES {
                            let _ = fs::remove_file(&part_path);
                            errors.push(format!(
                                "{} 返回文件异常过小（{} 字节），已切换下一源",
                                source.label, final_bytes
                            ));
                            continue;
                        }

                        emit_progress(
                            &app,
                            ModelDownloadProgress {
                                status: "verifying".to_string(),
                                model_id: model_id_owned.clone(),
                                filename: filename_owned.clone(),
                                source_id: source.id.clone(),
                                source_label: source.label.clone(),
                                downloaded_bytes: final_bytes,
                                total_bytes: final_bytes,
                                percent: 100.0,
                                speed_bps: 0,
                                message: "下载完成，正在写入配置...".to_string(),
                            },
                        );

                        if final_path.is_file() {
                            let _ = fs::remove_file(&final_path);
                        }
                        fs::rename(&part_path, &final_path)
                            .map_err(|e| format!("保存模型文件失败: {}", e))?;

                        let _ = ensure_server_json_points_to_model(&root, &rel_path, should_activate);

                        emit_progress(
                            &app,
                            ModelDownloadProgress {
                                status: "completed".to_string(),
                                model_id: model_id_owned.clone(),
                                filename: filename_owned.clone(),
                                source_id: source.id.clone(),
                                source_label: source.label.clone(),
                                downloaded_bytes: final_bytes,
                                total_bytes: final_bytes,
                                percent: 100.0,
                                speed_bps: 0,
                                message: format!("{} 已就绪并设为当前语音模型", filename_owned),
                            },
                        );
                        return Ok(rel_path);
                    }
                    Err(e) if e == "__CANCELLED__" => {
                        return Err("__CANCELLED__".to_string());
                    }
                    Err(e) => {
                        errors.push(format!("{} 失败: {}", source.label, e));
                    }
                }
            }
        }

        let summary = if errors.is_empty() {
            "所有下载源均不可用".to_string()
        } else {
            format!("所有下载源均尝试失败：{}", errors.join("；"))
        };
        emit_progress(
            &app,
            ModelDownloadProgress {
                status: "error".to_string(),
                model_id: model_id_owned,
                filename: filename_owned,
                message: summary.clone(),
                ..Default::default()
            },
        );
        Err(summary)
    })
    .await;

    if let Ok(mut guard) = download_manager().lock() {
        guard.busy = false;
        guard.active_child_pid = None;
    }

    match result {
        Ok(Ok(rel)) => Ok(rel),
        Ok(Err(e)) if e == "__CANCELLED__" => Err("已取消下载（断点已保留，下次可续传）".to_string()),
        Ok(Err(e)) => Err(e),
        Err(e) => Err(format!("下载任务异常退出: {}", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_sources_have_multiple_endpoints() {
        let sources = build_preset_sources("breeze-tts-2-q8_0.gguf");
        assert!(sources.len() >= 3);
        assert_eq!(sources[0].id, "modelscope");
        assert_eq!(sources[1].id, "hf-mirror");
        assert_eq!(sources[2].id, "huggingface");
    }

    #[test]
    fn custom_url_takes_priority_and_validates() {
        let ok = build_ordered_candidates(
            "breeze-tts-2-q8_0.gguf",
            Some("auto"),
            Some("https://example.com/breeze-tts-2-q8_0.gguf"),
        )
        .expect("should accept valid https custom url");
        assert_eq!(ok[0].id, "custom");
        assert!(ok.len() >= 4);

        let bad = build_ordered_candidates("breeze-tts-2-q8_0.gguf", Some("custom"), Some("ftp://bad"));
        assert!(bad.is_err());
    }
}
