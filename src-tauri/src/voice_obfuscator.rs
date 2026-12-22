use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const ENC_FILE_NAME: &str = "voice_names.enc";
const KDF_ROUNDS: u32 = 20_000;

// ============================================================================
// Pure-Rust SHA-256 + HMAC-SHA256 + CTR Stream Cipher (zero extra deps)
// ============================================================================

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let mut state: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let compress = |st: &mut [u32; 8], block: &[u8; 64]| {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *st;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        st[0] = st[0].wrapping_add(a);
        st[1] = st[1].wrapping_add(b);
        st[2] = st[2].wrapping_add(c);
        st[3] = st[3].wrapping_add(d);
        st[4] = st[4].wrapping_add(e);
        st[5] = st[5].wrapping_add(f);
        st[6] = st[6].wrapping_add(g);
        st[7] = st[7].wrapping_add(h);
    };

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut chunks = data.chunks_exact(64);
    for chunk in &mut chunks {
        let mut blk = [0u8; 64];
        blk.copy_from_slice(chunk);
        compress(&mut state, &blk);
    }

    let rem = chunks.remainder();
    let mut last = [0u8; 64];
    last[..rem.len()].copy_from_slice(rem);
    last[rem.len()] = 0x80;
    if rem.len() >= 56 {
        compress(&mut state, &last);
        last = [0u8; 64];
    }
    last[56..64].copy_from_slice(&bit_len.to_be_bytes());
    compress(&mut state, &last);

    let mut out = [0u8; 32];
    for (i, word) in state.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let h = sha256_bytes(key);
        k_block[..32].copy_from_slice(&h);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad = Vec::with_capacity(64 + msg.len());
    for b in k_block {
        ipad.push(b ^ 0x36);
    }
    ipad.extend_from_slice(msg);
    let inner = sha256_bytes(&ipad);

    let mut opad = Vec::with_capacity(64 + 32);
    for b in k_block {
        opad.push(b ^ 0x5c);
    }
    opad.extend_from_slice(&inner);
    sha256_bytes(&opad)
}

fn derive_keys(password: &str, salt: &[u8], rounds: u32) -> ([u8; 32], [u8; 32]) {
    let mut seed = Vec::with_capacity(salt.len() + password.len() + 16);
    seed.extend_from_slice(b"moondock-vobf-v1:");
    seed.extend_from_slice(salt);
    seed.extend_from_slice(password.as_bytes());
    let mut acc = sha256_bytes(&seed);
    for i in 0..rounds {
        let mut buf = Vec::with_capacity(32 + salt.len() + 4);
        buf.extend_from_slice(&acc);
        buf.extend_from_slice(salt);
        buf.extend_from_slice(&i.to_be_bytes());
        acc = sha256_bytes(&buf);
    }
    let enc_key = hmac_sha256(&acc, b"enc");
    let mac_key = hmac_sha256(&acc, b"mac");
    (enc_key, mac_key)
}

fn xor_keystream(enc_key: &[u8; 32], nonce: &[u8], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut counter: u32 = 0;
    for chunk in data.chunks(32) {
        let mut block_in = Vec::with_capacity(32 + nonce.len() + 4);
        block_in.extend_from_slice(enc_key);
        block_in.extend_from_slice(nonce);
        block_in.extend_from_slice(&counter.to_be_bytes());
        let ks = sha256_bytes(&block_in);
        for (i, b) in chunk.iter().enumerate() {
            out.push(b ^ ks[i]);
        }
        counter = counter.wrapping_add(1);
    }
    out
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0x0f) as usize] as char);
    }
    s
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
        return Err("无效的密文编码".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks(4) {
        let a = val(chunk[0]).ok_or("密文解码失败")?;
        let b = val(chunk[1]).ok_or("密文解码失败")?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or("密文解码失败")?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or("密文解码失败")?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

fn make_entropy_bytes(seed_tag: &str) -> [u8; 16] {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let mut buf = Vec::new();
    buf.extend_from_slice(seed_tag.as_bytes());
    buf.extend_from_slice(&nanos.to_be_bytes());
    buf.extend_from_slice(&pid.to_be_bytes());
    let h = sha256_bytes(&buf);
    let mut out = [0u8; 16];
    out.copy_from_slice(&h[..16]);
    out
}

// ============================================================================
// Voice Obfuscation & Hash-Verified Restoration
// ============================================================================

#[derive(Clone, Serialize, Deserialize, Debug)]
struct VoiceMappingEntry {
    sha256: String,
    tag: String,
    obfuscated_stem: String,
    original_stem: String,
    ext: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
struct EncryptedVoiceMapFile {
    version: u32,
    kdf_rounds: u32,
    salt_b64: String,
    nonce_b64: String,
    mac_hex: String,
    ciphertext_b64: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct UnlockVoicesResult {
    pub pack_id: String,
    pub restored_count: usize,
    pub total_mapped: usize,
    pub message: String,
}

fn neutral_prefix_for_tag(tag: &str) -> &'static str {
    match tag.trim() {
        "男-儿童" => "男童",
        "男-少年" => "男少",
        "男-青年" => "男青",
        "男-中年" => "男中",
        "男-老年" => "男老",
        "女-儿童" => "女童",
        "女-少年" => "女少",
        "女-青年" => "女青",
        "女-中年" => "女中",
        "女-老年" => "女老",
        "中性-未定" => "中性",
        _ => "音色",
    }
}

fn is_audio_file(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("wav" | "mp3" | "ogg" | "flac" | "m4a" | "opus")
    )
}

fn collect_audio_files_sorted(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            collect_audio_files_sorted(&p, out);
        } else if p.is_file() && is_audio_file(&p) {
            out.push(p);
        }
    }
}

fn rename_voice_and_siblings(
    audio_path: &Path,
    old_stem: &str,
    new_stem: &str,
    new_display_name: &str,
) -> Result<(), String> {
    let Some(parent) = audio_path.parent() else {
        return Ok(());
    };
    let old_prefix = format!("{}.", old_stem);
    let mut siblings: Vec<PathBuf> = Vec::new();
    if let Ok(rd) = fs::read_dir(parent) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_file() {
                if let Some(fnm) = p.file_name().and_then(|s| s.to_str()) {
                    if fnm.starts_with(&old_prefix) {
                        siblings.push(p);
                    }
                }
            }
        }
    }

    for src in siblings {
        let Some(fnm) = src.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let suffix = &fnm[old_stem.len()..]; // 含前导点，例如 ".wav" 或 ".avatar.webp"
        let dst = parent.join(format!("{}{}", new_stem, suffix));
        if src != dst {
            if dst.exists() {
                let _ = fs::remove_file(&dst);
            }
            fs::rename(&src, &dst).map_err(|e| format!("重命名音色文件失败: {}", e))?;
        }

        // 同步更新伴随 .json 中的 name 字段，不留旧名泄露
        if suffix.eq_ignore_ascii_case(".json") {
            if let Ok(txt) = fs::read_to_string(&dst) {
                if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&txt) {
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert(
                            "name".to_string(),
                            serde_json::Value::String(new_display_name.to_string()),
                        );
                        if let Ok(formatted) = serde_json::to_string_pretty(&val) {
                            let _ = fs::write(&dst, format!("{}\n", formatted));
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

fn encrypt_mappings(entries: &[VoiceMappingEntry], password: &str) -> Result<EncryptedVoiceMapFile, String> {
    let plaintext =
        serde_json::to_vec(entries).map_err(|e| format!("序列化音色映射表失败: {}", e))?;
    let salt = make_entropy_bytes("salt");
    let nonce = make_entropy_bytes("nonce");
    let (enc_key, mac_key) = derive_keys(password, &salt, KDF_ROUNDS);
    let ciphertext = xor_keystream(&enc_key, &nonce, &plaintext);

    let mut mac_input = Vec::with_capacity(4 + salt.len() + nonce.len() + ciphertext.len());
    mac_input.extend_from_slice(&1u32.to_be_bytes());
    mac_input.extend_from_slice(&salt);
    mac_input.extend_from_slice(&nonce);
    mac_input.extend_from_slice(&ciphertext);
    let mac = hmac_sha256(&mac_key, &mac_input);

    Ok(EncryptedVoiceMapFile {
        version: 1,
        kdf_rounds: KDF_ROUNDS,
        salt_b64: b64_encode(&salt),
        nonce_b64: b64_encode(&nonce),
        mac_hex: hex_encode(&mac),
        ciphertext_b64: b64_encode(&ciphertext),
    })
}

fn decrypt_mappings(
    enc: &EncryptedVoiceMapFile,
    password: &str,
) -> Result<Vec<VoiceMappingEntry>, String> {
    if enc.version != 1 {
        return Err(format!("不支持的加密映射版本: {}", enc.version));
    }
    let salt = b64_decode(&enc.salt_b64)?;
    let nonce = b64_decode(&enc.nonce_b64)?;
    let ciphertext = b64_decode(&enc.ciphertext_b64)?;
    let rounds = enc.kdf_rounds.clamp(1_000, 200_000);
    let (enc_key, mac_key) = derive_keys(password, &salt, rounds);

    let mut mac_input = Vec::with_capacity(4 + salt.len() + nonce.len() + ciphertext.len());
    mac_input.extend_from_slice(&enc.version.to_be_bytes());
    mac_input.extend_from_slice(&salt);
    mac_input.extend_from_slice(&nonce);
    mac_input.extend_from_slice(&ciphertext);
    let expected_mac = hex_encode(&hmac_sha256(&mac_key, &mac_input));

    if expected_mac != enc.mac_hex.trim().to_ascii_lowercase() {
        return Err("密码错误，无法解锁音色原名".to_string());
    }

    let plaintext = xor_keystream(&enc_key, &nonce, &ciphertext);
    serde_json::from_slice::<Vec<VoiceMappingEntry>>(&plaintext)
        .map_err(|_| "解密成功但映射表内容损坏".to_string())
}

/// 仅对 staging_dir/assets/voices/ 下的音色文件名做中性混淆，保留 11 个标准角色分类子文件夹，
/// 并计算每个音频文件的 SHA-256 加密存入 pack_root/voice_names.enc。
pub(crate) fn obfuscate_voices_in_staging(
    voices_dir: &Path,
    pack_root: &Path,
    password: &str,
) -> Result<usize, String> {
    if !voices_dir.is_dir() {
        return Ok(0);
    }
    let pwd = password.trim();
    if pwd.is_empty() {
        return Err("密码不能为空".to_string());
    }

    let mut audio_files = Vec::new();
    collect_audio_files_sorted(voices_dir, &mut audio_files);
    if audio_files.is_empty() {
        return Ok(0);
    }

    let mut tag_counters: HashMap<String, usize> = HashMap::new();
    let mut entries: Vec<VoiceMappingEntry> = Vec::new();

    for audio_path in audio_files {
        let sha256 = crate::updater::sha256_file(&audio_path)?;
        let original_stem = audio_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("voice")
            .to_string();
        let ext = audio_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("wav")
            .to_string();

        let tag = audio_path
            .parent()
            .filter(|p| *p != voices_dir)
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();

        let prefix = neutral_prefix_for_tag(&tag);
        let counter = tag_counters.entry(tag.clone()).or_insert(0);
        *counter += 1;
        let obfuscated_stem = format!("{}_{:02}", prefix, *counter);

        rename_voice_and_siblings(&audio_path, &original_stem, &obfuscated_stem, &obfuscated_stem)?;

        entries.push(VoiceMappingEntry {
            sha256,
            tag,
            obfuscated_stem,
            original_stem,
            ext,
        });
    }

    let enc_doc = encrypt_mappings(&entries, pwd)?;
    let enc_txt = serde_json::to_string_pretty(&enc_doc)
        .map_err(|e| format!("序列化加密映射文件失败: {}", e))?;
    fs::write(pack_root.join(ENC_FILE_NAME), format!("{}\n", enc_txt))
        .map_err(|e| format!("写入 voice_names.enc 失败: {}", e))?;

    Ok(entries.len())
}

#[tauri::command]
pub fn unlock_pack_voice_names(
    root_dir: String,
    pack_id: String,
    password: String,
) -> Result<UnlockVoicesResult, String> {
    let clean_id = pack_id.trim().to_string();
    if clean_id.is_empty()
        || clean_id.contains("..")
        || clean_id.contains('/')
        || clean_id.contains('\\')
    {
        return Err("无效的资源包 ID".to_string());
    }
    let pwd = password.trim();
    if pwd.is_empty() {
        return Err("请输入解锁密码".to_string());
    }

    let pack_dir = PathBuf::from(root_dir.trim())
        .join("data")
        .join("packs")
        .join(&clean_id);
    if !pack_dir.is_dir() {
        return Err("未找到对应的资源包目录".to_string());
    }

    let enc_path = pack_dir.join(ENC_FILE_NAME);
    if !enc_path.is_file() {
        return Err("该资源包未加密音色名称或已经解锁".to_string());
    }

    let enc_txt = fs::read_to_string(&enc_path)
        .map_err(|e| format!("读取加密映射文件失败: {}", e))?;
    let enc_doc: EncryptedVoiceMapFile = serde_json::from_str(&enc_txt)
        .map_err(|e| format!("解析加密映射文件失败: {}", e))?;
    let entries = decrypt_mappings(&enc_doc, pwd)?;

    // 按 SHA-256 建索引，逐个比对本地音频文件真实哈希值并复原原名
    let mut hash_map: HashMap<String, VoiceMappingEntry> = HashMap::new();
    for item in &entries {
        hash_map.insert(item.sha256.to_ascii_lowercase(), item.clone());
    }

    let mut audio_files = Vec::new();
    for sub in ["assets/voices", "voices"] {
        let vdir = pack_dir.join(sub);
        if vdir.is_dir() {
            collect_audio_files_sorted(&vdir, &mut audio_files);
        }
    }

    let mut restored_count = 0usize;
    for audio_path in audio_files {
        let Ok(file_sha) = crate::updater::sha256_file(&audio_path) else {
            continue;
        };
        if let Some(mapped) = hash_map.get(&file_sha.to_ascii_lowercase()) {
            let cur_stem = audio_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            if !cur_stem.is_empty() && !mapped.original_stem.trim().is_empty() {
                rename_voice_and_siblings(
                    &audio_path,
                    &cur_stem,
                    &mapped.original_stem,
                    &mapped.original_stem,
                )?;
                restored_count += 1;
            }
        }
    }

    // 解锁后移除加密映射文件并更新 manifest.json 标记
    let _ = fs::remove_file(&enc_path);
    let manifest_path = pack_dir.join("manifest.json");
    if let Ok(txt) = fs::read_to_string(&manifest_path) {
        if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&txt) {
            if let Some(obj) = val.as_object_mut() {
                obj.insert("voice_obfuscated".to_string(), serde_json::Value::Bool(false));
                if let Ok(formatted) = serde_json::to_string_pretty(&val) {
                    let _ = fs::write(&manifest_path, format!("{}\n", formatted));
                }
            }
        }
    }

    Ok(UnlockVoicesResult {
        pack_id: clean_id,
        restored_count,
        total_mapped: entries.len(),
        message: format!("已按 SHA-256 哈希校验还原 {} / {} 个音色原名", restored_count, entries.len()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_map_encrypt_decrypt_and_wrong_password_rejected() {
        let sample = vec![VoiceMappingEntry {
            sha256: "a".repeat(64),
            tag: "男-儿童".to_string(),
            obfuscated_stem: "男童_01".to_string(),
            original_stem: "伊佐奇".to_string(),
            ext: "wav".to_string(),
        }];
        let enc = encrypt_mappings(&sample, "secret123").expect("encrypt should succeed");
        let dec = decrypt_mappings(&enc, "secret123").expect("decrypt with right password");
        assert_eq!(dec.len(), 1);
        assert_eq!(dec[0].original_stem, "伊佐奇");

        let wrong = decrypt_mappings(&enc, "wrong-pwd");
        assert!(wrong.is_err());
    }
}
