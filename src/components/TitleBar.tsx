import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X, Sun, Moon, Monitor, HelpCircle } from "lucide-react";
import { MoonDockMark, type MarkStatus } from "./MoonDockMark";
import type { ThemeMode } from "../lib/themeStore";

interface TitleBarProps {
  markStatus: MarkStatus;
  themeMode: ThemeMode;
  onCycleTheme: () => void;
  onOpenGuide?: () => void;
  closeToTray?: boolean;
}

async function runWindowAction(action: "minimize" | "maximize" | "close") {
  try {
    const win = getCurrentWindow();
    if (action === "minimize") await win.minimize();
    else if (action === "maximize") await win.toggleMaximize();
    else await win.close();
  } catch {
    // 浏览器 vite dev 预览下静默降级
  }
}

export const TitleBar: React.FC<TitleBarProps> = ({
  markStatus,
  themeMode,
  onCycleTheme,
  onOpenGuide,
  closeToTray = true,
}) => {
  const themeTitle =
    themeMode === "dark"
      ? "当前：暗色（点击切为亮色）"
      : themeMode === "light"
      ? "当前：亮色（点击切为暗色）"
      : "当前：跟随系统（点击切换暗色/亮色）";

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, textarea, a, [data-no-drag='true']")) {
      return;
    }
    if (e.detail === 2) {
      void runWindowAction("maximize");
      return;
    }
    try {
      void getCurrentWindow().startDragging();
    } catch {
      // 浏览器预览模式忽略
    }
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleHeaderMouseDown}
      className="h-[38px] shrink-0 flex items-center justify-between px-3 bg-[#0D0D0F] border-b border-white/[0.06] select-none cursor-default"
    >
      <div
        data-tauri-drag-region
        className="flex items-center gap-2.5 pl-1 pointer-events-none"
      >
        <MoonDockMark size={18} status={markStatus} className="text-zinc-100" />
        <span className="text-[13px] font-medium tracking-tight text-zinc-100">
          MoonDock
        </span>
        <span className="text-[11px] text-zinc-500">·</span>
        <span className="text-[12px] text-zinc-400">月坞</span>
      </div>

      <div data-no-drag="true" className="flex items-center gap-2">
        {onOpenGuide && (
          <button
            type="button"
            onClick={onOpenGuide}
            title="新手引导与帮助"
            className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={onCycleTheme}
          title={themeTitle}
          className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
        >
          {themeMode === "light" ? (
            <Sun className="w-3.5 h-3.5" />
          ) : themeMode === "system" ? (
            <Monitor className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
        </button>

        <div className="flex items-center gap-0.5 ml-1">
          <button
            type="button"
            onClick={() => void runWindowAction("minimize")}
            className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
            title="最小化"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void runWindowAction("maximize")}
            className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
            title="最大化"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => void runWindowAction("close")}
            className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-rose-500/80 transition-colors"
            title={closeToTray ? "隐藏到右下角托盘（右键托盘可彻底退出）" : "关闭退出"}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
