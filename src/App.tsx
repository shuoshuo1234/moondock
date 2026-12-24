import { useCallback, useEffect, useRef, useState } from "react";
import { TitleBar } from "./components/TitleBar";
import { Sidebar, type NavTab, type UpdateBadgeState } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { GlobalDropOverlay, type DropPhase } from "./components/GlobalDropOverlay";
import {
  ToastViewport,
  type ToastItem,
  type ToastTone,
} from "./components/ToastViewport";
import type { MarkStatus } from "./components/MoonDockMark";
import { DashboardPage } from "./pages/DashboardPage";
import { GalleryPage, type GalleryCharacter } from "./pages/GalleryPage";
import { VoiceStudioPage } from "./pages/VoiceStudioPage";
import { StudioPage, type StudioDraftTransfer } from "./pages/StudioPage";
import { PacksPage } from "./pages/PacksPage";
import {
  deleteResourcePack,
  importDroppedFiles,
  listResourcePacks,
  pickImportPackFiles,
  toggleResourcePack,
  type PackSummary,
} from "./lib/packsService";
import { EnginesPage, type EngineGroupTab } from "./pages/EnginesPage";
import { RecommendationsPage } from "./pages/RecommendationsPage";
import { ConsolePage, type LogEntry } from "./pages/ConsolePage";
import { GuideModal } from "./components/GuideModal";
import { UpdateModal } from "./components/UpdateModal";
import { FeatureMailboxModal } from "./components/FeatureMailboxModal";
import { RelocationGuardModal } from "./components/RelocationGuardModal";
import {
  loadCachedAnnouncements,
  loadMailboxReadIds,
  loadMailboxSeenPopupIds,
  saveMailboxReadIds,
  saveMailboxSeenPopupIds,
  syncAnnouncementsFromGithub,
  type AnnouncementItem,
} from "./lib/announcementsService";
import { SettingsPage, type SettingsSection } from "./pages/SettingsPage";
import { SupportPage } from "./pages/SupportPage";
import { cn } from "./lib/utils";
import type {
  ServiceLogEvent,
  ServiceStatusResult,
  VoiceModelInfo,
  VoiceScanResult,
} from "./lib/voiceService";
import {
  cancelVoiceModelDownload,
  clearModelDownloadPart,
  detectDefaultVoiceRoot,
  getModelDownloadStatus,
  listVoiceModelCatalog,
  startVoiceModelDownload,
  type DetectedRootResult,
  type ModelDownloadProgress,
  type VoiceModelCatalogItem,
} from "./lib/modelDownloader";
import {
  cancelEnvBootstrap,
  getEnvBootstrapStatus,
  startEnvBootstrap,
  type EnvBootstrapProgress,
} from "./lib/bootstrapService";
import {
  getImageModelDownloadStatus,
  syncModelPathOverridesToDisk,
  type ImageModelDownloadProgress,
} from "./lib/imageModelsCatalog";
import {
  loadUpdateConfig,
  saveUpdateConfig,
  toRustUpdateConfig,
  type ApplyUpdateResult,
  type UpdateCheckResult,
  type PortableRelocationInfo,
  type UpdateConfig,
  type UpdateProgressEvent,
  type UpdaterStateResponse,
} from "./lib/updaterService";
import {
  mapLocalGalleryToUi,
  saveChassisTags,
  sidecarVoiceAvatarUrl,
  type GalleryFolder,
  type LocalGalleryResponse,
  type LocalSceneAudiosResponse,
  type LocalVoicesResponse,
  type SceneAudioItem,
  type VoiceItem,
} from "./lib/dataHubService";
import {
  applyTheme,
  loadThemeMode,
  saveThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from "./lib/themeStore";
import {
  detectRunningComfyRoot,
  getLauncherIcon,
  launchComfyLauncher,
  pickComfyLauncher,
  resolveComfyLauncher,
} from "./lib/recommendationsService";
import {
  FEEDBACK_REPO,
  hasUnseenIssueUpdates,
  loadSponsorAutoExpand,
  loadTrackedIssueNumbers,
  saveSponsorAutoExpand,
  type GithubIssueSummary,
} from "./lib/supportService";

const VOICE_ROOT_STORAGE_KEY = "moondock.voice.rootDir.v1";
const COMFY_URL_STORAGE_KEY = "moondock.comfy.url.v1";
const COMFY_ROOT_STORAGE_KEY = "moondock.comfy.rootDir.v1";
const COMFY_LAUNCHER_STORAGE_KEY = "moondock.comfy.launcherPath.v1";
const CLOSE_TO_TRAY_STORAGE_KEY = "moondock.window.closeToTray.v1";
const AUTO_FIREWALL_STORAGE_KEY = "moondock.network.autoFirewall.v1";
const SIDECAR_PORT = 7881;

function nowTimeStr(): string {
  return new Date().toTimeString().slice(0, 8);
}

function isPointOverCenterTarget(logicalX: number, logicalY: number): boolean {
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const dx = logicalX - cx;
  const dy = logicalY - cy;
  return Math.hypot(dx, dy) <= 115;
}

function summarizeFileNames(paths: string[]): string {
  if (paths.length === 0) return "";
  const names = paths.map((p) => p.split(/[\\/]/).pop() || p);
  if (names.length === 1) return names[0];
  return `${names[0]} 等 ${names.length} 项`;
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [guideOpen, setGuideOpen] = useState(false);
  const [ttsState, setTtsState] = useState<"stopped" | "starting" | "running">("stopped");
  const [serviceStatus, setServiceStatus] = useState<ServiceStatusResult>({
    backend_running: false,
    sidecar_running: false,
    backend_port: 7870,
    sidecar_port: SIDECAR_PORT,
  });
  const [serviceError, setServiceError] = useState<string>("");
  const [dashboardMarkSettling, setDashboardMarkSettling] = useState(false);
  const prevTtsStateRef = useRef<"stopped" | "starting" | "running">("stopped");
  const settleTimerRef = useRef<number | null>(null);
  const [lanIp, setLanIp] = useState<string>("127.0.0.1");
  const [lanMode] = useState<boolean>(true);
  const [autoFirewall, setAutoFirewall] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(AUTO_FIREWALL_STORAGE_KEY);
      return raw === null ? true : raw === "true";
    } catch {
      return true;
    }
  });
  const [firewallAllowed, setFirewallAllowed] = useState<boolean>(false);

  const handleAutoFirewallChange = useCallback((enabled: boolean) => {
    setAutoFirewall(enabled);
    try {
      localStorage.setItem(AUTO_FIREWALL_STORAGE_KEY, String(enabled));
    } catch {
      // ignore
    }
  }, []);
  const [comfyUrl, setComfyUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(COMFY_URL_STORAGE_KEY) || "http://127.0.0.1:8188";
    } catch {
      return "http://127.0.0.1:8188";
    }
  });
  const [comfyRootDir, setComfyRootDir] = useState<string>(() => {
    try {
      return localStorage.getItem(COMFY_ROOT_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [comfyConnected, setComfyConnected] = useState(false);
  const [comfyLauncherPath, setComfyLauncherPath] = useState<string>(() => {
    try {
      return localStorage.getItem(COMFY_LAUNCHER_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [comfyLauncherIcon, setComfyLauncherIcon] = useState<string>("");
  const [launchingComfy, setLaunchingComfy] = useState(false);
  const [stoppingTts, setStoppingTts] = useState(false);
  const [logPopoutMode, setLogPopoutMode] = useState(false);
  const comfyAutoDetectDoneRef = useRef<string>("");

  const handleComfyRootDirChange = useCallback((nextDir: string) => {
    setComfyRootDir(nextDir);
    try {
      localStorage.setItem(COMFY_ROOT_STORAGE_KEY, nextDir);
    } catch {
      // ignore
    }
  }, []);

  const handleComfyLauncherPathChange = useCallback((nextPath: string) => {
    setComfyLauncherPath(nextPath);
    try {
      if (nextPath) {
        localStorage.setItem(COMFY_LAUNCHER_STORAGE_KEY, nextPath);
      } else {
        localStorage.removeItem(COMFY_LAUNCHER_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleComfyUrlChange = useCallback((url: string) => {
    setComfyUrl(url);
    try {
      localStorage.setItem(COMFY_URL_STORAGE_KEY, url);
    } catch {
      // ignore
    }
  }, []);
  const [voiceRootDir, setVoiceRootDir] = useState<string>(() => {
    try {
      return localStorage.getItem(VOICE_ROOT_STORAGE_KEY) || "E:\\C\\MoonVoice";
    } catch {
      return "E:\\C\\MoonVoice";
    }
  });
  const [voiceScan, setVoiceScan] = useState<VoiceScanResult | null>(null);
  const [scanningVoiceModels, setScanningVoiceModels] = useState(false);
  const [detectedRoot, setDetectedRoot] = useState<DetectedRootResult | null>(null);
  const [modelCatalog, setModelCatalog] = useState<VoiceModelCatalogItem[]>([]);
  const [modelDownloadProgress, setModelDownloadProgress] =
    useState<ModelDownloadProgress | null>(null);
  const [envBootstrapProgress, setEnvBootstrapProgress] =
    useState<EnvBootstrapProgress | null>(null);
  const [imageModelDownloadProgress, setImageModelDownloadProgress] =
    useState<ImageModelDownloadProgress | null>(null);
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [packsCatalogHash, setPacksCatalogHash] = useState<string>("00000000");
  const [packsDir, setPacksDir] = useState<string>("");
  const [packsLoading, setPacksLoading] = useState<boolean>(false);
  const [packUpdateCount, setPackUpdateCount] = useState<number>(0);
  const [packCategoryUpdates, setPackCategoryUpdates] = useState<Record<string, number>>({});
  const [enginesTab, setEnginesTab] = useState<EngineGroupTab>("comfyui");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(1);

  const pushToast = useCallback((tone: ToastTone, text: string, durationMs = 4200) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text, durationMs }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyTheme(loadThemeMode())
  );
  const [sponsorAutoExpand, setSponsorAutoExpand] = useState<boolean>(() =>
    loadSponsorAutoExpand()
  );
  const [closeToTray, setCloseToTray] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(CLOSE_TO_TRAY_STORAGE_KEY);
      return raw === null ? true : raw === "true";
    } catch {
      return true;
    }
  });

  const handleCloseToTrayChange = useCallback((enabled: boolean) => {
    setCloseToTray(enabled);
    try {
      localStorage.setItem(CLOSE_TO_TRAY_STORAGE_KEY, String(enabled));
    } catch {
      // ignore
    }
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("set_close_to_tray", { enabled }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("set_close_to_tray", { enabled: closeToTray }))
      .catch(() => {});
  }, [closeToTray]);

  useEffect(() => {
    const prev = prevTtsStateRef.current;
    prevTtsStateRef.current = ttsState;
    if (ttsState === "running" && prev !== "running") {
      setDashboardMarkSettling(true);
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(() => {
        setDashboardMarkSettling(false);
        settleTimerRef.current = null;
      }, 3300);
    } else if (ttsState !== "running") {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      setDashboardMarkSettling(false);
    }
  }, [ttsState]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const handleSponsorAutoExpandChange = (enabled: boolean) => {
    setSponsorAutoExpand(enabled);
    saveSponsorAutoExpand(enabled);
  };

  // 分层增量更新状态
  const [updateConfig, setUpdateConfig] = useState<UpdateConfig>(() => loadUpdateConfig());
  const [updaterState, setUpdaterState] = useState<UpdaterStateResponse | null>(null);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateBusy, setUpdateBusy] = useState<
    "idle" | "checking" | "staging" | "applying" | "rolling_back" | "upgrading_shell"
  >("idle");
  const [statusQuickHint, setStatusQuickHint] = useState<string>("");
  const statusHintTimerRef = useRef<number | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [mailboxOpen, setMailboxOpen] = useState(false);
  const [mailboxItems, setMailboxItems] = useState<AnnouncementItem[]>(() =>
    loadCachedAnnouncements().items
  );
  const [mailboxReadIds, setMailboxReadIds] = useState<string[]>(() =>
    loadMailboxReadIds()
  );
  const [mailboxInitialId, setMailboxInitialId] = useState<string | null>(null);
  const [mailboxSyncing, setMailboxSyncing] = useState(false);
  const mailboxAutoPopupDoneRef = useRef(false);
  const [relocationInfo, setRelocationInfo] = useState<PortableRelocationInfo | null>(null);
  const [relocationBusy, setRelocationBusy] = useState(false);
  const [relocationError, setRelocationError] = useState("");
  const relocationCheckedRef = useRef(false);
  const [updateNotice, setUpdateNotice] = useState<{
    type: "info" | "success" | "error";
    text: string;
  } | null>(null);
  const startupCheckedRef = useRef(false);

  const [logs, setLogs] = useState<LogEntry[]>(() => [
    {
      id: 1,
      time: nowTimeStr(),
      source: "tts",
      level: "info",
      message: "MoonDock 控制端已就绪（语音后端 :7870 / 侧车网关 :7881）",
    },
  ]);

  // 图坊、声坊与生图台共享真实数据（离线直读 Rust / 在线 :7881）
  const [galleryFolders, setGalleryFolders] = useState<GalleryFolder[]>([]);
  const [galleryItems, setGalleryItems] = useState<GalleryCharacter[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryError, setGalleryError] = useState("");
  const [voices, setVoices] = useState<VoiceItem[]>([]);
  const [voiceTagCounts, setVoiceTagCounts] = useState<Record<string, number>>({});
  const [sceneAudios, setSceneAudios] = useState<SceneAudioItem[]>([]);
  const [sceneTrackCounts, setSceneTrackCounts] = useState<Record<string, number>>({});
  const [extAudioPresent, setExtAudioPresent] = useState(false);
  const [extAudioEnabled, setExtAudioEnabled] = useState(false);
  const [voiceHubLoading, setVoiceHubLoading] = useState(false);
  const [voiceHubError, setVoiceHubError] = useState("");
  const [supportIssues, setSupportIssues] = useState<GithubIssueSummary[]>([]);
  const [studioTransfer, setStudioTransfer] = useState<StudioDraftTransfer | null>(null);

  const [dropPhase, setDropPhase] = useState<DropPhase>("none");
  const [dropFileSummary, setDropFileSummary] = useState<string>("");
  const dragDepthRef = useRef(0);
  const dockedTimerRef = useRef<number | null>(null);
  const logIdRef = useRef(2);
  const busyOpRef = useRef(false);

  const appendLog = useCallback(
    (
      source: "tts" | "comfy" | "unpack",
      level: "info" | "warn" | "error",
      message: string
    ) => {
      setLogs((prev) => [
        ...prev.slice(-399),
        {
          id: logIdRef.current++,
          time: nowTimeStr(),
          source,
          level,
          message,
        },
      ]);
    },
    []
  );

  const refreshVoiceModels = useCallback(
    async (dirToScan?: string) => {
      const targetDir = (dirToScan ?? voiceRootDir).trim();
      if (!targetDir) return;
      setScanningVoiceModels(true);
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const res = await invoke<VoiceScanResult>("scan_voice_models", {
          rootDir: targetDir,
        });
        setVoiceScan(res);
        if (res.error) {
          appendLog("tts", "warn", `扫描语音模型目录失败: ${res.error}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setVoiceScan({
          root_dir: targetDir,
          models_dir: "",
          server_json_path: null,
          active_model_path: null,
          models: [],
          error: `仅在桌面端支持本地目录扫描（${msg}）`,
        });
      } finally {
        setScanningVoiceModels(false);
      }
    },
    [voiceRootDir, appendLog]
  );

  const syncServiceStatus = useCallback(async () => {
    if (busyOpRef.current) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const status = await invoke<ServiceStatusResult>("get_service_status");
      setServiceStatus((prev) =>
        prev.backend_running === status.backend_running &&
        prev.sidecar_running === status.sidecar_running &&
        prev.backend_port === status.backend_port &&
        prev.sidecar_port === status.sidecar_port
          ? prev
          : status
      );
      if (status.sidecar_running) {
        setTtsState((prev) => (prev === "running" ? prev : "running"));
      } else if (!busyOpRef.current) {
        setTtsState((prev) => (prev === "stopped" ? prev : "stopped"));
      }
    } catch {
      // 非 Tauri 浏览器预览模式静默忽略
    }
  }, []);

  const syncComfyStatus = useCallback(async () => {
    const base = comfyUrl.trim().replace(/\/+$/, "");
    if (!base) {
      setComfyConnected(false);
      return;
    }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<{ reachable: boolean }>("audit_comfyui", {
        args: { origin: base, nodes: [] },
      });
      setComfyConnected(Boolean(res?.reachable));
    } catch {
      // 浏览器 dev 预览兜底探测
      try {
        const resp = await fetch(`${base}/system_stats`, {
          signal: AbortSignal.timeout(2500),
        });
        setComfyConnected(resp.ok);
      } catch {
        setComfyConnected(false);
      }
    }
  }, [comfyUrl]);

  // 启动即自动探测 ComfyUI，并在后台每 6 秒轮询连接状态
  useEffect(() => {
    void syncComfyStatus();
    const timer = window.setInterval(() => {
      void syncComfyStatus();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [syncComfyStatus]);

  // 启动或切换目录时将月坞已保存的模型路径覆盖同步落盘，供侧车与酒馆共享
  useEffect(() => {
    if (!voiceRootDir.trim()) return;
    void syncModelPathOverridesToDisk(voiceRootDir);
  }, [voiceRootDir]);

  // 一旦检测到 ComfyUI 已连接且尚未记录本地目录，自动从本机运行进程反查 ComfyUI 根目录
  useEffect(() => {
    if (!comfyConnected) {
      comfyAutoDetectDoneRef.current = "";
      return;
    }
    if (comfyRootDir.trim()) return;
    if (comfyAutoDetectDoneRef.current === comfyUrl) return;
    comfyAutoDetectDoneRef.current = comfyUrl;
    let cancelled = false;
    void detectRunningComfyRoot(comfyUrl)
      .then((res) => {
        if (!cancelled && res.found && res.comfy_root) {
          handleComfyRootDirChange(res.comfy_root);
          appendLog("comfy", "info", `[ComfyUI] 连接后自动识别本机目录：${res.comfy_root}`);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [comfyConnected, comfyRootDir, comfyUrl, handleComfyRootDirChange, appendLog]);

  const handleBindComfyLauncherPath = useCallback(
    async (rawPath: string) => {
      try {
        const info = await resolveComfyLauncher(rawPath);
        handleComfyLauncherPathChange(info.launcher_path);
        setComfyLauncherIcon(info.icon_data_url || "");
        if (info.detected_comfy_root && !comfyRootDir.trim()) {
          handleComfyRootDirChange(info.detected_comfy_root);
          appendLog(
            "comfy",
            "info",
            `[ComfyUI] 已绑定启动器「${info.display_name}」，并自动识别目录：${info.detected_comfy_root}`
          );
          pushToast(
            "success",
            `已绑定启动器「${info.display_name}」并自动识别 ComfyUI 目录`
          );
        } else {
          appendLog(
            "comfy",
            "info",
            `[ComfyUI] 已绑定启动器「${info.display_name}」(${info.launcher_path})`
          );
          pushToast("success", `已绑定常用 ComfyUI 启动器：${info.display_name}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushToast("error", `绑定启动器失败：${msg}`);
      }
    },
    [comfyRootDir, handleComfyLauncherPathChange, handleComfyRootDirChange, appendLog, pushToast]
  );

  const handlePickComfyLauncher = useCallback(async () => {
    try {
      const info = await pickComfyLauncher();
      if (!info) return;
      handleComfyLauncherPathChange(info.launcher_path);
      setComfyLauncherIcon(info.icon_data_url || "");
      if (info.detected_comfy_root && !comfyRootDir.trim()) {
        handleComfyRootDirChange(info.detected_comfy_root);
        appendLog(
          "comfy",
          "info",
          `[ComfyUI] 已绑定启动器「${info.display_name}」，并自动识别目录：${info.detected_comfy_root}`
        );
        pushToast(
          "success",
          `已绑定启动器「${info.display_name}」并自动识别 ComfyUI 目录`
        );
      } else {
        appendLog(
          "comfy",
          "info",
          `[ComfyUI] 已绑定启动器「${info.display_name}」(${info.launcher_path})`
        );
        pushToast("success", `已绑定常用 ComfyUI 启动器：${info.display_name}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast("error", `选择启动器失败：${msg}`);
    }
  }, [comfyRootDir, handleComfyLauncherPathChange, handleComfyRootDirChange, appendLog, pushToast]);

  const handleClearComfyLauncher = useCallback(() => {
    handleComfyLauncherPathChange("");
    setComfyLauncherIcon("");
    pushToast("info", "已清除 ComfyUI 启动器绑定");
  }, [handleComfyLauncherPathChange, pushToast]);

  useEffect(() => {
    const clean = comfyLauncherPath.trim();
    if (!clean) {
      setComfyLauncherIcon("");
      return;
    }
    let cancelled = false;
    void getLauncherIcon(clean)
      .then((icon) => {
        if (!cancelled) setComfyLauncherIcon(icon || "");
      })
      .catch(() => {
        if (!cancelled) setComfyLauncherIcon("");
      });
    return () => {
      cancelled = true;
    };
  }, [comfyLauncherPath]);

  const handleLaunchComfy = useCallback(async () => {
    if (launchingComfy) return;
    if (!comfyLauncherPath.trim()) {
      await handlePickComfyLauncher();
      return;
    }
    setLaunchingComfy(true);
    try {
      const msg = await launchComfyLauncher(comfyLauncherPath);
      pushToast("success", msg);
      appendLog("comfy", "info", `[ComfyUI] ${msg}`);
      window.setTimeout(() => void syncComfyStatus(), 3500);
      window.setTimeout(() => void syncComfyStatus(), 8000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast("error", msg);
      appendLog("comfy", "error", `[ComfyUI] ${msg}`);
    } finally {
      window.setTimeout(() => setLaunchingComfy(false), 600);
    }
  }, [
    launchingComfy,
    comfyLauncherPath,
    handlePickComfyLauncher,
    pushToast,
    appendLog,
    syncComfyStatus,
  ]);

  // 启动时初始化状态、获取 LAN IP、扫描模型并订阅 Rust 实时日志流与更新进度流
  useEffect(() => {
    let unlistenLogs: (() => void) | null = null;
    let unlistenUpdate: (() => void) | null = null;
    let unlistenModelDl: (() => void) | null = null;
    let unlistenEnvBoot: (() => void) | null = null;
    let unlistenImgDl: (() => void) | null = null;
    let disposed = false;

    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const ip = await invoke<string>("get_lan_ip");
        if (!disposed && ip) setLanIp(ip);
      } catch {
        // ignore in browser preview
      }

      try {
        const { listen } = await import("@tauri-apps/api/event");
        const unlisten = await listen<ServiceLogEvent>("service-log", (event) => {
          const p = event.payload;
          if (!p?.message) return;
          const src =
            p.source === "comfy" || p.source === "unpack" ? p.source : "tts";
          const lvl =
            p.level === "error" || p.level === "warn" ? p.level : "info";
          appendLog(src, lvl, p.message);
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenLogs = unlisten;
        }
      } catch {
        // ignore in browser preview
      }

      try {
        const { listen } = await import("@tauri-apps/api/event");
        const unlisten = await listen<UpdateProgressEvent>("update-progress", (event) => {
          if (!disposed && event.payload) {
            setUpdateProgress(event.payload);
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenUpdate = unlisten;
        }
      } catch {
        // ignore in browser preview
      }

      try {
        const { listen } = await import("@tauri-apps/api/event");
        const unlisten = await listen<ModelDownloadProgress>(
          "model-download-progress",
          (event) => {
            if (!disposed && event.payload) {
              setModelDownloadProgress(event.payload);
            }
          }
        );
        if (disposed) {
          unlisten();
        } else {
          unlistenModelDl = unlisten;
        }
      } catch {
        // ignore in browser preview
      }

      try {
        const curStatus = await getModelDownloadStatus();
        if (!disposed && curStatus && curStatus.status !== "idle") {
          setModelDownloadProgress(curStatus);
        }
      } catch {
        // ignore
      }

      try {
        const { listen } = await import("@tauri-apps/api/event");
        const unlisten = await listen<EnvBootstrapProgress>(
          "env-bootstrap-progress",
          (event) => {
            if (!disposed && event.payload) {
              setEnvBootstrapProgress(event.payload);
            }
          }
        );
        if (disposed) {
          unlisten();
        } else {
          unlistenEnvBoot = unlisten;
        }
      } catch {
        // ignore in browser preview
      }

      try {
        const curBoot = await getEnvBootstrapStatus();
        if (!disposed && curBoot && curBoot.status !== "idle") {
          setEnvBootstrapProgress(curBoot);
        }
      } catch {
        // ignore
      }

      try {
        const { listen } = await import("@tauri-apps/api/event");
        const unlisten = await listen<ImageModelDownloadProgress>(
          "image-model-download-progress",
          (event) => {
            if (!disposed && event.payload) {
              setImageModelDownloadProgress(event.payload);
            }
          }
        );
        if (disposed) {
          unlisten();
        } else {
          unlistenImgDl = unlisten;
        }
      } catch {
        // ignore
      }

      try {
        const curImgDl = await getImageModelDownloadStatus();
        if (!disposed && curImgDl && curImgDl.status !== "idle") {
          setImageModelDownloadProgress(curImgDl);
        }
      } catch {
        // ignore
      }
    })();

    void syncServiceStatus();
    void refreshVoiceModels();

    const pollTimer = window.setInterval(() => {
      void syncServiceStatus();
    }, 5000);

    return () => {
      disposed = true;
      window.clearInterval(pollTimer);
      if (unlistenLogs) unlistenLogs();
      if (unlistenUpdate) unlistenUpdate();
      if (unlistenModelDl) unlistenModelDl();
      if (unlistenEnvBoot) unlistenEnvBoot();
      if (unlistenImgDl) unlistenImgDl();
    };
  }, [appendLog, syncServiceStatus, refreshVoiceModels]);

  // 便携绿色整合包自动探测同级目录（无须手动配置路径）
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(VOICE_ROOT_STORAGE_KEY);
        } catch {
          saved = null;
        }
        const detected = await detectDefaultVoiceRoot(saved);
        if (cancelled) return;
        setDetectedRoot(detected);
        if (
          detected.root_dir &&
          detected.root_dir !== voiceRootDir &&
          (detected.is_portable ||
            detected.has_backend ||
            detected.has_sidecar ||
            !saved)
        ) {
          setVoiceRootDir(detected.root_dir);
          try {
            localStorage.setItem(VOICE_ROOT_STORAGE_KEY, detected.root_dir);
          } catch {
            // ignore
          }
          appendLog(
            "tts",
            "info",
            `已自动定位数据目录 (${detected.source}): ${detected.root_dir}`
          );
        }
      } catch {
        // ignore in browser preview
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshModelCatalog = useCallback(async () => {
    try {
      const items = await listVoiceModelCatalog(voiceRootDir);
      setModelCatalog(items);
    } catch {
      // ignore in browser preview
    }
  }, [voiceRootDir]);

  const refreshPacks = useCallback(async () => {
    setPacksLoading(true);
    try {
      const res = await listResourcePacks(voiceRootDir);
      setPacks(res.packs);
      setPacksCatalogHash(res.catalog_hash);
      setPacksDir(res.packs_dir);
    } catch {
      // ignore in browser preview
    } finally {
      setPacksLoading(false);
    }
  }, [voiceRootDir]);

  useEffect(() => {
    void refreshModelCatalog();
    void refreshPacks();
  }, [refreshModelCatalog, refreshPacks]);

  const handleStartModelDownload = useCallback(
    async (
      modelId: string,
      sourcePreference = "auto",
      customUrl?: string
    ) => {
      appendLog(
        "tts",
        "info",
        `开始下载语音模型 ${modelId}（源策略: ${sourcePreference}）`
      );
      try {
        const relPath = await startVoiceModelDownload({
          rootDir: voiceRootDir,
          modelId,
          sourcePreference,
          customUrl,
          proxyUrl: updateConfig.proxy_url || undefined,
          autoActivate: true,
        });
        appendLog("tts", "info", `模型下载完成并已激活: ${relPath}`);
        await refreshVoiceModels();
        await refreshModelCatalog();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("tts", "warn", `模型下载未完成: ${msg}`);
        await refreshModelCatalog();
        throw err;
      }
    },
    [
      voiceRootDir,
      updateConfig.proxy_url,
      appendLog,
      refreshVoiceModels,
      refreshModelCatalog,
    ]
  );

  const handleCancelModelDownload = useCallback(async () => {
    try {
      await cancelVoiceModelDownload();
      appendLog("tts", "info", "已请求取消模型下载（保留断点文件）");
      await refreshModelCatalog();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog("tts", "warn", `取消下载失败: ${msg}`);
    }
  }, [appendLog, refreshModelCatalog]);

  const handleStartEnvBootstrap = useCallback(async () => {
    const derivedManifestUrl = updateConfig.manifest_url
      ? updateConfig.manifest_url.replace(/manifest\.json(\?.*)?$/i, "bootstrap-manifest.json")
      : undefined;
    appendLog("unpack", "info", `开始自动补全基础环境 -> ${voiceRootDir}`);
    try {
      const msg = await startEnvBootstrap({
        rootDir: voiceRootDir,
        manifestUrl: derivedManifestUrl,
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl: updateConfig.proxy_url || null,
      });
      pushToast("success", msg);
      appendLog("unpack", "info", `[补全] ${msg}`);
      const reDetected = await detectDefaultVoiceRoot(voiceRootDir);
      setDetectedRoot(reDetected);
      await refreshVoiceModels();
      await refreshModelCatalog();
      await refreshPacks();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast(msg.includes("已暂停") ? "info" : "error", msg);
      appendLog("unpack", msg.includes("已暂停") ? "info" : "error", `[补全] ${msg}`);
    }
  }, [
    voiceRootDir,
    updateConfig,
    appendLog,
    pushToast,
    refreshVoiceModels,
    refreshModelCatalog,
    refreshPacks,
  ]);

  const handleCancelEnvBootstrap = useCallback(async () => {
    try {
      await cancelEnvBootstrap();
      pushToast("info", "已暂停基础环境补全（已保留断点）");
      appendLog("unpack", "info", "[补全] 已暂停基础环境补全");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast("error", msg);
    }
  }, [appendLog, pushToast]);

  const handleClearModelPart = useCallback(
    async (modelId: string) => {
      try {
        await clearModelDownloadPart(voiceRootDir, modelId);
        appendLog("tts", "info", `已清理 ${modelId} 未完成断点缓存`);
        await refreshModelCatalog();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("tts", "warn", `清理断点缓存失败: ${msg}`);
      }
    },
    [voiceRootDir, appendLog, refreshModelCatalog]
  );

  // 同步本地更新状态并在启动 4 秒后静默检查一次更新
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const stateRes = await invoke<UpdaterStateResponse>("get_updater_state", {
          rootDir: voiceRootDir,
        });
        if (!cancelled) setUpdaterState(stateRes);
      } catch {
        // ignore in browser preview
      }
    })();

    if (startupCheckedRef.current || !updateConfig.auto_check_on_startup) {
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(() => {
      if (cancelled || startupCheckedRef.current) return;
      startupCheckedRef.current = true;
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          const res = await invoke<UpdateCheckResult>("check_for_updates", {
            rootDir: voiceRootDir,
            config: toRustUpdateConfig(updateConfig),
          });
          if (!cancelled) {
            setUpdateCheck(res);
            if (res.diffs.length > 0 || res.shell_update_available) {
              appendLog(
                "tts",
                "info",
                `[updater] 检测到可用更新：差异文件 ${res.diffs.length} 项${
                  res.shell_update_available && res.shell_latest
                    ? `，桌面壳新版 v${res.shell_latest}`
                    : ""
                }`
              );
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          appendLog("tts", "warn", `[updater] 启动静默检查未完成（不影响使用）: ${msg}`);
        }
      })();
    }, 4000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [voiceRootDir, updateConfig, appendLog]);

  // 小白防呆：若是独立 EXE 在空目录启动但电脑里已有旧月坞目录，弹出全屏模糊引导一键覆盖升级
  useEffect(() => {
    if (relocationCheckedRef.current) return;
    relocationCheckedRef.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const saved = localStorage.getItem(VOICE_ROOT_STORAGE_KEY) || null;
        const info = await invoke<PortableRelocationInfo>("check_portable_relocation", {
          savedRoot: saved,
        });
        if (!cancelled && info?.should_prompt) {
          setRelocationInfo(info);
        }
      } catch {
        // 浏览器预览环境忽略
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePickExistingInstallDir = async (): Promise<string | null> => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<string | null>("pick_existing_install_dir");
    } catch {
      return null;
    }
  };

  const handleConfirmRelocate = async (targetDir: string) => {
    if (relocationBusy) return;
    setRelocationBusy(true);
    setRelocationError("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const msg = await invoke<string>("relocate_and_upgrade_existing", {
        targetDir,
      });
      pushToast("success", msg);
      appendLog("tts", "info", `[防呆搬家] ${msg}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRelocationError(msg);
      pushToast("error", `覆盖升级失败：${msg}`);
      setRelocationBusy(false);
    }
  };

  const handleSaveUpdateConfig = (cfg: UpdateConfig) => {
    setUpdateConfig(cfg);
    saveUpdateConfig(cfg);
    appendLog("tts", "info", `[updater] 已保存更新与加速配置（镜像源 ${cfg.mirror_prefixes.length} 个）`);
  };

  const flashStatusQuickHint = (text: string, ms = 2600) => {
    setStatusQuickHint(text);
    if (statusHintTimerRef.current !== null) {
      window.clearTimeout(statusHintTimerRef.current);
    }
    statusHintTimerRef.current = window.setTimeout(() => {
      setStatusQuickHint("");
      statusHintTimerRef.current = null;
    }, ms);
  };

  const handleCheckUpdates = async (opts?: { fromStatusBar?: boolean }) => {
    if (updateBusy !== "idle") return;
    setUpdateBusy("checking");
    setUpdateNotice(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<UpdateCheckResult>("check_for_updates", {
        rootDir: voiceRootDir,
        config: toRustUpdateConfig(updateConfig),
      });
      setUpdateCheck(res);
      const stateRes = await invoke<UpdaterStateResponse>("get_updater_state", {
        rootDir: voiceRootDir,
      });
      setUpdaterState(stateRes);
      if (res.diffs.length === 0 && !res.shell_update_available) {
        setUpdateNotice({ type: "success", text: "当前所有分层均已与远端清单一致，无需更新" });
        if (opts?.fromStatusBar) {
          flashStatusQuickHint(`已是最新 v${res.shell_current}`);
          pushToast("success", `当前已是最新版本 v${res.shell_current}`);
        }
      } else {
        const msg = res.shell_update_available && res.shell_latest
          ? res.diffs.length > 0
            ? `发现桌面端新版 v${res.shell_latest} 及 ${res.diffs.length} 个组件更新`
            : `发现桌面端新版 v${res.shell_latest}，点击即可一键下载并覆盖重启`
          : `发现 ${res.diffs.length} 个待更新文件（跳过 ${res.unchanged_count} 个未改动文件）`;
        setUpdateNotice({ type: "info", text: msg });
        if (opts?.fromStatusBar) {
          pushToast("info", `${msg}（再次点击右下角前往升级）`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `检查更新失败：${msg}` });
      if (opts?.fromStatusBar) {
        flashStatusQuickHint("检查失败");
        pushToast("error", `检查更新失败：${msg}`);
      }
      appendLog("tts", "error", `[updater] 检查更新失败: ${msg}`);
    } finally {
      setUpdateBusy("idle");
    }
  };

  const handleUpgradeShell = async () => {
    if (updateBusy !== "idle" || !updateCheck?.shell_update_available) return;
    const dlUrl =
      updateCheck.shell_download_url ||
      updateCheck.manifest?.shell?.download_url ||
      "";
    if (!dlUrl) {
      setUpdateNotice({
        type: "error",
        text: "更新清单未包含主程序直链，请点击版本号前往 Release 手动下载",
      });
      return;
    }
    setUpdateBusy("upgrading_shell");
    setUpdateNotice(null);
    busyOpRef.current = true;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const msg = await invoke<string>("upgrade_shell_exe", {
        config: toRustUpdateConfig(updateConfig),
        downloadUrl: dlUrl,
        fallbackUrls:
          updateCheck.shell_fallback_urls && updateCheck.shell_fallback_urls.length > 0
            ? updateCheck.shell_fallback_urls
            : updateCheck.manifest?.shell?.fallback_urls ?? [],
        expectedSha256:
          updateCheck.shell_sha256 ||
          updateCheck.manifest?.shell?.sha256 ||
          null,
        expectedSize:
          updateCheck.shell_size ??
          updateCheck.manifest?.shell?.size ??
          null,
        targetVersion: updateCheck.shell_latest || null,
      });
      setUpdateNotice({ type: "success", text: msg });
      pushToast("success", msg);
      appendLog("tts", "info", `[updater] ${msg}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `桌面端一键升级失败：${msg}` });
      pushToast("error", `桌面端升级失败：${msg}`);
      appendLog("tts", "error", `[updater] 桌面端升级失败: ${msg}`);
      busyOpRef.current = false;
      setUpdateBusy("idle");
    }
  };

  const handleSwitchUpdateChannel = async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("skip_current_update_channel");
      pushToast("info", "正在保留进度并切换到下一个下载通道...");
    } catch {
      // ignore
    }
  };

  // 全屏模糊升级弹窗的一键确定升级（统一串联 L2/L3 与 L1 主程序自替换）
  const handleUnifiedUpgrade = async () => {
    if (updateBusy !== "idle") return;
    const hasDiffs = Boolean(updateCheck && updateCheck.diffs.length > 0);
    const hasPending = Boolean(updaterState?.state.pending_update);
    const hasShell = Boolean(updateCheck?.shell_update_available);

    // 1. 先处理 L2 / L3 组件更新（如有）
    if (hasDiffs || hasPending) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        if (hasDiffs && !hasPending && updateCheck) {
          setUpdateBusy("staging");
          setUpdateNotice(null);
          const staged = await invoke<UpdaterStateResponse>("stage_updates", {
            rootDir: voiceRootDir,
            config: toRustUpdateConfig(updateConfig),
            manifest: updateCheck.manifest,
          });
          setUpdaterState(staged);
        }
        setUpdateBusy("applying");
        busyOpRef.current = true;
        const applyRes = await invoke<ApplyUpdateResult>("apply_staged_update", {
          rootDir: voiceRootDir,
          lanMode,
        });
        setUpdaterState(applyRes.state);
        if (!applyRes.success) {
          setUpdateNotice({ type: "error", text: applyRes.message });
          busyOpRef.current = false;
          setUpdateBusy("idle");
          return;
        }
        if (!hasShell) {
          setUpdateCheck(null);
          setUpdateNotice({ type: "success", text: applyRes.message });
          pushToast("success", applyRes.message);
          void syncServiceStatus();
          busyOpRef.current = false;
          setUpdateBusy("idle");
          window.setTimeout(() => setUpdateModalOpen(false), 1200);
          return;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setUpdateNotice({ type: "error", text: `组件升级失败：${msg}` });
        appendLog("tts", "error", `[updater] 组件升级失败: ${msg}`);
        busyOpRef.current = false;
        setUpdateBusy("idle");
        return;
      }
      busyOpRef.current = false;
      setUpdateBusy("idle");
    }

    // 2. 再执行 L1 桌面主程序一键下载校验与自动覆盖重启
    if (hasShell) {
      await handleUpgradeShell();
    }
  };

  const handleStageUpdates = async () => {
    if (updateBusy !== "idle" || !updateCheck) return;
    setUpdateBusy("staging");
    setUpdateNotice(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const stateRes = await invoke<UpdaterStateResponse>("stage_updates", {
        rootDir: voiceRootDir,
        config: toRustUpdateConfig(updateConfig),
        manifest: updateCheck.manifest,
      });
      setUpdaterState(stateRes);
      setUpdateNotice({
        type: "success",
        text: "更新文件已下载至暂存区并通过 SHA256 校验，可随时应用",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `下载暂存失败：${msg}` });
      appendLog("tts", "error", `[updater] 下载暂存失败: ${msg}`);
    } finally {
      setUpdateBusy("idle");
    }
  };

  const handleApplyUpdate = async () => {
    if (updateBusy !== "idle") return;
    setUpdateBusy("applying");
    setUpdateNotice(null);
    busyOpRef.current = true;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<ApplyUpdateResult>("apply_staged_update", {
        rootDir: voiceRootDir,
        lanMode,
      });
      setUpdaterState(res.state);
      setUpdateNotice({
        type: res.success ? "success" : "error",
        text: res.message,
      });
      if (res.success) {
        setUpdateCheck(null);
      }
      void syncServiceStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `应用更新失败：${msg}` });
      appendLog("tts", "error", `[updater] 应用更新失败: ${msg}`);
    } finally {
      busyOpRef.current = false;
      setUpdateBusy("idle");
    }
  };

  const handleRollbackUpdate = async () => {
    if (updateBusy !== "idle") return;
    setUpdateBusy("rolling_back");
    setUpdateNotice(null);
    busyOpRef.current = true;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<ApplyUpdateResult>("rollback_last_update", {
        rootDir: voiceRootDir,
        lanMode,
      });
      setUpdaterState(res.state);
      setUpdateNotice({
        type: res.success ? "success" : "error",
        text: res.message,
      });
      void syncServiceStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `回滚失败：${msg}` });
      appendLog("tts", "error", `[updater] 回滚失败: ${msg}`);
    } finally {
      busyOpRef.current = false;
      setUpdateBusy("idle");
    }
  };

  const handleClearUpdateCache = async () => {
    if (updateBusy !== "idle") return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const stateRes = await invoke<UpdaterStateResponse>("clear_update_cache", {
        rootDir: voiceRootDir,
      });
      setUpdaterState(stateRes);
      setUpdateNotice({ type: "info", text: "已清理暂存下载缓存" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `清理缓存失败：${msg}` });
    }
  };

  // 应用并监听系统外观主题切换
  useEffect(() => {
    setResolvedTheme(applyTheme(themeMode));
    saveThemeMode(themeMode);
    if (themeMode !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => setResolvedTheme(applyTheme("system"));
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeMode]);

  const handleCycleTheme = () => {
    setThemeMode((prev) => {
      if (prev === "system") {
        return resolvedTheme === "dark" ? "light" : "dark";
      }
      return prev === "dark" ? "light" : "dark";
    });
  };

  const sidecarUrl = `http://127.0.0.1:${SIDECAR_PORT}`;

  const refreshGalleryData = useCallback(async () => {
    const targetDir = voiceRootDir.trim();
    if (!targetDir) return;
    setGalleryLoading(true);
    setGalleryError("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<LocalGalleryResponse>("load_local_gallery", {
        rootDir: targetDir,
      });
      if (res.error && !res.exists) {
        setGalleryError(res.error);
        setGalleryFolders([]);
        setGalleryItems([]);
      } else {
        setGalleryFolders(res.folders);
        setGalleryItems(
          mapLocalGalleryToUi(res, serviceStatus.sidecar_running, sidecarUrl)
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGalleryError(`仅在桌面端支持直读本地立绘库（${msg}）`);
    } finally {
      setGalleryLoading(false);
    }
  }, [voiceRootDir, serviceStatus.sidecar_running, sidecarUrl]);

  const refreshVoiceHubData = useCallback(async () => {
    const targetDir = voiceRootDir.trim();
    if (!targetDir) return;
    setVoiceHubLoading(true);
    setVoiceHubError("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const [vRes, sRes] = await Promise.all([
        invoke<LocalVoicesResponse>("load_local_voices", { rootDir: targetDir }),
        invoke<LocalSceneAudiosResponse>("load_local_scene_audios", {
          rootDir: targetDir,
        }),
      ]);
      const errs: string[] = [];
      if (vRes.error && !vRes.exists) {
        errs.push(vRes.error);
        setVoices([]);
        setVoiceTagCounts({});
      } else {
        setVoices(
          vRes.voices.map((v) => ({
            ...v,
            avatar_http_url:
              serviceStatus.sidecar_running && v.has_avatar
                ? sidecarVoiceAvatarUrl(sidecarUrl, v.filename)
                : undefined,
          }))
        );
        setVoiceTagCounts(vRes.tag_counts || {});
      }
      if (sRes.error && !sRes.exists) {
        errs.push(sRes.error);
        setSceneAudios([]);
        setSceneTrackCounts({});
        setExtAudioPresent(false);
        setExtAudioEnabled(false);
      } else {
        setSceneAudios(sRes.items);
        setSceneTrackCounts(sRes.track_counts || {});
        setExtAudioPresent(Boolean(sRes.ext_audio_present));
        setExtAudioEnabled(Boolean(sRes.ext_audio_enabled));
      }
      setVoiceHubError(errs.join("；"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setVoiceHubError(`仅在桌面端支持直读本地音色与音效库（${msg}）`);
    } finally {
      setVoiceHubLoading(false);
    }
  }, [voiceRootDir, serviceStatus.sidecar_running, sidecarUrl]);

  useEffect(() => {
    void refreshGalleryData();
    void refreshVoiceHubData();
  }, [refreshGalleryData, refreshVoiceHubData]);

  // 启动 6 秒后静默检查一次已提交反馈是否有新回复（仅在本地有追踪记录或已登录时）
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          const sess = await invoke<{ logged_in: boolean }>("github_load_session");
          const tracked = loadTrackedIssueNumbers();
          if (!sess?.logged_in && tracked.length === 0) return;
          const list = await invoke<GithubIssueSummary[]>("github_list_my_issues", {
            repo: FEEDBACK_REPO,
            trackedNumbers: tracked,
            proxyUrl: updateConfig.proxy_url.trim() || null,
          });
          if (!cancelled) setSupportIssues(list);
        } catch {
          // 静默忽略网络不通，不打扰使用
        }
      })();
    }, 6000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [updateConfig.proxy_url]);

  const handleVoiceRootDirChange = (dir: string) => {
    setVoiceRootDir(dir);
    try {
      localStorage.setItem(VOICE_ROOT_STORAGE_KEY, dir);
    } catch {
      // ignore
    }
  };

  const notifySidecarReloadPacks = useCallback(() => {
    if (!serviceStatus.sidecar_running) return;
    void fetch(`${sidecarUrl}/api/v1/packs/reload`, { method: "POST" }).catch(() => {});
  }, [serviceStatus.sidecar_running, sidecarUrl]);

  const handleImportFilePaths = useCallback(
    async (paths: string[]) => {
      if (!paths || paths.length === 0) return;
      const launcherPaths = paths.filter((p) => /\.(lnk|exe|bat|cmd)$/i.test(p.trim()));
      const otherPaths = paths.filter((p) => !/\.(lnk|exe|bat|cmd)$/i.test(p.trim()));
      if (launcherPaths.length > 0) {
        await handleBindComfyLauncherPath(launcherPaths[0]);
      }
      if (otherPaths.length === 0) return;
      try {
        const res = await importDroppedFiles(voiceRootDir, otherPaths);
        for (const item of res.items) {
          appendLog(
            "unpack",
            item.kind === "error" ? "error" : item.kind === "skipped" ? "warn" : "info",
            `[导入] ${item.source_name}：${item.message}`
          );
        }
        if (res.imported_count > 0) {
          pushToast("success", `已成功导入 ${res.imported_count} 项文件`);
        } else if (res.items.some((i) => i.kind === "error")) {
          const firstErr = res.items.find((i) => i.kind === "error");
          pushToast("error", firstErr?.message || "导入文件失败");
        }
        if (res.pack_imported) {
          await refreshPacks();
          notifySidecarReloadPacks();
        }
        if (res.model_imported) {
          await refreshVoiceModels();
          await refreshModelCatalog();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("unpack", "error", `导入失败: ${msg}`);
        pushToast("error", `导入失败：${msg}`);
      }
    },
    [
      voiceRootDir,
      appendLog,
      pushToast,
      refreshPacks,
      notifySidecarReloadPacks,
      refreshVoiceModels,
      refreshModelCatalog,
      handleBindComfyLauncherPath,
    ]
  );

  const handlePickAndImportPacks = useCallback(async () => {
    try {
      const picked = await pickImportPackFiles();
      if (picked.length > 0) {
        await handleImportFilePaths(picked);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog("unpack", "error", `打开文件选择框失败: ${msg}`);
    }
  }, [handleImportFilePaths, appendLog]);

  const handleImportFilePathsRef = useRef(handleImportFilePaths);
  const appendLogRef = useRef(appendLog);
  useEffect(() => {
    handleImportFilePathsRef.current = handleImportFilePaths;
  }, [handleImportFilePaths]);
  useEffect(() => {
    appendLogRef.current = appendLog;
  }, [appendLog]);

  useEffect(() => {
    const clearDockedTimer = () => {
      if (dockedTimerRef.current !== null) {
        window.clearTimeout(dockedTimerRef.current);
        dockedTimerRef.current = null;
      }
    };

    const resetDropOverlay = () => {
      clearDockedTimer();
      dragDepthRef.current = 0;
      setDropPhase("none");
      setDropFileSummary("");
    };

    const triggerDocked = (summary: string, paths?: string[]) => {
      clearDockedTimer();
      dragDepthRef.current = 0;
      setDropFileSummary(summary);
      setDropPhase("docked");
      appendLogRef.current("unpack", "info", `已接收拖入文件：${summary}`);
      if (paths && paths.length > 0) {
        void handleImportFilePathsRef.current(paths);
      }
      dockedTimerRef.current = window.setTimeout(() => {
        setDropPhase("none");
        setDropFileSummary("");
        dockedTimerRef.current = null;
      }, 950);
    };

    let unlistenTauri: (() => void) | null = null;
    let disposed = false;

    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          const dpr = window.devicePixelRatio || 1;

          if (payload.type === "enter") {
            clearDockedTimer();
            setDropFileSummary(summarizeFileNames(payload.paths));
            const lx = payload.position.x / dpr;
            const ly = payload.position.y / dpr;
            setDropPhase(isPointOverCenterTarget(lx, ly) ? "target" : "window");
          } else if (payload.type === "over") {
            const lx = payload.position.x / dpr;
            const ly = payload.position.y / dpr;
            setDropPhase(isPointOverCenterTarget(lx, ly) ? "target" : "window");
          } else if (payload.type === "drop") {
            const summary = summarizeFileNames(payload.paths);
            triggerDocked(summary || "已接收拖入文件", payload.paths);
          } else if (payload.type === "leave") {
            resetDropOverlay();
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenTauri = unlisten;
        }
      } catch {
        // 非 Tauri 环境走 HTML5 兜底
      }
    })();

    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      clearDockedTimer();
      dragDepthRef.current += 1;
      setDropPhase(
        isPointOverCenterTarget(e.clientX, e.clientY) ? "target" : "window"
      );
    };
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      setDropPhase(
        isPointOverCenterTarget(e.clientX, e.clientY) ? "target" : "window"
      );
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        resetDropOverlay();
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      const files = Array.from(e.dataTransfer?.files ?? []).map((f) => f.name);
      triggerDocked(summarizeFileNames(files) || "已接收拖入文件");
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        resetDropOverlay();
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      disposed = true;
      clearDockedTimer();
      if (unlistenTauri) unlistenTauri();
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleStopTts = async () => {
    if (stoppingTts) return;
    setServiceError("");
    setStoppingTts(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const status = await invoke<ServiceStatusResult>("stop_voice_service");
      setServiceStatus(status);
      setTtsState(status.sidecar_running ? "running" : "stopped");
      pushToast("info", "已终止并停止月坞服务");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setServiceError(`停止服务失败：${msg}`);
      appendLog("tts", "error", `停止服务失败: ${msg}`);
      setTtsState("stopped");
    } finally {
      busyOpRef.current = false;
      setStoppingTts(false);
    }
  };

  const handleToggleTts = async () => {
    if (busyOpRef.current || ttsState === "starting") return;
    setServiceError("");

    if (ttsState === "running") {
      busyOpRef.current = true;
      setTtsState("starting");
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const status = await invoke<ServiceStatusResult>("stop_voice_service");
        setServiceStatus(status);
        setTtsState(status.sidecar_running ? "running" : "stopped");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setServiceError(`停止服务失败：${msg}`);
        appendLog("tts", "error", `停止服务失败: ${msg}`);
        setTtsState("stopped");
      } finally {
        busyOpRef.current = false;
      }
      return;
    }

    busyOpRef.current = true;
    setTtsState("starting");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const status = await invoke<ServiceStatusResult>("start_voice_service", {
        rootDir: voiceRootDir,
        lanMode,
        autoFirewall,
      });
      setServiceStatus(status);
      setTtsState(status.sidecar_running ? "running" : "stopped");
      if (status.sidecar_running && !status.backend_running) {
        pushToast(
          "info",
          "未检测到语音模型，已启动控制台底座，可直接连接酒馆与 ComfyUI 生图"
        );
      }
      void refreshVoiceModels();
      void invoke<string>("check_firewall_status", { rootDir: voiceRootDir })
        .then((res) => setFirewallAllowed(res === "yes" || res === "yes-any"))
        .catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("已手动终止")) {
        setServiceError("");
        appendLog("tts", "info", "已手动终止启动月坞服务");
      } else {
        setServiceError(msg);
        appendLog("tts", "error", `启动语音服务失败: ${msg}`);
      }
      setTtsState("stopped");
    } finally {
      busyOpRef.current = false;
    }
  };

  const handleSelectVoiceModel = async (
    model: VoiceModelInfo,
    hotRestart: boolean
  ): Promise<void> => {
    if (busyOpRef.current) return;
    setServiceError("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<string>("select_voice_model", {
        rootDir: voiceRootDir,
        modelRelPath: model.rel_path,
      });
      appendLog("tts", "info", `已写入新语音模型：${model.name} (${model.rel_path})`);
      await refreshVoiceModels();

      if (hotRestart) {
        busyOpRef.current = true;
        setTtsState("starting");
        try {
          const status = await invoke<ServiceStatusResult>("restart_voice_backend", {
            rootDir: voiceRootDir,
          });
          setServiceStatus(status);
          setTtsState(
            status.backend_running && status.sidecar_running ? "running" : "stopped"
          );
          appendLog("tts", "info", `声音模型热切换完成：${model.name}`);
        } finally {
          busyOpRef.current = false;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setServiceError(`模型切换失败：${msg}`);
      appendLog("tts", "error", `切换声音模型失败: ${msg}`);
      void syncServiceStatus();
      throw err;
    }
  };

  const handleAllowFirewall = async (): Promise<string> => {
    const { invoke } = await import("@tauri-apps/api/core");
    const msg = await invoke<string>("allow_firewall", { rootDir: voiceRootDir });
    setFirewallAllowed(true);
    return msg;
  };

  useEffect(() => {
    let cancelled = false;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) =>
        invoke<string>("check_firewall_status", { rootDir: voiceRootDir })
      )
      .then((res) => {
        if (!cancelled) {
          setFirewallAllowed(res === "yes" || res === "yes-any");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [voiceRootDir]);

  const handleToggleExtAudio = useCallback(
    async (nextEnabled: boolean) => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const saved = await invoke<boolean>("set_ext_audio_enabled", {
          rootDir: voiceRootDir,
          enabled: nextEnabled,
        });
        setExtAudioEnabled(Boolean(saved));
        appendLog(
          "tts",
          "info",
          `扩展音效包状态已更新：${saved ? "已启用" : "已停用"}`
        );
        void refreshVoiceHubData();
        notifySidecarReloadPacks();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("tts", "error", `切换扩展音效包失败: ${msg}`);
      }
    },
    [voiceRootDir, appendLog]
  );

  const visiblePacks: PackSummary[] = extAudioPresent
    ? [
        ...packs,
        {
          pack_id: "ext-audio-pack",
          name: "扩展素材包",
          author: "",
          version: "v1.0",
          description: "",
          category: "extension",
          visibility: "hidden",
          enabled: extAudioEnabled,
          is_builtin: true,
          origin: "builtin",
          size_bytes: 0,
          counts: { voices: 0, portraits: 0, ambient: 0, stickers: 0, total: 0 },
          cover_data_url: null,
          update_url: null,
          voice_obfuscated: false,
          storage_mode: "builtin",
          order: 9999,
        },
      ]
    : packs;

  const handleTogglePack = (packId: string) => {
    if (packId === "ext-audio-pack") {
      void handleToggleExtAudio(!extAudioEnabled);
      return;
    }
    const target = packs.find((p) => p.pack_id === packId);
    if (!target) return;
    const nextEnabled = !target.enabled;
    setPacks((prev) =>
      prev.map((p) => (p.pack_id === packId ? { ...p, enabled: nextEnabled } : p))
    );
    void toggleResourcePack(voiceRootDir, packId, nextEnabled)
      .then(() => {
        appendLog(
          "unpack",
          "info",
          `资源包「${target.visibility === "hidden" ? "扩展素材包" : target.name}」已${
            nextEnabled ? "启用" : "停用"
          }`
        );
        void refreshPacks();
        void refreshVoiceHubData();
        void refreshGalleryData();
        notifySidecarReloadPacks();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("unpack", "error", `切换资源包状态失败: ${msg}`);
        void refreshPacks();
      });
  };

  const handleRemovePack = (packId: string) => {
    if (packId === "ext-audio-pack") return;
    const target = packs.find((p) => p.pack_id === packId);
    void deleteResourcePack(voiceRootDir, packId)
      .then(() => {
        appendLog(
          "unpack",
          "info",
          `已卸载资源包「${
            target && target.visibility !== "hidden" ? target.name : packId
          }」`
        );
        void refreshPacks();
        void refreshVoiceHubData();
        void refreshGalleryData();
        notifySidecarReloadPacks();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("unpack", "error", `卸载资源包失败: ${msg}`);
      });
  };

  const handleSaveFromStudioToGallery = async (payload: {
    folderName: string;
    charName: string;
    imageUrl: string;
    chassisTags: string[];
  }): Promise<boolean> => {
    if (!serviceStatus.sidecar_running) {
      appendLog(
        "tts",
        "warn",
        `[图坊] 保存「${payload.charName}」失败：请先在「总览」启动侧车网关 (:7881)`
      );
      return false;
    }
    try {
      const res = await fetch(`${sidecarUrl}/library/items/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folder_name: payload.folderName,
          char_name: payload.charName,
          image_b64: payload.imageUrl,
          normalize_3_4: true,
          auto_matting: true,
        }),
      });
      if (!res.ok) {
        throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
      }
      const saved = (await res.json()) as { folder_name?: string; char_key?: string };
      if (saved?.char_key && payload.chassisTags.length > 0) {
        saveChassisTags(
          saved.folder_name || payload.folderName,
          saved.char_key,
          payload.chassisTags
        );
      }
      appendLog("tts", "info", `[图坊] 已存入「${payload.folderName} / ${payload.charName}」`);
      await refreshGalleryData();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog("tts", "error", `[图坊] 存入失败: ${msg}`);
      return false;
    }
  };

  const titleMarkStatus: MarkStatus =
    dropPhase === "target"
      ? "drop-active"
      : dropPhase === "window"
      ? "drop"
      : dropPhase === "docked"
      ? "docked"
      : ttsState === "starting"
      ? "loading"
      : ttsState === "running"
      ? "running"
      : "idle";

  const isOverlayActive =
    dropPhase !== "none" ||
    updateModalOpen ||
    mailboxOpen ||
    Boolean(relocationInfo?.should_prompt);

  const mailboxUnreadCount = mailboxItems.filter(
    (it) => !mailboxReadIds.includes(it.id)
  ).length;

  const handleMarkMailboxRead = useCallback((id: string) => {
    setMailboxReadIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveMailboxReadIds(next);
      return next;
    });
  }, []);

  const handleMarkAllMailboxRead = useCallback(() => {
    const allIds = mailboxItems.map((it) => it.id);
    setMailboxReadIds(allIds);
    saveMailboxReadIds(allIds);
  }, [mailboxItems]);

  const mailboxGuardRef = useRef({
    guideOpen: false,
    updateModalOpen: false,
    relocationPrompt: false,
    updateConfig,
  });
  mailboxGuardRef.current = {
    guideOpen,
    updateModalOpen,
    relocationPrompt: Boolean(relocationInfo?.should_prompt),
    updateConfig,
  };

  const handleSyncMailbox = useCallback(async () => {
    if (mailboxSyncing) return;
    setMailboxSyncing(true);
    try {
      const cat = await syncAnnouncementsFromGithub({
        mirrorPrefixes: updateConfig.mirror_prefixes,
        allowDirectFallback: updateConfig.allow_direct_fallback,
        proxyUrl: updateConfig.proxy_url || null,
      });
      setMailboxItems(cat.items);
      pushToast("success", `已同步最新功能动态（共 ${cat.items.length} 条）`);
    } catch {
      pushToast("info", "暂未连接到远程清单，已保留本地缓存");
    } finally {
      setMailboxSyncing(false);
    }
  }, [mailboxSyncing, updateConfig, pushToast]);

  // 启动时静默从 GitHub 同步新功能动态，并按「新用户首弹一次 / 后续上新再弹一次」规则触发自动弹窗
  useEffect(() => {
    let cancelled = false;
    const triggerAutoPopupIfNeeded = (items: AnnouncementItem[]) => {
      if (cancelled || mailboxAutoPopupDoneRef.current) return;
      const guard = mailboxGuardRef.current;
      if (guard.guideOpen || guard.updateModalOpen || guard.relocationPrompt) return;
      if (items.length === 0) return;

      const seenIds = loadMailboxSeenPopupIds();
      const allIds = items.map((it) => it.id);

      if (seenIds.length === 0) {
        // 新用户首次使用：只弹一次
        mailboxAutoPopupDoneRef.current = true;
        saveMailboxSeenPopupIds(allIds);
        setMailboxInitialId(null);
        setMailboxOpen(true);
        return;
      }

      const seenSet = new Set(seenIds);
      const freshPopupItem = items.find((it) => it.popup && !seenSet.has(it.id));
      if (freshPopupItem) {
        // 后续在 GitHub 推出带 popup: true 的新功能时，再触发一次弹窗并聚焦该条目
        mailboxAutoPopupDoneRef.current = true;
        saveMailboxSeenPopupIds([...seenIds, ...allIds]);
        setMailboxInitialId(freshPopupItem.id);
        setMailboxOpen(true);
      } else {
        mailboxAutoPopupDoneRef.current = true;
      }
    };

    const timer = window.setTimeout(() => {
      void (async () => {
        let latestItems = loadCachedAnnouncements().items;
        try {
          const cfg = mailboxGuardRef.current.updateConfig;
          const cat = await syncAnnouncementsFromGithub({
            mirrorPrefixes: cfg.mirror_prefixes,
            allowDirectFallback: cfg.allow_direct_fallback,
            proxyUrl: cfg.proxy_url || null,
          });
          if (!cancelled && cat.items.length > 0) {
            latestItems = cat.items;
            setMailboxItems(cat.items);
          }
        } catch {
          // 离线沿用本地兜底清单
        }
        triggerAutoPopupIfNeeded(latestItems);
      })();
    }, 1400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const hasPendingUpdate = Boolean(updaterState?.state.pending_update);
  const hasAvailableUpdate = Boolean(
    updateCheck && (updateCheck.diffs.length > 0 || updateCheck.shell_update_available)
  );
  const updateBadge: UpdateBadgeState =
    updateBusy === "staging" || updateBusy === "upgrading_shell"
      ? "downloading"
      : hasPendingUpdate
      ? "ready"
      : updateNotice?.type === "error"
      ? "error"
      : hasAvailableUpdate
      ? "available"
      : null;

  const updatePct =
    updateProgress && updateProgress.overall_total_bytes > 0
      ? Math.min(
          100,
          Math.round(
            (updateProgress.overall_downloaded_bytes /
              updateProgress.overall_total_bytes) *
              100
          )
        )
      : null;

  const updateStatusLabel =
    updateBusy === "upgrading_shell"
      ? updatePct !== null
        ? `升级下载中 ${updatePct}%`
        : "正在升级主程序..."
      : updateBusy === "staging"
      ? updatePct !== null
        ? `更新下载中 ${updatePct}%`
        : "更新下载中..."
      : hasPendingUpdate
      ? "更新就绪 · 点击应用"
      : updateCheck?.shell_update_available && updateCheck.shell_latest
      ? `v${updateCheck.shell_latest} 可更新`
      : hasAvailableUpdate
      ? "发现新版本"
      : "";

  const handleOpenUpdates = () => {
    if (hasAvailableUpdate || hasPendingUpdate || updateBusy === "staging" || updateBusy === "upgrading_shell") {
      setUpdateModalOpen(true);
      return;
    }
    setSettingsSection("updates");
    setActiveTab("settings");
  };

  const handleOpenUpdateSettings = () => {
    setSettingsSection("updates");
    setActiveTab("settings");
  };

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stop = await listen("moondock-exit-log-popout", () => {
          setLogPopoutMode(false);
        });
        if (disposed) stop();
        else unlisten = stop;
      } catch {
        // ignore in browser preview
      }
    })();
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  const handleEnterLogPopout = useCallback(async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("enter_log_popout");
    } catch {
      // 浏览器预览下直接切换视图
    }
    setLogPopoutMode(true);
  }, []);

  const handleRestoreFromLogPopout = useCallback(async () => {
    setLogPopoutMode(false);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("exit_log_popout");
    } catch {
      // ignore
    }
  }, []);

  const handleCloseLogPopout = useCallback(async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("hide_log_popout_to_tray");
    } catch {
      setLogPopoutMode(false);
    }
  }, []);

  if (logPopoutMode) {
    return (
      <ConsolePage
        logs={logs}
        onClearLogs={() => setLogs([])}
        popoutMode
        onRestoreFromPopout={() => void handleRestoreFromLogPopout()}
        onClosePopout={() => void handleCloseLogPopout()}
      />
    );
  }

  return (
    <div className="h-screen w-screen relative bg-[#09090B] text-[#FAFAFA] overflow-hidden flex flex-col">
      <TitleBar
        markStatus={titleMarkStatus}
        themeMode={themeMode}
        onCycleTheme={handleCycleTheme}
        onOpenGuide={() => setGuideOpen(true)}
        closeToTray={closeToTray}
      />

      <div
        className={cn(
          "flex-1 min-h-0 flex flex-col transition-all duration-200",
          isOverlayActive && "blur-[6px] scale-[0.992] opacity-65"
        )}
      >
        <div className="flex-1 min-h-0 flex">
          <Sidebar
            activeTab={activeTab}
            onSelect={setActiveTab}
            packCount={visiblePacks.length}
            galleryCount={galleryItems.length}
            voiceCount={voices.length}
            updateBadge={updateBadge}
            updateStatusLabel={updateStatusLabel}
            packUpdateCount={packUpdateCount}
            onOpenUpdates={handleOpenUpdates}
            supportHasUnread={
              activeTab !== "support" && hasUnseenIssueUpdates(supportIssues)
            }
            mailboxUnreadCount={mailboxUnreadCount}
            mailboxOpen={mailboxOpen}
            onOpenMailbox={() => {
              setMailboxInitialId(null);
              setMailboxOpen(true);
            }}
          />

          <main className="flex-1 min-w-0 overflow-y-auto px-7 py-6">
            <div
              className={cn(
                "mx-auto h-full",
                activeTab === "gallery" ? "max-w-[1440px]" : "max-w-[960px]"
              )}
            >
              {activeTab === "dashboard" && (
                <DashboardPage
                  ttsState={ttsState}
                  serviceStatus={serviceStatus}
                  serviceError={serviceError}
                  lanIp={lanIp}
                  sidecarPort={SIDECAR_PORT}
                  voiceScan={voiceScan}
                  scanningVoiceModels={scanningVoiceModels}
                  onRefreshVoiceModels={() => void refreshVoiceModels()}
                  onSelectVoiceModel={handleSelectVoiceModel}
                  onAllowFirewall={handleAllowFirewall}
                  autoFirewall={autoFirewall}
                  onAutoFirewallChange={handleAutoFirewallChange}
                  firewallAllowed={firewallAllowed}
                  onToggleTts={() => void handleToggleTts()}
                  onStopTts={() => void handleStopTts()}
                  stoppingTts={stoppingTts}
                  onNavigate={setActiveTab}
                  onNavigateEngines={(subTab) => {
                    setEnginesTab(subTab);
                    setActiveTab("engines");
                  }}
                  packCount={visiblePacks.length}
                  voiceCount={voices.length}
                  sceneAudioCount={sceneAudios.length}
                  galleryCount={galleryItems.length}
                  packCategoryUpdates={packCategoryUpdates}
                  comfyConnected={comfyConnected}
                  comfyLauncherPath={comfyLauncherPath}
                  comfyLauncherIcon={comfyLauncherIcon}
                  launchingComfy={launchingComfy}
                  onLaunchComfy={() => void handleLaunchComfy()}
                  onPickComfyLauncher={() => void handlePickComfyLauncher()}
                  engineReady={
                    detectedRoot
                      ? detectedRoot.has_backend && detectedRoot.has_sidecar
                      : true
                  }
                  markSettling={dashboardMarkSettling}
                  envBootstrapProgress={envBootstrapProgress}
                  onStartEnvBootstrap={() => void handleStartEnvBootstrap()}
                  onCancelEnvBootstrap={() => void handleCancelEnvBootstrap()}
                  modelDownloadProgress={modelDownloadProgress}
                  onQuickDownloadModel={() =>
                    void handleStartModelDownload("breeze-tts-2-q8_0", "auto")
                  }
                  onCancelModelDownload={() => void handleCancelModelDownload()}
                />
              )}
              {activeTab === "voice-studio" && (
                <VoiceStudioPage
                  rootDir={voiceRootDir}
                  sidecarUrl={sidecarUrl}
                  sidecarOnline={serviceStatus.sidecar_running}
                  backendOnline={serviceStatus.backend_running}
                  voices={voices}
                  voiceTagCounts={voiceTagCounts}
                  sceneAudios={sceneAudios}
                  sceneTrackCounts={sceneTrackCounts}
                  extAudioPresent={extAudioPresent}
                  extAudioEnabled={extAudioEnabled}
                  onToggleExtAudio={handleToggleExtAudio}
                  loading={voiceHubLoading}
                  error={voiceHubError}
                  onRefresh={refreshVoiceHubData}
                  onToast={pushToast}
                  onAppendLog={appendLog}
                />
              )}
              {activeTab === "gallery" && (
                <GalleryPage
                  rootDir={voiceRootDir}
                  sidecarUrl={sidecarUrl}
                  sidecarOnline={serviceStatus.sidecar_running}
                  items={galleryItems}
                  folders={galleryFolders}
                  loading={galleryLoading}
                  error={galleryError}
                  onRefresh={refreshGalleryData}
                  onSendToStudio={(payload) => {
                    setStudioTransfer({ ...payload, stamp: Date.now() });
                    setActiveTab("studio");
                  }}
                  onAppendLog={appendLog}
                />
              )}
              <div className={activeTab === "studio" ? "h-full" : "hidden"}>
                <StudioPage
                  rootDir={voiceRootDir}
                  comfyUrl={comfyUrl}
                  sidecarUrl={sidecarUrl}
                  sidecarOnline={serviceStatus.sidecar_running}
                  comfyConnected={comfyConnected}
                  consoleStarting={ttsState === "starting"}
                  onStartConsole={() => void handleToggleTts()}
                  folders={
                    galleryFolders.length > 0
                      ? galleryFolders.map((f) => f.name)
                      : ["自定义"]
                  }
                  transfer={studioTransfer}
                  onSaveToGallery={handleSaveFromStudioToGallery}
                />
              </div>
              {activeTab === "packs" && (
                <PacksPage
                  rootDir={voiceRootDir}
                  packsDir={packsDir}
                  catalogHash={packsCatalogHash}
                  loading={packsLoading}
                  packs={visiblePacks}
                  updateConfig={updateConfig}
                  onRefresh={() => void refreshPacks()}
                  onImportPacks={() => void handlePickAndImportPacks()}
                  onTogglePack={handleTogglePack}
                  onRemovePack={handleRemovePack}
                  onOpenSupport={() => setActiveTab("support")}
                  onPackUpdated={() => {
                    void refreshPacks();
                    void refreshVoiceHubData();
                    void refreshGalleryData();
                    notifySidecarReloadPacks();
                  }}
                  onPackUpdateCountChange={setPackUpdateCount}
                  onPackCategoryUpdatesChange={setPackCategoryUpdates}
                  onToast={pushToast}
                  onAppendLog={appendLog}
                />
              )}
              {activeTab === "engines" && (
                <EnginesPage
                  activeGroup={enginesTab}
                  onActiveGroupChange={setEnginesTab}
                  comfyUrl={comfyUrl}
                  onComfyUrlChange={handleComfyUrlChange}
                  comfyRootDir={comfyRootDir}
                  onComfyRootDirChange={handleComfyRootDirChange}
                  comfyConnected={comfyConnected}
                  onComfyConnectedChange={setComfyConnected}
                  comfyLauncherPath={comfyLauncherPath}
                  comfyLauncherIcon={comfyLauncherIcon}
                  launchingComfy={launchingComfy}
                  onPickComfyLauncher={() => void handlePickComfyLauncher()}
                  onClearComfyLauncher={handleClearComfyLauncher}
                  onLaunchComfy={() => void handleLaunchComfy()}
                  voiceRootDir={voiceRootDir}
                  onVoiceRootDirChange={handleVoiceRootDirChange}
                  onVoiceModelsUpdated={() => {
                    void refreshVoiceModels();
                    void refreshModelCatalog();
                  }}
                  modelCatalog={modelCatalog}
                  modelDownloadProgress={modelDownloadProgress}
                  onStartModelDownload={handleStartModelDownload}
                  onCancelModelDownload={handleCancelModelDownload}
                  onClearModelPart={handleClearModelPart}
                  imageModelDownloadProgress={imageModelDownloadProgress}
                  proxyUrl={updateConfig.proxy_url || undefined}
                  onToast={pushToast}
                  onAppendLog={appendLog}
                />
              )}
              {activeTab === "recommendations" && (
                <RecommendationsPage
                  updateConfig={updateConfig}
                  comfyConnected={comfyConnected}
                  comfyUrl={comfyUrl}
                  comfyRootDir={comfyRootDir}
                  onComfyRootDirChange={handleComfyRootDirChange}
                  comfyLauncherPath={comfyLauncherPath}
                  launchingComfy={launchingComfy}
                  onPickComfyLauncher={() => void handlePickComfyLauncher()}
                  onLaunchComfy={() => void handleLaunchComfy()}
                  onToast={pushToast}
                  onAppendLog={appendLog}
                />
              )}
              {activeTab === "console" && (
                <ConsolePage
                  logs={logs}
                  onClearLogs={() => setLogs([])}
                  onEnterPopout={() => void handleEnterLogPopout()}
                />
              )}
              {activeTab === "support" && (
                <SupportPage
                  appVersion={updaterState?.shell_version || "0.1.11"}
                  backendRunning={serviceStatus.backend_running}
                  sidecarRunning={serviceStatus.sidecar_running}
                  comfyConnected={comfyConnected}
                  activeModelName={
                    voiceScan?.models.find((m) => m.active)?.name || ""
                  }
                  recentLogs={logs}
                  updateConfig={updateConfig}
                  sponsorAutoExpand={sponsorAutoExpand}
                  issues={supportIssues}
                  onIssuesChange={setSupportIssues}
                  onAppendLog={appendLog}
                />
              )}
              {activeTab === "settings" && (
                <SettingsPage
                  section={settingsSection}
                  onSectionChange={setSettingsSection}
                  themeMode={themeMode}
                  onThemeModeChange={setThemeMode}
                  voiceRootDir={voiceRootDir}
                  ttsRunning={ttsState === "running"}
                  updateConfig={updateConfig}
                  onSaveUpdateConfig={handleSaveUpdateConfig}
                  updaterState={updaterState}
                  updateCheck={updateCheck}
                  updateProgress={updateProgress}
                  updateBusy={updateBusy}
                  updateNotice={updateNotice}
                  onCheckUpdates={() => void handleCheckUpdates()}
                  onStageUpdates={() => void handleStageUpdates()}
                  onApplyUpdate={() => void handleApplyUpdate()}
                  onUpgradeShell={() => void handleUpgradeShell()}
                  onOpenUpdateModal={() => setUpdateModalOpen(true)}
                  onRollbackUpdate={() => void handleRollbackUpdate()}
                  onClearUpdateCache={() => void handleClearUpdateCache()}
                  sponsorAutoExpand={sponsorAutoExpand}
                  onSponsorAutoExpandChange={handleSponsorAutoExpandChange}
                  closeToTray={closeToTray}
                  onCloseToTrayChange={handleCloseToTrayChange}
                />
              )}
            </div>
          </main>
        </div>

        <StatusBar
          ttsState={ttsState}
          sidecarRunning={serviceStatus.sidecar_running}
          backendRunning={serviceStatus.backend_running}
          engineReady={
            detectedRoot
              ? detectedRoot.has_backend && detectedRoot.has_sidecar
              : true
          }
          voiceModelsCount={voiceScan?.models.length ?? 0}
          serviceError={serviceError}
          ttsPort={SIDECAR_PORT}
          comfyConnected={comfyConnected}
          comfyLauncherConfigured={Boolean(comfyLauncherPath.trim())}
          appVersion={updaterState?.shell_version || "0.1.11"}
          updateBadge={updateBadge}
          updateStatusLabel={updateStatusLabel}
          checkingUpdates={updateBusy === "checking"}
          quickHint={statusQuickHint}
          onNavigate={(tab) => {
            if (tab === "engines") setEnginesTab("comfyui");
            setActiveTab(tab);
          }}
          onQuickCheckUpdates={() => void handleCheckUpdates({ fromStatusBar: true })}
          onOpenUpdates={handleOpenUpdates}
          onOpenUpdateSettings={handleOpenUpdateSettings}
        />
      </div>

      <GlobalDropOverlay
        phase={dropPhase}
        fileSummary={dropFileSummary}
        resolvedTheme={resolvedTheme}
      />
      <UpdateModal
        open={updateModalOpen}
        updateCheck={updateCheck}
        updaterState={updaterState}
        updateProgress={updateProgress}
        updateBusy={updateBusy}
        updateNotice={updateNotice}
        onConfirmUpgrade={() => void handleUnifiedUpgrade()}
        onSwitchChannel={() => void handleSwitchUpdateChannel()}
        onClose={() => setUpdateModalOpen(false)}
      />
      <FeatureMailboxModal
        open={mailboxOpen}
        items={mailboxItems}
        readIds={mailboxReadIds}
        initialSelectedId={mailboxInitialId}
        syncing={mailboxSyncing}
        mirrorPrefixes={updateConfig.mirror_prefixes}
        onMarkRead={handleMarkMailboxRead}
        onMarkAllRead={handleMarkAllMailboxRead}
        onSyncRemote={() => void handleSyncMailbox()}
        onNavigate={setActiveTab}
        onClose={() => setMailboxOpen(false)}
      />
      <RelocationGuardModal
        info={relocationInfo}
        busy={relocationBusy}
        errorText={relocationError}
        onPickDir={handlePickExistingInstallDir}
        onConfirmRelocate={(dir) => void handleConfirmRelocate(dir)}
        onDismissFresh={() => setRelocationInfo(null)}
      />
      <GuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        engineReady={
          detectedRoot
            ? detectedRoot.has_backend && detectedRoot.has_sidecar
            : true
        }
        voiceModelsCount={voiceScan?.models.length ?? 0}
        comfyConnected={comfyConnected}
        comfyRootDir={comfyRootDir}
        onComfyRootDirChange={handleComfyRootDirChange}
        comfyLauncherPath={comfyLauncherPath}
        launchingComfy={launchingComfy}
        onPickComfyLauncher={() => void handlePickComfyLauncher()}
        onLaunchComfy={() => void handleLaunchComfy()}
        firewallAllowed={firewallAllowed}
        lanUrl={`http://${lanIp}:${SIDECAR_PORT}`}
        mirrorPrefix={updateConfig.mirror_prefixes?.[0]}
        proxyUrl={updateConfig.proxy_url || undefined}
        envBootstrapProgress={envBootstrapProgress}
        onStartEnvBootstrap={() => void handleStartEnvBootstrap()}
        onCancelEnvBootstrap={() => void handleCancelEnvBootstrap()}
        modelDownloadProgress={modelDownloadProgress}
        onQuickDownloadVoiceModel={() =>
          void handleStartModelDownload("breeze-tts-2-q8_0", "auto")
        }
        onCancelVoiceModelDownload={() => void handleCancelModelDownload()}
        imageModelDownloadProgress={imageModelDownloadProgress}
        onAllowFirewall={handleAllowFirewall}
        onNavigate={setActiveTab}
        onToast={pushToast}
      />
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
