import React from "react";
import {
  LayoutDashboard,
  Images,
  Volume2,
  Sparkles,
  Package,
  Cpu,
  Compass,
  Terminal,
  Settings,
  Mail,
  HeartHandshake,
  ArrowUpRight,
} from "lucide-react";
import { cn } from "../lib/utils";

export type NavTab =
  | "dashboard"
  | "gallery"
  | "voice-studio"
  | "studio"
  | "packs"
  | "engines"
  | "recommendations"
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
  updateStatusLabel?: string;
  packUpdateCount?: number;
  onOpenUpdates?: () => void;
  supportHasUnread?: boolean;
  mailboxUnreadCount?: number;
  mailboxOpen?: boolean;
  onOpenMailbox?: () => void;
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
  { id: "recommendations", label: "推荐", icon: Compass },
  { id: "console", label: "运行日志", icon: Terminal },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelect,
  packCount,
  galleryCount,
  voiceCount,
  updateBadge = null,
  updateStatusLabel = "",
  packUpdateCount = 0,
  onOpenUpdates,
  supportHasUnread = false,
  mailboxUnreadCount = 0,
  mailboxOpen = false,
  onOpenMailbox,
}) => {
  const showUpdatePill = Boolean(updateBadge) || packUpdateCount > 0;
  const updatePillText = updateBadge
    ? updateStatusLabel ||
      (updateBadge === "ready"
        ? "更新就绪"
        : updateBadge === "downloading"
        ? "正在下载更新"
        : updateBadge === "error"
        ? "更新异常"
        : "发现新版本")
    : `资源包有 ${packUpdateCount} 项更新`;

  const updatePillDot = updateBadge
    ? updateBadge === "ready"
      ? "bg-emerald-400"
      : updateBadge === "downloading"
      ? "bg-sky-400 animate-pulse"
      : updateBadge === "error"
      ? "bg-rose-400"
      : "bg-amber-400"
    : "bg-emerald-400";

  const handleUpdatePillClick = () => {
    if (updateBadge && onOpenUpdates) {
      onOpenUpdates();
    } else if (packUpdateCount > 0) {
      onSelect("packs");
    } else {
      onSelect("settings");
    }
  };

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

      <div className="pt-3 border-t border-white/[0.06] space-y-1">
        {/* 方案 A：极简左下角更新胶囊 —— 平时隐身，有软件或资源包更新时浮现 */}
        {showUpdatePill && (
          <button
            type="button"
            onClick={handleUpdatePillClick}
            className="w-full mb-1.5 h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] flex items-center justify-between gap-2 text-[11px] text-zinc-200 transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", updatePillDot)} />
              <span className="truncate">{updatePillText}</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          </button>
        )}

        {/* 设置（80%）+ 新功能信箱（20%）独立拆分行 */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelect("settings")}
            className={cn(
              "flex-1 min-w-0 flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] transition-colors cursor-pointer",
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
          </button>

          {onOpenMailbox && (
            <button
              type="button"
              onClick={onOpenMailbox}
              title={
                mailboxUnreadCount > 0
                  ? `新功能信箱 · 还有 ${mailboxUnreadCount} 条未读`
                  : "新功能信箱"
              }
              className={cn(
                "relative w-9 h-9 shrink-0 rounded-md flex items-center justify-center transition-colors cursor-pointer",
                mailboxOpen
                  ? "bg-white/[0.11] text-zinc-50"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
              )}
            >
              <Mail
                className={cn(
                  "w-4 h-4",
                  mailboxOpen ? "text-zinc-100" : "text-zinc-400"
                )}
              />
              {mailboxUnreadCount > 0 && (
                <span
                  aria-label={`${mailboxUnreadCount} 条未读`}
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-[#111113]"
                />
              )}
            </button>
          )}
        </div>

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
