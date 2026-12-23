import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Copy,
  Check,
  Trash2,
  FolderOpen,
  PictureInPicture2,
  Maximize2,
  X,
  Terminal,
} from "lucide-react";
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
  popoutMode?: boolean;
  onEnterPopout?: () => void;
  onRestoreFromPopout?: () => void;
  onClosePopout?: () => void;
}

const SOURCE_TABS = [
  ["all", "全部"],
  ["tts", "TTS 侧车"],
  ["comfy", "ComfyUI"],
  ["unpack", "解包任务"],
] as const;

export const ConsolePage: React.FC<ConsolePageProps> = ({
  logs,
  onClearLogs,
  popoutMode = false,
  onEnterPopout,
  onRestoreFromPopout,
  onClosePopout,
}) => {
  const [source, setSource] = useState<LogSource>("all");
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const filtered =
    source === "all" ? logs : logs.filter((item) => item.source === source);

  useEffect(() => {
    if (!popoutMode) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [filtered.length, popoutMode]);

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

  const handlePopoutHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, textarea, a, [data-no-drag='true']")) {
      return;
    }
    try {
      void getCurrentWindow().startDragging();
    } catch {
      // ignore in browser preview
    }
  };

  if (popoutMode) {
    return (
      <div className="h-screen w-screen bg-[#050507] text-[#FAFAFA] flex flex-col overflow-hidden select-none">
        {/* 极简可拖动日志独显顶栏 */}
        <header
          data-tauri-drag-region
          onMouseDown={handlePopoutHeaderMouseDown}
          className="h-[38px] shrink-0 px-3 bg-[#0D0D0F] border-b border-white/[0.08] flex items-center justify-between gap-2 cursor-default"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-[12px] font-medium text-zinc-100 whitespace-nowrap">
              运行日志 · 独显
            </span>
            <div className="flex items-center gap-0.5 ml-2">
              {SOURCE_TABS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSource(id)}
                  className={cn(
                    "px-2 py-0.5 rounded text-[11px] transition-colors whitespace-nowrap",
                    source === id
                      ? "bg-white/[0.1] text-zinc-50 font-medium"
                      : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onClearLogs}
              title="清空日志"
              className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={copyRecentErrors}
              title="复制最近 100 行日志"
              className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            {onRestoreFromPopout && (
              <button
                type="button"
                onClick={onRestoreFromPopout}
                title="关闭日志独显，复原完整主窗口"
                className="inline-flex items-center gap-1 px-2.5 h-7 rounded bg-white/[0.08] hover:bg-white/[0.14] text-[11px] font-medium text-zinc-100 transition-colors ml-1"
              >
                <Maximize2 className="w-3 h-3" />
                复原
              </button>
            )}
            {onClosePopout && (
              <button
                type="button"
                onClick={onClosePopout}
                title="关闭独显窗口并收起到托盘（点右下角托盘图标可唤出主窗口）"
                className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-rose-500/80 transition-colors ml-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </header>

        {/* 纯黑等宽终端视图 */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 p-3.5 font-mono text-[12px] leading-relaxed overflow-y-auto select-text"
        >
          {filtered.length === 0 ? (
            <div className="text-zinc-600">暂无运行日志...</div>
          ) : (
            filtered.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2.5 py-0.5">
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
  }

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
          {SOURCE_TABS.map(([id, label]) => (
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
          {onEnterPopout && (
            <button
              type="button"
              onClick={onEnterPopout}
              title="收起主界面，仅保留轻量独立日志小窗以节省内存"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.1] text-[12px] text-zinc-100 font-medium transition-colors"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              日志独显
            </button>
          )}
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
