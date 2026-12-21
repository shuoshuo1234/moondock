import React, { useState } from "react";
import { Copy, Check, Download, RotateCcw, Save } from "lucide-react";
import { MoonDockMark, type MarkStatus } from "../../components/MoonDockMark";
import {
  DEFAULT_LOGO_CONFIG,
  LogoConfig,
  buildStaticSvg,
  loadLogoConfig,
  saveLogoConfig,
} from "../../stores/logoStore";
import { cn } from "../../lib/utils";

const STATUS_OPTIONS: Array<{ id: MarkStatus; label: string; desc: string }> = [
  { id: "idle", label: "静止 (idle)", desc: "水平居中单色" },
  { id: "loading", label: "方案 1 · 轨道巡航", desc: "同心 360° 旋转" },
  { id: "drop", label: "方案 5 · 拖入窗口", desc: "坞槽微张 + 上浮" },
  { id: "drop-active", label: "方案 5 · 悬停标志", desc: "张角舒展 + 悬浮" },
  { id: "docked", label: "方案 5 · 磁吸落位", desc: "松手弹簧回弹" },
];

interface LogoTunerPageProps {
  embedded?: boolean;
}

export const LogoTunerPage: React.FC<LogoTunerPageProps> = ({ embedded = false }) => {
  const [draft, setDraft] = useState<LogoConfig>(() => loadLogoConfig());
  const [previewStatus, setPreviewStatus] = useState<MarkStatus>("idle");
  const [savedToast, setSavedToast] = useState(false);
  const [copiedSvg, setCopiedSvg] = useState(false);

  const updateField = <K extends keyof LogoConfig>(key: K, value: LogoConfig[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSaveGlobal = () => {
    saveLogoConfig(draft);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

  const handleReset = () => {
    setDraft(DEFAULT_LOGO_CONFIG);
    saveLogoConfig(DEFAULT_LOGO_CONFIG);
  };

  const handleCopySvg = () => {
    const svg = buildStaticSvg(draft, 24);
    void navigator.clipboard?.writeText(svg);
    setCopiedSvg(true);
    setTimeout(() => setCopiedSvg(false), 1600);
  };

  const handleDownloadSvg = () => {
    const svg = buildStaticSvg(draft, 512);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "moondock-logo-01.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  const sliders: Array<{
    key: keyof LogoConfig;
    label: string;
    min: number;
    max: number;
    step: number;
    unit?: string;
  }> = [
    { key: "dockRadius", label: "坞槽半径", min: 6.5, max: 10.2, step: 0.1 },
    { key: "dockStroke", label: "坞槽粗细", min: 1.4, max: 3.4, step: 0.1 },
    { key: "dockSpan", label: "坞槽张角", min: 90, max: 210, step: 2, unit: "°" },
    { key: "moonRadius", label: "月牙半径", min: 3.0, max: 6.0, step: 0.1 },
    { key: "moonCutOffset", label: "月牙裁切偏移（饱满度）", min: 1.2, max: 3.8, step: 0.05 },
    { key: "moonOffsetY", label: "月牙垂直位置", min: -2.8, max: 1.8, step: 0.05 },
    { key: "moonRotate", label: "月牙倾斜角度", min: -60, max: 60, step: 1, unit: "°" },
    { key: "moonRoundness", label: "月牙圆角柔化度", min: 0.2, max: 1.8, step: 0.05 },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {embedded ? (
            <h2 className="text-[14px] font-medium text-zinc-100">标徽精调</h2>
          ) : (
            <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
              标徽精调
            </h1>
          )}
          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] font-mono text-[10px] text-zinc-400">
            DEV · 01 号圆润矢量
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopySvg}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors"
          >
            {copiedSvg ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            复制 SVG
          </button>
          <button
            type="button"
            onClick={handleDownloadSvg}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[12px] text-zinc-200 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            下载 .svg
          </button>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-5">
        {/* 左侧实时预览画布 */}
        <div className="col-span-12 lg:col-span-7 space-y-4">
          <div
            className="rounded-xl border border-white/[0.08] p-8 flex flex-col items-center justify-center min-h-[280px] relative"
            style={{
              backgroundColor: "#0B0B0D",
              backgroundImage:
                "radial-gradient(rgba(255,255,255,0.07) 1px, transparent 1px)",
              backgroundSize: "16px 16px",
            }}
          >
            <MoonDockMark
              size={140}
              status={previewStatus}
              config={draft}
              className="text-zinc-50"
            />
            <span className="mt-5 font-mono text-[11px] text-zinc-500">
              viewBox 0 0 24 24 · center (12, 12) · status={previewStatus}
            </span>
          </div>

          {/* 动效状态切换栏 */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreviewStatus(opt.id)}
                className={cn(
                  "rounded-lg p-2.5 text-left border transition-colors",
                  previewStatus === opt.id
                    ? "bg-white/[0.09] border-white/[0.2] text-zinc-50"
                    : "bg-[#141417] border-white/[0.06] text-zinc-400 hover:text-zinc-200"
                )}
              >
                <div className="text-[12px] font-medium">{opt.label}</div>
                <div className="text-[10px] text-zinc-500 mt-0.5">{opt.desc}</div>
              </button>
            ))}
          </div>

          {/* 多尺寸光学对照 */}
          <div className="rounded-xl bg-[#141417] border border-white/[0.07] p-4 flex items-center justify-around">
            {[
              { size: 16, label: "16px 托盘 (+12%)" },
              { size: 24, label: "24px 侧栏" },
              { size: 48, label: "48px 桌面图标" },
            ].map((item) => (
              <div key={item.size} className="flex flex-col items-center gap-2.5">
                <div className="h-14 flex items-center justify-center">
                  <MoonDockMark
                    size={item.size}
                    status={previewStatus}
                    config={draft}
                    className="text-zinc-100"
                  />
                </div>
                <span className="font-mono text-[11px] text-zinc-500">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 右侧滑块控制面板 */}
        <div className="col-span-12 lg:col-span-5 rounded-xl bg-[#141417] border border-white/[0.07] p-5 flex flex-col justify-between gap-5">
          <div className="space-y-3.5">
            {sliders.map((s) => (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-zinc-300">{s.label}</span>
                  <span className="font-mono text-zinc-400">
                    {draft[s.key]}
                    {s.unit ?? ""}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={draft[s.key]}
                  onChange={(e) => updateField(s.key, Number(e.target.value))}
                  className="w-full h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
                />
              </div>
            ))}
          </div>

          <div className="pt-4 border-t border-white/[0.06] flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-[12px] text-zinc-300 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置默认
            </button>
            <button
              type="button"
              onClick={handleSaveGlobal}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium transition-colors"
            >
              {savedToast ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  已应用到全站
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  保存并应用到全局
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
