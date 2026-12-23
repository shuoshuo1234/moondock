import React, { useEffect, useMemo, useState } from "react";
import { X, CheckCheck, ArrowRight, RefreshCw } from "lucide-react";
import { cn } from "../lib/utils";
import type { NavTab } from "./Sidebar";
import {
  normalizeAnnouncementMedia,
  type AnnouncementBadgeTone,
  type AnnouncementItem,
  type AnnouncementSection,
} from "../lib/announcementsService";
import { MailboxVisualStage } from "./MailboxVisualStage";

interface FeatureMailboxModalProps {
  open: boolean;
  items: AnnouncementItem[];
  readIds: string[];
  initialSelectedId?: string | null;
  syncing?: boolean;
  mirrorPrefixes?: string[];
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onSyncRemote?: () => void;
  onNavigate?: (tab: NavTab) => void;
  onClose: () => void;
}

/** 屏蔽掉没有突出点的「核心」旧标签；旧「即将推出」自动归一为「预告」 */
function normalizeDisplayBadge(raw?: string): string {
  const clean = (raw || "").trim();
  if (!clean || clean === "核心" || clean === "核心特色") return "";
  if (clean === "即将推出") return "预告";
  return clean;
}

function resolveBadgeTone(
  badge: string,
  explicitTone?: AnnouncementBadgeTone
): AnnouncementBadgeTone {
  if (explicitTone && explicitTone !== "zinc") return explicitTone;
  if (badge === "预告") return "amber";
  if (badge === "公告" || badge === "活动") return "rose";
  if (badge === "推荐" || badge === "联动") return "sky";
  if (/^v?\d+\.\d+/i.test(badge) || badge === "上新") return "emerald";
  return "zinc";
}

function getBadgeToneClasses(tone: AnnouncementBadgeTone, active: boolean): string {
  const dim = active ? "" : " opacity-65";
  switch (tone) {
    case "emerald":
      return `bg-emerald-500/15 text-emerald-300${dim}`;
    case "amber":
      return `bg-amber-500/15 text-amber-300${dim}`;
    case "sky":
      return `bg-sky-500/15 text-sky-300${dim}`;
    case "rose":
      return `bg-rose-500/15 text-rose-300${dim}`;
    default:
      return `bg-white/[0.06] text-zinc-400${dim}`;
  }
}

export const FeatureMailboxModal: React.FC<FeatureMailboxModalProps> = ({
  open,
  items,
  readIds,
  initialSelectedId = null,
  syncing = false,
  mirrorPrefixes = [],
  onMarkRead,
  onMarkAllRead,
  onSyncRemote,
  onNavigate,
  onClose,
}) => {
  const [section, setSection] = useState<AnnouncementSection>("moondock");
  const [selectedId, setSelectedId] = useState<string>("");

  const readSet = useMemo(() => new Set(readIds), [readIds]);

  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      const pinA = a.pinned ? 1 : 0;
      const pinB = b.pinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
      return (b.date || "").localeCompare(a.date || "");
    });
  }, [items]);

  const moondockItems = useMemo(
    () => sortedItems.filter((it) => it.section === "moondock"),
    [sortedItems]
  );
  const pluginItems = useMemo(
    () => sortedItems.filter((it) => it.section === "plugin"),
    [sortedItems]
  );

  const moondockUnread = useMemo(
    () => moondockItems.filter((it) => !readSet.has(it.id)).length,
    [moondockItems, readSet]
  );
  const pluginUnread = useMemo(
    () => pluginItems.filter((it) => !readSet.has(it.id)).length,
    [pluginItems, readSet]
  );
  const totalUnread = moondockUnread + pluginUnread;

  useEffect(() => {
    if (!open || sortedItems.length === 0) return;

    let target: AnnouncementItem | undefined;
    if (initialSelectedId) {
      target = sortedItems.find((it) => it.id === initialSelectedId);
    }
    if (!target) {
      target =
        moondockItems.find((it) => !readSet.has(it.id)) ||
        moondockItems[0] ||
        sortedItems[0];
    }
    if (target) {
      setSection(target.section);
      setSelectedId(target.id);
      if (!readSet.has(target.id)) {
        onMarkRead(target.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialSelectedId]);

  const visibleList = useMemo(
    () => (section === "moondock" ? moondockItems : pluginItems),
    [section, moondockItems, pluginItems]
  );

  const activeItem = useMemo(() => {
    if (visibleList.length === 0) return null;
    return visibleList.find((it) => it.id === selectedId) || visibleList[0] || null;
  }, [visibleList, selectedId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (visibleList.length <= 1) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const currIdx = visibleList.findIndex((it) => it.id === activeItem?.id);
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          currIdx === -1
            ? 0
            : (currIdx + delta + visibleList.length) % visibleList.length;
        const nextItem = visibleList[nextIdx];
        if (nextItem) {
          setSelectedId(nextItem.id);
          if (!readSet.has(nextItem.id)) {
            onMarkRead(nextItem.id);
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, visibleList, activeItem, readSet, onMarkRead, onClose]);

  const handleSwitchSection = (nextSec: AnnouncementSection) => {
    setSection(nextSec);
    const list = nextSec === "moondock" ? moondockItems : pluginItems;
    const first = list.find((it) => !readSet.has(it.id)) || list[0];
    if (first) {
      setSelectedId(first.id);
      if (!readSet.has(first.id)) {
        onMarkRead(first.id);
      }
    } else {
      setSelectedId("");
    }
  };

  const handleSelectItem = (item: AnnouncementItem) => {
    setSelectedId(item.id);
    if (!readSet.has(item.id)) {
      onMarkRead(item.id);
    }
  };

  if (!open) return null;

  const activeBadge = normalizeDisplayBadge(activeItem?.badge);
  const activeTone = resolveBadgeTone(activeBadge, activeItem?.badge_tone);
  const isComingSoon = Boolean(activeItem?.coming_soon || activeBadge === "预告");
  const activeHasMedia = normalizeAnnouncementMedia(activeItem).length > 0;

  return (
    <div
      className="fixed inset-x-0 top-[38px] bottom-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-5 select-none mv-mailbox-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[820px] h-[524px] max-h-full rounded-2xl bg-[#111114]/98 border border-white/[0.09] shadow-2xl flex flex-col overflow-hidden mv-mailbox-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏：左「月坞」右「月声插件」 */}
        <div className="shrink-0 h-[52px] px-5 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleSwitchSection("moondock")}
              className={cn(
                "relative px-3 py-1.5 rounded-lg text-[13px] inline-flex items-center gap-2 transition-colors cursor-pointer",
                section === "moondock"
                  ? "bg-white/[0.08] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]"
              )}
            >
              <span>月坞</span>
              {moondockUnread > 0 && (
                <span
                  aria-label={`${moondockUnread} 条未读`}
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSwitchSection("plugin")}
              className={cn(
                "relative px-3 py-1.5 rounded-lg text-[13px] inline-flex items-center gap-2 transition-colors cursor-pointer",
                section === "plugin"
                  ? "bg-white/[0.08] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.03]"
              )}
            >
              <span>月声插件</span>
              {pluginUnread > 0 && (
                <span
                  aria-label={`${pluginUnread} 条未读`}
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {totalUnread > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>全部已读</span>
              </button>
            )}

            {onSyncRemote && (
              <button
                type="button"
                disabled={syncing}
                onClick={onSyncRemote}
                title="同步最新动态"
                className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] flex items-center justify-center transition-colors disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw
                  className={cn("w-3.5 h-3.5", syncing && "animate-spin")}
                />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 主体双栏 */}
        <div className="flex-1 min-h-0 flex">
          {/* 左栏：左标题 + 右侧（日期正上方小徽标） */}
          <div className="w-[248px] shrink-0 border-r border-white/[0.06] overflow-y-auto py-3 px-2.5 space-y-0.5">
            {visibleList.map((item) => {
              const isSelected = activeItem?.id === item.id;
              const isUnread = !readSet.has(item.id);
              const badgeText = normalizeDisplayBadge(item.badge);
              const badgeTone = resolveBadgeTone(badgeText, item.badge_tone);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectItem(item)}
                  className={cn(
                    "w-full rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer flex items-center justify-between gap-2.5",
                    isSelected ? "bg-white/[0.07]" : "hover:bg-white/[0.03]"
                  )}
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2">
                    <span
                      className={cn(
                        "w-1.5 h-1.5 rounded-full shrink-0 transition-opacity duration-300",
                        isUnread ? "bg-emerald-400 opacity-100" : "opacity-0"
                      )}
                    />
                    <span
                      className={cn(
                        "text-[12.5px] leading-snug truncate transition-colors",
                        isSelected
                          ? "text-zinc-50 font-medium"
                          : isUnread
                          ? "text-zinc-200 font-medium"
                          : "text-zinc-500"
                      )}
                    >
                      {item.title}
                    </span>
                  </div>

                  <div className="shrink-0 flex flex-col items-end justify-center gap-1">
                    {badgeText && (
                      <span
                        className={cn(
                          "px-1.5 py-[1px] rounded text-[9.5px] leading-tight font-medium tracking-wide",
                          getBadgeToneClasses(badgeTone, isSelected || isUnread)
                        )}
                      >
                        {badgeText}
                      </span>
                    )}
                    <span className="font-mono text-[10px] leading-none text-zinc-500/80">
                      {item.date.slice(5)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 右栏：去掉顶部零碎元信息，直接大标题 + 大白话 */}
          <div className="flex-1 min-w-0 overflow-y-auto px-8 py-6">
            {activeItem ? (
              <div
                key={activeItem.id}
                className="min-h-full flex flex-col justify-between gap-6 mv-mailbox-content"
              >
                <div className="space-y-5 flex-1 flex flex-col">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-[20px] font-semibold tracking-tight text-zinc-50 leading-snug">
                        {activeItem.title}
                      </h3>
                      {activeBadge && (
                        <span
                          className={cn(
                            "px-1.5 py-[2px] rounded text-[10.5px] font-medium leading-none",
                            getBadgeToneClasses(activeTone, true)
                          )}
                        >
                          {activeBadge}
                        </span>
                      )}
                    </div>

                    <p className="text-[13.5px] text-zinc-400 leading-relaxed">
                      {activeItem.subtitle}
                    </p>
                  </div>

                  {isComingSoon ? (
                    activeHasMedia ? (
                      <MailboxVisualStage
                        visual=""
                        imageUrl={activeItem.image_url}
                        media={activeItem.media}
                        mirrorPrefixes={mirrorPrefixes}
                        title={activeItem.title}
                      />
                    ) : (
                      <div className="flex-1 min-h-[220px] rounded-2xl bg-white/[0.02] border border-white/[0.06] flex flex-col items-center justify-center gap-2.5 text-center px-6">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-300/80 animate-pulse" />
                        <span className="text-[14px] tracking-[0.22em] text-zinc-300 font-medium pl-[0.22em]">
                          敬请期待
                        </span>
                      </div>
                    )
                  ) : (
                    <>
                      <MailboxVisualStage
                        visual={activeItem.visual}
                        imageUrl={activeItem.image_url}
                        media={activeItem.media}
                        mirrorPrefixes={mirrorPrefixes}
                        title={activeItem.title}
                      />

                      {activeItem.highlights && activeItem.highlights.length > 0 && (
                        <div className="space-y-2.5 pt-1">
                          {activeItem.highlights.map((hl, idx) => (
                            <div
                              key={`${activeItem.id}-hl-${idx}`}
                              className="flex items-start gap-2.5"
                            >
                              <span className="w-1 h-1 rounded-full bg-zinc-500 mt-[9px] shrink-0" />
                              <div className="text-[13px] text-zinc-300 leading-relaxed">
                                {hl.title ? (
                                  <>
                                    <span className="font-medium text-zinc-100">
                                      {hl.title}
                                    </span>
                                    <span className="text-zinc-500 mx-1.5">—</span>
                                    <span className="text-zinc-400">{hl.desc}</span>
                                  </>
                                ) : (
                                  hl.desc
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {!isComingSoon && activeItem.action && onNavigate && (
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        onNavigate(activeItem.action!.tab);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-950 text-[12.5px] font-medium transition-colors cursor-pointer"
                    >
                      <span>{activeItem.action.label}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-[13px] text-zinc-500">
                暂无内容
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
