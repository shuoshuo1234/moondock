import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  X,
  Star,
  Clock,
  RefreshCw,
  Check,
  Folder,
  SlidersHorizontal,
} from "lucide-react";
import { cn } from "../lib/utils";

const LORA_FAVORITES_KEY = "moondock.studio.loraFavorites.v1";
const LORA_RECENT_KEY = "moondock.studio.loraRecent.v1";
const LORA_MOSS_ONLY_KEY = "moondock.studio.loraMossOnly.v1";
const MAX_RECENT_LORAS = 8;

const FOLDER_DOT_PALETTE = [
  "bg-sky-400/80",
  "bg-emerald-400/80",
  "bg-amber-400/80",
  "bg-violet-400/80",
  "bg-cyan-400/80",
  "bg-rose-400/75",
  "bg-teal-400/80",
  "bg-indigo-400/80",
];

export interface ParsedLoraItem {
  raw: string;
  norm: string;
  topDir: string; // "" 表示根目录
  subDir: string; // "" 表示在一级目录下直接存放
  dirPath: string; // 完整相对目录路径，"" 表示根目录
  fileName: string;
  displayName: string;
  isMoss: boolean;
  isSlider: boolean;
  isBuiltinAccel: boolean;
}

export function stripLoraExt(fileName: string): string {
  return fileName.replace(/\.(safetensors|pt|pth|ckpt|bin)$/i, "");
}

export function isSliderLora(rawPath: string): boolean {
  if (!rawPath) return false;
  const lower = rawPath.toLowerCase();
  return lower.includes("滑块") || lower.includes("slider");
}

export function isBuiltinAccelLora(rawPath: string): boolean {
  if (!rawPath) return false;
  const lower = rawPath.toLowerCase();
  return (
    lower.includes("2step") ||
    lower.includes("4step") ||
    lower.includes("2_step") ||
    lower.includes("4_step") ||
    lower.includes("加速")
  );
}

export function parseLoraPath(raw: string): ParsedLoraItem {
  const norm = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = norm.split("/").filter(Boolean);
  const fileName = parts.length > 0 ? parts[parts.length - 1] : norm;
  const dirParts = parts.slice(0, -1);
  const topDir = dirParts[0] || "";
  const subDir = dirParts.length > 1 ? dirParts.slice(1).join("/") : "";
  const dirPath = dirParts.join("/");
  const lower = norm.toLowerCase();

  return {
    raw,
    norm,
    topDir,
    subDir,
    dirPath,
    fileName,
    displayName: stripLoraExt(fileName),
    isMoss: lower.includes("moss"),
    isSlider: isSliderLora(norm),
    isBuiltinAccel: isBuiltinAccelLora(norm),
  };
}

function folderDotClass(dirName: string): string {
  if (!dirName) return "bg-zinc-500/70";
  let hash = 0;
  for (let i = 0; i < dirName.length; i++) {
    hash = (hash * 31 + dirName.charCodeAt(i)) >>> 0;
  }
  return FOLDER_DOT_PALETTE[hash % FOLDER_DOT_PALETTE.length];
}

function loadStringList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

function saveStringList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function recordRecentLora(raw: string) {
  if (!raw.trim()) return;
  const prev = loadStringList(LORA_RECENT_KEY);
  const next = [raw, ...prev.filter((x) => x !== raw)].slice(0, MAX_RECENT_LORAS);
  saveStringList(LORA_RECENT_KEY, next);
}

interface LoraPickerModalProps {
  open: boolean;
  slotLabel: string;
  selectedValue: string;
  loras: string[];
  refreshing: boolean;
  onSelect: (value: string) => void;
  onRefresh: () => void;
  onClose: () => void;
}

export const LoraPickerModal: React.FC<LoraPickerModalProps> = ({
  open,
  slotLabel,
  selectedValue,
  loras,
  refreshing,
  onSelect,
  onRefresh,
  onClose,
}) => {
  const [search, setSearch] = useState("");
  const [activeTopDir, setActiveTopDir] = useState<string>("__ALL__");
  const [activeSubDir, setActiveSubDir] = useState<string>("__ALL__");
  const [mossOnly, setMossOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LORA_MOSS_ONLY_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [favorites, setFavorites] = useState<string[]>(() =>
    loadStringList(LORA_FAVORITES_KEY)
  );
  const [recentList, setRecentList] = useState<string[]>(() =>
    loadStringList(LORA_RECENT_KEY)
  );
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setRecentList(loadStringList(LORA_RECENT_KEY));
    setFavorites(loadStringList(LORA_FAVORITES_KEY));
    setSearch("");
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const toggleMossOnly = () => {
    setMossOnly((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LORA_MOSS_ONLY_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      setActiveTopDir("__ALL__");
      setActiveSubDir("__ALL__");
      return next;
    });
  };

  const toggleFavorite = (raw: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => {
      const next = prev.includes(raw)
        ? prev.filter((x) => x !== raw)
        : [raw, ...prev];
      saveStringList(LORA_FAVORITES_KEY, next);
      return next;
    });
  };

  const parsedItems = useMemo(() => loras.map(parseLoraPath), [loras]);
  const hasAnyMoss = useMemo(
    () => parsedItems.some((it) => it.isMoss),
    [parsedItems]
  );

  // 基础作用域（受「仅看 MOSS」开关影响）
  const scopedItems = useMemo(() => {
    if (mossOnly && hasAnyMoss) {
      return parsedItems.filter((it) => it.isMoss);
    }
    return parsedItems;
  }, [parsedItems, mossOnly, hasAnyMoss]);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  // 一级目录胶囊统计：MOSS 置顶，根目录置后，其余按数量/名称排
  const topDirPills = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of scopedItems) {
      counts.set(it.topDir, (counts.get(it.topDir) || 0) + 1);
    }
    const entries = Array.from(counts.entries());
    entries.sort(([dirA, cntA], [dirB, cntB]) => {
      const mossA = dirA.toLowerCase().includes("moss") ? 1 : 0;
      const mossB = dirB.toLowerCase().includes("moss") ? 1 : 0;
      if (mossA !== mossB) return mossB - mossA;
      if (dirA === "" && dirB !== "") return 1;
      if (dirB === "" && dirA !== "") return -1;
      if (cntA !== cntB) return cntB - cntA;
      return dirA.localeCompare(dirB, "zh-CN");
    });
    return entries.map(([dir, count]) => ({
      dir,
      label: dir || "根目录",
      count,
    }));
  }, [scopedItems]);

  // 当前一级目录下的二级子目录胶囊
  const subDirPills = useMemo(() => {
    if (activeTopDir === "__ALL__" || activeTopDir === "__FAV__") return [];
    const counts = new Map<string, number>();
    for (const it of scopedItems) {
      if (it.topDir !== activeTopDir) continue;
      counts.set(it.subDir, (counts.get(it.subDir) || 0) + 1);
    }
    const nonEmptySubs = Array.from(counts.keys()).filter((k) => k !== "");
    if (nonEmptySubs.length === 0) return [];

    const entries = Array.from(counts.entries());
    entries.sort(([a], [b]) => {
      // 滑块优先、加速放后，其余按名称
      const score = (s: string) => {
        const l = s.toLowerCase();
        if (l.includes("滑块") || l.includes("slider")) return 0;
        if (l === "") return 1;
        if (l.includes("加速") || l.includes("step")) return 3;
        return 2;
      };
      const sa = score(a);
      const sb = score(b);
      if (sa !== sb) return sa - sb;
      return a.localeCompare(b, "zh-CN");
    });
    return entries.map(([sub, count]) => ({
      sub,
      label: sub || "当前目录",
      count,
    }));
  }, [scopedItems, activeTopDir]);

  // 过滤结果
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedItems.filter((it) => {
      if (activeTopDir === "__FAV__") {
        if (!favoriteSet.has(it.raw)) return false;
      } else if (activeTopDir !== "__ALL__") {
        if (it.topDir !== activeTopDir) return false;
        if (activeSubDir !== "__ALL__" && it.subDir !== activeSubDir) {
          return false;
        }
      }
      if (!q) return true;
      return (
        it.displayName.toLowerCase().includes(q) ||
        it.dirPath.toLowerCase().includes(q) ||
        it.norm.toLowerCase().includes(q)
      );
    });
  }, [scopedItems, activeTopDir, activeSubDir, search, favoriteSet]);

  // 顶部快捷区：星标收藏 & 最近使用（仅在「全部」且未输入搜索词时展示）
  const showQuickSections =
    activeTopDir === "__ALL__" && search.trim() === "";

  const quickFavoriteItems = useMemo(() => {
    if (!showQuickSections) return [];
    const byRaw = new Map(scopedItems.map((it) => [it.raw, it]));
    return favorites
      .map((r) => byRaw.get(r))
      .filter((x): x is ParsedLoraItem => Boolean(x));
  }, [showQuickSections, scopedItems, favorites]);

  const quickRecentItems = useMemo(() => {
    if (!showQuickSections) return [];
    const byRaw = new Map(scopedItems.map((it) => [it.raw, it]));
    return recentList
      .filter((r) => !favoriteSet.has(r))
      .map((r) => byRaw.get(r))
      .filter((x): x is ParsedLoraItem => Boolean(x))
      .slice(0, 5);
  }, [showQuickSections, scopedItems, recentList, favoriteSet]);

  // 按完整目录路径分组，MOSS 目录置顶、内置加速 LoRA 放组尾
  const groupedSections = useMemo(() => {
    const map = new Map<string, ParsedLoraItem[]>();
    for (const it of filteredItems) {
      const key = it.dirPath || "";
      const arr = map.get(key);
      if (arr) arr.push(it);
      else map.set(key, [it]);
    }

    const groups = Array.from(map.entries()).map(([dirPath, items]) => {
      const sortedItems = [...items].sort((a, b) => {
        if (a.isBuiltinAccel !== b.isBuiltinAccel) {
          return a.isBuiltinAccel ? 1 : -1;
        }
        return a.displayName.localeCompare(b.displayName, "zh-CN");
      });
      const topDir = dirPath ? dirPath.split("/")[0] : "";
      const isMossDir = dirPath.toLowerCase().includes("moss");
      const isAccelDir =
        dirPath.toLowerCase().includes("加速") ||
        sortedItems.every((x) => x.isBuiltinAccel);
      return {
        dirPath,
        topDir,
        label: dirPath || "根目录",
        isMossDir,
        isAccelDir,
        items: sortedItems,
      };
    });

    groups.sort((a, b) => {
      if (a.isMossDir !== b.isMossDir) return a.isMossDir ? -1 : 1;
      if (a.isMossDir && b.isMossDir && a.isAccelDir !== b.isAccelDir) {
        return a.isAccelDir ? 1 : -1;
      }
      if (a.dirPath === "" && b.dirPath !== "") return 1;
      if (b.dirPath === "" && a.dirPath !== "") return -1;
      return a.dirPath.localeCompare(b.dirPath, "zh-CN");
    });

    return groups;
  }, [filteredItems]);

  const favCountInScope = useMemo(
    () => scopedItems.filter((it) => favoriteSet.has(it.raw)).length,
    [scopedItems, favoriteSet]
  );

  if (!open) return null;

  const handlePick = (raw: string) => {
    if (raw) recordRecentLora(raw);
    onSelect(raw);
    onClose();
  };

  const renderRow = (it: ParsedLoraItem, showDirBadge = false) => {
    const isSelected = selectedValue === it.raw;
    const isFav = favoriteSet.has(it.raw);
    return (
      <div
        key={it.raw}
        onClick={() => handlePick(it.raw)}
        title={it.norm}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handlePick(it.raw);
          }
        }}
        className={cn(
          "group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer",
          isSelected
            ? "bg-white/[0.1] border-white/[0.24] text-zinc-50"
            : "bg-transparent border-transparent hover:bg-white/[0.05] text-zinc-200"
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={(e) => toggleFavorite(it.raw, e)}
            title={isFav ? "取消星标收藏" : "星标收藏（置顶显示）"}
            className={cn(
              "p-0.5 rounded transition-colors shrink-0",
              isFav
                ? "text-amber-400 hover:text-amber-300"
                : "text-zinc-600 opacity-50 group-hover:opacity-100 hover:text-zinc-300"
            )}
          >
            <Star className={cn("w-3.5 h-3.5", isFav && "fill-current")} />
          </button>

          <span className="text-[12.5px] truncate">{it.displayName}</span>

          {showDirBadge && it.dirPath && (
            <span className="px-1.5 py-0.5 rounded bg-white/[0.04] text-[10px] font-mono text-zinc-500 truncate max-w-[140px] shrink-0">
              {it.dirPath}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {it.isSlider && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-400/25 text-[10px] font-mono text-sky-300">
              <SlidersHorizontal className="w-2.5 h-2.5" />
              滑块 -5~5
            </span>
          )}
          {it.isBuiltinAccel && (
            <span
              title="MOSS 2步/4步工作流已内置对应加速 LoRA，通常无需在额外槽位重复叠加"
              className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-400"
            >
              工作流已内置
            </span>
          )}
          {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400" />}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[82vh] rounded-xl bg-[#141417] border border-white/[0.1] p-4 flex flex-col gap-3 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-zinc-100">
              选择 {slotLabel}
            </h3>
            <span className="font-mono text-[11px] text-zinc-500">
              {filteredItems.length} / {scopedItems.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {hasAnyMoss && (
              <button
                type="button"
                onClick={toggleMossOnly}
                title="仅显示路径或名称包含 MOSS 的 LoRA"
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] transition-colors",
                  mossOnly
                    ? "bg-white/[0.11] border-white/[0.22] text-zinc-100"
                    : "bg-[#0D0D0F] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                )}
              >
                <span
                  className={cn(
                    "w-1.5 h-1.5 rounded-full",
                    mossOnly ? "bg-emerald-400" : "bg-zinc-600"
                  )}
                />
                仅看 MOSS
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              onClick={onRefresh}
              title="重新从 ComfyUI 同步 LoRA 列表"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-[11px] text-zinc-300 transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={cn("w-3 h-3", refreshing && "animate-spin")}
              />
              刷新
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-zinc-400 hover:text-zinc-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 搜索框 */}
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#09090B] border border-white/[0.08] focus-within:border-white/25">
          <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索 LoRA 名称或文件夹路径..."
            className="flex-1 bg-transparent text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none select-text"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 一级目录胶囊条 + 二级子目录面包屑 */}
        {scopedItems.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTopDir("__ALL__");
                  setActiveSubDir("__ALL__");
                }}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] transition-colors",
                  activeTopDir === "__ALL__"
                    ? "bg-white/[0.13] text-zinc-50 font-medium"
                    : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]"
                )}
              >
                全部
                <span className="ml-1 font-mono text-[10px] opacity-70">
                  {scopedItems.length}
                </span>
              </button>

              {favCountInScope > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTopDir("__FAV__");
                    setActiveSubDir("__ALL__");
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] transition-colors",
                    activeTopDir === "__FAV__"
                      ? "bg-amber-500/20 text-amber-200 font-medium"
                      : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]"
                  )}
                >
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                  收藏
                  <span className="font-mono text-[10px] opacity-70">
                    {favCountInScope}
                  </span>
                </button>
              )}

              {topDirPills.map((pill) => {
                const isActive = activeTopDir === pill.dir;
                return (
                  <button
                    key={pill.dir || "__ROOT__"}
                    type="button"
                    onClick={() => {
                      setActiveTopDir(pill.dir);
                      setActiveSubDir("__ALL__");
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] transition-colors",
                      isActive
                        ? "bg-white/[0.13] text-zinc-50 font-medium"
                        : "bg-white/[0.03] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]"
                    )}
                  >
                    <span
                      className={cn(
                        "w-1.5 h-1.5 rounded-full shrink-0",
                        folderDotClass(pill.dir)
                      )}
                    />
                    <span className="max-w-[140px] truncate">{pill.label}</span>
                    <span className="font-mono text-[10px] opacity-65">
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 二级子目录胶囊条（仅当当前一级目录包含子文件夹时出现） */}
            {subDirPills.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pl-2 border-l-2 border-white/[0.1]">
                <button
                  type="button"
                  onClick={() => setActiveSubDir("__ALL__")}
                  className={cn(
                    "px-2 py-0.5 rounded text-[11px] transition-colors",
                    activeSubDir === "__ALL__"
                      ? "bg-white/[0.12] text-zinc-100 font-medium"
                      : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]"
                  )}
                >
                  全部子目录
                </button>
                {subDirPills.map((sp) => (
                  <button
                    key={sp.sub || "__CURR__"}
                    type="button"
                    onClick={() => setActiveSubDir(sp.sub)}
                    className={cn(
                      "inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] transition-colors",
                      activeSubDir === sp.sub
                        ? "bg-white/[0.12] text-zinc-100 font-medium"
                        : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]"
                    )}
                  >
                    <span>{sp.label}</span>
                    <span className="font-mono text-[10px] opacity-60">
                      {sp.count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 主列表区 */}
        <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3">
          {scopedItems.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="text-[12.5px] text-zinc-400">
                {refreshing
                  ? "正在从 ComfyUI 同步 LoRA 列表..."
                  : "未获取到 LoRA 模型"}
              </div>
              {!refreshing && (
                <div className="text-[11px] text-zinc-500">
                  请确认 ComfyUI 已启动，且 models/loras 目录内已有模型文件
                </div>
              )}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-zinc-500">
              当前筛选条件下没有匹配的 LoRA
            </div>
          ) : (
            <>
              {/* 星标收藏快捷组 */}
              {quickFavoriteItems.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-amber-300/90">
                    <Star className="w-3 h-3 fill-current" />
                    <span>星标收藏</span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      {quickFavoriteItems.length}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-1 space-y-0.5">
                    {quickFavoriteItems.map((it) => renderRow(it, true))}
                  </div>
                </div>
              )}

              {/* 最近使用快捷组 */}
              {quickRecentItems.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-zinc-400">
                    <Clock className="w-3 h-3" />
                    <span>最近使用</span>
                  </div>
                  <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-1 space-y-0.5">
                    {quickRecentItems.map((it) => renderRow(it, true))}
                  </div>
                </div>
              )}

              {/* 按本地文件夹分组展示 */}
              {groupedSections.map((group) => (
                <div key={group.dirPath || "__ROOT__"} className="space-y-1">
                  <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-1.5 py-1 bg-[#141417]/95 backdrop-blur-sm">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={cn(
                          "w-2 h-2 rounded-full shrink-0",
                          folderDotClass(group.topDir)
                        )}
                      />
                      <Folder className="w-3 h-3 text-zinc-500 shrink-0" />
                      <span className="text-[11px] font-medium text-zinc-300 font-mono truncate">
                        {group.label}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                      {group.items.length}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.05] p-1 space-y-0.5">
                    {group.items.map((it) => renderRow(it, false))}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        {/* 底栏：清空当前槽位 */}
        <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-500 truncate">
            {selectedValue
              ? `当前已选：${parseLoraPath(selectedValue).displayName}`
              : `当前未使用 ${slotLabel}`}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {selectedValue && (
              <button
                type="button"
                onClick={() => handlePick("")}
                className="px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11.5px] text-zinc-300 transition-colors"
              >
                不使用 {slotLabel}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 text-[11.5px] font-medium text-zinc-950 transition-colors"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
