import React from "react";
import type { UpdateBadgeState } from "./Sidebar";

interface StatusBarProps {
  ttsState: "stopped" | "starting" | "running";
  partialRunning?: boolean;
  ttsPort: number;
  comfyConnected: boolean;
  appVersion?: string;
  updateBadge?: UpdateBadgeState;
  updateStatusLabel?: string;
  onOpenUpdates?: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  ttsState,
  partialRunning = false,
  ttsPort,
  comfyConnected,
  appVersion = "0.1.0",
  updateBadge = null,
  updateStatusLabel = "",
  onOpenUpdates,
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

  const pillClass =
    updateBadge === "ready"
      ? "text-emerald-300 hover:text-emerald-200"
      : updateBadge === "downloading"
      ? "text-sky-300 hover:text-sky-200"
      : updateBadge === "available"
      ? "text-amber-300 hover:text-amber-200"
      : updateBadge === "error"
      ? "text-rose-300 hover:text-rose-200"
      : "text-zinc-500 hover:text-zinc-300";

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
          onClick={onOpenUpdates}
          title="查看更新与国内加速源设置"
          className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer ${pillClass}`}
        >
          {updateBadge && <span className={`w-1.5 h-1.5 rounded-full ${pillDot}`} />}
          <span>{updateStatusLabel || `v${appVersion}-dev`}</span>
        </button>
      </div>
    </footer>
  );
};
