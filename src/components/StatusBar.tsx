import React from "react";
import { Check, RefreshCw } from "lucide-react";
import type { UpdateBadgeState } from "./Sidebar";

interface StatusBarProps {
  ttsState: "stopped" | "starting" | "running";
  partialRunning?: boolean;
  ttsPort: number;
  comfyConnected: boolean;
  appVersion?: string;
  updateBadge?: UpdateBadgeState;
  updateStatusLabel?: string;
  checkingUpdates?: boolean;
  quickHint?: string;
  onQuickCheckUpdates?: () => void;
  onOpenUpdates?: () => void;
  onOpenUpdateSettings?: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  ttsState,
  partialRunning = false,
  ttsPort,
  comfyConnected,
  appVersion = "0.1.3",
  updateBadge = null,
  updateStatusLabel = "",
  checkingUpdates = false,
  quickHint = "",
  onQuickCheckUpdates,
  onOpenUpdates,
  onOpenUpdateSettings,
}) => {
  const ttsDot =
    ttsState === "running"
      ? "bg-emerald-400"
      : ttsState === "starting"
      ? "bg-amber-400 animate-pulse"
      : partialRunning
      ? "bg-amber-400"
      : "bg-zinc-600";

  const ttsText =
    ttsState === "running"
      ? `TTS 运行中 :${ttsPort}`
      : ttsState === "starting"
      ? "TTS 启动中..."
      : partialRunning
      ? "TTS 部分运行"
      : "TTS 已停止";

  const hasActionableUpdate =
    updateBadge === "available" ||
    updateBadge === "ready" ||
    updateBadge === "downloading";

  const pillClass = checkingUpdates
    ? "text-zinc-200"
    : quickHint && !hasActionableUpdate
    ? quickHint.includes("失败")
      ? "text-rose-300"
      : "text-emerald-300"
    : updateBadge === "ready"
    ? "text-emerald-300 hover:text-emerald-200"
    : updateBadge === "downloading"
    ? "text-sky-300 hover:text-sky-200"
    : updateBadge === "available"
    ? "text-amber-300 hover:text-amber-200"
    : updateBadge === "error"
    ? "text-rose-300 hover:text-rose-200"
    : "text-zinc-500 hover:text-zinc-200";

  const pillDot =
    updateBadge === "ready"
      ? "bg-emerald-400"
      : updateBadge === "downloading"
      ? "bg-sky-400 animate-pulse"
      : updateBadge === "available"
      ? "bg-amber-400"
      : updateBadge === "error"
      ? "bg-rose-400"
      : "";

  const displayText = checkingUpdates
    ? "检查更新中..."
    : quickHint && !hasActionableUpdate
    ? quickHint
    : updateStatusLabel || `v${appVersion}`;

  const handleVersionClick = () => {
    if (checkingUpdates) return;
    if (hasActionableUpdate) {
      onOpenUpdates?.();
    } else if (onQuickCheckUpdates) {
      onQuickCheckUpdates();
    } else {
      onOpenUpdates?.();
    }
  };

  const versionTitle = checkingUpdates
    ? "正在检查更新..."
    : hasActionableUpdate
    ? "发现可用更新，点击前往一键升级"
    : `当前版本 v${appVersion}（单击原地检查更新，双击打开更新设置）`;

  return (
    <footer className="h-[28px] shrink-0 px-3.5 bg-[#0D0D0F] border-t border-white/[0.06] flex items-center justify-between font-mono text-[11px] text-zinc-400 select-none">
      <div className="flex items-center gap-5">
        <span className="flex items-center gap-1.5">
          <span className={`w-1.5 h-1.5 rounded-full ${ttsDot}`} />
          <span className={ttsState === "running" ? "text-zinc-200" : "text-zinc-400"}>
            {ttsText}
          </span>
        </span>

        <span className="flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              comfyConnected ? "bg-emerald-400" : "bg-zinc-600"
            }`}
          />
          <span>{comfyConnected ? "ComfyUI 已连接 :8188" : "ComfyUI 未连接"}</span>
        </span>
      </div>

      <div className="flex items-center gap-4 text-zinc-500">
        <span>VRAM {ttsState === "running" ? "4.2" : "0.6"}/12.0 GB</span>
        <button
          type="button"
          onClick={handleVersionClick}
          onDoubleClick={onOpenUpdateSettings || onOpenUpdates}
          title={versionTitle}
          className={`group inline-flex items-center gap-1.5 px-1.5 py-0.5 -mr-1.5 rounded transition-colors cursor-pointer hover:bg-white/[0.04] ${pillClass}`}
        >
          {checkingUpdates ? (
            <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
          ) : quickHint && !hasActionableUpdate && !quickHint.includes("失败") ? (
            <Check className="w-3 h-3 shrink-0" />
          ) : updateBadge && updateBadge !== "error" ? (
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pillDot}`} />
          ) : (
            <RefreshCw className="w-2.5 h-2.5 shrink-0 opacity-0 group-hover:opacity-80 transition-opacity" />
          )}
          <span>{displayText}</span>
        </button>
      </div>
    </footer>
  );
};
