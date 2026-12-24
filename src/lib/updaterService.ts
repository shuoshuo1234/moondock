export const DEFAULT_UPDATE_REPO = "shuoshuo1234/moondock";
export const DEFAULT_MANIFEST_URL =
  "https://github.com/shuoshuo1234/moondock/releases/latest/download/manifest.json";
export const DEFAULT_MIRROR_PREFIXES = [
  "https://gh-proxy.com/",
  "https://gh-proxy.org/",
];

const UPDATE_CONFIG_STORAGE_KEY = "moondock.updater.config.v1";

export interface UpdateConfig {
  manifest_url: string;
  mirror_prefixes: string[];
  allow_direct_fallback: boolean;
  proxy_url: string;
  auto_check_on_startup: boolean;
}

export interface ManifestShellInfo {
  version: string;
  min_supported?: string | null;
  release_url?: string | null;
  download_url?: string | null;
  fallback_urls?: string[];
  sha256?: string | null;
  size?: number | null;
}

export interface ManifestFileEntry {
  path: string;
  url: string;
  fallback_urls?: string[];
  size: number;
  sha256: string;
}

export interface ManifestLayer {
  version: string;
  files: ManifestFileEntry[];
}

export interface ChangelogEntry {
  version: string;
  date?: string;
  summary?: string;
  notes: string;
}

export interface UpdateManifest {
  schema_version: number;
  generated_at?: string | null;
  repo?: string | null;
  channel?: string | null;
  release_notes?: string | null;
  changelog?: ChangelogEntry[];
  shell?: ManifestShellInfo | null;
  layers: {
    sidecar?: ManifestLayer | null;
    runtime?: ManifestLayer | null;
  };
}

export interface UpdateFileDiff {
  layer: "sidecar" | "runtime" | string;
  path: string;
  url: string;
  fallback_urls?: string[];
  size: number;
  expected_sha256: string;
  local_sha256: string | null;
  reason: "missing" | "hash_mismatch" | string;
}

export interface UpdateCheckResult {
  checked_at: number;
  used_url: string;
  shell_current: string;
  shell_latest: string | null;
  shell_update_available: boolean;
  shell_release_url: string | null;
  shell_download_url?: string | null;
  shell_fallback_urls?: string[];
  shell_sha256?: string | null;
  shell_size?: number | null;
  sidecar_current: string | null;
  sidecar_latest: string | null;
  runtime_current: string | null;
  runtime_latest: string | null;
  release_notes: string | null;
  diffs: UpdateFileDiff[];
  unchanged_count: number;
  total_download_bytes: number;
  touches_sidecar: boolean;
  touches_runtime: boolean;
  manifest: UpdateManifest;
}

export interface StagedFileRecord {
  layer: string;
  path: string;
  staged_rel: string;
  size: number;
  sha256: string;
}

export interface StagedUpdate {
  release_id: string;
  staged_at: number;
  sidecar_version: string | null;
  runtime_version: string | null;
  release_notes: string | null;
  touches_sidecar: boolean;
  touches_runtime: boolean;
  files: StagedFileRecord[];
}

export interface BackupFileRecord {
  path: string;
  existed: boolean;
  backup_rel: string | null;
  prev_sha256: string | null;
}

export interface BackupRecord {
  backup_id: string;
  created_at: number;
  prev_sidecar_version: string | null;
  prev_runtime_version: string | null;
  touches_sidecar: boolean;
  touches_runtime: boolean;
  files: BackupFileRecord[];
}

export interface UpdaterState {
  applied_sidecar_version: string | null;
  applied_runtime_version: string | null;
  last_checked_at: number | null;
  pending_update: StagedUpdate | null;
  last_backup: BackupRecord | null;
}

export interface UpdaterStateResponse {
  shell_version: string;
  state: UpdaterState;
  staging_bytes: number;
  backup_bytes: number;
}

export interface UpdateProgressEvent {
  phase:
    | "checking"
    | "downloading"
    | "verifying"
    | "ready"
    | "applying"
    | "rolling_back"
    | "done"
    | "error"
    | string;
  file_path: string;
  file_index: number;
  total_files: number;
  file_downloaded_bytes: number;
  file_total_bytes: number;
  overall_downloaded_bytes: number;
  overall_total_bytes: number;
  speed_bps?: number;
  can_switch_channel?: boolean;
  mirror_label: string;
  message: string;
}

export interface ApplyUpdateResult {
  success: boolean;
  rolled_back: boolean;
  message: string;
  touches_sidecar: boolean;
  touches_runtime: boolean;
  state: UpdaterStateResponse;
}

export interface PortableRelocationInfo {
  should_prompt: boolean;
  current_exe_dir: string;
  suggested_target_dir: string;
  candidates: string[];
  reason: string;
}

export function getDefaultUpdateConfig(): UpdateConfig {
  return {
    manifest_url: DEFAULT_MANIFEST_URL,
    mirror_prefixes: [...DEFAULT_MIRROR_PREFIXES],
    allow_direct_fallback: true,
    proxy_url: "",
    auto_check_on_startup: true,
  };
}

export function loadUpdateConfig(): UpdateConfig {
  try {
    const raw = localStorage.getItem(UPDATE_CONFIG_STORAGE_KEY);
    if (!raw) return getDefaultUpdateConfig();
    const parsed = JSON.parse(raw) as Partial<UpdateConfig>;
    return {
      manifest_url:
        typeof parsed.manifest_url === "string" && parsed.manifest_url.trim()
          ? parsed.manifest_url.trim()
          : DEFAULT_MANIFEST_URL,
      mirror_prefixes: Array.isArray(parsed.mirror_prefixes)
        ? parsed.mirror_prefixes
            .map((s) => String(s).trim())
            .filter(Boolean)
        : [...DEFAULT_MIRROR_PREFIXES],
      allow_direct_fallback:
        typeof parsed.allow_direct_fallback === "boolean"
          ? parsed.allow_direct_fallback
          : true,
      proxy_url: typeof parsed.proxy_url === "string" ? parsed.proxy_url.trim() : "",
      auto_check_on_startup:
        typeof parsed.auto_check_on_startup === "boolean"
          ? parsed.auto_check_on_startup
          : true,
    };
  } catch {
    return getDefaultUpdateConfig();
  }
}

export function saveUpdateConfig(cfg: UpdateConfig): void {
  try {
    localStorage.setItem(UPDATE_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function formatTimestamp(unixSecs: number | null | undefined): string {
  if (!unixSecs) return "未记录";
  try {
    return new Date(unixSecs * 1000).toLocaleString("zh-CN", {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(unixSecs);
  }
}

export function toRustUpdateConfig(cfg: UpdateConfig) {
  return {
    manifest_url: cfg.manifest_url.trim() || DEFAULT_MANIFEST_URL,
    mirror_prefixes: cfg.mirror_prefixes.map((s) => s.trim()).filter(Boolean),
    allow_direct_fallback: cfg.allow_direct_fallback,
    proxy_url: cfg.proxy_url.trim() || null,
  };
}

export const PROTECTED_PATHS_LABEL = [
  "data/",
  "backend/models/",
  "backend/runtime/models/",
  "backend/server.json",
  "sidecar/pjy/",
];
