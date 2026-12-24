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
  ExternalLink,
  Square,
  FolderSync,
  ChevronDown,
  ChevronUp,
  Pin,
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

type BgmSubjectOption = {
  folder_name: string;
  label: string;
};

type BgmSearchSubject = {
  id: number | string;
  name: string;
  name_cn?: string;
  image_url?: string;
};

type BgmInspectCharItem = {
  char_id?: number | string | null;
  char_name: string;
  role_name?: string;
  image_url?: string;
  album_urls?: string[];
  already_in_folder?: string;
  already_char_key?: string;
  already_in_scattered?: boolean;
  already_folder_count?: number;
};

type BgmInspectResponse = {
  ok?: boolean;
  mode: "subject" | "character" | "search";
  subject_id?: string | number;
  subject_name?: string;
  folder_name?: string;
  subject_options?: BgmSubjectOption[];
  items?: BgmInspectCharItem[];
  subjects?: BgmSearchSubject[];
};

type BgmJobStatus = {
  running: boolean;
  cancelled?: boolean;
  folder_name?: string;
  total: number;
  done: number;
  saved?: number;
  current_char?: string;
  error?: string;
};

type ScatteredHintItem = {
  char_key: string;
  char_name: string;
  from_folder: string;
  from_folder_count?: number;
  image_url?: string;
};

const isBgmLink = (v: string) =>
  /(?:https?:\/\/|bangumi\.tv|bgm\.tv|chii\.in|\/subject\/|\/character\/)/i.test(
    v.trim()
  );

type GalleryDensityCols = 3 | 4 | 5;

const GALLERY_COLS_STORAGE_KEY = "moondock.gallery.cols.v2";
const GALLERY_PINNED_FOLDERS_KEY = "moondock.gallery.pinnedFolders.v1";

function loadPinnedFolders(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(GALLERY_PINNED_FOLDERS_KEY) || "[]");
    if (Array.isArray(raw)) {
      return raw.filter((x): x is string => typeof x === "string" && x.length > 0);
    }
  } catch {
    // ignore
  }
  return [];
}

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
  const [pinnedFolders, setPinnedFolders] = useState<string[]>(() => loadPinnedFolders());
  const [folderDrawerOpen, setFolderDrawerOpen] = useState(false);
  const [folderDrawerQuery, setFolderDrawerQuery] = useState("");
  const folderStripRef = useRef<HTMLDivElement | null>(null);

  const togglePinFolder = (folderName: string) => {
    setPinnedFolders((prev) => {
      const next = prev.includes(folderName)
        ? prev.filter((x) => x !== folderName)
        : [folderName, ...prev];
      try {
        localStorage.setItem(GALLERY_PINNED_FOLDERS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const sortedFolders = [...folders].sort((a, b) => {
    const ia = pinnedFolders.indexOf(a.name);
    const ib = pinnedFolders.indexOf(b.name);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return 0;
  });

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
  const [inspecting, setInspecting] = useState(false);
  const [bgmInspectData, setBgmInspectData] = useState<BgmInspectResponse | null>(null);
  const [bgmSelectedIndices, setBgmSelectedIndices] = useState<number[]>([]);
  const [bgmFolderSelect, setBgmFolderSelect] = useState<string>("");
  const [bgmCustomFolder, setBgmCustomFolder] = useState<string>("");
  const [bgmSubmitting, setBgmSubmitting] = useState(false);
  const [bgmJob, setBgmJob] = useState<BgmJobStatus | null>(null);
  const [bgmCancelling, setBgmCancelling] = useState(false);
  const [scatteredItems, setScatteredItems] = useState<ScatteredHintItem[]>([]);
  const [scatteredExpanded, setScatteredExpanded] = useState(false);
  const [consolidating, setConsolidating] = useState(false);
  const bgmWasRunningRef = useRef(false);
  const bgmLastJobFolderRef = useRef("");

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

  const fetchScatteredForFolder = async (folderName: string) => {
    if (!sidecarOnline || !folderName || folderName === "全部") {
      setScatteredItems([]);
      setScatteredExpanded(false);
      return;
    }
    try {
      const base = sidecarUrl.replace(/\/+$/, "");
      const res = await fetch(
        `${base}/library/bangumi/scattered?folder=${encodeURIComponent(folderName)}`
      );
      if (!res.ok) {
        setScatteredItems([]);
        return;
      }
      const data = await res.json();
      const list = Array.isArray(data?.items) ? (data.items as ScatteredHintItem[]) : [];
      setScatteredItems(list);
      if (list.length === 0) setScatteredExpanded(false);
    } catch {
      setScatteredItems([]);
    }
  };

  useEffect(() => {
    void fetchScatteredForFolder(activeFolder);
  }, [activeFolder, sidecarOnline, sidecarUrl, items.length]);

  // 持续同步侧车后台采集任务状态（切页/跨端发起自动恢复，无 90 秒上限）
  useEffect(() => {
    if (!sidecarOnline) return;
    let alive = true;
    let timer: number | null = null;

    const pollOnce = async () => {
      try {
        const base = sidecarUrl.replace(/\/+$/, "");
        const stRes = await fetch(`${base}/library/bangumi/status`).catch(() => null);
        if (!alive || !stRes || !stRes.ok) return;
        const rawSt = await stRes.json();
        const st: BgmJobStatus | null = rawSt?.job || rawSt || null;
        if (!st) return;

        if (st.running) {
          bgmWasRunningRef.current = true;
          if (st.folder_name) bgmLastJobFolderRef.current = st.folder_name;
          setBgmJob(st);
          timer = window.setTimeout(() => void pollOnce(), 1200);
        } else {
          setBgmJob(null);
          setBgmCancelling(false);
          if (bgmWasRunningRef.current) {
            bgmWasRunningRef.current = false;
            const targetF = st.folder_name || bgmLastJobFolderRef.current;
            setCollectHint(
              st.cancelled
                ? `已终止采集，已完成的角色已保留（${st.saved ?? st.done ?? 0} 位）`
                : st.error
                ? `采集结束（提示：${st.error}）`
                : `采集完成，已刷新图坊`
            );
            await onRefresh();
            if (targetF) {
              setActiveFolder(targetF);
              void fetchScatteredForFolder(targetF);
            }
          }
        }
      } catch {
        // ignore transient poll error
      }
    };

    void pollOnce();
    return () => {
      alive = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [sidecarOnline, sidecarUrl, bgmJob?.running]);

  const handleOpenBangumiSite = async () => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl("https://bangumi.tv");
    } catch {
      window.open("https://bangumi.tv", "_blank", "noopener,noreferrer");
    }
  };

  const handleQueryAction = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (!overrideQuery && !linkDetected) return;
    if (!sidecarOnline) {
      setCollectHint("检测到 Bangumi / 番薯链接，请先在「总览」启动侧车网关 (:7881) 后再解析。");
      return;
    }
    setInspecting(true);
    setCollectHint("");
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
      const info: BgmInspectResponse = await res.json();
      setBgmInspectData(info);
      if (info.mode !== "search") {
        const list = Array.isArray(info.items) ? info.items : [];
        const defFolder = info.folder_name || "番薯采集";
        setBgmFolderSelect(defFolder);
        setBgmCustomFolder(defFolder);
        // 已下载的角色不可勾选，仅默认勾选未下载角色
        const initSelected: number[] = [];
        list.forEach((it, idx) => {
          if (!it.already_in_folder) initSelected.push(idx);
        });
        setBgmSelectedIndices(initSelected);
        if (list.length === 0) {
          setCollectHint("已解析链接，但未找到可采集的角色条目");
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCollectHint(`解析失败：${msg}`);
    } finally {
      setInspecting(false);
    }
  };

  const resolvedBgmTargetFolder =
    (bgmFolderSelect === "__custom__" ? bgmCustomFolder : bgmFolderSelect).trim() ||
    bgmInspectData?.folder_name ||
    "番薯采集";

  const handleStartBgmImport = async () => {
    if (!bgmInspectData || bgmInspectData.mode === "search") return;
    const list = Array.isArray(bgmInspectData.items) ? bgmInspectData.items : [];
    const picked = bgmSelectedIndices
      .map((i) => list[i])
      .filter((it): it is BgmInspectCharItem => Boolean(it && !it.already_in_folder));
    if (picked.length === 0) return;

    const targetFolder = resolvedBgmTargetFolder;
    const scatteredForTarget = list
      .filter(
        (it) =>
          it.already_in_folder &&
          it.already_in_folder !== targetFolder &&
          it.already_in_scattered &&
          it.already_char_key
      )
      .map((it) => ({
        char_key: it.already_char_key!,
        char_name: it.char_name,
        from_folder: it.already_in_folder!,
        image_url: it.image_url || "",
      }));

    setBgmSubmitting(true);
    setCollectHint("");
    try {
      const base = sidecarUrl.replace(/\/+$/, "");
      const importRes = await fetch(`${base}/library/bangumi/import_start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folder_name: targetFolder,
          items: picked,
          scattered_candidates: scatteredForTarget,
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
      const startData = await importRes.json();
      const job: BgmJobStatus = startData?.job || {
        running: true,
        folder_name: targetFolder,
        total: picked.length,
        done: 0,
        current_char: "",
      };
      bgmWasRunningRef.current = true;
      bgmLastJobFolderRef.current = job.folder_name || targetFolder;
      setBgmJob(job);
      setBgmInspectData(null);
      setActiveFolder(job.folder_name || targetFolder);
      onAppendLog("tts", "info", `[图坊] 开始采集「${targetFolder}」（${picked.length} 个角色）`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCollectHint(`启动采集失败：${msg}`);
    } finally {
      setBgmSubmitting(false);
    }
  };

  const handleCancelBgmJob = async () => {
    if (!sidecarOnline || bgmCancelling) return;
    setBgmCancelling(true);
    try {
      const base = sidecarUrl.replace(/\/+$/, "");
      await fetch(`${base}/library/bangumi/cancel`, { method: "POST" });
      onAppendLog("tts", "info", "[图坊] 已请求终止 Bangumi 采集，已完成的角色会保留");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCollectHint(`终止采集失败：${msg}`);
      setBgmCancelling(false);
    }
  };

  const handleConsolidateScattered = async (targetFolder: string, list: ScatteredHintItem[]) => {
    if (!sidecarOnline || !targetFolder || list.length === 0 || consolidating) return;
    setConsolidating(true);
    try {
      const base = sidecarUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/library/bangumi/consolidate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_folder: targetFolder,
          items: list.map((x) => ({ from_folder: x.from_folder, char_key: x.char_key })),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const moved = Number(data?.moved ?? list.length);
      const cleaned = Array.isArray(data?.cleaned_folders) ? data.cleaned_folders : [];
      setScatteredItems([]);
      setScatteredExpanded(false);
      await onRefresh();
      setActiveFolder(targetFolder);
      setCollectHint(
        cleaned.length > 0
          ? `已将 ${moved} 位零散角色归拢到「${targetFolder}」，并清理空分类：${cleaned.join("、")}`
          : `已将 ${moved} 位零散角色归拢到「${targetFolder}」`
      );
      onAppendLog("tts", "info", `[图坊] 已归拢 ${moved} 位零散角色至「${targetFolder}」`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCollectHint(`整理失败：${msg}`);
    } finally {
      setConsolidating(false);
    }
  };

  const handleDismissScattered = async (folderName: string) => {
    setScatteredItems([]);
    setScatteredExpanded(false);
    if (!sidecarOnline || !folderName) return;
    try {
      const base = sidecarUrl.replace(/\/+$/, "");
      await fetch(`${base}/library/bangumi/dismiss_scattered`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_name: folderName }),
      });
    } catch {
      // ignore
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenBangumiSite()}
            title="前往 Bangumi 番组计划找作品或角色链接"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#141417] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-400 hover:text-zinc-200 transition-colors"
          >
            <ExternalLink className="w-3 h-3 opacity-75" />
            番薯
          </button>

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
            disabled={inspecting}
            onClick={() => void handleQueryAction()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium disabled:opacity-60 shrink-0"
          >
            {inspecting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Link2 className="w-3.5 h-3.5" />
            )}
            解析链接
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

      {/* Bangumi 解析预览与角色勾选面板 */}
      {bgmInspectData && (
        <div className="rounded-xl bg-[#141417] border border-white/[0.09] p-3.5 space-y-3">
          {bgmInspectData.mode === "search" ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-zinc-300 font-medium">
                  选择要解析的作品（共 {(bgmInspectData.subjects || []).length} 条）
                </span>
                <button
                  type="button"
                  onClick={() => setBgmInspectData(null)}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                {(bgmInspectData.subjects || []).map((sub) => (
                  <button
                    key={String(sub.id)}
                    type="button"
                    onClick={() => void handleQueryAction(`https://bangumi.tv/subject/${sub.id}`)}
                    className="flex items-center gap-2 p-2 rounded-lg bg-[#0D0D0F] hover:bg-white/[0.06] border border-white/[0.07] text-left transition-colors"
                  >
                    {sub.image_url ? (
                      <img
                        src={sub.image_url}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        alt=""
                        className="w-9 h-12 rounded object-cover shrink-0 bg-zinc-900"
                      />
                    ) : (
                      <div className="w-9 h-12 rounded bg-zinc-900 shrink-0" />
                    )}
                    <span className="text-[12px] text-zinc-200 line-clamp-2">
                      {sub.name_cn || sub.name}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            (() => {
              const inspectItems = bgmInspectData.items || [];
              const selectableIndices = inspectItems
                .map((it, i) => (!it.already_in_folder ? i : -1))
                .filter((i) => i >= 0);
              const selectedSet = new Set(bgmSelectedIndices);

              const optMap = new Map<string, string>();
              (bgmInspectData.subject_options || []).forEach((o) => {
                if (o.folder_name && !optMap.has(o.folder_name)) {
                  optMap.set(o.folder_name, o.label || o.folder_name);
                }
              });
              if (bgmInspectData.folder_name && !optMap.has(bgmInspectData.folder_name)) {
                optMap.set(bgmInspectData.folder_name, bgmInspectData.folder_name);
              }
              folders.forEach((f) => {
                if (f.name && !optMap.has(f.name)) {
                  optMap.set(f.name, f.name);
                }
              });

              const previewScattered: ScatteredHintItem[] = inspectItems
                .filter(
                  (it) =>
                    it.already_in_folder &&
                    it.already_in_folder !== resolvedBgmTargetFolder &&
                    it.already_in_scattered &&
                    it.already_char_key
                )
                .map((it) => ({
                  char_key: it.already_char_key!,
                  char_name: it.char_name,
                  from_folder: it.already_in_folder!,
                  from_folder_count: it.already_folder_count,
                  image_url: it.image_url || "",
                }));

              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-medium text-zinc-100">
                        共识别 {inspectItems.length} 位角色
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        可选 {selectableIndices.length} · 已选 {bgmSelectedIndices.length}
                      </span>
                      <button
                        type="button"
                        disabled={selectableIndices.length === 0}
                        onClick={() => setBgmSelectedIndices(selectableIndices)}
                        className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-300 disabled:opacity-40"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        disabled={bgmSelectedIndices.length === 0}
                        onClick={() => setBgmSelectedIndices([])}
                        className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-300 disabled:opacity-40"
                      >
                        取消全选
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-zinc-400">预分类</span>
                      <select
                        value={bgmFolderSelect}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBgmFolderSelect(val);
                          if (val === "__custom__") {
                            setBgmCustomFolder("");
                          } else {
                            setBgmCustomFolder(val);
                          }
                        }}
                        className="max-w-[200px] px-2 py-1 rounded-md bg-[#09090B] border border-white/[0.1] text-[12px] text-zinc-100 focus:outline-none focus:border-white/25"
                      >
                        {Array.from(optMap.entries()).map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                        <option value="__custom__">+ 自定义分类名...</option>
                      </select>

                      {bgmFolderSelect === "__custom__" && (
                        <input
                          type="text"
                          value={bgmCustomFolder}
                          onChange={(e) => setBgmCustomFolder(e.target.value)}
                          placeholder="输入新分类名"
                          autoFocus
                          className="w-36 px-2 py-1 rounded-md bg-[#09090B] border border-white/[0.12] text-[12px] text-zinc-100 focus:outline-none focus:border-white/30"
                        />
                      )}

                      {previewScattered.length > 0 && selectableIndices.length === 0 && (
                        <button
                          type="button"
                          disabled={consolidating}
                          onClick={() => {
                            void handleConsolidateScattered(resolvedBgmTargetFolder, previewScattered);
                            setBgmInspectData(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/35 text-amber-200 text-[12px] font-medium disabled:opacity-50"
                        >
                          <FolderSync className="w-3.5 h-3.5" />
                          整理 {previewScattered.length} 位零散角色
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={bgmSubmitting || bgmSelectedIndices.length === 0}
                        onClick={() => void handleStartBgmImport()}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium disabled:opacity-45"
                      >
                        {bgmSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        开始采集 ({bgmSelectedIndices.length})
                      </button>

                      <button
                        type="button"
                        onClick={() => setBgmInspectData(null)}
                        className="p-1 text-zinc-500 hover:text-zinc-200"
                        title="关闭预览"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {previewScattered.length > 0 && selectableIndices.length > 0 && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/[0.08] border border-amber-500/20 text-[11.5px] text-amber-200/90 flex items-center justify-between gap-2">
                      <span>
                        另检测到 {previewScattered.length} 位角色散落在零散分类中，采集完成后可在「{resolvedBgmTargetFolder}」分组内一键整理。
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 max-h-[260px] overflow-y-auto pr-1">
                    {inspectItems.map((it, idx) => {
                      const downloaded = Boolean(it.already_in_folder);
                      const inSame = downloaded && it.already_in_folder === resolvedBgmTargetFolder;
                      const checked = !downloaded && selectedSet.has(idx);
                      return (
                        <button
                          key={`${it.char_id ?? it.char_name}-${idx}`}
                          type="button"
                          disabled={downloaded}
                          onClick={() => {
                            if (downloaded) return;
                            setBgmSelectedIndices((prev) =>
                              prev.includes(idx)
                                ? prev.filter((x) => x !== idx)
                                : [...prev, idx]
                            );
                          }}
                          className={cn(
                            "flex items-center gap-2 p-1.5 rounded-lg border text-left transition-colors",
                            downloaded
                              ? "bg-[#0B0B0D] border-white/[0.04] opacity-50 cursor-not-allowed"
                              : checked
                              ? "bg-white/[0.07] border-zinc-400/50 cursor-pointer"
                              : "bg-[#0D0D0F] border-white/[0.06] hover:border-white/[0.15] cursor-pointer"
                          )}
                        >
                          <span
                            className={cn(
                              "w-4 h-4 rounded flex items-center justify-center shrink-0 border",
                              downloaded
                                ? "border-zinc-700 bg-zinc-800/70 text-zinc-500"
                                : checked
                                ? "border-zinc-100 bg-zinc-100 text-zinc-950"
                                : "border-zinc-600 bg-transparent"
                            )}
                          >
                            {(checked || downloaded) && <Check className="w-3 h-3" />}
                          </span>

                          {it.image_url ? (
                            <img
                              src={it.image_url}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              alt=""
                              className="w-8 h-10 rounded object-cover shrink-0 bg-zinc-900"
                            />
                          ) : (
                            <div className="w-8 h-10 rounded bg-zinc-900 shrink-0" />
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] text-zinc-100 truncate">
                              {it.char_name}
                            </div>
                            {downloaded ? (
                              <div className="text-[10px] text-zinc-400 truncate">
                                {inSame ? "已在本分类" : `已在「${it.already_in_folder}」`}
                              </div>
                            ) : it.role_name ? (
                              <div className="text-[10px] text-zinc-500 truncate">
                                {it.role_name}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              );
            })()
          )}
        </div>
      )}

      {/* 独立后台采集进度条与手动终止按钮 */}
      {bgmJob?.running && (
        <div className="rounded-xl bg-[#141417] border border-white/[0.09] px-3.5 py-2.5 flex items-center gap-3">
          <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="text-zinc-200 truncate">
                正在后台采集「{bgmJob.folder_name || "番薯采集"}」
                {bgmJob.current_char ? ` · ${bgmJob.current_char}` : ""}
              </span>
              <span className="font-mono text-[11px] text-zinc-400 shrink-0">
                {bgmJob.done}/{bgmJob.total}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
              <div
                className="h-full bg-emerald-400/85 transition-all duration-300"
                style={{
                  width: `${
                    bgmJob.total > 0
                      ? Math.min(100, Math.round((bgmJob.done / bgmJob.total) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
          <button
            type="button"
            disabled={bgmCancelling}
            onClick={() => void handleCancelBgmJob()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[12px] text-rose-300 disabled:opacity-50 shrink-0"
          >
            <Square className="w-3 h-3 fill-current" />
            {bgmCancelling ? "正在终止" : "终止采集"}
          </button>
        </div>
      )}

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

      {/* 分类文件夹胶囊栏 + 原地向下展开分类抽屉 */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div
            ref={folderStripRef}
            onWheel={(e) => {
              const el = folderStripRef.current;
              if (!el) return;
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                el.scrollLeft += e.deltaY;
                e.preventDefault();
              }
            }}
            className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto pb-1"
          >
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
            {sortedFolders.map((f) => {
              const isPinned = pinnedFolders.includes(f.name);
              return (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => setActiveFolder(f.name)}
                  className={cn(
                    "inline-flex items-center gap-1 px-3 py-1 rounded-full text-[12px] shrink-0 transition-colors border",
                    activeFolder === f.name
                      ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                      : "bg-[#141417] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:border-white/[0.15]"
                  )}
                >
                  {isPinned && <Pin className="w-3 h-3 opacity-75 shrink-0" />}
                  <span>{f.name}</span>
                  <span className="font-mono opacity-65">{f.count}</span>
                </button>
              );
            })}
          </div>

          {sortedFolders.length > 0 && (
            <button
              type="button"
              onClick={() => setFolderDrawerOpen((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[12px] shrink-0 transition-colors mb-1",
                folderDrawerOpen
                  ? "bg-white/[0.1] border-white/[0.18] text-zinc-100"
                  : "bg-[#141417] border-white/[0.08] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.15]"
              )}
            >
              <span>全部分类 ({sortedFolders.length})</span>
              {folderDrawerOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>

        {folderDrawerOpen && (
          <div className="rounded-xl bg-[#141417] border border-white/[0.09] p-3 space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#09090B] border border-white/[0.08] focus-within:border-white/25">
                <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <input
                  type="text"
                  value={folderDrawerQuery}
                  onChange={(e) => setFolderDrawerQuery(e.target.value)}
                  placeholder="快速筛选分类名..."
                  autoFocus
                  className="flex-1 bg-transparent text-[12px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
                {folderDrawerQuery && (
                  <button
                    type="button"
                    onClick={() => setFolderDrawerQuery("")}
                    className="text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setFolderDrawerOpen(false)}
                className="px-2 py-1 text-[12px] text-zinc-400 hover:text-zinc-200"
              >
                收起
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1.5 max-h-56 overflow-y-auto pr-1">
              {!folderDrawerQuery.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveFolder("全部");
                    setFolderDrawerOpen(false);
                  }}
                  className={cn(
                    "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[12px] text-left transition-colors",
                    activeFolder === "全部"
                      ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                      : "bg-[#0D0D0F] text-zinc-300 border-white/[0.06] hover:border-white/[0.15]"
                  )}
                >
                  <span className="truncate">全部</span>
                  <span className="font-mono text-[11px] opacity-65 shrink-0">{items.length}</span>
                </button>
              )}

              {sortedFolders
                .filter((f) => {
                  const q = folderDrawerQuery.trim().toLowerCase();
                  return !q || f.name.toLowerCase().includes(q);
                })
                .map((f) => {
                  const isPinned = pinnedFolders.includes(f.name);
                  const isActive = activeFolder === f.name;
                  return (
                    <div
                      key={f.name}
                      className={cn(
                        "flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg border text-[12px] transition-colors",
                        isActive
                          ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                          : "bg-[#0D0D0F] text-zinc-300 border-white/[0.06] hover:border-white/[0.15]"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveFolder(f.name);
                          setFolderDrawerOpen(false);
                        }}
                        className="flex-1 min-w-0 flex items-center justify-between gap-1.5 text-left"
                      >
                        <span className="truncate">{f.name}</span>
                        <span className="font-mono text-[11px] opacity-65 shrink-0">
                          {f.count}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePinFolder(f.name);
                        }}
                        title={isPinned ? "取消置顶" : "置顶常用分类"}
                        className={cn(
                          "p-0.5 rounded transition-colors shrink-0",
                          isPinned
                            ? isActive
                              ? "text-zinc-900"
                              : "text-amber-300"
                            : isActive
                            ? "text-zinc-500 hover:text-zinc-900"
                            : "text-zinc-600 hover:text-zinc-300"
                        )}
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* 当前分组内零散角色整理提醒 */}
      {activeFolder !== "全部" && scatteredItems.length > 0 && (
        <div className="rounded-xl bg-amber-500/[0.08] border border-amber-500/25 px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-amber-200">
              <FolderSync className="w-4 h-4 shrink-0 text-amber-300" />
              <span>
                发现 <b>{scatteredItems.length}</b> 位本系列零散角色位于{" "}
                {Array.from(new Set(scatteredItems.map((x) => x.from_folder)))
                  .slice(0, 2)
                  .map((n) => `「${n}」`)
                  .join("、")}
                {new Set(scatteredItems.map((x) => x.from_folder)).size > 2 ? "等" : ""}
                ，是否整理归拢到当前分组？
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScatteredExpanded((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[11.5px] text-zinc-300"
              >
                {scatteredExpanded ? "收起明细" : "查看明细"}
                {scatteredExpanded ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                disabled={consolidating}
                onClick={() => void handleConsolidateScattered(activeFolder, scatteredItems)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[11.5px] font-medium disabled:opacity-50"
              >
                {consolidating && <Loader2 className="w-3 h-3 animate-spin" />}
                一键整理
              </button>
              <button
                type="button"
                onClick={() => void handleDismissScattered(activeFolder)}
                title="忽略此提醒"
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {scatteredExpanded && (
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-amber-500/15">
              {scatteredItems.map((sc) => (
                <span
                  key={`${sc.from_folder}/${sc.char_key}`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#09090B]/70 border border-white/[0.07] text-[11px] text-zinc-300"
                >
                  <span className="text-zinc-100 font-medium">{sc.char_name}</span>
                  <span className="text-zinc-500">
                    {sc.from_folder} → {activeFolder}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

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
