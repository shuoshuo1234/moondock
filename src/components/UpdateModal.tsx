import React from "react";
import {
  ArrowUpCircle,
  Download,
  Loader2,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Monitor,
  Server,
} from "lucide-react";
import { formatBytes } from "../lib/voiceService";
import type {
  UpdateCheckResult,
  UpdateProgressEvent,
  UpdaterStateResponse,
} from "../lib/updaterService";

interface UpdateModalProps {
  open: boolean;
  updateCheck: UpdateCheckResult | null;
  updaterState: UpdaterStateResponse | null;
  updateProgress: UpdateProgressEvent | null;
  updateBusy:
    | "idle"
    | "checking"
    | "staging"
    | "applying"
    | "rolling_back"
    | "upgrading_shell";
  updateNotice: { type: "info" | "success" | "error"; text: string } | null;
  onConfirmUpgrade: () => void;
  onClose: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  updateCheck,
  updaterState,
  updateProgress,
  updateBusy,
  updateNotice,
  onConfirmUpgrade,
  onClose,
}) => {
  if (!open) return null;

  const busy = updateBusy !== "idle";
  const pending = updaterState?.state.pending_update ?? null;
  const shellVersion = updaterState?.shell_version ?? updateCheck?.shell_current ?? "0.1.8";

  const sidecarDiffs = (updateCheck?.diffs ?? []).filter((d) => d.layer === "sidecar");
  const runtimeDiffs = (updateCheck?.diffs ?? []).filter((d) => d.layer === "runtime");
  const hasShell = Boolean(updateCheck?.shell_update_available);
  const hasSidecar = sidecarDiffs.length > 0 || Boolean(pending?.touches_sidecar);
  const hasRuntime = runtimeDiffs.length > 0 || Boolean(pending?.touches_runtime);

  const sidecarBytes = sidecarDiffs.reduce((acc, d) => acc + (d.size || 0), 0);
  const runtimeBytes = runtimeDiffs.reduce((acc, d) => acc + (d.size || 0), 0);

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

  const items: Array<{
    key: string;
    icon: React.ReactNode;
    title: string;
    versionText: string;
    meta: string;
    badge: string;
  }> = [];

  if (hasShell) {
    items.push({
      key: "shell",
      icon: <Monitor className="w-4 h-4 text-zinc-200" />,
      title: "桌面控制端 · MoonDock",
      versionText: `v${shellVersion} → v${updateCheck?.shell_latest || "新版"}`,
      meta: updateCheck?.shell_size
        ? `约 ${formatBytes(updateCheck.shell_size)}`
        : "单文件主程序",
      badge: "自动覆盖重启",
    });
  }

  if (hasSidecar) {
    items.push({
      key: "sidecar",
      icon: <Server className="w-4 h-4 text-zinc-200" />,
      title: "侧车网关 · L2",
      versionText: `${
        updaterState?.state.applied_sidecar_version
          ? `v${updaterState.state.applied_sidecar_version}`
          : "本地基线"
      } → v${updateCheck?.sidecar_latest || pending?.sidecar_version || "新版"}`,
      meta:
        sidecarBytes > 0
          ? `${sidecarDiffs.length} 个文件 · ${formatBytes(sidecarBytes)}`
          : "已下载至暂存区",
      badge: "热替换",
    });
  }

  if (hasRuntime) {
    items.push({
      key: "runtime",
      icon: <Cpu className="w-4 h-4 text-zinc-200" />,
      title: "语音推理引擎 · L3",
      versionText: `${
        updaterState?.state.applied_runtime_version
          ? `v${updaterState.state.applied_runtime_version}`
          : "本地基线"
      } → v${updateCheck?.runtime_latest || pending?.runtime_version || "新版"}`,
      meta:
        runtimeBytes > 0
          ? `${runtimeDiffs.length} 个文件 · ${formatBytes(runtimeBytes)}`
          : "已下载至暂存区",
      badge: "增量升级",
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-md flex items-center justify-center p-4 select-none"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-[440px] rounded-2xl bg-[#131316]/95 border border-white/[0.11] shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-white/[0.06] border border-white/[0.1] flex items-center justify-center">
            <ArrowUpCircle className="w-5 h-5 text-zinc-100" />
          </div>
          <h2 className="text-[16px] font-semibold tracking-tight text-zinc-50">
            发现新版本
          </h2>
          <p className="text-[12px] text-zinc-400">
            以下模块包含可用更新，确认后将自动下载校验并完成升级
          </p>
        </div>

        {/* 本次升级明细列表 */}
        <div className="space-y-2">
          {items.map((item) => (
            <div
              key={item.key}
              className="rounded-xl bg-[#0B0B0E] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-white/[0.05] border border-white/[0.07] flex items-center justify-center shrink-0">
                  {item.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-zinc-100 truncate">
                    {item.title}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-400 truncate">
                    {item.versionText} · {item.meta}
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[10px] text-zinc-300 shrink-0">
                {item.badge}
              </span>
            </div>
          ))}
        </div>

        {/* 更新内容摘要 */}
        {updateCheck?.release_notes && (
          <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3.5 py-2.5 text-[11.5px] text-zinc-300 leading-relaxed max-h-28 overflow-y-auto">
            {updateCheck.release_notes}
          </div>
        )}

        {/* 实时下载/升级进度 */}
        {busy && updateProgress && (
          <div className="rounded-xl bg-[#0B0B0E] border border-white/[0.08] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <span className="text-zinc-200 truncate">
                {updateProgress.message || "正在处理更新..."}
              </span>
              {progressPct !== null && (
                <span className="font-mono text-zinc-400 shrink-0">
                  {progressPct}%
                </span>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-zinc-100 transition-all duration-200"
                style={{ width: `${progressPct ?? 35}%` }}
              />
            </div>
            {updateProgress.mirror_label && (
              <div className="text-[10px] font-mono text-zinc-500">
                当前通道：{updateProgress.mirror_label}
              </div>
            )}
          </div>
        )}

        {/* 结果/错误反馈 */}
        {updateNotice && updateNotice.type !== "info" && (
          <div
            className={
              updateNotice.type === "error"
                ? "rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11.5px] text-rose-300 flex items-start gap-2"
                : "rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11.5px] text-emerald-300 flex items-start gap-2"
            }
          >
            {updateNotice.type === "error" ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{updateNotice.text}</span>
          </div>
        )}

        {/* 数据安全承诺 */}
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-zinc-500">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
          <span>你的音色、立绘、模型与个人配置均受保护，绝不覆盖</span>
        </div>

        {/* 操作区：醒目确定升级 + 下方小号文字取消 */}
        <div className="flex flex-col items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy || items.length === 0}
            onClick={onConfirmUpgrade}
            className="w-full h-10 rounded-xl bg-zinc-50 hover:bg-zinc-200 text-zinc-950 font-medium text-[13px] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {updateBusy === "upgrading_shell"
                    ? "正在下载并准备重启..."
                    : updateBusy === "staging"
                    ? "正在下载更新文件..."
                    : updateBusy === "applying"
                    ? "正在应用更新..."
                    : "正在处理..."}
                </span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>确定升级</span>
              </>
            )}
          </button>

          {!busy && (
            <button
              type="button"
              onClick={onClose}
              className="text-[11.5px] text-zinc-500 hover:text-zinc-300 transition-colors py-1 px-3 cursor-pointer"
            >
              取消
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
