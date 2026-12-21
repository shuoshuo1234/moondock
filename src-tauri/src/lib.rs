mod data_hub;
mod support;
mod updater;

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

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
                    if trimmed.is_empty() {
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

pub(crate) fn probe_service_status() -> ServiceStatusResult {
    ServiceStatusResult {
        backend_running: http_health_ok(BACKEND_PORT, 600),
        sidecar_running: http_health_ok(SIDECAR_PORT, 600),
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
    if http_health_ok(SIDECAR_PORT, 600) {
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
        if http_health_ok(SIDECAR_PORT, 600) {
            emit_service_log(app, "info", "侧车网关 (:7881) 健康检查通过，服务已完全就绪");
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

#[tauri::command]
async fn start_voice_service(
    app: AppHandle,
    root_dir: String,
    lan_mode: bool,
) -> Result<ServiceStatusResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
        }
        spawn_and_wait_backend(&app, &root)?;
        spawn_and_wait_sidecar(&app, &root, lan_mode)?;
        Ok(probe_service_status())
    })
    .await
    .map_err(|e| format!("启动任务执行失败: {}", e))?
}

#[tauri::command]
async fn stop_voice_service(app: AppHandle) -> Result<ServiceStatusResult, String> {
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

#[tauri::command]
fn get_lan_ip() -> String {
    for target in ["8.8.8.8:80", "223.5.5.5:80", "114.114.114.114:80"] {
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect(target).is_ok() {
                if let Ok(local) = socket.local_addr() {
                    let ip = local.ip();
                    if ip.is_ipv4() && !ip.is_loopback() {
                        return ip.to_string();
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
fn audit_comfyui(args: ComfyAuditArgs) -> ComfyAuditResult {
    let origin = args.origin.trim().trim_end_matches('/').to_string();
    let stats = match http_get_json(&origin, "/system_stats", 3500) {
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
fn scan_voice_models(root_dir: String) -> VoiceScanResult {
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            audit_comfyui,
            scan_voice_models,
            select_voice_model,
            get_service_status,
            start_voice_service,
            stop_voice_service,
            restart_voice_backend,
            get_lan_ip,
            allow_firewall,
            updater::get_app_version,
            updater::get_updater_state,
            updater::check_for_updates,
            updater::stage_updates,
            updater::apply_staged_update,
            updater::rollback_last_update,
            updater::clear_update_cache,
            data_hub::load_local_gallery,
            data_hub::load_local_voices,
            data_hub::load_local_scene_audios,
            data_hub::read_data_media_data_url,
            data_hub::create_local_gallery_folder,
            data_hub::rename_local_gallery_item,
            data_hub::delete_local_gallery_item,
            data_hub::set_local_gallery_active_stand,
            data_hub::set_local_gallery_cover,
            data_hub::set_ext_audio_enabled,
            data_hub::update_local_voice_meta,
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
