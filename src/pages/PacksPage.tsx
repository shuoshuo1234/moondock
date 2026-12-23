import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  RefreshCw,
  Trash2,
  Shield,
  Package,
  FolderOpen,
  X,
  Mic,
  Image as ImageIcon,
  Volume2,
  Smile,
  Loader2,
  PackagePlus,
  Lock,
  Upload,
  Check,
  Play,
  Square,
  Download,
  Pencil,
  CloudUpload,
  ArrowUpCircle,
  ExternalLink,
  KeyRound,
} from "lucide-react";
import { cn } from "../lib/utils";
import { InfoHint } from "../components/InfoHint";
import type { ToastTone } from "../components/ToastViewport";
import { formatBytes } from "../lib/voiceService";
import type { UpdateConfig } from "../lib/updaterService";
import {
  applyPackUpdate,
  checkPackUpdates,
  exportExistingPack,
  exportResourcePack,
  inspectResourcePack,
  listExportableLocalAssets,
  publishPackToGithub,
  readPackAssetDataUrl,
  unlockPackVoiceNames,
  updateLocalPackMeta,
  type ExportableAssetsResponse,
  type PackAssetEntry,
  type PackInspectResult,
  type PackSummary,
  type PackUpdateCheckItem,
} from "../lib/packsService";

interface GithubSessionLite {
  logged_in: boolean;
  user?: {
    login: string;
    name?: string | null;
    avatar_url?: string | null;
  } | null;
}

function bumpPatchVersion(ver: string): string {
  const clean = ver.trim();
  const hasV = clean.startsWith("v") || clean.startsWith("V");
  const core = clean.replace(/^[vV]/, "");
  const parts = core.split(".").map((n) => parseInt(n, 10));
  if (parts.length >= 3 && parts.every((n) => !Number.isNaN(n))) {
    return `${hasV ? "v" : ""}${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  }
  return clean || "v1.0.0";
}

interface PacksPageProps {
  rootDir: string;
  packsDir: string;
  catalogHash: string;
  loading?: boolean;
  packs: PackSummary[];
  updateConfig: UpdateConfig;
  onRefresh: () => void;
  onImportPacks: () => void;
  onTogglePack: (packId: string) => void;
  onRemovePack: (packId: string) => void;
  onOpenSupport: () => void;
  onPackUpdated: () => void;
  onPackUpdateCountChange?: (count: number) => void;
  onPackCategoryUpdatesChange?: (counts: Record<string, number>) => void;
  onToast?: (tone: ToastTone, text: string) => void;
  onAppendLog?: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

const CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "all", label: "全部" },
  { id: "voice", label: "音色包" },
  { id: "character", label: "立绘包" },
  { id: "ambient", label: "音效包" },
  { id: "sticker", label: "表情包" },
  { id: "mixed", label: "综合包" },
  { id: "extension", label: "扩展包" },
];

const CATEGORY_LABELS: Record<string, string> = {
  voice: "音色包",
  ambient: "音效包",
  character: "立绘包",
  sticker: "表情包",
  mixed: "综合包",
  extension: "扩展包",
};

const ASSET_KIND_LABELS: Record<string, string> = {
  voice: "音色",
  portrait: "白底立绘",
  ambient: "音效",
  sticker: "表情",
};

function getPackAssetBadgeLabel(item: PackAssetEntry): string {
  if (item.kind === "ambient") {
    const p = item.rel_path.replace(/\\/g, "/");
    if (p.includes("环境音效01/")) return "副氛围轨";
    if (p.includes("事件音效01/")) return "强事件轨";
    if (p.includes("事件音效/")) return "常规事件轨";
    if (p.includes("环境音效/")) return "主环境轨";
  }
  return ASSET_KIND_LABELS[item.kind] || item.kind;
}

export const PacksPage: React.FC<PacksPageProps> = ({
  rootDir,
  packsDir,
  catalogHash,
  loading = false,
  packs,
  updateConfig,
  onRefresh,
  onImportPacks,
  onTogglePack,
  onRemovePack,
  onOpenSupport,
  onPackUpdated,
  onPackUpdateCountChange,
  onPackCategoryUpdatesChange,
  onToast,
  onAppendLog,
}) => {
  const [filter, setFilter] = useState<string>("all");
  const [exportingPackId, setExportingPackId] = useState<string | null>(null);

  const notify = (tone: ToastTone, text: string) => {
    onToast?.(tone, text);
  };

  // GitHub 总仓发布与在线更新状态
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateMap, setUpdateMap] = useState<Record<string, PackUpdateCheckItem>>({});
  const [updatingPackId, setUpdatingPackId] = useState<string | null>(null);
  const [publishingPack, setPublishingPack] = useState<PackSummary | null>(null);
  const [ghSession, setGhSession] = useState<GithubSessionLite | null>(null);
  const [pubVersion, setPubVersion] = useState("v1.0.0");
  const [pubChangelog, setPubChangelog] = useState("");
  const [pubBusy, setPubBusy] = useState(false);
  const [pubResult, setPubResult] = useState<{
    type: "ok" | "err";
    text: string;
    releaseUrl?: string;
  } | null>(null);

  // 查看内容弹窗状态
  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectData, setInspectData] = useState<PackInspectResult | null>(null);
  const [inspectError, setInspectError] = useState<string>("");
  const [inspectKindFilter, setInspectKindFilter] = useState<string>("all");
  const [pendingDelete, setPendingDelete] = useState<PackSummary | null>(null);

  // 编辑自己创建的资源包基础信息弹窗状态
  const [editingPack, setEditingPack] = useState<PackSummary | null>(null);
  const [editName, setEditName] = useState("");
  const [editAuthor, setEditAuthor] = useState("");
  const [editVersion, setEditVersion] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editCoverUrl, setEditCoverUrl] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editErr, setEditErr] = useState("");

  // 试听与白底立绘缩略图状态
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const [playingRel, setPlayingRel] = useState<string | null>(null);
  const [loadingAudioRel, setLoadingAudioRel] = useState<string | null>(null);
  const [imageThumbs, setImageThumbs] = useState<Record<string, string>>({});

  // 制作 / 导出资源包向导状态
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLoadingAssets, setExportLoadingAssets] = useState(false);
  const [exportAssets, setExportAssets] = useState<ExportableAssetsResponse | null>(null);
  const [exportTab, setExportTab] = useState<"voices" | "portraits" | "ambient">("voices");
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [packName, setPackName] = useState("");
  const [packAuthor, setPackAuthor] = useState("");
  const [packVersion, setPackVersion] = useState("v1.0.0");
  const [packDesc, setPackDesc] = useState("");
  const [exportFileName, setExportFileName] = useState("");
  const [exportTargetPack, setExportTargetPack] = useState<PackSummary | null>(null);
  const [exportTargetName, setExportTargetName] = useState("");
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(null);
  const [saveToLocal, setSaveToLocal] = useState(true);
  const [obfuscateVoices, setObfuscateVoices] = useState(false);
  const [voicePassword, setVoicePassword] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // 解锁音色原名弹窗状态
  const [unlockingPack, setUnlockingPack] = useState<PackSummary | null>(null);
  const [unlockPwd, setUnlockPwd] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockErr, setUnlockErr] = useState("");

  // 鼠标按住连续滑动多选（涂抹扩选）状态
  const dragSelectModeRef = useRef<"select" | "deselect" | null>(null);

  useEffect(() => {
    const onMouseUp = () => {
      dragSelectModeRef.current = null;
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const stopAudition = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    setPlayingRel(null);
    setLoadingAudioRel(null);
  };

  useEffect(() => {
    return () => {
      stopAudition();
    };
  }, []);

  useEffect(() => {
    if (!inspectOpen || !inspectData) return;
    const imgItems = inspectData.items.filter(
      (i) => i.kind === "portrait" || i.kind === "sticker"
    );
    if (imgItems.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const item of imgItems) {
        if (cancelled) break;
        const key = `${inspectData.pack_id}::${item.rel_path}`;
        if (imageThumbs[key]) continue;
        try {
          const url = await readPackAssetDataUrl(
            rootDir,
            inspectData.pack_id,
            item.rel_path
          );
          if (!cancelled) {
            setImageThumbs((prev) => ({ ...prev, [key]: url }));
          }
        } catch {
          // ignore
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectOpen, inspectData, rootDir]);

  const visiblePacks =
    filter === "all" ? packs : packs.filter((p) => p.category === filter);

  const handleCloseInspect = () => {
    stopAudition();
    setInspectOpen(false);
  };

  const handleOpenInspect = async (pack: PackSummary) => {
    if (pack.visibility === "hidden") return;
    stopAudition();
    setInspectOpen(true);
    setInspectLoading(true);
    setInspectError("");
    setInspectData(null);
    setInspectKindFilter("all");
    try {
      const res = await inspectResourcePack(rootDir, pack.pack_id);
      setInspectData(res);
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : String(err));
    } finally {
      setInspectLoading(false);
    }
  };

  const handleOpenPublish = async (pack: PackSummary) => {
    if (pack.origin !== "local") return;
    setPublishingPack(pack);
    setPubVersion(pack.update_url ? bumpPatchVersion(pack.version) : pack.version || "v1.0.0");
    setPubChangelog("");
    setPubResult(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const sess = await invoke<GithubSessionLite>("github_load_session");
      setGhSession(sess);
    } catch {
      setGhSession({ logged_in: false });
    }
  };

  const handleRunPublish = async () => {
    if (!publishingPack || pubBusy) return;
    setPubBusy(true);
    setPubResult(null);
    try {
      const res = await publishPackToGithub({
        root_dir: rootDir,
        pack_id: publishingPack.pack_id,
        version: pubVersion.trim() || "v1.0.0",
        changelog: pubChangelog.trim(),
        proxy_url: updateConfig.proxy_url || null,
      });
      const tip = `已发布至总仓 ${res.repo_full_name}（${res.version} · ${formatBytes(
        res.size_bytes
      )}），更新地址已自动写入本地包，现在导出 .mvpack 分享给他人即可支持在线更新。`;
      setPubResult({ type: "ok", text: tip, releaseUrl: res.release_url });
      onAppendLog?.("unpack", "info", `[发布] ${publishingPack.name} ${res.version} -> ${res.repo_full_name}`);
      onPackUpdated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPubResult({ type: "err", text: msg });
      onAppendLog?.("unpack", "error", `[发布] 失败: ${msg}`);
    } finally {
      setPubBusy(false);
    }
  };

  const computeCategoryUpdates = (
    map: Record<string, PackUpdateCheckItem>
  ): Record<string, number> => {
    const out: Record<string, number> = {};
    const bump = (key: string) => {
      out[key] = (out[key] || 0) + 1;
    };
    for (const item of Object.values(map)) {
      if (!item.has_update) continue;
      const pack = packs.find((p) => p.pack_id === item.pack_id);
      if (!pack) continue;
      if (
        pack.category === "voice" ||
        pack.category === "ambient" ||
        pack.category === "character" ||
        pack.category === "sticker"
      ) {
        bump(pack.category);
      } else {
        if ((pack.counts?.voices ?? 0) > 0) bump("voice");
        if ((pack.counts?.ambient ?? 0) > 0) bump("ambient");
        if ((pack.counts?.portraits ?? 0) > 0) bump("character");
        if ((pack.counts?.stickers ?? 0) > 0) bump("sticker");
      }
    }
    return out;
  };

  const handleCheckAllPackUpdates = async () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    try {
      const list = await checkPackUpdates({
        rootDir,
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl: updateConfig.proxy_url || null,
      });
      const map: Record<string, PackUpdateCheckItem> = {};
      let availCount = 0;
      let errCount = 0;
      for (const item of list) {
        map[item.pack_id] = item;
        if (item.has_update) availCount += 1;
        if (item.error) errCount += 1;
      }
      setUpdateMap(map);
      onPackUpdateCountChange?.(availCount);
      onPackCategoryUpdatesChange?.(computeCategoryUpdates(map));
      if (list.length === 0) {
        notify("info", "当前没有已开启在线更新源的资源包");
      } else if (availCount > 0) {
        notify("success", `检测到 ${availCount} 个资源包有新版本`);
      } else if (errCount > 0) {
        notify("error", `已检查 ${list.length} 个资源包，${errCount} 个拉取失败`);
      } else {
        notify("success", `已检查 ${list.length} 个资源包，均已是最新版本`);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleApplyPackUpdate = async (pack: PackSummary) => {
    if (updatingPackId) return;
    setUpdatingPackId(pack.pack_id);
    try {
      const res = await applyPackUpdate({
        rootDir,
        packId: pack.pack_id,
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl: updateConfig.proxy_url || null,
      });
      notify(
        "success",
        `「${pack.name}」${res.message}（${formatBytes(res.size_bytes)}）`
      );
      setUpdateMap((prev) => {
        const next = { ...prev };
        delete next[pack.pack_id];
        const remaining = Object.values(next).filter((x) => x.has_update).length;
        onPackUpdateCountChange?.(remaining);
        onPackCategoryUpdatesChange?.(computeCategoryUpdates(next));
        return next;
      });
      onAppendLog?.("unpack", "info", `[更新] ${pack.name} -> ${res.version}`);
      onPackUpdated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", msg);
      onAppendLog?.("unpack", "error", `[更新] ${pack.name} 失败: ${msg}`);
    } finally {
      setUpdatingPackId(null);
    }
  };

  const handleOpenEdit = (pack: PackSummary) => {
    if (pack.origin !== "local") return;
    setEditingPack(pack);
    setEditName(pack.name);
    setEditAuthor(pack.author || "");
    setEditVersion(pack.version || "v1.0.0");
    setEditDesc(pack.description || "");
    setEditCoverUrl(pack.cover_data_url);
    setEditErr("");
  };

  const handleEditCoverPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setEditErr("封面头像请控制在 2 MB 以内");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setEditCoverUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveEdit = async () => {
    if (!editingPack || editSaving) return;
    if (!editName.trim()) {
      setEditErr("资源包名称不能为空");
      return;
    }
    setEditSaving(true);
    setEditErr("");
    try {
      await updateLocalPackMeta({
        root_dir: rootDir,
        pack_id: editingPack.pack_id,
        name: editName.trim(),
        author: editAuthor.trim(),
        version: editVersion.trim() || "v1.0.0",
        description: editDesc.trim(),
        cover_data_url:
          editCoverUrl && editCoverUrl !== editingPack.cover_data_url
            ? editCoverUrl
            : null,
      });
      notify("success", `已更新资源包「${editName.trim()}」`);
      onAppendLog?.("unpack", "info", `[编辑] 已更新资源包 ${editingPack.pack_id}`);
      setEditingPack(null);
      onRefresh();
    } catch (err) {
      setEditErr(err instanceof Error ? err.message : String(err));
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleAudition = async (item: PackAssetEntry) => {
    if (!inspectData) return;
    if (playingRel === item.rel_path) {
      stopAudition();
      return;
    }
    stopAudition();
    const cacheKey = `${inspectData.pack_id}::${item.rel_path}`;
    setLoadingAudioRel(item.rel_path);
    try {
      let dataUrl = audioCacheRef.current.get(cacheKey);
      if (!dataUrl) {
        dataUrl = await readPackAssetDataUrl(
          rootDir,
          inspectData.pack_id,
          item.rel_path
        );
        audioCacheRef.current.set(cacheKey, dataUrl);
      }
      const audio = new Audio(dataUrl);
      audioRef.current = audio;
      audio.onended = () => {
        setPlayingRel((cur) => (cur === item.rel_path ? null : cur));
      };
      audio.onerror = () => {
        setPlayingRel((cur) => (cur === item.rel_path ? null : cur));
      };
      setLoadingAudioRel(null);
      setPlayingRel(item.rel_path);
      await audio.play();
    } catch (err) {
      setLoadingAudioRel(null);
      setPlayingRel(null);
      const msg = err instanceof Error ? err.message : String(err);
      onAppendLog?.("unpack", "warn", `[试听] ${item.name} 播放失败: ${msg}`);
    }
  };

  const openExportExistingModal = (pack: PackSummary) => {
    const safeVer = (pack.version || "")
      .replace(/[^a-zA-Z0-9.-]/g, "")
      .trim();
    const defaultBase = (pack.name || pack.pack_id)
      .replace(/[<>:"/\\|?*]/g, "_")
      .trim();
    setExportTargetPack(pack);
    setExportTargetName(safeVer ? `${defaultBase}-${safeVer}` : defaultBase);
  };

  const handleExportExistingPack = async (
    pack: PackSummary,
    customFilename?: string
  ) => {
    if (exportingPackId) return;
    setExportingPackId(pack.pack_id);
    try {
      const res = await exportExistingPack(
        rootDir,
        pack.pack_id,
        customFilename?.trim() || null
      );
      const tip = `已将「${pack.name}」导出至桌面（${formatBytes(res.size_bytes)}）`;
      notify("success", `${tip}：${res.output_path}`);
      onAppendLog?.("unpack", "info", `[导出] ${tip} -> ${res.output_path}`);
      setExportTargetPack(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify("error", msg);
      onAppendLog?.("unpack", "error", `[导出] 失败: ${msg}`);
    } finally {
      setExportingPackId(null);
    }
  };

  const handleOpenExport = async () => {
    setExportOpen(true);
    setExportMsg(null);
    setExportLoadingAssets(true);
    try {
      const res = await listExportableLocalAssets(rootDir);
      setExportAssets(res);
      if (res.voices.length > 0) setExportTab("voices");
      else if (res.portraits.length > 0) setExportTab("portraits");
      else setExportTab("ambient");
    } catch (err) {
      setExportMsg({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExportLoadingAssets(false);
    }
  };

  const applyAssetSelection = (relPath: string, mode: "select" | "deselect") => {
    setSelectedPaths((prev) => {
      const has = prev.has(relPath);
      if (mode === "select" && has) return prev;
      if (mode === "deselect" && !has) return prev;
      const next = new Set(prev);
      if (mode === "select") next.add(relPath);
      else next.delete(relPath);
      return next;
    });
  };

  const handleAssetMouseDown = (
    e: React.MouseEvent<HTMLDivElement>,
    relPath: string
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const mode: "select" | "deselect" = selectedPaths.has(relPath)
      ? "deselect"
      : "select";
    dragSelectModeRef.current = mode;
    applyAssetSelection(relPath, mode);
  };

  const handleAssetMouseEnter = (relPath: string) => {
    const mode = dragSelectModeRef.current;
    if (!mode) return;
    applyAssetSelection(relPath, mode);
  };

  const handleSelectAllCurrent = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const item of currentExportList) {
        next.add(item.rel_path);
      }
      return next;
    });
  };

  const handleInvertCurrent = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const item of currentExportList) {
        if (next.has(item.rel_path)) next.delete(item.rel_path);
        else next.add(item.rel_path);
      }
      return next;
    });
  };

  const handleCoverPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setExportMsg({ type: "err", text: "封面头像请控制在 2 MB 以内" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCoverDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // 自动根据当前勾选内容判定包类型
  const inferredExportCategory = (() => {
    const kinds = new Set<string>();
    for (const rel of selectedPaths) {
      if (rel.startsWith("voices/")) kinds.add("voice");
      else if (rel.startsWith("portrait_library/") || rel.startsWith("portraits/"))
        kinds.add("character");
      else if (rel.startsWith("pjy/") || rel.startsWith("ambient/"))
        kinds.add("ambient");
      else if (rel.startsWith("stickers/")) kinds.add("sticker");
    }
    if (kinds.size === 0) return "";
    if (kinds.size === 1) return Array.from(kinds)[0];
    return "mixed";
  })();

  const hasSelectedVoices = Array.from(selectedPaths).some((p) =>
    p.startsWith("voices/")
  );

  const handleRunUnlock = async () => {
    if (!unlockingPack || unlockBusy) return;
    if (!unlockPwd.trim()) {
      setUnlockErr("请输入解锁密码");
      return;
    }
    setUnlockBusy(true);
    setUnlockErr("");
    try {
      const res = await unlockPackVoiceNames(
        rootDir,
        unlockingPack.pack_id,
        unlockPwd.trim()
      );
      notify("success", res.message);
      onAppendLog?.("unpack", "info", `[解锁] ${unlockingPack.name}: ${res.message}`);
      setUnlockingPack(null);
      setUnlockPwd("");
      onPackUpdated();
    } catch (err) {
      setUnlockErr(err instanceof Error ? err.message : String(err));
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleRunExport = async () => {
    if (exporting) return;
    setExportMsg(null);
    if (!packName.trim()) {
      setExportMsg({ type: "err", text: "请先填写资源包名称" });
      return;
    }
    if (selectedPaths.size === 0) {
      setExportMsg({ type: "err", text: "请至少勾选 1 个本地素材" });
      return;
    }
    if (obfuscateVoices && hasSelectedVoices && !voicePassword.trim()) {
      setExportMsg({ type: "err", text: "已开启音色文件名密码混淆，请填写密码" });
      return;
    }
    setExporting(true);
    try {
      const res = await exportResourcePack({
        root_dir: rootDir,
        name: packName.trim(),
        author: packAuthor.trim(),
        version: packVersion.trim() || "v1.0.0",
        description: packDesc.trim(),
        cover_data_url: coverDataUrl,
        selected_rel_paths: Array.from(selectedPaths),
        save_to_local: saveToLocal,
        voice_password:
          obfuscateVoices && hasSelectedVoices ? voicePassword.trim() : null,
        output_filename: exportFileName.trim() || null,
      });
      const catLabel = CATEGORY_LABELS[res.category] || "资源包";
      const tip = `已按「${catLabel}」导出 ${res.item_count} 项素材（${formatBytes(
        res.size_bytes
      )}）至桌面${res.saved_local ? "并加入本地资源包" : ""}`;
      notify("success", tip);
      setExportMsg({ type: "ok", text: `${tip}：${res.output_path}` });
      onAppendLog?.("unpack", "info", `[导出] ${tip} -> ${res.output_path}`);
      if (res.saved_local) {
        onRefresh();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setExportMsg({ type: "err", text: msg });
      onAppendLog?.("unpack", "error", `[导出] 失败: ${msg}`);
    } finally {
      setExporting(false);
    }
  };

  const inspectItems = (inspectData?.items ?? []).filter((item) =>
    inspectKindFilter === "all" ? true : item.kind === inspectKindFilter
  );
  const inspectVisualItems = inspectItems.filter(
    (i) => i.kind === "portrait" || i.kind === "sticker"
  );
  const inspectAudioItems = inspectItems.filter(
    (i) => i.kind === "voice" || i.kind === "ambient"
  );

  const currentExportList =
    exportTab === "voices"
      ? exportAssets?.voices ?? []
      : exportTab === "portraits"
      ? exportAssets?.portraits ?? []
      : exportAssets?.ambient ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
            资源包
          </h1>
          <InfoHint text={`存储目录：${packsDir || `${rootDir}\\data\\packs`}`} />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={checkingUpdates}
            onClick={() => void handleCheckAllPackUpdates()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors disabled:opacity-60"
          >
            {checkingUpdates ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowUpCircle className="w-3.5 h-3.5" />
            )}
            {checkingUpdates ? "检查中..." : "检查更新"}
          </button>
          <button
            type="button"
            onClick={() => void handleOpenExport()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors"
          >
            <PackagePlus className="w-3.5 h-3.5" />
            制作 / 导出
          </button>
          <button
            type="button"
            onClick={onImportPacks}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            导入 .mvpack
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="刷新资源包列表"
            className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-300 transition-colors disabled:opacity-60"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* 顶部工具条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setFilter(cat.id)}
              className={cn(
                "px-3 py-1.5 rounded-md text-[12px] transition-colors",
                filter === cat.id
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              )}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          hash: {catalogHash}
        </span>
      </div>

      {/* 空状态 */}
      {visiblePacks.length === 0 ? (
        <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] p-10 flex flex-col items-center text-center gap-2.5">
          <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center">
            <Package className="w-5 h-5 text-zinc-400" />
          </div>
          <div className="text-[14px] font-medium text-zinc-200">
            该分类下暂无资源包
          </div>
          <div className="text-[12px] text-zinc-500 max-w-[440px] leading-relaxed">
            可直接将 <span className="font-mono text-zinc-300">.mvpack</span> 或{" "}
            <span className="font-mono text-zinc-300">.zip</span>{" "}
            拖入窗口自动安装，或点击右上角「制作 / 导出」打包分享你自己的素材。
          </div>
        </div>
      ) : (
        /* 2 列自适应网格卡片 */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visiblePacks.map((pack) => {
            if (pack.visibility === "hidden") {
              return (
                <article
                  key={pack.pack_id}
                  className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-lg bg-white/[0.04] border border-white/[0.07] flex items-center justify-center shrink-0">
                        <Shield className="w-5 h-5 text-zinc-500" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[14px] font-medium text-zinc-100">
                            扩展素材包
                          </h3>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.05] font-mono text-[10px] text-zinc-400">
                            {pack.version}
                          </span>
                        </div>
                        <p className="mt-1 text-[12px] text-zinc-500">
                          {pack.enabled ? "已启用 · 明细已隐藏" : "已停用 · 明细已隐藏"}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={pack.enabled}
                      onClick={() => onTogglePack(pack.pack_id)}
                      className={cn(
                        "w-9 h-5 rounded-full transition-colors p-0.5 shrink-0",
                        pack.enabled ? "bg-zinc-100" : "bg-zinc-700"
                      )}
                    >
                      <span
                        className={cn(
                          "block w-4 h-4 rounded-full transition-transform",
                          pack.enabled
                            ? "translate-x-4 bg-zinc-950"
                            : "translate-x-0 bg-zinc-300"
                        )}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-[11px] font-mono text-zinc-500">
                    <span>
                      {pack.size_bytes > 0 ? formatBytes(pack.size_bytes) : "扩展容器"}
                    </span>
                    {!pack.is_builtin && (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(pack)}
                        className="inline-flex items-center gap-1 text-zinc-400 hover:text-rose-400 transition-colors font-sans"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        移除
                      </button>
                    )}
                  </div>
                </article>
              );
            }

            const countBadges = [
              { label: "音色", count: pack.counts.voices, icon: Mic },
              { label: "立绘", count: pack.counts.portraits, icon: ImageIcon },
              { label: "音效", count: pack.counts.ambient, icon: Volume2 },
              { label: "表情", count: pack.counts.stickers, icon: Smile },
            ].filter((b) => b.count > 0);

            const canEdit = pack.origin === "local";

            return (
              <article
                key={pack.pack_id}
                className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    {/* 资源包封面头像 */}
                    <div className="w-12 h-12 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center shrink-0 overflow-hidden">
                      {pack.cover_data_url ? (
                        <img
                          src={pack.cover_data_url}
                          alt={pack.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Package className="w-5 h-5 text-zinc-400" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-[14px] font-medium text-zinc-100 truncate">
                          {pack.name}
                        </h3>
                        {pack.is_builtin && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-300 text-[10px] shrink-0">
                            <Lock className="w-2.5 h-2.5" />
                            内置
                          </span>
                        )}
                        {pack.voice_obfuscated && (
                          <span
                            title="音色文件名已密码混淆（仍按角色分类正常匹配），输入密码可按 SHA-256 哈希复原原名"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-300 text-[10px] shrink-0"
                          >
                            <KeyRound className="w-2.5 h-2.5" />
                            已混淆
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400 shrink-0">
                          {CATEGORY_LABELS[pack.category] || "资源包"}
                        </span>
                        {!pack.is_builtin && (
                          <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                            {pack.version}
                          </span>
                        )}
                      </div>

                      {pack.description && (
                        <p className="mt-1 text-[12px] text-zinc-400 line-clamp-2">
                          {pack.description}
                        </p>
                      )}

                      {/* 数量徽标 */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {countBadges.length > 0 ? (
                          countBadges.map((b) => {
                            const Icon = b.icon;
                            return (
                              <span
                                key={b.label}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] font-mono text-[10px] text-zinc-300"
                              >
                                <Icon className="w-2.5 h-2.5 text-zinc-400" />
                                {b.label} {b.count}
                              </span>
                            );
                          })
                        ) : (
                          <span className="font-mono text-[10px] text-zinc-500">
                            0 项素材
                          </span>
                        )}
                        {pack.author && !pack.is_builtin && (
                          <span className="text-[10px] text-zinc-500">
                            by {pack.author}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {pack.is_builtin ? (
                    <span
                      title="内置基础资源包常驻启用，不可删除"
                      className="px-2 py-0.5 rounded-full bg-white/[0.05] text-[10px] text-zinc-400 shrink-0"
                    >
                      常驻
                    </span>
                  ) : (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pack.enabled}
                      onClick={() => onTogglePack(pack.pack_id)}
                      className={cn(
                        "w-9 h-5 rounded-full transition-colors p-0.5 shrink-0",
                        pack.enabled ? "bg-zinc-100" : "bg-zinc-700"
                      )}
                    >
                      <span
                        className={cn(
                          "block w-4 h-4 rounded-full transition-transform",
                          pack.enabled
                            ? "translate-x-4 bg-zinc-950"
                            : "translate-x-0 bg-zinc-300"
                        )}
                      />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-[11px] font-mono text-zinc-500">
                  <span className="truncate">{formatBytes(pack.size_bytes)}</span>
                  <div className="flex items-center gap-3 font-sans shrink-0 flex-wrap justify-end">
                    {updateMap[pack.pack_id]?.has_update && (
                      <button
                        type="button"
                        disabled={updatingPackId === pack.pack_id}
                        onClick={() => void handleApplyPackUpdate(pack)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-medium transition-colors disabled:opacity-50"
                      >
                        {updatingPackId === pack.pack_id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <ArrowUpCircle className="w-3 h-3" />
                        )}
                        更新至 {updateMap[pack.pack_id]?.remote_version}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleOpenInspect(pack)}
                      className="inline-flex items-center gap-1 text-zinc-300 hover:text-zinc-50 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      查看内容
                    </button>
                    {pack.voice_obfuscated && (
                      <button
                        type="button"
                        onClick={() => {
                          setUnlockingPack(pack);
                          setUnlockPwd("");
                          setUnlockErr("");
                        }}
                        className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        解锁原名
                      </button>
                    )}
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(pack)}
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-zinc-50 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenPublish(pack)}
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-zinc-50 transition-colors"
                        >
                          <CloudUpload className="w-3.5 h-3.5" />
                          {pack.update_url ? "发布新版" : "发布更新"}
                        </button>
                      </>
                    )}
                    {!pack.is_builtin && (
                      <>
                        <button
                          type="button"
                          disabled={exportingPackId === pack.pack_id}
                          onClick={() => openExportExistingModal(pack)}
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-zinc-50 transition-colors disabled:opacity-50"
                        >
                          {exportingPackId === pack.pack_id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          导出
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(pack)}
                          className="inline-flex items-center gap-1 text-zinc-400 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          移除
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 非 R 级资源包内容浏览弹窗 */}
      {inspectOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={handleCloseInspect}
        >
          <div
            className="w-full max-w-[680px] max-h-[82vh] rounded-xl bg-[#141417] border border-white/[0.1] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-[15px] font-medium text-zinc-100 truncate">
                    {inspectData?.name || "资源包内容"}
                  </h2>
                  {inspectData?.version && (
                    <span className="font-mono text-[11px] text-zinc-500">
                      {inspectData.version}
                    </span>
                  )}
                </div>
                {inspectData?.description && (
                  <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                    {inspectData.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleCloseInspect}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-[12px] text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                正在读取资源包内容...
              </div>
            ) : inspectError ? (
              <div className="p-5 text-[12px] text-rose-400">{inspectError}</div>
            ) : (
              <>
                {(() => {
                  const nonZeroTabs = [
                    { id: "voice", label: `音色 (${inspectData?.counts.voices ?? 0})`, count: inspectData?.counts.voices ?? 0 },
                    { id: "portrait", label: `立绘 (${inspectData?.counts.portraits ?? 0})`, count: inspectData?.counts.portraits ?? 0 },
                    { id: "ambient", label: `音效 (${inspectData?.counts.ambient ?? 0})`, count: inspectData?.counts.ambient ?? 0 },
                    { id: "sticker", label: `表情 (${inspectData?.counts.stickers ?? 0})`, count: inspectData?.counts.stickers ?? 0 },
                  ].filter((t) => t.count > 0);
                  if (nonZeroTabs.length <= 1) return null;
                  const tabs = [
                    { id: "all", label: `全部 (${inspectData?.counts.total ?? 0})` },
                    ...nonZeroTabs,
                  ];
                  return (
                    <div className="px-5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center gap-1.5">
                      {tabs.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setInspectKindFilter(tab.id)}
                          className={cn(
                            "px-2.5 py-1 rounded text-[11px] transition-colors",
                            inspectKindFilter === tab.id
                              ? "bg-white/[0.1] text-zinc-100 font-medium"
                              : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                          )}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {inspectItems.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-zinc-500">
                      该分类下暂无文件
                    </div>
                  ) : (
                    <>
                      {inspectVisualItems.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          {inspectVisualItems.map((item) => {
                            const thumbKey = `${inspectData?.pack_id}::${item.rel_path}`;
                            const thumbUrl = imageThumbs[thumbKey];
                            return (
                              <div
                                key={item.rel_path}
                                className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] overflow-hidden flex flex-col"
                              >
                                <div
                                  data-keep-light="true"
                                  className="aspect-[3/4] bg-white flex items-center justify-center overflow-hidden"
                                >
                                  {thumbUrl ? (
                                    <img
                                      src={thumbUrl}
                                      alt={item.name}
                                      className="w-full h-full object-contain"
                                    />
                                  ) : (
                                    <Loader2 className="w-4 h-4 animate-spin text-zinc-400" />
                                  )}
                                </div>
                                <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                                  <span className="text-[12px] text-zinc-200 truncate">
                                    {item.name}
                                  </span>
                                  <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                                    {formatBytes(item.size_bytes)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {inspectAudioItems.length > 0 && (
                        <div className="space-y-1.5">
                          {inspectAudioItems.map((item) => {
                            const isPlaying = playingRel === item.rel_path;
                            const isLoadingAudio = loadingAudioRel === item.rel_path;
                            return (
                              <div
                                key={item.rel_path}
                                className="px-3 py-2 rounded-md bg-[#0D0D0F] border border-white/[0.05] flex items-center justify-between gap-3"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <button
                                    type="button"
                                    disabled={isLoadingAudio}
                                    onClick={() => void handleToggleAudition(item)}
                                    title={isPlaying ? "停止试听" : "试听"}
                                    className={cn(
                                      "w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-colors",
                                      isPlaying
                                        ? "bg-zinc-100 text-zinc-950"
                                        : "bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200"
                                    )}
                                  >
                                    {isLoadingAudio ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : isPlaying ? (
                                      <Square className="w-3 h-3 fill-current" />
                                    ) : (
                                      <Play className="w-3 h-3 fill-current ml-0.5" />
                                    )}
                                  </button>

                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-[12px] text-zinc-200 truncate">
                                        {item.name}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400 shrink-0">
                                        {getPackAssetBadgeLabel(item)}
                                      </span>
                                    </div>
                                    <div className="font-mono text-[10px] text-zinc-500 truncate mt-0.5">
                                      {item.rel_path}
                                    </div>
                                  </div>
                                </div>
                                <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                                  {formatBytes(item.size_bytes)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 编辑自己创建的资源包信息弹窗 */}
      {editingPack && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !editSaving && setEditingPack(null)}
        >
          <div
            className="w-full max-w-[480px] rounded-xl bg-[#141417] border border-white/[0.1] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-zinc-100">
                编辑资源包信息
              </h2>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditingPack(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="flex gap-4">
                <label className="w-20 h-20 rounded-xl bg-[#0D0D0F] border border-dashed border-white/[0.15] hover:border-white/[0.3] flex flex-col items-center justify-center gap-1 cursor-pointer shrink-0 overflow-hidden transition-colors">
                  {editCoverUrl ? (
                    <img
                      src={editCoverUrl}
                      alt="封面"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <>
                      <Upload className="w-4 h-4 text-zinc-400" />
                      <span className="text-[10px] text-zinc-500">更换头像</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleEditCoverPick}
                    className="hidden"
                  />
                </label>

                <div className="flex-1 space-y-2.5">
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="资源包名称（必填）"
                    className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editAuthor}
                      onChange={(e) => setEditAuthor(e.target.value)}
                      placeholder="作者署名"
                      className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                    <input
                      type="text"
                      value={editVersion}
                      onChange={(e) => setEditVersion(e.target.value)}
                      placeholder="v1.0.0"
                      className="w-24 px-2.5 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                  </div>
                </div>
              </div>

              <input
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="一句话简介（可选）"
                className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
              />

              {editErr && (
                <div className="px-3 py-2 rounded-md bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300">
                  {editErr}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditingPack(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
              >
                取消
              </button>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => void handleSaveEdit()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[12px] font-medium"
              >
                {editSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                保存修改
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 制作 / 导出资源包向导弹窗 */}
      {exportOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !exporting && setExportOpen(false)}
        >
          <div
            className="w-full max-w-[700px] max-h-[85vh] rounded-xl bg-[#141417] border border-white/[0.1] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-medium text-zinc-100">
                  制作 / 导出 .mvpack 资源包
                </h2>
                <InfoHint text="仅展示你自定义添加的素材（不含内置基础包）；列表支持按住鼠标左键连续滑动多选。" />
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={() => setExportOpen(false)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4">
                <label className="w-20 h-20 rounded-xl bg-[#0D0D0F] border border-dashed border-white/[0.15] hover:border-white/[0.3] flex flex-col items-center justify-center gap-1 cursor-pointer shrink-0 overflow-hidden transition-colors">
                  {coverDataUrl ? (
                    <img
                      src={coverDataUrl}
                      alt="封面预览"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <>
                      <Upload className="w-4 h-4 text-zinc-400" />
                      <span className="text-[10px] text-zinc-500">上传头像</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleCoverPick}
                    className="hidden"
                  />
                </label>

                <div className="flex-1 space-y-2.5">
                  <input
                    type="text"
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    placeholder="资源包名称（必填，如：古风角色音色包）"
                    className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={packAuthor}
                      onChange={(e) => setPackAuthor(e.target.value)}
                      placeholder="作者署名（可选）"
                      className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                    <input
                      type="text"
                      value={packVersion}
                      onChange={(e) => setPackVersion(e.target.value)}
                      placeholder="v1.0.0"
                      className="w-28 px-2.5 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                  </div>
                </div>
              </div>

              <input
                type="text"
                value={packDesc}
                onChange={(e) => setPackDesc(e.target.value)}
                placeholder="一句话简介（可选）"
                className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
              />

              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={exportFileName}
                    onChange={(e) => setExportFileName(e.target.value)}
                    placeholder="导出文件名（支持中文，留空默认使用资源包名称）"
                    className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  />
                  <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                    .mvpack
                  </span>
                </div>
                <div className="text-[10.5px] text-zinc-500 pl-0.5 truncate">
                  导出预览：
                  <span className="text-zinc-300">
                    {(() => {
                      const custom = exportFileName
                        .trim()
                        .replace(/\.mvpack$/i, "")
                        .replace(/[<>:"/\\|?*]/g, "_");
                      if (custom) return `${custom}.mvpack`;
                      const base = (packName.trim() || "资源包").replace(
                        /[<>:"/\\|?*]/g,
                        "_"
                      );
                      const safeVer = (packVersion.trim() || "v1.0.0").replace(
                        /[^a-zA-Z0-9.-]/g,
                        ""
                      );
                      return safeVer
                        ? `${base}-${safeVer}.mvpack`
                        : `${base}.mvpack`;
                    })()}
                  </span>
                </div>
              </div>

              <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        {
                          id: "voices",
                          label: `自定义音色 (${exportAssets?.voices.length ?? 0})`,
                        },
                        {
                          id: "portraits",
                          label: `立绘白底图 (${exportAssets?.portraits.length ?? 0})`,
                        },
                        {
                          id: "ambient",
                          label: `自定义音效 (${exportAssets?.ambient.length ?? 0})`,
                        },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setExportTab(t.id)}
                        className={cn(
                          "px-2.5 py-1 rounded text-[11px] transition-colors",
                          exportTab === t.id
                            ? "bg-white/[0.1] text-zinc-100 font-medium"
                            : "text-zinc-400 hover:text-zinc-200"
                        )}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentExportList.length === 0}
                      onClick={handleSelectAllCurrent}
                      className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 disabled:opacity-40 transition-colors"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      disabled={currentExportList.length === 0}
                      onClick={handleInvertCurrent}
                      className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 disabled:opacity-40 transition-colors"
                    >
                      反选
                    </button>
                    <span className="font-mono text-[11px] text-zinc-400">
                      已选 {selectedPaths.size} 项
                    </span>
                  </div>
                </div>

                <div className="max-h-[230px] overflow-y-auto p-2.5 space-y-1 select-none">
                  {exportLoadingAssets ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-[12px] text-zinc-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      正在扫描自定义素材...
                    </div>
                  ) : currentExportList.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-zinc-500">
                      该分类下暂无自定义素材
                    </div>
                  ) : (
                    currentExportList.map((item) => {
                      const checked = selectedPaths.has(item.rel_path);
                      return (
                        <div
                          key={item.rel_path}
                          role="checkbox"
                          aria-checked={checked}
                          onMouseDown={(e) => handleAssetMouseDown(e, item.rel_path)}
                          onMouseEnter={() => handleAssetMouseEnter(item.rel_path)}
                          className={cn(
                            "w-full px-3 py-1.5 rounded-md text-left flex items-center justify-between gap-3 cursor-pointer transition-colors",
                            checked
                              ? "bg-white/[0.08] text-zinc-100"
                              : "hover:bg-white/[0.04] text-zinc-400"
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0 pointer-events-none">
                            <span
                              className={cn(
                                "w-4 h-4 rounded border flex items-center justify-center shrink-0",
                                checked
                                  ? "bg-zinc-100 border-zinc-100 text-zinc-950"
                                  : "border-white/[0.2]"
                              )}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <span className="text-[12px] truncate">{item.name}</span>
                          </div>
                          <span className="font-mono text-[10px] text-zinc-500 shrink-0 pointer-events-none">
                            {formatBytes(item.size_bytes)}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-center gap-2 text-[12px] text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveToLocal}
                    onChange={(e) => setSaveToLocal(e.target.checked)}
                    className="w-3.5 h-3.5 accent-zinc-100"
                  />
                  同时加入本地资源包
                  <InfoHint text="保存为本机自己创建的包，方便后续直接编辑名称/署名与发布在线更新。" />
                </label>

                {hasSelectedVoices && (
                  <div className="space-y-2 rounded-lg bg-[#0D0D0F] border border-white/[0.06] px-3 py-2.5">
                    <label className="flex items-center gap-2 text-[12px] text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={obfuscateVoices}
                        onChange={(e) => setObfuscateVoices(e.target.checked)}
                        className="w-3.5 h-3.5 accent-zinc-100"
                      />
                      音色文件名密码混淆
                      <InfoHint text="仅混淆音色文件名（保留角色分类目录供插件自动匹配）；不输密码也可正常使用，拿到密码后按 SHA-256 哈希精确复原真名。立绘/音效不加密。" />
                    </label>
                    {obfuscateVoices && (
                      <input
                        type="password"
                        value={voicePassword}
                        onChange={(e) => setVoicePassword(e.target.value)}
                        placeholder="设置解锁密码（请妥善记住，用于后续还原真实音色名）"
                        className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                      />
                    )}
                  </div>
                )}
              </div>

              {exportMsg && (
                <div
                  className={cn(
                    "px-3 py-2 rounded-md border text-[11px] break-all",
                    exportMsg.type === "ok"
                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                      : "bg-rose-500/10 border-rose-500/25 text-rose-300"
                  )}
                >
                  {exportMsg.text}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-zinc-400">
                {inferredExportCategory ? (
                  <>
                    自动判定为：
                    <span className="ml-1 px-1.5 py-0.5 rounded bg-white/[0.08] text-zinc-100 font-medium">
                      {CATEGORY_LABELS[inferredExportCategory] || "综合包"}
                    </span>
                  </>
                ) : (
                  "勾选素材后自动判定资源包类型"
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setExportOpen(false)}
                  className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
                >
                  关闭
                </button>
                <button
                  type="button"
                  disabled={exporting || selectedPaths.size === 0}
                  onClick={() => void handleRunExport()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[12px] font-medium transition-colors"
                >
                  {exporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {exporting ? "打包中..." : "导出 .mvpack 到桌面"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 导出已有资源包 · 自定义文件名弹窗（支持中文） */}
      {exportTargetPack && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !exportingPackId && setExportTargetPack(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#111114] border border-white/[0.1] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-zinc-100">
                导出资源包 · {exportTargetPack.name}
              </h2>
              <button
                type="button"
                disabled={Boolean(exportingPackId)}
                onClick={() => setExportTargetPack(null)}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="space-y-1.5">
                <label className="text-[11.5px] text-zinc-400 block">
                  导出文件名（支持中文，将保存到桌面）
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    autoFocus
                    value={exportTargetName}
                    onChange={(e) => setExportTargetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !exportingPackId) {
                        void handleExportExistingPack(
                          exportTargetPack,
                          exportTargetName
                        );
                      }
                    }}
                    placeholder={exportTargetPack.name}
                    className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.1] text-[12.5px] text-zinc-100 focus:outline-none focus:border-white/30"
                  />
                  <span className="text-[11.5px] font-mono text-zinc-500 shrink-0">
                    .mvpack
                  </span>
                </div>
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                文件预览：
                <span className="text-zinc-300">
                  {(
                    exportTargetName
                      .trim()
                      .replace(/\.mvpack$/i, "")
                      .replace(/[<>:"/\\|?*]/g, "_") || exportTargetPack.name
                  )}
                  .mvpack
                </span>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-white/[0.07] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(exportingPackId)}
                onClick={() => setExportTargetPack(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
              >
                取消
              </button>
              <button
                type="button"
                disabled={Boolean(exportingPackId)}
                onClick={() =>
                  void handleExportExistingPack(
                    exportTargetPack,
                    exportTargetName
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[12px] font-medium"
              >
                {exportingPackId === exportTargetPack.pack_id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                导出到桌面
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 发布到 GitHub 单一总仓（moondock-packs）弹窗 */}
      {publishingPack && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !pubBusy && setPublishingPack(null)}
        >
          <div
            className="w-full max-w-[500px] rounded-xl bg-[#141417] border border-white/[0.1] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[15px] font-medium text-zinc-100 truncate">
                  发布资源包在线更新 · {publishingPack.name}
                </h2>
                <InfoHint text="自动在你的 GitHub 账号下创建并维护公开总仓 moondock-packs，上传 Release 并生成 SHA-256 校验清单。" />
              </div>
              <button
                type="button"
                disabled={pubBusy}
                onClick={() => setPublishingPack(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              {!ghSession?.logged_in ? (
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.07] p-4 space-y-3">
                  <div className="text-[12px] text-zinc-300 leading-relaxed">
                    开启在线更新需要共用「支持与反馈」中的 GitHub 登录态，登录后 MoonDock 会自动为你创建并维护{" "}
                    <span className="font-mono text-zinc-100">moondock-packs</span> 总仓、上传 Release 并生成校验清单。
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPublishingPack(null);
                      onOpenSupport();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
                  >
                    前往「支持与反馈」登录 GitHub
                  </button>
                </div>
              ) : (
                <>
                  <div className="px-3 py-2 rounded-md bg-[#0D0D0F] border border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-zinc-400">目标发布总仓</span>
                    <span className="font-mono text-emerald-300">
                      {ghSession.user?.login}/moondock-packs
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] text-zinc-400">发布版本号</div>
                    <input
                      type="text"
                      value={pubVersion}
                      disabled={pubBusy}
                      onChange={(e) => setPubVersion(e.target.value)}
                      placeholder="例如 v1.0.0 或 v1.0.1"
                      className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] text-zinc-400">更新说明（可选）</div>
                    <textarea
                      rows={3}
                      value={pubChangelog}
                      disabled={pubBusy}
                      onChange={(e) => setPubChangelog(e.target.value)}
                      placeholder="例如：新增 2 个角色音色，优化了参考音频质量"
                      className="w-full px-3 py-2 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25 resize-none"
                    />
                  </div>
                </>
              )}

              {pubResult && (
                <div
                  className={cn(
                    "px-3 py-2.5 rounded-md border text-[11px] space-y-1.5 break-all",
                    pubResult.type === "ok"
                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                      : "bg-rose-500/10 border-rose-500/25 text-rose-300"
                  )}
                >
                  <div>{pubResult.text}</div>
                  {pubResult.releaseUrl && (
                    <a
                      href={pubResult.releaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 underline text-emerald-200"
                    >
                      查看 GitHub Release
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={pubBusy}
                onClick={() => setPublishingPack(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
              >
                关闭
              </button>
              {ghSession?.logged_in && (
                <button
                  type="button"
                  disabled={pubBusy || !pubVersion.trim()}
                  onClick={() => void handleRunPublish()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[12px] font-medium"
                >
                  {pubBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {pubBusy ? "正在打包上传..." : "一键发布到总仓"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 解锁音色原名弹窗 */}
      {unlockingPack && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !unlockBusy && setUnlockingPack(null)}
        >
          <div
            className="w-full max-w-[400px] rounded-xl bg-[#141417] border border-white/[0.1] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[14px] font-medium text-zinc-100 truncate">
                  解锁音色原名 · {unlockingPack.name}
                </h2>
                <InfoHint text="将校验本地每个音色文件的 SHA-256 哈希值并精确还原为原始文件名及配套配置。" />
              </div>
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => setUnlockingPack(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <input
                type="password"
                value={unlockPwd}
                disabled={unlockBusy}
                onChange={(e) => setUnlockPwd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleRunUnlock();
                }}
                placeholder="输入作者提供的解锁密码"
                className="w-full px-3 py-2 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
              />
              {unlockErr && (
                <div className="px-3 py-2 rounded-md bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300">
                  {unlockErr}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => setUnlockingPack(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
              >
                取消
              </button>
              <button
                type="button"
                disabled={unlockBusy || !unlockPwd.trim()}
                onClick={() => void handleRunUnlock()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[12px] font-medium"
              >
                {unlockBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {unlockBusy ? "校验还原中..." : "解锁并还原"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 移除资源包二次确认弹窗 */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingDelete(null)}
        >
          <div
            className="w-full max-w-[380px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-[14px] font-medium text-zinc-100">
                移除资源包
              </h3>
              <p className="text-[12px] text-zinc-400 mt-1.5 leading-relaxed">
                将删除{" "}
                <span className="text-zinc-200 font-medium">
                  {pendingDelete.visibility === "hidden"
                    ? "扩展素材包"
                    : pendingDelete.name}
                </span>{" "}
                对应的独立目录或文件，不会影响你的基础素材和其他资源包。
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingDelete.pack_id;
                  setPendingDelete(null);
                  onRemovePack(id);
                }}
                className="px-3 py-1.5 rounded-md bg-rose-500/85 hover:bg-rose-500 text-[12px] font-medium text-white"
              >
                确认移除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
