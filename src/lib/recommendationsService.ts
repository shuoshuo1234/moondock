export interface RecommendationSubCategory {
  id: string;
  label: string;
}

export interface RecommendationItem {
  id: string;
  name: string;
  author: string;
  avatar?: string;
  subCategory: string;
  url: string;
  summary: string;
  pinned?: boolean;
  tags?: string[];
  // ComfyUI 插件一键安装与更新字段
  installType?: "github" | "zip";
  folderName?: string;
  githubRepo?: string;
  branch?: string;
  zipUrl?: string;
  version?: string;
  ensureModelsSubdir?: string;
}

export interface RecommendationGroup {
  id: string;
  label: string;
  kind?: "sillytavern" | "comfyui";
  subCategories: RecommendationSubCategory[];
  items: RecommendationItem[];
}

export interface RecommendationsCatalog {
  schema_version: number;
  updated_at?: string;
  groups: RecommendationGroup[];
}

export interface ComfyPluginLocalStatus {
  folder_name: string;
  installed: boolean;
  install_path: string;
  installed_version: string;
  installed_sha: string;
  updated_at: number;
}

export interface ScanComfyPluginsResult {
  comfy_root: string;
  root_valid: boolean;
  custom_nodes_dir: string;
  statuses: ComfyPluginLocalStatus[];
}

export interface ComfyPluginUpdateStatus {
  id: string;
  folder_name: string;
  installed: boolean;
  has_update: boolean;
  local_ref: string;
  remote_ref: string;
  message: string;
}

export interface ComfyPluginInstallResult {
  id: string;
  folder_name: string;
  install_path: string;
  installed_version: string;
  installed_sha: string;
  used_source: string;
  message: string;
}

export const DEFAULT_RECOMMENDATIONS_URL =
  "https://raw.githubusercontent.com/shuoshuo1234/moondock/main/ecosystem/recommendations.json";

const RECOMMENDATIONS_CACHE_KEY = "moondock.ecosystem.recommendations.v2";

export const FALLBACK_RECOMMENDATIONS: RecommendationsCatalog = {
  schema_version: 2,
  updated_at: "2026-12-22",
  groups: [
    {
      id: "st-plugins",
      label: "酒馆插件",
      kind: "sillytavern",
      subCategories: [
        { id: "core", label: "必备核心" },
        { id: "memory", label: "记忆增强" },
        { id: "ui", label: "界面美化" },
      ],
      items: [
        {
          id: "st-moonvoice-tts",
          name: "月声 MoonVoice 插件",
          author: "shuoshuo1234",
          avatar: "",
          subCategory: "core",
          url: "https://github.com/shuoshuo1234/st-moonvoice-tts",
          summary:
            "酒馆原生与 TT 酒馆通用：角色多音色配音、四轨场景音效混音、图坊立绘联动与一键生图。",
          pinned: true,
          tags: ["官方必备", "语音+音效+立绘"],
        },
        {
          id: "sillytavern-horae",
          name: "时光记忆 Horae",
          author: "SenriYuki",
          avatar: "",
          subCategory: "memory",
          url: "https://github.com/SenriYuki/SillyTavern-Horae",
          summary:
            "结构化时间线与角色档案记忆管理插件，支持与月声自动识别角色性别与年龄段无缝联动。",
          pinned: false,
          tags: ["记忆管理", "月声联动"],
        },
        {
          id: "sillytavern-moonlitechoes-theme",
          name: "MoonlitEchoes 月光回响主题",
          author: "RivelleDays",
          avatar: "",
          subCategory: "ui",
          url: "https://github.com/RivelleDays/SillyTavern-MoonlitEchoesTheme",
          summary:
            "精致优雅的酒馆全界面美化主题，兼顾桌面端与移动端视觉质感与阅读体验。",
          pinned: false,
          tags: ["界面美化", "主题"],
        },
      ],
    },
    {
      id: "comfyui-plugins",
      label: "ComfyUI 插件",
      kind: "comfyui",
      subCategories: [
        { id: "core", label: "生图必备" },
        { id: "tools", label: "效率管理" },
      ],
      items: [
        {
          id: "comfyui-snapref-moss",
          name: "SnapRef-Moss 角色参考插件",
          author: "0ppxnhximxr",
          avatar: "",
          subCategory: "core",
          url: "https://huggingface.co/0ppxnhximxr/SnapRef-Moss-PRE1",
          summary:
            "MOSS-Image 单/多图角色一致性参考核心节点（零额外依赖）。原作者托管于 HuggingFace，已封装便于国内一键装入 custom_nodes。",
          pinned: true,
          tags: ["MOSS必备", "免依赖封装"],
          installType: "zip",
          folderName: "ComfyUI-SnapRef-Moss",
          zipUrl:
            "https://raw.githubusercontent.com/shuoshuo1234/moondock/main/ecosystem/comfyui-nodes/ComfyUI-SnapRef-Moss.zip",
          version: "0.1.0",
          ensureModelsSubdir: "snapref_moss",
        },
        {
          id: "comfyui-manager",
          name: "ComfyUI-Manager 插件管理器",
          author: "ltdrdata",
          avatar: "",
          subCategory: "tools",
          url: "https://github.com/ltdrdata/ComfyUI-Manager",
          summary:
            "ComfyUI 社区最常用的节点管理器，支持补全缺失节点与一键管理扩展；直连作者 GitHub 安装并支持检测更新。",
          pinned: false,
          tags: ["GitHub直连", "可检测更新"],
          installType: "github",
          folderName: "ComfyUI-Manager",
          githubRepo: "ltdrdata/ComfyUI-Manager",
          branch: "main",
        },
      ],
    },
  ],
};

export function loadCachedRecommendations(): RecommendationsCatalog {
  try {
    const raw = localStorage.getItem(RECOMMENDATIONS_CACHE_KEY);
    if (!raw) return FALLBACK_RECOMMENDATIONS;
    const parsed = JSON.parse(raw) as RecommendationsCatalog;
    if (parsed && Array.isArray(parsed.groups) && parsed.groups.length > 0) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return FALLBACK_RECOMMENDATIONS;
}

export function saveCachedRecommendations(catalog: RecommendationsCatalog) {
  try {
    localStorage.setItem(RECOMMENDATIONS_CACHE_KEY, JSON.stringify(catalog));
  } catch {
    // ignore
  }
}

export function formatMirrorUrl(url: string, mirrorPrefix?: string): string {
  const clean = url.trim();
  if (!mirrorPrefix || !clean.toLowerCase().startsWith("https://github.com/")) {
    return clean;
  }
  const prefix = mirrorPrefix.endsWith("/") ? mirrorPrefix : `${mirrorPrefix}/`;
  return `${prefix}${clean}`;
}

export async function syncRecommendationsFromGithub(params: {
  url?: string;
  mirrorPrefixes: string[];
  allowDirectFallback: boolean;
  proxyUrl?: string | null;
}): Promise<RecommendationsCatalog> {
  const targetUrl = params.url?.trim() || DEFAULT_RECOMMENDATIONS_URL;
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke<string>("fetch_ecosystem_json", {
    url: targetUrl,
    mirrorPrefixes: params.mirrorPrefixes,
    allowDirectFallback: params.allowDirectFallback,
    proxyUrl: params.proxyUrl ?? null,
  });
  const parsed = JSON.parse(raw) as RecommendationsCatalog;
  if (!parsed || !Array.isArray(parsed.groups) || parsed.groups.length === 0) {
    throw new Error("远程推荐清单为空或格式无效");
  }
  saveCachedRecommendations(parsed);
  return parsed;
}

export function itemToComfyPluginSpec(item: RecommendationItem) {
  return {
    id: item.id,
    name: item.name,
    folder_name: item.folderName || item.id,
    install_type: item.installType || (item.githubRepo ? "github" : "zip"),
    github_repo: item.githubRepo ?? null,
    branch: item.branch ?? null,
    zip_url: item.zipUrl ?? null,
    version: item.version ?? null,
    source_url: item.url,
    ensure_models_subdir: item.ensureModelsSubdir ?? null,
  };
}

export async function scanComfyPlugins(
  comfyRoot: string,
  folderNames: string[]
): Promise<ScanComfyPluginsResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ScanComfyPluginsResult>("scan_comfy_plugins", {
    comfyRoot,
    folderNames,
  });
}

export async function checkComfyPluginUpdates(params: {
  comfyRoot: string;
  items: RecommendationItem[];
  proxyUrl?: string | null;
}): Promise<ComfyPluginUpdateStatus[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ComfyPluginUpdateStatus[]>("check_comfy_plugin_updates", {
    comfyRoot: params.comfyRoot,
    plugins: params.items.map(itemToComfyPluginSpec),
    proxyUrl: params.proxyUrl ?? null,
  });
}

export async function installComfyPlugin(params: {
  comfyRoot: string;
  item: RecommendationItem;
  mirrorPrefixes: string[];
  allowDirectFallback: boolean;
  proxyUrl?: string | null;
}): Promise<ComfyPluginInstallResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ComfyPluginInstallResult>("install_comfy_plugin", {
    comfyRoot: params.comfyRoot,
    spec: itemToComfyPluginSpec(params.item),
    mirrorPrefixes: params.mirrorPrefixes,
    allowDirectFallback: params.allowDirectFallback,
    proxyUrl: params.proxyUrl ?? null,
  });
}
