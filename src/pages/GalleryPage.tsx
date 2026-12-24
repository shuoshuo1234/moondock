import React, { useEffect, useRef, useState } from "react";
import {
  Search,
  Sparkles,
  Plus,
  Upload,
  FolderPlus,
  X,
  Pencil,
  Check,
  Trash2,
  Image as ImageIcon,
  RefreshCw,
  Loader2,
  Link2,
} from "lucide-react";
import { cn } from "../lib/utils";
import { CHASSIS_CORPUS_GROUPS } from "../lib/comfyWorkflow";
import {
  resolveMediaUrl,
  saveChassisTags,
  type GalleryCharacter,
  type GalleryFolder,
} from "../lib/dataHubService";

export type { GalleryCharacter, GalleryMediaItem } from "../lib/dataHubService";

interface GalleryPageProps {
  rootDir: string;
  sidecarUrl: string;
  sidecarOnline: boolean;
  items: GalleryCharacter[];
  folders: GalleryFolder[];
  loading: boolean;
  error: string;
  onRefresh: () => Promise<void>;
  onSendToStudio: (payload: {
    imageUrl: string;
    origRel?: string;
    charName: string;
    folderName: string;
    chassisTags: string[];
  }) => void;
  onAppendLog: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

const isBgmLink = (v: string) =>
  /(?:https?:\/\/|bangumi\.tv|bgm\.tv|chii\.in|\/subject\/|\/character\/)/i.test(
    v.trim()
  );

type GalleryDensityCols = 3 | 4 | 5;

const GALLERY_COLS_STORAGE_KEY = "moondock.gallery.cols.v2";

const GALLERY_DENSITY_OPTIONS: Array<{
  cols: GalleryDensityCols;
  label: string;
}> = [
  { cols: 3, label: "宽松" },
  { cols: 4, label: "正常" },
  { cols: 5, label: "紧密" },
];

function loadSavedGalleryCols(): GalleryDensityCols {
  try {
    const raw = Number(localStorage.getItem(GALLERY_COLS_STORAGE_KEY));
    if (raw === 3 || raw === 4 || raw === 5) return raw;
  } catch {
    // ignore
  }
  return 4;
}

export const GalleryPage: React.FC<GalleryPageProps> = ({
  rootDir,
  sidecarUrl,
  sidecarOnline,
  items,
  folders,
  loading,
  error,
  onRefresh,
  onSendToStudio,
  onAppendLog,
}) => {
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "bangumi" | "personal">("all");
  const [activeFolder, setActiveFolder] = useState<string>("全部");
  const [cols, setCols] = useState<GalleryDensityCols>(() => loadSavedGalleryCols());

  const handleColsChange = (nextCols: GalleryDensityCols) => {
    setCols(nextCols);
    try {
      localStorage.setItem(GALLERY_COLS_STORAGE_KEY, String(nextCols));
    } catch {
      // ignore
    }
  };
  const [plusOpen, setPlusOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [collectHint, setCollectHint] = useState("");
  const [collecting, setCollecting] = useState(false);

  const [selectedRef, setSelectedRef] = useState<{ folder: string; key: string } | null>(null);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<"original" | "cutout">("original");
  const [fullPreviewUrl, setFullPreviewUrl] = useState<string>("");
  const [loadingFull, setLoadingFull] = useState(false);
  const [lazyThumbs, setLazyThumbs] = useState<Record<string, string>>({});

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [customChassisInput, setCustomChassisInput] = useState("");
  const [modalNotice, setModalNotice] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [localChassisOverride, setLocalChassisOverride] = useState<Record<string, string[]>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const linkDetected = isBgmLink(query);
  const activeItem =
    selectedRef
      ? items.find(
          (i) => i.folder_name === selectedRef.folder && i.char_key === selectedRef.key
        ) || null
      : null;

  const activeMedia =
    activeItem?.media.find((m) => m.id === selectedMediaId) ||
    activeItem?.media[0] ||
    null;

  const activeChassisTags = activeItem
    ? localChassisOverride[`${activeItem.folder_name}/${activeItem.char_key}`] ??
      activeItem.chassisTags
    : [];

  // 弹窗打开或切换媒体 / 原图抠图时加载高清图（离线走 Rust，在线走 :7881）
  useEffect(() => {
    if (!activeItem || !activeMedia) {
      setFullPreviewUrl("");
      return;
    }
    const targetRel =
      previewKind === "cutout" && activeMedia.cutoutRel
        ? activeMedia.cutoutRel
        : activeMedia.origRel;
    if (!targetRel) {
      setFullPreviewUrl(activeMedia.url || "");
      return;
    }
    let cancelled = false;
    setLoadingFull(true);
    setFullPreviewUrl(activeMedia.url || lazyThumbs[targetRel] || "");
    void resolveMediaUrl(
      rootDir,
      "portrait_library",
      targetRel,
      sidecarOnline,
      sidecarUrl
    )
      .then((url) => {
        if (!cancelled) setFullPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFullPreviewUrl(activeMedia.url || "");
      })
      .finally(() => {
        if (!cancelled) setLoadingFull(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeItem, activeMedia, previewKind, rootDir, sidecarOnline, sidecarUrl, lazyThumbs]);

  // 弹窗打开时补拉缺少缩略图的原图，避免缩略图条出现空白框
  useEffect(() => {
    if (!activeItem) return;
    const missing = activeItem.media.filter(
      (m) => !m.url && m.origRel && !lazyThumbs[m.origRel]
    );
    if (missing.length === 0) return;
    let cancelled = false;
    for (const m of missing) {
      const rel = m.origRel!;
      void resolveMediaUrl(rootDir, "portrait_library", rel, sidecarOnline, sidecarUrl)
        .then((url) => {
          if (!cancelled && url) {
            setLazyThumbs((prev) => (prev[rel] === url ? prev : { ...prev, [rel]: url }));
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [activeItem, rootDir, sidecarOnline, sidecarUrl, lazyThumbs]);

  const filteredItems = items.filter((item) => {
    if (sourceFilter !== "all" && item.source !== sourceFilter) return false;
    if (activeFolder !== "全部" && item.folder_name !== activeFolder) return false;
    if (query.trim() && !linkDetected) {
      const q = query.trim().toLowerCase();
      return (
        item.char_name.toLowerCase().includes(q) ||
        item.folder_name.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleQueryAction = async () => {
    const q = query.trim();
    if (!q || !linkDetected) return;
    if (!sidecarOnline) {
      setCollectHint("检测到 Bangumi / 番薯链接，请先在「总览」启动侧车网关 (:7881) 后再采集。");
      return;
    }
    setCollecting(true);
    setCollectHint("正在解析作品/角色链接...");
    try {
      const base = sidecarUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/library/bangumi/inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query_or_url: q }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => `HTTP ${res.status}`);
        let detail = errText;
        try {
          const parsed = JSON.parse(errText);
          if (parsed?.detail) detail = String(parsed.detail);
        } catch {
          // ignore
        }
        throw new Error(detail);
      }
      const info = await res.json();
      const targetFolder = info?.folder_name || info?.suggested_folder || info?.subject_name || "Bangumi采集";
      const chars = Array.isArray(info?.items)
        ? info.items
        : Array.isArray(info?.characters)
        ? info.characters
        : [];
      if (chars.length === 0) {
        setCollectHint("已解析链接，但未找到可采集的角色条目");
        return;
      }
      const importRes = await fetch(`${base}/library/bangumi/import_start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folder_name: targetFolder,
          items: chars,
          auto_matting: true,
          normalize_3_4: true,
        }),
      });
      if (!importRes.ok) {
        const errText = await importRes.text().catch(() => `HTTP ${importRes.status}`);
        let detail = errText;
        try {
          const parsed = JSON.parse(errText);
          if (parsed?.detail) detail = String(parsed.detail);
        } catch {
          // ignore
        }
        throw new Error(detail);
      }
      setCollectHint(`已提交采集任务（${chars.length} 个角色 → ${targetFolder}），正在后台抓取...`);
      onAppendLog("tts", "info", `[图坊] 开始采集 ${targetFolder}（${chars.length} 个角色）`);

      // 轮询任务状态
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => window.setTimeout(r, 1500));
        const stRes = await fetch(`${base}/library/bangumi/status`).catch(() => null);
        if (!stRes || !stRes.ok) continue;
        const rawSt = await stRes.json();
        const st = rawSt?.job || rawSt;
        if (!st?.running) {
          setCollectHint(
            st?.error ? `采集结束（提示：${st.error}）` : `采集完成，已刷新图坊`
          );
          await onRefresh();
          break;
        }
        setCollectHint(
          `采集中 ${st.done ?? 0}/${st.total ?? chars.length}：${st.current_char || st.current || ""}`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCollectHint(`采集失败：${msg}`);
    } finally {
      setCollecting(false);
    }
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    try {
      if (sidecarOnline) {
        const res = await fetch(`${sidecarUrl.replace(/\/+$/, "")}/library/folders`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folder_name: clean }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("create_local_gallery_folder", {
          rootDir,
          folderName: clean,
        });
      }
      await onRefresh();
      setActiveFolder(clean);
      setNewFolderName("");
      setNewFolderOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCollectHint(`新建分类失败：${msg}`);
    }
  };

  const handleUploadLocal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    setPlusOpen(false);
    if (!file) return;
    if (!sidecarOnline) {
      setCollectHint("上传并自动 3:4 标准化/抠图需先在「总览」启动侧车网关 (:7881)。");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      const baseName = file.name.replace(/\.[^.]+$/, "") || "未命名角色";
      const folder = activeFolder === "全部" ? "自定义" : activeFolder;
      try {
        setCollectHint(`正在上传并标准化「${baseName}」...`);
        const res = await fetch(`${sidecarUrl.replace(/\/+$/, "")}/library/items/save`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            folder_name: folder,
            char_name: baseName,
            image_b64: dataUrl,
            normalize_3_4: true,
            auto_matting: true,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const saved = await res.json();
        setCollectHint(`已保存至「${folder} / ${baseName}」`);
        await onRefresh();
        if (saved?.char_key) {
          setSelectedRef({ folder: saved.folder_name || folder, key: saved.char_key });
          setSelectedMediaId(saved.stand_id || null);
          setPreviewKind("original");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setCollectHint(`上传失败：${msg}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const openDetail = (item: GalleryCharacter) => {
    setSelectedRef({ folder: item.folder_name, key: item.char_key });
    const coverMatch = item.cover_source_rel
      ? item.media.find((m) => m.origRel === item.cover_source_rel)
      : undefined;
    setSelectedMediaId(coverMatch?.id || item.media[0]?.id || null);
    setPreviewKind("original");
    setEditingName(false);
    setConfirmDelete(false);
    setNameDraft(item.char_name);
    setModalNotice("");
  };

  const showNotice = (msg: string) => {
    setModalNotice(msg);
    window.setTimeout(() => setModalNotice(""), 2600);
  };

  const handleRename = async () => {
    if (!activeItem) return;
    const clean = nameDraft.trim();
    if (!clean) {
      setEditingName(false);
      return;
    }
    try {
      if (sidecarOnline) {
        const res = await fetch(`${sidecarUrl.replace(/\/+$/, "")}/library/items/rename`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            folder_name: activeItem.folder_name,
            char_key: activeItem.char_key,
            new_name: clean,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("rename_local_gallery_item", {
          rootDir,
          folderName: activeItem.folder_name,
          charKey: activeItem.char_key,
          newName: clean,
        });
      }
      setEditingName(false);
      showNotice("已更新角色名称");
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(`重命名失败：${msg}`);
    }
  };

  const handleActivateStand = async () => {
    if (!activeItem || !activeMedia || activeMedia.kind !== "stand") return;
    setBusyAction(true);
    try {
      if (sidecarOnline) {
        const res = await fetch(
          `${sidecarUrl.replace(/\/+$/, "")}/library/items/activate-stand`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              folder_name: activeItem.folder_name,
              char_key: activeItem.char_key,
              stand_id: activeMedia.id,
            }),
          }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("set_local_gallery_active_stand", {
          rootDir,
          folderName: activeItem.folder_name,
          charKey: activeItem.char_key,
          standId: activeMedia.id,
        });
      }
      showNotice("已设为主立绘");
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(`操作失败：${msg}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSetCover = async () => {
    if (!activeItem || !activeMedia?.origRel) return;
    setBusyAction(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_local_gallery_cover", {
        rootDir,
        folderName: activeItem.folder_name,
        charKey: activeItem.char_key,
        sourceRel: activeMedia.origRel,
      });
      showNotice("已设为图库封面");
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(`更新封面失败：${msg}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSetFromAlbum = async (role: "stand" | "promo") => {
    if (!activeItem || !activeMedia || activeMedia.kind !== "album") return;
    if (!sidecarOnline) {
      showNotice("相册转 3:4 白底/抠图需先在「总览」启动侧车网关 (:7881)");
      return;
    }
    setBusyAction(true);
    try {
      const res = await fetch(
        `${sidecarUrl.replace(/\/+$/, "")}/library/items/set-from-album`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            folder_name: activeItem.folder_name,
            char_key: activeItem.char_key,
            album_id: activeMedia.id,
            role,
            normalize_3_4: true,
            auto_matting: true,
          }),
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      showNotice(
        role === "promo" ? "已设为宣传封面" : "已转为 3:4 白底立绘并尝试抠图"
      );
      await onRefresh();
      if (role === "stand" && data?.stand_id) {
        setSelectedMediaId(data.stand_id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(`操作失败：${msg}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmDeleteItem = async () => {
    if (!activeItem) return;
    setConfirmDelete(false);
    try {
      if (sidecarOnline) {
        const res = await fetch(
          `${sidecarUrl.replace(/\/+$/, "")}/library/items/${encodeURIComponent(
            activeItem.folder_name
          )}/${encodeURIComponent(activeItem.char_key)}`,
          { method: "DELETE" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("delete_local_gallery_item", {
          rootDir,
          folderName: activeItem.folder_name,
          charKey: activeItem.char_key,
          standId: null,
        });
      }
      setSelectedRef(null);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(`删除失败：${msg}`);
    }
  };

  const updateChassisList = (nextTags: string[]) => {
    if (!activeItem) return;
    const key = `${activeItem.folder_name}/${activeItem.char_key}`;
    setLocalChassisOverride((prev) => ({ ...prev, [key]: nextTags }));
    saveChassisTags(activeItem.folder_name, activeItem.char_key, nextTags);
  };

  const toggleChassisTag = (tag: string) => {
    const next = activeChassisTags.includes(tag)
      ? activeChassisTags.filter((t) => t !== tag)
      : [...activeChassisTags, tag];
    updateChassisList(next);
  };

  const addCustomChassis = () => {
    const clean = customChassisInput.trim();
    if (!clean) return;
    if (!activeChassisTags.includes(clean)) {
      updateChassisList([...activeChassisTags, clean]);
    }
    setCustomChassisInput("");
  };

  const isCurrentCover = Boolean(
    activeItem?.cover_source_rel &&
      activeMedia?.origRel &&
      activeItem.cover_source_rel === activeMedia.origRel
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
            图坊
          </h1>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono text-[10px]",
              sidecarOnline
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                : "bg-white/[0.04] border-white/[0.07] text-zinc-400"
            )}
          >
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                sidecarOnline ? "bg-emerald-400" : "bg-zinc-500"
              )}
            />
            {sidecarOnline ? "实时 :7881" : "本地直读"}
          </span>
          <span className="font-mono text-[11px] text-zinc-500">
            {items.length} 角色
          </span>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          title="重新扫描立绘库"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#141417] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          刷新
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[12px] text-rose-300">
          {error}
        </div>
      )}

      {/* 顶部搜索与番薯采集栏 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[220px] flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#141417] border border-white/[0.08] focus-within:border-white/25 transition-colors">
          <Search className="w-4 h-4 text-zinc-500 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleQueryAction();
            }}
            placeholder="粘贴 Bangumi/番薯 链接采集，或搜索本地角色名..."
            className="flex-1 bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {linkDetected && (
          <button
            type="button"
            disabled={collecting}
            onClick={() => void handleQueryAction()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium disabled:opacity-60 shrink-0"
          >
            {collecting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Link2 className="w-3.5 h-3.5" />
            )}
            开始采集
          </button>
        )}

        {/* 来源筛选 */}
        <div className="flex items-center bg-[#141417] p-0.5 rounded-lg border border-white/[0.07] text-[12px]">
          {(
            [
              ["all", "全部"],
              ["bangumi", "番薯"],
              ["personal", "个人"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSourceFilter(id)}
              className={cn(
                "px-2.5 py-1 rounded-md transition-colors",
                sourceFilter === id
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 密度切换：宽松(3列) / 正常(4列) / 紧密(5列) */}
        <div className="flex items-center bg-[#141417] p-0.5 rounded-lg border border-white/[0.07] text-[12px]">
          {GALLERY_DENSITY_OPTIONS.map((opt) => (
            <button
              key={opt.cols}
              type="button"
              title={`${opt.label}（${opt.cols}列）`}
              onClick={() => handleColsChange(opt.cols)}
              className={cn(
                "px-2.5 py-1 rounded-md transition-colors",
                cols === opt.cols
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* 添加按钮 */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setPlusOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
          {plusOpen && (
            <div className="absolute right-0 mt-1.5 w-40 rounded-lg bg-[#141417] border border-white/[0.1] p-1 shadow-xl z-20 space-y-0.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[12px] text-zinc-200 hover:bg-white/[0.07]"
              >
                <Upload className="w-3.5 h-3.5 text-zinc-400" />
                上传立绘
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlusOpen(false);
                  setNewFolderOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[12px] text-zinc-200 hover:bg-white/[0.07]"
              >
                <FolderPlus className="w-3.5 h-3.5 text-zinc-400" />
                新建分类
              </button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleUploadLocal(e)}
          />
        </div>
      </div>

      {collectHint && (
        <div className="px-3 py-2 rounded-lg bg-[#141417] border border-white/[0.08] text-[12px] text-zinc-300 flex items-center justify-between gap-2">
          <span>{collectHint}</span>
          <button
            type="button"
            onClick={() => setCollectHint("")}
            className="text-zinc-500 hover:text-zinc-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 新建分类内联输入条 */}
      {newFolderOpen && (
        <div className="flex items-center gap-2 p-2.5 rounded-lg bg-[#141417] border border-white/[0.09]">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleCreateFolder();
            }}
            placeholder="输入新分类名称（如：原创角色、兽人专场）"
            className="flex-1 px-2.5 py-1 rounded bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 focus:outline-none focus:border-white/25"
            autoFocus
          />
          <button
            type="button"
            onClick={() => void handleCreateFolder()}
            className="px-3 py-1 rounded bg-zinc-50 text-zinc-950 text-[12px] font-medium"
          >
            创建
          </button>
          <button
            type="button"
            onClick={() => setNewFolderOpen(false)}
            className="px-2 py-1 text-[12px] text-zinc-400 hover:text-zinc-200"
          >
            取消
          </button>
        </div>
      )}

      {/* 分类文件夹胶囊栏 */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setActiveFolder("全部")}
          className={cn(
            "px-3 py-1 rounded-full text-[12px] shrink-0 transition-colors border",
            activeFolder === "全部"
              ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
              : "bg-[#141417] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:border-white/[0.15]"
          )}
        >
          全部 <span className="font-mono opacity-65">{items.length}</span>
        </button>
        {folders.map((f) => (
          <button
            key={f.name}
            type="button"
            onClick={() => setActiveFolder(f.name)}
            className={cn(
              "px-3 py-1 rounded-full text-[12px] shrink-0 transition-colors border",
              activeFolder === f.name
                ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                : "bg-[#141417] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:border-white/[0.15]"
            )}
          >
            {f.name} <span className="font-mono opacity-65">{f.count}</span>
          </button>
        ))}
      </div>

      {/* 角色立绘瀑布流 */}
      {filteredItems.length === 0 ? (
        <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] py-16 flex flex-col items-center justify-center text-center">
          <ImageIcon className="w-8 h-8 text-zinc-600 mb-3" />
          <div className="text-[13px] text-zinc-300">
            {loading ? "正在扫描本地立绘库..." : "当前分类暂无角色立绘"}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            请确认根目录指向 E:\C\MoonVoice，或通过右上角「添加 → 上传立绘」新增
          </div>
        </div>
      ) : (
        <div
          style={{
            columnCount: cols,
            columnGap: cols === 5 ? "10px" : cols === 4 ? "12px" : "14px",
          }}
          className="block"
        >
          {filteredItems.map((item) => {
            const cTags =
              localChassisOverride[`${item.folder_name}/${item.char_key}`] ??
              item.chassisTags;
            // 宽松(3列)最多 5 张带边缘渐隐，正常(4列)最多 3 张，紧密(5列)保持纯图干净
            const maxThumbs = cols === 3 ? 5 : cols === 4 ? 3 : 0;
            const uniqueThumbUrls =
              maxThumbs > 0
                ? Array.from(
                    new Set(item.media.map((m) => m.url).filter(Boolean))
                  ).slice(0, maxThumbs)
                : [];
            const hasEdgeFade = cols === 3 && uniqueThumbUrls.length === 5;
            const footerAvatar = item.avatar_url || item.cover_url;

            return (
              <button
                key={`${item.folder_name}/${item.char_key}`}
                type="button"
                onClick={() => openDetail(item)}
                className={cn(
                  "group block w-full break-inside-avoid text-left rounded-xl bg-[#141417] border border-white/[0.07] hover:border-white/[0.2] overflow-hidden transition-all",
                  cols === 5 ? "mb-2.5" : cols === 4 ? "mb-3" : "mb-3.5"
                )}
              >
                <div className="w-full bg-[#0D0D0F] relative overflow-hidden">
                  {item.cover_url ? (
                    <img
                      src={item.cover_url}
                      alt={item.char_name}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-auto block group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  ) : (
                    <div className="h-40 flex flex-col items-center justify-center gap-1.5 text-zinc-600">
                      <ImageIcon className="w-7 h-7" />
                      <span className="font-mono text-[10px]">NO COVER</span>
                    </div>
                  )}
                  {activeFolder === "全部" && item.folder_name && (
                    <span
                      data-keep-dark="true"
                      className="absolute top-2 left-2 max-w-[78%] truncate px-1.5 py-0.5 rounded bg-[#09090B]/75 backdrop-blur-sm border border-white/[0.12] text-[10px] text-zinc-200 z-10"
                    >
                      {item.folder_name}
                    </span>
                  )}
                  {uniqueThumbUrls.length > 1 && (
                    <div
                      className={cn(
                        "absolute inset-x-2 bottom-2.5 flex items-center justify-center gap-1 pointer-events-none z-10",
                        hasEdgeFade &&
                          "[mask-image:linear-gradient(to_right,transparent_0%,#000_16%,#000_84%,transparent_100%)]"
                      )}
                    >
                      {uniqueThumbUrls.map((u, idx) => (
                        <img
                          key={`${item.char_key}-mini-${idx}`}
                          src={u}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="w-[22px] h-[22px] rounded-[5px] object-cover object-top border border-white/50 shadow-[0_2px_6px_rgba(0,0,0,0.45)] opacity-85"
                        />
                      ))}
                    </div>
                  )}
                </div>
                <div
                  className={cn(
                    "flex items-center justify-between gap-1.5",
                    cols === 5 ? "px-2 py-1.5" : "px-2.5 py-2"
                  )}
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    {footerAvatar && (
                      <span className="w-[18px] h-[18px] rounded-full overflow-hidden shrink-0 bg-[#0D0D0F] border border-white/[0.08]">
                        <img
                          src={footerAvatar}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover object-top [mask-image:linear-gradient(to_bottom,#000_0%,#000_65%,transparent_100%)]"
                        />
                      </span>
                    )}
                    <span
                      title={`${item.char_name} · ${item.folder_name}`}
                      className="text-[12px] font-medium text-zinc-100 truncate"
                    >
                      {item.char_name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {cTags.length > 0 && (
                      <span className="px-1 py-0.5 rounded bg-white/[0.06] font-mono text-[9px] text-zinc-400">
                        底盘{cTags.length}
                      </span>
                    )}
                    {cols <= 4 && (
                      <span
                        className="text-[11px] tracking-widest text-zinc-500 leading-none"
                        aria-hidden="true"
                      >
                        •••
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* 角色详情弹窗 */}
      {activeItem && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setSelectedRef(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[86vh] rounded-xl bg-[#141417] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 头部 */}
            <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {editingName ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleRename();
                      }}
                      className="px-2 py-1 rounded bg-[#09090B] border border-white/[0.15] text-[13px] text-zinc-100 focus:outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => void handleRename()}
                      className="p-1 rounded bg-zinc-100 text-zinc-950"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <h2 className="text-[15px] font-semibold text-zinc-50 truncate">
                      {activeItem.char_name}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setNameDraft(activeItem.char_name);
                        setEditingName(true);
                      }}
                      title="修改角色名"
                      className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[11px] text-zinc-400">
                  {activeItem.folder_name}
                </span>
                {Object.keys(activeItem.bound_cards || {}).length > 0 && (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-[11px] text-emerald-400 font-mono">
                    已绑定 {Object.values(activeItem.bound_cards).join(" / ")}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedRef(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 内容双栏 */}
            <div className="flex-1 overflow-y-auto p-5 grid grid-cols-12 gap-5">
              {/* 左图与多图条 */}
              <div className="col-span-12 md:col-span-5 space-y-3">
                <div className="aspect-[3/4] rounded-lg bg-[#09090B] border border-white/[0.07] overflow-hidden flex items-center justify-center relative">
                  {fullPreviewUrl ? (
                    <img
                      src={fullPreviewUrl}
                      alt={activeItem.char_name}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="text-zinc-600 text-[12px]">暂无预览图</div>
                  )}
                  {loadingFull && (
                    <span
                      data-keep-dark="true"
                      className="absolute top-2 right-2 p-1 rounded bg-[#09090B]/70 text-zinc-200"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    </span>
                  )}
                </div>

                {/* 原图 / 透明抠图 切换 */}
                {activeMedia?.kind === "stand" && activeMedia.cutoutRel && (
                  <div className="flex items-center bg-[#09090B] p-0.5 rounded-md border border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => setPreviewKind("original")}
                      className={cn(
                        "flex-1 py-1 rounded text-[11px] transition-colors",
                        previewKind === "original"
                          ? "bg-white/[0.12] text-zinc-50"
                          : "text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      原图
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewKind("cutout")}
                      className={cn(
                        "flex-1 py-1 rounded text-[11px] transition-colors",
                        previewKind === "cutout"
                          ? "bg-white/[0.12] text-zinc-50"
                          : "text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      透明抠图
                    </button>
                  </div>
                )}

                {activeItem.media.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {activeItem.media.map((m) => {
                      const thumbSrc =
                        m.url || (m.origRel ? lazyThumbs[m.origRel] || "" : "");
                      const isCover = Boolean(
                        activeItem.cover_source_rel &&
                          m.origRel &&
                          activeItem.cover_source_rel === m.origRel
                      );
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelectedMediaId(m.id);
                            setPreviewKind("original");
                          }}
                          className={cn(
                            "w-12 h-16 rounded-md overflow-hidden border shrink-0 relative bg-[#09090B] transition-all",
                            activeMedia?.id === m.id
                              ? "border-zinc-100 ring-1 ring-white/25 opacity-100"
                              : "border-white/[0.08] opacity-75 hover:opacity-100"
                          )}
                        >
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt=""
                              className="w-full h-full object-cover object-top"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-zinc-600">
                              <Loader2 className="w-3 h-3 animate-spin" />
                            </div>
                          )}
                          {isCover && (
                            <span
                              data-keep-dark="true"
                              className="absolute top-0.5 left-0.5 px-1 rounded bg-emerald-950/80 border border-emerald-400/30 text-[8px] leading-tight text-emerald-300"
                            >
                              封面
                            </span>
                          )}
                          <span
                            data-keep-dark="true"
                            className="absolute bottom-0 inset-x-0 bg-black/70 text-[9px] text-center text-zinc-200"
                          >
                            {m.kind === "stand" ? (m.active ? "主立绘" : "立绘") : "相册"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 右操作与角色底盘语料库 */}
              <div className="col-span-12 md:col-span-7 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  {activeMedia?.kind === "album" ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSetFromAlbum("stand")}
                        className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-50"
                      >
                        设为白底立绘 (3:4+抠图)
                      </button>
                      <button
                        type="button"
                        disabled={busyAction || isCurrentCover}
                        onClick={() => void handleSetCover()}
                        className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-45"
                      >
                        {isCurrentCover ? "当前为图库封面" : "设为图库封面"}
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busyAction || Boolean(activeMedia?.active)}
                        onClick={() => void handleActivateStand()}
                        className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-45"
                      >
                        {activeMedia?.active ? "当前为主立绘" : "设为主立绘"}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction || isCurrentCover || !activeMedia?.origRel}
                        onClick={() => void handleSetCover()}
                        className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-45"
                      >
                        {isCurrentCover ? "当前为图库封面" : "设为图库封面"}
                      </button>
                    </div>
                  )}

                  {modalNotice && (
                    <div className="px-3 py-1.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300">
                      {modalNotice}
                    </div>
                  )}

                  {/* 角色底盘语料库 */}
                  <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.07] p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-zinc-200">
                        角色底盘语料库
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        已选 {activeChassisTags.length} 词
                      </span>
                    </div>

                    {activeChassisTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {activeChassisTags.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => toggleChassisTag(t)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-100 text-zinc-950 text-[11px]"
                          >
                            {t}
                            <X className="w-2.5 h-2.5" />
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2.5 max-h-44 overflow-y-auto pr-1">
                      {CHASSIS_CORPUS_GROUPS.map((g) => (
                        <div key={g.id} className="space-y-1">
                          <div className="text-[10px] text-zinc-500">{g.label}</div>
                          <div className="flex flex-wrap gap-1">
                            {g.tags.map((tag) => {
                              const on = activeChassisTags.includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => toggleChassisTag(tag)}
                                  className={cn(
                                    "px-2 py-0.5 rounded text-[11px] border transition-colors",
                                    on
                                      ? "bg-white/[0.15] border-white/[0.3] text-zinc-50"
                                      : "bg-transparent border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                                  )}
                                >
                                  {tag}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      <input
                        type="text"
                        value={customChassisInput}
                        onChange={(e) => setCustomChassisInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") addCustomChassis();
                        }}
                        placeholder="添加自定义底盘词..."
                        className="flex-1 px-2.5 py-1 rounded bg-[#141417] border border-white/[0.08] text-[11px] text-zinc-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addCustomChassis}
                        className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-200"
                      >
                        + 添加
                      </button>
                    </div>
                  </div>
                </div>

                {/* 底部主操作 */}
                <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
                  {confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteItem()}
                        className="px-3 py-1.5 rounded-lg bg-rose-500 text-white text-[12px] font-medium"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] text-zinc-300 text-[12px]"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 text-[12px] text-zinc-400 hover:text-rose-400 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      移除角色
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const sendRel =
                        previewKind === "cutout" && activeMedia?.cutoutRel
                          ? activeMedia.cutoutRel
                          : activeMedia?.origRel || "";
                      onSendToStudio({
                        imageUrl: fullPreviewUrl || activeMedia?.url || activeItem.cover_url,
                        origRel: sendRel || undefined,
                        charName: activeItem.char_name,
                        folderName: activeItem.folder_name,
                        chassisTags: activeChassisTags,
                      });
                      setSelectedRef(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    生图台二改
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
