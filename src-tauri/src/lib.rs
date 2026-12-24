mod comfy_plugins;
mod data_hub;
mod env_bootstrap;
mod image_models;
mod model_downloader;
mod pack_publisher;
mod packs;
mod support;
mod updater;
mod voice_obfuscator;

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const BACKEND_PORT: u16 = 7870;
const SIDECAR_PORT: u16 = 7881;

struct ManagedProcesses {
    backend: Option<Child>,
    sidecar: Option<Child>,
}

static PROCESSES: OnceLock<Mutex<ManagedProcesses>> = OnceLock::new();

fn process_registry() -> &'static Mutex<ManagedProcesses> {
    PROCESSES.get_or_init(|| {
        Mutex::new(ManagedProcesses {
            backend: None,
            sidecar: None,
        })
    })
}

#[derive(Serialize)]
struct ComfyNodeAudit {
    class_type: String,
    exists: bool,
    error: Option<String>,
}

#[derive(Serialize)]
struct ComfyAuditResult {
    reachable: bool,
    gpu_name: Option<String>,
    error: Option<String>,
    nodes: Vec<ComfyNodeAudit>,
}

#[derive(Serialize)]
struct VoiceModelInfo {
    name: String,
    rel_path: String,
    full_path: String,
    size_bytes: u64,
    active: bool,
}

#[derive(Serialize)]
struct VoiceScanResult {
    root_dir: String,
    models_dir: String,
    server_json_path: Option<String>,
    active_model_path: Option<String>,
    models: Vec<VoiceModelInfo>,
    error: Option<String>,
}

#[derive(Serialize, Clone)]
pub(crate) struct ServiceStatusResult {
    pub(crate) backend_running: bool,
    pub(crate) sidecar_running: bool,
    pub(crate) backend_port: u16,
    pub(crate) sidecar_port: u16,
}

#[derive(Serialize, Clone)]
struct ServiceLogEvent {
    source: String,
    level: String,
    message: String,
}

#[derive(Deserialize)]
struct ComfyAuditArgs {
    origin: String,
    nodes: Vec<String>,
}

pub(crate) fn emit_service_log(app: &AppHandle, level: &str, message: impl Into<String>) {
    let _ = app.emit(
        "service-log",
        ServiceLogEvent {
            source: "tts".to_string(),
            level: level.to_string(),
            message: message.into(),
        },
    );
}

fn infer_log_level(line: &str, is_stderr: bool) -> &'static str {
    let lower = line.to_ascii_lowercase();
    if lower.contains("error")
        || lower.contains("fatal")
        || lower.contains("traceback")
        || lower.contains("exception")
        || lower.contains("failed")
        || line.contains("失败")
        || line.contains("错误")
    {
        "error"
    } else if lower.contains("warn") || line.contains("警告") {
        "warn"
    } else if is_stderr {
        "info"
    } else {
        "info"
    }
}

fn is_noisy_health_access_log(line: &str) -> bool {
    line.contains("\"GET /health HTTP/1.") && line.contains(" 200 ")
}

fn spawn_pipe_reader<R: Read + Send + 'static>(
    app: AppHandle,
    reader: R,
    tag: &'static str,
    is_stderr: bool,
) {
    thread::spawn(move || {
        let mut buf_reader = BufReader::new(reader);
        let mut raw_line = Vec::new();
        loop {
            raw_line.clear();
            match buf_reader.read_until(b'\n', &mut raw_line) {
                Ok(0) => break,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&raw_line);
                    let trimmed = text.trim();
                    if trimmed.is_empty() || is_noisy_health_access_log(trimmed) {
                        continue;
                    }
                    let level = infer_log_level(trimmed, is_stderr);
                    emit_service_log(&app, level, format!("[{}] {}", tag, trimmed));
                }
                Err(_) => break,
            }
        }
    });
}

fn attach_log_pipes(app: &AppHandle, child: &mut Child, tag: &'static str) {
    if let Some(stdout) = child.stdout.take() {
        spawn_pipe_reader(app.clone(), stdout, tag, false);
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_pipe_reader(app.clone(), stderr, tag, true);
    }
}

pub(crate) fn configure_hidden_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn parse_http_origin(origin: &str) -> Result<(String, u16, String), String> {
    let trimmed = origin.trim().trim_end_matches('/');
    let rest = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| "仅支持 http:// 本地或局域网地址".to_string())?;
    let (host_port, base_path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].to_string()),
        None => (rest, String::new()),
    };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) => {
            let parsed = p
                .parse::<u16>()
                .map_err(|_| format!("端口号无效: {}", p))?;
            (h.to_string(), parsed)
        }
        None => (host_port.to_string(), 80),
    };
    if host.is_empty() {
        return Err("主机地址不能为空".to_string());
    }
    Ok((host, port, base_path))
}

fn decode_chunked_body(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < raw.len() {
        let Some(rel_crlf) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            break;
        };
        let size_line = String::from_utf8_lossy(&raw[pos..pos + rel_crlf]);
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let Ok(chunk_size) = usize::from_str_radix(hex_part, 16) else {
            break;
        };
        pos += rel_crlf + 2;
        if chunk_size == 0 {
            break;
        }
        if pos + chunk_size > raw.len() {
            out.extend_from_slice(&raw[pos..]);
            break;
        }
        out.extend_from_slice(&raw[pos..pos + chunk_size]);
        pos += chunk_size;
        if pos + 2 <= raw.len() && &raw[pos..pos + 2] == b"\r\n" {
            pos += 2;
        }
    }
    out
}

fn http_get_json(origin: &str, path: &str, timeout_ms: u64) -> Result<serde_json::Value, String> {
    let (host, port, base_path) = parse_http_origin(origin)?;
    let addr_str = format!("{}:{}", host, port);
    let addr = addr_str
        .to_socket_addrs()
        .map_err(|e| format!("地址解析失败: {}", e))?
        .next()
        .ok_or_else(|| "无法解析目标主机".to_string())?;

    let timeout = Duration::from_millis(timeout_ms);
    let mut stream =
        TcpStream::connect_timeout(&addr, timeout).map_err(|e| format!("连接失败: {}", e))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let full_path = format!("{}{}", base_path, path);
    let req = format!(
        "GET {} HTTP/1.1\r\nHost: {}:{}\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
        full_path, host, port
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("发送请求失败: {}", e))?;

    let mut buf = Vec::new();
    stream
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取响应失败: {}", e))?;

    let header_end = buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "HTTP 响应格式无效".to_string())?;

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let status_line = header_str.lines().next().unwrap_or("");
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    if !(200..300).contains(&status_code) {
        return Err(format!("HTTP {}", status_code));
    }

    let is_chunked = header_str.lines().any(|l| {
        l.to_ascii_lowercase().starts_with("transfer-encoding:")
            && l.to_ascii_lowercase().contains("chunked")
    });

    let raw_body = &buf[header_end + 4..];
    let body_bytes = if is_chunked {
        decode_chunked_body(raw_body)
    } else {
        raw_body.to_vec()
    };

    serde_json::from_slice(&body_bytes).map_err(|e| format!("JSON 解析失败: {}", e))
}

fn http_health_ok(port: u16, timeout_ms: u64) -> bool {
    let addr_str = format!("127.0.0.1:{}", port);
    let Ok(mut addrs) = addr_str.to_socket_addrs() else {
        return false;
    };
    let Some(addr) = addrs.next() else {
        return false;
    };
    let timeout = Duration::from_millis(timeout_ms);
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let req = format!(
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        port
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }

    let mut buf = [0u8; 256];
    let Ok(n) = stream.read(&mut buf) else {
        return false;
    };
    if n == 0 {
        return false;
    }
    let head = String::from_utf8_lossy(&buf[..n]);
    let status_code = head
        .lines()
        .next()
        .unwrap_or("")
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    (200..300).contains(&status_code)
}

fn tcp_port_open(port: u16, timeout_ms: u64) -> bool {
    let addr_str = format!("127.0.0.1:{}", port);
    let Ok(mut addrs) = addr_str.to_socket_addrs() else {
        return false;
    };
    let Some(addr) = addrs.next() else {
        return false;
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(timeout_ms)).is_ok()
}

pub(crate) fn probe_service_status() -> ServiceStatusResult {
    // 常规 5 秒状态轮询仅做轻量 TCP 端口探测，避免向侧车/后端高频发送 HTTP /health 刷屏日志
    ServiceStatusResult {
        backend_running: tcp_port_open(BACKEND_PORT, 350),
        sidecar_running: tcp_port_open(SIDECAR_PORT, 350),
        backend_port: BACKEND_PORT,
        sidecar_port: SIDECAR_PORT,
    }
}

fn kill_image_by_name(image_name: &str) {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/IM", image_name])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_hidden_command(&mut cmd);
        let _ = cmd.status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = image_name;
    }
}

pub(crate) fn stop_managed_backend() {
    if let Ok(mut guard) = process_registry().lock() {
        if let Some(mut child) = guard.backend.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    kill_image_by_name("audiocpp_server.exe");
}

pub(crate) fn stop_managed_sidecar() {
    if let Ok(mut guard) = process_registry().lock() {
        if let Some(mut child) = guard.sidecar.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    kill_image_by_name("moonvoice-sidecar.exe");
}

pub(crate) fn spawn_and_wait_backend(app: &AppHandle, root: &Path) -> Result<(), String> {
    if http_health_ok(BACKEND_PORT, 600) {
        emit_service_log(app, "info", "语音推理后端 (:7870) 已在运行，直接复用");
        return Ok(());
    }

    let backend_dir = root.join("backend");
    let backend_exe = backend_dir.join("runtime").join("audiocpp_server.exe");
    let server_json = backend_dir.join("server.json");

    if !backend_exe.is_file() {
        return Err(format!("未找到语音推理程序: {}", backend_exe.display()));
    }
    if !server_json.is_file() {
        return Err(format!("未找到后端配置文件: {}", server_json.display()));
    }

    emit_service_log(
        app,
        "info",
        "正在启动语音推理后端 (audiocpp_server.exe --config server.json)，模型加载约需 15~60 秒...",
    );

    let mut cmd = Command::new(&backend_exe);
    cmd.args(["--config", "server.json"])
        .current_dir(&backend_dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("拉起 audiocpp_server.exe 失败: {}", e))?;
    attach_log_pipes(app, &mut child, "backend");

    {
        let mut guard = process_registry()
            .lock()
            .map_err(|_| "进程状态锁异常".to_string())?;
        if let Some(mut old) = guard.backend.replace(child) {
            let _ = old.kill();
            let _ = old.wait();
        }
    }

    let deadline = Instant::now() + Duration::from_secs(120);
    while Instant::now() < deadline {
        if START_CANCELLED.load(Ordering::SeqCst) {
            stop_managed_backend();
            emit_service_log(app, "info", "已手动终止语音推理后端启动");
            return Err("已手动终止启动".to_string());
        }
        if http_health_ok(BACKEND_PORT, 700) {
            emit_service_log(app, "info", "语音推理后端 (:7870) 健康检查通过，已就绪");
            return Ok(());
        }

        if let Ok(mut guard) = process_registry().lock() {
            if let Some(ref mut proc_child) = guard.backend {
                if let Ok(Some(exit_status)) = proc_child.try_wait() {
                    guard.backend = None;
                    return Err(format!(
                        "语音推理后端启动后提前退出（退出码: {}），请检查显存占用或路径是否包含中文",
                        exit_status
                    ));
                }
            }
        }

        thread::sleep(Duration::from_millis(800));
    }

    Err("等待语音推理后端 (:7870) 就绪超时（120秒），请检查显卡显存或运行日志".to_string())
}

pub(crate) fn spawn_and_wait_sidecar(app: &AppHandle, root: &Path, lan_mode: bool) -> Result<(), String> {
    if tcp_port_open(SIDECAR_PORT, 400) {
        emit_service_log(app, "info", "侧车网关 (:7881) 已在运行，直接复用");
        return Ok(());
    }

    let sidecar_dir = root.join("sidecar");
    let sidecar_exe = sidecar_dir.join("moonvoice-sidecar.exe");
    let data_dir = root.join("data");

    if !sidecar_exe.is_file() {
        return Err(format!("未找到侧车网关程序: {}", sidecar_exe.display()));
    }

    let mode_label = if lan_mode {
        "局域网模式 0.0.0.0:7881"
    } else {
        "仅本机 127.0.0.1:7881"
    };
    emit_service_log(
        app,
        "info",
        format!("正在启动侧车网关 (moonvoice-sidecar.exe · {})...", mode_label),
    );

    let mut cmd = Command::new(&sidecar_exe);
    if lan_mode {
        cmd.args([
            "--host",
            "0.0.0.0",
            "--allow-origin",
            "http://tauri.localhost",
        ]);
    }
    cmd.arg("--data-dir")
        .arg(&data_dir)
        .current_dir(&sidecar_dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("拉起 moonvoice-sidecar.exe 失败: {}", e))?;
    attach_log_pipes(app, &mut child, "sidecar");

    {
        let mut guard = process_registry()
            .lock()
            .map_err(|_| "进程状态锁异常".to_string())?;
        if let Some(mut old) = guard.sidecar.replace(child) {
            let _ = old.kill();
            let _ = old.wait();
        }
    }

    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if START_CANCELLED.load(Ordering::SeqCst) {
            stop_managed_sidecar();
            emit_service_log(app, "info", "已手动终止侧车网关启动");
            return Err("已手动终止启动".to_string());
        }
        if tcp_port_open(SIDECAR_PORT, 400) {
            emit_service_log(app, "info", "侧车网关 (:7881) 已监听就绪");
            return Ok(());
        }

        if let Ok(mut guard) = process_registry().lock() {
            if let Some(ref mut proc_child) = guard.sidecar {
                if let Ok(Some(exit_status)) = proc_child.try_wait() {
                    guard.sidecar = None;
                    return Err(format!(
                        "侧车网关启动后提前退出（退出码: {}），请查看运行日志",
                        exit_status
                    ));
                }
            }
        }

        thread::sleep(Duration::from_millis(500));
    }

    Err("等待侧车网关 (:7881) 就绪超时（30秒）".to_string())
}

#[tauri::command]
async fn get_service_status() -> ServiceStatusResult {
    tauri::async_runtime::spawn_blocking(probe_service_status)
        .await
        .unwrap_or(ServiceStatusResult {
            backend_running: false,
            sidecar_running: false,
            backend_port: BACKEND_PORT,
            sidecar_port: SIDECAR_PORT,
        })
}

fn check_firewall_7881(_root: &Path) -> String {
    #[cfg(target_os = "windows")]
    {
        // 1. 极速路径（~80ms）：直接按规则名查 MoonVoice-LAN-7881，避免 PowerShell Get-NetFirewallRule 枚举全部规则耗时 40+ 秒
        let mut fast = Command::new("netsh.exe");
        fast.args([
            "advfirewall",
            "firewall",
            "show",
            "rule",
            "name=MoonVoice-LAN-7881",
        ]);
        configure_hidden_command(&mut fast);
        if let Ok(out) = fast.output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            let has_port = txt.contains("7881");
            let is_enabled = txt.contains("Yes") || txt.contains("是");
            let is_allow = txt.contains("Allow") || txt.contains("允许");
            if has_port && is_enabled && is_allow {
                return "yes".to_string();
            }
        }

        // 2. 兜底路径（~0.9s）：用 netsh 枚举全部入站规则，兼容用户自己或其他程序添加的 7881 放行规则
        let mut all = Command::new("netsh.exe");
        all.args(["advfirewall", "firewall", "show", "rule", "name=all", "dir=in"]);
        configure_hidden_command(&mut all);
        if let Ok(out) = all.output() {
            let txt = String::from_utf8_lossy(&out.stdout);
            for block in txt.split("\r\n\r\n") {
                if !block.contains("7881") {
                    continue;
                }
                let has_tcp = block.contains("TCP");
                let is_enabled = block.contains("Yes") || block.contains("是");
                let is_allow = block.contains("Allow") || block.contains("允许");
                if has_tcp && is_enabled && is_allow {
                    return "yes".to_string();
                }
            }
        }
        return "no".to_string();
    }
    #[cfg(not(target_os = "windows"))]
    {
        "yes".to_string()
    }
}

fn ensure_firewall_allowed_sync(app: &AppHandle, root: &Path) -> Result<String, String> {
    let status_before = check_firewall_7881(root);
    if status_before == "yes" || status_before == "yes-any" {
        return Ok("Windows 防火墙 (TCP 7881) 已放行".to_string());
    }

    let fw_script = root.join("_firewall.ps1");
    emit_service_log(app, "info", "检测到 7881 防火墙未放行，正在请求管理员权限自动放行...");

    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("powershell.exe");
        if fw_script.is_file() {
            let script_path = fw_script.to_string_lossy().replace('\'', "''");
            let ps_cmd = format!(
                "Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'",
                script_path
            );
            cmd.args(["-NoProfile", "-Command", &ps_cmd]);
        } else {
            let ps_cmd = "Start-Process -FilePath 'netsh.exe' -Verb RunAs -Wait -ArgumentList 'advfirewall','firewall','add','rule','name=MoonVoice-LAN-7881','dir=in','action=allow','protocol=TCP','localport=7881','remoteip=localsubnet'";
            cmd.args(["-NoProfile", "-Command", ps_cmd]);
        }
        configure_hidden_command(&mut cmd);
        let status = cmd
            .status()
            .map_err(|e| format!("拉起 UAC 提权失败: {}", e))?;
        if !status.success() {
            return Err("管理员授权被取消或执行失败".to_string());
        }

        let after = check_firewall_7881(root);
        if after == "yes" || after == "yes-any" {
            emit_service_log(app, "info", "Windows 防火墙 7881 端口入站规则已放行");
            return Ok("已放行 Windows 防火墙 (TCP 7881)".to_string());
        }
        return Err("防火墙检测仍显示未放行，请确认已同意 UAC 提权".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = fw_script;
        Ok("已放行防火墙".to_string())
    }
}

#[tauri::command]
async fn check_firewall_status(root_dir: String) -> String {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        check_firewall_7881(&root)
    })
    .await
    .unwrap_or_else(|_| "no".to_string())
}

#[tauri::command]
async fn start_voice_service(
    app: AppHandle,
    root_dir: String,
    lan_mode: bool,
    auto_firewall: Option<bool>,
) -> Result<ServiceStatusResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        START_CANCELLED.store(false, Ordering::SeqCst);
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }
        if lan_mode && auto_firewall.unwrap_or(true) {
            if let Err(err) = ensure_firewall_allowed_sync(&app, &root) {
                emit_service_log(
                    &app,
                    "warn",
                    format!("自动放行防火墙未完成（不影响本机运行）：{}", err),
                );
            }
        }
        if START_CANCELLED.load(Ordering::SeqCst) {
            return Err("已手动终止启动".to_string());
        }
        // 1. 先启动 :7881 控制台底座（秒级就绪，保证纯生图/图坊/酒馆连接不依赖语音模型）
        spawn_and_wait_sidecar(&app, &root, lan_mode)?;
        if START_CANCELLED.load(Ordering::SeqCst) {
            stop_managed_sidecar();
            return Err("已手动终止启动".to_string());
        }
        // 2. 检测本地是否存在语音模型：有模型再启动 :7870 语音推理；无模型则自动进入「仅底座运行」态
        let scan = scan_voice_models_sync(root.to_string_lossy().to_string());
        if scan.models.is_empty() {
            emit_service_log(
                &app,
                "info",
                "未检测到本地声音模型，已跳过语音推理后端 (:7870)，当前以「仅底座运行」模式服务酒馆与 ComfyUI 生图",
            );
            return Ok(probe_service_status());
        }
        spawn_and_wait_backend(&app, &root)?;
        if START_CANCELLED.load(Ordering::SeqCst) {
            stop_managed_backend();
            stop_managed_sidecar();
            return Err("已手动终止启动".to_string());
        }
        Ok(probe_service_status())
    })
    .await
    .map_err(|e| format!("启动任务执行失败: {}", e))?
}

#[tauri::command]
async fn stop_voice_service(app: AppHandle) -> Result<ServiceStatusResult, String> {
    START_CANCELLED.store(true, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        emit_service_log(&app, "info", "正在停止侧车网关 (:7881) 与语音推理后端 (:7870)...");
        stop_managed_sidecar();
        stop_managed_backend();
        thread::sleep(Duration::from_millis(400));
        emit_service_log(&app, "info", "语音服务与侧车已停止");
        Ok(probe_service_status())
    })
    .await
    .map_err(|e| format!("停止任务执行失败: {}", e))?
}

#[tauri::command]
async fn restart_voice_backend(
    app: AppHandle,
    root_dir: String,
) -> Result<ServiceStatusResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }
        emit_service_log(&app, "info", "正在热重启语音推理后端 (:7870) 以加载新模型...");
        stop_managed_backend();
        thread::sleep(Duration::from_millis(700));
        spawn_and_wait_backend(&app, &root)?;
        Ok(probe_service_status())
    })
    .await
    .map_err(|e| format!("重启任务执行失败: {}", e))?
}

fn is_non_lan_or_tunnel_ipv4(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    // 127.0.0.0/8 loopback, 0.0.0.0/8, 169.254.0.0/16 APIPA
    if ip.is_loopback() || ip.is_unspecified() || ip.is_link_local() {
        return true;
    }
    // 198.18.0.0/15 (Clash/Mihomo/FlClash TUN Fake-IP 网段)
    if o[0] == 198 && (o[1] == 18 || o[1] == 19) {
        return true;
    }
    // 100.64.0.0/10 (Tailscale / CGNAT)
    if o[0] == 100 && (o[1] & 0b1100_0000) == 64 {
        return true;
    }
    false
}

fn is_virtual_interface_alias(alias: &str) -> bool {
    let lower = alias.to_ascii_lowercase();
    for kw in [
        "clash",
        "mihomo",
        "wintun",
        "tun",
        "tap",
        "tailscale",
        "zerotier",
        "wireguard",
        "vethernet",
        "wsl",
        "hyper-v",
        "vmware",
        "virtualbox",
        "vbox",
        "docker",
        "bluetooth",
        "loopback",
        "npcap",
    ] {
        if lower.contains(kw) {
            return true;
        }
    }
    alias.contains("蓝牙") || alias.contains("本地连接*")
}

fn score_lan_candidate(alias: &str, ip: std::net::Ipv4Addr, prefix_origin: &str) -> Option<i32> {
    if is_non_lan_or_tunnel_ipv4(ip) || is_virtual_interface_alias(alias) {
        return None;
    }
    let o = ip.octets();
    let mut score: i32 = 0;

    // 私有局域网段优先
    if o[0] == 192 && o[1] == 168 {
        // 避开 Windows 移动热点 ICS 默认网段 (192.168.137.1) 与 VirtualBox (192.168.56.x)
        if (o[2] == 137 && o[3] == 1) || o[2] == 56 {
            score += 5;
        } else {
            score += 45;
        }
    } else if o[0] == 10 {
        score += 35;
    } else if o[0] == 172 && (16..=31).contains(&o[1]) {
        score += 25;
    } else {
        score += 5;
    }

    if prefix_origin.eq_ignore_ascii_case("Dhcp") {
        score += 40;
    } else if prefix_origin.eq_ignore_ascii_case("Manual") {
        score += 10;
    }

    let lower = alias.to_ascii_lowercase();
    if lower.contains("wlan")
        || lower.contains("wi-fi")
        || lower.contains("wifi")
        || lower.contains("ethernet")
        || alias.contains("以太网")
        || alias.contains("无线")
    {
        score += 15;
    }

    Some(score)
}

#[cfg(target_os = "windows")]
fn detect_windows_physical_lan_ip() -> Option<String> {
    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-Command",
        "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.AddressState -eq 'Preferred' } | ForEach-Object { \"$($_.InterfaceAlias)|$($_.IPAddress)|$($_.PrefixOrigin)\" }",
    ]);
    configure_hidden_command(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut best: Option<(i32, String)> = None;
    for line in text.lines() {
        let parts: Vec<&str> = line.trim().split('|').collect();
        if parts.len() < 3 {
            continue;
        }
        let alias = parts[0].trim();
        let ip_str = parts[1].trim();
        let origin = parts[2].trim();
        let Ok(ip) = ip_str.parse::<std::net::Ipv4Addr>() else {
            continue;
        };
        if let Some(score) = score_lan_candidate(alias, ip, origin) {
            if best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
                best = Some((score, ip.to_string()));
            }
        }
    }
    best.map(|(_, ip)| ip)
}

#[tauri::command]
fn get_lan_ip() -> String {
    #[cfg(target_os = "windows")]
    {
        if let Some(ip) = detect_windows_physical_lan_ip() {
            return ip;
        }
    }

    for target in ["8.8.8.8:80", "223.5.5.5:80", "114.114.114.114:80"] {
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect(target).is_ok() {
                if let Ok(local) = socket.local_addr() {
                    if let std::net::IpAddr::V4(v4) = local.ip() {
                        if !is_non_lan_or_tunnel_ipv4(v4) {
                            return v4.to_string();
                        }
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

#[tauri::command]
async fn allow_firewall(app: AppHandle, root_dir: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        let fw_script = root.join("_firewall.ps1");
        let check_script = root.join("_checkfw.ps1");

        emit_service_log(&app, "info", "正在请求管理员权限放行 TCP 7881 防火墙入站规则...");

        #[cfg(target_os = "windows")]
        {
            let mut cmd = Command::new("powershell.exe");
            if fw_script.is_file() {
                let script_path = fw_script.to_string_lossy().replace('\'', "''");
                let ps_cmd = format!(
                    "Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'",
                    script_path
                );
                cmd.args(["-NoProfile", "-Command", &ps_cmd]);
            } else {
                let ps_cmd = "Start-Process -FilePath 'netsh.exe' -Verb RunAs -Wait -ArgumentList 'advfirewall','firewall','add','rule','name=MoonVoice-LAN-7881','dir=in','action=allow','protocol=TCP','localport=7881','remoteip=localsubnet'";
                cmd.args(["-NoProfile", "-Command", ps_cmd]);
            }
            configure_hidden_command(&mut cmd);
            let status = cmd
                .status()
                .map_err(|e| format!("拉起 UAC 提权失败: {}", e))?;
            if !status.success() {
                return Err("管理员授权被取消或执行失败".to_string());
            }

            if check_script.is_file() {
                let mut check_cmd = Command::new("powershell.exe");
                check_cmd.args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    &check_script.to_string_lossy(),
                ]);
                configure_hidden_command(&mut check_cmd);
                if let Ok(output) = check_cmd.output() {
                    let result = String::from_utf8_lossy(&output.stdout).trim().to_string();
                    if result == "yes" || result == "yes-any" {
                        emit_service_log(&app, "info", "Windows 防火墙 7881 端口入站规则已放行");
                        return Ok("已放行 Windows 防火墙 (TCP 7881)".to_string());
                    }
                    return Err("防火墙检测仍显示未放行，请确认已同意 UAC 提权".to_string());
                }
            }
        }

        emit_service_log(&app, "info", "已提交 Windows 防火墙 7881 放行请求");
        Ok("已放行 Windows 防火墙 (TCP 7881)".to_string())
    })
    .await
    .map_err(|e| format!("防火墙任务执行失败: {}", e))?
}

#[tauri::command]
async fn audit_comfyui(args: ComfyAuditArgs) -> ComfyAuditResult {
    tauri::async_runtime::spawn_blocking(move || {
        let origin = args.origin.trim().trim_end_matches('/').to_string();
        let timeout_ms = if args.nodes.is_empty() { 800 } else { 3500 };
        let stats = match http_get_json(&origin, "/system_stats", timeout_ms) {
            Ok(v) => v,
            Err(err) => {
                return ComfyAuditResult {
                    reachable: false,
                    gpu_name: None,
                    error: Some(err),
                    nodes: Vec::new(),
                };
            }
        };

        let gpu_name = stats
            .get("devices")
            .and_then(|d| d.as_array())
            .and_then(|arr| arr.first())
            .and_then(|dev| dev.get("name"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string())
            .or_else(|| {
                stats
                    .get("system")
                    .and_then(|s| s.get("os"))
                    .and_then(|o| o.as_str())
                    .map(|s| s.to_string())
            });

        let mut nodes_out = Vec::with_capacity(args.nodes.len());
        for class_type in args.nodes {
            let endpoint = format!("/object_info/{}", class_type);
            match http_get_json(&origin, &endpoint, 3500) {
                Ok(json) => {
                    let exists = json.get(&class_type).is_some();
                    nodes_out.push(ComfyNodeAudit {
                        class_type,
                        exists,
                        error: None,
                    });
                }
                Err(err) => {
                    nodes_out.push(ComfyNodeAudit {
                        class_type,
                        exists: false,
                        error: Some(err),
                    });
                }
            }
        }

        ComfyAuditResult {
            reachable: true,
            gpu_name,
            error: None,
            nodes: nodes_out,
        }
    })
    .await
    .unwrap_or(ComfyAuditResult {
        reachable: false,
        gpu_name: None,
        error: Some("体检任务异常".to_string()),
        nodes: Vec::new(),
    })
}

fn collect_model_files(dir: &Path, base_dir: &Path, out: &mut Vec<(String, PathBuf, u64)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_model_files(&path, base_dir, out);
        } else if path.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if matches!(ext.as_str(), "gguf" | "safetensors" | "onnx" | "pt" | "pth" | "ckpt") {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let rel = path
                    .strip_prefix(base_dir)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                out.push((rel, path, size));
            }
        }
    }
}

#[tauri::command]
async fn scan_voice_models(root_dir: String) -> VoiceScanResult {
    tauri::async_runtime::spawn_blocking(move || scan_voice_models_sync(root_dir))
        .await
        .unwrap_or_else(|_| VoiceScanResult {
            root_dir: String::new(),
            models_dir: String::new(),
            server_json_path: None,
            active_model_path: None,
            models: Vec::new(),
            error: Some("扫描任务异常".to_string()),
        })
}

fn scan_voice_models_sync(root_dir: String) -> VoiceScanResult {
    let root = PathBuf::from(root_dir.trim());
    if !root.exists() {
        return VoiceScanResult {
            root_dir,
            models_dir: String::new(),
            server_json_path: None,
            active_model_path: None,
            models: Vec::new(),
            error: Some("目录不存在，请检查路径是否正确".to_string()),
        };
    }

    let backend_dir = root.join("backend");
    let server_json = backend_dir.join("server.json");
    let (models_dir, rel_base) = if backend_dir.join("models").is_dir() {
        (backend_dir.join("models"), backend_dir.clone())
    } else if root.join("models").is_dir() {
        (root.join("models"), root.clone())
    } else {
        (root.clone(), root.clone())
    };

    let active_model_path = if server_json.is_file() {
        fs::read_to_string(&server_json)
            .ok()
            .and_then(|txt| serde_json::from_str::<serde_json::Value>(&txt).ok())
            .and_then(|v| {
                v.get("models")
                    .and_then(|m| m.as_array())
                    .and_then(|arr| arr.first())
                    .and_then(|first| first.get("path"))
                    .and_then(|p| p.as_str())
                    .map(|s| s.replace('\\', "/"))
            })
    } else {
        None
    };

    let mut found = Vec::new();
    collect_model_files(&models_dir, &rel_base, &mut found);
    found.sort_by(|a, b| a.0.cmp(&b.0));

    let models = found
        .into_iter()
        .map(|(rel_path, full_path, size_bytes)| {
            let name = full_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&rel_path)
                .to_string();
            let active = active_model_path
                .as_deref()
                .map(|ap| ap.eq_ignore_ascii_case(&rel_path))
                .unwrap_or(false);
            VoiceModelInfo {
                name,
                rel_path,
                full_path: full_path.to_string_lossy().to_string(),
                size_bytes,
                active,
            }
        })
        .collect();

    VoiceScanResult {
        root_dir: root.to_string_lossy().to_string(),
        models_dir: models_dir.to_string_lossy().to_string(),
        server_json_path: if server_json.is_file() {
            Some(server_json.to_string_lossy().to_string())
        } else {
            None
        },
        active_model_path,
        models,
        error: None,
    }
}

#[tauri::command]
fn select_voice_model(root_dir: String, model_rel_path: String) -> Result<String, String> {
    let server_json = PathBuf::from(root_dir.trim())
        .join("backend")
        .join("server.json");
    if !server_json.is_file() {
        return Err(format!("未找到配置文件: {}", server_json.display()));
    }
    let content = fs::read_to_string(&server_json)
        .map_err(|e| format!("读取 server.json 失败: {}", e))?;
    let mut json: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("解析 server.json 失败: {}", e))?;

    let normalized = model_rel_path.replace('\\', "/");
    let first_model = json
        .get_mut("models")
        .and_then(|m| m.as_array_mut())
        .and_then(|arr| arr.first_mut())
        .and_then(|obj| obj.as_object_mut())
        .ok_or_else(|| "server.json 中缺少 models[0] 配置项".to_string())?;

    first_model.insert("path".to_string(), serde_json::Value::String(normalized.clone()));

    let formatted = serde_json::to_string_pretty(&json)
        .map_err(|e| format!("序列化 server.json 失败: {}", e))?;
    fs::write(&server_json, format!("{}\n", formatted))
        .map_err(|e| format!("写入 server.json 失败: {}", e))?;

    Ok(normalized)
}

#[derive(Serialize)]
struct DetectedRootResult {
    root_dir: String,
    is_portable: bool,
    has_backend: bool,
    has_sidecar: bool,
    source: String,
}

fn has_backend_binary(root: &Path) -> bool {
    root.join("backend")
        .join("runtime")
        .join("audiocpp_server.exe")
        .is_file()
}

fn has_sidecar_binary(root: &Path) -> bool {
    root.join("sidecar")
        .join("moonvoice-sidecar.exe")
        .is_file()
}

#[tauri::command]
fn detect_default_voice_root(saved_root: Option<String>) -> DetectedRootResult {
    // 1. 便携绿色整合包优先：检查 MoonDock.exe 同级目录及其父目录
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let candidates = [Some(exe_dir), exe_dir.parent()];
            for cand in candidates.into_iter().flatten() {
                let hb = has_backend_binary(cand);
                let hs = has_sidecar_binary(cand);
                if hb || hs {
                    crate::updater::record_last_install_dir(cand);
                    return DetectedRootResult {
                        root_dir: cand.to_string_lossy().to_string(),
                        is_portable: true,
                        has_backend: hb,
                        has_sidecar: hs,
                        source: "portable".to_string(),
                    };
                }
            }
        }
    }

    // 2. 用户之前保存的有效目录
    if let Some(saved) = saved_root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(saved);
        let hb = has_backend_binary(&p);
        let hs = has_sidecar_binary(&p);
        if p.is_dir() && (hb || hs) {
            return DetectedRootResult {
                root_dir: p.to_string_lossy().to_string(),
                is_portable: false,
                has_backend: hb,
                has_sidecar: hs,
                source: "saved".to_string(),
            };
        }
    }

    // 3. 常见历史/默认安装路径兜底
    let mut fallbacks: Vec<PathBuf> = vec![
        PathBuf::from(r"E:\C\MoonVoice"),
        PathBuf::from(r"D:\MoonVoice"),
        PathBuf::from(r"C:\MoonVoice"),
    ];
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            fallbacks.push(PathBuf::from(profile).join("MoonVoice"));
        }
    }
    for cand in fallbacks {
        if cand.is_dir() {
            let hb = has_backend_binary(&cand);
            let hs = has_sidecar_binary(&cand);
            if hb || hs {
                return DetectedRootResult {
                    root_dir: cand.to_string_lossy().to_string(),
                    is_portable: false,
                    has_backend: hb,
                    has_sidecar: hs,
                    source: "auto_detected".to_string(),
                };
            }
        }
    }

    // 4. 均未发现时，优先返回用户已保存值，否则返回可执行文件同级目录
    if let Some(saved) = saved_root.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return DetectedRootResult {
            root_dir: saved.to_string(),
            is_portable: false,
            has_backend: false,
            has_sidecar: false,
            source: "fallback_saved".to_string(),
        };
    }

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from(r"D:\MoonVoice"));

    DetectedRootResult {
        root_dir: exe_dir.to_string_lossy().to_string(),
        is_portable: true,
        has_backend: false,
        has_sidecar: false,
        source: "fallback_exe_dir".to_string(),
    }
}

static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(true);
static QUITTING: AtomicBool = AtomicBool::new(false);
static START_CANCELLED: AtomicBool = AtomicBool::new(false);
static LOG_POPOUT_ACTIVE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone)]
struct SavedWindowGeom {
    maximized: bool,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
}

static SAVED_WINDOW_GEOM: OnceLock<Mutex<Option<SavedWindowGeom>>> = OnceLock::new();

fn saved_window_geom() -> &'static Mutex<Option<SavedWindowGeom>> {
    SAVED_WINDOW_GEOM.get_or_init(|| Mutex::new(None))
}

fn restore_window_from_log_popout_sync(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(920.0, 600.0))));
        let saved = saved_window_geom().lock().ok().and_then(|mut g| g.take());
        if let Some(geom) = saved {
            if geom.maximized {
                let _ = win.maximize();
            } else {
                let _ = win.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
                    geom.width,
                    geom.height,
                )));
                let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
                    geom.x,
                    geom.y,
                )));
            }
        } else {
            let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(1080.0, 700.0)));
            let _ = win.center();
        }
    }
    LOG_POPOUT_ACTIVE.store(false, Ordering::SeqCst);
}

fn show_main_window(app: &AppHandle) {
    if LOG_POPOUT_ACTIVE.load(Ordering::SeqCst) {
        restore_window_from_log_popout_sync(app);
        let _ = app.emit("moondock-exit-log-popout", ());
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn enter_log_popout(app: AppHandle) -> Result<(), String> {
    let Some(win) = app.get_webview_window("main") else {
        return Err("未找到主窗口".to_string());
    };
    if !LOG_POPOUT_ACTIVE.load(Ordering::SeqCst) {
        let maximized = win.is_maximized().unwrap_or(false);
        if maximized {
            let _ = win.unmaximize();
        }
        let size = win
            .inner_size()
            .unwrap_or(tauri::PhysicalSize::new(1080, 700));
        let pos = win
            .outer_position()
            .unwrap_or(tauri::PhysicalPosition::new(120, 120));
        if let Ok(mut guard) = saved_window_geom().lock() {
            *guard = Some(SavedWindowGeom {
                maximized,
                width: size.width,
                height: size.height,
                x: pos.x,
                y: pos.y,
            });
        }
    }
    let _ = win.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(520.0, 300.0))));
    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(740.0, 420.0)));
    LOG_POPOUT_ACTIVE.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
fn exit_log_popout(app: AppHandle) -> Result<(), String> {
    restore_window_from_log_popout_sync(&app);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn hide_log_popout_to_tray(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
    Ok(())
}

fn hide_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

#[tauri::command]
fn set_close_to_tray(enabled: bool) {
    CLOSE_TO_TRAY.store(enabled, Ordering::SeqCst);
}

#[tauri::command]
fn get_close_to_tray() -> bool {
    CLOSE_TO_TRAY.load(Ordering::SeqCst)
}

fn cleanup_tray_icon(app: &AppHandle) {
    if let Some(tray) = app.remove_tray_by_id("moondock-tray") {
        let _ = tray.set_visible(false);
    }
}

pub(crate) fn request_clean_exit(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    stop_managed_sidecar();
    stop_managed_backend();
    cleanup_tray_icon(app);
    app.exit(0);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    request_clean_exit(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "tray_show", "显示 MoonDock", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "tray_hide", "隐藏到托盘", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(
                app,
                "tray_quit",
                "退出 MoonDock（停止服务）",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(app, &[&show_item, &hide_item, &sep, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("moondock-tray")
                .tooltip("MoonDock · 月坞")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "tray_show" => show_main_window(app),
                    "tray_hide" => hide_main_window(app),
                    "tray_quit" => {
                        request_clean_exit(app);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _tray = tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !QUITTING.load(Ordering::SeqCst) && CLOSE_TO_TRAY.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    stop_managed_sidecar();
                    stop_managed_backend();
                    cleanup_tray_icon(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            audit_comfyui,
            detect_default_voice_root,
            set_close_to_tray,
            get_close_to_tray,
            enter_log_popout,
            exit_log_popout,
            hide_log_popout_to_tray,
            quit_app,
            scan_voice_models,
            select_voice_model,
            model_downloader::list_voice_model_catalog,
            model_downloader::get_model_download_status,
            model_downloader::start_voice_model_download,
            model_downloader::cancel_voice_model_download,
            model_downloader::clear_model_download_part,
            env_bootstrap::get_env_bootstrap_status,
            env_bootstrap::start_env_bootstrap,
            env_bootstrap::cancel_env_bootstrap,
            image_models::pick_comfyui_dir,
            image_models::pick_comfy_model_file,
            image_models::scan_comfy_models,
            image_models::get_image_model_download_status,
            image_models::start_image_model_download,
            image_models::cancel_image_model_download,
            image_models::clear_image_model_part,
            image_models::fetch_ecosystem_json,
            image_models::fetch_bilibili_up_info,
            image_models::search_online_models,
            comfy_plugins::scan_comfy_plugins,
            comfy_plugins::check_comfy_plugin_updates,
            comfy_plugins::install_comfy_plugin,
            comfy_plugins::detect_running_comfy_root,
            comfy_plugins::pick_comfy_launcher,
            comfy_plugins::resolve_comfy_launcher,
            comfy_plugins::launch_comfy_launcher,
            comfy_plugins::get_launcher_icon,
            comfy_plugins::save_comfy_model_overrides,
            comfy_plugins::fetch_comfy_loras,
            comfy_plugins::fetch_comfy_model_lists,
            packs::list_resource_packs,
            packs::toggle_resource_pack,
            packs::delete_resource_pack,
            packs::inspect_resource_pack,
            packs::read_pack_asset_data_url,
            packs::export_existing_pack,
            packs::update_local_pack_meta,
            packs::import_dropped_files,
            packs::pick_import_pack_files,
            packs::list_exportable_local_assets,
            packs::export_resource_pack,
            packs::export_personal_backup,
            packs::pick_personal_backup_file,
            packs::restore_personal_backup,
            pack_publisher::publish_pack_to_github,
            pack_publisher::check_pack_updates,
            pack_publisher::apply_pack_update,
            voice_obfuscator::unlock_pack_voice_names,
            data_hub::move_scene_audio_track,
            get_service_status,
            start_voice_service,
            stop_voice_service,
            restart_voice_backend,
            get_lan_ip,
            check_firewall_status,
            allow_firewall,
            updater::get_app_version,
            updater::get_updater_state,
            updater::check_for_updates,
            updater::stage_updates,
            updater::apply_staged_update,
            updater::rollback_last_update,
            updater::clear_update_cache,
            updater::skip_current_update_channel,
            updater::upgrade_shell_exe,
            updater::check_portable_relocation,
            updater::pick_existing_install_dir,
            updater::relocate_and_upgrade_existing,
            data_hub::load_local_gallery,
            data_hub::load_local_voices,
            data_hub::load_local_scene_audios,
            data_hub::load_local_styles,
            data_hub::read_data_media_data_url,
            data_hub::create_local_gallery_folder,
            data_hub::rename_local_gallery_item,
            data_hub::delete_local_gallery_item,
            data_hub::set_local_gallery_active_stand,
            data_hub::set_local_gallery_cover,
            data_hub::set_ext_audio_enabled,
            data_hub::update_local_voice_meta,
            data_hub::delete_local_voice_avatar,
            support::fetch_support_config,
            support::fetch_support_image_data_url,
            support::fetch_github_repo_stats,
            support::github_load_session,
            support::github_logout,
            support::github_device_start,
            support::github_device_poll,
            support::github_refresh_session,
            support::github_search_issues,
            support::github_create_issue,
            support::github_list_my_issues,
            support::github_get_issue_comments,
            support::github_add_issue_comment
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
