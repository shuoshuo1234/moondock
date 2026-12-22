import React, { useEffect, useMemo, useState } from "react";
import {
  Copy,
  Check,
  RefreshCw,
  Pin,
  ExternalLink,
  Search,
  X,
} from "lucide-react";
import { cn } from "../lib/utils";
import { InfoHint } from "../components/InfoHint";
import type { ToastTone } from "../components/ToastViewport";
import type { UpdateConfig } from "../lib/updaterService";
import {
  DEFAULT_RECOMMENDATIONS_URL,
  formatMirrorUrl,
  loadCachedRecommendations,
  syncRecommendationsFromGithub,
  type RecommendationItem,
  type RecommendationsCatalog,
} from "../lib/recommendationsService";

interface RecommendationsPageProps {
  updateConfig: UpdateConfig;
  onToast?: (tone: ToastTone, text: string) => void;
  onAppendLog?: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

async function openExternalLink(url: string) {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export const RecommendationsPage: React.FC<RecommendationsPageProps> = ({
  updateConfig,
  onToast,
  onAppendLog,
}) => {
  const [catalog, setCatalog] = useState<RecommendationsCatalog>(() =>
    loadCachedRecommendations()
  );
  const [activeGroupId, setActiveGroupId] = useState<string>(
    () => loadCachedRecommendations().groups[0]?.id || "st-plugins"
  );
  const [activeSubCat, setActiveSubCat] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [useMirrorAddr, setUseMirrorAddr] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const primaryMirror = updateConfig.mirror_prefixes?.[0] || "https://gh-proxy.com/";

  const handleSync = async (silent = false) => {
    if (syncing) return;
    setSyncing(true);
    try {
      const next = await syncRecommendationsFromGithub({
        url: DEFAULT_RECOMMENDATIONS_URL,
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl: updateConfig.proxy_url || null,
      });
      setCatalog(next);
      if (!next.groups.some((g) => g.id === activeGroupId) && next.groups[0]) {
        setActiveGroupId(next.groups[0].id);
        setActiveSubCat("all");
      }
      if (!silent) {
        onToast?.("success", "已从 GitHub 同步最新推荐清单");
      }
      onAppendLog?.("unpack", "info", "[推荐] 已同步最新远程推荐清单");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!silent) {
        onToast?.("info", "暂未拉取到远程清单，当前展示内置推荐");
      }
      onAppendLog?.("unpack", "warn", `[推荐] 同步跳过（使用本地缓存）: ${msg}`);
    } finally {
      setSyncing(false);
    }
  };

  // 进入页面时静默尝试一次热同步
  useEffect(() => {
    void handleSync(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentGroup = useMemo(() => {
    return (
      catalog.groups.find((g) => g.id === activeGroupId) || catalog.groups[0]
    );
  }, [catalog, activeGroupId]);

  const subCatLabelMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const sc of currentGroup?.subCategories ?? []) {
      map[sc.id] = sc.label;
    }
    return map;
  }, [currentGroup]);

  const filteredItems = useMemo(() => {
    const raw = currentGroup?.items ?? [];
    const q = search.trim().toLowerCase();
    return raw
      .filter((it) => {
        if (activeSubCat !== "all" && it.subCategory !== activeSubCat) {
          return false;
        }
        if (!q) return true;
        return (
          it.name.toLowerCase().includes(q) ||
          it.author.toLowerCase().includes(q) ||
          it.summary.toLowerCase().includes(q) ||
          (it.tags ?? []).some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [currentGroup, activeSubCat, search]);

  const handleCopyUrl = async (item: RecommendationItem) => {
    const text = useMirrorAddr
      ? formatMirrorUrl(item.url, primaryMirror)
      : item.url;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(item.id);
      onToast?.(
        "success",
        `已复制「${item.name}」${useMirrorAddr ? "国内加速" : "原始"}地址`
      );
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === item.id ? null : prev));
      }, 1800);
    } catch {
      onToast?.("error", "复制失败，请手动选中复制");
    }
  };

  return (
    <div className="space-y-5">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
            推荐
          </h1>
          <InfoHint text="精选酒馆插件与生态扩展，点击地址即可一键复制并粘贴到酒馆「扩展 → 安装扩展」；清单支持从 GitHub 仓库 ecosystem/recommendations.json 自动同步。" />
        </div>

        <div className="flex items-center gap-2">
          {/* 仅当存在多个大类时显示一级大类切换，单大类时保持极简 */}
          {catalog.groups.length > 1 && (
            <div className="inline-flex items-center p-1 rounded-lg bg-[#141417] border border-white/[0.07]">
              {catalog.groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setActiveGroupId(g.id);
                    setActiveSubCat("all");
                  }}
                  className={cn(
                    "px-3 py-1 rounded-md text-[12px] transition-colors",
                    activeGroupId === g.id
                      ? "bg-white/[0.11] text-zinc-50 font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#141417] border border-white/[0.07] text-[11px] text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={useMirrorAddr}
              onChange={(e) => setUseMirrorAddr(e.target.checked)}
              className="w-3 h-3 accent-zinc-100"
            />
            复制国内加速地址
          </label>

          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync(false)}
            title="从 GitHub 同步最新推荐清单"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-60"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", syncing && "animate-spin")} />
            同步
          </button>
        </div>
      </div>

      {/* 子分类筛选 + 搜索 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSubCat("all")}
            className={cn(
              "px-2.5 py-1 rounded-full text-[11px] border transition-colors",
              activeSubCat === "all"
                ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                : "bg-[#141417] text-zinc-300 border-white/[0.07] hover:border-white/[0.18]"
            )}
          >
            全部
          </button>
          {(currentGroup?.subCategories ?? []).map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => setActiveSubCat(sc.id)}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11px] border transition-colors",
                activeSubCat === sc.id
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                  : "bg-[#141417] text-zinc-300 border-white/[0.07] hover:border-white/[0.18]"
              )}
            >
              {sc.label}
            </button>
          ))}
        </div>

        <div className="w-56 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#141417] border border-white/[0.08] focus-within:border-white/25">
          <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索插件或作者..."
            className="flex-1 min-w-0 bg-transparent text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* 推荐卡片列表 */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] py-14 text-center text-[13px] text-zinc-500">
          暂无匹配的推荐项
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredItems.map((item) => {
            const displayUrl = useMirrorAddr
              ? formatMirrorUrl(item.url, primaryMirror)
              : item.url;
            const isCopied = copiedId === item.id;
            const initial = (item.name.trim()[0] || "P").toUpperCase();

            return (
              <article
                key={item.id}
                className={cn(
                  "rounded-xl bg-[#141417] border p-4 flex flex-col justify-between gap-3 transition-colors",
                  item.pinned
                    ? "border-white/[0.18] bg-[#16161A]"
                    : "border-white/[0.07] hover:border-white/[0.14]"
                )}
              >
                <div className="flex items-start gap-3">
                  {/* 头像 */}
                  <div className="w-10 h-10 rounded-lg bg-[#0D0D0F] border border-white/[0.08] flex items-center justify-center shrink-0 overflow-hidden">
                    {item.avatar ? (
                      <img
                        src={item.avatar}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[14px] font-semibold text-zinc-200">
                        {initial}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="text-[14px] font-medium text-zinc-100 truncate">
                        {item.name}
                      </h2>
                      {item.pinned && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] shrink-0">
                          <Pin className="w-2.5 h-2.5" />
                          置顶
                        </span>
                      )}
                      {subCatLabelMap[item.subCategory] && (
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400 shrink-0">
                          {subCatLabelMap[item.subCategory]}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      作者：{item.author}
                    </div>
                    <p className="text-[12px] text-zinc-300 leading-relaxed line-clamp-2 pt-0.5">
                      {item.summary}
                    </p>
                  </div>
                </div>

                {/* 插件地址条：点击直接复制 */}
                <div className="flex items-center gap-2 pt-2 border-t border-white/[0.05]">
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl(item)}
                    title="点击复制插件地址"
                    className="flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#09090B] hover:bg-white/[0.05] border border-white/[0.07] text-left transition-colors group"
                  >
                    <span className="font-mono text-[11px] text-zinc-400 group-hover:text-zinc-200 truncate">
                      {displayUrl}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-zinc-300 shrink-0">
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-100" />
                          <span>复制</span>
                        </>
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void openExternalLink(item.url)}
                    title="打开原仓库页面"
                    className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
