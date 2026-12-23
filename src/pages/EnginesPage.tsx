import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Stethoscope,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Loader2,
  RefreshCw,
  Download,
  Square,
  Trash2,
  FolderOpen,
  ExternalLink,
  Link2,
  X,
  RotateCcw,
  Search,
  KeyRound,
  Tv,
  Play,
  Rocket,
} from "lucide-react";
import { cn } from "../lib/utils";
import { InfoHint } from "../components/InfoHint";
import type { ToastTone } from "../components/ToastViewport";
import { MOSS_WORKFLOW_REQUIRED_NODES } from "../lib/comfyWorkflow";
import {
  formatSpeed,
  isModelDownloadActive,
  type ModelDownloadProgress,
  type VoiceModelCatalogItem,
} from "../lib/modelDownloader";
import {
  COMFYUI_RECOMMENDED_BUNDLES,
  DEFAULT_IMAGE_MODELS,
  DEFAULT_WORKFLOW_CATALOG,
  IMAGE_FACTIONS,
  cancelImageModelDownload,
  clearImageModelPart,
  fetchBilibiliUpInfo,
  isImageModelDownloadActive,
  loadCachedBilibiliUp,
  loadCivitaiApiKey,
  loadModelPathOverrides,
  pickComfyModelFile,
  pickComfyuiDir,
  saveCivitaiApiKey,
  saveModelPathOverride,
  scanComfyModels,
  searchOnlineModels,
  startImageModelDownload,
  syncModelPathOverridesToDisk,
  type BilibiliUpInfo,
  type ImageModelCatalogItem,
  type ImageModelDownloadProgress,
  type ImageModelFactionId,
  type OnlineModelResult,
  type OnlineSearchProvider,
  type ScanComfyModelsResult,
} from "../lib/imageModelsCatalog";

const RECOMMENDED_BILI_UP_UID = "3706955862378568";
const RECOMMENDED_BILI_UP_SPACE = `https://space.bilibili.com/${RECOMMENDED_BILI_UP_UID}`;

export type EngineGroupTab = "comfyui" | "voice" | "image" | "workflows";
type VoiceEngineId = "breeze-tts-2";

interface EnginesPageProps {
  activeGroup?: EngineGroupTab;
  onActiveGroupChange?: (tab: EngineGroupTab) => void;
  comfyUrl: string;
  onComfyUrlChange: (url: string) => void;
  comfyRootDir: string;
  onComfyRootDirChange: (dir: string) => void;
  comfyConnected: boolean;
  onComfyConnectedChange: (connected: boolean) => void;
  comfyLauncherPath?: string;
  comfyLauncherIcon?: string;
  launchingComfy?: boolean;
  onPickComfyLauncher?: () => void;
  onClearComfyLauncher?: () => void;
  onLaunchComfy?: () => void;
  voiceRootDir: string;
  onVoiceRootDirChange: (dir: string) => void;
  onVoiceModelsUpdated?: () => void;
  modelCatalog?: VoiceModelCatalogItem[];
  modelDownloadProgress?: ModelDownloadProgress | null;
  onStartModelDownload?: (
    modelId: string,
    sourcePreference?: string,
    customUrl?: string
  ) => Promise<void>;
  onCancelModelDownload?: () => Promise<void>;
  onClearModelPart?: (modelId: string) => Promise<void>;
  imageModelDownloadProgress?: ImageModelDownloadProgress | null;
  proxyUrl?: string;
  onToast?: (tone: ToastTone, text: string) => void;
  onAppendLog: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

interface CheckItem {
  id: string;
  status: "ok" | "warn" | "error";
  text: string;
}

interface VoiceModelInfo {
  name: string;
  rel_path: string;
  full_path: string;
  size_bytes: number;
  active: boolean;
}

interface VoiceScanResult {
  root_dir: string;
  models_dir: string;
  server_json_path: string | null;
  active_model_path: string | null;
  models: VoiceModelInfo[];
  error: string | null;
}

interface RustComfyAuditResult {
  reachable: boolean;
  gpu_name: string | null;
  error: string | null;
  nodes: Array<{
    class_type: string;
    exists: boolean;
    error: string | null;
  }>;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function openExternalLink(url: string) {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export const EnginesPage: React.FC<EnginesPageProps> = ({
  activeGroup: controlledGroup,
  onActiveGroupChange,
  comfyUrl,
  onComfyUrlChange,
  comfyRootDir,
  onComfyRootDirChange,
  comfyConnected,
  onComfyConnectedChange,
  comfyLauncherPath = "",
  comfyLauncherIcon = "",
  launchingComfy = false,
  onPickComfyLauncher,
  onClearComfyLauncher,
  onLaunchComfy,
  voiceRootDir,
  onVoiceRootDirChange,
  onVoiceModelsUpdated,
  modelCatalog = [],
  modelDownloadProgress = null,
  onStartModelDownload,
  onCancelModelDownload,
  onClearModelPart,
  imageModelDownloadProgress = null,
  proxyUrl,
  onToast,
  onAppendLog,
}) => {
  const [internalGroup, setInternalGroup] = useState<EngineGroupTab>(
    controlledGroup ?? "comfyui"
  );
  const activeGroup = controlledGroup ?? internalGroup;
  const setActiveGroup = (next: EngineGroupTab) => {
    setInternalGroup(next);
    onActiveGroupChange?.(next);
  };
  const [activeVoiceEngine, setActiveVoiceEngine] =
    useState<VoiceEngineId>("breeze-tts-2");
  const [imageSubView, setImageSubView] = useState<"catalog" | "search">("catalog");
  const [activeFaction, setActiveFaction] = useState<ImageModelFactionId>("moss");
  const [imageSourcePref, setImageSourcePref] = useState<string>("auto");

  // 推荐 B 站 UP 主自制整合包信息
  const [biliUpInfo, setBiliUpInfo] = useState<BilibiliUpInfo | null>(() =>
    loadCachedBilibiliUp(RECOMMENDED_BILI_UP_UID)
  );
  const [biliUpAvatarErr, setBiliUpAvatarErr] = useState(false);

  // 在线搜模（魔搭 / Civitai / Civitai Red）
  const [searchProvider, setSearchProvider] =
    useState<OnlineSearchProvider>("modelscope");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchModelType, setSearchModelType] = useState("all");
  const [civitaiKey, setCivitaiKey] = useState(() => loadCivitaiApiKey());
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [onlineResults, setOnlineResults] = useState<OnlineModelResult[]>([]);
  const [onlineSearchErr, setOnlineSearchErr] = useState("");
  const [hasSearchedOnline, setHasSearchedOnline] = useState(false);

  // ComfyUI 体检
  const [checking, setChecking] = useState(false);
  const [checkResults, setCheckResults] = useState<CheckItem[] | null>(null);
  const [checkNote, setCheckNote] = useState<string>("");

  // 语音模型扫描与下载
  const [scanningModels, setScanningModels] = useState(false);
  const [voiceScan, setVoiceScan] = useState<VoiceScanResult | null>(null);
  const [sourcePref, setSourcePref] = useState<string>("auto");
  const [customUrl, setCustomUrl] = useState<string>("");

  // 图像模型扫描、下载与手动路径指定
  const [scanningImgModels, setScanningImgModels] = useState(false);
  const [imgScan, setImgScan] = useState<ScanComfyModelsResult | null>(null);
  const [startingImageModelId, setStartingImageModelId] = useState<string | null>(
    null
  );
  const [modelOverrides, setModelOverrides] = useState<Record<string, string>>(() =>
    loadModelPathOverrides()
  );
  const [assigningModel, setAssigningModel] =
    useState<ImageModelCatalogItem | null>(null);
  const [assignInput, setAssignInput] = useState("");

  const isVoiceDownloading = isModelDownloadActive(modelDownloadProgress);
  const isImageDownloading =
    isImageModelDownloadActive(imageModelDownloadProgress) ||
    Boolean(startingImageModelId);
  const activeImageDownloadId = isImageModelDownloadActive(
    imageModelDownloadProgress
  )
    ? imageModelDownloadProgress?.model_id || startingImageModelId
    : startingImageModelId;

  const presetFilenameSet = new Set(
    modelCatalog.map((item) => item.filename.toLowerCase())
  );
  const customLocalModels = (voiceScan?.models ?? []).filter(
    (m) => !presetFilenameSet.has(m.name.toLowerCase())
  );

  const imgStatusMap = useMemo(() => {
    const map: Record<string, ScanComfyModelsResult["statuses"][number]> = {};
    for (const s of imgScan?.statuses ?? []) {
      map[s.id] = s;
    }
    return map;
  }, [imgScan]);

  const modelById = useMemo(() => {
    const map: Record<string, ImageModelCatalogItem> = {};
    for (const m of DEFAULT_IMAGE_MODELS) {
      map[m.id] = m;
    }
    return map;
  }, []);

  const runVoiceScan = useCallback(
    async (dirToScan = voiceRootDir) => {
      const cleanDir = dirToScan.trim();
      if (!cleanDir) return;
      setScanningModels(true);
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const res = await invoke<VoiceScanResult>("scan_voice_models", {
          rootDir: cleanDir,
        });
        setVoiceScan(res);
        onVoiceModelsUpdated?.();
        if (res.error) {
          onAppendLog("tts", "warn", `扫描语音模型目录失败: ${res.error}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setVoiceScan({
          root_dir: cleanDir,
          models_dir: "",
          server_json_path: null,
          active_model_path: null,
          models: [],
          error: `仅在桌面端支持本地目录扫描（${msg}）`,
        });
      } finally {
        setScanningModels(false);
      }
    },
    [voiceRootDir, onVoiceModelsUpdated, onAppendLog]
  );

  const runImageModelsScan = useCallback(
    async (
      rootToScan = comfyRootDir,
      overridesToUse = modelOverrides
    ) => {
      const clean = rootToScan.trim();
      if (!clean) {
        setImgScan(null);
        return;
      }
      setScanningImgModels(true);
      try {
        const res = await scanComfyModels(
          clean,
          DEFAULT_IMAGE_MODELS,
          overridesToUse
        );
        setImgScan(res);
      } catch {
        // 非桌面预览静默忽略
      } finally {
        setScanningImgModels(false);
      }
    },
    [comfyRootDir, modelOverrides]
  );

  useEffect(() => {
    void runVoiceScan(voiceRootDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void runImageModelsScan(comfyRootDir, modelOverrides);
  }, [comfyRootDir, modelOverrides, runImageModelsScan]);

  // 静默拉取推荐 B 站 UP 主头像与名称
  useEffect(() => {
    let cancelled = false;
    void fetchBilibiliUpInfo(RECOMMENDED_BILI_UP_UID)
      .then((info) => {
        if (!cancelled) {
          setBiliUpInfo(info);
          setBiliUpAvatarErr(false);
        }
      })
      .catch(() => {
        // 离线或接口受限时保留本地缓存/默认展示
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDownloadVoiceModel = async (modelId: string) => {
    if (!onStartModelDownload || isVoiceDownloading) return;
    try {
      await onStartModelDownload(
        modelId,
        sourcePref,
        sourcePref === "custom" ? customUrl.trim() : undefined
      );
      onToast?.("success", "语音模型下载完成并已激活");
      await runVoiceScan(voiceRootDir);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.(msg.includes("暂停") || msg.includes("取消") ? "info" : "error", msg);
    }
  };

  const handlePickComfyDir = async () => {
    try {
      const picked = await pickComfyuiDir();
      if (picked) {
        onComfyRootDirChange(picked);
        onToast?.("success", `已绑定 ComfyUI 目录：${picked}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast?.("error", msg);
    }
  };

  const handleStartImageDownload = async (model: ImageModelCatalogItem) => {
    if (isImageDownloading) return;
    if (!comfyRootDir.trim()) {
      onToast?.("info", "请先在「ComfyUI」页绑定本地 ComfyUI 目录");
      setActiveGroup("comfyui");
      return;
    }
    setStartingImageModelId(model.id);
    onAppendLog("comfy", "info", `[图像模型] 开始下载 ${model.name} -> ${model.bucket}/${model.targetRelPath}`);
    try {
      const rel = await startImageModelDownload({
        comfyRoot: comfyRootDir,
        model,
        sourcePreference: imageSourcePref,
        proxyUrl: proxyUrl || null,
      });
      onToast?.("success", `「${model.name}」已下载就绪`);
      onAppendLog("comfy", "info", `[图像模型] 下载完成: ${rel}`);
      await runImageModelsScan(comfyRootDir, modelOverrides);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isPaused = msg.includes("暂停") || msg.includes("取消");
      onToast?.(isPaused ? "info" : "error", msg);
      onAppendLog("comfy", isPaused ? "info" : "error", `[图像模型] ${msg}`);
      await runImageModelsScan(comfyRootDir, modelOverrides);
    } finally {
      setStartingImageModelId(null);
    }
  };

  const handleRunOnlineSearch = async () => {
    if (searchingOnline) return;
    setSearchingOnline(true);
    setOnlineSearchErr("");
    setHasSearchedOnline(true);
    try {
      const list = await searchOnlineModels({
        provider: searchProvider,
        query: searchQuery,
        modelType: searchProvider === "modelscope" ? undefined : searchModelType,
        apiKey: civitaiKey,
        proxyUrl: proxyUrl || null,
        page: 1,
      });
      setOnlineResults(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOnlineSearchErr(msg);
      setOnlineResults([]);
    } finally {
      setSearchingOnline(false);
    }
  };

  const handleDownloadOnlineModel = async (item: OnlineModelResult) => {
    if (!item.download_url) {
      void openExternalLink(item.page_url);
      return;
    }
    const safeFilename =
      item.filename.trim().replace(/[<>:"/\\|?*]/g, "_") ||
      `${item.id.replace(/[:/\\]/g, "_")}.safetensors`;
    const tempModel: ImageModelCatalogItem = {
      id: item.id,
      faction: "sdxl",
      subGroup: "在线下载",
      name: item.name,
      roleLabel: item.model_type || "模型",
      filename: safeFilename,
      bucket: item.bucket || "checkpoints",
      targetRelPath: safeFilename,
      approxBytes: item.size_bytes || 0,
      sources: [
        {
          id: item.provider,
          label:
            item.provider === "civitai_red"
              ? "Civitai Red"
              : item.provider === "civitai"
              ? "Civitai"
              : "魔搭 ModelScope",
          region: item.provider === "modelscope" ? "cn" : "global",
          url: item.download_url,
        },
      ],
    };
    await handleStartImageDownload(tempModel);
  };

  const handleCancelImageDownload = async () => {
    try {
      await cancelImageModelDownload();
      setStartingImageModelId(null);
      onToast?.("info", "已暂停下载（已保留断点）");
      await runImageModelsScan(comfyRootDir, modelOverrides);
    } catch (err) {
      onToast?.("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearImagePart = async (model: ImageModelCatalogItem) => {
    if (!comfyRootDir.trim()) return;
    try {
      const msg = await clearImageModelPart(comfyRootDir, model);
      onToast?.("info", msg);
      await runImageModelsScan(comfyRootDir, modelOverrides);
    } catch (err) {
      onToast?.("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenAssignModal = (model: ImageModelCatalogItem) => {
    const cur =
      modelOverrides[model.id] ||
      imgStatusMap[model.id]?.resolved_path ||
      model.targetRelPath.replace(/\//g, "\\");
    setAssigningModel(model);
    setAssignInput(cur);
  };

  const handleBrowseAssignFile = async () => {
    if (!assigningModel) return;
    try {
      const picked = await pickComfyModelFile(comfyRootDir, assigningModel.bucket);
      if (picked) {
        setAssignInput(picked);
      }
    } catch (err) {
      onToast?.("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveAssign = () => {
    if (!assigningModel) return;
    const next = saveModelPathOverride(assigningModel.id, assignInput.trim());
    setModelOverrides(next);
    void syncModelPathOverridesToDisk(voiceRootDir, next);
    onToast?.(
      "success",
      assignInput.trim()
        ? `已指定「${assigningModel.name}」路径（已同步至侧车与酒馆）`
        : `已恢复「${assigningModel.name}」默认路径`
    );
    setAssigningModel(null);
  };

  const handleResetAssign = () => {
    if (!assigningModel) return;
    const next = saveModelPathOverride(assigningModel.id, "");
    setModelOverrides(next);
    void syncModelPathOverridesToDisk(voiceRootDir, next);
    onToast?.("info", `已恢复「${assigningModel.name}」默认路径`);
    setAssigningModel(null);
  };

  const runComfyAudit = async () => {
    const base = comfyUrl.trim().replace(/\/+$/, "");
    if (!base) return;
    setChecking(true);
    setCheckResults(null);
    setCheckNote("");

    const results: CheckItem[] = [];
    const nodeNames = MOSS_WORKFLOW_REQUIRED_NODES.map((n) => n.classType);

    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const audit = await invoke<RustComfyAuditResult>("audit_comfyui", {
        args: { origin: base, nodes: nodeNames },
      });

      if (!audit.reachable) {
        onComfyConnectedChange(false);
        const errMsg = audit.error || "连接被拒绝或超时";
        results.push({
          id: "unreachable",
          status: "error",
          text: `无法连接到 ${base}（${errMsg}）`,
        });
        setCheckNote("请确认 ComfyUI 已启动并监听对应端口（默认 8188）");
        onAppendLog("comfy", "error", `ComfyUI 体检未连通 ${base}: ${errMsg}`);
      } else {
        onComfyConnectedChange(true);
        results.push({
          id: "stats",
          status: "ok",
          text: `/system_stats 连通正常（${audit.gpu_name || "已就绪"}）`,
        });

        let missingCount = 0;
        for (const item of audit.nodes) {
          const meta = MOSS_WORKFLOW_REQUIRED_NODES.find(
            (n) => n.classType === item.class_type
          );
          const label = meta?.label || item.class_type;
          if (item.exists) {
            results.push({
              id: item.class_type,
              status: "ok",
              text: `${label} 已就绪`,
            });
          } else {
            missingCount += 1;
            results.push({
              id: item.class_type,
              status: item.error ? "warn" : "error",
              text: item.error
                ? `节点校验异常：${item.class_type}（${item.error}）`
                : `缺少工作流节点：${label}`,
            });
          }
        }

        const summary =
          missingCount === 0
            ? `全部 ${nodeNames.length} 项必备节点均已就绪`
            : `检测到 ${missingCount} 项节点未就绪`;
        setCheckNote(summary);
        onAppendLog(
          "comfy",
          missingCount === 0 ? "info" : "warn",
          `ComfyUI 体检完成 (${base})：${summary}`
        );
      }

      setCheckResults(results);
      setChecking(false);
      return;
    } catch {
      // 浏览器预览降级
    }

    try {
      const statsRes = await fetch(`${base}/system_stats`);
      if (!statsRes.ok) throw new Error(`HTTP ${statsRes.status}`);
      onComfyConnectedChange(true);
      results.push({ id: "stats", status: "ok", text: "/system_stats 连通正常" });
      setCheckNote("浏览器预览模式已连通");
    } catch (err) {
      onComfyConnectedChange(false);
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        id: "unreachable",
        status: "error",
        text: `无法连接到 ${base}（${msg}）`,
      });
    } finally {
      setCheckResults(results);
      setChecking(false);
    }
  };

  // 当前派系下的图像模型（按 subGroup 分组）
  const factionModels = useMemo(() => {
    return DEFAULT_IMAGE_MODELS.filter((m) => m.faction === activeFaction);
  }, [activeFaction]);

  const factionGrouped = useMemo(() => {
    const map = new Map<string, ImageModelCatalogItem[]>();
    for (const m of factionModels) {
      const list = map.get(m.subGroup) ?? [];
      list.push(m);
      map.set(m.subGroup, list);
    }
    return Array.from(map.entries());
  }, [factionModels]);

  // 手动指定弹窗中的本地候选文件
  const assignCandidates = useMemo(() => {
    if (!assigningModel || !imgScan?.bucket_files) return [];
    const buckets = [assigningModel.bucket, ...(assigningModel.compatBuckets ?? [])];
    const set = new Set<string>();
    for (const b of buckets) {
      for (const rel of imgScan.bucket_files[b] ?? []) {
        set.add(rel);
      }
    }
    return Array.from(set).sort();
  }, [assigningModel, imgScan]);

  return (
    <div className="space-y-5">
      {/* 顶栏：标题 + 四大分组分段切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          引擎与扩展
        </h1>

        <div className="inline-flex items-center p-1 rounded-lg bg-[#141417] border border-white/[0.07]">
          {(
            [
              { id: "comfyui", label: "ComfyUI" },
              { id: "voice", label: "语音引擎" },
              { id: "image", label: "图像引擎" },
              { id: "workflows", label: "工作流" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveGroup(tab.id)}
              className={cn(
                "px-3 py-1 rounded-md text-[12px] transition-colors",
                activeGroup === tab.id
                  ? "bg-white/[0.11] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ==================== 1. ComfyUI 检测与安装 ==================== */}
      {activeGroup === "comfyui" && (
        <div className="space-y-4">
          <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[14px] font-medium text-zinc-100">
                  ComfyUI 连接与体检
                </h2>
                <InfoHint text="连接本机或局域网 ComfyUI（默认端口 8188），校验工作流所需的全部必备节点是否已安装。" />
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] font-mono text-[10px] text-zinc-400">
                  <span
                    className={cn(
                      "w-1.5 h-1.5 rounded-full",
                      comfyConnected ? "bg-emerald-400" : "bg-zinc-600"
                    )}
                  />
                  {comfyConnected ? "已连接" : "未连接"}
                </span>
              </div>

              <button
                type="button"
                disabled={checking}
                onClick={() => void runComfyAudit()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[12px] font-medium transition-colors"
              >
                {checking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Stethoscope className="w-3.5 h-3.5" />
                )}
                {checking ? "检测中..." : "一键体检"}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label className="text-[11px] text-zinc-400">服务地址</label>
                <input
                  type="text"
                  value={comfyUrl}
                  onChange={(e) => onComfyUrlChange(e.target.value)}
                  placeholder="http://127.0.0.1:8188"
                  className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] text-zinc-400">
                    本地 ComfyUI 根目录
                  </label>
                  <InfoHint text="绑定包含 models/ 文件夹的 ComfyUI 根目录后，即可在「图像引擎」和「工作流」里自动识别已装模型并一键直落对应子目录。" />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={comfyRootDir}
                    onChange={(e) => onComfyRootDirChange(e.target.value)}
                    placeholder="选择或输入 ComfyUI 根目录"
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickComfyDir()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-zinc-200 transition-colors shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    选择
                  </button>
                </div>
              </div>
            </div>

            {/* 常用 ComfyUI 启动器快捷代启 */}
            <div className="rounded-lg bg-[#0D0D0F] border border-dashed border-white/[0.1] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {comfyLauncherPath && comfyLauncherIcon ? (
                  <img
                    src={comfyLauncherIcon}
                    alt=""
                    className="w-6 h-6 rounded object-contain shrink-0"
                  />
                ) : (
                  <Rocket className="w-4 h-4 text-zinc-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-[12px] text-zinc-200 truncate">
                    {comfyLauncherPath
                      ? `常用启动器：${(
                          comfyLauncherPath.split(/[\\/]/).pop() || comfyLauncherPath
                        ).replace(/\.lnk$/i, "")}`
                      : "常用 ComfyUI 启动器（支持拖入快捷方式 / .exe / .bat）"}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate">
                    {comfyLauncherPath
                      ? comfyLauncherPath.replace(/\.lnk$/i, "")
                      : "拖入启动器或快捷方式即可自动识别目录，并在未连接时由月坞一键代启"}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {comfyLauncherPath && onLaunchComfy && (
                  <button
                    type="button"
                    disabled={launchingComfy || comfyConnected}
                    onClick={onLaunchComfy}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors disabled:opacity-50",
                      comfyConnected
                        ? "bg-white/[0.04] text-zinc-500 border border-white/[0.06]"
                        : "bg-zinc-100 text-zinc-950 hover:bg-white"
                    )}
                  >
                    {launchingComfy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : comfyConnected ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400/80" />
                    ) : (
                      <Play className="w-3 h-3 fill-current" />
                    )}
                    {comfyConnected ? "已运行" : "一键启动"}
                  </button>
                )}
                {onPickComfyLauncher && (
                  <button
                    type="button"
                    onClick={onPickComfyLauncher}
                    className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] text-zinc-200 transition-colors"
                  >
                    {comfyLauncherPath ? "更换" : "选择文件"}
                  </button>
                )}
                {comfyLauncherPath && onClearComfyLauncher && (
                  <button
                    type="button"
                    onClick={onClearComfyLauncher}
                    title="移除启动器绑定"
                    className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {checkResults && (
              <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3.5 space-y-2">
                {checkResults.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start gap-2 text-[12px]"
                  >
                    {item.status === "ok" ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : item.status === "warn" ? (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <span
                      className={cn(
                        item.status === "ok"
                          ? "text-zinc-200"
                          : item.status === "warn"
                          ? "text-amber-300"
                          : "text-rose-300"
                      )}
                    >
                      {item.text}
                    </span>
                  </div>
                ))}
                {checkNote && (
                  <div className="pt-2 border-t border-white/[0.05] text-[11px] text-zinc-400">
                    {checkNote}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 推荐 B 站 UP 主自制整合包 */}
          <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-medium text-zinc-100">
                推荐 B 站 UP 主自制
              </h2>
              <InfoHint text="点击进入 UP 主主页查找其自制的 ComfyUI 整合包与最新更新。" />
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => void openExternalLink(biliUpInfo?.space_url || RECOMMENDED_BILI_UP_SPACE)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  void openExternalLink(biliUpInfo?.space_url || RECOMMENDED_BILI_UP_SPACE);
                }
              }}
              className="rounded-lg bg-[#0D0D0F] hover:bg-white/[0.03] border border-white/[0.07] hover:border-white/[0.15] p-3.5 flex items-center justify-between gap-3.5 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-full bg-white/[0.06] border border-white/[0.1] overflow-hidden flex items-center justify-center shrink-0">
                  {biliUpInfo?.face && !biliUpAvatarErr ? (
                    <img
                      src={biliUpInfo.face}
                      alt={biliUpInfo.name}
                      referrerPolicy="no-referrer"
                      onError={() => setBiliUpAvatarErr(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Tv className="w-5 h-5 text-zinc-400" />
                  )}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-zinc-100 truncate">
                      {biliUpInfo?.name || "B 站 UP 主自制整合包"}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] shrink-0">
                      B站 UP 主
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    {biliUpInfo?.sign || "点击前往 B 站主页查找自制 ComfyUI 整合包"}
                  </div>
                </div>
              </div>

              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-white/[0.06] text-[11px] text-zinc-200 shrink-0">
                前往主页
                <ExternalLink className="w-3 h-3" />
              </span>
            </div>
          </section>

          {/* 精简 ComfyUI 整合包推荐 */}
          <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-medium text-zinc-100">
                推荐整合包
              </h2>
              <InfoHint text="尚未安装 ComfyUI 时可直接选用以下两套稳定精简方案，均支持局域网访问。" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {COMFYUI_RECOMMENDED_BUNDLES.map((b) => (
                <div
                  key={b.id}
                  className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-zinc-100 truncate">
                        {b.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300 shrink-0">
                        {b.badge}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 truncate">
                      {b.features}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openExternalLink(b.url)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[11px] text-zinc-200 transition-colors shrink-0"
                  >
                    前往
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ==================== 2. 语音引擎（支持二级目录） ==================== */}
      {activeGroup === "voice" && (
        <div className="space-y-4">
          {/* 二级语音引擎目录 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveVoiceEngine("breeze-tts-2")}
              className={cn(
                "px-3 py-1.5 rounded-lg border text-[12px] transition-colors",
                activeVoiceEngine === "breeze-tts-2"
                  ? "bg-white/[0.09] border-white/[0.18] text-zinc-50 font-medium"
                  : "bg-[#141417] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
              )}
            >
              Breeze TTS 2
            </button>
            <span className="px-2.5 py-1.5 rounded-lg border border-dashed border-white/[0.07] text-[11px] text-zinc-600 select-none">
              更多语音引擎扩展位
            </span>
          </div>

          {activeVoiceEngine === "breeze-tts-2" && (
            <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-4">
              {/* 本地路径与源策略 */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-7 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <label className="text-[11px] text-zinc-400">
                      MoonVoice 数据根目录
                    </label>
                    <InfoHint text="存放 backend/models、sidecar 与 data 的根目录；绿色整合包运行时会自动锁定同级目录。" />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={voiceRootDir}
                      onChange={(e) => onVoiceRootDirChange(e.target.value)}
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                    <button
                      type="button"
                      disabled={scanningModels}
                      onClick={() => void runVoiceScan(voiceRootDir)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-zinc-200 transition-colors shrink-0"
                    >
                      <RefreshCw
                        className={cn(
                          "w-3.5 h-3.5",
                          scanningModels && "animate-spin"
                        )}
                      />
                      扫描
                    </button>
                  </div>
                </div>

                <div className="md:col-span-5 space-y-1.5">
                  <label className="text-[11px] text-zinc-400">下载源策略</label>
                  <select
                    value={sourcePref}
                    onChange={(e) => setSourcePref(e.target.value)}
                    disabled={isVoiceDownloading}
                    className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none"
                  >
                    <option value="auto" className="bg-[#141417]">
                      自动（优先国内魔搭免梯）
                    </option>
                    <option value="modelscope" className="bg-[#141417]">
                      魔搭 ModelScope（国内免梯）
                    </option>
                    <option value="hf-mirror" className="bg-[#141417]">
                      HF-Mirror（国内镜像）
                    </option>
                    <option value="huggingface" className="bg-[#141417]">
                      HuggingFace 官方
                    </option>
                    <option value="custom" className="bg-[#141417]">
                      自定义直链 URL
                    </option>
                  </select>
                </div>
              </div>

              {sourcePref === "custom" && (
                <input
                  type="text"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="输入 .gguf 文件直链 (https://...)"
                  className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                />
              )}

              {/* Breeze TTS 2 四档模型网格 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {modelCatalog.map((item) => {
                  const isThisDl =
                    isVoiceDownloading &&
                    modelDownloadProgress?.model_id === item.id;
                  const pct = isThisDl
                    ? Math.round(modelDownloadProgress?.percent ?? 0)
                    : 0;
                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "rounded-lg bg-[#0D0D0F] border p-3.5 flex flex-col justify-between gap-2.5",
                        item.installed
                          ? "border-emerald-500/25"
                          : "border-white/[0.06]"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-medium text-zinc-100 truncate">
                              {item.name}
                            </span>
                            {item.recommended && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] shrink-0">
                                推荐
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-500 mt-0.5">
                            {formatBytes(
                              item.installed
                                ? item.installed_bytes
                                : item.approx_bytes
                            )}{" "}
                            · 显存 {item.vram_hint}
                          </div>
                        </div>

                        {item.installed ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            已就位
                          </span>
                        ) : isThisDl ? (
                          <button
                            type="button"
                            onClick={() => void onCancelModelDownload?.()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-zinc-200 shrink-0"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            暂停
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.partial_bytes > 0 && onClearModelPart && (
                              <button
                                type="button"
                                title="清理未完成的断点缓存"
                                onClick={() => void onClearModelPart(item.id)}
                                className="p-1.5 rounded bg-white/[0.05] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isVoiceDownloading}
                              onClick={() => void handleDownloadVoiceModel(item.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[11px] font-medium transition-colors"
                            >
                              <Download className="w-3 h-3" />
                              {item.partial_bytes > 0 ? "续传" : "下载"}
                            </button>
                          </div>
                        )}
                      </div>

                      {isThisDl && (
                        <div className="space-y-1">
                          <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                            <div
                              className="h-full bg-zinc-100 transition-all duration-300"
                              style={{ width: `${Math.max(3, pct)}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                            <span className="truncate">
                              {modelDownloadProgress?.source_label} ·{" "}
                              {formatSpeed(modelDownloadProgress?.speed_bps ?? 0)}
                            </span>
                            <span>{pct}%</span>
                          </div>
                        </div>
                      )}

                      {!item.installed && !isThisDl && item.partial_bytes > 0 && (
                        <div className="font-mono text-[10px] text-amber-300/85">
                          已缓存断点 {formatBytes(item.partial_bytes)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {customLocalModels.length > 0 && (
                <div className="pt-3 border-t border-white/[0.06] space-y-2">
                  <div className="text-[11px] text-zinc-400">
                    本机其他自定义模型 ({customLocalModels.length})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {customLocalModels.map((m) => (
                      <span
                        key={m.rel_path}
                        className="px-2.5 py-1 rounded-md bg-[#0D0D0F] border border-white/[0.06] font-mono text-[11px] text-zinc-300"
                      >
                        {m.name} ({formatBytes(m.size_bytes)})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ==================== 3. 图像引擎（四大派系 + 在线搜模） ==================== */}
      {activeGroup === "image" && (
        <div className="space-y-4">
          {/* 子模式切换：精选派系库 / 在线搜模 */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#141417] border border-white/[0.07] mr-1">
                <button
                  type="button"
                  onClick={() => setImageSubView("catalog")}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[12px] transition-colors",
                    imageSubView === "catalog"
                      ? "bg-white/[0.11] text-zinc-50 font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  精选派系
                </button>
                <button
                  type="button"
                  onClick={() => setImageSubView("search")}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px] transition-colors",
                    imageSubView === "search"
                      ? "bg-white/[0.11] text-zinc-50 font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  <Search className="w-3 h-3" />
                  在线搜模
                </button>
              </div>

              {imageSubView === "catalog" &&
                IMAGE_FACTIONS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFaction(f.id)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg border text-[12px] transition-colors",
                      activeFaction === f.id
                        ? "bg-white/[0.1] border-white/[0.2] text-zinc-50 font-medium"
                        : "bg-[#141417] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
            </div>

            {imageSubView === "catalog" && (
              <div className="flex items-center gap-2">
                <select
                  value={imageSourcePref}
                  onChange={(e) => setImageSourcePref(e.target.value)}
                  disabled={isImageDownloading}
                  className="px-2.5 py-1.5 rounded-md bg-[#141417] border border-white/[0.08] text-[11px] text-zinc-200 focus:outline-none"
                >
                  <option value="auto" className="bg-[#141417]">
                    自动（优先国内免梯）
                  </option>
                  <option value="hf-mirror" className="bg-[#141417]">
                    HF-Mirror 国内免梯
                  </option>
                  <option value="modelscope" className="bg-[#141417]">
                    魔搭 ModelScope
                  </option>
                  <option value="huggingface" className="bg-[#141417]">
                    HuggingFace 官方
                  </option>
                </select>

                <button
                  type="button"
                  disabled={scanningImgModels}
                  onClick={() => void runImageModelsScan(comfyRootDir, modelOverrides)}
                  title="重新扫描 ComfyUI 模型目录"
                  className="p-1.5 rounded-md bg-[#141417] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 transition-colors"
                >
                  <RefreshCw
                    className={cn("w-3.5 h-3.5", scanningImgModels && "animate-spin")}
                  />
                </button>
              </div>
            )}
          </div>

          {!comfyRootDir.trim() && (
            <div className="rounded-lg bg-[#141417] border border-white/[0.07] px-4 py-3 flex items-center justify-between gap-3 text-[12px]">
              <span className="text-zinc-400">
                尚未绑定本地 ComfyUI 目录，绑定后即可自动检测并一键下载模型到对应文件夹
              </span>
              <button
                type="button"
                onClick={() => void handlePickComfyDir()}
                className="px-3 py-1 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[11px] font-medium shrink-0"
              >
                立即绑定目录
              </button>
            </div>
          )}

          {/* 在线搜模视图（魔搭 / Civitai / Civitai Red） */}
          {imageSubView === "search" ? (
            <div className="space-y-4">
              <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0D0D0F] border border-white/[0.07]">
                    {(
                      [
                        { id: "modelscope", label: "魔搭 ModelScope" },
                        { id: "civitai", label: "Civitai 常规" },
                        { id: "civitai_red", label: "Civitai Red" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSearchProvider(p.id)}
                        className={cn(
                          "px-2.5 py-1 rounded-md text-[12px] transition-colors",
                          searchProvider === p.id
                            ? p.id === "civitai_red"
                              ? "bg-rose-500/20 text-rose-200 font-medium"
                              : "bg-white/[0.11] text-zinc-50 font-medium"
                            : "text-zinc-400 hover:text-zinc-200"
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {searchProvider !== "modelscope" && (
                    <div className="flex items-center gap-2">
                      <select
                        value={searchModelType}
                        onChange={(e) => setSearchModelType(e.target.value)}
                        className="px-2.5 py-1 rounded-md bg-[#09090B] border border-white/[0.08] text-[11px] text-zinc-200 focus:outline-none"
                      >
                        <option value="all" className="bg-[#141417]">
                          全部类型
                        </option>
                        <option value="Checkpoint" className="bg-[#141417]">
                          Checkpoint 底模
                        </option>
                        <option value="LORA" className="bg-[#141417]">
                          LoRA
                        </option>
                        <option value="VAE" className="bg-[#141417]">
                          VAE
                        </option>
                        <option value="Controlnet" className="bg-[#141417]">
                          ControlNet
                        </option>
                      </select>

                      <button
                        type="button"
                        onClick={() => setShowKeyInput((v) => !v)}
                        className={cn(
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] transition-colors",
                          civitaiKey
                            ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                            : "bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]"
                        )}
                      >
                        <KeyRound className="w-3 h-3" />
                        {civitaiKey ? "已设 Key" : "API Key"}
                      </button>
                      <InfoHint text="国内搜索 Civitai / Civitai Red 需在「设置 → 更新与加速」配置代理；搜索 Red 完整内容或下载受限模型建议填写 Civitai 账号 API Key。" />
                    </div>
                  )}
                </div>

                {searchProvider !== "modelscope" && showKeyInput && (
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={civitaiKey}
                      onChange={(e) => {
                        setCivitaiKey(e.target.value);
                        saveCivitaiApiKey(e.target.value);
                      }}
                      placeholder="粘贴 Civitai API Key（仅保存在本机，可选）"
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                    />
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRunOnlineSearch();
                    }}
                    placeholder={
                      searchProvider === "modelscope"
                        ? "搜索魔搭模型（如 moss / flux / sdxl / lora）..."
                        : "搜索 Civitai 模型（如 illustrious / animagine / moss）..."
                    }
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/25"
                  />
                  <button
                    type="button"
                    disabled={searchingOnline}
                    onClick={() => void handleRunOnlineSearch()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[12px] font-medium shrink-0"
                  >
                    {searchingOnline ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    搜索
                  </button>
                </div>

                {onlineSearchErr && (
                  <div className="px-3 py-2 rounded-md bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300">
                    {onlineSearchErr}
                  </div>
                )}
              </section>

              {/* 搜索结果网格 */}
              {onlineResults.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {onlineResults.map((item) => {
                    const isThisDl =
                      isImageDownloading && activeImageDownloadId === item.id;
                    const pct = isThisDl
                      ? Math.round(imageModelDownloadProgress?.percent ?? 0)
                      : 0;
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl bg-[#141417] border border-white/[0.07] p-3.5 flex flex-col justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-3">
                          {item.cover_url ? (
                            <img
                              src={item.cover_url}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              className="w-14 h-14 rounded-lg object-cover bg-[#0D0D0F] border border-white/[0.06] shrink-0"
                            />
                          ) : (
                            <div className="w-14 h-14 rounded-lg bg-[#0D0D0F] border border-white/[0.06] flex items-center justify-center text-[11px] text-zinc-500 shrink-0">
                              {item.model_type.slice(0, 4)}
                            </div>
                          )}

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-[13px] font-medium text-zinc-100 truncate">
                              {item.name}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-zinc-400">
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.05]">
                                {item.model_type}
                              </span>
                              {item.base_model && (
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.05]">
                                  {item.base_model}
                                </span>
                              )}
                              <span className="text-zinc-500 truncate">
                                by {item.author}
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-zinc-500 flex items-center gap-2">
                              {item.size_bytes > 0 && (
                                <span>{formatBytes(item.size_bytes)}</span>
                              )}
                              <span>→ models/{item.bucket}/</span>
                            </div>
                          </div>
                        </div>

                        {isThisDl && (
                          <div className="space-y-1">
                            <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                              <div
                                className="h-full bg-zinc-100 transition-all duration-300"
                                style={{ width: `${Math.max(3, pct)}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                              <span>
                                {formatSpeed(
                                  imageModelDownloadProgress?.speed_bps ?? 0
                                )}
                              </span>
                              <span>{pct}%</span>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-white/[0.05]">
                          <button
                            type="button"
                            onClick={() => void openExternalLink(item.page_url)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 transition-colors"
                          >
                            详情
                            <ExternalLink className="w-3 h-3" />
                          </button>

                          {item.download_url && (
                            isThisDl ? (
                              <button
                                type="button"
                                onClick={() => void handleCancelImageDownload()}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-zinc-200"
                              >
                                <Square className="w-2.5 h-2.5 fill-current" />
                                暂停
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isImageDownloading}
                                onClick={() => void handleDownloadOnlineModel(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[11px] font-medium transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                下载
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : hasSearchedOnline && !searchingOnline && !onlineSearchErr ? (
                <div className="rounded-xl bg-[#141417] border border-dashed border-white/[0.1] py-12 text-center text-[12px] text-zinc-500">
                  未搜索到相关模型，试试更换关键词或切换站点
                </div>
              ) : null}
            </div>
          ) : (
            /* 按子分组渲染精选派系模型网格 */
            <div className="space-y-4">
              {factionGrouped.map(([subGroup, items]) => (
                <section
                  key={subGroup}
                  className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[13px] font-medium text-zinc-100">
                        {subGroup}
                      </h3>
                      <span className="font-mono text-[11px] text-zinc-500">
                        {items.length}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {items.map((m) => {
                      const st = imgStatusMap[m.id];
                      const installed = Boolean(st?.installed);
                      const hasOverride = Boolean(modelOverrides[m.id]);
                      const isThisDl =
                        isImageDownloading && activeImageDownloadId === m.id;
                      const pct = isThisDl
                        ? Math.round(imageModelDownloadProgress?.percent ?? 0)
                        : 0;
                      const partialBytes = st?.partial_bytes ?? 0;

                      return (
                        <div
                          key={m.id}
                          className={cn(
                            "rounded-lg bg-[#0D0D0F] border p-3.5 flex flex-col justify-between gap-2.5",
                            installed
                              ? "border-emerald-500/25"
                              : "border-white/[0.06]"
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[13px] font-medium text-zinc-100 truncate">
                                  {m.name}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400 shrink-0">
                                  {m.roleLabel}
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-zinc-500 truncate">
                                {m.bucket}/{m.targetRelPath}
                              </div>
                              <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-500">
                                <span>
                                  {formatBytes(
                                    installed && st?.installed_bytes
                                      ? st.installed_bytes
                                      : m.approxBytes
                                  )}
                                </span>
                                {m.vramHint && <span>· {m.vramHint}</span>}
                                {hasOverride && (
                                  <span className="text-sky-400">· 已手动指定</span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isThisDl ? (
                                <button
                                  type="button"
                                  onClick={() => void handleCancelImageDownload()}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-zinc-200"
                                >
                                  <Square className="w-2.5 h-2.5 fill-current" />
                                  暂停
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenAssignModal(m)}
                                    title="手动指定本地已有模型路径"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 transition-colors"
                                  >
                                    <Link2 className="w-3 h-3" />
                                    指定
                                  </button>
                                  {!installed && partialBytes > 0 && (
                                    <button
                                      type="button"
                                      title="清理断点缓存"
                                      onClick={() => void handleClearImagePart(m)}
                                      className="p-1.5 rounded bg-white/[0.05] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 transition-colors"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                  {installed ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 pl-1">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      已就位
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isImageDownloading}
                                      onClick={() => void handleStartImageDownload(m)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 text-[11px] font-medium transition-colors"
                                    >
                                      <Download className="w-3 h-3" />
                                      {partialBytes > 0 ? "续传" : "下载"}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>

                          {isThisDl && (
                            <div className="space-y-1">
                              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full bg-zinc-100 transition-all duration-300"
                                  style={{ width: `${Math.max(3, pct)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                                <span className="truncate">
                                  {imageModelDownloadProgress?.source_label || "正在连接..."} ·{" "}
                                  {formatSpeed(
                                    imageModelDownloadProgress?.speed_bps ?? 0
                                  )}
                                </span>
                                <span>{pct}%</span>
                              </div>
                            </div>
                          )}

                          {!installed && !isThisDl && partialBytes > 0 && (
                            <div className="font-mono text-[10px] text-amber-300/85">
                              已缓存断点 {formatBytes(partialBytes)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== 4. 工作流（极简大分组，共享模型下载实时联动） ==================== */}
      {activeGroup === "workflows" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {DEFAULT_WORKFLOW_CATALOG.map((wf) => {
            const models = wf.modelIds
              .map((id) => modelById[id])
              .filter(Boolean);
            const readyCount = models.filter(
              (m) => imgStatusMap[m.id]?.installed
            ).length;
            const allReady = readyCount === models.length;

            return (
              <section
                key={wf.id}
                className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[14px] font-medium text-zinc-100">
                    {wf.name}
                  </h2>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full font-mono text-[10px] border",
                      allReady
                        ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                        : "bg-white/[0.04] border-white/[0.08] text-zinc-400"
                    )}
                  >
                    {readyCount} / {models.length} 就绪
                  </span>
                </div>

                <div className="space-y-2">
                  {models.map((m) => {
                    const st = imgStatusMap[m.id];
                    const installed = Boolean(st?.installed);
                    const partialBytes = st?.partial_bytes ?? 0;
                    const isThisDl =
                      isImageDownloading && activeImageDownloadId === m.id;
                    const pct = isThisDl
                      ? Math.round(imageModelDownloadProgress?.percent ?? 0)
                      : 0;

                    return (
                      <div
                        key={m.id}
                        className={cn(
                          "px-3 py-2 rounded-lg bg-[#0D0D0F] border text-[12px] space-y-1.5",
                          isThisDl
                            ? "border-sky-500/30"
                            : "border-white/[0.05]"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={cn(
                                "w-1.5 h-1.5 rounded-full shrink-0",
                                installed
                                  ? "bg-emerald-400"
                                  : isThisDl
                                  ? "bg-sky-400 animate-pulse"
                                  : "bg-amber-400"
                              )}
                            />
                            <span className="text-zinc-200 truncate">
                              {m.name}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isThisDl ? (
                              <button
                                type="button"
                                onClick={() => void handleCancelImageDownload()}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-zinc-200"
                              >
                                <Square className="w-2.5 h-2.5 fill-current" />
                                暂停
                              </button>
                            ) : installed ? (
                              <span className="text-[11px] text-emerald-400">
                                已就位
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenAssignModal(m)}
                                  className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 transition-colors"
                                >
                                  指定
                                </button>
                                <button
                                  type="button"
                                  disabled={isImageDownloading}
                                  onClick={() => void handleStartImageDownload(m)}
                                  className="px-2 py-0.5 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-45 text-[11px] font-medium transition-colors"
                                >
                                  {partialBytes > 0 ? "续传" : "下载"}
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {isThisDl && (
                          <div className="space-y-1 pt-0.5">
                            <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                              <div
                                className="h-full bg-zinc-100 transition-all duration-300"
                                style={{ width: `${Math.max(3, pct)}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                              <span className="truncate">
                                {imageModelDownloadProgress?.source_label || "正在连接..."} ·{" "}
                                {formatSpeed(
                                  imageModelDownloadProgress?.speed_bps ?? 0
                                )}
                              </span>
                              <span>{pct}%</span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* 手动指定本地模型路径弹窗 */}
      {assigningModel && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setAssigningModel(null)}
        >
          <div
            className="w-full max-w-[520px] rounded-xl bg-[#141417] border border-white/[0.1] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[14px] font-medium text-zinc-100 truncate">
                  指定模型路径 · {assigningModel.name}
                </h2>
                <InfoHint text="可直接从下方列表点选本机 ComfyUI 已有的模型文件，或点击浏览选择；保存后生图台会自动按此路径调用，无需重复下载。" />
              </div>
              <button
                type="button"
                onClick={() => setAssigningModel(null)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={assignInput}
                  onChange={(e) => setAssignInput(e.target.value)}
                  placeholder={assigningModel.targetRelPath.replace(/\//g, "\\")}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                />
                <button
                  type="button"
                  onClick={() => void handleBrowseAssignFile()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-zinc-200 shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  浏览
                </button>
              </div>

              {assignCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-zinc-400">
                    本机 {assigningModel.bucket}/ 下扫描到的模型（点击选中）
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-lg bg-[#0D0D0F] border border-white/[0.06] divide-y divide-white/[0.04]">
                    {assignCandidates.map((rel) => (
                      <button
                        key={rel}
                        type="button"
                        onClick={() => setAssignInput(rel)}
                        className={cn(
                          "w-full text-left px-3 py-2 font-mono text-[11px] transition-colors truncate",
                          assignInput === rel
                            ? "bg-white/[0.1] text-zinc-50"
                            : "text-zinc-300 hover:bg-white/[0.04]"
                        )}
                      >
                        {rel}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResetAssign}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[12px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                恢复默认
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAssigningModel(null)}
                  className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveAssign}
                  className="px-3.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium"
                >
                  保存路径
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
