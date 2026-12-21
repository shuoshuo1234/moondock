import { useCallback, useEffect, useRef, useState } from "react";
import { TitleBar } from "./components/TitleBar";
import { Sidebar, type NavTab, type UpdateBadgeState } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { GlobalDropOverlay, type DropPhase } from "./components/GlobalDropOverlay";
import type { MarkStatus } from "./components/MoonDockMark";
import { DashboardPage } from "./pages/DashboardPage";
import { GalleryPage, type GalleryCharacter } from "./pages/GalleryPage";
import { VoiceStudioPage } from "./pages/VoiceStudioPage";
import { StudioPage, type StudioDraftTransfer } from "./pages/StudioPage";
import { PacksPage, type ResourcePack } from "./pages/PacksPage";
import { EnginesPage } from "./pages/EnginesPage";
import { ConsolePage, type LogEntry } from "./pages/ConsolePage";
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
  loadUpdateConfig,
  saveUpdateConfig,
  toRustUpdateConfig,
  type ApplyUpdateResult,
  type UpdateCheckResult,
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
  FEEDBACK_REPO,
  hasUnseenIssueUpdates,
  loadSponsorAutoExpand,
  loadTrackedIssueNumbers,
  saveSponsorAutoExpand,
  type GithubIssueSummary,
} from "./lib/supportService";

const INITIAL_PACKS: ResourcePack[] = [
  {
    pack_id: "core-voices-cn",
    name: "基础中文角色音色包",
    category: "voice",
    version: "v1.4.0",
    size: "184 MB",
    itemSummary: "包含 18 个高表现力参考音色（含情绪样本）",
    enabled: true,
    visibility: "public",
  },
  {
    pack_id: "ambient-4track-base",
    name: "基础四轨环境音效包",
    category: "ambient",
    version: "v1.1.2",
    size: "92 MB",
    itemSummary: "雨声、酒馆人声、壁炉与室内微风 4 轨无缝循环",
    enabled: true,
    visibility: "public",
  },
  {
    pack_id: "char-ref-starter",
    name: "角色参考特征预设",
    category: "character",
    version: "v0.9.0",
    size: "46 MB",
    itemSummary: "适配 SnapRef-Moss-PRE1 的基础姿态与画风锚点",
    enabled: false,
    visibility: "public",
  },
];

const VOICE_ROOT_STORAGE_KEY = "moondock.voice.rootDir.v1";
const COMFY_URL_STORAGE_KEY = "moondock.comfy.url.v1";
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
  const [ttsState, setTtsState] = useState<"stopped" | "starting" | "running">("stopped");
  const [serviceStatus, setServiceStatus] = useState<ServiceStatusResult>({
    backend_running: false,
    sidecar_running: false,
    backend_port: 7870,
    sidecar_port: SIDECAR_PORT,
  });
  const [serviceError, setServiceError] = useState<string>("");
  const [lanIp, setLanIp] = useState<string>("127.0.0.1");
  const [lanMode] = useState<boolean>(true);
  const [comfyUrl, setComfyUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(COMFY_URL_STORAGE_KEY) || "http://127.0.0.1:8188";
    } catch {
      return "http://127.0.0.1:8188";
    }
  });
  const [comfyConnected, setComfyConnected] = useState(false);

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
  const [packs, setPacks] = useState<ResourcePack[]>(INITIAL_PACKS);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyTheme(loadThemeMode())
  );
  const [sponsorAutoExpand, setSponsorAutoExpand] = useState<boolean>(() =>
    loadSponsorAutoExpand()
  );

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
    "idle" | "checking" | "staging" | "applying" | "rolling_back"
  >("idle");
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
      setServiceStatus(status);
      if (status.backend_running && status.sidecar_running) {
        setTtsState("running");
      } else if (!busyOpRef.current) {
        setTtsState("stopped");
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

  // 启动时初始化状态、获取 LAN IP、扫描模型并订阅 Rust 实时日志流与更新进度流
  useEffect(() => {
    let unlistenLogs: (() => void) | null = null;
    let unlistenUpdate: (() => void) | null = null;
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
    };
  }, [appendLog, syncServiceStatus, refreshVoiceModels]);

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

  const handleSaveUpdateConfig = (cfg: UpdateConfig) => {
    setUpdateConfig(cfg);
    saveUpdateConfig(cfg);
    appendLog("tts", "info", `[updater] 已保存更新与加速配置（镜像源 ${cfg.mirror_prefixes.length} 个）`);
  };

  const handleCheckUpdates = async () => {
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
      } else {
        setUpdateNotice({
          type: "info",
          text: `发现 ${res.diffs.length} 个待更新文件${
            res.shell_update_available && res.shell_latest
              ? `，桌面壳亦有新版 v${res.shell_latest}`
              : ""
          }（跳过 ${res.unchanged_count} 个未改动文件）`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateNotice({ type: "error", text: `检查更新失败：${msg}` });
      appendLog("tts", "error", `[updater] 检查更新失败: ${msg}`);
    } finally {
      setUpdateBusy("idle");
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
    setThemeMode((prev) =>
      prev === "dark" ? "light" : prev === "light" ? "system" : "dark"
    );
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

  useEffect(() => {
    const clearDockedTimer = () => {
      if (dockedTimerRef.current !== null) {
        window.clearTimeout(dockedTimerRef.current);
        dockedTimerRef.current = null;
      }
    };

    const triggerDocked = (summary: string) => {
      clearDockedTimer();
      setDropFileSummary(summary);
      setDropPhase("docked");
      appendLog("unpack", "info", `已接收拖入文件：${summary}`);
      dockedTimerRef.current = window.setTimeout(() => {
        setDropPhase("none");
        setDropFileSummary("");
        dockedTimerRef.current = null;
      }, 850);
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
            triggerDocked(summary || "已接收拖入文件");
          } else if (payload.type === "leave") {
            setDropPhase("none");
            setDropFileSummary("");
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
        setDropPhase("none");
        setDropFileSummary("");
      }
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      const files = Array.from(e.dataTransfer?.files ?? []).map((f) => f.name);
      triggerDocked(summarizeFileNames(files) || "已接收拖入文件");
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);

    return () => {
      disposed = true;
      clearDockedTimer();
      if (unlistenTauri) unlistenTauri();
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [appendLog]);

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
        setTtsState(
          status.backend_running && status.sidecar_running ? "running" : "stopped"
        );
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
      });
      setServiceStatus(status);
      setTtsState(
        status.backend_running && status.sidecar_running ? "running" : "stopped"
      );
      void refreshVoiceModels();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setServiceError(msg);
      appendLog("tts", "error", `启动语音服务失败: ${msg}`);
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
    return invoke<string>("allow_firewall", { rootDir: voiceRootDir });
  };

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
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog("tts", "error", `切换扩展音效包失败: ${msg}`);
      }
    },
    [voiceRootDir, appendLog]
  );

  const visiblePacks: ResourcePack[] = extAudioPresent
    ? [
        ...packs,
        {
          pack_id: "ext-audio-pack",
          name: "hidden-internal-name",
          category: "extension",
          version: "v1.0",
          size: "—",
          enabled: extAudioEnabled,
          visibility: "hidden",
        },
      ]
    : packs;

  const handleTogglePack = (packId: string) => {
    if (packId === "ext-audio-pack") {
      void handleToggleExtAudio(!extAudioEnabled);
      return;
    }
    setPacks((prev) =>
      prev.map((p) => (p.pack_id === packId ? { ...p, enabled: !p.enabled } : p))
    );
  };

  const handleRemovePack = (packId: string) => {
    if (packId === "ext-audio-pack") return;
    setPacks((prev) => prev.filter((p) => p.pack_id !== packId));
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

  const isOverlayActive = dropPhase !== "none";

  const hasPendingUpdate = Boolean(updaterState?.state.pending_update);
  const hasAvailableUpdate = Boolean(
    updateCheck && (updateCheck.diffs.length > 0 || updateCheck.shell_update_available)
  );
  const updateBadge: UpdateBadgeState =
    updateBusy === "staging"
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
    updateBusy === "staging"
      ? updatePct !== null
        ? `更新下载中 ${updatePct}%`
        : "更新下载中..."
      : hasPendingUpdate
      ? "更新就绪 · 点击应用"
      : hasAvailableUpdate
      ? "发现新版本"
      : "";

  const handleOpenUpdates = () => {
    setSettingsSection("updates");
    setActiveTab("settings");
  };

  return (
    <div className="h-screen w-screen relative bg-[#09090B] text-[#FAFAFA] overflow-hidden">
      <div
        className={cn(
          "h-full w-full flex flex-col transition-all duration-200",
          isOverlayActive && "blur-[6px] scale-[0.992] opacity-65"
        )}
      >
        <TitleBar
          markStatus={titleMarkStatus}
          lanReady={ttsState === "running"}
          lanPort={SIDECAR_PORT}
          themeMode={themeMode}
          onCycleTheme={handleCycleTheme}
        />

        <div className="flex-1 min-h-0 flex">
          <Sidebar
            activeTab={activeTab}
            onSelect={setActiveTab}
            packCount={visiblePacks.length}
            galleryCount={galleryItems.length}
            voiceCount={voices.length}
            updateBadge={updateBadge}
            supportHasUnread={
              activeTab !== "support" && hasUnseenIssueUpdates(supportIssues)
            }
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
                  onToggleTts={() => void handleToggleTts()}
                  onNavigate={setActiveTab}
                  packCount={visiblePacks.length}
                  voiceCount={voices.length}
                  comfyConnected={comfyConnected}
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
                  comfyUrl={comfyUrl}
                  sidecarUrl={sidecarUrl}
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
                  packs={visiblePacks}
                  onTogglePack={handleTogglePack}
                  onRemovePack={handleRemovePack}
                />
              )}
              {activeTab === "engines" && (
                <EnginesPage
                  comfyUrl={comfyUrl}
                  onComfyUrlChange={handleComfyUrlChange}
                  comfyConnected={comfyConnected}
                  onComfyConnectedChange={setComfyConnected}
                  voiceRootDir={voiceRootDir}
                  onVoiceRootDirChange={handleVoiceRootDirChange}
                  onVoiceModelsUpdated={() => void refreshVoiceModels()}
                  onAppendLog={appendLog}
                />
              )}
              {activeTab === "console" && (
                <ConsolePage logs={logs} onClearLogs={() => setLogs([])} />
              )}
              {activeTab === "support" && (
                <SupportPage
                  appVersion={updaterState?.shell_version || "0.1.0"}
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
                  onRollbackUpdate={() => void handleRollbackUpdate()}
                  onClearUpdateCache={() => void handleClearUpdateCache()}
                  sponsorAutoExpand={sponsorAutoExpand}
                  onSponsorAutoExpandChange={handleSponsorAutoExpandChange}
                />
              )}
            </div>
          </main>
        </div>

        <StatusBar
          ttsState={ttsState}
          ttsPort={SIDECAR_PORT}
          comfyConnected={comfyConnected}
          appVersion={updaterState?.shell_version || "0.1.0"}
          updateBadge={updateBadge}
          updateStatusLabel={updateStatusLabel}
          onOpenUpdates={handleOpenUpdates}
        />
      </div>

      <GlobalDropOverlay
        phase={dropPhase}
        fileSummary={dropFileSummary}
        resolvedTheme={resolvedTheme}
      />
    </div>
  );
}

export default App;
