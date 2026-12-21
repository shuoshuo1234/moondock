import React from "react";
import {
  LayoutDashboard,
  Images,
  Volume2,
  Sparkles,
  Package,
  Cpu,
  Terminal,
  Settings,
  HeartHandshake,
} from "lucide-react";
import { cn } from "../lib/utils";

export type NavTab =
  | "dashboard"
  | "gallery"
  | "voice-studio"
  | "studio"
  | "packs"
  | "engines"
  | "console"
  | "support"
  | "settings";

export type UpdateBadgeState = "available" | "downloading" | "ready" | "error" | null;

interface SidebarProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  packCount: number;
  galleryCount: number;
  voiceCount: number;
  updateBadge?: UpdateBadgeState;
  supportHasUnread?: boolean;
}

const PRIMARY_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "dashboard", label: "总览", icon: LayoutDashboard },
  { id: "voice-studio", label: "声坊", icon: Volume2 },
  { id: "gallery", label: "图坊", icon: Images },
  { id: "studio", label: "生图台", icon: Sparkles },
  { id: "packs", label: "资源包", icon: Package },
  { id: "engines", label: "引擎与扩展", icon: Cpu },
  { id: "console", label: "运行日志", icon: Terminal },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelect,
  packCount,
  galleryCount,
  voiceCount,
  updateBadge = null,
  supportHasUnread = false,
}) => {
  const settingsDotClass =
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
    <aside className="w-[208px] shrink-0 bg-[#111113] border-r border-white/[0.06] flex flex-col justify-between py-3 px-2.5 select-none">
      <div>
        <div className="px-2.5 pb-2 text-[11px] font-medium tracking-wider text-zinc-500 uppercase">
          工作台
        </div>
        <nav className="space-y-0.5">
          {PRIMARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badge =
              item.id === "packs"
                ? packCount
                : item.id === "gallery"
                ? galleryCount
                : item.id === "voice-studio"
                ? voiceCount
                : null;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={cn(
                  "w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] transition-colors",
                  active
                    ? "bg-white/[0.08] text-zinc-50 font-medium"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={cn(
                      "w-4 h-4",
                      active ? "text-zinc-100" : "text-zinc-500"
                    )}
                  />
                  {item.label}
                </span>
                {badge !== null && (
                  <span className="font-mono text-[11px] text-zinc-500">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-3 border-t border-white/[0.06] space-y-0.5">
        <button
          type="button"
          onClick={() => onSelect("settings")}
          className={cn(
            "w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] transition-colors",
            activeTab === "settings"
              ? "bg-white/[0.08] text-zinc-50 font-medium"
              : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
          )}
        >
          <span className="flex items-center gap-2.5">
            <Settings
              className={cn(
                "w-4 h-4",
                activeTab === "settings" ? "text-zinc-100" : "text-zinc-500"
              )}
            />
            设置
          </span>
          {updateBadge && (
            <span
              className={cn("w-2 h-2 rounded-full", settingsDotClass)}
              title={
                updateBadge === "ready"
                  ? "更新已就绪，点击设置应用"
                  : updateBadge === "downloading"
                  ? "正在下载更新"
                  : updateBadge === "available"
                  ? "检测到新版本"
                  : "更新异常"
              }
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelect("support")}
          className={cn(
            "w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] transition-colors",
            activeTab === "support"
              ? "bg-white/[0.08] text-zinc-50 font-medium"
              : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
          )}
        >
          <span className="flex items-center gap-2.5">
            <HeartHandshake
              className={cn(
                "w-4 h-4",
                activeTab === "support" ? "text-zinc-100" : "text-zinc-500"
              )}
            />
            支持与反馈
          </span>
          {supportHasUnread && (
            <span
              className="w-2 h-2 rounded-full bg-emerald-400"
              title="你的反馈有新回复"
            />
          )}
        </button>
      </div>
    </aside>
  );
};
