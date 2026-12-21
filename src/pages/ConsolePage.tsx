import React, { useState } from "react";
import { Copy, Check, Trash2, FolderOpen } from "lucide-react";
import { cn } from "../lib/utils";

export type LogSource = "all" | "tts" | "comfy" | "unpack";

export interface LogEntry {
  id: number;
  time: string;
  source: Exclude<LogSource, "all">;
  level: "info" | "warn" | "error";
  message: string;
}

interface ConsolePageProps {
  logs: LogEntry[];
  onClearLogs: () => void;
}

export const ConsolePage: React.FC<ConsolePageProps> = ({
  logs,
  onClearLogs,
}) => {
  const [source, setSource] = useState<LogSource>("all");
  const [copied, setCopied] = useState(false);

  const filtered =
    source === "all" ? logs : logs.filter((item) => item.source === source);

  const copyRecentErrors = () => {
    const text = filtered
      .slice(-100)
      .map(
        (l) =>
          `[${l.time}] [${l.source.toUpperCase()}] [${l.level.toUpperCase()}] ${l.message}`
      )
      .join("\n");
    void navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="h-full flex flex-col gap-4">
      <div>
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          运行日志
        </h1>
      </div>

      {/* 顶部过滤条 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(
            [
              ["all", "全部"],
              ["tts", "TTS 侧车"],
              ["comfy", "ComfyUI"],
              ["unpack", "解包任务"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSource(id)}
              className={cn(
                "px-3 py-1.5 rounded-md text-[12px] transition-colors",
                source === id
                  ? "bg-white/[0.1] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClearLogs}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-[12px] text-zinc-300 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            清空
          </button>
          <button
            type="button"
            onClick={copyRecentErrors}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-[12px] text-zinc-300 transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            复制最近 100 行日志
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-[12px] text-zinc-300 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            打开日志目录
          </button>
        </div>
      </div>

      {/* 纯黑等宽终端视图 */}
      <div className="flex-1 min-h-[340px] rounded-xl bg-[#050507] border border-white/[0.07] p-4 font-mono text-[12px] leading-relaxed overflow-y-auto select-text">
        {filtered.length === 0 ? (
          <div className="text-zinc-600">暂无运行日志...</div>
        ) : (
          filtered.map((entry) => (
            <div key={entry.id} className="flex items-start gap-3 py-0.5">
              <span className="text-zinc-600 shrink-0">{entry.time}</span>
              <span className="text-zinc-500 uppercase w-14 shrink-0">
                [{entry.source}]
              </span>
              <span
                className={
                  entry.level === "error"
                    ? "text-rose-400"
                    : entry.level === "warn"
                    ? "text-amber-300"
                    : "text-zinc-300"
                }
              >
                {entry.message}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
