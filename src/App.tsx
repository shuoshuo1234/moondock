import { useCallback, useEffect, useRef, useState } from "react";
import { TitleBar } from "./components/TitleBar";
import { Sidebar, type NavTab } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { GlobalDropOverlay, type DropPhase } from "./components/GlobalDropOverlay";
import type { MarkStatus } from "./components/MoonDockMark";
import { DashboardPage } from "./pages/DashboardPage";
import { GalleryPage, type GalleryCharacter } from "./pages/GalleryPage";
import { StudioPage, type StudioDraftTransfer } from "./pages/StudioPage";
import { PacksPage, type ResourcePack } from "./pages/PacksPage";
import { EnginesPage } from "./pages/EnginesPage";
import { ConsolePage, type LogEntry } from "./pages/ConsolePage";
import { SettingsPage } from "./pages/SettingsPage";
import { LogoTunerPage } from "./dev/logo-tuner/LogoTunerPage";
import { cn } from "./lib/utils";
import type {
  ServiceLogEvent,
  ServiceStatusResult,
  VoiceModelInfo,
  VoiceScanResult,
} from "./lib/voiceService";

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
  {
    pack_id: "ext-mature-pack-01",
    name: "hidden-internal-name",
    category: "extension",
    version: "v1.2",
    size: "128 MB",
    enabled: true,
    visibility: "hidden",
  },
];

const INITIAL_FOLDERS = ["个人收藏", "番薯采集", "原创角色"];
const VOICE_ROOT_STORAGE_KEY = "moondock.voice.rootDir.v1";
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
  const [comfyUrl, setComfyUrl] = useState("http://127.0.0.1:8188");
  const [comfyConnected, setComfyConnected] = useState(false);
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

  const [logs, setLogs] = useState<LogEntry[]>(() => [
    {
      id: 1,
      time: nowTimeStr(),
      source: "tts",
      level: "info",
      message: "MoonDock 控制端已就绪（语音后端 :7870 / 侧车网关 :7881）",
    },
  ]);

  // 图坊与生图台共享状态
  const [galleryFolders, setGalleryFolders] = useState<string[]>(INITIAL_FOLDERS);
  const [galleryItems, setGalleryItems] = useState<GalleryCharacter[]>([]);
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

  // 启动时初始化状态、获取 LAN IP、扫描模型并订阅 Rust 实时日志流
  useEffect(() => {
    let unlistenLogs: (() => void) | null = null;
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
    };
  }, [appendLog, syncServiceStatus, refreshVoiceModels]);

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

  const handleTogglePack = (packId: string) => {
    setPacks((prev) =>
      prev.map((p) => (p.pack_id === packId ? { ...p, enabled: !p.enabled } : p))
    );
  };

  const handleRemovePack = (packId: string) => {
    setPacks((prev) => prev.filter((p) => p.pack_id !== packId));
  };

  const handleAddGalleryFolder = (name: string) => {
    setGalleryFolders((prev) => (prev.includes(name) ? prev : [...prev, name]));
  };

  const handleSaveFromStudioToGallery = (payload: {
    folderName: string;
    charName: string;
    imageUrl: string;
    chassisTags: string[];
  }) => {
    handleAddGalleryFolder(payload.folderName);
    setGalleryItems((prev) => {
      const existing = prev.find(
        (i) =>
          i.folder_name === payload.folderName && i.char_name === payload.charName
      );
      const newMedia = {
        id: `stand-${Date.now()}`,
        kind: "stand" as const,
        url: payload.imageUrl,
        active: true,
      };
      if (existing) {
        return prev.map((i) =>
          i.char_key === existing.char_key
            ? {
                ...i,
                cover_url: payload.imageUrl,
                chassisTags:
                  payload.chassisTags.length > 0
                    ? payload.chassisTags
                    : i.chassisTags,
                media: [newMedia, ...i.media.map((m) => ({ ...m, active: false }))],
              }
            : i
        );
      }
      return [
        {
          char_key: `studio-${Date.now()}`,
          char_name: payload.charName,
          folder_name: payload.folderName,
          source: "personal",
          cover_url: payload.imageUrl,
          media: [newMedia],
          chassisTags: payload.chassisTags,
        },
        ...prev,
      ];
    });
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
        />

        <div className="flex-1 min-h-0 flex">
          <Sidebar
            activeTab={activeTab}
            onSelect={setActiveTab}
            packCount={packs.length}
            galleryCount={galleryItems.length}
          />

          <main className="flex-1 min-w-0 overflow-y-auto px-7 py-6">
            <div className="max-w-[960px] mx-auto h-full">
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
                  packCount={packs.length}
                  comfyConnected={comfyConnected}
                />
              )}
              {activeTab === "gallery" && (
                <GalleryPage
                  items={galleryItems}
                  folders={galleryFolders}
                  onAddFolder={handleAddGalleryFolder}
                  onAddItem={(item) => setGalleryItems((prev) => [item, ...prev])}
                  onUpdateItem={(updated) =>
                    setGalleryItems((prev) =>
                      prev.map((i) =>
                        i.char_key === updated.char_key ? updated : i
                      )
                    )
                  }
                  onDeleteItem={(key) =>
                    setGalleryItems((prev) =>
                      prev.filter((i) => i.char_key !== key)
                    )
                  }
                  onSendToStudio={(payload) => {
                    setStudioTransfer({ ...payload, stamp: Date.now() });
                    setActiveTab("studio");
                  }}
                />
              )}
              <div className={activeTab === "studio" ? "h-full" : "hidden"}>
                <StudioPage
                  comfyUrl={comfyUrl}
                  sidecarUrl={`http://127.0.0.1:${SIDECAR_PORT}`}
                  folders={galleryFolders}
                  transfer={studioTransfer}
                  onSaveToGallery={handleSaveFromStudioToGallery}
                />
              </div>
              {activeTab === "packs" && (
                <PacksPage
                  packs={packs}
                  onTogglePack={handleTogglePack}
                  onRemovePack={handleRemovePack}
                />
              )}
              {activeTab === "engines" && (
                <EnginesPage
                  comfyUrl={comfyUrl}
                  onComfyUrlChange={setComfyUrl}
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
              {activeTab === "settings" && <SettingsPage />}
              {activeTab === "dev-logo" && <LogoTunerPage />}
            </div>
          </main>
        </div>

        <StatusBar
          ttsState={ttsState}
          ttsPort={SIDECAR_PORT}
          comfyConnected={comfyConnected}
        />
      </div>

      <GlobalDropOverlay phase={dropPhase} fileSummary={dropFileSummary} />
    </div>
  );
}

export default App;
