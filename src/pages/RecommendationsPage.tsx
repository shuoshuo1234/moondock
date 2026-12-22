import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Copy,
  Check,
  RefreshCw,
  Pin,
  ExternalLink,
  Search,
  X,
  Download,
  FolderOpen,
  ArrowUpCircle,
  Loader2,
  CheckCircle2,
  Package,
} from "lucide-react";
import { cn } from "../lib/utils";
import { InfoHint } from "../components/InfoHint";
import type { ToastTone } from "../components/ToastViewport";
import type { UpdateConfig } from "../lib/updaterService";
import { pickComfyuiDir } from "../lib/imageModelsCatalog";
import {
  DEFAULT_RECOMMENDATIONS_URL,
  checkComfyPluginUpdates,
  formatMirrorUrl,
  installComfyPlugin,
  loadCachedRecommendations,
  scanComfyPlugins,
  syncRecommendationsFromGithub,
  type ComfyPluginLocalStatus,
  type ComfyPluginUpdateStatus,
  type RecommendationItem,
  type RecommendationsCatalog,
} from "../lib/recommendationsService";

interface RecommendationsPageProps {
  updateConfig: UpdateConfig;
  comfyRootDir: string;
  onComfyRootDirChange: (dir: string) => void;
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
  comfyRootDir,
  onComfyRootDirChange,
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

  // ComfyUI 插件本地状态 / 更新状态 / 安装中状态
  const [pluginStatusMap, setPluginStatusMap] = useState<
    Record<string, ComfyPluginLocalStatus>
  >({});
  const [customNodesDir, setCustomNodesDir] = useState<string>("");
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateMap, setUpdateMap] = useState<
    Record<string, ComfyPluginUpdateStatus>
  >({});
  const [installingId, setInstallingId] = useState<string | null>(null);

  const primaryMirror =
    updateConfig.mirror_prefixes?.[0] || "https://gh-proxy.com/";

  const currentGroup = useMemo(() => {
    return (
      catalog.groups.find((g) => g.id === activeGroupId) || catalog.groups[0]
    );
  }, [catalog, activeGroupId]);

  const isComfyGroup =
    currentGroup?.kind === "comfyui" || currentGroup?.id === "comfyui-plugins";

  const comfyPluginItems = useMemo(() => {
    const grp = catalog.groups.find(
      (g) => g.kind === "comfyui" || g.id === "comfyui-plugins"
    );
    return grp?.items ?? [];
  }, [catalog]);

  const refreshComfyPluginScan = useCallback(
    async (rootDir: string) => {
      if (!rootDir.trim() || comfyPluginItems.length === 0) {
        setPluginStatusMap({});
        setCustomNodesDir("");
        return;
      }
      try {
        const folderNames = comfyPluginItems.map(
          (it) => it.folderName || it.id
        );
        const res = await scanComfyPlugins(rootDir, folderNames);
        const next: Record<string, ComfyPluginLocalStatus> = {};
        for (const st of res.statuses) {
          next[st.folder_name] = st;
        }
        setPluginStatusMap(next);
        setCustomNodesDir(res.custom_nodes_dir || "");
      } catch {
        // ignore scan error
      }
    },
    [comfyPluginItems]
  );

  useEffect(() => {
    if (isComfyGroup && comfyRootDir.trim()) {
      void refreshComfyPluginScan(comfyRootDir);
    }
  }, [isComfyGroup, comfyRootDir, refreshComfyPluginScan]);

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

  useEffect(() => {
    void handleSync(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePickComfyDir = async (): Promise<string | null> => {
    try {
      const picked = await pickComfyuiDir();
      if (picked) {
        onComfyRootDirChange(picked);
        onToast?.("success", `已绑定 ComfyUI 目录：${picked}`);
        void refreshComfyPluginScan(picked);
        return picked;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.("error", `选择目录失败：${msg}`);
    }
    return null;
  };

  const handleCheckComfyUpdates = async () => {
    if (checkingUpdates) return;
    let targetDir = comfyRootDir.trim();
    if (!targetDir) {
      const picked = await handlePickComfyDir();
      if (!picked) return;
      targetDir = picked;
    }
    setCheckingUpdates(true);
    try {
      const list = await checkComfyPluginUpdates({
        comfyRoot: targetDir,
        items: comfyPluginItems,
        proxyUrl: updateConfig.proxy_url || null,
      });
      const nextMap: Record<string, ComfyPluginUpdateStatus> = {};
      let updateCount = 0;
      for (const st of list) {
        nextMap[st.id] = st;
        if (st.has_update) updateCount += 1;
      }
      setUpdateMap(nextMap);
      await refreshComfyPluginScan(targetDir);
      if (updateCount > 0) {
        onToast?.("info", `检测到 ${updateCount} 个 ComfyUI 插件有新版本可升级`);
      } else {
        onToast?.("success", "已安装插件检查完成，暂无待更新项");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.("error", `检查插件更新失败：${msg}`);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleInstallComfyPlugin = async (item: RecommendationItem) => {
    if (installingId) return;
    let targetDir = comfyRootDir.trim();
    if (!targetDir) {
      const picked = await handlePickComfyDir();
      if (!picked) {
        onToast?.("info", "请先选择你的 ComfyUI 根目录后再安装插件");
        return;
      }
      targetDir = picked;
    }

    setInstallingId(item.id);
    onAppendLog?.(
      "comfy",
      "info",
      `[ComfyUI插件] 开始安装/更新「${item.name}」至 ${targetDir}`
    );
    try {
      const res = await installComfyPlugin({
        comfyRoot: targetDir,
        item,
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl: updateConfig.proxy_url || null,
      });
      onToast?.("success", res.message);
      onAppendLog?.("comfy", "info", `[ComfyUI插件] ${res.message}`);
      await refreshComfyPluginScan(targetDir);
      setUpdateMap((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.("error", `安装「${item.name}」失败：${msg}`);
      onAppendLog?.("comfy", "error", `[ComfyUI插件] 安装失败: ${msg}`);
    } finally {
      setInstallingId(null);
    }
  };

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
        `已复制「${item.name}」${
          useMirrorAddr && item.url.startsWith("https://github.com/")
            ? "国内加速"
            : "原始"
        }地址`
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
          <InfoHint text="分为「酒馆插件」（复制地址到酒馆手动安装）与「ComfyUI 插件」（一键装入 custom_nodes 目录并支持检测更新）；清单从 GitHub ecosystem/recommendations.json 实时同步。" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 一级两大类切换：酒馆插件 / ComfyUI 插件 */}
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
                      ? "bg-white/[0.12] text-zinc-50 font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}

          {!isComfyGroup ? (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#141417] border border-white/[0.07] text-[11px] text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useMirrorAddr}
                onChange={(e) => setUseMirrorAddr(e.target.checked)}
                className="w-3 h-3 accent-zinc-100"
              />
              复制国内加速地址
            </label>
          ) : (
            <button
              type="button"
              disabled={checkingUpdates}
              onClick={() => void handleCheckComfyUpdates()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-60"
            >
              <ArrowUpCircle
                className={cn("w-3.5 h-3.5", checkingUpdates && "animate-spin")}
              />
              {checkingUpdates ? "检查中..." : "检查插件更新"}
            </button>
          )}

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

      {/* ComfyUI 目录状态提示条（仅在 ComfyUI 插件大类下展示） */}
      {isComfyGroup && (
        <div className="rounded-xl bg-[#141417] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Package className="w-4 h-4 text-zinc-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-[12px] text-zinc-200 truncate">
                {comfyRootDir.trim()
                  ? `目标目录：${customNodesDir || `${comfyRootDir}\\custom_nodes`}`
                  : "尚未指定本机 ComfyUI 目录，请先选择后一键安装插件"}
              </div>
              <div className="text-[11px] text-zinc-500">
                GitHub 插件直连原作者仓库安装并支持检测更新；安装或升级后请重启 ComfyUI 生效。
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handlePickComfyDir()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[11.5px] text-zinc-200 transition-colors shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            {comfyRootDir.trim() ? "更换目录" : "选择 ComfyUI 目录"}
          </button>
        </div>
      )}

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
            const folderKey = item.folderName || item.id;
            const localSt = isComfyGroup ? pluginStatusMap[folderKey] : undefined;
            const updSt = isComfyGroup ? updateMap[item.id] : undefined;
            const isInstalled = Boolean(localSt?.installed);
            const hasUpdate = Boolean(updSt?.has_update);
            const isBusy = installingId === item.id;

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
                      {isComfyGroup && isInstalled && (
                        <span
                          className={cn(
                            "inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] shrink-0",
                            hasUpdate
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-emerald-500/15 text-emerald-300"
                          )}
                        >
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          {hasUpdate ? "有更新" : "已安装"}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-500 flex items-center gap-2 flex-wrap">
                      <span>作者：{item.author}</span>
                      {isComfyGroup && (
                        <span className="text-zinc-600">
                          ·{" "}
                          {item.installType === "github"
                            ? "GitHub 直装"
                            : "官方封装包"}
                        </span>
                      )}
                    </div>
                    <p className="text-[12px] text-zinc-300 leading-relaxed line-clamp-2 pt-0.5">
                      {item.summary}
                    </p>
                    {isComfyGroup && updSt?.message && (
                      <div
                        className={cn(
                          "text-[11px] pt-0.5",
                          hasUpdate ? "text-amber-300" : "text-zinc-500"
                        )}
                      >
                        {updSt.message}
                      </div>
                    )}
                  </div>
                </div>

                {/* 底部操作栏：酒馆插件复制地址 vs ComfyUI 插件一键安装/升级 */}
                {isComfyGroup ? (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                    <button
                      type="button"
                      disabled={Boolean(installingId)}
                      onClick={() => void handleInstallComfyPlugin(item)}
                      className={cn(
                        "flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors disabled:opacity-60",
                        hasUpdate
                          ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                          : isInstalled
                            ? "bg-white/[0.07] text-zinc-100 hover:bg-white/[0.12] border border-white/[0.08]"
                            : "bg-zinc-100 text-zinc-950 hover:bg-white"
                      )}
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>正在安装...</span>
                        </>
                      ) : hasUpdate ? (
                        <>
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                          <span>一键升级</span>
                        </>
                      ) : isInstalled ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>重新安装</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          <span>一键安装至 ComfyUI</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyUrl(item)}
                      title="复制作者原仓库地址"
                      className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
                    >
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void openExternalLink(item.url)}
                      title="打开原作者页面"
                      className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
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
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
