import React from "react";

interface StatusBarProps {
  ttsState: "stopped" | "starting" | "running";
  ttsPort: number;
  comfyConnected: boolean;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  ttsState,
  ttsPort,
  comfyConnected,
}) => {
  const ttsDot =
    ttsState === "running"
      ? "bg-emerald-400"
      : ttsState === "starting"
      ? "bg-amber-400 animate-pulse"
      : "bg-zinc-600";

  const ttsText =
    ttsState === "running"
      ? `TTS 运行中 :${ttsPort}`
      : ttsState === "starting"
      ? "TTS 启动中..."
      : "TTS 已停止";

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

      <div className="flex items-center gap-5 text-zinc-500">
        <span>VRAM {ttsState === "running" ? "4.2" : "0.6"}/12.0 GB</span>
        <span>v0.1.0-dev</span>
      </div>
    </footer>
  );
};
