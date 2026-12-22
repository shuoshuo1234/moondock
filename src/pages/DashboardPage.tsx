import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Play,
  Square,
  Copy,
  Check,
  ShieldCheck,
  Upload,
  ArrowUpRight,
  CheckCircle2,
  Package,
  QrCode,
  RefreshCw,
  AlertTriangle,
  Loader2,
  X,
  Download,
} from "lucide-react";
import { MoonDockMark, type MarkStatus } from "../components/MoonDockMark";
import type { NavTab } from "../components/Sidebar";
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
  onNavigate: (tab: NavTab) => void;
  packCount: number;
  voiceCount?: number;
  comfyConnected: boolean;
  comfyLauncherPath?: string;
  launchingComfy?: boolean;
  onLaunchComfy?: () => void;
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
  onNavigate,
  packCount,
  voiceCount = 0,
  comfyConnected,
  comfyLauncherPath = "",
  launchingComfy = false,
  onLaunchComfy,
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

  const readySteps =
    (engineReady ? 1 : 0) + (models.length > 0 ? 1 : 0) + (packCount > 0 ? 1 : 0);
  const modelDownloading = isModelDownloadActive(modelDownloadProgress);
  const envBootstrapping = isEnvBootstrapActive(envBootstrapProgress);
  const isPartialRunning =
    ttsState === "stopped" &&
    (serviceStatus.backend_running || serviceStatus.sidecar_running);

  return (
    <div className="space-y-5">
      {/* 页面抬头 */}
      <div className="flex items-center justify-between">
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          总览
        </h1>
      </div>

      {/* 顶部区：65% / 35% 核心控制条 */}
      <div className="grid grid-cols-12 gap-4">
        {/* 左 65% (col-span-8)：Breeze TTS 2 主引擎卡片 */}
        <section className="col-span-12 lg:col-span-8 rounded-xl bg-[#141417] border border-white/[0.07] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex items-center justify-center shrink-0">
                <MoonDockMark
                  size={44}
                  status={markStatus}
                  className="text-zinc-50"
                />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-[15px] font-medium text-zinc-50">
                    Breeze TTS 2
                  </h2>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.06] font-mono text-[11px] text-zinc-300">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        ttsState === "running"
                          ? "bg-emerald-400"
                          : ttsState === "starting"
                          ? "bg-amber-400 animate-pulse"
                          : isPartialRunning
                          ? "bg-amber-400"
                          : "bg-zinc-600"
                      }`}
                    />
                    {ttsState === "running"
                      ? "运行中"
                      : ttsState === "starting"
                      ? "处理中"
                      : isPartialRunning
                      ? "部分运行"
                      : "已停止"}
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-zinc-400 font-mono">
                  侧车 :{sidecarPort} · 推理 :{serviceStatus.backend_port} · 4轨环境音混音
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isPartialRunning && onStopTts && (
                <button
                  type="button"
                  onClick={onStopTts}
                  disabled={switchingModel}
                  title="停止后台残留的单边进程"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.06] text-zinc-300 hover:bg-white/[0.11] hover:text-zinc-100 border border-white/[0.08] text-[12px] transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" />
                  停止残留
                </button>
              )}
              <button
                type="button"
                onClick={onToggleTts}
                disabled={ttsState === "starting" || switchingModel}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-medium transition-colors shrink-0 ${
                  ttsState === "running"
                    ? "bg-white/[0.08] text-zinc-100 hover:bg-white/[0.12] border border-white/[0.08]"
                    : "bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60"
                }`}
              >
                {ttsState === "running" ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    停止服务
                  </>
                ) : ttsState === "starting" ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    处理中...
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isPartialRunning ? "补全启动" : "启动服务"}
                  </>
                )}
              </button>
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
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-zinc-100">
                  <span>1. 语音引擎</span>
                  {!engineReady && (
                    <InfoHint text="单文件运行时可一键从国内镜像自动补全推理引擎、侧车与基础音色/音效，支持断点续传且不覆盖已有个人素材。" />
                  )}
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                  {envBootstrapping
                    ? `${envBootstrapProgress?.component_label || "正在补全"} · ${
                        envBootstrapProgress?.status === "extracting"
                          ? "校验解压中"
                          : formatSpeed(envBootstrapProgress?.speed_bps ?? 0)
                      }`
                    : engineReady
                    ? "本地程序已就位"
                    : "缺少运行环境，可一键补全"}
                </div>
              </div>
              {engineReady ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : envBootstrapping ? (
                <Loader2 className="w-4 h-4 text-zinc-300 animate-spin shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-400 mt-1 shrink-0" />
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
                    {Math.round(envBootstrapProgress?.percent ?? 0)}%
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
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-zinc-100">
                  2. 声音模型
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                  {modelDownloading
                    ? `${modelDownloadProgress?.source_label || "正在下载"} · ${formatSpeed(
                        modelDownloadProgress?.speed_bps ?? 0
                      )}`
                    : activeModel
                    ? `${activeModel.name} (${formatBytes(activeModel.size_bytes)})`
                    : "还没找到模型，可一键下载"}
                </div>
              </div>
              {models.length > 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : modelDownloading ? (
                <Loader2 className="w-4 h-4 text-zinc-300 animate-spin shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-400 mt-1 shrink-0" />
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
                  <span className="font-mono text-[10px] text-zinc-400">
                    {Math.round(modelDownloadProgress?.percent ?? 0)}% ·{" "}
                    {formatBytes(modelDownloadProgress?.downloaded_bytes ?? 0)}
                  </span>
                  {onCancelModelDownload && (
                    <button
                      type="button"
                      onClick={onCancelModelDownload}
                      className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-zinc-300 transition-colors"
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
                    onClick={() => onNavigate("engines")}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.1] text-[11px] text-zinc-200 transition-colors"
                  >
                    {models.length > 0 ? "管理" : "选源"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 3. 声音素材 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[13px] font-medium text-zinc-100">
                  3. 声音素材
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  音色和环境音效
                </div>
              </div>
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            </div>
            <div className="font-mono text-[11px] text-zinc-500">
              已装好 {packCount} 个
            </div>
          </div>
        </div>
      </section>

      {/* 底部区：拖入安装 + 本地素材概览 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#141417]/60 border border-dashed border-white/[0.12] p-5 flex items-center gap-4 hover:border-white/[0.22] transition-colors">
          <div className="w-10 h-10 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-center shrink-0">
            <Upload className="w-4 h-4 text-zinc-300" />
          </div>
          <div>
            <div className="text-[13px] font-medium text-zinc-200">
              拖文件进来就能装
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              素材包、压缩包、模型或 ComfyUI 启动器快捷方式往窗口一扔就行
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 flex items-center justify-between">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-center shrink-0">
              <Package className="w-4 h-4 text-zinc-300" />
            </div>
            <div>
              <div className="text-[13px] font-medium text-zinc-200">
                本地素材
              </div>
              <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                {voiceCount} 个音色 · 4轨音效 · 画图
                {comfyConnected ? "已连上" : "未连"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!comfyConnected && comfyLauncherPath && onLaunchComfy && (
              <button
                type="button"
                disabled={launchingComfy}
                onClick={onLaunchComfy}
                title="一键拉起已绑定的 ComfyUI 启动器"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[12px] font-medium transition-colors"
              >
                {launchingComfy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                启动画图
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate("packs")}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] text-[12px] text-zinc-300 transition-colors"
            >
              管理
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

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
