import React, { useEffect, useState } from "react";
import {
  RefreshCw,
  Download,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Trash2,
  Loader2,
  Play,
  Sun,
  Moon,
  Monitor,
  ChevronDown,
  ChevronRight,
  ArrowUpCircle,
} from "lucide-react";
import { cn } from "../lib/utils";
import { formatBytes } from "../lib/voiceService";
import type { ThemeMode } from "../lib/themeStore";
import {
  DEFAULT_MANIFEST_URL,
  DEFAULT_MIRROR_PREFIXES,
  PROTECTED_PATHS_LABEL,
  formatTimestamp,
  type UpdateCheckResult,
  type UpdateConfig,
  type UpdateProgressEvent,
  type UpdaterStateResponse,
} from "../lib/updaterService";

export type SettingsSection = "general" | "network" | "mirrors" | "updates";

interface SettingsPageProps {
  section?: SettingsSection;
  onSectionChange?: (section: SettingsSection) => void;
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  voiceRootDir: string;
  ttsRunning: boolean;
  updateConfig: UpdateConfig;
  onSaveUpdateConfig: (cfg: UpdateConfig) => void;
  updaterState: UpdaterStateResponse | null;
  updateCheck: UpdateCheckResult | null;
  updateProgress: UpdateProgressEvent | null;
  updateBusy:
    | "idle"
    | "checking"
    | "staging"
    | "applying"
    | "rolling_back"
    | "upgrading_shell";
  updateNotice: { type: "info" | "success" | "error"; text: string } | null;
  onCheckUpdates: () => void;
  onStageUpdates: () => void;
  onApplyUpdate: () => void;
  onUpgradeShell?: () => void;
  onOpenUpdateModal?: () => void;
  onRollbackUpdate: () => void;
  onClearUpdateCache: () => void;
  sponsorAutoExpand: boolean;
  onSponsorAutoExpandChange: (enabled: boolean) => void;
  closeToTray: boolean;
  onCloseToTrayChange: (enabled: boolean) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  section: controlledSection,
  onSectionChange,
  themeMode,
  onThemeModeChange,
  voiceRootDir,
  ttsRunning,
  updateConfig,
  onSaveUpdateConfig,
  updaterState,
  updateCheck,
  updateProgress,
  updateBusy,
  updateNotice,
  onCheckUpdates,
  onStageUpdates,
  onApplyUpdate,
  onUpgradeShell,
  onOpenUpdateModal,
  onRollbackUpdate,
  onClearUpdateCache,
  sponsorAutoExpand,
  onSponsorAutoExpandChange,
  closeToTray,
  onCloseToTrayChange,
}) => {
  const [localSection, setLocalSection] = useState<SettingsSection>("general");
  const section = controlledSection ?? localSection;
  const setSection = (s: SettingsSection) => {
    setLocalSection(s);
    onSectionChange?.(s);
  };

  const [autoStart, setAutoStart] = useState(false);
  const [dataDir, setDataDir] = useState(voiceRootDir || "E:\\C\\MoonVoice");
  const [backupBusy, setBackupBusy] = useState<"idle" | "export" | "restore">("idle");
  const [backupNotice, setBackupNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleExportPersonalBackup = async () => {
    if (backupBusy !== "idle") return;
    setBackupBusy("export");
    setBackupNotice(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<{ output_path: string; size_bytes: number; file_count: number }>(
        "export_personal_backup",
        { rootDir: dataDir }
      );
      setBackupNotice({
        type: "success",
        text: `已导出个人换机备份（${res.file_count} 个文件，${formatBytes(res.size_bytes)}）至：${res.output_path}`,
      });
    } catch (err) {
      setBackupNotice({
        type: "error",
        text: `导出换机备份失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBackupBusy("idle");
    }
  };

  const handleRestorePersonalBackup = async () => {
    if (backupBusy !== "idle") return;
    if (ttsRunning) {
      setBackupNotice({
        type: "error",
        text: "请先在「总览」停止月坞服务，再执行换机备份还原。",
      });
      return;
    }
    setBackupBusy("restore");
    setBackupNotice(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const picked = await invoke<string | null>("pick_personal_backup_file");
      if (!picked) {
        setBackupBusy("idle");
        return;
      }
      const res = await invoke<{ restored_files: number; backup_path: string }>(
        "restore_personal_backup",
        { rootDir: dataDir, backupZipPath: picked }
      );
      setBackupNotice({
        type: "success",
        text: `已从备份还原 ${res.restored_files} 个个人数据文件，刷新图坊/声坊即可查看。`,
      });
    } catch (err) {
      setBackupNotice({
        type: "error",
        text: `还原失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBackupBusy("idle");
    }
  };
  const [port, setPort] = useState("7881");
  const [lanEnabled, setLanEnabled] = useState(true);
  const [mirror, setMirror] = useState("modelscope");

  const [manifestDraft, setManifestDraft] = useState(updateConfig.manifest_url);
  const [mirrorsText, setMirrorsText] = useState(updateConfig.mirror_prefixes.join("\n"));
  const [allowDirect, setAllowDirect] = useState(updateConfig.allow_direct_fallback);
  const [proxyDraft, setProxyDraft] = useState(updateConfig.proxy_url);
  const [autoCheck, setAutoCheck] = useState(updateConfig.auto_check_on_startup);
  const [cfgSavedTip, setCfgSavedTip] = useState(false);
  const [showAdvancedMirrors, setShowAdvancedMirrors] = useState(false);

  const [confirmMode, setConfirmMode] = useState<"apply" | "rollback" | null>(null);

  useEffect(() => {
    setDataDir(voiceRootDir);
  }, [voiceRootDir]);

  useEffect(() => {
    setManifestDraft(updateConfig.manifest_url);
    setMirrorsText(updateConfig.mirror_prefixes.join("\n"));
    setAllowDirect(updateConfig.allow_direct_fallback);
    setProxyDraft(updateConfig.proxy_url);
    setAutoCheck(updateConfig.auto_check_on_startup);
  }, [updateConfig]);

  const handleSaveCfg = () => {
    const prefixes = mirrorsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    onSaveUpdateConfig({
      manifest_url: manifestDraft.trim() || DEFAULT_MANIFEST_URL,
      mirror_prefixes: prefixes,
      allow_direct_fallback: allowDirect,
      proxy_url: proxyDraft.trim(),
      auto_check_on_startup: autoCheck,
    });
    setCfgSavedTip(true);
    setTimeout(() => setCfgSavedTip(false), 1800);
  };

  const handleResetMirrors = () => {
    setManifestDraft(DEFAULT_MANIFEST_URL);
    setMirrorsText(DEFAULT_MIRROR_PREFIXES.join("\n"));
    setAllowDirect(true);
    setProxyDraft("");
  };

  const openExternal = async (url: string) => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const pending = updaterState?.state.pending_update ?? null;
  const lastBackup = updaterState?.state.last_backup ?? null;
  const shellVersion = updaterState?.shell_version ?? "0.1.11";
  const sidecarCurrent = updaterState?.state.applied_sidecar_version ?? null;
  const runtimeCurrent = updaterState?.state.applied_runtime_version ?? null;

  const progressPct =
    updateProgress && updateProgress.overall_total_bytes > 0
      ? Math.min(
          100,
          Math.round(
            (updateProgress.overall_downloaded_bytes /
              updateProgress.overall_total_bytes) *
              100
          )
        )
      : updateProgress && updateProgress.file_total_bytes > 0
      ? Math.min(
          100,
          Math.round(
            (updateProgress.file_downloaded_bytes / updateProgress.file_total_bytes) *
              100
          )
        )
      : null;

  const handleApplyClick = () => {
    if (!pending) return;
    if (ttsRunning) {
      setConfirmMode("apply");
    } else {
      onApplyUpdate();
    }
  };

  const busyAny = updateBusy !== "idle";

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          设置
        </h1>
      </div>

      {/* 30% 左侧锚点 + 70% 右侧表单 */}
      <div className="grid grid-cols-12 gap-5">
        <div className="col-span-12 md:col-span-3 space-y-1">
          {(
            [
              ["general", "基础与存储迁移"],
              ["network", "网络与防火墙"],
              ["mirrors", "下载与镜像源"],
              ["updates", "更新与加速"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={cn(
                "w-full flex items-center justify-between text-left px-3 py-2 rounded-md text-[13px] transition-colors",
                section === id
                  ? "bg-white/[0.08] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              )}
            >
              <span>{label}</span>
              {id === "updates" && (pending || (updateCheck && updateCheck.diffs.length > 0)) && (
                <span
                  className={cn(
                    "w-1.5 h-1.5 rounded-full",
                    pending ? "bg-emerald-400" : "bg-amber-400"
                  )}
                />
              )}
            </button>
          ))}
        </div>

        <div className="col-span-12 md:col-span-9 rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-5">
          {section === "general" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    外观主题
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    亮色采用低眩光柔雾纸白层次，图片角标自动保持深色可读
                  </div>
                </div>
                <div className="flex items-center bg-[#09090B] p-0.5 rounded-lg border border-white/[0.07]">
                  {(
                    [
                      ["dark", "暗色", Moon],
                      ["light", "亮色", Sun],
                      ["system", "跟随系统", Monitor],
                    ] as const
                  ).map(([mode, label, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onThemeModeChange(mode)}
                      className={cn(
                        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors",
                        themeMode === mode
                          ? "bg-white/[0.12] text-zinc-50 font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    开机自动启动
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    登录 Windows 后静默在系统托盘拉起 MoonDock
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoStart}
                  onChange={(e) => setAutoStart(e.target.checked)}
                  className="w-4 h-4 accent-zinc-100"
                />
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    关闭按钮最小化到托盘
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    防止误点关闭中断手机酒馆的语音播放
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={closeToTray}
                  onChange={(e) => onCloseToTrayChange(e.target.checked)}
                  className="w-4 h-4 accent-zinc-100"
                />
              </div>

              <div className="pt-4 border-t border-white/[0.06] space-y-2">
                <div className="text-[13px] font-medium text-zinc-100">
                  数据存储根目录（模型与资源包）
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={dataDir}
                    onChange={(e) => setDataDir(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  />
                  <button
                    type="button"
                    className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200 transition-colors"
                  >
                    迁移目录
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      个人换机备份与还原
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      打包你的全部立绘库（含番组采集与生图台二改）、音色库、自建资源包与配置到桌面，不含语音大模型，换电脑一键还原
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={backupBusy !== "idle"}
                      onClick={() => void handleExportPersonalBackup()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium disabled:opacity-50 transition-colors"
                    >
                      {backupBusy === "export" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      导出换机备份
                    </button>
                    <button
                      type="button"
                      disabled={backupBusy !== "idle"}
                      onClick={() => void handleRestorePersonalBackup()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200 disabled:opacity-50 transition-colors"
                    >
                      {backupBusy === "restore" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      从备份还原
                    </button>
                  </div>
                </div>
                {backupNotice && (
                  <div
                    className={cn(
                      "px-3 py-2 rounded-lg text-[11.5px] border break-all",
                      backupNotice.type === "success"
                        ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                        : "bg-rose-500/10 border-rose-500/25 text-rose-300"
                    )}
                  >
                    {backupNotice.text}
                  </div>
                )}
              </div>
            </>
          )}

          {section === "network" && (
            <>
              <div className="space-y-2">
                <div className="text-[13px] font-medium text-zinc-100">
                  TTS 侧车监听端口
                </div>
                <input
                  type="text"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-36 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                />
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    允许局域网设备访问
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    绑定 0.0.0.0，供同一 Wi-Fi 下的手机和平板连接
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lanEnabled}
                  onChange={(e) => setLanEnabled(e.target.checked)}
                  className="w-4 h-4 accent-zinc-100"
                />
              </div>
            </>
          )}

          {section === "mirrors" && (
            <div className="space-y-3">
              <div className="text-[13px] font-medium text-zinc-100">
                大模型下载镜像源
              </div>
              <select
                value={mirror}
                onChange={(e) => setMirror(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
              >
                <option value="modelscope">魔搭 ModelScope（国内直连推荐）</option>
                <option value="hf-mirror">HF-Mirror 镜像站</option>
                <option value="huggingface">HuggingFace 官方源</option>
              </select>
            </div>
          )}

          {section === "updates" && (
            <div className="space-y-5">
              {/* 分层版本状态卡片 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 space-y-1">
                  <div className="text-[11px] text-zinc-500">L1 桌面壳 · MoonDock</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[13px] text-zinc-100">
                      v{shellVersion}
                    </span>
                    {updateCheck?.shell_update_available && updateCheck.shell_latest && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[10px]">
                        新 v{updateCheck.shell_latest}
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 space-y-1">
                  <div className="text-[11px] text-zinc-500">L2 侧车网关 · 方案 A</div>
                  <div className="font-mono text-[13px] text-zinc-100 flex items-center gap-1.5">
                    <span>{sidecarCurrent ? `v${sidecarCurrent}` : "本地基线"}</span>
                    {updateCheck?.sidecar_latest && (
                      <span className="text-[11px] text-zinc-500">
                        → v{updateCheck.sidecar_latest}
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 space-y-1">
                  <div className="text-[11px] text-zinc-500">L3 推理后端 · Runtime</div>
                  <div className="font-mono text-[13px] text-zinc-100 flex items-center gap-1.5">
                    <span>{runtimeCurrent ? `v${runtimeCurrent}` : "本地基线"}</span>
                    {updateCheck?.runtime_latest && (
                      <span className="text-[11px] text-zinc-500">
                        → v{updateCheck.runtime_latest}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* 显著升级卡片：只要有可用更新或已暂存更新即高亮呈现 */}
              {(updateCheck?.shell_update_available ||
                (updateCheck && updateCheck.diffs.length > 0) ||
                pending) && (
                <div className="rounded-xl bg-[#16161B] border border-amber-400/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-100">
                      <ArrowUpCircle className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>
                        {updateCheck?.shell_update_available && updateCheck.shell_latest
                          ? `发现新版本 MoonDock v${updateCheck.shell_latest}`
                          : pending
                          ? `更新已就绪（${pending.files.length} 个组件文件待应用）`
                          : `发现 ${updateCheck?.diffs.length ?? 0} 个组件更新`}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-zinc-400 leading-relaxed">
                      {updateCheck?.release_notes ||
                        "自动通过国内加速源下载并校验完整性，用户自定义音色、立绘与模型数据绝不覆盖。"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyAny}
                      onClick={() => {
                        if (onOpenUpdateModal) {
                          onOpenUpdateModal();
                        } else if (updateCheck?.shell_update_available && onUpgradeShell) {
                          onUpgradeShell();
                        } else if (pending) {
                          handleApplyClick();
                        } else {
                          onStageUpdates();
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-50 hover:bg-zinc-200 text-[12.5px] font-medium text-zinc-950 disabled:opacity-60 transition-colors"
                    >
                      {busyAny ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {updateBusy === "upgrading_shell"
                        ? "正在升级..."
                        : "立即升级"}
                    </button>
                    {updateCheck?.shell_release_url && (
                      <button
                        type="button"
                        onClick={() => void openExternal(updateCheck.shell_release_url!)}
                        title="查看更新日志"
                        className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-400 hover:text-zinc-100 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* 数据保护红线 */}
              <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] px-3 py-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 text-emerald-400 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  永不覆盖
                </span>
                {PROTECTED_PATHS_LABEL.map((p) => (
                  <span
                    key={p}
                    className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] font-mono text-[10px] text-zinc-400"
                  >
                    {p}
                  </span>
                ))}
              </div>

              {/* 核心操作栏 */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={busyAny}
                  onClick={onCheckUpdates}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] text-zinc-100 disabled:opacity-60 transition-colors"
                >
                  {updateBusy === "checking" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  检查更新
                </button>

                {pending && (
                  <button
                    type="button"
                    disabled={busyAny}
                    onClick={handleApplyClick}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-[12px] font-medium text-zinc-950 disabled:opacity-60 transition-colors"
                  >
                    {updateBusy === "applying" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                    应用暂存更新（{pending.files.length} 个文件）
                  </button>
                )}

                {lastBackup && (
                  <button
                    type="button"
                    disabled={busyAny}
                    onClick={() => setConfirmMode("rollback")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[12px] text-zinc-300 disabled:opacity-60 transition-colors"
                  >
                    {updateBusy === "rolling_back" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    回滚至上一版本
                  </button>
                )}

                {(updaterState?.staging_bytes ?? 0) > 0 && (
                  <button
                    type="button"
                    disabled={busyAny}
                    onClick={onClearUpdateCache}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05] disabled:opacity-60 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    清理暂存 ({formatBytes(updaterState?.staging_bytes ?? 0)})
                  </button>
                )}

                <span className="ml-auto font-mono text-[10px] text-zinc-500">
                  上次检查：{formatTimestamp(updaterState?.state.last_checked_at)}
                </span>
              </div>

              {/* 实时进度条 */}
              {busyAny && updateProgress && (
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.08] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-zinc-200 truncate">{updateProgress.message}</span>
                    {progressPct !== null && (
                      <span className="font-mono text-zinc-400 shrink-0">{progressPct}%</span>
                    )}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={cn(
                        "h-full transition-all duration-200",
                        updateProgress.phase === "rolling_back"
                          ? "bg-amber-400"
                          : "bg-emerald-400"
                      )}
                      style={{ width: `${progressPct ?? 35}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500">
                    <span>
                      {updateProgress.total_files > 0
                        ? `文件 ${updateProgress.file_index}/${updateProgress.total_files}`
                        : "准备中"}
                    </span>
                    {updateProgress.mirror_label && <span>源：{updateProgress.mirror_label}</span>}
                  </div>
                </div>
              )}

              {/* 状态提示 */}
              {updateNotice && (
                <div
                  className={cn(
                    "px-3 py-2 rounded-lg border text-[12px] flex items-center gap-2",
                    updateNotice.type === "error"
                      ? "bg-rose-500/10 border-rose-500/25 text-rose-300"
                      : updateNotice.type === "success"
                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                      : "bg-[#0D0D0F] border-white/[0.08] text-zinc-300"
                  )}
                >
                  {updateNotice.type === "success" ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : updateNotice.type === "error" ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : null}
                  <span>{updateNotice.text}</span>
                </div>
              )}

              {/* 暂存待应用提示 */}
              {pending && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-3 py-2.5 text-[11px] text-emerald-200 space-y-1">
                  <div className="font-medium">
                    暂存区已就绪（{pending.files.length} 个文件已通过 SHA256 校验）
                  </div>
                  <div className="text-emerald-300/80">
                    {pending.touches_runtime
                      ? "包含 L3 推理后端更新：应用时会短暂重启 :7870 与 :7881，失败自动回滚。"
                      : "仅更新 L2 侧车网关：应用时保留 :7870 语音后端不重载模型。"}
                  </div>
                </div>
              )}

              {/* 差异文件预览 */}
              {updateCheck && updateCheck.diffs.length > 0 && (
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-300">
                      检测到 {updateCheck.diffs.length} 个差异文件（跳过{" "}
                      {updateCheck.unchanged_count} 个哈希一致文件）
                    </span>
                    <span className="font-mono text-zinc-500">
                      合计 {formatBytes(updateCheck.total_download_bytes)}
                    </span>
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {updateCheck.diffs.map((d) => (
                      <div
                        key={d.path}
                        className="flex items-center justify-between gap-2 text-[11px] font-mono py-0.5 border-b border-white/[0.04] last:border-b-0"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1 rounded bg-white/[0.06] text-[10px] text-zinc-300 shrink-0">
                            {d.layer === "sidecar" ? "L2" : "L3"}
                          </span>
                          <span className="text-zinc-300 truncate">{d.path}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-zinc-500">
                          <span>{d.reason === "missing" ? "缺失" : "变更"}</span>
                          <span>{formatBytes(d.size)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 最近备份快照 */}
              {lastBackup && (
                <div className="text-[11px] text-zinc-500 font-mono flex flex-wrap items-center justify-between gap-2">
                  <span>
                    最近备份：{lastBackup.backup_id}（{formatTimestamp(lastBackup.created_at)} ·{" "}
                    {lastBackup.files.length} 个文件 ·{" "}
                    {formatBytes(updaterState?.backup_bytes ?? 0)}）
                  </span>
                </div>
              )}

              {/* 常用开关（始终可见） */}
              <div className="pt-4 border-t border-white/[0.06] space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      启动时静默检查更新
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      开启后每次启动自动在后台检查新版本，有更新时在左下角轻提示
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoCheck}
                    aria-label="启动时静默检查更新"
                    onClick={() => {
                      const next = !autoCheck;
                      setAutoCheck(next);
                      onSaveUpdateConfig({
                        ...updateConfig,
                        auto_check_on_startup: next,
                      });
                    }}
                    className={cn(
                      "w-9 h-5 rounded-full transition-colors p-0.5 shrink-0",
                      autoCheck ? "bg-zinc-100" : "bg-zinc-700"
                    )}
                  >
                    <span
                      className={cn(
                        "block w-4 h-4 rounded-full transition-transform",
                        autoCheck
                          ? "translate-x-4 bg-zinc-950"
                          : "translate-x-0 bg-zinc-300"
                      )}
                    />
                  </button>
                </div>

                {/* 赞赏展开开关 */}
                <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      赞赏展开
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      开启时进入「支持与反馈」默认展开赞赏卡片；关闭后默认缩为悬浮图标
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sponsorAutoExpand}
                    aria-label="赞赏展开"
                    onClick={() => onSponsorAutoExpandChange(!sponsorAutoExpand)}
                    className={cn(
                      "w-9 h-5 rounded-full transition-colors p-0.5 shrink-0",
                      sponsorAutoExpand ? "bg-zinc-100" : "bg-zinc-700"
                    )}
                  >
                    <span
                      className={cn(
                        "block w-4 h-4 rounded-full transition-transform",
                        sponsorAutoExpand
                          ? "translate-x-4 bg-zinc-950"
                          : "translate-x-0 bg-zinc-300"
                      )}
                    />
                  </button>
                </div>
              </div>

              {/* 折叠收纳：高级更新源与国内加速配置（避免普通用户误改） */}
              <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvancedMirrors((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {showAdvancedMirrors ? (
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    )}
                    <span className="text-[12px] font-medium text-zinc-200">
                      高级：更新源与国内加速配置
                    </span>
                  </div>
                  <span className="text-[11px] text-zinc-500 shrink-0">
                    {proxyDraft.trim()
                      ? "已配置自定义代理"
                      : `默认自动优选（${updateConfig.mirror_prefixes.length} 个加速源）`}
                  </span>
                </button>

                {showAdvancedMirrors && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-white/[0.05] space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        默认已内置国内可用加速源，通常无需手动调整。
                      </span>
                      <button
                        type="button"
                        onClick={handleResetMirrors}
                        className="text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors"
                      >
                        恢复默认
                      </button>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-400">
                        更新清单 URL（默认 shuoshuo1234/moondock）
                      </label>
                      <input
                        type="text"
                        value={manifestDraft}
                        onChange={(e) => setManifestDraft(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[11px] text-zinc-200 focus:outline-none focus:border-white/25"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-400">
                        国内加速前缀（每行一个，按顺序自动回退）
                      </label>
                      <textarea
                        rows={3}
                        value={mirrorsText}
                        onChange={(e) => setMirrorsText(e.target.value)}
                        placeholder={"https://gh-proxy.com/\nhttps://gh-proxy.org/"}
                        className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[11px] text-zinc-200 focus:outline-none focus:border-white/25 resize-y"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-400">
                        可选 HTTP / SOCKS5 代理（留空走系统默认，如 http://127.0.0.1:7890）
                      </label>
                      <input
                        type="text"
                        value={proxyDraft}
                        onChange={(e) => setProxyDraft(e.target.value)}
                        placeholder="留空不使用独立代理"
                        className="w-full px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[11px] text-zinc-200 focus:outline-none focus:border-white/25"
                      />
                    </div>

                    <label className="inline-flex items-center gap-2 text-[12px] text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowDirect}
                        onChange={(e) => setAllowDirect(e.target.checked)}
                        className="w-3.5 h-3.5 accent-zinc-100"
                      />
                      加速源失败后允许直连 GitHub
                    </label>

                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={handleSaveCfg}
                        className="px-3.5 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.08] text-[12px] text-zinc-100 transition-colors"
                      >
                        保存加速配置
                      </button>
                      {cfgSavedTip && (
                        <span className="text-[11px] text-emerald-400">已保存</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 应用 / 回滚二次确认弹窗 */}
      {confirmMode && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[430px] rounded-xl bg-[#141417] border border-white/[0.1] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <h3 className="text-[14px] font-medium text-zinc-100">
                  {confirmMode === "apply" ? "确认应用更新？" : "确认回滚至上一版本？"}
                </h3>
                <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">
                  {confirmMode === "apply"
                    ? pending?.touches_runtime
                      ? "本次包含 L3 推理后端变动，应用期间会短暂重启 :7870 与 :7881，并自动保存 .bak 备份；若健康检查失败将自动回滚。"
                      : "本次仅涉及 L2 侧车网关，应用时只重启 :7881（保留 :7870 语音后端不重载模型），若健康检查失败将自动回滚。"
                    : `将从备份快照 ${lastBackup?.backup_id ?? ""} 还原旧文件并恢复受影响的服务进程，用户 data/ 与模型权重不受影响。`}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => setConfirmMode(null)}
                className="px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300 transition-colors"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmMode;
                  setConfirmMode(null);
                  if (action === "apply") onApplyUpdate();
                  else onRollbackUpdate();
                }}
                className="px-3.5 py-1.5 rounded-md bg-zinc-50 hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 transition-colors"
              >
                {confirmMode === "apply" ? "确认应用" : "确认回滚"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
