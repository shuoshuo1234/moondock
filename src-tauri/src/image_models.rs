use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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

const ALLOWED_BUCKETS: &[&str] = &[
    "diffusion_models",
    "unet",
    "checkpoints",
    "text_encoders",
    "clip",
    "vae",
    "loras",
    "snapref",
    "snapref_moss",
    "controlnet",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageModelSource {
    pub id: String,
    pub label: String,
    pub region: String, // "cn" | "global"
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanModelQuery {
    pub id: String,
    pub bucket: String,
    #[serde(default)]
    pub compat_buckets: Vec<String>,
    pub target_rel_path: String,
    pub filename: String,
    #[serde(default)]
    pub override_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedModelStatus {
    pub id: String,
    pub installed: bool,
    pub installed_bytes: u64,
    pub resolved_path: String,
    pub match_kind: String, // "exact" | "override" | "discovered" | "missing"
    pub partial_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanComfyModelsResult {
    pub comfy_root: String,
    pub root_valid: bool,
    pub models_dir_exists: bool,
    pub statuses: Vec<ScannedModelStatus>,
    pub bucket_files: HashMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageModelDownloadProgress {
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

impl Default for ImageModelDownloadProgress {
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

struct ImageDownloadManager {
    busy: bool,
    cancel_flag: Arc<AtomicBool>,
    active_child_pid: Option<u32>,
    last_progress: ImageModelDownloadProgress,
}

impl Default for ImageDownloadManager {
    fn default() -> Self {
        Self {
            busy: false,
            cancel_flag: Arc::new(AtomicBool::new(false)),
            active_child_pid: None,
            last_progress: ImageModelDownloadProgress::default(),
        }
    }
}

static IMAGE_DOWNLOAD_MANAGER: OnceLock<Mutex<ImageDownloadManager>> = OnceLock::new();

fn img_dl_manager() -> &'static Mutex<ImageDownloadManager> {
    IMAGE_DOWNLOAD_MANAGER.get_or_init(|| Mutex::new(ImageDownloadManager::default()))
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

fn emit_progress(app: &AppHandle, progress: ImageModelDownloadProgress) {
    if let Ok(mut guard) = img_dl_manager().lock() {
        guard.last_progress = progress.clone();
    }
    let _ = app.emit("image-model-download-progress", progress);
}

pub(crate) fn validate_bucket(bucket: &str) -> Result<String, String> {
    let clean = bucket.trim().to_ascii_lowercase();
    if ALLOWED_BUCKETS.contains(&clean.as_str()) {
        Ok(clean)
    } else {
        Err(format!("不支持的模型目录分类: {}", bucket))
    }
}

pub(crate) fn validate_rel_model_path(rel: &str) -> Result<String, String> {
    let norm = rel.trim().replace('\\', "/").trim_start_matches('/').to_string();
    if norm.is_empty() || norm.len() > 260 {
        return Err("无效的模型相对路径".to_string());
    }
    if norm.contains('\0') || norm.contains(':') {
        return Err("模型路径包含非法字符".to_string());
    }
    if norm.split('/').any(|s| s.is_empty() || s == "." || s == "..") {
        return Err("禁止路径穿越".to_string());
    }
    Ok(norm)
}

fn is_model_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("safetensors" | "ckpt" | "gguf" | "pt" | "pth" | "bin")
    )
}

fn walk_model_files(dir: &Path, base: &Path, out: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            walk_model_files(&p, base, out);
        } else if p.is_file() && is_model_file(&p) {
            if let Ok(rel) = p.strip_prefix(base) {
                out.push(rel.to_string_lossy().replace('/', "\\"));
            }
        }
    }
}

fn resolve_models_root(comfy_root: &Path) -> PathBuf {
    // 兼容用户选择了包含 ComfyUI/ 子目录的秋叶包外层目录，或直接选择了 ComfyUI 目录
    let direct = comfy_root.join("models");
    if direct.is_dir() {
        return direct;
    }
    let nested = comfy_root.join("ComfyUI").join("models");
    if nested.is_dir() {
        return nested;
    }
    direct
}

#[tauri::command]
pub async fn pick_comfyui_dir() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            let ps = r#"
Add-Type -AssemblyName System.Windows.Forms;
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog;
$dlg.Description = '选择本地 ComfyUI 根目录（包含 models 文件夹）';
$dlg.ShowNewFolderButton = $false;
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8;
  Write-Output $dlg.SelectedPath;
}
"#;
            let mut cmd = Command::new("powershell.exe");
            cmd.args(["-NoProfile", "-STA", "-Command", ps]);
            configure_hidden(&mut cmd);
            let out = cmd.output().map_err(|e| format!("打开目录选择器失败: {}", e))?;
            let picked = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if picked.is_empty() {
                Ok(None)
            } else {
                Ok(Some(picked))
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("目录选择任务失败: {}", e))?
}

#[tauri::command]
pub async fn pick_comfy_model_file(
    comfy_root: Option<String>,
    bucket: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            let init_dir = comfy_root
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|r| {
                    let mroot = resolve_models_root(Path::new(r));
                    if let Some(b) = bucket.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                        let bd = mroot.join(b);
                        if bd.is_dir() {
                            return bd;
                        }
                    }
                    if mroot.is_dir() {
                        mroot
                    } else {
                        PathBuf::from(r)
                    }
                });

            let init_ps = init_dir
                .as_ref()
                .map(|p| {
                    format!(
                        "$dlg.InitialDirectory = '{}';",
                        p.to_string_lossy().replace('\'', "''")
                    )
                })
                .unwrap_or_default();

            let ps = format!(
                r#"
Add-Type -AssemblyName System.Windows.Forms;
$dlg = New-Object System.Windows.Forms.OpenFileDialog;
$dlg.Title = '选择本地模型文件';
$dlg.Filter = '模型文件 (*.safetensors;*.ckpt;*.gguf;*.pt;*.pth)|*.safetensors;*.ckpt;*.gguf;*.pt;*.pth|所有文件 (*.*)|*.*';
{}
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8;
  Write-Output $dlg.FileName;
}}
"#,
                init_ps
            );
            let mut cmd = Command::new("powershell.exe");
            cmd.args(["-NoProfile", "-STA", "-Command", &ps]);
            configure_hidden(&mut cmd);
            let out = cmd.output().map_err(|e| format!("打开文件选择器失败: {}", e))?;
            let picked = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if picked.is_empty() {
                return Ok(None);
            }

            // 若选中的文件位于 ComfyUI/models/<bucket>/ 下，转换为 ComfyUI 节点识别的相对路径
            if let (Some(root_str), Some(b_str)) = (comfy_root.as_deref(), bucket.as_deref()) {
                let mroot = resolve_models_root(Path::new(root_str.trim()));
                let picked_path = PathBuf::from(&picked);
                let bucket_dir = mroot.join(b_str.trim());
                if let (Ok(p_canon), Ok(b_canon)) = (picked_path.canonicalize(), bucket_dir.canonicalize()) {
                    if let Ok(rel) = p_canon.strip_prefix(&b_canon) {
                        return Ok(Some(rel.to_string_lossy().replace('/', "\\")));
                    }
                }
                // 兼容 snapref_moss / unet / clip 等别名目录
                for alt in ["diffusion_models", "unet", "checkpoints", "text_encoders", "clip", "vae", "loras", "snapref", "snapref_moss"] {
                    let adir = mroot.join(alt);
                    if let (Ok(p_canon), Ok(a_canon)) = (picked_path.canonicalize(), adir.canonicalize()) {
                        if let Ok(rel) = p_canon.strip_prefix(&a_canon) {
                            return Ok(Some(rel.to_string_lossy().replace('/', "\\")));
                        }
                    }
                }
            }

            Ok(Some(picked))
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (comfy_root, bucket);
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("文件选择任务失败: {}", e))?
}

#[tauri::command]
pub async fn scan_comfy_models(
    comfy_root: String,
    items: Vec<ScanModelQuery>,
) -> ScanComfyModelsResult {
    tauri::async_runtime::spawn_blocking(move || scan_comfy_models_sync(comfy_root, items))
        .await
        .unwrap_or_else(|_| ScanComfyModelsResult {
            comfy_root: String::new(),
            root_valid: false,
            models_dir_exists: false,
            statuses: Vec::new(),
            bucket_files: HashMap::new(),
        })
}

fn scan_comfy_models_sync(
    comfy_root: String,
    items: Vec<ScanModelQuery>,
) -> ScanComfyModelsResult {
    let trimmed = comfy_root.trim().to_string();
    if trimmed.is_empty() {
        return ScanComfyModelsResult {
            comfy_root: trimmed,
            root_valid: false,
            models_dir_exists: false,
            statuses: items
                .into_iter()
                .map(|q| ScannedModelStatus {
                    id: q.id,
                    installed: false,
                    installed_bytes: 0,
                    resolved_path: String::new(),
                    match_kind: "missing".to_string(),
                    partial_bytes: 0,
                })
                .collect(),
            bucket_files: HashMap::new(),
        };
    }

    let root_path = PathBuf::from(&trimmed);
    let root_valid = root_path.is_dir();
    let models_root = resolve_models_root(&root_path);
    let models_dir_exists = models_root.is_dir();

    // 自动兼容旧版：若 SnapRef Moss 适配器曾被下到 models/snapref/，无感迁移到插件实际扫描的 models/snapref_moss/
    if models_dir_exists {
        let old_dir = models_root.join("snapref");
        let new_dir = models_root.join("snapref_moss");
        for fname in ["snapref_moss_v1_pre1.safetensors", "isnetis.onnx"] {
            let old_file = old_dir.join(fname);
            let new_file = new_dir.join(fname);
            if old_file.is_file() && !new_file.is_file() {
                if fs::create_dir_all(&new_dir).is_ok() {
                    if fs::rename(&old_file, &new_file).is_err() {
                        let _ = fs::copy(&old_file, &new_file);
                    }
                }
            }
        }
    }

    let mut bucket_files: HashMap<String, Vec<String>> = HashMap::new();
    if models_dir_exists {
        for &b in ALLOWED_BUCKETS {
            let bdir = models_root.join(b);
            if bdir.is_dir() {
                let mut list = Vec::new();
                walk_model_files(&bdir, &bdir, &mut list);
                if !list.is_empty() {
                    bucket_files.insert(b.to_string(), list);
                }
            }
        }
    }

    let mut statuses = Vec::with_capacity(items.len());
    for q in items {
        let mut installed = false;
        let mut installed_bytes = 0u64;
        let mut resolved_path = String::new();
        let mut match_kind = "missing".to_string();

        // 1. 优先检查用户手动指定的路径映射
        if let Some(ov) = q.override_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let ov_path = PathBuf::from(ov);
            if ov_path.is_absolute() && ov_path.is_file() {
                installed = true;
                installed_bytes = fs::metadata(&ov_path).map(|m| m.len()).unwrap_or(0);
                resolved_path = ov.to_string();
                match_kind = "override".to_string();
            } else if models_dir_exists {
                let mut check_buckets = vec![q.bucket.clone()];
                check_buckets.extend(q.compat_buckets.clone());
                for b in check_buckets {
                    let cand = models_root.join(&b).join(ov);
                    if cand.is_file() {
                        installed = true;
                        installed_bytes = fs::metadata(&cand).map(|m| m.len()).unwrap_or(0);
                        resolved_path = ov.replace('/', "\\");
                        match_kind = "override".to_string();
                        break;
                    }
                }
            }
        }

        // 2. 检查精确落盘路径（含兼容 bucket，例如 snapref 与 snapref_moss）
        if !installed && models_dir_exists {
            let mut check_buckets = vec![q.bucket.clone()];
            check_buckets.extend(q.compat_buckets.clone());
            let clean_rel = q.target_rel_path.trim().replace('\\', "/");
            for b in &check_buckets {
                let exact = models_root.join(b).join(&clean_rel);
                if exact.is_file() {
                    installed = true;
                    installed_bytes = fs::metadata(&exact).map(|m| m.len()).unwrap_or(0);
                    resolved_path = clean_rel.replace('/', "\\");
                    match_kind = "exact".to_string();
                    break;
                }
            }

            // 3. 若精确子目录不存在，则在同 bucket 及兼容 bucket 下按文件名自动发现
            if !installed {
                let target_fname = q.filename.trim().to_ascii_lowercase();
                'discover: for b in &check_buckets {
                    if let Some(files) = bucket_files.get(b) {
                        for rel in files {
                            let fname = Path::new(rel)
                                .file_name()
                                .and_then(|s| s.to_str())
                                .unwrap_or("")
                                .to_ascii_lowercase();
                            if fname == target_fname {
                                let full = models_root.join(b).join(rel);
                                installed = true;
                                installed_bytes = fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
                                resolved_path = rel.clone();
                                match_kind = "discovered".to_string();
                                break 'discover;
                            }
                        }
                    }
                }
            }
        }

        // 4. 检查 .part 断点文件
        let part_path = models_root
            .join(&q.bucket)
            .join(format!("{}.part", q.target_rel_path.trim().replace('\\', "/")));
        let partial_bytes = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

        statuses.push(ScannedModelStatus {
            id: q.id,
            installed,
            installed_bytes,
            resolved_path,
            match_kind,
            partial_bytes,
        });
    }

    ScanComfyModelsResult {
        comfy_root: trimmed,
        root_valid,
        models_dir_exists,
        statuses,
        bucket_files,
    }
}

#[tauri::command]
pub fn get_image_model_download_status() -> ImageModelDownloadProgress {
    img_dl_manager()
        .lock()
        .map(|g| g.last_progress.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn cancel_image_model_download(app: AppHandle) -> Result<String, String> {
    let (pid_opt, prev) = {
        let guard = img_dl_manager()
            .lock()
            .map_err(|_| "下载状态锁异常".to_string())?;
        if !guard.busy {
            return Ok("当前没有正在进行的图像模型下载".to_string());
        }
        guard.cancel_flag.store(true, Ordering::SeqCst);
        (guard.active_child_pid, guard.last_progress.clone())
    };
    if let Some(pid) = pid_opt {
        kill_pid(pid);
    }
    emit_progress(
        &app,
        ImageModelDownloadProgress {
            status: "cancelled".to_string(),
            speed_bps: 0,
            message: "已暂停下载（已保留断点，下次可续传）".to_string(),
            ..prev
        },
    );
    Ok("已暂停下载".to_string())
}

#[tauri::command]
pub fn clear_image_model_part(
    comfy_root: String,
    bucket: String,
    target_rel_path: String,
) -> Result<String, String> {
    let clean_bucket = validate_bucket(&bucket)?;
    let clean_rel = validate_rel_model_path(&target_rel_path)?;
    let models_root = resolve_models_root(Path::new(comfy_root.trim()));
    let part_path = models_root
        .join(&clean_bucket)
        .join(format!("{}.part", clean_rel));
    if part_path.is_file() {
        fs::remove_file(&part_path).map_err(|e| format!("清理断点文件失败: {}", e))?;
        return Ok("已清理未完成的缓存文件".to_string());
    }
    Ok("没有可清理的断点文件".to_string())
}

fn run_curl_attempt(
    app: &AppHandle,
    model_id: &str,
    filename: &str,
    source: &ImageModelSource,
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
    let pid = child.id();
    if let Ok(mut guard) = img_dl_manager().lock() {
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
            if let Ok(mut guard) = img_dl_manager().lock() {
                if guard.active_child_pid == Some(pid) {
                    guard.active_child_pid = None;
                }
            }
            return Err("__CANCELLED__".to_string());
        }

        match child.try_wait() {
            Ok(Some(status)) => {
                if let Ok(mut guard) = img_dl_manager().lock() {
                    if guard.active_child_pid == Some(pid) {
                        guard.active_child_pid = None;
                    }
                }
                if cancel_flag.load(Ordering::SeqCst) {
                    return Err("__CANCELLED__".to_string());
                }
                if status.success() {
                    let final_bytes = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
                    return Ok(final_bytes);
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
                return Err(reason);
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

                let total = expected_total.max(cur_bytes);
                let pct = if total > 0 {
                    ((cur_bytes as f64 / total as f64) * 100.0).clamp(0.0, 99.9)
                } else {
                    0.0
                };
                let proxy_note = if proxy.is_some() { "（经代理）" } else { "" };
                if !cancel_flag.load(Ordering::SeqCst) {
                    emit_progress(
                        app,
                        ImageModelDownloadProgress {
                            status: "downloading".to_string(),
                            model_id: model_id.to_string(),
                            filename: filename.to_string(),
                            source_id: source.id.clone(),
                            source_label: format!("{}{}", source.label, proxy_note),
                            downloaded_bytes: cur_bytes,
                            total_bytes: total,
                            percent: pct,
                            speed_bps: smooth_speed,
                            message: format!("正在从 {}{} 下载...", source.label, proxy_note),
                        },
                    );
                }
            }
            Err(e) => {
                if let Ok(mut guard) = img_dl_manager().lock() {
                    if guard.active_child_pid == Some(pid) {
                        guard.active_child_pid = None;
                    }
                }
                return Err(format!("轮询下载进程失败: {}", e));
            }
        }
    }
}

#[tauri::command]
pub async fn start_image_model_download(
    app: AppHandle,
    comfy_root: String,
    model_id: String,
    filename: String,
    bucket: String,
    target_rel_path: String,
    approx_bytes: u64,
    sources: Vec<ImageModelSource>,
    source_preference: Option<String>,
    proxy_url: Option<String>,
) -> Result<String, String> {
    let clean_root = comfy_root.trim().to_string();
    if clean_root.is_empty() || !Path::new(&clean_root).is_dir() {
        return Err("请先在「ComfyUI」页绑定有效的本地 ComfyUI 目录".to_string());
    }
    let clean_bucket = validate_bucket(&bucket)?;
    let clean_rel = validate_rel_model_path(&target_rel_path)?;
    if sources.is_empty() {
        return Err("该模型未配置可用下载源".to_string());
    }

    // 根据偏好排序下载源（默认优先国内免梯）
    let pref = source_preference.as_deref().unwrap_or("auto").trim();
    let mut ordered: Vec<ImageModelSource> = Vec::new();
    if pref != "auto" {
        for s in &sources {
            if s.id == pref {
                ordered.push(s.clone());
            }
        }
        for s in &sources {
            if s.id != pref {
                ordered.push(s.clone());
            }
        }
    } else {
        for s in &sources {
            if s.region == "cn" {
                ordered.push(s.clone());
            }
        }
        for s in &sources {
            if s.region != "cn" {
                ordered.push(s.clone());
            }
        }
    }

    let cancel_flag = {
        let mut guard = img_dl_manager()
            .lock()
            .map_err(|_| "下载状态锁异常".to_string())?;
        if guard.busy {
            return Err("已有图像模型正在下载中，请等待完成或先暂停".to_string());
        }
        guard.busy = true;
        guard.cancel_flag = Arc::new(AtomicBool::new(false));
        guard.active_child_pid = None;
        guard.cancel_flag.clone()
    };

    let models_root = resolve_models_root(Path::new(&clean_root));
    let final_path = models_root.join(&clean_bucket).join(&clean_rel);
    let part_path = models_root
        .join(&clean_bucket)
        .join(format!("{}.part", clean_rel));
    let app_for_task = app.clone();

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        if let Some(parent) = final_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建模型子目录失败: {}", e))?;
        }
        let effective_proxy = crate::support::resolve_effective_proxy(proxy_url.as_deref());
        let mut errors: Vec<String> = Vec::new();

        for source in &ordered {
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
                let existing = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
                emit_progress(
                    &app_for_task,
                    ImageModelDownloadProgress {
                        status: "probing".to_string(),
                        model_id: model_id.clone(),
                        filename: filename.clone(),
                        source_id: source.id.clone(),
                        source_label: source.label.clone(),
                        downloaded_bytes: existing,
                        total_bytes: approx_bytes,
                        percent: if approx_bytes > 0 {
                            ((existing as f64 / approx_bytes as f64) * 100.0).clamp(0.0, 99.0)
                        } else {
                            0.0
                        },
                        speed_bps: 0,
                        message: format!("正在连接 {} ...", source.label),
                    },
                );

                match run_curl_attempt(
                    &app_for_task,
                    &model_id,
                    &filename,
                    source,
                    &part_path,
                    approx_bytes,
                    p_opt,
                    &cancel_flag,
                ) {
                    Ok(final_bytes) => {
                        if final_bytes < 1024 * 1024 {
                            let _ = fs::remove_file(&part_path);
                            errors.push(format!("{} 返回文件过小（{} B）", source.label, final_bytes));
                            continue;
                        }
                        if final_path.is_file() {
                            let _ = fs::remove_file(&final_path);
                        }
                        fs::rename(&part_path, &final_path)
                            .map_err(|e| format!("保存模型文件失败: {}", e))?;
                        emit_progress(
                            &app_for_task,
                            ImageModelDownloadProgress {
                                status: "completed".to_string(),
                                model_id: model_id.clone(),
                                filename: filename.clone(),
                                source_id: source.id.clone(),
                                source_label: source.label.clone(),
                                downloaded_bytes: final_bytes,
                                total_bytes: final_bytes,
                                percent: 100.0,
                                speed_bps: 0,
                                message: format!("{} 已下载就绪", filename),
                            },
                        );
                        return Ok(clean_rel.replace('/', "\\"));
                    }
                    Err(e) if e == "__CANCELLED__" => return Err("__CANCELLED__".to_string()),
                    Err(e) => errors.push(format!("{}: {}", source.label, e)),
                }
            }
        }

        let summary = format!("所有下载源均失败：{}", errors.join("；"));
        emit_progress(
            &app_for_task,
            ImageModelDownloadProgress {
                status: "error".to_string(),
                model_id,
                filename,
                message: summary.clone(),
                ..Default::default()
            },
        );
        Err(summary)
    })
    .await;

    if let Ok(mut guard) = img_dl_manager().lock() {
        guard.busy = false;
        guard.active_child_pid = None;
    }

    match result {
        Ok(Ok(rel)) => Ok(rel),
        Ok(Err(e)) if e == "__CANCELLED__" => Err("已暂停下载（已保存断点，下次可续传）".to_string()),
        Ok(Err(e)) => Err(e),
        Err(e) => Err(format!("下载任务异常退出: {}", e)),
    }
}

#[tauri::command]
pub async fn fetch_ecosystem_json(
    url: String,
    mirror_prefixes: Vec<String>,
    allow_direct_fallback: bool,
    proxy_url: Option<String>,
) -> Result<String, String> {
    let trimmed = url.trim().to_string();
    if !trimmed.to_ascii_lowercase().starts_with("https://")
        && !trimmed.to_ascii_lowercase().starts_with("http://127.0.0.1")
    {
        return Err("仅支持 HTTPS 生态清单地址".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let candidates = crate::support::build_public_candidates(
            &trimmed,
            &mirror_prefixes,
            allow_direct_fallback,
        )?;
        let mut last_err = String::new();
        for (label, cand_url) in candidates {
            let headers = [("Cache-Control", "no-cache".to_string())];
            match crate::support::curl_request_bytes(
                "GET",
                &cand_url,
                &headers,
                None,
                proxy_url.as_deref(),
                15,
            ) {
                Ok((code, bytes)) if (200..300).contains(&code) => {
                    let text = String::from_utf8(bytes)
                        .map_err(|_| "清单编码不是有效 UTF-8".to_string())?;
                    let _: serde_json::Value = serde_json::from_str(&text)
                        .map_err(|e| format!("清单 JSON 格式错误: {}", e))?;
                    return Ok(text);
                }
                Ok((code, _)) => last_err = format!("{}: HTTP {}", label, code),
                Err(e) => last_err = format!("{}: {}", label, e),
            }
        }
        Err(format!("拉取远程推荐清单失败: {}", last_err))
    })
    .await
    .map_err(|e| format!("远程拉取任务异常: {}", e))?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BilibiliUpInfo {
    pub uid: String,
    pub name: String,
    pub face: String,
    pub sign: String,
    pub space_url: String,
}

#[tauri::command]
pub async fn fetch_bilibili_up_info(uid: String) -> Result<BilibiliUpInfo, String> {
    let clean_uid: String = uid.chars().filter(|c| c.is_ascii_digit()).collect();
    if clean_uid.is_empty() {
        return Err("无效的 B 站 UID".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let space_url = format!("https://space.bilibili.com/{}", clean_uid);
        let api_url = format!("https://api.bilibili.com/x/web-interface/card?mid={}", clean_uid);
        let headers = [
            ("Referer", space_url.clone()),
            ("Accept", "application/json".to_string()),
        ];
        let (code, bytes) = crate::support::curl_request_bytes("GET", &api_url, &headers, None, None, 10)?;
        if !(200..300).contains(&code) {
            return Err(format!("B 站接口返回 HTTP {}", code));
        }
        let json: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|e| format!("解析 UP 主信息失败: {}", e))?;
        let card = json
            .get("data")
            .and_then(|d| d.get("card"))
            .ok_or_else(|| "未返回 UP 主名片数据".to_string())?;
        let name = card
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let face = card
            .get("face")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .replace("http://", "https://");
        let sign = card
            .get("sign")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        Ok(BilibiliUpInfo {
            uid: clean_uid,
            name: if name.is_empty() { "B站 UP 主".to_string() } else { name },
            face,
            sign,
            space_url,
        })
    })
    .await
    .map_err(|e| format!("获取 UP 主信息失败: {}", e))?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineModelResult {
    pub id: String,
    pub provider: String, // "modelscope" | "civitai" | "civitai_red"
    pub name: String,
    pub author: String,
    pub model_type: String,
    pub base_model: String,
    pub cover_url: String,
    pub page_url: String,
    pub download_url: String,
    pub filename: String,
    pub size_bytes: u64,
    pub bucket: String,
    pub downloads: u64,
}

fn url_encode_query(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn map_civitai_type_to_bucket(t: &str) -> &'static str {
    match t.to_ascii_lowercase().as_str() {
        "lora" | "locon" | "dora" => "loras",
        "vae" => "vae",
        "controlnet" => "controlnet",
        _ => "checkpoints",
    }
}

#[tauri::command]
pub async fn search_online_models(
    provider: String,
    query: String,
    model_type: Option<String>,
    api_key: Option<String>,
    proxy_url: Option<String>,
    page: Option<u32>,
) -> Result<Vec<OnlineModelResult>, String> {
    let prov = provider.trim().to_ascii_lowercase();
    let q = query.trim().to_string();
    let page_num = page.unwrap_or(1).max(1);

    tauri::async_runtime::spawn_blocking(move || {
        if prov == "modelscope" {
            let body = serde_json::json!({
                "PageSize": 18,
                "PageNumber": page_num,
                "SortBy": "Default",
                "Target": "",
                "SingleCriterion": [],
                "Name": q,
            });
            let body_str = serde_json::to_string(&body).unwrap_or_default();
            let headers = [
                ("Content-Type", "application/json".to_string()),
                ("Accept", "application/json".to_string()),
                ("Referer", "https://modelscope.cn/models".to_string()),
            ];
            let (code, bytes) = crate::support::curl_request_bytes(
                "PUT",
                "https://modelscope.cn/api/v1/dolphin/models",
                &headers,
                Some(body_str.as_str()),
                proxy_url.as_deref(),
                18,
            )?;
            if !(200..300).contains(&code) {
                return Err(format!("魔搭搜索接口返回 HTTP {}", code));
            }
            let json: serde_json::Value =
                serde_json::from_slice(&bytes).map_err(|e| format!("魔搭响应解析失败: {}", e))?;
            let list = json
                .get("Data")
                .and_then(|d| d.get("Model"))
                .and_then(|m| m.get("Models"))
                .and_then(|a| a.as_array())
                .cloned()
                .unwrap_or_default();

            let mut out = Vec::new();
            for item in list {
                let path_ns = item.get("Path").and_then(|v| v.as_str()).unwrap_or("").trim();
                let name = item.get("Name").and_then(|v| v.as_str()).unwrap_or("").trim();
                let ch_name = item
                    .get("ChineseName")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if path_ns.is_empty() || name.is_empty() {
                    continue;
                }
                let repo_id = format!("{}/{}", path_ns, name);
                let display_name = if !ch_name.is_empty() {
                    ch_name.to_string()
                } else {
                    name.to_string()
                };
                let downloads = item.get("Downloads").and_then(|v| v.as_u64()).unwrap_or(0);
                let cover = item
                    .get("Avatar")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let tasks = item
                    .get("Tasks")
                    .and_then(|t| t.as_array())
                    .and_then(|a| a.first())
                    .and_then(|x| x.get("ChineseName").or_else(|| x.get("Name")))
                    .and_then(|v| v.as_str())
                    .unwrap_or("模型")
                    .to_string();
                let lower_all = format!("{} {}", repo_id, display_name).to_ascii_lowercase();
                let bucket = if lower_all.contains("lora") {
                    "loras"
                } else if lower_all.contains("vae") {
                    "vae"
                } else {
                    "checkpoints"
                };

                out.push(OnlineModelResult {
                    id: format!("ms:{}", repo_id),
                    provider: "modelscope".to_string(),
                    name: display_name,
                    author: path_ns.to_string(),
                    model_type: tasks,
                    base_model: "ModelScope".to_string(),
                    cover_url: cover,
                    page_url: format!("https://modelscope.cn/models/{}/files", repo_id),
                    download_url: String::new(),
                    filename: String::new(),
                    size_bytes: 0,
                    bucket: bucket.to_string(),
                    downloads,
                });
            }
            return Ok(out);
        }

        // Civitai / Civitai Red
        let is_red = prov == "civitai_red";
        let mut url = format!(
            "https://civitai.com/api/v1/models?limit=18&page={}&nsfw={}",
            page_num,
            if is_red { "true" } else { "false" }
        );
        if !q.is_empty() {
            url.push_str(&format!("&query={}", url_encode_query(&q)));
        }
        if let Some(mt) = model_type.as_deref().map(str::trim).filter(|s| !s.is_empty() && *s != "all") {
            url.push_str(&format!("&types={}", url_encode_query(mt)));
        }
        let mut headers = vec![("Accept", "application/json".to_string())];
        if let Some(key) = api_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            headers.push(("Authorization", format!("Bearer {}", key)));
        }
        let (code, bytes) = crate::support::curl_request_bytes(
            "GET",
            &url,
            &headers,
            None,
            proxy_url.as_deref(),
            20,
        )?;
        if !(200..300).contains(&code) {
            return Err(format!(
                "Civitai 搜索返回 HTTP {}（国内访问 Civitai 请在设置中配置代理）",
                code
            ));
        }
        let json: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|e| format!("Civitai 响应解析失败: {}", e))?;
        let items = json
            .get("items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let host = if is_red { "https://civitai.red" } else { "https://civitai.com" };
        let key_clean = api_key.as_deref().map(str::trim).unwrap_or("");
        let mut out = Vec::new();
        for item in items {
            let mid = item.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            if mid == 0 {
                continue;
            }
            let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let mtype = item.get("type").and_then(|v| v.as_str()).unwrap_or("Checkpoint").to_string();
            let author = item
                .get("creator")
                .and_then(|c| c.get("username"))
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown")
                .to_string();
            let downloads = item
                .get("stats")
                .and_then(|s| s.get("downloadCount"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0);

            let first_ver = item
                .get("modelVersions")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first());
            let base_model = first_ver
                .and_then(|v| v.get("baseModel"))
                .and_then(|b| b.as_str())
                .unwrap_or("")
                .to_string();
            let cover_url = first_ver
                .and_then(|v| v.get("images"))
                .and_then(|i| i.as_array())
                .and_then(|a| a.first())
                .and_then(|img| img.get("url"))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();

            let primary_file = first_ver
                .and_then(|v| v.get("files"))
                .and_then(|f| f.as_array())
                .and_then(|arr| {
                    arr.iter()
                        .find(|f| f.get("primary").and_then(|p| p.as_bool()).unwrap_or(false))
                        .or_else(|| arr.first())
                });
            let filename = primary_file
                .and_then(|f| f.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let size_bytes = primary_file
                .and_then(|f| f.get("sizeKB"))
                .and_then(|s| s.as_f64())
                .map(|kb| (kb * 1024.0) as u64)
                .unwrap_or(0);
            let mut download_url = primary_file
                .and_then(|f| f.get("downloadUrl"))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if !download_url.is_empty() && !key_clean.is_empty() {
                let sep = if download_url.contains('?') { '&' } else { '?' };
                download_url.push_str(&format!("{}token={}", sep, url_encode_query(key_clean)));
            }

            out.push(OnlineModelResult {
                id: format!("civitai:{}", mid),
                provider: prov.clone(),
                name,
                author,
                model_type: mtype.clone(),
                base_model,
                cover_url,
                page_url: format!("{}/models/{}", host, mid),
                download_url,
                filename,
                size_bytes,
                bucket: map_civitai_type_to_bucket(&mtype).to_string(),
                downloads,
            });
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("在线搜索任务异常: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bucket_and_rel_path_guard_works() {
        assert!(validate_bucket("diffusion_models").is_ok());
        assert!(validate_bucket("snapref").is_ok());
        assert!(validate_bucket("loras").is_ok());
        assert!(validate_bucket("../evil").is_err());

        assert_eq!(
            validate_rel_model_path(r"moss\加速\sft\moss_sft_2step.safetensors").unwrap(),
            "moss/加速/sft/moss_sft_2step.safetensors"
        );
        assert!(validate_rel_model_path("../secret.safetensors").is_err());
        assert!(validate_rel_model_path("C:/Windows/win.ini").is_err());
    }
}
