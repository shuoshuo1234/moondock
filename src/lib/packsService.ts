export interface PackCounts {
  voices: number;
  portraits: number;
  ambient: number;
  stickers: number;
  total: number;
}

export interface PackSummary {
  pack_id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  category: "voice" | "ambient" | "character" | "sticker" | "mixed" | "extension" | string;
  visibility: "public" | "hidden" | string;
  enabled: boolean;
  is_builtin: boolean;
  origin: "builtin" | "local" | "imported" | string;
  size_bytes: number;
  counts: PackCounts;
  cover_data_url: string | null;
  update_url: string | null;
  voice_obfuscated: boolean;
  storage_mode: "folder" | "archive" | "builtin" | string;
  order: number;
}

export interface ListPacksResponse {
  packs_dir: string;
  catalog_hash: string;
  packs: PackSummary[];
}

export interface PackAssetEntry {
  name: string;
  rel_path: string;
  kind: "voice" | "portrait" | "ambient" | "sticker" | string;
  size_bytes: number;
}

export interface PackInspectResult {
  pack_id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  counts: PackCounts;
  items: PackAssetEntry[];
}

export interface ImportedFileItem {
  source_name: string;
  kind: "pack" | "hidden_pack" | "model" | "skipped" | "error" | string;
  target: string;
  message: string;
}

export interface ImportDropResult {
  imported_count: number;
  model_imported: boolean;
  pack_imported: boolean;
  items: ImportedFileItem[];
}

export interface ExportableAssetsResponse {
  voices: PackAssetEntry[];
  portraits: PackAssetEntry[];
  ambient: PackAssetEntry[];
}

export interface ExportPackRequest {
  root_dir: string;
  pack_id?: string;
  name: string;
  author: string;
  version: string;
  description: string;
  category?: string;
  cover_data_url: string | null;
  selected_rel_paths: string[];
  save_to_local?: boolean;
  voice_password?: string | null;
  output_filename?: string | null;
}

export interface ExportPackResult {
  pack_id: string;
  category: string;
  output_path: string;
  size_bytes: number;
  item_count: number;
  saved_local: boolean;
}

export interface UpdatePackMetaRequest {
  root_dir: string;
  pack_id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  cover_data_url: string | null;
}

export async function listResourcePacks(rootDir: string): Promise<ListPacksResponse> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ListPacksResponse>("list_resource_packs", { rootDir });
}

export async function toggleResourcePack(
  rootDir: string,
  packId: string,
  enabled: boolean
): Promise<boolean> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("toggle_resource_pack", {
    rootDir,
    packId,
    enabled,
  });
}

export async function deleteResourcePack(
  rootDir: string,
  packId: string
): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("delete_resource_pack", {
    rootDir,
    packId,
  });
}

export async function updateLocalPackMeta(
  req: UpdatePackMetaRequest
): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("update_local_pack_meta", { req });
}

export async function inspectResourcePack(
  rootDir: string,
  packId: string
): Promise<PackInspectResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<PackInspectResult>("inspect_resource_pack", {
    rootDir,
    packId,
  });
}

export async function readPackAssetDataUrl(
  rootDir: string,
  packId: string,
  relPath: string
): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("read_pack_asset_data_url", {
    rootDir,
    packId,
    relPath,
  });
}

export async function exportExistingPack(
  rootDir: string,
  packId: string,
  outputFilename?: string | null
): Promise<ExportPackResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportPackResult>("export_existing_pack", {
    rootDir,
    packId,
    outputFilename: outputFilename?.trim() || null,
  });
}

export async function importDroppedFiles(
  rootDir: string,
  paths: string[]
): Promise<ImportDropResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ImportDropResult>("import_dropped_files", {
    rootDir,
    paths,
  });
}

export async function pickImportPackFiles(): Promise<string[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string[]>("pick_import_pack_files");
}

export async function listExportableLocalAssets(
  rootDir: string
): Promise<ExportableAssetsResponse> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportableAssetsResponse>("list_exportable_local_assets", {
    rootDir,
  });
}

export async function exportResourcePack(
  req: ExportPackRequest
): Promise<ExportPackResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportPackResult>("export_resource_pack", { req });
}

export interface PublishPackRequest {
  root_dir: string;
  pack_id: string;
  version: string;
  changelog: string;
  repo_name?: string | null;
  proxy_url?: string | null;
}

export interface PublishPackResult {
  pack_id: string;
  version: string;
  repo_full_name: string;
  release_url: string;
  download_url: string;
  update_url: string;
  sha256: string;
  size_bytes: number;
}

export interface PackUpdateCheckItem {
  pack_id: string;
  local_version: string;
  remote_version: string | null;
  has_update: boolean;
  download_url: string | null;
  sha256: string | null;
  size_bytes: number;
  changelog: string;
  error: string | null;
}

export interface ApplyPackUpdateResult {
  pack_id: string;
  version: string;
  size_bytes: number;
  message: string;
}

export async function publishPackToGithub(
  req: PublishPackRequest
): Promise<PublishPackResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<PublishPackResult>("publish_pack_to_github", { req });
}

export async function checkPackUpdates(params: {
  rootDir: string;
  mirrorPrefixes: string[];
  allowDirectFallback: boolean;
  proxyUrl?: string | null;
}): Promise<PackUpdateCheckItem[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<PackUpdateCheckItem[]>("check_pack_updates", {
    rootDir: params.rootDir,
    mirrorPrefixes: params.mirrorPrefixes,
    allowDirectFallback: params.allowDirectFallback,
    proxyUrl: params.proxyUrl ?? null,
  });
}

export interface UnlockVoicesResult {
  pack_id: string;
  restored_count: number;
  total_mapped: number;
  message: string;
}

export async function unlockPackVoiceNames(
  rootDir: string,
  packId: string,
  password: string
): Promise<UnlockVoicesResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<UnlockVoicesResult>("unlock_pack_voice_names", {
    rootDir,
    packId,
    password,
  });
}

export async function applyPackUpdate(params: {
  rootDir: string;
  packId: string;
  mirrorPrefixes: string[];
  allowDirectFallback: boolean;
  proxyUrl?: string | null;
}): Promise<ApplyPackUpdateResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ApplyPackUpdateResult>("apply_pack_update", {
    rootDir: params.rootDir,
    packId: params.packId,
    mirrorPrefixes: params.mirrorPrefixes,
    allowDirectFallback: params.allowDirectFallback,
    proxyUrl: params.proxyUrl ?? null,
  });
}
