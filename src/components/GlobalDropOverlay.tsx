import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { MoonDockMark, type MarkStatus } from "./MoonDockMark";
import type { ResolvedTheme } from "../lib/themeStore";

export type DropPhase = "none" | "window" | "target" | "docked";

interface GlobalDropOverlayProps {
  phase: DropPhase;
  fileSummary?: string;
  resolvedTheme?: ResolvedTheme;
}

export const GlobalDropOverlay: React.FC<GlobalDropOverlayProps> = ({
  phase,
  fileSummary,
  resolvedTheme = "dark",
}) => {
  const visible = phase !== "none";
  const isLight = resolvedTheme === "light";

  const markStatus: MarkStatus =
    phase === "target"
      ? "drop-active"
      : phase === "docked"
      ? "docked"
      : "drop";

  const title =
    phase === "docked"
      ? "已停泊归位"
      : phase === "target"
      ? "松手即可导入月坞"
      : "拖至中央月坞标志处释放";

  const subtitle =
    phase === "docked"
      ? fileSummary || "资源包已接收，正在校验清单"
      : phase === "target"
      ? fileSummary || "自动识别 .mvpack / .7z / .zip / 模型目录"
      : "支持 .mvpack 资源包、运行环境包与声音大模型目录";

  const borderColor =
    phase === "target"
      ? isLight
        ? "rgba(24, 24, 27, 0.45)"
        : "rgba(250, 250, 250, 0.42)"
      : phase === "docked"
      ? isLight
        ? "rgba(5, 150, 105, 0.5)"
        : "rgba(52, 211, 153, 0.45)"
      : isLight
      ? "rgba(24, 24, 27, 0.2)"
      : "rgba(255, 255, 255, 0.14)";

  const bgColor =
    phase === "target"
      ? isLight
        ? "rgba(255, 255, 255, 0.92)"
        : "rgba(255, 255, 255, 0.08)"
      : isLight
      ? "rgba(255, 255, 255, 0.78)"
      : "rgba(20, 20, 23, 0.72)";

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 bg-[#09090B]/58 backdrop-blur-md flex items-center justify-center pointer-events-none select-none"
        >
          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{
              scale: phase === "target" ? 1.05 : 1,
              opacity: 1,
            }}
            exit={{ scale: 0.94, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 24 }}
            className="flex flex-col items-center text-center px-8"
          >
            {/* 中央月坞磁吸感应区 */}
            <motion.div
              animate={{
                scale: phase === "target" ? 1.08 : phase === "docked" ? 0.97 : 1,
                borderColor,
                backgroundColor: bgColor,
              }}
              transition={{ type: "spring", stiffness: 320, damping: 24 }}
              className="w-40 h-40 rounded-full border border-dashed flex items-center justify-center shadow-2xl"
            >
              <MoonDockMark
                size={84}
                status={markStatus}
                className={
                  phase === "docked" ? "text-emerald-300" : "text-zinc-50"
                }
              />
            </motion.div>

            <h3 className="mt-6 text-[16px] font-medium tracking-tight text-zinc-50">
              {title}
            </h3>
            <p className="mt-1.5 text-[12px] text-zinc-400 font-mono max-w-md truncate">
              {subtitle}
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
