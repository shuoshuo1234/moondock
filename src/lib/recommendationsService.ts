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
}

export interface RecommendationGroup {
  id: string;
  label: string;
  subCategories: RecommendationSubCategory[];
  items: RecommendationItem[];
}

export interface RecommendationsCatalog {
  schema_version: number;
  updated_at?: string;
  groups: RecommendationGroup[];
}

export const DEFAULT_RECOMMENDATIONS_URL =
  "https://raw.githubusercontent.com/shuoshuo1234/moondock/main/ecosystem/recommendations.json";

const RECOMMENDATIONS_CACHE_KEY = "moondock.ecosystem.recommendations.v1";

export const FALLBACK_RECOMMENDATIONS: RecommendationsCatalog = {
  schema_version: 1,
  updated_at: "2026-12-22",
  groups: [
    {
      id: "st-plugins",
      label: "酒馆插件",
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
          id: "st-memory-summary",
          name: "剧情摘要与长期记忆",
          author: "社区维护",
          avatar: "",
          subCategory: "memory",
          url: "https://github.com/SillyTavern/SillyTavern-Summarize",
          summary:
            "长对话自动压缩前情提要，降低上下文 token 消耗并保持角色人设稳定。",
          pinned: false,
          tags: ["记忆", "长对话"],
        },
        {
          id: "st-ui-themes",
          name: "酒馆沉浸式界面美化",
          author: "社区维护",
          avatar: "",
          subCategory: "ui",
          url: "https://github.com/SillyTavern/SillyTavern",
          summary:
            "优化聊天排版、气泡留白与移动端触控体验，配合月声立绘舞台更干净。",
          pinned: false,
          tags: ["美化", "移动端友好"],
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
