import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Play,
  Square,
  Copy,
  Check,
  ShieldCheck,
  Upload,
  CheckCircle2,
  QrCode,
  RefreshCw,
  AlertTriangle,
  Loader2,
  X,
  Download,
  Volume2,
  AudioLines,
  Images,
  Link2,
  Sparkles,
} from "lucide-react";
import { MoonDockMark, type MarkStatus } from "../components/MoonDockMark";
import type { NavTab } from "../components/Sidebar";
import type { EngineGroupTab } from "./EnginesPage";
import {
  formatBytes,
  type ServiceStatusResult,
  type VoiceModelInfo,
  type VoiceScanResult,
} from "../lib/voiceService";
import {
  formatSpeed,
  isModelDownloadActive,
  type ModelDownloadProgress,
} from "../lib/modelDownloader";
import {
  isEnvBootstrapActive,
  type EnvBootstrapProgress,
} from "../lib/bootstrapService";
import { InfoHint } from "../components/InfoHint";

interface DashboardPageProps {
  ttsState: "stopped" | "starting" | "running";
  serviceStatus: ServiceStatusResult;
  serviceError: string;
  lanIp: string;
  sidecarPort: number;
  voiceScan: VoiceScanResult | null;
  scanningVoiceModels: boolean;
  onRefreshVoiceModels: () => void;
  onSelectVoiceModel: (model: VoiceModelInfo, hotRestart: boolean) => Promise<void>;
  onAllowFirewall: () => Promise<string>;
  autoFirewall?: boolean;
  onAutoFirewallChange?: (enabled: boolean) => void;
  firewallAllowed?: boolean;
  onToggleTts: () => void;
  onStopTts?: () => void;
  stoppingTts?: boolean;
  onNavigate: (tab: NavTab) => void;
  onNavigateEngines?: (subTab: EngineGroupTab) => void;
  packCount: number;
  voiceCount?: number;
  sceneAudioCount?: number;
  galleryCount?: number;
  packCategoryUpdates?: Record<string, number>;
  comfyConnected: boolean;
  comfyLauncherPath?: string;
  comfyLauncherIcon?: string;
  launchingComfy?: boolean;
  onLaunchComfy?: () => void;
  onPickComfyLauncher?: () => void;
  engineReady?: boolean;
  markSettling?: boolean;
  envBootstrapProgress?: EnvBootstrapProgress | null;
  onStartEnvBootstrap?: () => void;
  onCancelEnvBootstrap?: () => void;
  modelDownloadProgress?: ModelDownloadProgress | null;
  onQuickDownloadModel?: () => void;
  onCancelModelDownload?: () => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  ttsState,
  serviceStatus,
  serviceError,
  lanIp,
  sidecarPort,
  voiceScan,
  scanningVoiceModels,
  onRefreshVoiceModels,
  onSelectVoiceModel,
  onAllowFirewall,
  autoFirewall = true,
  onAutoFirewallChange,
  firewallAllowed = false,
  onToggleTts,
  onStopTts,
  stoppingTts = false,
  onNavigate,
  onNavigateEngines,
  packCount,
  voiceCount = 0,
  sceneAudioCount = 0,
  galleryCount = 0,
  packCategoryUpdates = {},
  comfyConnected,
  comfyLauncherPath = "",
  comfyLauncherIcon = "",
  launchingComfy = false,
  onLaunchComfy,
  onPickComfyLauncher,
  engineReady = true,
  markSettling = false,
  envBootstrapProgress = null,
  onStartEnvBootstrap,
  onCancelEnvBootstrap,
  modelDownloadProgress = null,
  onQuickDownloadModel,
  onCancelModelDownload,
}) => {
  const [copied, setCopied] = useState(false);
  const [firewallBusy, setFirewallBusy] = useState(false);
  const [firewallNotice, setFirewallNotice] = useState<string>("");
  const [pendingModel, setPendingModel] = useState<VoiceModelInfo | null>(null);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrZoomOpen, setQrZoomOpen] = useState(false);
  const [bindLauncherModalOpen, setBindLauncherModalOpen] = useState(false);

  const lanUrl = `http://${lanIp}:${sidecarPort}`;
  const models = voiceScan?.models ?? [];
  const activeModel = models.find((m) => m.active) ?? null;

  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(lanUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#09090B",
        light: "#FFFFFF",
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [lanUrl]);

  const markStatus: MarkStatus =
    ttsState === "starting"
      ? "loading"
      : markSettling
      ? "settle"
      : "idle";

  const handleCopy = () => {
    void navigator.clipboard?.writeText(lanUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleFirewallClick = async () => {
    if (firewallBusy) return;
    setFirewallBusy(true);
    setFirewallNotice("");
    try {
      const msg = await onAllowFirewall();
      setFirewallNotice(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFirewallNotice(msg);
    } finally {
      setFirewallBusy(false);
    }
  };

  const handleModelSelectChange = (relPath: string) => {
    const target = models.find((m) => m.rel_path === relPath);
    if (!target || target.active || switchingModel || ttsState === "starting") {
      return;
    }
    if (ttsState === "running") {
      setPendingModel(target);
      return;
    }
    setSwitchingModel(true);
    void onSelectVoiceModel(target, false)
      .catch(() => {})
      .finally(() => setSwitchingModel(false));
  };

  const handleConfirmHotSwitch = async () => {
    if (!pendingModel) return;
    const target = pendingModel;
    setPendingModel(null);
    setSwitchingModel(true);
    try {
      await onSelectVoiceModel(target, true);
    } catch {
      // 错误已在 App 层写入日志与 serviceError
    } finally {
      setSwitchingModel(false);
    }
  };

  const hasAudioAssets = voiceCount > 0 || sceneAudioCount > 0;
  const readySteps =
    (engineReady ? 1 : 0) + (models.length > 0 ? 1 : 0) + (hasAudioAssets ? 1 : 0);
  const modelDownloading = isModelDownloadActive(modelDownloadProgress);
  const envBootstrapping = isEnvBootstrapActive(envBootstrapProgress);
  const isSidecarOnlyRunning =
    ttsState === "running" &&
    serviceStatus.sidecar_running &&
    !serviceStatus.backend_running;
  const isPartialRunning =
    ttsState === "stopped" &&
    serviceStatus.backend_running &&
    !serviceStatus.sidecar_running;

  return (
    <div className="space-y-4">
      {/* 页面抬头 + 右侧全局拖拽提示（方案 A：表达全窗口生效能力，不误导为局部投放框） */}
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50 shrink-0">
          总览
        </h1>

        <div className="mv-drop-hint-group group relative inline-flex items-center gap-2 px-2.5 py-1 rounded-full select-none cursor-default">
          <Upload
            className="mv-drop-hint-icon w-[17px] h-[17px] text-zinc-400/75 group-hover:text-zinc-200 shrink-0"
            style={{
              WebkitMaskImage:
                "linear-gradient(155deg, rgba(0,0,0,0.95) 18%, rgba(0,0,0,0.25) 100%)",
              maskImage:
                "linear-gradient(155deg, rgba(0,0,0,0.95) 18%, rgba(0,0,0,0.25) 100%)",
            }}
          />
          <span className="text-[12px] text-zinc-500 group-hover:text-zinc-300 tracking-wide transition-colors duration-200 whitespace-nowrap">
            支持拖入素材包 / 模型 / 启动器
          </span>
          <span
            role="tooltip"
            data-keep-dark="true"
            className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-150 absolute right-0 top-full mt-1.5 z-40 whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-[#18181B]/95 backdrop-blur-md border border-white/[0.12] shadow-xl text-[11px] text-zinc-300"
          >
            拖到窗口任意位置松手即可自动识别安装
          </span>
        </div>
      </div>

      {/* 顶部区：65% / 35% 核心控制条 */}
      <div className="grid grid-cols-12 gap-4">
        {/* 左 65% (col-span-8)：Breeze TTS 2 主引擎卡片 */}
        <section className="col-span-12 lg:col-span-8 rounded-xl bg-[#141417] border border-white/[0.07] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
              <div className="flex items-center justify-center shrink-0">
                <MoonDockMark
                  size={44}
                  status={markStatus}
                  className="text-zinc-50"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-[15px] font-medium text-zinc-50 whitespace-nowrap truncate">
                    Breeze TTS 2
                  </h2>
                  <span
                    title={
                      isSidecarOnlyRunning
                        ? "控制台底座 (:7881) 已运行，可直接连接酒馆与 ComfyUI 生图；未加载语音推理后端"
                        : undefined
                    }
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.06] font-mono text-[11px] text-zinc-300 whitespace-nowrap shrink-0"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        ttsState === "running"
                          ? isSidecarOnlyRunning
                            ? "bg-sky-400"
                            : "bg-emerald-400"
                          : ttsState === "starting"
                          ? "bg-amber-400 animate-pulse"
                          : isPartialRunning
                          ? "bg-amber-400"
                          : "bg-zinc-600"
                      }`}
                    />
                    {ttsState === "running"
                      ? isSidecarOnlyRunning
                        ? "仅底座"
                        : "运行中"
                      : ttsState === "starting"
                      ? "处理中"
                      : isPartialRunning
                      ? "部分运行"
                      : "已停止"}
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-zinc-400 font-mono whitespace-nowrap truncate">
                  侧车 :{sidecarPort} · 推理 :{serviceStatus.backend_port}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isPartialRunning && onStopTts && (
                <button
                  type="button"
                  onClick={onStopTts}
                  disabled={switchingModel || stoppingTts}
                  title="停止后台残留的单边进程"
                  className="inline-flex items-center gap-1.5 px-3 h-[38px] rounded-lg bg-white/[0.06] text-zinc-300 hover:bg-white/[0.11] hover:text-zinc-100 border border-white/[0.08] text-[12px] transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" />
                  停止残留
                </button>
              )}

              {/* 动态拆分控制轨：未启动时宽按钮「启动月坞」；启动后往左平滑收窄并支持终止，右侧展开 ComfyUI 快捷启动位 */}
              <div className="w-[248px] flex items-center shrink-0">
                <button
                  type="button"
                  onClick={
                    ttsState === "starting"
                      ? onStopTts
                      : onToggleTts
                  }
                  disabled={stoppingTts || switchingModel}
                  title={
                    ttsState === "starting"
                      ? "点击立即终止启动并释放进程"
                      : ttsState === "running"
                      ? "停止月坞控制台与语音推理"
                      : "启动月坞控制台与语音服务"
                  }
                  className={`flex-1 min-w-0 h-[38px] px-3.5 rounded-lg text-[13px] font-medium transition-all duration-300 ease-out inline-flex items-center justify-center gap-2 whitespace-nowrap overflow-hidden ${
                    ttsState === "running"
                      ? "bg-white/[0.08] text-zinc-100 hover:bg-white/[0.12] border border-white/[0.08]"
                      : ttsState === "starting"
                      ? "bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 border border-rose-500/30 disabled:opacity-60"
                      : "bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60"
                  }`}
                >
                  {ttsState === "running" ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>停止月坞</span>
                    </>
                  ) : ttsState === "starting" ? (
                    stoppingTts ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>终止中...</span>
                      </>
                    ) : (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>终止启动</span>
                      </>
                    )
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>{isPartialRunning ? "补全启动" : "启动月坞"}</span>
                    </>
                  )}
                </button>

                <div
                  className={`overflow-hidden transition-all duration-300 ease-out shrink-0 ${
                    ttsState === "starting" || ttsState === "running"
                      ? "w-[122px] ml-2 opacity-100"
                      : "w-0 ml-0 opacity-0 pointer-events-none"
                  }`}
                >
                  {comfyConnected ? (
                    <button
                      type="button"
                      disabled
                      title="ComfyUI 已启动并连接正常"
                      className="w-[122px] h-[38px] px-2.5 rounded-lg bg-white/[0.04] text-zinc-500 border border-white/[0.06] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-default"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-400/75 shrink-0" />
                      <span>已启动</span>
                    </button>
                  ) : comfyLauncherPath ? (
                    <button
                      type="button"
                      disabled={launchingComfy}
                      onClick={onLaunchComfy}
                      title={`快捷启动：${(
                        comfyLauncherPath.split(/[\\/]/).pop() || comfyLauncherPath
                      ).replace(/\.lnk$/i, "")}`}
                      className="w-[122px] h-[38px] px-2.5 rounded-lg bg-white/[0.1] hover:bg-white/[0.16] text-zinc-100 border border-white/[0.12] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-60"
                    >
                      {launchingComfy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : comfyLauncherIcon ? (
                        <img
                          src={comfyLauncherIcon}
                          alt=""
                          className="w-3.5 h-3.5 rounded-xs object-contain shrink-0"
                        />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{launchingComfy ? "触发中..." : "启动 ComfyUI"}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBindLauncherModalOpen(true)}
                      title="尚未绑定 ComfyUI 启动器，点击引导绑定"
                      className="w-[122px] h-[38px] px-2.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] text-zinc-300 hover:text-zinc-100 border border-dashed border-white/[0.18] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5 shrink-0" />
                      <span>绑定 ComfyUI</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 精简声音模型热切换选择器 */}
          <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-[#0D0D0F] border border-white/[0.06]">
            <div className="flex items-center text-[12px] text-zinc-400 shrink-0">
              <span>声音模型</span>
            </div>
            <div className="flex items-center gap-2 flex-1 min-w-0">
              {models.length > 0 ? (
                <select
                  value={activeModel?.rel_path ?? ""}
                  disabled={switchingModel || ttsState === "starting"}
                  onChange={(e) => handleModelSelectChange(e.target.value)}
                  className="flex-1 min-w-0 w-full px-2.5 py-1 rounded-md bg-[#141417] border border-white/[0.08] font-mono text-[11px] text-zinc-200 focus:outline-none focus:border-white/25 disabled:opacity-60"
                >
                  {!activeModel && (
                    <option value="" disabled>
                      请选择模型...
                    </option>
                  )}
                  {models.map((m) => (
                    <option
                      key={m.rel_path}
                      value={m.rel_path}
                      className="bg-[#141417]"
                    >
                      {m.name} ({formatBytes(m.size_bytes)})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
                  <span className="text-[11px] text-zinc-500 truncate">
                    {modelDownloading
                      ? `下载中 ${Math.round(modelDownloadProgress?.percent ?? 0)}%`
                      : voiceScan?.error || "未检测到本地语音模型"}
                  </span>
                  {modelDownloading && onCancelModelDownload ? (
                    <button
                      type="button"
                      onClick={() => void onCancelModelDownload()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-[11px] font-medium transition-colors shrink-0"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      暂停
                    </button>
                  ) : !modelDownloading && onQuickDownloadModel ? (
                    <button
                      type="button"
                      onClick={onQuickDownloadModel}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[11px] font-medium transition-colors shrink-0"
                    >
                      <Download className="w-3 h-3" />
                      一键下载
                    </button>
                  ) : null}
                </div>
              )}
              <button
                type="button"
                onClick={onRefreshVoiceModels}
                disabled={scanningVoiceModels}
                title="重新扫描本地模型"
                className="p-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-zinc-400 hover:text-zinc-200 transition-colors shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${scanningVoiceModels ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>

          {serviceError && (
            <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300">
              {serviceError}
            </div>
          )}

          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-white/[0.06] text-[12px]">
            <div>
              <div className="text-zinc-500">语音推理 (:7870)</div>
              <div className="mt-0.5 font-mono text-zinc-200">
                {serviceStatus.backend_running ? "已就绪" : "未运行"}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">侧车网关 (:{sidecarPort})</div>
              <div className="mt-0.5 font-mono text-zinc-200">
                {serviceStatus.sidecar_running ? "已就绪" : "未运行"}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">当前激活权重</div>
              <div className="mt-0.5 font-mono text-zinc-200 truncate">
                {activeModel ? activeModel.name : "--"}
              </div>
            </div>
          </div>
        </section>

        {/* 右 35% (col-span-4)：手机端扫码连接卡 */}
        <section className="col-span-12 lg:col-span-4 rounded-xl bg-[#141417] border border-white/[0.07] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-medium text-zinc-100">
                手机端直连
              </h2>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                局域网下手机扫码
              </p>
            </div>
            <button
              type="button"
              data-keep-light="true"
              onClick={() => setQrZoomOpen(true)}
              title="点击放大二维码"
              className="w-16 h-16 p-1 rounded-lg bg-white text-zinc-950 flex items-center justify-center shrink-0 border border-white/10 hover:scale-105 transition-transform cursor-pointer overflow-hidden"
            >
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`扫码连接 ${lanUrl}`}
                  className="w-full h-full object-contain block"
                />
              ) : (
                <QrCode className="w-9 h-9" />
              )}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#09090B] border border-white/[0.06]">
              <span
                title={lanUrl}
                className="font-mono text-[11px] text-zinc-300 select-all truncate"
              >
                {lanUrl}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
                title="复制地址"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-[12px]">
              <label className="flex items-center gap-2 text-zinc-300 cursor-pointer min-w-0">
                <input
                  type="checkbox"
                  checked={autoFirewall}
                  onChange={(e) => onAutoFirewallChange?.(e.target.checked)}
                  className="w-3.5 h-3.5 accent-zinc-100 shrink-0"
                />
                <span className="truncate">运行自动放行防火墙</span>
              </label>

              {firewallAllowed ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  已放行
                </span>
              ) : (
                <button
                  type="button"
                  disabled={firewallBusy}
                  onClick={() => void handleFirewallClick()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.08] hover:bg-white/[0.14] text-[11px] text-zinc-200 transition-colors disabled:opacity-60 shrink-0"
                >
                  {firewallBusy && (
                    <Loader2 className="w-3 h-3 animate-spin text-zinc-300" />
                  )}
                  {firewallBusy ? "授权中" : "立即放行"}
                </button>
              )}
            </div>

            {firewallNotice && !firewallAllowed && (
              <div className="text-[11px] text-zinc-400 leading-snug">
                {firewallNotice}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 中部区：启动前检查 */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[12px] font-medium text-zinc-400">
            启动前检查
          </h3>
          <span className="font-mono text-[11px] text-zinc-500">
            {readySteps} / 3 好了
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {/* 1. 语音引擎 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 text-[13px] font-medium text-zinc-100">
                <span className="truncate">1. 语音引擎</span>
                <InfoHint
                  tone={
                    serviceError && engineReady
                      ? "error"
                      : !engineReady
                      ? "warn"
                      : "default"
                  }
                  text={
                    envBootstrapping
                      ? `正在下载并部署基础运行环境（${Math.round(
                          envBootstrapProgress?.percent ?? 0
                        )}%）。\n支持断点续传，不会覆盖已有个人素材。`
                      : !engineReady
                      ? `未检测到完整的 Breeze TTS 2 推理程序或侧车网关。\n当前目录：${
                          voiceScan?.root_dir || "未识别"
                        }\n解决办法：点击下方「一键补全」自动从国内镜像拉取，支持断点续传。`
                      : serviceError
                      ? `运行程序已就位，但最近一次启动报错：\n${serviceError}\n目录：${
                          voiceScan?.root_dir || "自动探测中..."
                        }`
                      : `语音推理后端与侧车网关程序均已就位。\n当前目录：${
                          voiceScan?.root_dir || "自动探测中..."
                        }`
                  }
                />
              </div>
              {engineReady ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : envBootstrapping ? (
                <Loader2 className="w-4 h-4 text-zinc-300 animate-spin shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
              )}
            </div>
            {envBootstrapping ? (
              <div className="space-y-1.5">
                <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-zinc-100 transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(4, envBootstrapProgress?.percent ?? 0)
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-zinc-400 truncate">
                    {envBootstrapProgress?.step_total
                      ? `${envBootstrapProgress.step_index}/${envBootstrapProgress.step_total} · `
                      : ""}
                    {Math.round(envBootstrapProgress?.percent ?? 0)}% ·{" "}
                    {envBootstrapProgress?.status === "extracting"
                      ? "校验解压中"
                      : formatSpeed(envBootstrapProgress?.speed_bps ?? 0)}
                  </span>
                  {onCancelEnvBootstrap && (
                    <button
                      type="button"
                      onClick={onCancelEnvBootstrap}
                      className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-zinc-300 transition-colors shrink-0"
                    >
                      暂停
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-zinc-500 truncate">
                  {voiceScan?.root_dir || "自动探测中..."}
                </span>
                {!engineReady && onStartEnvBootstrap && (
                  <button
                    type="button"
                    onClick={onStartEnvBootstrap}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[11px] font-medium transition-colors shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    一键补全
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 2. 声音模型 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 text-[13px] font-medium text-zinc-100">
                <span className="truncate">2. 声音模型</span>
                <InfoHint
                  align="center"
                  tone={
                    voiceScan?.error && models.length === 0
                      ? "error"
                      : models.length === 0
                      ? "warn"
                      : "default"
                  }
                  text={
                    modelDownloading
                      ? `正在下载声音模型：${
                          modelDownloadProgress?.filename || "Breeze TTS 2"
                        }\n来源：${modelDownloadProgress?.source_label || "自动"} · ${formatSpeed(
                          modelDownloadProgress?.speed_bps ?? 0
                        )}\n进度：${Math.round(
                          modelDownloadProgress?.percent ?? 0
                        )}%（支持暂停与断点续传）。`
                      : activeModel
                      ? `当前激活模型：${activeModel.name}\n体积：${formatBytes(
                          activeModel.size_bytes
                        )}\n本地共识别 ${models.length} 个声音模型，可在上方下拉框随时切换。`
                      : `本地模型目录未检测到可用的声音大模型。${
                          voiceScan?.error ? `\n扫描提示：${voiceScan.error}` : ""
                        }\n解决办法：点下方「一键下载」免梯拉取，点「选源」可自选镜像，或把已下载的模型文件直接拖进窗口。`
                  }
                />
              </div>
              {models.length > 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : modelDownloading ? (
                <Loader2 className="w-4 h-4 text-zinc-300 animate-spin shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
              )}
            </div>
            {modelDownloading ? (
              <div className="space-y-1.5">
                <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-zinc-100 transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(2, modelDownloadProgress?.percent ?? 0)
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-zinc-400 truncate">
                    {Math.round(modelDownloadProgress?.percent ?? 0)}% ·{" "}
                    {formatSpeed(modelDownloadProgress?.speed_bps ?? 0)}
                  </span>
                  {onCancelModelDownload && (
                    <button
                      type="button"
                      onClick={onCancelModelDownload}
                      className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-zinc-300 transition-colors shrink-0"
                    >
                      暂停
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-zinc-500 truncate">
                  {models.length > 0 ? `找到 ${models.length} 个模型` : "多源免梯下载"}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {models.length === 0 && onQuickDownloadModel && (
                    <button
                      type="button"
                      onClick={onQuickDownloadModel}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[11px] font-medium transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      一键下载
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onNavigateEngines
                        ? onNavigateEngines("voice")
                        : onNavigate("engines")
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-200 transition-colors"
                  >
                    {models.length > 0 ? "管理" : "选源"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 3. 声音素材 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-3.5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 text-[13px] font-medium text-zinc-100">
                <span className="truncate">3. 声音素材</span>
                <InfoHint
                  align="right"
                  tone={voiceCount === 0 && sceneAudioCount === 0 ? "warn" : "default"}
                  text={
                    voiceCount === 0 && sceneAudioCount === 0
                      ? "当前未检测到本地音色或音效文件。\n解决办法：将 .mvpack 素材包直接拖进窗口，或在左侧「资源包」页导入。"
                      : `当前已装载 ${voiceCount} 个音色、${sceneAudioCount} 个四轨音效（来自基础库与 ${packCount} 个扩展资源包）。\n可直接将新的 .mvpack 素材包拖进窗口增量安装。`
                  }
                />
              </div>
              {hasAudioAssets ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
              )}
            </div>
            <div className="font-mono text-[11px] text-zinc-500">
              {hasAudioAssets
                ? `已装好 ${packCount} 个资源包`
                : packCount > 0
                ? `${packCount} 个资源包（暂无启用音色/音效）`
                : "暂未导入声音素材包"}
            </div>
          </div>
        </div>
      </section>

      {/* 底部区：方案 A 自适应紧凑素材小格（无占比条、无重复圆点、与上方 3 列严格对齐、支持分类更新提醒与未来扩展） */}
      {(() => {
        // 后续新增素材类（如表情包 sticker、预设等）只需在此数组追加一项即可自动平铺与支持更新提醒
        const statItems = [
          {
            id: "voice",
            label: "音色",
            count: voiceCount,
            iconClass: "text-sky-400/80 group-hover:text-sky-300",
            icon: Volume2,
            tab: "voice-studio" as NavTab,
            updateCount: packCategoryUpdates.voice || 0,
          },
          {
            id: "ambient",
            label: "音效",
            count: sceneAudioCount,
            iconClass: "text-emerald-400/80 group-hover:text-emerald-300",
            icon: AudioLines,
            tab: "voice-studio" as NavTab,
            updateCount: packCategoryUpdates.ambient || 0,
          },
          {
            id: "character",
            label: "图坊角色",
            count: galleryCount,
            iconClass: "text-amber-400/80 group-hover:text-amber-300",
            icon: Images,
            tab: "gallery" as NavTab,
            updateCount: packCategoryUpdates.character || 0,
          },
        ];

        return (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            {statItems.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  className="relative group rounded-xl bg-[#141417]/75 hover:bg-[#141417] border border-white/[0.06] hover:border-white/[0.13] transition-all duration-200"
                >
                  <button
                    type="button"
                    onClick={() => onNavigate(item.tab)}
                    className="w-full h-[50px] px-4 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:scale-110 ${item.iconClass}`}
                      />
                      <span className="text-[12.5px] text-zinc-400 group-hover:text-zinc-200 transition-colors truncate">
                        {item.label}
                      </span>
                    </span>
                    <span className="font-mono text-[15px] font-medium text-zinc-100 shrink-0">
                      {item.count}
                    </span>
                  </button>

                  {item.updateCount > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigate("packs");
                      }}
                      title={`有 ${item.updateCount} 个${item.label}类资源包可更新，点击前往更新`}
                      className="absolute -top-2 right-2.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#141417] border border-emerald-400/40 text-[10px] font-mono text-emerald-300 hover:bg-emerald-500/20 shadow-md transition-colors cursor-pointer"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span>↑{item.updateCount}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* 引导绑定 ComfyUI 启动器弹窗 */}
      {bindLauncherModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setBindLauncherModalOpen(false)}
        >
          <div
            className="w-full max-w-[420px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center shrink-0">
                  <Link2 className="w-4 h-4 text-zinc-200" />
                </div>
                <div>
                  <h3 className="text-[14px] font-medium text-zinc-100">
                    绑定本地 ComfyUI 启动器
                  </h3>
                  <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">
                    选择你平时打开 ComfyUI 用的启动器（如秋叶绘世启动器、桌面快捷方式或启动脚本），也可以直接把桌面图标拖进窗口。绑定后可在此一键启动，并自动同步到「引擎与扩展」。
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBindLauncherModalOpen(false)}
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setBindLauncherModalOpen(false);
                  if (onNavigateEngines) onNavigateEngines("comfyui");
                  else onNavigate("engines");
                }}
                className="px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300 transition-colors"
              >
                去引擎与扩展
              </button>
              <button
                type="button"
                onClick={() => {
                  setBindLauncherModalOpen(false);
                  onPickComfyLauncher?.();
                }}
                className="px-3.5 py-1.5 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 transition-colors"
              >
                选择启动器 / 快捷方式
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 二维码放大弹窗 */}
      {qrZoomOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setQrZoomOpen(false)}
        >
          <div
            className="w-full max-w-[320px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-medium text-zinc-100">
                  手机端直连
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  局域网下手机扫码
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQrZoomOpen(false)}
                className="p-1 rounded text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              data-keep-light="true"
              className="aspect-square w-full rounded-xl bg-white p-3 flex items-center justify-center border border-zinc-200"
            >
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`扫码连接 ${lanUrl}`}
                  className="w-full h-full object-contain block"
                />
              ) : (
                <QrCode className="w-24 h-24 text-zinc-900" />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-[#09090B] border border-white/[0.06]">
              <span className="font-mono text-[12px] text-zinc-200 truncate">
                {lanUrl}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
                title="复制地址"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 热切换二次确认弹窗 */}
      {pendingModel && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[420px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <h3 className="text-[14px] font-medium text-zinc-100">
                  确认热切换声音模型？
                </h3>
                <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">
                  切换为{" "}
                  <span className="font-mono text-zinc-200">
                    {pendingModel.name}
                  </span>{" "}
                  （{formatBytes(pendingModel.size_bytes)}）将重启语音推理后端（:7870）并短暂中断当前语音播放，侧车网关保持在线。
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => setPendingModel(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300 transition-colors"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmHotSwitch()}
                className="px-3.5 py-1.5 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 transition-colors"
              >
                确认热切换
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
