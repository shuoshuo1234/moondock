use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub const VOICE_TAGS: &[&str] = &[
    "男-儿童", "男-少年", "男-青年", "男-中年", "男-老年",
    "女-儿童", "女-少年", "女-青年", "女-中年", "女-老年",
    "中性-未定",
];

const AUDIO_EXTS: &[&str] = &["wav", "mp3", "flac", "m4a", "ogg", "aac"];

const DEFAULT_SCENE_AUDIO_FILES: &[&str] = &[
    // 默认环境音效 (33)
    "乡村_傍晚.ogg", "人群.mp3", "公园.mp3", "办公室.mp3", "医院.mp3",
    "咖啡厅.mp3", "商场.mp3", "图书馆.mp3", "夜晚.mp3", "小雨.mp3",
    "市场.mp3", "微风.mp3", "房间.mp3", "暴雪.mp3", "校园.mp3",
    "森林.ogg", "森林_清晨.ogg", "森林_起风.ogg", "沙滩_海浪.ogg",
    "海浪.mp3", "溪流.mp3", "瀑布.ogg", "狂风.mp3", "篝火.mp3",
    "虫鸣.mp3", "蛙鸣.mp3", "街道.mp3", "酒吧.mp3", "雨声.ogg",
    "雨声_室内.ogg", "雷雨.mp3", "餐厅.mp3", "鸟鸣.mp3",
    // 默认环境音效01 (10)
    "悬疑.mp3", "火车.mp3", "时钟.mp3", "炒菜.mp3", "飞机.mp3",
    "汽车行驶.mp3", "地铁.mp3", "淋浴.mp3", "打字.mp3", "钢琴.mp3",
    // 默认常规事件音效 (22)
    "倒水.mp3", "刀剑.mp3", "喝水.mp3", "喝水日常.ogg", "开瓶.mp3",
    "微信.mp3", "房间_开门.ogg", "打火机.mp3", "拍照.mp3", "敲门.mp3",
    "枪声.mp3", "爆炸.mp3", "短信.mp3", "碎裂.mp3", "碰杯.mp3",
    "笑声.mp3", "翻书.mp3", "脚步.mp3", "门铃.mp3", "雷声.mp3",
    "鼓掌.mp3", "震动.mp3",
    // 默认常规事件音效01 (11)
    "警笛.mp3", "鸣笛.mp3", "救护车.mp3", "关门.mp3", "锁门.mp3",
    "挂断.mp3", "闹钟.mp3", "拉链.mp3", "电梯.mp3", "开门.mp3",
    "刹车.mp3",
];

const INTIMATE_AUDIO_KEYWORDS: &[&str] = &[
    "抽插", "打桩", "口交", "吮吸", "手淫", "指交", "震动棒",
    "舔舐", "深喉", "体内", "粘液", "射精", "口爆", "高潮", "潮吹",
    "插入", "拔出", "亲吻", "解皮带", "撕裂", "吞咽", "干呕",
    "衣物拉链", "衣物首饰", "呼吸嗅闻", "心跳-",
];

pub(crate) fn is_default_scene_audio(file_name: &str) -> bool {
    DEFAULT_SCENE_AUDIO_FILES.contains(&file_name)
}

pub(crate) fn is_r_level_scene_audio(file_name: &str, rel: &str) -> bool {
    let defaults: HashSet<&str> = DEFAULT_SCENE_AUDIO_FILES.iter().copied().collect();
    is_intimate_scene_audio(file_name, rel, &defaults)
}

fn is_intimate_scene_audio(name: &str, rel: &str, defaults: &HashSet<&str>) -> bool {
    let rel_norm = rel.replace('\\', "/").to_ascii_lowercase();
    if rel_norm.split('/').any(|seg| {
        matches!(seg, "亲密" | "intimate" | "nsfw" | "r18" | "r-18")
    }) {
        return true;
    }
    if defaults.contains(name) {
        return false;
    }
    INTIMATE_AUDIO_KEYWORDS.iter().any(|kw| name.contains(kw))
}

const EXT_STATE_FILE: &str = ".moondock_ext.json";

fn read_ext_audio_enabled(root: &Path) -> bool {
    let path = root.join(EXT_STATE_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("ext_audio_enabled").and_then(|b| b.as_bool()))
        .unwrap_or(false)
}

#[tauri::command]
pub fn set_ext_audio_enabled(root_dir: String, enabled: bool) -> Result<bool, String> {
    let root = PathBuf::from(root_dir.trim());
    if !root.is_dir() {
        return Err(format!("MoonVoice 根目录不存在: {}", root.display()));
    }
    let path = root.join(EXT_STATE_FILE);
    let mut json: serde_json::Value = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(obj) = json.as_object_mut() {
        obj.insert("ext_audio_enabled".to_string(), serde_json::Value::Bool(enabled));
    }
    let text = serde_json::to_string_pretty(&json)
        .map_err(|e| format!("序列化扩展状态失败: {}", e))?;
    fs::write(&path, format!("{}\n", text))
        .map_err(|e| format!("保存扩展状态失败: {}", e))?;
    Ok(enabled)
}

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode_base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        out.push(B64_TABLE[(b0 >> 2) & 0x3f] as char);
        out.push(B64_TABLE[((b0 << 4) | (b1 >> 4)) & 0x3f] as char);
        if chunk.len() > 1 {
            out.push(B64_TABLE[((b1 << 2) | (b2 >> 6)) & 0x3f] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_TABLE[b2 & 0x3f] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("webp") => "image/webp",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("wav") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("flac") => "audio/flac",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        _ => "application/octet-stream",
    }
}

fn file_to_data_url(path: &Path, max_bytes: u64) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > max_bytes {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    Some(format!("data:{};base64,{}", mime_for_path(path), encode_base64(&bytes)))
}

fn validate_rel_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().replace('\\', "/");
    if trimmed.is_empty() || trimmed.len() > 360 {
        return Err("路径长度无效".to_string());
    }
    if trimmed.contains('\0') || trimmed.contains(':') || trimmed.starts_with('/') {
        return Err("路径包含非法字符".to_string());
    }
    if trimmed
        .split('/')
        .any(|s| s.is_empty() || s == "." || s == "..")
    {
        return Err("禁止路径穿越".to_string());
    }
    Ok(trimmed)
}

fn resolve_safe_data_file(root: &Path, zone: &str, rel: &str) -> Result<PathBuf, String> {
    let raw_norm = rel.trim().replace('\\', "/");
    if zone == "voices" {
        if let Some(rest) = raw_norm.strip_prefix("pack:") {
            let (pid, inner_rel) = rest
                .split_once('/')
                .ok_or_else(|| "无效的资源包音色路径".to_string())?;
            if pid.is_empty()
                || pid.contains("..")
                || pid.contains('/')
                || pid.contains('\\')
                || pid.contains(':')
            {
                return Err("非法的资源包标识".to_string());
            }
            let clean_inner = validate_rel_path(inner_rel)?;
            let pack_root = root.join("data").join("packs").join(pid);
            for sub in ["assets/voices", "voices"] {
                let base_dir = pack_root.join(sub);
                if !base_dir.is_dir() {
                    continue;
                }
                let mut cand = base_dir.clone();
                for seg in clean_inner.split('/') {
                    cand.push(seg);
                }
                if let (Ok(base_canon), Ok(target_canon)) =
                    (base_dir.canonicalize(), cand.canonicalize())
                {
                    if target_canon.starts_with(&base_canon) && target_canon.is_file() {
                        return Ok(target_canon);
                    }
                }
            }
            return Err(format!("资源包音色文件不存在: {}", raw_norm));
        }
    }
    let zone_dir = match zone {
        "portrait_library" => root.join("data").join("portrait_library"),
        "voices" => root.join("data").join("voices"),
        "pjy" => root.join("data").join("pjy"),
        "styles" => root.join("data").join("styles"),
        _ => return Err(format!("不支持的数据区域: {}", zone)),
    };
    let clean_rel = validate_rel_path(rel)?;
    let mut candidate = zone_dir.clone();
    for seg in clean_rel.split('/') {
        candidate.push(seg);
    }
    let base_canon = zone_dir
        .canonicalize()
        .map_err(|e| format!("无法访问目录 {}: {}", zone_dir.display(), e))?;
    let target_canon = candidate
        .canonicalize()
        .map_err(|_| format!("文件不存在: {}", clean_rel))?;
    if !target_canon.starts_with(&base_canon) {
        return Err("安全拦截：文件路径越界".to_string());
    }
    if !target_canon.is_file() {
        return Err("目标不是有效文件".to_string());
    }
    Ok(target_canon)
}

fn sanitize_folder_name(name: &str) -> Result<String, String> {
    let cleaned: String = name
        .trim()
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'))
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        return Err("分类名称不能为空".to_string());
    }
    Ok(trimmed.to_string())
}

// ============================================================================
// Portrait Library (图坊)
// ============================================================================

#[derive(Serialize)]
pub struct LocalLibraryFolder {
    pub name: String,
    pub count: usize,
    pub source: String, // "bangumi" | "personal"
}

#[derive(Serialize)]
pub struct LocalLibraryStand {
    pub stand_id: String,
    pub orig_rel: String,
    pub cutout_rel: Option<String>,
    pub thumb_data_url: Option<String>,
}

#[derive(Serialize)]
pub struct LocalLibraryAlbum {
    pub album_id: String,
    pub rel: String,
    pub thumb_data_url: Option<String>,
}

#[derive(Serialize)]
pub struct LocalLibraryItem {
    pub char_key: String,
    pub char_name: String,
    pub folder_name: String,
    pub source: String, // "bangumi" | "personal"
    pub bangumi_id: Option<i64>,
    pub mtime: u64,
    pub active_stand: String,
    pub promo_rel: Option<String>,
    pub cover_source_rel: Option<String>,
    pub cover_data_url: Option<String>,
    pub avatar_data_url: Option<String>,
    pub stands: Vec<LocalLibraryStand>,
    pub albums: Vec<LocalLibraryAlbum>,
    pub album_stands: HashMap<String, String>,
    pub bound_cards: HashMap<String, String>,
}

#[derive(Serialize)]
pub struct LocalGalleryResponse {
    pub data_dir: String,
    pub exists: bool,
    pub folders: Vec<LocalLibraryFolder>,
    pub items: Vec<LocalLibraryItem>,
    pub error: Option<String>,
}

fn find_thumb_preferred(
    cdir: &Path,
    filename: &str,
    preferred_suffixes: &[&str],
    max_fallback_bytes: u64,
) -> Option<String> {
    let thumbs = cdir.join("_thumbs");
    for suffix in preferred_suffixes {
        let cand = thumbs.join(format!("{}.{}", filename, suffix));
        if cand.is_file() {
            if let Some(url) = file_to_data_url(&cand, 384 * 1024) {
                return Some(url);
            }
        }
    }
    let full = cdir.join(filename);
    file_to_data_url(&full, max_fallback_bytes)
}

fn find_thumb_or_preview(cdir: &Path, filename: &str, max_fallback_bytes: u64) -> Option<String> {
    find_thumb_preferred(cdir, filename, &["w320.webp", "w72.webp"], max_fallback_bytes)
}

fn files_have_same_bytes(a: &Path, b: &Path) -> bool {
    let (Ok(ma), Ok(mb)) = (fs::metadata(a), fs::metadata(b)) else {
        return false;
    };
    if !ma.is_file() || !mb.is_file() || ma.len() != mb.len() || ma.len() > 8 * 1024 * 1024 {
        return false;
    }
    match (fs::read(a), fs::read(b)) {
        (Ok(ba), Ok(bb)) => ba == bb,
        _ => false,
    }
}

#[derive(Default)]
struct PackHotplugState {
    disabled_voice_rels: HashSet<String>,
    enabled_pack_voices: Vec<(String, PathBuf, PathBuf)>, // (pack_id, vdir, wav_path)
    disabled_portrait_keys: HashSet<String>,              // "folder/char_key"
    enabled_pack_portraits: Vec<(String, String, PathBuf)>, // (folder_name, char_key, char_dir)
}

fn collect_pack_hotplug_state(root: &Path) -> PackHotplugState {
    let mut res = PackHotplugState::default();
    let packs_dir = root.join("data").join("packs");
    if !packs_dir.is_dir() {
        return res;
    }

    let state_path = packs_dir.join(".moondock_packs.json");
    let enabled_map: HashMap<String, bool> = fs::read_to_string(&state_path)
        .ok()
        .and_then(|txt| serde_json::from_str::<serde_json::Value>(&txt).ok())
        .and_then(|v| v.get("enabled").cloned())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();

    let mut enabled_voice_rels: HashSet<String> = HashSet::new();
    let mut enabled_portrait_keys: HashSet<String> = HashSet::new();
    let mut disabled_voice_candidates: HashSet<String> = HashSet::new();
    let mut disabled_portrait_candidates: HashSet<String> = HashSet::new();

    let Ok(rd) = fs::read_dir(&packs_dir) else {
        return res;
    };
    let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();

    for pack_path in entries {
        if !pack_path.is_dir() {
            continue;
        }
        let Some(pack_id) = pack_path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if pack_id.starts_with('.') {
            continue;
        }
        let is_enabled = *enabled_map.get(pack_id).unwrap_or(&true);

        // 1. 音色包热插拔收集
        for sub in ["assets/voices", "voices"] {
            let vdir = pack_path.join(sub);
            if !vdir.is_dir() {
                continue;
            }
            let mut wavs: Vec<PathBuf> = Vec::new();
            if let Ok(vr) = fs::read_dir(&vdir) {
                for e in vr.flatten() {
                    let p = e.path();
                    if p.is_file()
                        && p.extension()
                            .and_then(|x| x.to_str())
                            .map(|s| s.eq_ignore_ascii_case("wav"))
                            .unwrap_or(false)
                    {
                        wavs.push(p);
                    } else if p.is_dir() {
                        if let Ok(sr) = fs::read_dir(&p) {
                            for se in sr.flatten() {
                                let sp = se.path();
                                if sp.is_file()
                                    && sp
                                        .extension()
                                        .and_then(|x| x.to_str())
                                        .map(|s| s.eq_ignore_ascii_case("wav"))
                                        .unwrap_or(false)
                                {
                                    wavs.push(sp);
                                }
                            }
                        }
                    }
                }
            }
            for w in wavs {
                if let Ok(rel) = w.strip_prefix(&vdir) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    if is_enabled {
                        enabled_voice_rels.insert(rel_str);
                        res.enabled_pack_voices
                            .push((pack_id.to_string(), vdir.clone(), w));
                    } else {
                        disabled_voice_candidates.insert(rel_str);
                    }
                }
            }
        }

        // 2. 立绘包热插拔收集
        for sub in ["assets/portrait_library", "portrait_library"] {
            let pdir = pack_path.join(sub);
            if !pdir.is_dir() {
                continue;
            }
            if let Ok(fr) = fs::read_dir(&pdir) {
                for fe in fr.flatten() {
                    let fpath = fe.path();
                    if !fpath.is_dir() {
                        continue;
                    }
                    let Some(fname) = fpath.file_name().and_then(|s| s.to_str()) else {
                        continue;
                    };
                    if let Ok(cr) = fs::read_dir(&fpath) {
                        for ce in cr.flatten() {
                            let cpath = ce.path();
                            if !cpath.is_dir() || !cpath.join("meta.json").is_file() {
                                continue;
                            }
                            let Some(ckey) = cpath.file_name().and_then(|s| s.to_str()) else {
                                continue;
                            };
                            let key = format!("{}/{}", fname, ckey);
                            if is_enabled {
                                enabled_portrait_keys.insert(key);
                                res.enabled_pack_portraits.push((
                                    fname.to_string(),
                                    ckey.to_string(),
                                    cpath,
                                ));
                            } else {
                                disabled_portrait_candidates.insert(key);
                            }
                        }
                    }
                }
            }
        }
    }

    for rel in disabled_voice_candidates {
        if !enabled_voice_rels.contains(&rel) {
            res.disabled_voice_rels.insert(rel);
        }
    }
    for key in disabled_portrait_candidates {
        if !enabled_portrait_keys.contains(&key) {
            res.disabled_portrait_keys.insert(key);
        }
    }
    res
}

#[tauri::command]
pub fn load_local_gallery(root_dir: String) -> LocalGalleryResponse {
    let root = PathBuf::from(root_dir.trim());
    let lib_dir = root.join("data").join("portrait_library");
    let hotplug = collect_pack_hotplug_state(&root);
    if !lib_dir.is_dir() && hotplug.enabled_pack_portraits.is_empty() {
        return LocalGalleryResponse {
            data_dir: lib_dir.to_string_lossy().to_string(),
            exists: false,
            folders: Vec::new(),
            items: Vec::new(),
            error: Some(format!("未找到立绘库目录: {}", lib_dir.display())),
        };
    }

    let mut folder_char_map: std::collections::BTreeMap<String, Vec<(String, PathBuf)>> =
        std::collections::BTreeMap::new();
    let mut seen_portrait_keys: HashSet<String> = HashSet::new();

    if lib_dir.is_dir() {
        let mut folder_entries: Vec<PathBuf> = fs::read_dir(&lib_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        folder_entries.sort();

        for fdir in folder_entries {
            let Some(fname) = fdir.file_name().and_then(|n| n.to_str()).map(|s| s.to_string()) else {
                continue;
            };
            let entry = folder_char_map.entry(fname.clone()).or_default();
            let mut char_dirs: Vec<PathBuf> = fs::read_dir(&fdir)
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect();
            char_dirs.sort();
            for cdir in char_dirs {
                let Some(ckey) = cdir.file_name().and_then(|n| n.to_str()).map(|s| s.to_string()) else {
                    continue;
                };
                let full_key = format!("{}/{}", fname, ckey);
                if hotplug.disabled_portrait_keys.contains(&full_key) {
                    continue;
                }
                if seen_portrait_keys.insert(full_key) {
                    entry.push((ckey, cdir));
                }
            }
        }
    }

    // 合并所有已启用立绘包中的角色（热插拔，无基础 portrait_library 目录也能独立加载）
    for (fname, ckey, cdir) in hotplug.enabled_pack_portraits {
        let full_key = format!("{}/{}", fname, ckey);
        if seen_portrait_keys.insert(full_key) {
            folder_char_map
                .entry(fname)
                .or_default()
                .push((ckey, cdir));
        }
    }

    let mut folders = Vec::new();
    let mut items = Vec::new();

    for (fname, char_list) in folder_char_map {
        let mut folder_is_bgm = matches!(fname.as_str(), "Bangumi采集" | "番薯采集");
        let mut count = 0usize;

        for (ckey, cdir) in char_list {
            let mf = cdir.join("meta.json");
            if !mf.is_file() {
                continue;
            }
            let Ok(text) = fs::read_to_string(&mf) else {
                continue;
            };
            let Ok(meta) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue;
            };

            let char_name = meta
                .get("char_name")
                .and_then(|v| v.as_str())
                .unwrap_or(&ckey)
                .to_string();
            let bangumi_id = meta
                .get("bangumi_id")
                .or_else(|| meta.get("bgm_id"))
                .and_then(|v| v.as_i64());
            let item_is_bgm = bangumi_id.is_some()
                || meta.get("source").and_then(|v| v.as_str()) == Some("bangumi")
                || matches!(fname.as_str(), "Bangumi采集" | "番薯采集");
            if item_is_bgm {
                folder_is_bgm = true;
            }

            let mtime = fs::metadata(&mf)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);

            let mut stands = Vec::new();
            if let Some(arr) = meta.get("stands").and_then(|v| v.as_array()) {
                for s in arr {
                    let Some(sid) = s.as_str() else { continue };
                    let orig_name = format!("{}.png", sid);
                    let orig_path = cdir.join(&orig_name);
                    if !orig_path.is_file() {
                        continue;
                    }
                    let cutout_name = format!("{}.cutout.png", sid);
                    let cutout_rel = if cdir.join(&cutout_name).is_file() {
                        Some(format!("{}/{}/{}", fname, ckey, cutout_name))
                    } else {
                        None
                    };
                    let thumb_data_url = find_thumb_or_preview(&cdir, &orig_name, 2 * 1024 * 1024);
                    stands.push(LocalLibraryStand {
                        stand_id: sid.to_string(),
                        orig_rel: format!("{}/{}/{}", fname, ckey, orig_name),
                        cutout_rel,
                        thumb_data_url,
                    });
                }
            }

            let active_stand = meta
                .get("active_stand")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| stands.first().map(|s| s.stand_id.clone()).unwrap_or_default());

            let mut albums = Vec::new();
            let mut seen_aids: std::collections::HashSet<String> = std::collections::HashSet::new();
            if let Some(arr) = meta.get("albums").and_then(|v| v.as_array()) {
                for a in arr {
                    let Some(aid) = a.as_str() else { continue };
                    let alb_name = format!("{}.png", aid);
                    if !seen_aids.insert(aid.to_string()) || !cdir.join(&alb_name).is_file() {
                        continue;
                    }
                    let thumb_data_url = find_thumb_or_preview(&cdir, &alb_name, 2 * 1024 * 1024);
                    albums.push(LocalLibraryAlbum {
                        album_id: aid.to_string(),
                        rel: format!("{}/{}/{}", fname, ckey, alb_name),
                        thumb_data_url,
                    });
                }
            }
            // 自愈扫描：磁盘存在 album_*.png 但 meta.json 漏记时自动补全
            if let Ok(rd) = fs::read_dir(&cdir) {
                let mut disk_aids: Vec<String> = rd
                    .flatten()
                    .filter_map(|e| {
                        let p = e.path();
                        if !p.is_file() {
                            return None;
                        }
                        let ext = p.extension()?.to_str()?.to_ascii_lowercase();
                        if ext != "png" {
                            return None;
                        }
                        let stem = p.file_stem()?.to_str()?.to_string();
                        if stem.starts_with("album_") && !seen_aids.contains(&stem) {
                            Some(stem)
                        } else {
                            None
                        }
                    })
                    .collect();
                disk_aids.sort_by(|a, b| {
                    let na = a.trim_start_matches("album_").parse::<u64>().unwrap_or(u64::MAX);
                    let nb = b.trim_start_matches("album_").parse::<u64>().unwrap_or(u64::MAX);
                    na.cmp(&nb).then_with(|| a.cmp(b))
                });
                for aid in disk_aids {
                    let alb_name = format!("{}.png", aid);
                    let thumb_data_url = find_thumb_or_preview(&cdir, &alb_name, 2 * 1024 * 1024);
                    albums.push(LocalLibraryAlbum {
                        album_id: aid,
                        rel: format!("{}/{}/{}", fname, ckey, alb_name),
                        thumb_data_url,
                    });
                }
            }

            let promo_path = cdir.join("promo.png");
            let promo_rel = if promo_path.is_file() {
                Some(format!("{}/{}/promo.png", fname, ckey))
            } else {
                stands.first().map(|s| s.orig_rel.clone())
            };

            let cover_data_url = if promo_path.is_file() {
                find_thumb_or_preview(&cdir, "promo.png", 2 * 1024 * 1024)
            } else {
                stands.first().and_then(|s| s.thumb_data_url.clone())
            };

            // Determine which stand/album image matches the current promo cover
            let cover_source_rel = meta
                .get("promo_source_rel")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| {
                    if !promo_path.is_file() {
                        return stands.first().map(|s| s.orig_rel.clone());
                    }
                    for s in &stands {
                        let fname_only = format!("{}.png", s.stand_id);
                        if files_have_same_bytes(&promo_path, &cdir.join(fname_only)) {
                            return Some(s.orig_rel.clone());
                        }
                    }
                    for a in &albums {
                        let fname_only = format!("{}.png", a.album_id);
                        if files_have_same_bytes(&promo_path, &cdir.join(fname_only)) {
                            return Some(a.rel.clone());
                        }
                    }
                    None
                });

            // Footer cutout avatar (matches plugin mv-lib-avatar priority)
            let active_stand_obj = stands
                .iter()
                .find(|s| s.stand_id == active_stand)
                .or_else(|| stands.first());
            let avatar_data_url = active_stand_obj
                .and_then(|s| {
                    if s.cutout_rel.is_some() {
                        find_thumb_preferred(
                            &cdir,
                            &format!("{}.cutout.png", s.stand_id),
                            &["w72.webp", "w320.webp"],
                            512 * 1024,
                        )
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    active_stand_obj.and_then(|s| {
                        find_thumb_preferred(
                            &cdir,
                            &format!("{}.png", s.stand_id),
                            &["w72.webp", "w320.webp"],
                            512 * 1024,
                        )
                    })
                })
                .or_else(|| {
                    if promo_path.is_file() {
                        find_thumb_preferred(
                            &cdir,
                            "promo.png",
                            &["w72.webp", "w320.webp"],
                            512 * 1024,
                        )
                    } else {
                        None
                    }
                });

            let album_stands: HashMap<String, String> = meta
                .get("album_stands")
                .and_then(|v| v.as_object())
                .map(|obj| {
                    obj.iter()
                        .filter_map(|(k, v)| v.as_str().map(|sv| (k.clone(), sv.to_string())))
                        .collect()
                })
                .unwrap_or_default();

            let bound_cards: HashMap<String, String> = meta
                .get("bound_cards")
                .and_then(|v| v.as_object())
                .map(|obj| {
                    obj.iter()
                        .filter_map(|(k, v)| v.as_str().map(|sv| (k.clone(), sv.to_string())))
                        .collect()
                })
                .unwrap_or_default();

            count += 1;
            items.push(LocalLibraryItem {
                char_key: ckey,
                char_name,
                folder_name: fname.clone(),
                source: if item_is_bgm {
                    "bangumi".to_string()
                } else {
                    "personal".to_string()
                },
                bangumi_id,
                mtime,
                active_stand,
                promo_rel,
                cover_source_rel,
                cover_data_url,
                avatar_data_url,
                stands,
                albums,
                album_stands,
                bound_cards,
            });
        }

        folders.push(LocalLibraryFolder {
            name: fname,
            count,
            source: if folder_is_bgm {
                "bangumi".to_string()
            } else {
                "personal".to_string()
            },
        });
    }

    items.sort_by(|a, b| b.mtime.cmp(&a.mtime).then_with(|| a.char_name.cmp(&b.char_name)));

    LocalGalleryResponse {
        data_dir: lib_dir.to_string_lossy().to_string(),
        exists: true,
        folders,
        items,
        error: None,
    }
}

#[tauri::command]
pub fn create_local_gallery_folder(root_dir: String, folder_name: String) -> Result<String, String> {
    let fname = sanitize_folder_name(&folder_name)?;
    let target = PathBuf::from(root_dir.trim())
        .join("data")
        .join("portrait_library")
        .join(&fname);
    fs::create_dir_all(&target).map_err(|e| format!("创建分类失败: {}", e))?;
    Ok(fname)
}

#[tauri::command]
pub fn rename_local_gallery_item(
    root_dir: String,
    folder_name: String,
    char_key: String,
    new_name: String,
) -> Result<String, String> {
    let clean_name = new_name.trim();
    if clean_name.is_empty() {
        return Err("角色名称不能为空".to_string());
    }
    let root = PathBuf::from(root_dir.trim());
    let mf = resolve_safe_data_file(
        &root,
        "portrait_library",
        &format!("{}/{}/meta.json", folder_name.trim(), char_key.trim()),
    )?;
    let content = fs::read_to_string(&mf).map_err(|e| format!("读取 meta.json 失败: {}", e))?;
    let mut json: serde_json::Value =
        serde_json::from_str(&content).map_err(|e| format!("解析 meta.json 失败: {}", e))?;
    let obj = json
        .as_object_mut()
        .ok_or_else(|| "meta.json 格式异常".to_string())?;
    obj.insert("char_name".to_string(), serde_json::Value::String(clean_name.to_string()));
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    obj.insert("updated_at".to_string(), serde_json::Value::Number(now.into()));
    let out = serde_json::to_string(&json).map_err(|e| format!("序列化失败: {}", e))?;
    fs::write(&mf, out).map_err(|e| format!("写入 meta.json 失败: {}", e))?;
    Ok(clean_name.to_string())
}

#[tauri::command]
pub fn delete_local_gallery_item(
    root_dir: String,
    folder_name: String,
    char_key: String,
    stand_id: Option<String>,
) -> Result<(), String> {
    let root = PathBuf::from(root_dir.trim());
    let lib_dir = root.join("data").join("portrait_library");
    let fname = sanitize_folder_name(&folder_name)?;
    let ckey = sanitize_folder_name(&char_key)?;
    let cdir = lib_dir.join(&fname).join(&ckey);
    if !cdir.is_dir() {
        return Ok(());
    }
    let base_canon = lib_dir
        .canonicalize()
        .map_err(|e| format!("无法访问立绘库: {}", e))?;
    let target_canon = cdir
        .canonicalize()
        .map_err(|e| format!("无法访问角色目录: {}", e))?;
    if !target_canon.starts_with(&base_canon) {
        return Err("安全拦截：目录越界".to_string());
    }

    if let Some(sid) = stand_id.filter(|s| !s.trim().is_empty()) {
        let safe_sid = sanitize_folder_name(&sid)?;
        let _ = fs::remove_file(target_canon.join(format!("{}.png", safe_sid)));
        let _ = fs::remove_file(target_canon.join(format!("{}.cutout.png", safe_sid)));
        let mf = target_canon.join("meta.json");
        if mf.is_file() {
            if let Ok(text) = fs::read_to_string(&mf) {
                if let Ok(mut meta) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(obj) = meta.as_object_mut() {
                        let new_stands: Vec<serde_json::Value> = obj
                            .get("stands")
                            .and_then(|v| v.as_array())
                            .map(|arr| {
                                arr.iter()
                                    .filter(|x| x.as_str() != Some(safe_sid.as_str()))
                                    .cloned()
                                    .collect()
                            })
                            .unwrap_or_default();
                        let first_sid = new_stands
                            .first()
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        obj.insert("stands".to_string(), serde_json::Value::Array(new_stands));
                        if obj.get("active_stand").and_then(|v| v.as_str()) == Some(safe_sid.as_str()) {
                            obj.insert("active_stand".to_string(), serde_json::Value::String(first_sid));
                        }
                        if let Ok(out) = serde_json::to_string(&meta) {
                            let _ = fs::write(&mf, out);
                        }
                    }
                }
            }
        }
    } else {
        fs::remove_dir_all(&target_canon).map_err(|e| format!("删除角色目录失败: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_local_gallery_active_stand(
    root_dir: String,
    folder_name: String,
    char_key: String,
    stand_id: String,
) -> Result<String, String> {
    let root = PathBuf::from(root_dir.trim());
    let clean_sid = stand_id.trim();
    if clean_sid.is_empty() {
        return Err("stand_id 不能为空".to_string());
    }
    let mf = resolve_safe_data_file(
        &root,
        "portrait_library",
        &format!("{}/{}/meta.json", folder_name.trim(), char_key.trim()),
    )?;
    let content = fs::read_to_string(&mf).map_err(|e| format!("读取 meta.json 失败: {}", e))?;
    let mut json: serde_json::Value =
        serde_json::from_str(&content).map_err(|e| format!("解析 meta.json 失败: {}", e))?;
    let obj = json
        .as_object_mut()
        .ok_or_else(|| "meta.json 格式异常".to_string())?;
    let exists_in_stands = obj
        .get("stands")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().any(|x| x.as_str() == Some(clean_sid)))
        .unwrap_or(false);
    if !exists_in_stands {
        return Err(format!("立绘 {} 不存在于当前角色记录中", clean_sid));
    }
    obj.insert("active_stand".to_string(), serde_json::Value::String(clean_sid.to_string()));
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    obj.insert("updated_at".to_string(), serde_json::Value::Number(now.into()));
    let out = serde_json::to_string(&json).map_err(|e| format!("序列化失败: {}", e))?;
    fs::write(&mf, out).map_err(|e| format!("写入 meta.json 失败: {}", e))?;
    Ok(clean_sid.to_string())
}

#[tauri::command]
pub fn set_local_gallery_cover(
    root_dir: String,
    folder_name: String,
    char_key: String,
    source_rel: String,
) -> Result<String, String> {
    let root = PathBuf::from(root_dir.trim());
    let src = resolve_safe_data_file(&root, "portrait_library", &source_rel)?;
    let mf = resolve_safe_data_file(
        &root,
        "portrait_library",
        &format!("{}/{}/meta.json", folder_name.trim(), char_key.trim()),
    )?;
    let cdir = mf
        .parent()
        .ok_or_else(|| "角色目录无效".to_string())?;
    let src_parent = src.parent().ok_or_else(|| "源图片目录无效".to_string())?;
    if src_parent != cdir {
        return Err("安全拦截：只能使用当前角色目录内的图片作为封面".to_string());
    }

    let promo_dst = cdir.join("promo.png");
    fs::copy(&src, &promo_dst).map_err(|e| format!("更新封面 promo.png 失败: {}", e))?;

    // Clear stale promo thumbnails so UI immediately renders the newly chosen cover
    let thumbs_dir = cdir.join("_thumbs");
    if thumbs_dir.is_dir() {
        for suffix in ["w72.webp", "w320.webp", "w640.webp"] {
            let _ = fs::remove_file(thumbs_dir.join(format!("promo.png.{}", suffix)));
        }
    }

    if let Ok(content) = fs::read_to_string(&mf) {
        if let Ok(mut json) = serde_json::from_str::<serde_json::Value>(&content) {
            if let Some(obj) = json.as_object_mut() {
                obj.insert(
                    "promo_source_rel".to_string(),
                    serde_json::Value::String(source_rel.replace('\\', "/")),
                );
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                obj.insert("updated_at".to_string(), serde_json::Value::Number(now.into()));
                if let Ok(out) = serde_json::to_string(&json) {
                    let _ = fs::write(&mf, out);
                }
            }
        }
    }

    Ok(source_rel.replace('\\', "/"))
}

// ============================================================================
// Voices (声坊 · 音色库)
// ============================================================================

#[derive(Serialize)]
pub struct LocalVoiceItem {
    pub filename: String,
    pub name: String,
    pub ref_text: String,
    pub default_instruction: String,
    pub guidance_scale: f64,
    pub rms_dbfs: f64,
    pub duration_s: f64,
    pub sample_rate: u32,
    pub tag: String,
    pub folder: String,
    pub ready: bool,
    pub has_avatar: bool,
    pub avatar_rel: Option<String>,
    pub avatar_data_url: Option<String>,
}

#[derive(Serialize)]
pub struct LocalVoicesResponse {
    pub data_dir: String,
    pub exists: bool,
    pub tags: Vec<String>,
    pub tag_counts: HashMap<String, usize>,
    pub voices: Vec<LocalVoiceItem>,
    pub error: Option<String>,
}

fn find_voice_avatar(wav_path: &Path) -> Option<PathBuf> {
    let stem = wav_path.file_stem()?.to_str()?;
    let parent = wav_path.parent()?;
    for ext in [".avatar.webp", ".avatar.png", ".avatar.jpg", ".avatar.jpeg"] {
        let cand = parent.join(format!("{}{}", stem, ext));
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

#[tauri::command]
pub fn load_local_voices(root_dir: String) -> LocalVoicesResponse {
    let root = PathBuf::from(root_dir.trim());
    let voices_dir = root.join("data").join("voices");
    let tags: Vec<String> = VOICE_TAGS.iter().map(|s| s.to_string()).collect();
    let hotplug = collect_pack_hotplug_state(&root);

    if !voices_dir.is_dir() && hotplug.enabled_pack_voices.is_empty() {
        return LocalVoicesResponse {
            data_dir: voices_dir.to_string_lossy().to_string(),
            exists: false,
            tags,
            tag_counts: HashMap::new(),
            voices: Vec::new(),
            error: Some(format!("未找到音色库目录: {}", voices_dir.display())),
        };
    }

    let mut wav_files: Vec<(String, PathBuf, PathBuf)> = Vec::new();
    let mut seen_rels: HashSet<String> = HashSet::new();
    if voices_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&voices_dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|x| x.to_str())
                        .map(|s| s.eq_ignore_ascii_case("wav"))
                        .unwrap_or(false)
                {
                    if let Ok(r) = p.strip_prefix(&voices_dir) {
                        let rel = r.to_string_lossy().replace('\\', "/");
                        if !hotplug.disabled_voice_rels.contains(&rel) && seen_rels.insert(rel.clone()) {
                            wav_files.push((rel, voices_dir.clone(), p));
                        }
                    }
                } else if p.is_dir() {
                    if let Ok(sub_entries) = fs::read_dir(&p) {
                        for se in sub_entries.flatten() {
                            let sp = se.path();
                            if sp.is_file()
                                && sp
                                    .extension()
                                    .and_then(|x| x.to_str())
                                    .map(|s| s.eq_ignore_ascii_case("wav"))
                                    .unwrap_or(false)
                            {
                                if let Ok(r) = sp.strip_prefix(&voices_dir) {
                                    let rel = r.to_string_lossy().replace('\\', "/");
                                    if !hotplug.disabled_voice_rels.contains(&rel)
                                        && seen_rels.insert(rel.clone())
                                    {
                                        wav_files.push((rel, voices_dir.clone(), sp));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 合并所有已启用资源包中的音色（热插拔）
    for (pack_id, vdir, wav_path) in hotplug.enabled_pack_voices {
        if let Ok(r) = wav_path.strip_prefix(&vdir) {
            let rel = r.to_string_lossy().replace('\\', "/");
            if seen_rels.insert(rel.clone()) {
                wav_files.push((format!("pack:{}/{}", pack_id, rel), vdir, wav_path));
            }
        }
    }

    let mut tag_counts: HashMap<String, usize> = HashMap::new();
    for t in VOICE_TAGS {
        tag_counts.insert((*t).to_string(), 0);
    }

    let mut voices = Vec::new();
    for (rel, base_vdir, wav) in wav_files {
        let rel_for_folder = rel
            .strip_prefix("pack:")
            .and_then(|s| s.split_once('/').map(|(_, rest)| rest))
            .unwrap_or(&rel);
        let folder = rel_for_folder
            .rsplit_once('/')
            .map(|(dir, _)| dir.to_string())
            .unwrap_or_default();
        let stem = wav
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&rel)
            .to_string();

        let json_path = wav.with_extension("json");
        let meta: serde_json::Value = fs::read_to_string(&json_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::Value::Object(serde_json::Map::new()));

        let txt_path = wav.with_extension("txt");
        let txt_ref = fs::read_to_string(&txt_path)
            .ok()
            .map(|s| s.trim().trim_start_matches('\u{feff}').to_string());

        let ref_text = txt_ref
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                meta.get("ref_text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string()
            });

        let name = meta
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&stem)
            .to_string();
        let tag = if !folder.is_empty() {
            folder.clone()
        } else {
            meta.get("tag")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        if !tag.is_empty() {
            *tag_counts.entry(tag.clone()).or_insert(0) += 1;
        }

        let default_instruction = meta
            .get("default_instruction")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let guidance_scale = meta
            .get("guidance_scale")
            .and_then(|v| v.as_f64())
            .unwrap_or(4.0);
        let rms_dbfs = meta.get("rms_dbfs").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let duration_s = meta.get("duration_s").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let sample_rate = meta
            .get("sample_rate")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32;

        let avatar_path = find_voice_avatar(&wav);
        let avatar_rel = avatar_path.as_ref().and_then(|p| {
            p.strip_prefix(&base_vdir)
                .ok()
                .map(|r| r.to_string_lossy().replace('\\', "/"))
        });
        let avatar_data_url = avatar_path
            .as_deref()
            .and_then(|p| file_to_data_url(p, 256 * 1024));

        voices.push(LocalVoiceItem {
            filename: rel,
            name,
            ready: !ref_text.is_empty(),
            ref_text,
            default_instruction,
            guidance_scale,
            rms_dbfs,
            duration_s,
            sample_rate,
            tag,
            folder,
            has_avatar: avatar_path.is_some(),
            avatar_rel,
            avatar_data_url,
        });
    }

    voices.sort_by(|a, b| a.filename.cmp(&b.filename));

    LocalVoicesResponse {
        data_dir: voices_dir.to_string_lossy().to_string(),
        exists: true,
        tags,
        tag_counts,
        voices,
        error: None,
    }
}

#[derive(Deserialize)]
pub struct VoiceMetaUpdateArgs {
    pub root_dir: String,
    pub voice_id: String,
    pub name: Option<String>,
    pub ref_text: Option<String>,
    pub default_instruction: Option<String>,
    pub guidance_scale: Option<f64>,
}

#[tauri::command]
pub fn update_local_voice_meta(args: VoiceMetaUpdateArgs) -> Result<(), String> {
    let root = PathBuf::from(args.root_dir.trim());
    let wav = resolve_safe_data_file(&root, "voices", &args.voice_id)?;
    let json_path = wav.with_extension("json");
    let txt_path = wav.with_extension("txt");

    let mut meta: serde_json::Value = fs::read_to_string(&json_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::Value::Object(serde_json::Map::new()));

    let obj = meta
        .as_object_mut()
        .ok_or_else(|| "音色 JSON 元数据格式异常".to_string())?;

    if let Some(n) = args.name {
        obj.insert("name".to_string(), serde_json::Value::String(n.trim().to_string()));
    }
    if let Some(inst) = args.default_instruction {
        obj.insert(
            "default_instruction".to_string(),
            serde_json::Value::String(inst.trim().to_string()),
        );
    }
    if let Some(gs) = args.guidance_scale {
        obj.insert("guidance_scale".to_string(), serde_json::json!(gs));
    }
    if let Some(rt) = args.ref_text {
        let clean = rt.trim().to_string();
        obj.insert("ref_text".to_string(), serde_json::Value::String(clean.clone()));
        if clean.is_empty() {
            let _ = fs::remove_file(&txt_path);
        } else {
            fs::write(&txt_path, &clean).map_err(|e| format!("写入逐字稿 .txt 失败: {}", e))?;
        }
    }

    let formatted =
        serde_json::to_string_pretty(&meta).map_err(|e| format!("序列化失败: {}", e))?;
    fs::write(&json_path, format!("{}\n", formatted))
        .map_err(|e| format!("写入音色元数据失败: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn delete_local_voice_avatar(root_dir: String, voice_id: String) -> Result<bool, String> {
    let root = PathBuf::from(root_dir.trim());
    let clean_id = voice_id.trim().replace('\\', "/").trim_start_matches('/').to_string();
    let wav = if let Some(rest) = clean_id.strip_prefix("pack:") {
        let (pid, rel) = rest
            .split_once('/')
            .ok_or_else(|| "无效的资源包音色路径".to_string())?;
        let valid_rel = validate_rel_path(rel)?;
        let mut found: Option<PathBuf> = None;
        for sub in ["assets/voices", "voices"] {
            let cand = root.join("data").join("packs").join(pid).join(sub).join(&valid_rel);
            if cand.is_file() {
                found = Some(cand);
                break;
            }
        }
        found.ok_or_else(|| format!("未找到资源包音色文件: {}", clean_id))?
    } else {
        resolve_safe_data_file(&root, "voices", &clean_id)?
    };

    let Some(stem) = wav.file_stem().and_then(|s| s.to_str()) else {
        return Err("无效的音色文件名".to_string());
    };
    let Some(parent) = wav.parent() else {
        return Err("无效的音色目录".to_string());
    };
    let mut removed = false;
    for ext in [".avatar.webp", ".avatar.png", ".avatar.jpg", ".avatar.jpeg"] {
        let cand = parent.join(format!("{}{}", stem, ext));
        if cand.is_file() {
            fs::remove_file(&cand).map_err(|e| format!("删除头像文件失败: {}", e))?;
            removed = true;
        }
    }
    Ok(removed)
}

// ============================================================================
// Scene Audios (声坊 · 4轨场景音效)
// ============================================================================

#[derive(Serialize)]
pub struct LocalSceneAudioItem {
    pub track: String, // "ambient" | "ambient1" | "event" | "event1"
    pub name: String,
    pub rel: String,
    pub size_bytes: u64,
    pub is_default: bool,
}

#[derive(Serialize)]
pub struct LocalSceneAudiosResponse {
    pub data_dir: String,
    pub exists: bool,
    pub track_counts: HashMap<String, usize>,
    pub items: Vec<LocalSceneAudioItem>,
    pub ext_audio_present: bool,
    pub ext_audio_enabled: bool,
    pub error: Option<String>,
}

fn scan_audio_dir(
    dir: &Path,
    pjy_root: &Path,
    track: &str,
    recursive: bool,
    defaults: &HashSet<&str>,
    ext_found: &mut bool,
    out: &mut Vec<LocalSceneAudioItem>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for p in paths {
        if p.is_dir() && recursive {
            scan_audio_dir(&p, pjy_root, track, true, defaults, ext_found, out);
        } else if p.is_file() {
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if !AUDIO_EXTS.contains(&ext.as_str()) {
                continue;
            }
            let Ok(rel_path) = p.strip_prefix(pjy_root) else {
                continue;
            };
            let rel = rel_path.to_string_lossy().replace('\\', "/");
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&rel)
                .to_string();
            // Privacy guard: NEVER expose R-level / intimate filenames, paths, or counts to UI
            if is_intimate_scene_audio(&name, &rel, defaults) {
                *ext_found = true;
                continue;
            }
            let size_bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            let is_default = defaults.contains(name.as_str());
            out.push(LocalSceneAudioItem {
                track: track.to_string(),
                name,
                rel,
                size_bytes,
                is_default,
            });
        }
    }
}

#[tauri::command]
pub fn load_local_scene_audios(root_dir: String) -> LocalSceneAudiosResponse {
    let root = PathBuf::from(root_dir.trim());
    let pjy_dir = root.join("data").join("pjy");
    let ext_audio_enabled = read_ext_audio_enabled(&root);
    if !pjy_dir.is_dir() {
        return LocalSceneAudiosResponse {
            data_dir: pjy_dir.to_string_lossy().to_string(),
            exists: false,
            track_counts: HashMap::new(),
            items: Vec::new(),
            ext_audio_present: false,
            ext_audio_enabled,
            error: Some(format!("未找到场景音效目录: {}", pjy_dir.display())),
        };
    }

    let defaults: HashSet<&str> = DEFAULT_SCENE_AUDIO_FILES.iter().copied().collect();
    let mut items = Vec::new();
    let mut track_counts = HashMap::new();
    let mut ext_audio_present = false;

    for (track, subdir, include_root) in [
        ("ambient", "环境音效", true),
        ("ambient1", "环境音效01", false),
        ("event", "事件音效", false),
        ("event1", "事件音效01", false),
    ] {
        let before = items.len();
        let sub_path = pjy_dir.join(subdir);
        if sub_path.is_dir() {
            scan_audio_dir(
                &sub_path,
                &pjy_dir,
                track,
                true,
                &defaults,
                &mut ext_audio_present,
                &mut items,
            );
        }
        if include_root {
            scan_audio_dir(
                &pjy_dir,
                &pjy_dir,
                track,
                false,
                &defaults,
                &mut ext_audio_present,
                &mut items,
            );
        }
        track_counts.insert(track.to_string(), items.len() - before);
    }

    LocalSceneAudiosResponse {
        data_dir: pjy_dir.to_string_lossy().to_string(),
        exists: true,
        track_counts,
        items,
        ext_audio_present,
        ext_audio_enabled: ext_audio_present && ext_audio_enabled,
        error: None,
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct LocalStyleItem {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub tags: String,
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub thumb: String,
}

#[derive(Serialize)]
pub struct LocalStylesResponse {
    pub exists: bool,
    pub items: Vec<LocalStyleItem>,
    pub categories: Vec<String>,
}

#[tauri::command]
pub fn load_local_styles(root_dir: String) -> LocalStylesResponse {
    let styles_file = PathBuf::from(root_dir.trim())
        .join("data")
        .join("styles")
        .join("styles.json");
    if !styles_file.is_file() {
        return LocalStylesResponse {
            exists: false,
            items: Vec::new(),
            categories: Vec::new(),
        };
    }
    let Ok(txt) = fs::read_to_string(&styles_file) else {
        return LocalStylesResponse {
            exists: false,
            items: Vec::new(),
            categories: Vec::new(),
        };
    };
    let items: Vec<LocalStyleItem> = serde_json::from_str(&txt).unwrap_or_default();
    let mut cats: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for item in &items {
        let c = item.category.trim();
        if !c.is_empty() && seen.insert(c.to_string()) {
            cats.push(c.to_string());
        }
    }
    LocalStylesResponse {
        exists: true,
        items,
        categories: cats,
    }
}

#[tauri::command]
pub fn read_data_media_data_url(
    root_dir: String,
    zone: String,
    rel_path: String,
) -> Result<String, String> {
    let root = PathBuf::from(root_dir.trim());
    let target = resolve_safe_data_file(&root, &zone, &rel_path)?;
    let max_bytes: u64 = 24 * 1024 * 1024;
    let meta = fs::metadata(&target).map_err(|e| format!("读取文件信息失败: {}", e))?;
    if meta.len() > max_bytes {
        return Err("文件超过离线预览上限（24 MB），请启动侧车网关以流式播放".to_string());
    }
    let bytes = fs::read(&target).map_err(|e| format!("读取文件失败: {}", e))?;
    Ok(format!(
        "data:{};base64,{}",
        mime_for_path(&target),
        encode_base64(&bytes)
    ))
}

#[tauri::command]
pub fn move_scene_audio_track(
    root_dir: String,
    rel_path: String,
    target_track: String,
) -> Result<String, String> {
    let root = PathBuf::from(root_dir.trim());
    let pjy_dir = root.join("data").join("pjy");
    if !pjy_dir.is_dir() {
        return Err("未找到本地音效目录 data/pjy".to_string());
    }

    let clean_rel = validate_rel_path(&rel_path)?;
    let src = pjy_dir.join(&clean_rel);
    if !src.is_file() {
        return Err(format!("音效文件不存在: {}", clean_rel));
    }
    let file_name = src
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "无效的文件名".to_string())?
        .to_string();

    if is_default_scene_audio(&file_name) {
        return Err("内置基础音效不支持调整轨道".to_string());
    }
    if is_r_level_scene_audio(&file_name, &clean_rel) {
        return Err("该音效不支持在此处调整轨道".to_string());
    }

    let target_subdir = match target_track.trim() {
        "ambient" => "环境音效",
        "ambient1" => "环境音效01",
        "event" => "事件音效",
        "event1" => "事件音效01",
        other => return Err(format!("未知的目标轨道: {}", other)),
    };

    let dst_dir = pjy_dir.join(target_subdir);
    fs::create_dir_all(&dst_dir).map_err(|e| format!("创建轨道目录失败: {}", e))?;
    let dst = dst_dir.join(&file_name);

    if src == dst {
        return Ok(format!("{}/{}", target_subdir, file_name));
    }
    if dst.exists() {
        return Err(format!("目标轨道「{}」下已存在同名文件 {}", target_subdir, file_name));
    }

    fs::rename(&src, &dst).map_err(|e| format!("移动音效文件失败: {}", e))?;
    Ok(format!("{}/{}", target_subdir, file_name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn rel_path_blocks_traversal() {
        assert!(validate_rel_path("罗小黑战记2/abc/promo.png").is_ok());
        assert!(validate_rel_path("../secret.txt").is_err());
        assert!(validate_rel_path("a/../b").is_err());
        assert!(validate_rel_path("/etc/passwd").is_err());
        assert!(validate_rel_path("C:/Windows/win.ini").is_err());
    }

    #[test]
    fn intimate_audio_filter_hides_r_level_only() {
        let defaults: HashSet<&str> = DEFAULT_SCENE_AUDIO_FILES.iter().copied().collect();
        // R-level examples (including circled items in screenshot)
        assert!(is_intimate_scene_audio("吞咽粘稠.ogg", "事件音效/吞咽粘稠.ogg", &defaults));
        assert!(is_intimate_scene_audio("干呕剧烈.ogg", "事件音效/干呕剧烈.ogg", &defaults));
        assert!(is_intimate_scene_audio("干呕轻柔.ogg", "事件音效/干呕轻柔.ogg", &defaults));
        assert!(is_intimate_scene_audio("拔出慢拉.ogg", "事件音效/拔出慢拉.ogg", &defaults));
        assert!(is_intimate_scene_audio("亲吻深吻.ogg", "事件音效/亲吻深吻.ogg", &defaults));
        assert!(is_intimate_scene_audio("衣物拉链.ogg", "事件音效/衣物拉链.ogg", &defaults));
        assert!(is_intimate_scene_audio("衣物首饰.ogg", "事件音效/衣物首饰.ogg", &defaults));
        assert!(is_intimate_scene_audio("呼吸嗅闻.ogg", "事件音效/呼吸嗅闻.ogg", &defaults));
        assert!(is_intimate_scene_audio("心跳-2档.ogg", "环境音效01/心跳-2档.ogg", &defaults));
        assert!(is_intimate_scene_audio("正常抽插-1档.ogg", "环境音效01/正常抽插-1档.ogg", &defaults));
        assert!(is_intimate_scene_audio("test.ogg", "环境音效/亲密/test.ogg", &defaults));
        // Normal built-ins must stay visible
        assert!(!is_intimate_scene_audio("拉链.mp3", "事件音效01/拉链.mp3", &defaults));
        assert!(!is_intimate_scene_audio("喝水日常.ogg", "事件音效/喝水日常.ogg", &defaults));
        assert!(!is_intimate_scene_audio("雷声.mp3", "事件音效/雷声.mp3", &defaults));
        assert!(!is_intimate_scene_audio("鼓掌.mp3", "事件音效/鼓掌.mp3", &defaults));
        assert!(!is_intimate_scene_audio("震动.mp3", "事件音效/震动.mp3", &defaults));
        assert!(!is_intimate_scene_audio("钢琴.mp3", "环境音效01/钢琴.mp3", &defaults));
    }
}
