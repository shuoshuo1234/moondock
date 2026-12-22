export interface EnvBootstrapProgress {
  status:
    | "idle"
    | "probing"
    | "downloading"
    | "extracting"
    | "completed"
    | "cancelled"
    | "error"
    | string;
  component_id: string;
  component_label: string;
  step_index: number;
  step_total: number;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  speed_bps: number;
  message: string;
}

export function isEnvBootstrapActive(
  progress?: EnvBootstrapProgress | null
): boolean {
  if (!progress) return false;
  return (
    progress.status === "probing" ||
    progress.status === "downloading" ||
    progress.status === "extracting"
  );
}

export async function getEnvBootstrapStatus(): Promise<EnvBootstrapProgress> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<EnvBootstrapProgress>("get_env_bootstrap_status");
}

export async function startEnvBootstrap(params: {
  rootDir: string;
  manifestUrl?: string | null;
  mirrorPrefixes: string[];
  allowDirectFallback: boolean;
  proxyUrl?: string | null;
}): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("start_env_bootstrap", {
    rootDir: params.rootDir,
    manifestUrl: params.manifestUrl ?? null,
    mirrorPrefixes: params.mirrorPrefixes,
    allowDirectFallback: params.allowDirectFallback,
    proxyUrl: params.proxyUrl ?? null,
  });
}

export async function cancelEnvBootstrap(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("cancel_env_bootstrap");
}
