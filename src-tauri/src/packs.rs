use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const PACKS_STATE_FILE: &str = ".moondock_packs.json";
const MAX_COVER_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB
const MAX_ASSET_PREVIEW_BYTES: u64 = 16 * 1024 * 1024; // 16 MiB

const BUILTIN_VOICES_ID: &str = "builtin-voices";
const BUILTIN_AMBIENT_ID: &str = "builtin-ambient";

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
pub struct PackCounts {
    pub voices: usize,
    pub portraits: usize,
    pub ambient: usize,
    pub stickers: usize,
    pub total: usize,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PackManifest {
    pub pack_id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_category")]
    pub category: String,
    #[serde(default = "default_visibility")]
    pub visibility: String,
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub update_url: Option<String>,
    #[serde(default)]
    pub voice_obfuscated: bool,
}

fn default_version() -> String {
    "v1.0.0".to_string()
}

fn default_category() -> String {
    "mixed".to_string()
}

fn default_visibility() -> String {
    "public".to_string()
}

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
struct PacksStateFile {
    #[serde(default)]
    enabled: HashMap<String, bool>,
    #[serde(default)]
    order: Vec<String>,
    #[serde(default)]
    origin: HashMap<String, String>, // "local" | "imported"
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PackSummary {
    pub pack_id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub description: String,
    pub category: String,
    pub visibility: String,
    pub enabled: bool,
    pub is_builtin: bool,
    pub origin: String, // "builtin" | "local" | "imported"
    pub size_bytes: u64,
    pub counts: PackCounts,
    pub cover_data_url: Option<String>,
    pub update_url: Option<String>,
    pub voice_obfuscated: bool,
    pub storage_mode: String, // "builtin" | "folder" | "archive"
    pub order: usize,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ListPacksResponse {
    pub packs_dir: String,
    pub catalog_hash: String,
    pub packs: Vec<PackSummary>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PackAssetEntry {
    pub name: String,
    pub rel_path: String,
    pub kind: String, // "voice" | "portrait" | "ambient" | "sticker"
    pub size_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PackInspectResult {
    pub pack_id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub description: String,
    pub counts: PackCounts,
    pub items: Vec<PackAssetEntry>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ImportedFileItem {
    pub source_name: String,
    pub kind: String, // "pack" | "hidden_pack" | "model" | "skipped" | "error"
    pub target: String,
    pub message: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ImportDropResult {
    pub imported_count: usize,
    pub model_imported: bool,
    pub pack_imported: bool,
    pub items: Vec<ImportedFileItem>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ExportableAssetsResponse {
    pub voices: Vec<PackAssetEntry>,
    pub portraits: Vec<PackAssetEntry>,
    pub ambient: Vec<PackAssetEntry>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ExportPackRequest {
    pub root_dir: String,
    #[serde(default)]
    pub pack_id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub description: String,
    #[serde(default)]
    pub category: String,
    pub cover_data_url: Option<String>,
    pub selected_rel_paths: Vec<String>,
    #[serde(default = "default_true")]
    pub save_to_local: bool,
    #[serde(default)]
    pub voice_password: Option<String>,
    #[serde(default)]
    pub output_filename: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ExportPackResult {
    pub pack_id: String,
    pub category: String,
    pub output_path: String,
    pub size_bytes: u64,
    pub item_count: usize,
    pub saved_local: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct UpdatePackMetaRequest {
    pub root_dir: String,
    pub pack_id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub description: String,
    pub cover_data_url: Option<String>,
}

#[derive(Deserialize)]
struct PortraitMetaJson {
    #[serde(default)]
    char_name: String,
    #[serde(default)]
    bangumi_id: Option<serde_json::Value>,
    #[serde(default)]
    active_stand: String,
    #[serde(default)]
    stands: Vec<String>,
}

fn is_bangumi_portrait_meta(meta: &PortraitMetaJson) -> bool {
    if let Some(ref bid) = meta.bangumi_id {
        match bid {
            serde_json::Value::Number(n) if n.as_u64().unwrap_or(0) > 0 => return true,
            serde_json::Value::String(s) if !s.trim().is_empty() && s.trim() != "0" => {
                return true
            }
            _ => {}
        }
    }
    if meta.active_stand.trim().to_ascii_lowercase().starts_with("bgm_") {
        return true;
    }
    false
}

fn is_bangumi_portrait_dir(char_dir: &Path) -> bool {
    let meta_path = char_dir.join("meta.json");
    if let Ok(txt) = fs::read_to_string(&meta_path) {
        if let Ok(meta) = serde_json::from_str::<PortraitMetaJson>(&txt) {
            return is_bangumi_portrait_meta(&meta);
        }
    }
    false
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn is_builtin_id(id: &str) -> bool {
    matches!(id, BUILTIN_VOICES_ID | BUILTIN_AMBIENT_ID)
}

fn is_standard_base_voice_stem(stem: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "男童", "男少", "男青", "男中", "男老", "女童", "女少", "女青", "女中", "女老", "中性",
    ];
    for p in PREFIXES {
        if let Some(rest) = stem.strip_prefix(p) {
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

fn validate_pack_id(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 80 {
        return Err("资源包 ID 长度无效".to_string());
    }
    if s == "." || s == ".." || s.contains('/') || s.contains('\\') || s.contains("..") {
        return Err("资源包 ID 包含非法路径字符".to_string());
    }
    if !s
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err("资源包 ID 仅允许字母、数字、点、短横线与下划线".to_string());
    }
    Ok(s.to_string())
}

fn sanitize_pack_id_from_name(raw: &str) -> String {
    let mut out = String::new();
    for c in raw.chars() {
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            out.push(c.to_ascii_lowercase());
        } else if c.is_whitespace() {
            out.push('-');
        }
    }
    let trimmed = out
        .trim_matches(|c| c == '-' || c == '_' || c == '.')
        .to_string();
    if trimmed.is_empty() {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(1);
        format!("pack-{}", ts)
    } else {
        trimmed.chars().take(64).collect()
    }
}

/// 清理导出到桌面的 .mvpack 文件名（保留中文等 Unicode 字符，仅过滤 Windows 非法字符与保留设备名）
fn sanitize_export_filename(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim();
    let without_ext = if trimmed.len() >= 7
        && trimmed.as_bytes()[trimmed.len() - 7..].eq_ignore_ascii_case(b".mvpack")
    {
        &trimmed[..trimmed.len() - 7]
    } else {
        trimmed
    };
    let cleaned: String = without_ext
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control()
            {
                '_'
            } else {
                c
            }
        })
        .collect::<String>()
        .trim_matches(|c: char| c == ' ' || c == '.')
        .chars()
        .take(80)
        .collect();
    let cleaned = cleaned
        .trim_end_matches(|c: char| c == ' ' || c == '.')
        .to_string();
    let upper = cleaned.to_ascii_uppercase();
    let is_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if cleaned.is_empty() || is_reserved || !cleaned.chars().any(|c| c != '_') {
        fallback.to_string()
    } else {
        cleaned
    }
}

fn build_export_mvpack_filename(
    custom_filename: Option<&str>,
    pack_name: &str,
    safe_ver: &str,
    fallback_id: &str,
) -> String {
    if let Some(custom) = custom_filename.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let stem = sanitize_export_filename(custom, fallback_id);
        return format!("{}.mvpack", stem);
    }
    let stem = sanitize_export_filename(pack_name, fallback_id);
    if safe_ver.is_empty() {
        format!("{}.mvpack", stem)
    } else {
        format!("{}-{}.mvpack", stem, safe_ver)
    }
}

fn packs_root(root_dir: &str) -> PathBuf {
    PathBuf::from(root_dir.trim()).join("data").join("packs")
}

fn load_state(packs_dir: &Path) -> PacksStateFile {
    let p = packs_dir.join(PACKS_STATE_FILE);
    fs::read_to_string(&p)
        .ok()
        .and_then(|txt| serde_json::from_str::<PacksStateFile>(&txt).ok())
        .unwrap_or_default()
}

fn save_state(packs_dir: &Path, state: &PacksStateFile) -> Result<(), String> {
    fs::create_dir_all(packs_dir).map_err(|e| format!("创建 packs 目录失败: {}", e))?;
    let p = packs_dir.join(PACKS_STATE_FILE);
    let formatted =
        serde_json::to_string_pretty(state).map_err(|e| format!("序列化状态失败: {}", e))?;
    fs::write(&p, format!("{}\n", formatted)).map_err(|e| format!("写入状态失败: {}", e))
}

fn is_audio_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("wav" | "mp3" | "ogg" | "flac" | "m4a" | "opus")
    )
}

fn is_image_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif")
    )
}

fn mime_from_path(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("webp") => Some("image/webp"),
        Some("gif") => Some("image/gif"),
        Some("wav") => Some("audio/wav"),
        Some("mp3") => Some("audio/mpeg"),
        Some("ogg") => Some("audio/ogg"),
        Some("flac") => Some("audio/flac"),
        Some("m4a") => Some("audio/mp4"),
        Some("opus") => Some("audio/opus"),
        _ => None,
    }
}

fn is_r_level_ambient_file(file_name: &str, rel_unix: &str) -> bool {
    crate::data_hub::is_r_level_scene_audio(file_name, rel_unix)
}

fn is_non_whitebg_portrait_file(rel_unix_lower: &str, file_name_lower: &str) -> bool {
    rel_unix_lower.contains("/_thumbs/")
        || rel_unix_lower.starts_with("_thumbs/")
        || rel_unix_lower.contains("_history/")
        || file_name_lower.contains(".cutout.")
        || file_name_lower.starts_with("promo.")
        || file_name_lower.starts_with("album_")
        || file_name_lower.contains(".avatar.")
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

fn b64_decode(input: &str) -> Result<Vec<u8>, String> {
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
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 != 0 {
        return Err("无效的 Base64 数据".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0]).ok_or("Base64 解码失败")?;
        let b = val(chunk[1]).ok_or("Base64 解码失败")?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or("Base64 解码失败")?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or("Base64 解码失败")?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

fn read_cover_data_url(pack_dir: &Path, explicit_cover: Option<&str>) -> Option<String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(rel) = explicit_cover.map(str::trim).filter(|s| !s.is_empty()) {
        if !rel.contains("..") && !rel.starts_with('/') && !rel.starts_with('\\') {
            candidates.push(pack_dir.join(rel));
        }
    }
    for name in [
        "cover.webp",
        "cover.png",
        "cover.jpg",
        "cover.jpeg",
        "avatar.png",
        "avatar.webp",
    ] {
        candidates.push(pack_dir.join(name));
    }
    for cand in candidates {
        if !cand.is_file() {
            continue;
        }
        let Ok(meta) = fs::metadata(&cand) else {
            continue;
        };
        if meta.len() == 0 || meta.len() > MAX_COVER_BYTES {
            continue;
        }
        let Ok(bytes) = fs::read(&cand) else {
            continue;
        };
        let Some(mime) = mime_from_path(&cand) else {
            continue;
        };
        if !mime.starts_with("image/") {
            continue;
        }
        return Some(format!("data:{};base64,{}", mime, b64_encode(&bytes)));
    }
    None
}

fn walk_collect_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            walk_collect_files(&p, out);
        } else if ft.is_file() {
            out.push(p);
        }
    }
}

fn resolve_stand_whitebg_in_char_dir(
    char_dir: &Path,
    exclude_bangumi: bool,
) -> Option<(String, PathBuf)> {
    let meta_path = char_dir.join("meta.json");
    let meta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|txt| serde_json::from_str::<PortraitMetaJson>(&txt).ok());
    let is_bgm_char = meta.as_ref().map(is_bangumi_portrait_meta).unwrap_or(false);

    let char_name = meta
        .as_ref()
        .map(|m| m.char_name.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            char_dir
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("未命名角色")
                .to_string()
        });

    let mut stand_keys: Vec<String> = Vec::new();
    if let Some(ref m) = meta {
        if !m.active_stand.trim().is_empty() {
            stand_keys.push(m.active_stand.trim().to_string());
        }
        for s in &m.stands {
            let t = s.trim();
            if !t.is_empty() && !stand_keys.iter().any(|x| x == t) {
                stand_keys.push(t.to_string());
            }
        }
    }

    for key in stand_keys {
        if exclude_bangumi && key.to_ascii_lowercase().starts_with("bgm_") {
            continue;
        }
        for ext in ["png", "webp", "jpg", "jpeg"] {
            let p = char_dir.join(format!("{}.{}", key, ext));
            if p.is_file() {
                return Some((char_name, p));
            }
        }
    }

    // 回退：找目录中第一个非 cutout / 非 promo / 非 album_ 的白底立绘图片（若排除番薯官图，则同时跳过 bgm_）
    if let Ok(rd) = fs::read_dir(char_dir) {
        let mut cands: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file() && is_image_ext(p))
            .filter(|p| {
                let fname = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if exclude_bangumi && (fname.starts_with("bgm_") || (is_bgm_char && fname == "promo.png")) {
                    return false;
                }
                !is_non_whitebg_portrait_file(&fname, &fname)
            })
            .collect();
        cands.sort();
        if let Some(first) = cands.into_iter().next() {
            return Some((char_name, first));
        }
    }
    None
}

fn scan_whitebg_portraits_under(
    base_root: &Path,
    portrait_dir: &Path,
    exclude_bangumi: bool,
) -> (u64, Vec<PackAssetEntry>) {
    if !portrait_dir.is_dir() {
        return (0, Vec::new());
    }

    let mut visited_char_dirs: HashSet<PathBuf> = HashSet::new();
    let mut entries: Vec<PackAssetEntry> = Vec::new();
    let mut total_bytes: u64 = 0;

    let mut all_files = Vec::new();
    walk_collect_files(portrait_dir, &mut all_files);

    // 1. 先处理包含 meta.json 的角色立绘目录（每角色仅取白底立绘）
    for f in &all_files {
        if f.file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.eq_ignore_ascii_case("meta.json"))
            .unwrap_or(false)
        {
            if let Some(parent) = f.parent() {
                let p_buf = parent.to_path_buf();
                if visited_char_dirs.insert(p_buf.clone()) {
                    if let Some((char_name, stand_path)) =
                        resolve_stand_whitebg_in_char_dir(&p_buf, exclude_bangumi)
                    {
                        if let Ok(rel) = stand_path.strip_prefix(base_root) {
                            let size = fs::metadata(&stand_path).map(|m| m.len()).unwrap_or(0);
                            total_bytes = total_bytes.saturating_add(size);
                            entries.push(PackAssetEntry {
                                name: char_name,
                                rel_path: rel.to_string_lossy().replace('\\', "/"),
                                kind: "portrait".to_string(),
                                size_bytes: size,
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. 处理不带 meta.json 的平铺白底立绘图片（跳过 _thumbs / cutout / promo / album_）
    for f in &all_files {
        if !is_image_ext(f) {
            continue;
        }
        if visited_char_dirs
            .iter()
            .any(|cd| f.starts_with(cd))
        {
            continue;
        }
        let Ok(rel_from_portrait) = f.strip_prefix(portrait_dir) else {
            continue;
        };
        let rel_sub_lower = rel_from_portrait
            .to_string_lossy()
            .replace('\\', "/")
            .to_ascii_lowercase();
        let fname_lower = f
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if is_non_whitebg_portrait_file(&rel_sub_lower, &fname_lower) {
            continue;
        }
        if let Ok(rel) = f.strip_prefix(base_root) {
            let size = fs::metadata(f).map(|m| m.len()).unwrap_or(0);
            total_bytes = total_bytes.saturating_add(size);
            let name = f
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("立绘")
                .to_string();
            entries.push(PackAssetEntry {
                name,
                rel_path: rel.to_string_lossy().replace('\\', "/"),
                kind: "portrait".to_string(),
                size_bytes: size,
            });
        }
    }

    entries.sort_by(|a, b| a.name.cmp(&b.name));
    (total_bytes, entries)
}

fn scan_builtin_dir(
    data_dir: &Path,
    subdir: &str,
    kind: &str,
    standard_voice_only: bool,
) -> (u64, Vec<PackAssetEntry>) {
    let target = data_dir.join(subdir);
    if !target.is_dir() {
        return (0, Vec::new());
    }
    let mut files = Vec::new();
    walk_collect_files(&target, &mut files);

    let mut total_bytes: u64 = 0;
    let mut items = Vec::new();
    for f in files {
        let Ok(rel_from_sub) = f.strip_prefix(&target) else {
            continue;
        };
        let rel_sub_str = rel_from_sub.to_string_lossy().replace('\\', "/");
        let file_name = f.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if kind == "ambient" && is_r_level_ambient_file(file_name, &rel_sub_str) {
            continue;
        }
        let ok_ext = match kind {
            "voice" | "ambient" => is_audio_ext(&f),
            "portrait" | "sticker" => is_image_ext(&f),
            _ => false,
        };
        if !ok_ext {
            continue;
        }
        let stem = f
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&rel_sub_str)
            .to_string();
        if kind == "voice" && standard_voice_only && !is_standard_base_voice_stem(&stem) {
            continue;
        }
        let size = fs::metadata(&f).map(|m| m.len()).unwrap_or(0);
        total_bytes = total_bytes.saturating_add(size);
        items.push(PackAssetEntry {
            name: stem,
            rel_path: format!("{}/{}", subdir, rel_sub_str),
            kind: kind.to_string(),
            size_bytes: size,
        });
    }
    items.sort_by(|a, b| a.name.cmp(&b.name));
    (total_bytes, items)
}

fn build_builtin_packs(root_dir: &str) -> Vec<PackSummary> {
    let data_dir = PathBuf::from(root_dir.trim()).join("data");
    let mut out = Vec::new();

    let (v_bytes, v_items) = scan_builtin_dir(&data_dir, "voices", "voice", true);
    out.push(PackSummary {
        pack_id: BUILTIN_VOICES_ID.to_string(),
        name: "基础音色包".to_string(),
        author: String::new(),
        version: "内置".to_string(),
        description: "整合包自带的标准基础参考音色，供语音推理直接调用".to_string(),
        category: "voice".to_string(),
        visibility: "public".to_string(),
        enabled: true,
        is_builtin: true,
        origin: "builtin".to_string(),
        size_bytes: v_bytes,
        counts: PackCounts {
            voices: v_items.len(),
            portraits: 0,
            ambient: 0,
            stickers: 0,
            total: v_items.len(),
        },
        cover_data_url: None,
        update_url: None,
        voice_obfuscated: false,
        storage_mode: "builtin".to_string(),
        order: 0,
    });

    let (a_bytes, a_items) = scan_builtin_dir(&data_dir, "pjy", "ambient", false);
    out.push(PackSummary {
        pack_id: BUILTIN_AMBIENT_ID.to_string(),
        name: "基础四轨音效包".to_string(),
        author: String::new(),
        version: "内置".to_string(),
        description: "基础环境音与常规事件音效".to_string(),
        category: "ambient".to_string(),
        visibility: "public".to_string(),
        enabled: true,
        is_builtin: true,
        origin: "builtin".to_string(),
        size_bytes: a_bytes,
        counts: PackCounts {
            voices: 0,
            portraits: 0,
            ambient: a_items.len(),
            stickers: 0,
            total: a_items.len(),
        },
        cover_data_url: None,
        update_url: None,
        voice_obfuscated: false,
        storage_mode: "builtin".to_string(),
        order: 1,
    });

    out
}

fn scan_pack_folder_assets(pack_dir: &Path) -> (u64, PackCounts, Vec<PackAssetEntry>) {
    let mut files = Vec::new();
    walk_collect_files(pack_dir, &mut files);

    let mut total_bytes: u64 = 0;
    for f in &files {
        let size = fs::metadata(f).map(|m| m.len()).unwrap_or(0);
        total_bytes = total_bytes.saturating_add(size);
    }

    let mut counts = PackCounts::default();
    let mut entries = Vec::new();

    // 1. 白底立绘智能扫描（支持 assets/portraits、assets/portrait_library、portraits、portrait_library）
    let mut seen_portrait_rels: HashSet<String> = HashSet::new();
    for sub in [
        "assets/portrait_library",
        "assets/portraits",
        "portrait_library",
        "portraits",
    ] {
        let p_dir = pack_dir.join(sub);
        if p_dir.is_dir() {
            let (_, p_items) = scan_whitebg_portraits_under(pack_dir, &p_dir, false);
            for item in p_items {
                if seen_portrait_rels.insert(item.rel_path.clone()) {
                    counts.portraits += 1;
                    entries.push(item);
                }
            }
        }
    }

    // 2. 扫描音色 / 音效 / 表情包
    for f in files {
        let Ok(rel) = f.strip_prefix(pack_dir) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let lower = rel_str.to_ascii_lowercase();

        if lower == "manifest.json"
            || lower.starts_with("cover.")
            || lower.starts_with("avatar.")
        {
            continue;
        }

        let trimmed = lower.strip_prefix("assets/").unwrap_or(&lower);
        let file_name = f.file_name().and_then(|s| s.to_str()).unwrap_or("");
        let kind = if trimmed.starts_with("voices/") && is_audio_ext(&f) {
            counts.voices += 1;
            Some("voice")
        } else if (trimmed.starts_with("pjy/") || trimmed.starts_with("ambient/"))
            && is_audio_ext(&f)
        {
            if is_r_level_ambient_file(file_name, &rel_str) {
                None
            } else {
                counts.ambient += 1;
                Some("ambient")
            }
        } else if trimmed.starts_with("stickers/") && is_image_ext(&f) {
            counts.stickers += 1;
            Some("sticker")
        } else {
            None
        };

        if let Some(k) = kind {
            let size = fs::metadata(&f).map(|m| m.len()).unwrap_or(0);
            let name = f
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&rel_str)
                .to_string();
            entries.push(PackAssetEntry {
                name,
                rel_path: rel_str,
                kind: k.to_string(),
                size_bytes: size,
            });
        }
    }

    counts.total = counts.voices + counts.portraits + counts.ambient + counts.stickers;
    entries.sort_by(|a, b| a.kind.cmp(&b.kind).then(a.name.cmp(&b.name)));
    (total_bytes, counts, entries)
}

fn infer_category(counts: &PackCounts) -> String {
    let active_kinds = [
        (counts.voices > 0, "voice"),
        (counts.portraits > 0, "character"),
        (counts.ambient > 0, "ambient"),
        (counts.stickers > 0, "sticker"),
    ]
    .into_iter()
    .filter(|(ok, _)| *ok)
    .map(|(_, k)| k)
    .collect::<Vec<_>>();

    if active_kinds.len() == 1 {
        active_kinds[0].to_string()
    } else {
        "mixed".to_string()
    }
}

fn compute_catalog_hash(packs: &[PackSummary]) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for p in packs {
        if !p.enabled {
            continue;
        }
        for b in format!("{}:{}:{};", p.pack_id, p.version, p.counts.total).bytes() {
            hash ^= b as u32;
            hash = hash.wrapping_mul(0x0100_0193);
        }
    }
    format!("{:08x}", hash)
}

fn resolve_pack_origin(state: &PacksStateFile, pack_id: &str) -> String {
    if is_builtin_id(pack_id) {
        return "builtin".to_string();
    }
    if let Some(o) = state.origin.get(pack_id) {
        if o == "local" || o == "imported" {
            return o.clone();
        }
    }
    if pack_id == "meyou-sicang" || pack_id == "personal-portraits" {
        return "local".to_string();
    }
    "imported".to_string()
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败: {}", e))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取目录失败: {}", e))?;
    for entry in rd.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_recursive(&p, &target)?;
        } else if p.is_file() {
            fs::copy(&p, &target).map_err(|e| format!("复制文件失败: {}", e))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_resource_packs(root_dir: String) -> ListPacksResponse {
    let dir = packs_root(&root_dir);
    let state = load_state(&dir);
    let mut order_map: HashMap<String, usize> = HashMap::new();
    for (idx, id) in state.order.iter().enumerate() {
        order_map.insert(id.clone(), idx);
    }

    let mut packs = build_builtin_packs(&root_dir);
    let mut custom_packs: Vec<PackSummary> = Vec::new();
    let mut seen: HashSet<String> = packs.iter().map(|p| p.pack_id.clone()).collect();

    if let Ok(read_dir) = fs::read_dir(&dir) {
        for entry in read_dir.flatten() {
            let path = entry.path();
            let Some(file_name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if file_name.starts_with('.') {
                continue;
            }

            if path.is_dir() {
                let Ok(pack_id) = validate_pack_id(file_name) else {
                    continue;
                };
                if !seen.insert(pack_id.clone()) {
                    continue;
                }

                let manifest_path = path.join("manifest.json");
                let manifest = fs::read_to_string(&manifest_path)
                    .ok()
                    .and_then(|txt| serde_json::from_str::<PackManifest>(&txt).ok());

                let (size_bytes, counts, _) = scan_pack_folder_assets(&path);
                let visibility = manifest
                    .as_ref()
                    .map(|m| m.visibility.as_str())
                    .unwrap_or("public");
                let is_hidden = visibility.eq_ignore_ascii_case("hidden");

                let enabled = *state.enabled.get(&pack_id).unwrap_or(&true);
                let order = *order_map.get(&pack_id).unwrap_or(&usize::MAX);
                let origin = resolve_pack_origin(&state, &pack_id);

                if is_hidden {
                    custom_packs.push(PackSummary {
                        pack_id,
                        name: "扩展素材包".to_string(),
                        author: String::new(),
                        version: manifest
                            .as_ref()
                            .map(|m| m.version.clone())
                            .unwrap_or_else(default_version),
                        description: String::new(),
                        category: "extension".to_string(),
                        visibility: "hidden".to_string(),
                        enabled,
                        is_builtin: false,
                        origin,
                        size_bytes,
                        counts: PackCounts::default(),
                        cover_data_url: None,
                        update_url: manifest.and_then(|m| m.update_url),
                        voice_obfuscated: false,
                        storage_mode: "folder".to_string(),
                        order,
                    });
                } else {
                    let cover_data_url = read_cover_data_url(
                        &path,
                        manifest.as_ref().and_then(|m| m.cover.as_deref()),
                    );
                    let category = manifest
                        .as_ref()
                        .map(|m| m.category.clone())
                        .filter(|c| !c.trim().is_empty())
                        .unwrap_or_else(|| infer_category(&counts));
                    let voice_obfuscated = path.join("voice_names.enc").is_file()
                        || manifest.as_ref().map(|m| m.voice_obfuscated).unwrap_or(false);

                    custom_packs.push(PackSummary {
                        pack_id: pack_id.clone(),
                        name: manifest
                            .as_ref()
                            .map(|m| m.name.clone())
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| pack_id.clone()),
                        author: manifest
                            .as_ref()
                            .map(|m| m.author.clone())
                            .unwrap_or_default(),
                        version: manifest
                            .as_ref()
                            .map(|m| m.version.clone())
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(default_version),
                        description: manifest
                            .as_ref()
                            .map(|m| m.description.clone())
                            .unwrap_or_default(),
                        category,
                        visibility: "public".to_string(),
                        enabled,
                        is_builtin: false,
                        origin,
                        size_bytes,
                        counts,
                        cover_data_url,
                        update_url: manifest.and_then(|m| m.update_url),
                        voice_obfuscated,
                        storage_mode: "folder".to_string(),
                        order,
                    });
                }
            } else if path.is_file() && file_name.to_ascii_lowercase().ends_with(".mvpack") {
                let stem = file_name
                    .strip_suffix(".mvpack")
                    .or_else(|| file_name.strip_suffix(".MVPACK"))
                    .unwrap_or(file_name);
                let Ok(pack_id) = validate_pack_id(stem) else {
                    continue;
                };
                if !seen.insert(pack_id.clone()) {
                    continue;
                }
                let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                let enabled = *state.enabled.get(&pack_id).unwrap_or(&false);
                let order = *order_map.get(&pack_id).unwrap_or(&usize::MAX);
                let origin = resolve_pack_origin(&state, &pack_id);
                custom_packs.push(PackSummary {
                    pack_id,
                    name: "扩展素材包".to_string(),
                    author: String::new(),
                    version: "v1.0".to_string(),
                    description: String::new(),
                    category: "extension".to_string(),
                    visibility: "hidden".to_string(),
                    enabled,
                    is_builtin: false,
                    origin,
                    size_bytes,
                    counts: PackCounts::default(),
                    cover_data_url: None,
                    update_url: None,
                    voice_obfuscated: false,
                    storage_mode: "archive".to_string(),
                    order,
                });
            }
        }
    }

    custom_packs.sort_by(|a, b| a.order.cmp(&b.order).then(a.pack_id.cmp(&b.pack_id)));
    let base_len = packs.len();
    for (i, mut p) in custom_packs.into_iter().enumerate() {
        p.order = base_len + i;
        packs.push(p);
    }

    let catalog_hash = compute_catalog_hash(&packs);
    ListPacksResponse {
        packs_dir: dir.to_string_lossy().to_string(),
        catalog_hash,
        packs,
    }
}

#[tauri::command]
pub fn toggle_resource_pack(
    root_dir: String,
    pack_id: String,
    enabled: bool,
) -> Result<bool, String> {
    let valid_id = validate_pack_id(&pack_id)?;
    if is_builtin_id(&valid_id) {
        return Err("内置基础资源包不支持停用".to_string());
    }
    let dir = packs_root(&root_dir);
    let mut state = load_state(&dir);
    state.enabled.insert(valid_id.clone(), enabled);
    if !state.order.iter().any(|x| x == &valid_id) {
        state.order.push(valid_id);
    }
    save_state(&dir, &state)?;
    Ok(enabled)
}

#[tauri::command]
pub fn delete_resource_pack(root_dir: String, pack_id: String) -> Result<String, String> {
    let valid_id = validate_pack_id(&pack_id)?;
    if is_builtin_id(&valid_id) {
        return Err("内置基础资源包不允许删除".to_string());
    }
    let dir = packs_root(&root_dir);
    let folder = dir.join(&valid_id);
    let archive = dir.join(format!("{}.mvpack", valid_id));

    if folder.is_dir() {
        fs::remove_dir_all(&folder).map_err(|e| format!("删除资源包目录失败: {}", e))?;
    } else if archive.is_file() {
        fs::remove_file(&archive).map_err(|e| format!("删除资源包文件失败: {}", e))?;
    } else {
        return Err(format!("未找到资源包: {}", valid_id));
    }

    let mut state = load_state(&dir);
    state.enabled.remove(&valid_id);
    state.origin.remove(&valid_id);
    state.order.retain(|x| x != &valid_id);
    let _ = save_state(&dir, &state);
    Ok(valid_id)
}

#[tauri::command]
pub fn update_local_pack_meta(req: UpdatePackMetaRequest) -> Result<String, String> {
    let valid_id = validate_pack_id(&req.pack_id)?;
    if is_builtin_id(&valid_id) {
        return Err("内置基础资源包不支持编辑".to_string());
    }
    let p_root = packs_root(&req.root_dir);
    let state = load_state(&p_root);
    let origin = resolve_pack_origin(&state, &valid_id);
    if origin != "local" {
        return Err("仅自己创建的资源包支持编辑基础信息，导入他人的资源包已锁定署名".to_string());
    }

    let folder = p_root.join(&valid_id);
    if !folder.is_dir() {
        return Err("未找到对应的本地资源包目录".to_string());
    }
    let name = req.name.trim();
    if name.is_empty() {
        return Err("资源包名称不能为空".to_string());
    }

    let manifest_path = folder.join("manifest.json");
    let mut manifest = fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|txt| serde_json::from_str::<PackManifest>(&txt).ok())
        .unwrap_or_else(|| {
            let (_, counts, _) = scan_pack_folder_assets(&folder);
            PackManifest {
                pack_id: valid_id.clone(),
                name: name.to_string(),
                author: String::new(),
                version: default_version(),
                description: String::new(),
                category: infer_category(&counts),
                visibility: "public".to_string(),
                cover: None,
                update_url: None,
                voice_obfuscated: false,
            }
        });

    if manifest.visibility.eq_ignore_ascii_case("hidden") {
        return Err("隐藏扩展包不支持编辑".to_string());
    }

    manifest.name = name.to_string();
    manifest.author = req.author.trim().to_string();
    if !req.version.trim().is_empty() {
        manifest.version = req.version.trim().to_string();
    }
    manifest.description = req.description.trim().to_string();

    if let Some(raw_cover) = req
        .cover_data_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Some((meta, b64)) = raw_cover.split_once(',') {
            let ext = if meta.contains("image/png") {
                "png"
            } else if meta.contains("image/webp") {
                "webp"
            } else {
                "jpg"
            };
            if let Ok(bytes) = b64_decode(b64) {
                if bytes.len() as u64 <= MAX_COVER_BYTES {
                    for old in ["cover.png", "cover.jpg", "cover.jpeg", "cover.webp"] {
                        let _ = fs::remove_file(folder.join(old));
                    }
                    let fname = format!("cover.{}", ext);
                    if fs::write(folder.join(&fname), bytes).is_ok() {
                        manifest.cover = Some(fname);
                    }
                }
            }
        }
    }

    let txt = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("序列化 manifest.json 失败: {}", e))?;
    fs::write(&manifest_path, format!("{}\n", txt))
        .map_err(|e| format!("写入 manifest.json 失败: {}", e))?;
    Ok(valid_id)
}

#[tauri::command]
pub fn inspect_resource_pack(root_dir: String, pack_id: String) -> Result<PackInspectResult, String> {
    let valid_id = validate_pack_id(&pack_id)?;
    let data_dir = PathBuf::from(root_dir.trim()).join("data");

    if valid_id == BUILTIN_VOICES_ID {
        let (_, items) = scan_builtin_dir(&data_dir, "voices", "voice", true);
        let n = items.len();
        return Ok(PackInspectResult {
            pack_id: valid_id,
            name: "基础音色包".to_string(),
            author: String::new(),
            version: "内置".to_string(),
            description: "整合包自带的标准基础参考音色".to_string(),
            counts: PackCounts {
                voices: n,
                portraits: 0,
                ambient: 0,
                stickers: 0,
                total: n,
            },
            items,
        });
    }
    if valid_id == BUILTIN_AMBIENT_ID {
        let (_, items) = scan_builtin_dir(&data_dir, "pjy", "ambient", false);
        let n = items.len();
        return Ok(PackInspectResult {
            pack_id: valid_id,
            name: "基础四轨音效包".to_string(),
            author: String::new(),
            version: "内置".to_string(),
            description: "基础环境音与常规事件音效".to_string(),
            counts: PackCounts {
                voices: 0,
                portraits: 0,
                ambient: n,
                stickers: 0,
                total: n,
            },
            items,
        });
    }

    let dir = packs_root(&root_dir);
    let folder = dir.join(&valid_id);
    if !folder.is_dir() {
        return Err("仅支持查看已解包的公开资源包目录".to_string());
    }

    let manifest = fs::read_to_string(folder.join("manifest.json"))
        .ok()
        .and_then(|txt| serde_json::from_str::<PackManifest>(&txt).ok());

    if let Some(ref m) = manifest {
        if m.visibility.eq_ignore_ascii_case("hidden") {
            return Err("该扩展包明细已隐藏，不支持直接浏览内容".to_string());
        }
    }

    let (_, counts, items) = scan_pack_folder_assets(&folder);
    Ok(PackInspectResult {
        pack_id: valid_id.clone(),
        name: manifest
            .as_ref()
            .map(|m| m.name.clone())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(valid_id),
        author: manifest
            .as_ref()
            .map(|m| m.author.clone())
            .unwrap_or_default(),
        version: manifest
            .as_ref()
            .map(|m| m.version.clone())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(default_version),
        description: manifest
            .as_ref()
            .map(|m| m.description.clone())
            .unwrap_or_default(),
        counts,
        items,
    })
}

#[tauri::command]
pub fn read_pack_asset_data_url(
    root_dir: String,
    pack_id: String,
    rel_path: String,
) -> Result<String, String> {
    let valid_id = validate_pack_id(&pack_id)?;
    let norm = rel_path.trim().replace('\\', "/");
    let fname = norm.rsplit('/').next().unwrap_or(&norm);
    if norm.is_empty()
        || norm.starts_with('/')
        || norm.contains("..")
        || is_r_level_ambient_file(fname, &norm)
    {
        return Err("非法的素材相对路径".to_string());
    }

    let base_dir = if is_builtin_id(&valid_id) {
        PathBuf::from(root_dir.trim()).join("data")
    } else {
        let folder = packs_root(&root_dir).join(&valid_id);
        let manifest = fs::read_to_string(folder.join("manifest.json"))
            .ok()
            .and_then(|txt| serde_json::from_str::<PackManifest>(&txt).ok());
        if let Some(m) = manifest {
            if m.visibility.eq_ignore_ascii_case("hidden") {
                return Err("该扩展包不支持直接预览".to_string());
            }
        }
        folder
    };

    let target = base_dir.join(&norm);
    if !target.is_file() {
        return Err("素材文件不存在".to_string());
    }
    let meta = fs::metadata(&target).map_err(|e| format!("读取文件信息失败: {}", e))?;
    if meta.len() > MAX_ASSET_PREVIEW_BYTES {
        return Err("文件过大，暂不支持预览".to_string());
    }
    let mime = mime_from_path(&target).ok_or_else(|| "不支持预览的文件类型".to_string())?;
    let bytes = fs::read(&target).map_err(|e| format!("读取素材文件失败: {}", e))?;
    Ok(format!("data:{};base64,{}", mime, b64_encode(&bytes)))
}

#[tauri::command]
pub async fn export_existing_pack(
    root_dir: String,
    pack_id: String,
    output_filename: Option<String>,
) -> Result<ExportPackResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let valid_id = validate_pack_id(&pack_id)?;
        if is_builtin_id(&valid_id) {
            return Err("内置基础包不支持直接导出，请通过「制作 / 导出」勾选需要分享的素材".to_string());
        }
        let folder = packs_root(&root_dir).join(&valid_id);
        if !folder.is_dir() {
            return Err("未找到可导出的资源包目录".to_string());
        }
        let manifest = fs::read_to_string(folder.join("manifest.json"))
            .ok()
            .and_then(|txt| serde_json::from_str::<PackManifest>(&txt).ok());
        if let Some(ref m) = manifest {
            if m.visibility.eq_ignore_ascii_case("hidden") {
                return Err("隐藏扩展包不支持直接导出".to_string());
            }
        }
        let version = manifest
            .as_ref()
            .map(|m| m.version.clone())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(default_version);
        let (_, counts, _) = scan_pack_folder_assets(&folder);

        let desktop = std::env::var("USERPROFILE")
            .map(|p| PathBuf::from(p).join("Desktop"))
            .unwrap_or_else(|_| PathBuf::from(root_dir.trim()));
        let _ = fs::create_dir_all(&desktop);
        let safe_ver = version.replace(
            |c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-',
            "",
        );
        let display_name = manifest
            .as_ref()
            .map(|m| m.name.as_str())
            .unwrap_or("");
        let out_name = build_export_mvpack_filename(
            output_filename.as_deref(),
            display_name,
            &safe_ver,
            &valid_id,
        );
        let out_file = desktop.join(out_name);
        if out_file.is_file() {
            let _ = fs::remove_file(&out_file);
        }

        let src_ps = folder.to_string_lossy().replace('\'', "''");
        let dst_ps = out_file.to_string_lossy().replace('\'', "''");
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
            .map_err(|e| format!("打包压缩失败: {}", e))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("导出 .mvpack 失败: {}", err));
        }
        let size_bytes = fs::metadata(&out_file).map(|m| m.len()).unwrap_or(0);
        let category = manifest
            .as_ref()
            .map(|m| m.category.clone())
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| infer_category(&counts));
        Ok(ExportPackResult {
            pack_id: valid_id,
            category,
            output_path: out_file.to_string_lossy().to_string(),
            size_bytes,
            item_count: counts.total,
            saved_local: true,
        })
    })
    .await
    .map_err(|e| format!("导出任务执行失败: {}", e))?
}

fn read_manifest_from_zip(archive_path: &Path) -> Option<PackManifest> {
    let p_str = archive_path.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
         $z = [System.IO.Compression.ZipFile]::OpenRead('{}'); \
         try {{ \
           $e = $z.Entries | Where-Object {{ $_.FullName -match '(^|/)manifest\\.json$' }} | Select-Object -First 1; \
           if ($e) {{ \
             $sr = New-Object System.IO.StreamReader($e.Open(), [System.Text.Encoding]::UTF8); \
             try {{ $sr.ReadToEnd() }} finally {{ $sr.Dispose() }} \
           }} \
         }} finally {{ $z.Dispose() }}",
        p_str
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-Command", &script]);
    configure_hidden(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    serde_json::from_str::<PackManifest>(trimmed).ok()
}

fn extract_zip_to_dir(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    if dest_dir.exists() {
        fs::remove_dir_all(dest_dir).map_err(|e| format!("清理旧目录失败: {}", e))?;
    }
    fs::create_dir_all(dest_dir).map_err(|e| format!("创建目标目录失败: {}", e))?;

    let src = archive_path.to_string_lossy().replace('\'', "''");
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
        .map_err(|e| format!("调用解压程序失败: {}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "解压资源包失败（请确认是有效的 .mvpack 或 .zip 文件）".to_string()
        } else {
            format!("解压失败: {}", err)
        });
    }

    if !dest_dir.join("manifest.json").is_file() {
        let top_entries: Vec<PathBuf> = fs::read_dir(dest_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .collect();
        if top_entries.len() == 1 && top_entries[0].is_dir() {
            let inner = &top_entries[0];
            if inner.join("manifest.json").is_file() || inner.join("assets").is_dir() {
                if let Ok(inner_entries) = fs::read_dir(inner) {
                    for e in inner_entries.flatten() {
                        let target = dest_dir.join(e.file_name());
                        let _ = fs::rename(e.path(), target);
                    }
                }
                let _ = fs::remove_dir_all(inner);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn import_dropped_files(
    root_dir: String,
    paths: Vec<String>,
) -> Result<ImportDropResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        let p_root = packs_root(&root_dir);
        let models_dir = root
            .join("backend")
            .join("models")
            .join("Breeze-TTS-2-GGUF");

        let mut items = Vec::new();
        let mut imported_count = 0usize;
        let mut model_imported = false;
        let mut pack_imported = false;

        for raw in paths {
            let src = PathBuf::from(raw.trim());
            let source_name = src
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&raw)
                .to_string();
            if !src.is_file() {
                items.push(ImportedFileItem {
                    source_name,
                    kind: "skipped".to_string(),
                    target: String::new(),
                    message: "暂仅支持拖入文件（.mvpack / .zip / .gguf）".to_string(),
                });
                continue;
            }

            let ext = src
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();

            if ext == "gguf" {
                if let Err(e) = fs::create_dir_all(&models_dir) {
                    items.push(ImportedFileItem {
                        source_name,
                        kind: "error".to_string(),
                        target: String::new(),
                        message: format!("创建模型目录失败: {}", e),
                    });
                    continue;
                }
                let dest = models_dir.join(&source_name);
                if src == dest {
                    items.push(ImportedFileItem {
                        source_name,
                        kind: "model".to_string(),
                        target: dest.to_string_lossy().to_string(),
                        message: "模型已在目标目录中".to_string(),
                    });
                    model_imported = true;
                    continue;
                }
                match fs::copy(&src, &dest) {
                    Ok(_) => {
                        imported_count += 1;
                        model_imported = true;
                        items.push(ImportedFileItem {
                            source_name,
                            kind: "model".to_string(),
                            target: dest.to_string_lossy().to_string(),
                            message: "已归位至本地语音模型目录".to_string(),
                        });
                    }
                    Err(e) => {
                        items.push(ImportedFileItem {
                            source_name,
                            kind: "error".to_string(),
                            target: String::new(),
                            message: format!("复制模型失败: {}", e),
                        });
                    }
                }
            } else if ext == "mvpack" || ext == "zip" {
                let manifest = read_manifest_from_zip(&src);
                let stem = src
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("pack");
                let raw_id = manifest
                    .as_ref()
                    .map(|m| m.pack_id.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(stem);
                let pack_id = validate_pack_id(raw_id)
                    .unwrap_or_else(|_| sanitize_pack_id_from_name(raw_id));

                if is_builtin_id(&pack_id) {
                    items.push(ImportedFileItem {
                        source_name,
                        kind: "error".to_string(),
                        target: String::new(),
                        message: "不能覆盖内置基础资源包 ID".to_string(),
                    });
                    continue;
                }

                let is_hidden = manifest
                    .as_ref()
                    .map(|m| m.visibility.eq_ignore_ascii_case("hidden"))
                    .unwrap_or(false);

                if let Err(e) = fs::create_dir_all(&p_root) {
                    items.push(ImportedFileItem {
                        source_name,
                        kind: "error".to_string(),
                        target: String::new(),
                        message: format!("创建 packs 目录失败: {}", e),
                    });
                    continue;
                }

                if is_hidden {
                    let dest = p_root.join(format!("{}.mvpack", pack_id));
                    match fs::copy(&src, &dest) {
                        Ok(_) => {
                            let mut st = load_state(&p_root);
                            st.enabled.entry(pack_id.clone()).or_insert(false);
                            st.origin
                                .entry(pack_id.clone())
                                .or_insert_with(|| "imported".to_string());
                            if !st.order.iter().any(|x| x == &pack_id) {
                                st.order.push(pack_id.clone());
                            }
                            let _ = save_state(&p_root, &st);
                            imported_count += 1;
                            pack_imported = true;
                            items.push(ImportedFileItem {
                                source_name,
                                kind: "hidden_pack".to_string(),
                                target: dest.to_string_lossy().to_string(),
                                message: "已导入扩展素材包（单文件不落地，默认停用）".to_string(),
                            });
                        }
                        Err(e) => {
                            items.push(ImportedFileItem {
                                source_name,
                                kind: "error".to_string(),
                                target: String::new(),
                                message: format!("导入扩展包失败: {}", e),
                            });
                        }
                    }
                } else {
                    let dest_dir = p_root.join(&pack_id);
                    match extract_zip_to_dir(&src, &dest_dir) {
                        Ok(_) => {
                            let manifest_file = dest_dir.join("manifest.json");
                            if !manifest_file.is_file() {
                                let (_, counts, _) = scan_pack_folder_assets(&dest_dir);
                                let fallback_manifest = PackManifest {
                                    pack_id: pack_id.clone(),
                                    name: stem.to_string(),
                                    author: String::new(),
                                    version: "v1.0.0".to_string(),
                                    description: String::new(),
                                    category: infer_category(&counts),
                                    visibility: "public".to_string(),
                                    cover: None,
                                    update_url: None,
                                    voice_obfuscated: dest_dir.join("voice_names.enc").is_file(),
                                };
                                if let Ok(txt) = serde_json::to_string_pretty(&fallback_manifest) {
                                    let _ = fs::write(&manifest_file, format!("{}\n", txt));
                                }
                            }
                            let mut st = load_state(&p_root);
                            st.enabled.insert(pack_id.clone(), true);
                            st.origin.insert(pack_id.clone(), "imported".to_string());
                            if !st.order.iter().any(|x| x == &pack_id) {
                                st.order.push(pack_id.clone());
                            }
                            let _ = save_state(&p_root, &st);
                            imported_count += 1;
                            pack_imported = true;
                            items.push(ImportedFileItem {
                                source_name,
                                kind: "pack".to_string(),
                                target: dest_dir.to_string_lossy().to_string(),
                                message: format!("已解包安装至 data/packs/{}/", pack_id),
                            });
                        }
                        Err(e) => {
                            items.push(ImportedFileItem {
                                source_name,
                                kind: "error".to_string(),
                                target: String::new(),
                                message: e,
                            });
                        }
                    }
                }
            } else {
                items.push(ImportedFileItem {
                    source_name,
                    kind: "skipped".to_string(),
                    target: String::new(),
                    message: "暂不支持此文件类型（请拖入 .mvpack / .zip / .gguf）".to_string(),
                });
            }
        }

        ImportDropResult {
            imported_count,
            model_imported,
            pack_imported,
            items,
        }
    })
    .await
    .map_err(|e| format!("导入任务执行失败: {}", e))
}

#[tauri::command]
pub async fn pick_import_pack_files() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = "Add-Type -AssemblyName System.Windows.Forms; \
            $dlg = New-Object System.Windows.Forms.OpenFileDialog; \
            $dlg.Title = '选择要导入的资源包或语音模型'; \
            $dlg.Filter = 'MoonDock 资源包与模型 (*.mvpack;*.zip;*.gguf)|*.mvpack;*.zip;*.gguf|所有文件 (*.*)|*.*'; \
            $dlg.Multiselect = $true; \
            if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { \
                $dlg.FileNames | ForEach-Object { Write-Output $_ } \
            }";
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-STA", "-Command", script]);
        configure_hidden(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("打开文件选择框失败: {}", e))?;
        if !out.status.success() {
            return Ok(Vec::new());
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let list = text
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        Ok(list)
    })
    .await
    .map_err(|e| format!("选择文件任务失败: {}", e))?
}

#[tauri::command]
pub fn list_exportable_local_assets(root_dir: String) -> ExportableAssetsResponse {
    let data_dir = PathBuf::from(root_dir.trim()).join("data");
    let (_, all_voices) = scan_builtin_dir(&data_dir, "voices", "voice", false);
    // 剔除内置基础音色，仅保留用户自定义的音色素材
    let voices: Vec<PackAssetEntry> = all_voices
        .into_iter()
        .filter(|v| !is_standard_base_voice_stem(&v.name))
        .collect();

    // 仅导出个人创建的立绘，严格排除番组计划（Bangumi）采集的立绘
    let (_, portraits) =
        scan_whitebg_portraits_under(&data_dir, &data_dir.join("portrait_library"), true);

    let (_, all_ambient) = scan_builtin_dir(&data_dir, "pjy", "ambient", false);
    // 剔除内置基础四轨音效（R 级音效已在 scan_builtin_dir 中过滤），仅保留用户自定义音效
    let ambient: Vec<PackAssetEntry> = all_ambient
        .into_iter()
        .filter(|a| {
            let fname = a.rel_path.rsplit('/').next().unwrap_or(&a.rel_path);
            !crate::data_hub::is_default_scene_audio(fname)
        })
        .collect();

    ExportableAssetsResponse {
        voices,
        portraits,
        ambient,
    }
}

fn generate_auto_pack_id(name: &str) -> String {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(1);
    let base = sanitize_pack_id_from_name(name);
    if base.starts_with("pack-") && base[5..].chars().all(|c| c.is_ascii_digit()) {
        format!("pack-{}", ts)
    } else {
        let short_ts = ts % 100_000;
        let trimmed: String = base.chars().take(48).collect();
        format!("{}-{}", trimmed, short_ts)
    }
}

#[tauri::command]
pub async fn export_resource_pack(req: ExportPackRequest) -> Result<ExportPackResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if req.name.trim().is_empty() {
            return Err("请填写资源包名称".to_string());
        }
        if req.selected_rel_paths.is_empty() {
            return Err("请至少勾选 1 个要打包的素材".to_string());
        }

        let pack_id = if !req.pack_id.trim().is_empty() {
            validate_pack_id(&req.pack_id)
                .unwrap_or_else(|_| generate_auto_pack_id(&req.name))
        } else {
            generate_auto_pack_id(&req.name)
        };
        if is_builtin_id(&pack_id) {
            return Err("自定义包不能使用内置包 ID".to_string());
        }

        let data_dir = PathBuf::from(req.root_dir.trim()).join("data");
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(1);
        let staging_dir = std::env::temp_dir().join(format!("moondock-export-{}-{}", pack_id, ts));
        let assets_dir = staging_dir.join("assets");
        fs::create_dir_all(&assets_dir).map_err(|e| format!("创建临时打包目录失败: {}", e))?;

        let mut copied = 0usize;
        let mut counts = PackCounts::default();
        for rel in &req.selected_rel_paths {
            let norm = rel.replace('\\', "/");
            let fname = norm.rsplit('/').next().unwrap_or(&norm);
            if norm.contains("..")
                || norm.starts_with('/')
                || is_r_level_ambient_file(fname, &norm)
            {
                continue;
            }
            let src = data_dir.join(&norm);
            if !src.is_file() {
                continue;
            }
            // 按图片粒度拦截番组计划官图（bgm_* / album_* / 官图封面），但放行用户自己二改或上传的立绘（如 lib_*.png）
            if norm.starts_with("portrait_library/") || norm.starts_with("portraits/") {
                let lower_fn = fname.to_ascii_lowercase();
                if lower_fn.starts_with("bgm_") || lower_fn.starts_with("album_") {
                    continue;
                }
                if let Some(parent_dir) = src.parent() {
                    if is_bangumi_portrait_dir(parent_dir) && lower_fn == "promo.png" {
                        continue;
                    }
                }
            }
            let dst = assets_dir.join(&norm);
            if let Some(parent) = dst.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if fs::copy(&src, &dst).is_ok() {
                copied += 1;
                if norm.starts_with("voices/") {
                    counts.voices += 1;
                    if let (Some(src_dir), Some(dst_dir), Some(stem)) = (
                        src.parent(),
                        dst.parent(),
                        src.file_stem().and_then(|s| s.to_str()),
                    ) {
                        let prefix = format!("{}.", stem);
                        if let Ok(rd) = fs::read_dir(src_dir) {
                            for e in rd.flatten() {
                                let p = e.path();
                                if p.is_file() && p != src {
                                    if let Some(fnm) = p.file_name().and_then(|s| s.to_str()) {
                                        if fnm.starts_with(&prefix) {
                                            let _ = fs::copy(&p, dst_dir.join(fnm));
                                        }
                                    }
                                }
                            }
                        }
                    }
                } else if norm.starts_with("portrait_library/") || norm.starts_with("portraits/") {
                    counts.portraits += 1;
                    if let (Some(src_dir), Some(dst_dir)) = (src.parent(), dst.parent()) {
                        let meta_src = src_dir.join("meta.json");
                        if meta_src.is_file() {
                            let _ = fs::copy(&meta_src, dst_dir.join("meta.json"));
                        }
                    }
                } else if norm.starts_with("pjy/") || norm.starts_with("ambient/") {
                    counts.ambient += 1;
                } else if norm.starts_with("stickers/") {
                    counts.stickers += 1;
                }
            }
        }
        counts.total = copied;

        if copied == 0 {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err("所选素材均不存在或不可导出".to_string());
        }

        // 由软件根据实际打包内容自动判定包类型（单一类型归属对应包，掺杂多种即为综合包）
        let auto_category = infer_category(&counts);

        let mut cover_rel: Option<String> = None;
        if let Some(raw_cover) = req
            .cover_data_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Some((meta, b64)) = raw_cover.split_once(',') {
                let ext = if meta.contains("image/png") {
                    "png"
                } else if meta.contains("image/webp") {
                    "webp"
                } else {
                    "jpg"
                };
                if let Ok(bytes) = b64_decode(b64) {
                    if bytes.len() as u64 <= MAX_COVER_BYTES {
                        let fname = format!("cover.{}", ext);
                        if fs::write(staging_dir.join(&fname), bytes).is_ok() {
                            cover_rel = Some(fname);
                        }
                    }
                }
            }
        }

        // 可选：仅对音色文件名进行密码混淆（保留角色分类子目录，写入 SHA-256 加密映射表 voice_names.enc）
        let mut voice_obfuscated = false;
        if let Some(pwd) = req
            .voice_password
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if counts.voices > 0 {
                let obf_count = crate::voice_obfuscator::obfuscate_voices_in_staging(
                    &assets_dir.join("voices"),
                    &staging_dir,
                    pwd,
                )?;
                if obf_count > 0 {
                    voice_obfuscated = true;
                }
            }
        }

        let version = if req.version.trim().is_empty() {
            "v1.0.0".to_string()
        } else {
            req.version.trim().to_string()
        };
        let manifest = PackManifest {
            pack_id: pack_id.clone(),
            name: req.name.trim().to_string(),
            author: req.author.trim().to_string(),
            version: version.clone(),
            description: req.description.trim().to_string(),
            category: auto_category.clone(),
            visibility: "public".to_string(),
            cover: cover_rel,
            update_url: None,
            voice_obfuscated,
        };
        let manifest_txt = serde_json::to_string_pretty(&manifest)
            .map_err(|e| format!("序列化 manifest.json 失败: {}", e))?;
        fs::write(
            staging_dir.join("manifest.json"),
            format!("{}\n", manifest_txt),
        )
        .map_err(|e| format!("写入 manifest.json 失败: {}", e))?;

        // 可选同步保存到本地 data/packs/<pack_id>/ 作为用户自己创建的包（支持编辑与后续发更新）
        let mut saved_local = false;
        if req.save_to_local {
            let p_root = packs_root(&req.root_dir);
            let local_dest = p_root.join(&pack_id);
            if local_dest.exists() {
                let _ = fs::remove_dir_all(&local_dest);
            }
            if copy_dir_recursive(&staging_dir, &local_dest).is_ok() {
                let mut st = load_state(&p_root);
                st.enabled.insert(pack_id.clone(), true);
                st.origin.insert(pack_id.clone(), "local".to_string());
                if !st.order.iter().any(|x| x == &pack_id) {
                    st.order.push(pack_id.clone());
                }
                let _ = save_state(&p_root, &st);
                saved_local = true;
            }
        }

        let desktop = std::env::var("USERPROFILE")
            .map(|p| PathBuf::from(p).join("Desktop"))
            .unwrap_or_else(|_| PathBuf::from(req.root_dir.trim()));
        let _ = fs::create_dir_all(&desktop);
        let safe_ver = version.replace(
            |c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-',
            "",
        );
        let out_name = build_export_mvpack_filename(
            req.output_filename.as_deref(),
            &req.name,
            &safe_ver,
            &pack_id,
        );
        let out_file = desktop.join(out_name);
        if out_file.is_file() {
            let _ = fs::remove_file(&out_file);
        }

        let src_ps = staging_dir.to_string_lossy().replace('\'', "''");
        let dst_ps = out_file.to_string_lossy().replace('\'', "''");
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
            .map_err(|e| format!("打包压缩失败: {}", e))?;
        let _ = fs::remove_dir_all(&staging_dir);

        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("导出 .mvpack 失败: {}", err));
        }

        let size_bytes = fs::metadata(&out_file).map(|m| m.len()).unwrap_or(0);
        Ok(ExportPackResult {
            pack_id,
            category: auto_category,
            output_path: out_file.to_string_lossy().to_string(),
            size_bytes,
            item_count: copied,
            saved_local,
        })
    })
    .await
    .map_err(|e| format!("导出任务执行失败: {}", e))?
}

#[derive(Serialize)]
pub struct PersonalBackupResult {
    pub output_path: String,
    pub size_bytes: u64,
    pub file_count: usize,
}

#[derive(Serialize)]
pub struct PersonalRestoreResult {
    pub restored_files: usize,
    pub backup_path: String,
}

fn copy_backup_tree(src: &Path, dst: &Path, count: &mut usize) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {}", dst.display(), e))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {}", src.display(), e))?;
    for entry in rd.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if lower == "_thumbs" || lower == "__pycache__" || lower.ends_with(".tmp") || lower.ends_with(".bak") {
            continue;
        }
        let target = dst.join(&name);
        if p.is_dir() {
            copy_backup_tree(&p, &target, count)?;
        } else if p.is_file() {
            if let Some(parent) = target.parent() {
                let _ = fs::create_dir_all(parent);
            }
            fs::copy(&p, &target).map_err(|e| format!("复制文件失败 {}: {}", p.display(), e))?;
            *count += 1;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn export_personal_backup(root_dir: String) -> Result<PersonalBackupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        if !root.is_dir() {
            return Err("数据根目录不存在".to_string());
        }
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(1);
        let staging_dir = std::env::temp_dir().join(format!("moondock-personal-backup-{}", ts));
        if staging_dir.exists() {
            let _ = fs::remove_dir_all(&staging_dir);
        }
        fs::create_dir_all(&staging_dir).map_err(|e| format!("创建临时备份目录失败: {}", e))?;

        let mut file_count = 0usize;
        let data_src = root.join("data");
        if data_src.is_dir() {
            for sub in ["portrait_library", "portraits", "voices", "packs", "pjy"] {
                let s = data_src.join(sub);
                if s.is_dir() {
                    copy_backup_tree(&s, &staging_dir.join("data").join(sub), &mut file_count)?;
                }
            }
            // 复制 data 根目录下的个人配置文件（如 json / txt）
            if let Ok(rd) = fs::read_dir(&data_src) {
                for entry in rd.flatten() {
                    let p = entry.path();
                    if p.is_file() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        let lower = name.to_ascii_lowercase();
                        if lower.ends_with(".json") || lower.ends_with(".txt") {
                            let dst = staging_dir.join("data").join(&name);
                            if let Some(parent) = dst.parent() {
                                let _ = fs::create_dir_all(parent);
                            }
                            if fs::copy(&p, &dst).is_ok() {
                                file_count += 1;
                            }
                        }
                    }
                }
            }
        }

        // 保留个人配置文件（不含 models 和 runtime 大文件）
        for rel in [
            "backend/server.json",
            "comfy_overrides.json",
            ".moondock_ext.json",
        ] {
            let src_f = root.join(rel);
            if src_f.is_file() {
                let dst_f = staging_dir.join(rel);
                if let Some(parent) = dst_f.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if fs::copy(&src_f, &dst_f).is_ok() {
                    file_count += 1;
                }
            }
        }

        if file_count == 0 {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err("未找到可备份的个人数据（立绘、音色或配置）".to_string());
        }

        let manifest = serde_json::json!({
            "format": "moondock-personal-backup",
            "schema_version": 1,
            "created_at_unix": ts,
            "file_count": file_count,
            "note": "MoonDock 个人换机全量备份（含立绘库、二改图、音色库、自建资源包与配置，不含语音大模型）"
        });
        let _ = fs::write(
            staging_dir.join("backup_manifest.json"),
            serde_json::to_string_pretty(&manifest).unwrap_or_default(),
        );

        let desktop = std::env::var("USERPROFILE")
            .map(|p| PathBuf::from(p).join("Desktop"))
            .unwrap_or_else(|_| root.clone());
        let _ = fs::create_dir_all(&desktop);
        let out_file = desktop.join(format!("MoonDock-Personal-Backup-{}.zip", ts));
        if out_file.is_file() {
            let _ = fs::remove_file(&out_file);
        }

        let src_ps = staging_dir.to_string_lossy().replace('\'', "''");
        let dst_ps = out_file.to_string_lossy().replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
             [System.IO.Compression.ZipFile]::CreateFromDirectory('{}', '{}', [System.IO.Compression.CompressionLevel]::Optimal, $false)",
            src_ps, dst_ps
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-Command", &script]);
        configure_hidden(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("打包换机备份失败: {}", e))?;
        let _ = fs::remove_dir_all(&staging_dir);

        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("生成换机备份 ZIP 失败: {}", err));
        }

        let size_bytes = fs::metadata(&out_file).map(|m| m.len()).unwrap_or(0);
        Ok(PersonalBackupResult {
            output_path: out_file.to_string_lossy().to_string(),
            size_bytes,
            file_count,
        })
    })
    .await
    .map_err(|e| format!("备份任务执行失败: {}", e))?
}

#[tauri::command]
pub async fn pick_personal_backup_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择 MoonDock 个人换机备份包 (.zip)'
$dlg.Filter = 'MoonDock 备份包 (*.zip)|*.zip|所有文件 (*.*)|*.*'
$dlg.Multiselect = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $dlg.FileName
}
"#;
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-STA", "-Command", script]);
        configure_hidden(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("打开文件选择器失败: {}", e))?;
        let picked = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if picked.is_empty() {
            Ok(None)
        } else {
            Ok(Some(picked))
        }
    })
    .await
    .map_err(|e| format!("选择备份文件失败: {}", e))?
}

#[tauri::command]
pub async fn restore_personal_backup(
    root_dir: String,
    backup_zip_path: String,
) -> Result<PersonalRestoreResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(root_dir.trim());
        let zip_path = PathBuf::from(backup_zip_path.trim());
        if !zip_path.is_file() {
            return Err("所选备份文件不存在".to_string());
        }
        fs::create_dir_all(&root).map_err(|e| format!("创建数据根目录失败: {}", e))?;

        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(1);
        let stage = std::env::temp_dir().join(format!("moondock-personal-restore-{}", ts));
        if stage.exists() {
            let _ = fs::remove_dir_all(&stage);
        }
        fs::create_dir_all(&stage).map_err(|e| format!("创建临时解压目录失败: {}", e))?;

        let zip_ps = zip_path.to_string_lossy().replace('\'', "''");
        let dst_ps = stage.to_string_lossy().replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
             [System.IO.Compression.ZipFile]::ExtractToDirectory('{}', '{}')",
            zip_ps, dst_ps
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-Command", &script]);
        configure_hidden(&mut cmd);
        let out = cmd
            .output()
            .map_err(|e| format!("解压备份包失败: {}", e))?;
        if !out.status.success() {
            let _ = fs::remove_dir_all(&stage);
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("备份包解压失败: {}", err));
        }

        if !stage.join("backup_manifest.json").is_file() && !stage.join("data").is_dir() {
            let _ = fs::remove_dir_all(&stage);
            return Err("无效的 MoonDock 换机备份包（缺少 backup_manifest.json 或 data 目录）".to_string());
        }

        let mut restored_files = 0usize;
        if stage.join("data").is_dir() {
            copy_backup_tree(&stage.join("data"), &root.join("data"), &mut restored_files)?;
        }
        for rel in [
            "backend/server.json",
            "comfy_overrides.json",
            ".moondock_ext.json",
        ] {
            let src_f = stage.join(rel);
            if src_f.is_file() {
                let dst_f = root.join(rel);
                if let Some(parent) = dst_f.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if fs::copy(&src_f, &dst_f).is_ok() {
                    restored_files += 1;
                }
            }
        }
        let _ = fs::remove_dir_all(&stage);

        Ok(PersonalRestoreResult {
            restored_files,
            backup_path: zip_path.to_string_lossy().to_string(),
        })
    })
    .await
    .map_err(|e| format!("还原任务执行失败: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pack_id_rejects_traversal() {
        assert!(validate_pack_id("../evil").is_err());
        assert!(validate_pack_id("a/b").is_err());
        assert!(validate_pack_id("meyou-sicang").is_ok());
    }

    #[test]
    fn standard_voice_filter_separates_custom_voices() {
        assert!(is_standard_base_voice_stem("男童01"));
        assert!(is_standard_base_voice_stem("女青02"));
        assert!(is_standard_base_voice_stem("中性01"));
        assert!(!is_standard_base_voice_stem("男童05-小秋-吆喝版"));
        assert!(!is_standard_base_voice_stem("罗小黑-01"));
        assert!(!is_standard_base_voice_stem("伊佐奇"));
    }

    #[test]
    fn four_track_ambient_filter_blocks_r_level_across_all_tracks() {
        // 常规四轨音效（含 环境音效01 与 事件音效01）必须保留
        assert!(!is_r_level_ambient_file("雨声.ogg", "环境音效/雨声.ogg"));
        assert!(!is_r_level_ambient_file("钢琴.mp3", "环境音效01/钢琴.mp3"));
        assert!(!is_r_level_ambient_file("房间_开门.ogg", "事件音效/房间_开门.ogg"));
        assert!(!is_r_level_ambient_file("电梯.mp3", "事件音效01/电梯.mp3"));

        // 分散在各轨道的 R 级音效必须全部过滤
        assert!(is_r_level_ambient_file("吞咽写实.ogg", "事件音效/吞咽写实.ogg"));
        assert!(is_r_level_ambient_file("呼吸嗅闻.ogg", "事件音效/呼吸嗅闻.ogg"));
        assert!(is_r_level_ambient_file("干呕剧烈.ogg", "事件音效/干呕剧烈.ogg"));
        assert!(is_r_level_ambient_file("拔出厚实.ogg", "事件音效/拔出厚实.ogg"));
        assert!(is_r_level_ambient_file("插入湿润.ogg", "事件音效/插入湿润.ogg"));
        assert!(is_r_level_ambient_file("深喉呛咳.ogg", "事件音效/深喉呛咳.ogg"));
        assert!(is_r_level_ambient_file("粘液吸裹.ogg", "事件音效/粘液吸裹.ogg"));
        assert!(is_r_level_ambient_file("舔舐单次.ogg", "事件音效/舔舐单次.ogg"));
    }

    #[test]
    fn builtin_packs_are_protected_without_portraits() {
        assert!(is_builtin_id(BUILTIN_VOICES_ID));
        assert!(is_builtin_id(BUILTIN_AMBIENT_ID));
        assert!(!is_builtin_id("builtin-portraits"));
        assert!(!is_builtin_id("meyou-sicang"));
    }

    #[test]
    fn catalog_hash_changes_when_enabled_changes() {
        let mut list = vec![PackSummary {
            pack_id: "demo".to_string(),
            name: "Demo".to_string(),
            author: String::new(),
            version: "v1.0.0".to_string(),
            description: String::new(),
            category: "voice".to_string(),
            visibility: "public".to_string(),
            enabled: true,
            is_builtin: false,
            origin: "local".to_string(),
            size_bytes: 100,
            counts: PackCounts {
                voices: 3,
                portraits: 0,
                ambient: 0,
                stickers: 0,
                total: 3,
            },
            cover_data_url: None,
            update_url: None,
            voice_obfuscated: false,
            storage_mode: "folder".to_string(),
            order: 0,
        }];
        let h1 = compute_catalog_hash(&list);
        list[0].enabled = false;
        let h2 = compute_catalog_hash(&list);
        assert_ne!(h1, h2);
    }
}
