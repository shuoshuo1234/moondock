export interface ModelDownloadSource {
  id: string;
  label: string;
  url: string;
  region: "cn" | "global" | "custom" | string;
}

export interface VoiceModelCatalogItem {
  id: string;
  name: string;
  filename: string;
  rel_path: string;
  approx_bytes: number;
  vram_hint: string;
  summary: string;
  recommended: boolean;
  installed: boolean;
  installed_bytes: number;
  partial_bytes: number;
  sources: ModelDownloadSource[];
}

export interface ModelDownloadProgress {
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

export interface DetectedRootResult {
  root_dir: string;
  is_portable: boolean;
  has_backend: boolean;
  has_sidecar: boolean;
  source: string;
}

export function isModelDownloadActive(
  p: ModelDownloadProgress | null | undefined
): boolean {
  if (!p) return false;
  return (
    p.status === "probing" ||
    p.status === "downloading" ||
    p.status === "verifying"
  );
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return "--";
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
  return `${bps} B/s`;
}

export async function detectDefaultVoiceRoot(
  savedRoot?: string | null
): Promise<DetectedRootResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<DetectedRootResult>("detect_default_voice_root", {
    savedRoot: savedRoot ?? null,
  });
}

export async function listVoiceModelCatalog(
  rootDir: string
): Promise<VoiceModelCatalogItem[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<VoiceModelCatalogItem[]>("list_voice_model_catalog", {
    rootDir,
  });
}

export async function getModelDownloadStatus(): Promise<ModelDownloadProgress> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ModelDownloadProgress>("get_model_download_status");
}

export async function startVoiceModelDownload(params: {
  rootDir: string;
  modelId: string;
  sourcePreference?: string;
  customUrl?: string;
  proxyUrl?: string;
  autoActivate?: boolean;
}): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("start_voice_model_download", {
    rootDir: params.rootDir,
    modelId: params.modelId,
    sourcePreference: params.sourcePreference ?? "auto",
    customUrl: params.customUrl ?? null,
    proxyUrl: params.proxyUrl ?? null,
    autoActivate: params.autoActivate ?? true,
  });
}

export async function cancelVoiceModelDownload(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("cancel_voice_model_download");
}

export async function clearModelDownloadPart(
  rootDir: string,
  modelId: string
): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("clear_model_download_part", {
    rootDir,
    modelId,
  });
}
