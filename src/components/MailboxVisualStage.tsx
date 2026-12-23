import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  X,
  Play,
  Pause,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cn } from "../lib/utils";
import {
  normalizeAnnouncementMedia,
  resolveAnnouncementMediaCandidates,
  type AnnouncementMediaItem,
} from "../lib/announcementsService";

interface MailboxVisualStageProps {
  visual?: string;
  imageUrl?: string;
  media?: AnnouncementMediaItem[];
  mirrorPrefixes?: string[];
  title: string;
}

/**
 * 新功能信箱主展示舞台：
 * - 有真实截图/动图/视频时优先展示实景（支持多图、镜像加速、全屏放大）
 * - 无实景图时展示极简、大白话、去掉多余小字的可交互小体验
 */
export const MailboxVisualStage: React.FC<MailboxVisualStageProps> = ({
  visual,
  imageUrl,
  media,
  mirrorPrefixes = [],
  title,
}) => {
  const normalizedMedia = useMemo(
    () => normalizeAnnouncementMedia({ media, image_url: imageUrl }),
    [media, imageUrl]
  );

  const [slideIndex, setSlideIndex] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [candidateStep, setCandidateStep] = useState<Record<string, number>>({});
  const [viewMode, setViewMode] = useState<"media" | "interactive">("media");
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setSlideIndex(0);
    setViewMode("media");
    setLightboxOpen(false);
  }, [visual, imageUrl, media, title]);

  const activeMediaList = useMemo(
    () => normalizedMedia.filter((m) => !failedUrls[m.url]),
    [normalizedMedia, failedUrls]
  );

  const hasLiveMedia = activeMediaList.length > 0;
  const hasInteractive = Boolean(visual);
  const safeIdx = hasLiveMedia ? Math.min(slideIndex, activeMediaList.length - 1) : 0;
  const currentSlide = hasLiveMedia ? activeMediaList[safeIdx] : null;

  const currentCandidates = useMemo(() => {
    if (!currentSlide) return [];
    return resolveAnnouncementMediaCandidates(currentSlide.url, mirrorPrefixes);
  }, [currentSlide, mirrorPrefixes]);

  const currentStep = currentSlide ? candidateStep[currentSlide.url] ?? 0 : 0;
  const currentSrc = currentCandidates[currentStep] || "";

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightboxOpen(false);
      } else if (e.key === "ArrowLeft" && activeMediaList.length > 1) {
        e.stopPropagation();
        setSlideIndex((i) => (i - 1 + activeMediaList.length) % activeMediaList.length);
      } else if (e.key === "ArrowRight" && activeMediaList.length > 1) {
        e.stopPropagation();
        setSlideIndex((i) => (i + 1) % activeMediaList.length);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [lightboxOpen, activeMediaList.length]);

  const handleMediaError = () => {
    if (!currentSlide) return;
    const nextStep = currentStep + 1;
    if (nextStep < currentCandidates.length) {
      setCandidateStep((prev) => ({ ...prev, [currentSlide.url]: nextStep }));
    } else {
      setFailedUrls((prev) => ({ ...prev, [currentSlide.url]: true }));
    }
  };

  if (!hasLiveMedia && !hasInteractive) {
    return null;
  }

  const showMedia = hasLiveMedia && viewMode === "media";

  return (
    <>
      <div className="relative group">
        {hasLiveMedia && hasInteractive && (
          <div className="absolute top-2.5 right-2.5 z-20 inline-flex items-center p-0.5 rounded-lg bg-[#09090B]/75 backdrop-blur-md border border-white/[0.12] text-[10.5px]">
            <button
              type="button"
              onClick={() => setViewMode("media")}
              className={cn(
                "px-2 py-0.5 rounded-md transition-colors cursor-pointer",
                viewMode === "media"
                  ? "bg-white/[0.16] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              实景
            </button>
            <button
              type="button"
              onClick={() => setViewMode("interactive")}
              className={cn(
                "px-2 py-0.5 rounded-md transition-colors cursor-pointer",
                viewMode === "interactive"
                  ? "bg-white/[0.16] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              )}
            >
              体验
            </button>
          </div>
        )}

        {showMedia && currentSlide ? (
          <div
            data-keep-dark="true"
            className="relative w-full h-[214px] rounded-xl bg-[#0B0B0E] border border-white/[0.08] overflow-hidden flex items-center justify-center"
          >
            {currentSlide.type === "video" ? (
              <video
                key={currentSrc}
                src={currentSrc}
                autoPlay
                loop
                muted
                playsInline
                onError={handleMediaError}
                onClick={() => setLightboxOpen(true)}
                className="w-full h-full object-cover cursor-zoom-in"
              />
            ) : (
              <img
                key={currentSrc}
                src={currentSrc}
                alt={currentSlide.caption || title}
                loading="lazy"
                onError={handleMediaError}
                onClick={() => setLightboxOpen(true)}
                className="w-full h-full object-cover cursor-zoom-in transition-transform duration-300 group-hover:scale-[1.015]"
              />
            )}

            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              title="查看大图"
              className="absolute bottom-2.5 right-2.5 z-10 w-7 h-7 rounded-lg bg-black/55 hover:bg-black/75 border border-white/[0.14] text-zinc-200 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            {currentSlide.caption && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 px-3.5 py-2 bg-gradient-to-t from-black/75 via-black/35 to-transparent">
                <p className="text-[11px] text-zinc-200 truncate pr-8">
                  {currentSlide.caption}
                </p>
              </div>
            )}

            {activeMediaList.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSlideIndex(
                      (i) => (i - 1 + activeMediaList.length) % activeMediaList.length
                    );
                  }}
                  aria-label="上一张"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-black/50 hover:bg-black/75 border border-white/[0.14] text-zinc-100 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSlideIndex((i) => (i + 1) % activeMediaList.length);
                  }}
                  aria-label="下一张"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-black/50 hover:bg-black/75 border border-white/[0.14] text-zinc-100 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <div className="absolute top-2.5 left-3 z-10 inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-black/45 backdrop-blur-sm">
                  {activeMediaList.map((m, i) => (
                    <button
                      key={m.url}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSlideIndex(i);
                      }}
                      aria-label={`切换到第 ${i + 1} 张`}
                      className={cn(
                        "h-1.5 rounded-full transition-all cursor-pointer",
                        i === safeIdx
                          ? "w-4 bg-white"
                          : "w-1.5 bg-white/40 hover:bg-white/70"
                      )}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <InteractiveStage visual={visual} />
        )}
      </div>

      {lightboxOpen && currentSlide && (
        <div
          className="fixed inset-0 z-[70] bg-black/82 backdrop-blur-md flex flex-col items-center justify-center p-6 mv-mailbox-backdrop"
          onClick={(e) => {
            e.stopPropagation();
            setLightboxOpen(false);
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(false);
            }}
            className="absolute top-5 right-5 w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div
            className="relative max-w-[90vw] max-h-[82vh] flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {currentSlide.type === "video" ? (
              <video
                src={currentSrc}
                autoPlay
                loop
                controls
                playsInline
                className="max-w-[90vw] max-h-[80vh] rounded-xl shadow-2xl border border-white/[0.1]"
              />
            ) : (
              <img
                src={currentSrc}
                alt={currentSlide.caption || title}
                className="max-w-[90vw] max-h-[80vh] rounded-xl shadow-2xl border border-white/[0.1] object-contain"
              />
            )}

            {activeMediaList.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setSlideIndex(
                      (i) => (i - 1 + activeMediaList.length) % activeMediaList.length
                    )
                  }
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 border border-white/[0.15] text-zinc-100 flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSlideIndex((i) => (i + 1) % activeMediaList.length)
                  }
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 border border-white/[0.15] text-zinc-100 flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          {currentSlide.caption && (
            <p className="mt-3 text-[12.5px] text-zinc-300 text-center max-w-2xl">
              {currentSlide.caption}
            </p>
          )}
        </div>
      )}
    </>
  );
};

/* ============================================================================
   极简大白话可交互微体验（去除一切零碎小字与技术术语）
   ============================================================================ */

const InteractiveStage: React.FC<{ visual?: string }> = ({ visual }) => {
  switch (visual) {
    case "lora-slider":
      return <LoraSliderPlayground />;
    case "tts-voice":
      return <TtsVoicePlayground />;
    case "scene-audio":
      return <SceneAudioPlayground />;
    case "vfx-stage":
      return <VfxStagePlayground />;
    case "dock-launch":
      return <DockLaunchPlayground />;
    case "reading-theme":
      return <ReadingThemePlayground />;
    case "voice-studio":
      return <VoiceStudioPlayground />;
    case "styles-bilingual":
      return <StylesBilingualPlayground />;
    case "moss-ref":
      return <MossRefPlayground />;
    case "portrait-lib":
      return <PortraitLibPlayground />;
    case "lan-sync":
      return <LanSyncPlayground />;
    case "drag-install":
      return <DragInstallPlayground />;
    default:
      return null;
  }
};

/* 1. LoRA 双向滑块（双击归零） */
const LORA_PRESETS = [
  { name: "身材比例", defaultVal: 1.6 },
  { name: "光影明暗", defaultVal: -1.4 },
  { name: "胶片质感", defaultVal: 0.8 },
];

const LoraSliderPlayground: React.FC = () => {
  const [presetIdx, setPresetIdx] = useState(0);
  const [val, setVal] = useState(LORA_PRESETS[0].defaultVal);

  const selectPreset = (idx: number) => {
    setPresetIdx(idx);
    setVal(LORA_PRESETS[idx].defaultVal);
  };

  const pct = ((val + 5) / 10) * 100;
  const fillLeft = val >= 0 ? 50 : pct;
  const fillWidth = Math.abs(pct - 50);

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {LORA_PRESETS.map((p, idx) => (
            <button
              key={p.name}
              type="button"
              onClick={() => selectPreset(idx)}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer",
                presetIdx === idx
                  ? "bg-white/[0.1] text-zinc-100 font-medium"
                  : "text-zinc-500 hover:text-zinc-300"
              )}
            >
              {p.name}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setVal(0)}
          title="点击归零"
          className="font-mono text-[13.5px] font-medium tabular-nums text-zinc-100 hover:text-zinc-300 transition-colors cursor-pointer"
        >
          {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
        </button>
      </div>

      <div
        className="relative h-6 flex items-center cursor-pointer"
        onDoubleClick={() => setVal(0)}
        title="拖动微调，双击归零"
      >
        <div className="w-full h-[3px] rounded-full bg-white/[0.09] relative overflow-hidden">
          <div
            className="absolute top-0 bottom-0 bg-zinc-200 transition-all duration-75"
            style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
          />
        </div>
        <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[1.5px] h-3 rounded-full bg-zinc-500/70" />
        <span
          className="pointer-events-none absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-zinc-100 shadow-sm ring-2 ring-black/20 transition-all duration-75"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={-5}
          max={5}
          step={0.1}
          value={val}
          onChange={(e) => setVal(parseFloat(e.target.value))}
          onDoubleClick={() => setVal(0)}
          aria-label="滑块体验"
          className="absolute inset-0 w-full opacity-0 cursor-pointer"
        />
      </div>
    </div>
  );
};

/* 2. 情感人声 */
const TTS_MOODS = [
  {
    label: "轻声笑",
    line: "“这么晚还不睡，是在等我吗？”",
    dur: 1.9,
    heights: [20, 32, 46, 36, 60, 48, 70, 54, 78, 50, 64, 40, 72, 56, 44, 60, 36, 48, 30, 38],
  },
  {
    label: "开心",
    line: "“太好了，终于赶在下雨前到了！”",
    dur: 1.05,
    heights: [32, 64, 50, 88, 70, 94, 58, 84, 96, 66, 88, 54, 92, 72, 84, 60, 78, 48, 66, 40],
  },
  {
    label: "轻叹气",
    line: "“算了……你肯留下来，就已经够了。”",
    dur: 2.35,
    heights: [16, 26, 40, 52, 34, 24, 20, 46, 62, 54, 38, 26, 18, 48, 58, 42, 30, 24, 34, 22],
  },
];

const TtsVoicePlayground: React.FC = () => {
  const [moodIdx, setMoodIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const mood = TTS_MOODS[moodIdx];

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {TTS_MOODS.map((m, idx) => (
            <button
              key={m.label}
              type="button"
              onClick={() => {
                setMoodIdx(idx);
                setPlaying(true);
              }}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer",
                moodIdx === idx
                  ? "bg-white/[0.1] text-zinc-100 font-medium"
                  : "text-zinc-500 hover:text-zinc-300"
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
        >
          {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-0.5" />}
        </button>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="text-[13px] text-zinc-200 truncate flex-1">{mood.line}</div>

        <div className="flex items-center gap-[3px] h-8 shrink-0">
          {mood.heights.map((h, i) => (
            <span
              key={`${moodIdx}-${i}`}
              className={cn(
                "w-[2.5px] rounded-full bg-zinc-300/75 transition-all duration-300",
                playing && "mv-wave-bar"
              )}
              style={
                {
                  height: `${Math.max(20, h)}%`,
                  opacity: 0.3 + (h / 100) * 0.65,
                  "--mv-wave-dur": `${mood.dur + (i % 4) * 0.14}s`,
                  "--mv-wave-delay": `${(i % 7) * 0.09}s`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      </div>
    </div>
  );
};

/* 3. 四轨环境混音 */
const INITIAL_TRACKS = [
  { id: "rain", label: "窗外细雨", value: 66, muted: false },
  { id: "fire", label: "壁炉微火", value: 44, muted: false },
  { id: "door", label: "木门轻响", value: 78, muted: false },
  { id: "voice", label: "角色说话", value: 92, muted: false },
];

const SceneAudioPlayground: React.FC = () => {
  const [tracks, setTracks] = useState(INITIAL_TRACKS);

  const toggleMute = (id: string) => {
    setTracks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, muted: !t.muted } : t))
    );
  };

  const setLevel = (id: string, value: number) => {
    setTracks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, value, muted: value === 0 } : t))
    );
  };

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-3.5 space-y-2.5">
      {tracks.map((t) => {
        const eff = t.muted ? 0 : t.value;
        return (
          <div key={t.id} className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => toggleMute(t.id)}
              className="flex items-center gap-2 w-[92px] shrink-0 text-left group cursor-pointer"
            >
              {t.muted ? (
                <VolumeX className="w-3.5 h-3.5 text-zinc-500" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-100" />
              )}
              <span
                className={cn(
                  "text-[12px] transition-colors truncate",
                  t.muted ? "text-zinc-500 line-through" : "text-zinc-200"
                )}
              >
                {t.label}
              </span>
            </button>

            <div className="relative flex-1 h-4 flex items-center">
              <div className="w-full h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className={cn(
                    "h-full rounded-full transition-all duration-100",
                    t.id === "voice" ? "bg-emerald-400/85" : "bg-zinc-300/80"
                  )}
                  style={{ width: `${eff}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={eff}
                onChange={(e) => setLevel(t.id, parseInt(e.target.value, 10))}
                aria-label={`${t.label}音量`}
                className="absolute inset-0 w-full opacity-0 cursor-pointer"
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

/* 4. 边缘视效：去小字，只留切换和中间一句正文 */
const VfxStagePlayground: React.FC = () => {
  const [effect, setEffect] = useState<"rain" | "mote" | "sfx">("rain");

  return (
    <div className="relative h-[120px] rounded-xl bg-white/[0.025] border border-white/[0.07] overflow-hidden flex flex-col justify-between px-5 py-3.5">
      {effect === "rain" && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {[6, 12, 18, 82, 88, 93].map((left, i) => (
            <span
              key={left}
              className="mv-rain-drop absolute top-0 w-[1px] h-5 rounded-full bg-zinc-300/50"
              style={
                {
                  left: `${left}%`,
                  "--mv-rain-dur": `${1.3 + (i % 3) * 0.32}s`,
                  "--mv-rain-delay": `${i * 0.22}s`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {effect === "mote" && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {[
            { left: "9%", top: "30%" },
            { left: "15%", top: "68%" },
            { left: "84%", top: "28%" },
            { left: "90%", top: "64%" },
          ].map((pos, i) => (
            <span
              key={i}
              className="mv-mote absolute w-1.5 h-1.5 rounded-full bg-amber-300/70 blur-[0.5px]"
              style={
                {
                  left: pos.left,
                  top: pos.top,
                  "--mv-mote-dur": `${2.4 + i * 0.35}s`,
                  "--mv-mote-delay": `${i * 0.4}s`,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {effect === "sfx" && (
        <div className="pointer-events-none absolute inset-0">
          <span className="mv-mote absolute left-6 top-8 font-serif text-[16px] font-semibold text-zinc-300/75 -rotate-12">
            ？
          </span>
          <span
            className="mv-mote absolute right-7 bottom-7 font-serif text-[15px] font-semibold text-zinc-300/70 rotate-12"
            style={{ "--mv-mote-delay": "0.6s" } as React.CSSProperties}
          >
            ！
          </span>
        </div>
      )}

      <div className="relative z-10 flex justify-end">
        <div className="inline-flex items-center gap-1">
          {(
            [
              { id: "rain", label: "细雨" },
              { id: "mote", label: "微光" },
              { id: "sfx", label: "拟声字" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setEffect(item.id)}
              className={cn(
                "px-2.5 py-0.5 rounded-full text-[11px] transition-colors cursor-pointer",
                effect === item.id
                  ? "bg-white/[0.1] text-zinc-100 font-medium"
                  : "text-zinc-500 hover:text-zinc-300"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <p className="relative z-10 mx-auto max-w-[300px] text-center text-[13px] text-zinc-200 my-auto">
        窗外落着细雨，她顺手替你合上了半扇玻璃。
      </p>
    </div>
  );
};

/* 5. 只画图 / 语音+画图切换 */
const DockLaunchPlayground: React.FC = () => {
  const [mode, setMode] = useState<"sidecar" | "full">("sidecar");

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3">
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setMode("sidecar")}
          className={cn(
            "px-3 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer",
            mode === "sidecar"
              ? "bg-white/[0.1] text-zinc-100 font-medium"
              : "text-zinc-500 hover:text-zinc-300"
          )}
        >
          只画图
        </button>
        <button
          type="button"
          onClick={() => setMode("full")}
          className={cn(
            "px-3 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer",
            mode === "full"
              ? "bg-white/[0.1] text-zinc-100 font-medium"
              : "text-zinc-500 hover:text-zinc-300"
          )}
        >
          语音 + 画图
        </button>
      </div>

      <div className="text-[13px] text-zinc-300">
        {mode === "sidecar"
          ? "没下语音模型也能两三秒秒开，直接连酒馆和 ComfyUI 画图。"
          : "语音和画图都能用，画图时自动腾出显存，画完马上恢复配音。"}
      </div>
    </div>
  );
};

/* 6. 正文样式预览 */
const READING_STYLES = [
  { id: "bubble", label: "气泡" },
  { id: "note", label: "便签" },
  { id: "gal", label: "剧本框" },
  { id: "minimal", label: "极简" },
] as const;

const ReadingThemePlayground: React.FC = () => {
  const [styleId, setStyleId] =
    useState<(typeof READING_STYLES)[number]["id"]>("bubble");

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3.5">
      <div className="flex items-center gap-1.5">
        {READING_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setStyleId(s.id)}
            className={cn(
              "px-2.5 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer",
              styleId === s.id
                ? "bg-white/[0.1] text-zinc-100 font-medium"
                : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="min-h-[44px] flex items-center">
        {styleId === "bubble" && (
          <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl rounded-bl-sm bg-white/[0.07] border border-white/[0.1] text-[13px] text-zinc-100">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>“下楼买杯热可可吧，顺路散散步。”</span>
          </div>
        )}
        {styleId === "note" && (
          <div className="w-full px-3.5 py-2 rounded-lg border-l-2 border-amber-400/70 bg-amber-500/[0.06] text-[13px] text-zinc-200 italic">
            “下楼买杯热可可吧，顺路散散步。”
          </div>
        )}
        {styleId === "gal" && (
          <div className="w-full px-4 py-2 rounded-lg bg-white/[0.04] border border-white/[0.1] text-[13px] text-zinc-100">
            <span className="text-zinc-400 mr-2">「林夕」</span>
            下楼买杯热可可吧，顺路散散步。
          </div>
        )}
        {styleId === "minimal" && (
          <div className="w-full py-1 border-b border-white/[0.08] text-[13px] text-zinc-300">
            下楼买杯热可可吧，顺路散散步。
          </div>
        )}
      </div>
    </div>
  );
};

/* 7. 音色裁切选区 */
const TRIM_RANGES = [
  { label: "干净人声段", left: 20, right: 24 },
  { label: "短句", left: 36, right: 32 },
  { label: "整句", left: 10, right: 12 },
];

const VoiceStudioPlayground: React.FC = () => {
  const [rangeIdx, setRangeIdx] = useState(0);
  const range = TRIM_RANGES[rangeIdx];
  const bars = [16, 26, 48, 72, 84, 62, 92, 68, 50, 78, 88, 60, 44, 70, 52, 34, 64, 46, 28, 22, 18];

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3">
      <div className="flex items-center gap-1.5">
        {TRIM_RANGES.map((r, idx) => (
          <button
            key={r.label}
            type="button"
            onClick={() => setRangeIdx(idx)}
            className={cn(
              "px-2.5 py-0.5 rounded-full text-[11.5px] transition-colors cursor-pointer",
              rangeIdx === idx
                ? "bg-white/[0.1] text-zinc-100 font-medium"
                : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="relative h-10 rounded-lg bg-white/[0.02] flex items-center justify-between px-3 overflow-hidden">
        <div
          className="pointer-events-none absolute inset-y-0 bg-emerald-400/[0.09] border-x border-emerald-400/55 transition-all duration-300"
          style={{ left: `${range.left}%`, right: `${range.right}%` }}
        />
        {bars.map((h, i) => (
          <span
            key={i}
            className="w-[2.5px] rounded-full bg-zinc-400/70"
            style={{ height: `${h}%` }}
          />
        ))}
      </div>
    </div>
  );
};

/* 8. 中文搜画风 */
const STYLE_QUERIES = [
  { key: "水彩", zh: "透明水彩画", tip: "通透柔和的水彩笔触" },
  { key: "胶片", zh: "棚拍胶片人像", tip: "带细腻颗粒的复古胶片感" },
  { key: "吉卜力", zh: "吉卜力手绘风", tip: "温暖治愈的动画手绘氛围" },
  { key: "厚涂", zh: "电影光影厚涂", tip: "明暗层次强烈的插画质感" },
];

const StylesBilingualPlayground: React.FC = () => {
  const [idx, setIdx] = useState(0);
  const active = STYLE_QUERIES[idx];

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3">
      <div className="flex items-center gap-1.5 flex-wrap">
        {STYLE_QUERIES.map((q, i) => (
          <button
            key={q.key}
            type="button"
            onClick={() => setIdx(i)}
            className={cn(
              "px-2.5 py-0.5 rounded-full text-[11.5px] transition-colors cursor-pointer",
              idx === i
                ? "bg-white/[0.1] text-zinc-100 font-medium"
                : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {q.key}
          </button>
        ))}
      </div>

      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14px] font-medium text-zinc-100">{active.zh}</span>
        <span className="text-[12px] text-zinc-400 truncate">{active.tip}</span>
      </div>
    </div>
  );
};

/* 9. 锁脸插画 */
const MOSS_SCENES = [
  { tag: "选定参考图", desc: "先挑一张满意的立绘，帮角色定好长相。" },
  { tag: "换礼服", desc: "换上晚礼服和暖色灯光，脸还是同一个人。" },
  { tag: "雨夜街头", desc: "换到霓虹雨夜撑伞，五官和发色都不会跑偏。" },
];

const MossRefPlayground: React.FC = () => {
  const [idx, setIdx] = useState(1);

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3">
      <div className="flex items-center gap-1.5">
        {MOSS_SCENES.map((s, i) => (
          <button
            key={s.tag}
            type="button"
            onClick={() => setIdx(i)}
            className={cn(
              "px-2.5 py-0.5 rounded-full text-[11.5px] transition-colors cursor-pointer",
              idx === i
                ? "bg-white/[0.1] text-zinc-100 font-medium"
                : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {s.tag}
          </button>
        ))}
      </div>
      <div className="text-[13px] text-zinc-300">{MOSS_SCENES[idx].desc}</div>
    </div>
  );
};

/* 10. 立绘库 */
const PORTRAIT_STEPS = [
  { label: "搜作品导入", detail: "输个番剧或游戏名，角色和官图一键搬进来。" },
  { label: "自动抠背景", detail: "原图和去背景透明图都会帮你留好。" },
  { label: "多端共用", detail: "存好后电脑和手机酒馆里马上就能看到。" },
];

const PortraitLibPlayground: React.FC = () => {
  const [idx, setIdx] = useState(0);

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3">
      <div className="flex items-center gap-1.5">
        {PORTRAIT_STEPS.map((s, i) => (
          <button
            key={s.label}
            type="button"
            onClick={() => setIdx(i)}
            className={cn(
              "px-2.5 py-0.5 rounded-full text-[11.5px] transition-colors cursor-pointer",
              idx === i
                ? "bg-white/[0.1] text-zinc-100 font-medium"
                : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="text-[13px] text-zinc-300">{PORTRAIT_STEPS[idx].detail}</div>
    </div>
  );
};

/* 11. 手机扫码直连 */
const LanSyncPlayground: React.FC = () => {
  const [synced, setSynced] = useState(true);

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 flex items-center justify-between gap-4">
      <div className="space-y-1">
        <div className="text-[13px] text-zinc-100">
          电脑显卡 <span className="text-zinc-500 mx-1">↔</span> 手机 / iPad 酒馆
        </div>
        <div className="text-[12px] text-zinc-400">
          {synced
            ? "模型路径已经同步好，手机扫码就能直接用。"
            : "点一下右边，电脑和手机的路径就对齐了。"}
        </div>
      </div>

      <button
        type="button"
        onClick={() => setSynced((v) => !v)}
        className="px-3 py-1 rounded-full bg-white/[0.07] hover:bg-white/[0.12] text-[11.5px] text-zinc-200 transition-colors shrink-0 cursor-pointer"
      >
        {synced ? "已同步" : "点我同步"}
      </button>
    </div>
  );
};

/* 12. 拖拽安装 */
const DROP_ROUTES = [
  { label: "素材包", dest: "松手就自动解包，把音色、音效和立绘全装好。" },
  { label: "语音模型", dest: "自动放进语音目录，下次启动就能直接选。" },
  { label: "画图模型", dest: "自动分清底模还是 LoRA，放进对应文件夹。" },
  { label: "启动快捷方式", dest: "直接绑成你的 ComfyUI 启动入口，顺手带图标。" },
];

const DragInstallPlayground: React.FC = () => {
  const [idx, setIdx] = useState(0);

  return (
    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] px-5 py-4 space-y-3">
      <div className="flex items-center gap-1.5 flex-wrap">
        {DROP_ROUTES.map((r, i) => (
          <button
            key={r.label}
            type="button"
            onClick={() => setIdx(i)}
            className={cn(
              "px-2.5 py-0.5 rounded-full text-[11.5px] transition-colors cursor-pointer",
              idx === i
                ? "bg-white/[0.1] text-zinc-100 font-medium"
                : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {r.label}
          </button>
        ))}
      </div>
      <div className="text-[13px] text-zinc-300">{DROP_ROUTES[idx].dest}</div>
    </div>
  );
};
