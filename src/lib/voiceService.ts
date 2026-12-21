export interface VoiceModelInfo {
  name: string;
  rel_path: string;
  full_path: string;
  size_bytes: number;
  active: boolean;
}

export interface VoiceScanResult {
  root_dir: string;
  models_dir: string;
  server_json_path: string | null;
  active_model_path: string | null;
  models: VoiceModelInfo[];
  error: string | null;
}

export interface ServiceStatusResult {
  backend_running: boolean;
  sidecar_running: boolean;
  backend_port: number;
  sidecar_port: number;
}

export interface ServiceLogEvent {
  source: "tts" | "comfy" | "unpack";
  level: "info" | "warn" | "error";
  message: string;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
