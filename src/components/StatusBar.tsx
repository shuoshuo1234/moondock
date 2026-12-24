import React from "react";
import { Check, RefreshCw } from "lucide-react";
import type { NavTab, UpdateBadgeState } from "./Sidebar";

type LampTone = "red" | "amber" | "green";

interface LampSpec {
  id: string;
  label: string;
  tone: LampTone;
  pulse?: boolean;
  title: string;
  detail: string;
  fix: string;
  targetTab: NavTab;
}

interface StatusBarProps {
  ttsState: "stopped" | "starting" | "running";
  sidecarRunning: boolean;
  backendRunning: boolean;
  engineReady?: boolean;
  voiceModelsCount?: number;
  serviceError?: string;
  ttsPort: number;
  comfyConnected: boolean;
  comfyLauncherConfigured?: boolean;
  appVersion?: string;
  updateBadge?: UpdateBadgeState;
  updateStatusLabel?: string;
  checkingUpdates?: boolean;
  quickHint?: string;
  onNavigate?: (tab: NavTab) => void;
  onQuickCheckUpdates?: () => void;
  onOpenUpdates?: () => void;
  onOpenUpdateSettings?: () => void;
}

const LAMP_BAR_CLASS: Record<LampTone, string> = {
  red: "bg-rose-500 shadow-[0_0_7px_rgba(244,63,94,0.55)]",
  amber: "bg-amber-400 shadow-[0_0_7px_rgba(251,191,36,0.5)]",
  green: "bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.55)]",
};

const LAMP_TEXT_CLASS: Record<LampTone, string> = {
  red: "text-rose-300",
  amber: "text-amber-300",
  green: "text-emerald-300",
};

const LAMP_BADGE_TEXT: Record<LampTone, string> = {
  red: "未就绪",
  amber: "待命",
  green: "已连通",
};

export const StatusBar: React.FC<StatusBarProps> = ({
  ttsState,
  sidecarRunning,
  backendRunning,
  engineReady = true,
  voiceModelsCount = 0,
  serviceError = "",
  ttsPort,
  comfyConnected,
  comfyLauncherConfigured = false,
  appVersion = "0.1.11",
  updateBadge = null,
  updateStatusLabel = "",
  checkingUpdates = false,
  quickHint = "",
  onNavigate,
  onQuickCheckUpdates,
  onOpenUpdates,
  onOpenUpdateSettings,
}) => {
  // 1. 控制台底座（侧车 :7881）：唯一总闸
  const consoleLamp: LampSpec = (() => {
    if (sidecarRunning) {
      return {
        id: "console",
        label: "控制台",
        tone: "green",
        title: `控制台底座运行中（:${ttsPort}）`,
        detail: "本地控制网关与酒馆连接通道已开启，可以正常配音与调用 ComfyUI 生图。",
        fix: "无需操作，一切正常。",
        targetTab: "dashboard",
      };
    }
    if (ttsState === "starting") {
      return {
        id: "console",
        label: "控制台",
        tone: "amber",
        pulse: true,
        title: "控制台底座正在启动...",
        detail: "正在拉起本地侧车网关，请稍候几秒。",
        fix: "等待灯条转为绿色即可开始使用。",
        targetTab: "dashboard",
      };
    }
    if (!engineReady) {
      return {
        id: "console",
        label: "控制台",
        tone: "red",
        title: "控制台缺少运行环境",
        detail: "本地缺少侧车或推理程序，底座暂时无法启动。",
        fix: "解决办法：点此前往「总览」，点击「1. 语音引擎 → 一键补全」。",
        targetTab: "dashboard",
      };
    }
    if (serviceError) {
      return {
        id: "console",
        label: "控制台启动失败",
        tone: "red",
        title: "控制台底座启动异常",
        detail: serviceError,
        fix: "解决办法：去「总览」先点停止残留，再重新点「启动服务」；若提示端口占用，关闭重复打开的旧程序即可。",
        targetTab: "dashboard",
      };
    }
    return {
      id: "console",
      label: "控制台",
      tone: "red",
      title: "控制台底座未启动",
      detail: "必须先开启控制台底座，TTS 配音与 ComfyUI 生图才会真正打通。",
      fix: "解决办法：去「总览」页点击「启动服务」。",
      targetTab: "dashboard",
    };
  })();

  // 2. TTS 语音引擎：有模型且控制台未开=黄灯；控制台已开且后端在跑=绿灯；缺模型/缺环境/出错=红灯
  const ttsLamp: LampSpec = (() => {
    if (sidecarRunning && backendRunning) {
      return {
        id: "tts",
        label: "TTS",
        tone: "green",
        title: "TTS 语音引擎运行中",
        detail: `控制台与语音推理后端均已就绪（已识别 ${voiceModelsCount} 个声音模型）。`,
        fix: "现在可以直接在酒馆里播放角色配音。",
        targetTab: "dashboard",
      };
    }
    if (!engineReady) {
      return {
        id: "tts",
        label: "TTS",
        tone: "red",
        title: "TTS 缺少运行程序",
        detail: "未检测到本地 Breeze TTS 2 推理程序。",
        fix: "解决办法：去「总览」点击「1. 语音引擎 → 一键补全」。",
        targetTab: "dashboard",
      };
    }
    if (voiceModelsCount <= 0) {
      return {
        id: "tts",
        label: "TTS",
        tone: sidecarRunning ? "amber" : "red",
        title: sidecarRunning ? "未下载声音模型（不影响生图）" : "未检测到声音模型",
        detail: sidecarRunning
          ? "控制台底座已正常运行，可正常连接酒馆与 ComfyUI 生图；如需语音合成，补全声音模型即可。"
          : "本地模型目录为空，还没下载或放入声音大模型（若仅使用生图，也可直接点「启动月坞」仅启底座）。",
        fix: "解决办法：去「总览」点「2. 声音模型 → 一键下载」，或把模型文件直接拖进窗口。",
        targetTab: "dashboard",
      };
    }
    if (serviceError) {
      return {
        id: "tts",
        label: "TTS",
        tone: "red",
        title: "TTS 启动出错",
        detail: serviceError,
        fix: "解决办法：去「总览」检查所选声音模型是否完整，或查看「运行日志」排查显存不足。",
        targetTab: "console",
      };
    }
    if (ttsState === "starting") {
      return {
        id: "tts",
        label: "TTS",
        tone: "amber",
        pulse: true,
        title: "TTS 正在加载模型...",
        detail: "正在把声音模型载入显卡，首次启动需要几秒钟。",
        fix: "稍等灯条变绿即可。",
        targetTab: "dashboard",
      };
    }
    if (sidecarRunning && !backendRunning) {
      return {
        id: "tts",
        label: "TTS",
        tone: "amber",
        title: "TTS 推理后端待命（已临时休眠或未起）",
        detail: "控制台已运行，声音模型已就位，但语音推理进程当前未启动（生图释放显存后也会进入此状态）。",
        fix: "解决办法：去「总览」点「补全启动」，或直接在酒馆播放语音时会自动唤醒。",
        targetTab: "dashboard",
      };
    }
    return {
      id: "tts",
      label: "TTS",
      tone: "amber",
      title: `TTS 已就绪待命（找到 ${voiceModelsCount} 个模型）`,
      detail: "本地声音模型已就位，等待控制台底座启动后自动转绿。",
      fix: "解决办法：去「总览」点击「启动月坞」开启服务。",
      targetTab: "dashboard",
    };
  })();

  // 3. ComfyUI：未连上=红灯；连上但控制台未开=黄灯；控制台已开且连上=绿灯
  const comfyLamp: LampSpec = (() => {
    if (comfyConnected && sidecarRunning) {
      return {
        id: "comfyui",
        label: "ComfyUI",
        tone: "green",
        title: "ComfyUI 已连通（:8188）",
        detail: "控制台底座与 ComfyUI 均已在线，生图台与酒馆插画可正常使用。",
        fix: "如果生图仍报错，去「引擎与扩展 → ComfyUI」跑一次一键体检查看缺什么模型或节点。",
        targetTab: "engines",
      };
    }
    if (comfyConnected && !sidecarRunning) {
      return {
        id: "comfyui",
        label: "ComfyUI",
        tone: "amber",
        title: "ComfyUI 已启动，等待控制台底座开启",
        detail: "已检测到本地 ComfyUI 在线（:8188），但控制台底座还没启动，暂时禁止生图。",
        fix: "解决办法：去「总览」点击「启动服务」开启控制台底座，灯条会自动转绿。",
        targetTab: "dashboard",
      };
    }
    return {
      id: "comfyui",
      label: "ComfyUI",
      tone: "red",
      title: "ComfyUI 未启动或未连接",
      detail: "当前检测不到 ComfyUI（默认 :8188）。没有画图需求可以忽略，不影响语音配音。",
      fix: comfyLauncherConfigured
        ? "解决办法：去「引擎与扩展 → ComfyUI」点击已绑定的常用启动器「一键启动」。"
        : "解决办法：先打开你电脑上的 ComfyUI；也可以把常用的 ComfyUI 启动器快捷方式拖进窗口方便一键代启。",
      targetTab: "engines",
    };
  })();

  const lamps: LampSpec[] = [consoleLamp, ttsLamp, comfyLamp];

  const hasActionableUpdate =
    updateBadge === "available" ||
    updateBadge === "ready" ||
    updateBadge === "downloading";

  const pillClass = checkingUpdates
    ? "text-zinc-200"
    : quickHint && !hasActionableUpdate
    ? quickHint.includes("失败")
      ? "text-rose-300"
      : "text-emerald-300"
    : updateBadge === "ready"
    ? "text-emerald-300 hover:text-emerald-200"
    : updateBadge === "downloading"
    ? "text-sky-300 hover:text-sky-200"
    : updateBadge === "available"
    ? "text-amber-300 hover:text-amber-200"
    : updateBadge === "error"
    ? "text-rose-300 hover:text-rose-200"
    : "text-zinc-500 hover:text-zinc-200";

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

  const displayText = checkingUpdates
    ? "检查更新中..."
    : quickHint && !hasActionableUpdate
    ? quickHint
    : updateStatusLabel || `v${appVersion}`;

  const handleVersionClick = () => {
    if (checkingUpdates) return;
    if (hasActionableUpdate) {
      onOpenUpdates?.();
    } else if (onQuickCheckUpdates) {
      onQuickCheckUpdates();
    } else {
      onOpenUpdates?.();
    }
  };

  const versionTitle = checkingUpdates
    ? "正在检查更新..."
    : hasActionableUpdate
    ? "发现可用更新，点击前往一键升级"
    : `当前版本 v${appVersion}（单击原地检查更新，双击打开更新设置）`;

  return (
    <footer className="h-[30px] shrink-0 px-3.5 bg-[#0D0D0F] border-t border-white/[0.06] flex items-center justify-between font-mono text-[11px] text-zinc-400 select-none relative z-30">
      <div className="flex items-center gap-4">
        {lamps.map((lamp) => (
          <div key={lamp.id} className="relative group flex items-center">
            <button
              type="button"
              onClick={() => onNavigate?.(lamp.targetTab)}
              className="inline-flex items-center gap-2 py-0.5 px-1 -mx-1 rounded hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              <span
                className={`inline-block w-3.5 h-2 -skew-x-[24deg] rounded-[2px] transition-all duration-200 ${
                  LAMP_BAR_CLASS[lamp.tone]
                } ${lamp.pulse ? "animate-pulse" : ""}`}
              />
              <span
                className={
                  lamp.tone === "green"
                    ? "text-zinc-200"
                    : lamp.tone === "amber"
                    ? "text-zinc-300"
                    : "text-zinc-400"
                }
              >
                {lamp.label}
              </span>
            </button>

            {/* 悬停大白话状态与排障卡片 */}
            <div className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-150 absolute left-0 bottom-[calc(100%+8px)] z-50 w-[280px] rounded-xl bg-[#16161A]/95 backdrop-blur-md border border-white/[0.12] shadow-2xl p-3 font-sans text-left">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`inline-block w-3 h-1.5 -skew-x-[24deg] rounded-[1.5px] shrink-0 ${
                      LAMP_BAR_CLASS[lamp.tone]
                    }`}
                  />
                  <span className="text-[12px] font-medium text-zinc-100 truncate">
                    {lamp.title}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-mono shrink-0 ${
                    LAMP_TEXT_CLASS[lamp.tone]
                  }`}
                >
                  {LAMP_BADGE_TEXT[lamp.tone]}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-300">
                {lamp.detail}
              </p>
              <p className="mt-1.5 pt-1.5 border-t border-white/[0.07] text-[11px] leading-relaxed text-zinc-400">
                {lamp.fix}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-4 text-zinc-500">
        <button
          type="button"
          onClick={handleVersionClick}
          onDoubleClick={onOpenUpdateSettings || onOpenUpdates}
          title={versionTitle}
          className={`group inline-flex items-center gap-1.5 px-1.5 py-0.5 -mr-1.5 rounded transition-colors cursor-pointer hover:bg-white/[0.04] ${pillClass}`}
        >
          {checkingUpdates ? (
            <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
          ) : quickHint && !hasActionableUpdate && !quickHint.includes("失败") ? (
            <Check className="w-3 h-3 shrink-0" />
          ) : updateBadge && updateBadge !== "error" ? (
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pillDot}`} />
          ) : (
            <RefreshCw className="w-2.5 h-2.5 shrink-0 opacity-0 group-hover:opacity-80 transition-opacity" />
          )}
          <span>{displayText}</span>
        </button>
      </div>
    </footer>
  );
};
