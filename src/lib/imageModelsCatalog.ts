export type ImageModelFactionId = "moss" | "sdxl" | "anime" | "illustrious";

export interface ImageModelSource {
  id: string;
  label: string;
  region: "cn" | "global";
  url: string;
}

export interface ImageModelCatalogItem {
  id: string;
  faction: ImageModelFactionId;
  subGroup: string; // 如：工作流必备 / 原版 / 加速版 / 魔改版 / 底模
  name: string;
  roleLabel: string; // 如：主模型 UNET / 文本编码器 / VAE / 角色参考 / 加速 LoRA
  filename: string;
  bucket: string; // ComfyUI/models/<bucket>
  compatBuckets?: string[];
  targetRelPath: string; // 相对 bucket 的子路径（严格保留分层目录）
  approxBytes: number;
  vramHint?: string;
  requiredForDefault?: boolean;
  sources: ImageModelSource[];
}

export interface WorkflowCatalogItem {
  id: string;
  name: string;
  faction: ImageModelFactionId;
  modelIds: string[];
}

export interface ScannedModelStatus {
  id: string;
  installed: boolean;
  installed_bytes: number;
  resolved_path: string;
  match_kind: "exact" | "override" | "discovered" | "missing" | string;
  partial_bytes: number;
}

export interface ScanComfyModelsResult {
  comfy_root: string;
  root_valid: boolean;
  models_dir_exists: boolean;
  statuses: ScannedModelStatus[];
  bucket_files: Record<string, string[]>;
}

export interface ImageModelDownloadProgress {
  status:
    | "idle"
    | "probing"
    | "downloading"
    | "verifying"
    | "completed"
    | "cancelled"
    | "error"
    | string;
  model_id: string;
  filename: string;
  source_id: string;
  source_label: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  speed_bps: number;
  message: string;
}

export const IMAGE_FACTIONS: Array<{ id: ImageModelFactionId; label: string }> = [
  { id: "moss", label: "Moss 系" },
  { id: "sdxl", label: "SDXL 系" },
  { id: "anime", label: "Anime 系" },
  { id: "illustrious", label: "辉煌系 (Illustrious)" },
];

export const COMFYUI_RECOMMENDED_BUNDLES = [
  {
    id: "aki-comfyui",
    name: "秋叶 ComfyUI 绘世整合包",
    badge: "国内推荐",
    features: "图形化启动器 · 勾选即开局域网 · 内置国内镜像",
    url: "https://space.bilibili.com/12566101",
  },
  {
    id: "official-portable",
    name: "ComfyUI 官方便携包 (Windows Portable)",
    badge: "极简纯净",
    features: "官方原生无夹带 · 自带 Manager · 加 --listen 0.0.0.0 即开局域网",
    url: "https://github.com/comfyanonymous/ComfyUI/releases/latest",
  },
];

export const DEFAULT_IMAGE_MODELS: ImageModelCatalogItem[] = [
  // ==================== Moss 系：工作流必备 6 件套 ====================
  {
    id: "moss-unet-int8",
    faction: "moss",
    subGroup: "工作流必备",
    name: "MOSS-Image SFT (INT8)",
    roleLabel: "主模型 UNET",
    filename: "moss_image_sft_int8_convrot.safetensors",
    bucket: "diffusion_models",
    compatBuckets: ["unet"],
    targetRelPath: "moss/moss_image_sft_int8_convrot.safetensors",
    approxBytes: 5_808_943_104,
    vramHint: "10 GB+",
    requiredForDefault: true,
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/Comfy-Org/MOSS-Image/resolve/main/split_files/diffusion_models/moss_image_sft_int8_convrot.safetensors",
      },
      {
        id: "modelscope",
        label: "魔搭 ModelScope",
        region: "cn",
        url: "https://modelscope.cn/models/djdzlh/moss-image-sft-comfyui/resolve/master/moss_image_sft_int8_convrot.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/split_files/diffusion_models/moss_image_sft_int8_convrot.safetensors",
      },
    ],
  },
  {
    id: "moss-clip-qwen",
    faction: "moss",
    subGroup: "工作流必备",
    name: "Qwen3.5 9B (W4A8 GPTQ)",
    roleLabel: "文本编码器 CLIP",
    filename: "qwen3.5_9b_w4a8_gptq.safetensors",
    bucket: "text_encoders",
    compatBuckets: ["clip"],
    targetRelPath: "qwen3.5_9b_w4a8_gptq.safetensors",
    approxBytes: 5_900_000_000,
    requiredForDefault: true,
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/Comfy-Org/MOSS-Image/resolve/main/split_files/text_encoders/qwen3.5_9b_w4a8_gptq.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/split_files/text_encoders/qwen3.5_9b_w4a8_gptq.safetensors",
      },
    ],
  },
  {
    id: "moss-vae-flux2",
    faction: "moss",
    subGroup: "工作流必备",
    name: "FLUX.2 VAE",
    roleLabel: "VAE 解码器",
    filename: "flux2-vae.safetensors",
    bucket: "vae",
    targetRelPath: "flux2-vae.safetensors",
    approxBytes: 352_321_536,
    requiredForDefault: true,
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/Comfy-Org/Flux-2-Dev/resolve/main/split_files/vae/flux2-vae.safetensors",
      },
      {
        id: "modelscope",
        label: "魔搭 ModelScope",
        region: "cn",
        url: "https://modelscope.cn/models/Comfy-Org/Flux-2-Klein-4B/resolve/master/split_files/vae/flux2-vae.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/Comfy-Org/Flux-2-Dev/resolve/main/split_files/vae/flux2-vae.safetensors",
      },
    ],
  },
  {
    id: "moss-snapref-pre1",
    faction: "moss",
    subGroup: "工作流必备",
    name: "SnapRef Moss PRE1",
    roleLabel: "角色参考适配器",
    filename: "snapref_moss_v1_pre1.safetensors",
    bucket: "snapref_moss",
    compatBuckets: ["snapref"],
    targetRelPath: "snapref_moss_v1_pre1.safetensors",
    approxBytes: 680_000_000,
    requiredForDefault: true,
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/0ppxnhximxr/SnapRef-Moss-PRE1/resolve/main/snapref_moss_v1_pre1.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/0ppxnhximxr/SnapRef-Moss-PRE1/resolve/main/snapref_moss_v1_pre1.safetensors",
      },
    ],
  },
  {
    id: "moss-lora-2step",
    faction: "moss",
    subGroup: "加速版",
    name: "MOSS SFT 2步加速 LoRA",
    roleLabel: "加速 LoRA",
    filename: "moss_sft_2step_rank_64_lora_comfyui.safetensors",
    bucket: "loras",
    targetRelPath: "moss/加速/sft/moss_sft_2step_rank_64_lora_comfyui.safetensors",
    approxBytes: 594_542_592,
    requiredForDefault: true,
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/lvladikov/MOSS-SFT-Distill-2step-LoRA/resolve/main/moss_sft_2step_rank_64_lora_comfyui.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/lvladikov/MOSS-SFT-Distill-2step-LoRA/resolve/main/moss_sft_2step_rank_64_lora_comfyui.safetensors",
      },
    ],
  },
  {
    id: "moss-lora-4step",
    faction: "moss",
    subGroup: "加速版",
    name: "MOSS SFT 4步加速 LoRA",
    roleLabel: "加速 LoRA",
    filename: "moss_sft_4step_rank_64_lora_comfyui.safetensors",
    bucket: "loras",
    targetRelPath: "moss/加速/sft/moss_sft_4step_rank_64_lora_comfyui.safetensors",
    approxBytes: 594_542_592,
    requiredForDefault: true,
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/lvladikov/MOSS-SFT-Distill-4step-LoRA/resolve/main/moss_sft_4step_rank_64_lora_comfyui.safetensors",
      },
      {
        id: "modelscope",
        label: "魔搭 ModelScope",
        region: "cn",
        url: "https://modelscope.cn/models/gordonz/Excellent-Loras-for-MossImage/resolve/master/moss_sft_4step_rank_64_lora_comfyui.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/lvladikov/MOSS-SFT-Distill-4step-LoRA/resolve/main/moss_sft_4step_rank_64_lora_comfyui.safetensors",
      },
    ],
  },

  // ==================== SDXL 系 ====================
  {
    id: "sdxl-base-1-0",
    faction: "sdxl",
    subGroup: "原版",
    name: "SDXL Base 1.0",
    roleLabel: "Checkpoint 底模",
    filename: "sd_xl_base_1.0.safetensors",
    bucket: "checkpoints",
    targetRelPath: "sdxl/sd_xl_base_1.0.safetensors",
    approxBytes: 6_938_078_334,
    vramHint: "8 GB+",
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors",
      },
    ],
  },

  // ==================== Anime 系 ====================
  {
    id: "anime-animagine-xl-4",
    faction: "anime",
    subGroup: "原版",
    name: "Animagine XL 4.0 Opt",
    roleLabel: "Anime 底模",
    filename: "animagine-xl-4.0-opt.safetensors",
    bucket: "checkpoints",
    targetRelPath: "anime/animagine-xl-4.0-opt.safetensors",
    approxBytes: 6_938_040_682,
    vramHint: "8 GB+",
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/cagliostrolab/animagine-xl-4.0/resolve/main/animagine-xl-4.0-opt.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/cagliostrolab/animagine-xl-4.0/resolve/main/animagine-xl-4.0-opt.safetensors",
      },
    ],
  },

  // ==================== 辉煌系 (Illustrious) ====================
  {
    id: "illustrious-xl-v1",
    faction: "illustrious",
    subGroup: "原版",
    name: "Illustrious-XL v0.1",
    roleLabel: "辉煌系底模",
    filename: "Illustrious-XL-v0.1.safetensors",
    bucket: "checkpoints",
    targetRelPath: "illustrious/Illustrious-XL-v0.1.safetensors",
    approxBytes: 6_938_040_682,
    vramHint: "8 GB+",
    sources: [
      {
        id: "hf-mirror",
        label: "HF-Mirror 国内免梯",
        region: "cn",
        url: "https://hf-mirror.com/OnomaAIResearch/Illustrious-xl-early-release-v0/resolve/main/Illustrious-XL-v0.1.safetensors",
      },
      {
        id: "huggingface",
        label: "HuggingFace 官方",
        region: "global",
        url: "https://huggingface.co/OnomaAIResearch/Illustrious-xl-early-release-v0/resolve/main/Illustrious-XL-v0.1.safetensors",
      },
    ],
  },
];

export const DEFAULT_WORKFLOW_CATALOG: WorkflowCatalogItem[] = [
  {
    id: "moss-2step",
    name: "MOSS 2步极速",
    faction: "moss",
    modelIds: [
      "moss-unet-int8",
      "moss-clip-qwen",
      "moss-vae-flux2",
      "moss-snapref-pre1",
      "moss-lora-2step",
    ],
  },
  {
    id: "moss-4step",
    name: "MOSS 4步精绘",
    faction: "moss",
    modelIds: [
      "moss-unet-int8",
      "moss-clip-qwen",
      "moss-vae-flux2",
      "moss-snapref-pre1",
      "moss-lora-4step",
    ],
  },
];

// ============================================================================
// 手动指定模型路径映射（持久化在 localStorage，供生图台自动替换）
// ============================================================================

const MODEL_OVERRIDES_STORAGE_KEY = "moondock.comfy.modelOverrides.v1";

export function loadModelPathOverrides(): Record<string, string> {
  try {
    const raw = localStorage.getItem(MODEL_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim()) out[k] = v.trim();
      }
      return out;
    }
  } catch {
    // ignore
  }
  return {};
}

export function saveModelPathOverride(modelId: string, relOrAbsPath: string): Record<string, string> {
  const cur = loadModelPathOverrides();
  const clean = relOrAbsPath.trim();
  if (clean) {
    cur[modelId] = clean;
  } else {
    delete cur[modelId];
  }
  try {
    localStorage.setItem(MODEL_OVERRIDES_STORAGE_KEY, JSON.stringify(cur));
  } catch {
    // ignore
  }
  return cur;
}

export function getEffectiveModelPath(modelId: string, defaultPath: string): string {
  const overrides = loadModelPathOverrides();
  return overrides[modelId] || defaultPath;
}

/**
 * 将月坞手动指定的模型路径映射同步落盘到 MoonVoice/data/comfy_model_overrides.json，
 * 让侧车底座与 PC/手机酒馆在生图时自动共享生效。
 */
export async function syncModelPathOverridesToDisk(
  rootDir: string,
  overrides?: Record<string, string>
): Promise<void> {
  const cleanRoot = rootDir.trim();
  if (!cleanRoot) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_comfy_model_overrides", {
      rootDir: cleanRoot,
      overrides: overrides ?? loadModelPathOverrides(),
    });
  } catch {
    // 浏览器预览模式静默忽略
  }
}

export function isImageModelDownloadActive(
  progress?: ImageModelDownloadProgress | null
): boolean {
  if (!progress) return false;
  return (
    progress.status === "probing" ||
    progress.status === "downloading" ||
    progress.status === "verifying"
  );
}

// ============================================================================
// Tauri IPC 封装
// ============================================================================

export async function pickComfyuiDir(): Promise<string | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string | null>("pick_comfyui_dir");
}

export async function pickComfyModelFile(
  comfyRoot?: string,
  bucket?: string
): Promise<string | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string | null>("pick_comfy_model_file", {
    comfyRoot: comfyRoot || null,
    bucket: bucket || null,
  });
}

export async function scanComfyModels(
  comfyRoot: string,
  items: ImageModelCatalogItem[],
  overrides: Record<string, string>
): Promise<ScanComfyModelsResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ScanComfyModelsResult>("scan_comfy_models", {
    comfyRoot,
    items: items.map((m) => ({
      id: m.id,
      bucket: m.bucket,
      compat_buckets: m.compatBuckets ?? [],
      target_rel_path: m.targetRelPath,
      filename: m.filename,
      override_path: overrides[m.id] ?? null,
    })),
  });
}

export async function getImageModelDownloadStatus(): Promise<ImageModelDownloadProgress> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ImageModelDownloadProgress>("get_image_model_download_status");
}

export async function startImageModelDownload(params: {
  comfyRoot: string;
  model: ImageModelCatalogItem;
  sourcePreference?: string;
  proxyUrl?: string | null;
}): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("start_image_model_download", {
    comfyRoot: params.comfyRoot,
    modelId: params.model.id,
    filename: params.model.filename,
    bucket: params.model.bucket,
    targetRelPath: params.model.targetRelPath,
    approxBytes: params.model.approxBytes,
    sources: params.model.sources,
    sourcePreference: params.sourcePreference ?? "auto",
    proxyUrl: params.proxyUrl ?? null,
  });
}

export async function cancelImageModelDownload(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("cancel_image_model_download");
}

export async function clearImageModelPart(
  comfyRoot: string,
  model: ImageModelCatalogItem
): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("clear_image_model_part", {
    comfyRoot,
    bucket: model.bucket,
    targetRelPath: model.targetRelPath,
  });
}

// ============================================================================
// B 站 UP 主信息 & 在线搜模（魔搭 / Civitai / Civitai Red）
// ============================================================================

export interface BilibiliUpInfo {
  uid: string;
  name: string;
  face: string;
  sign: string;
  space_url: string;
}

export type OnlineSearchProvider = "modelscope" | "civitai" | "civitai_red";

export interface OnlineModelResult {
  id: string;
  provider: OnlineSearchProvider | string;
  name: string;
  author: string;
  model_type: string;
  base_model: string;
  cover_url: string;
  page_url: string;
  download_url: string;
  filename: string;
  size_bytes: number;
  bucket: string;
  downloads: number;
}

const CIVITAI_KEY_STORAGE = "moondock.civitai.apiKey.v1";
const BILI_UP_CACHE_PREFIX = "moondock.bili.up.v1.";

export function loadCivitaiApiKey(): string {
  try {
    return localStorage.getItem(CIVITAI_KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

export function saveCivitaiApiKey(key: string): void {
  try {
    localStorage.setItem(CIVITAI_KEY_STORAGE, key.trim());
  } catch {
    // ignore
  }
}

export function loadCachedBilibiliUp(uid: string): BilibiliUpInfo | null {
  try {
    const raw = localStorage.getItem(`${BILI_UP_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    return JSON.parse(raw) as BilibiliUpInfo;
  } catch {
    return null;
  }
}

export async function fetchBilibiliUpInfo(uid: string): Promise<BilibiliUpInfo> {
  const { invoke } = await import("@tauri-apps/api/core");
  const info = await invoke<BilibiliUpInfo>("fetch_bilibili_up_info", { uid });
  try {
    localStorage.setItem(`${BILI_UP_CACHE_PREFIX}${uid}`, JSON.stringify(info));
  } catch {
    // ignore
  }
  return info;
}

export async function searchOnlineModels(params: {
  provider: OnlineSearchProvider;
  query: string;
  modelType?: string;
  apiKey?: string;
  proxyUrl?: string | null;
  page?: number;
}): Promise<OnlineModelResult[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<OnlineModelResult[]>("search_online_models", {
    provider: params.provider,
    query: params.query,
    modelType: params.modelType && params.modelType !== "all" ? params.modelType : null,
    apiKey: params.apiKey?.trim() || null,
    proxyUrl: params.proxyUrl || null,
    page: params.page ?? 1,
  });
}
