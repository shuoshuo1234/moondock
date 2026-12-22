import React, { useEffect, useRef } from "react";
import { motion } from "motion/react";
import {
  LogoConfig,
  describeArc,
  describeCrescentPath,
  useLogoConfig,
} from "../stores/logoStore";

export type MarkStatus =
  | "idle"
  | "loading"
  | "running"
  | "settle"
  | "drop"
  | "drop-active"
  | "docked";

interface MoonDockMarkProps {
  size?: number;
  status?: MarkStatus;
  config?: LogoConfig;
  className?: string;
}

export const MoonDockMark: React.FC<MoonDockMarkProps> = ({
  size = 24,
  status = "idle",
  config,
  className = "",
}) => {
  const globalConfig = useLogoConfig();
  const cfg = config ?? globalConfig;
  const prevStatusRef = useRef<MarkStatus>(status);
  const settledToIdle = prevStatusRef.current === "settle" && status === "idle";
  useEffect(() => {
    prevStatusRef.current = status;
  }, [status]);

  // 严格锁定几何圆心在 viewBox (24x24) 正中心 (12, 12)
  const cx = 12;
  const cy = 12;

  // 方案 5 磁吸停泊：拖入窗口微张 (+14°)，拖到标志上进一步张开 (+28°)，松手回弹锁紧
  const spanBoost =
    status === "drop-active" ? 28 : status === "drop" ? 14 : 0;
  const activeSpan = Math.min(216, cfg.dockSpan + spanBoost);
  const halfSpan = activeSpan / 2;
  const dockPath = describeArc(cx, cy, cfg.dockRadius, 180 - halfSpan, 180 + halfSpan);

  const moonCy = cy + cfg.moonOffsetY;
  const crescentPath = describeCrescentPath(cx, moonCy, cfg.moonRadius, cfg.moonCutOffset);

  // 16px 托盘/微缩尺寸光学加粗 12%
  const strokeWidth = size <= 18 ? cfg.dockStroke * 1.12 : cfg.dockStroke;

  // 月牙动效参数（方案 5 磁吸悬浮 / 落位回弹）
  const moonAnimate =
    status === "drop-active"
      ? {
          y: [-2.1, -2.9, -2.1],
          scale: 1.08,
          rotate: cfg.moonRotate,
          opacity: 1,
        }
      : status === "drop"
      ? {
          y: -1.5,
          scale: 1.03,
          rotate: cfg.moonRotate,
          opacity: 1,
        }
      : status === "docked"
      ? {
          y: [-2.2, 0.55, 0],
          scale: [1.08, 0.96, 1],
          rotate: cfg.moonRotate,
          opacity: 1,
        }
      : status === "loading"
      ? {
          y: 0,
          scale: 1,
          rotate: cfg.moonRotate,
          opacity: [1, 0.78, 1],
        }
      : {
          y: 0,
          scale: 1,
          rotate: cfg.moonRotate,
          opacity: 1,
        };

  const moonTransition =
    status === "drop-active"
      ? {
          y: { repeat: Infinity, duration: 1.4, ease: "easeInOut" as const },
          scale: { type: "spring" as const, stiffness: 360, damping: 20 },
          rotate: { type: "spring" as const, stiffness: 300, damping: 24 },
        }
      : status === "docked"
      ? {
          duration: 0.45,
          ease: [0.22, 1, 0.36, 1] as const,
        }
      : status === "loading"
      ? {
          opacity: { repeat: Infinity, duration: 1.6, ease: "easeInOut" as const },
          y: { type: "spring" as const, stiffness: 320, damping: 24 },
        }
      : {
          type: "spring" as const,
          stiffness: 340,
          damping: 22,
        };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-label="MoonDock"
    >
      {/* 外圈坞槽：方案 1 轨道巡航
          内嵌同心透明参考圆，确保 getBBox() 与 view-box 中心严格锁定在 (12, 12)，绝不偏心飞出 */}
      <motion.g
        style={{
          transformBox: "view-box",
          transformOrigin: "50% 50%",
        }}
        animate={
          status === "loading"
            ? { rotate: 360, scale: 1 }
            : status === "running"
            ? { rotate: 360, scale: 1 }
            : status === "settle"
            ? { rotate: [0, 720], scale: 1 }
            : status === "docked"
            ? { rotate: 0, scale: [1.05, 0.96, 1] }
            : status === "drop-active"
            ? { rotate: 0, scale: 1.04 }
            : { rotate: 0, scale: 1 }
        }
        transition={
          status === "loading"
            ? {
                rotate: { repeat: Infinity, duration: 1.35, ease: "linear" },
                scale: { type: "spring", stiffness: 280, damping: 24 },
              }
            : status === "running"
            ? {
                rotate: { repeat: Infinity, duration: 2.6, ease: "linear" },
                scale: { type: "spring", stiffness: 280, damping: 24 },
              }
            : status === "settle"
            ? {
                rotate: { duration: 3.2, ease: [0.12, 0.92, 0.22, 1] },
                scale: { type: "spring", stiffness: 280, damping: 24 },
              }
            : status === "docked"
            ? {
                scale: { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
                rotate: { type: "spring", stiffness: 260, damping: 24 },
              }
            : settledToIdle
            ? {
                // 720° 与 0° 视觉完全重合，直接瞬时归零，杜绝弹簧倒转两圈
                rotate: { duration: 0 },
                scale: { type: "spring", stiffness: 280, damping: 24 },
              }
            : {
                type: "spring",
                stiffness: 280,
                damping: 24,
              }
        }
      >
        {/* 24x24 同心几何锚点，锁定旋转轴心在 (12, 12) */}
        <circle
          cx={cx}
          cy={cy}
          r={11.5}
          fill="none"
          stroke="transparent"
          strokeWidth={0.01}
        />
        <motion.path
          d={dockPath}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          animate={
            status === "loading"
              ? { pathLength: [0.92, 0.58, 0.92] }
              : status === "settle"
              ? { pathLength: [0.76, 1] }
              : { pathLength: 1 }
          }
          transition={
            status === "loading"
              ? { repeat: Infinity, duration: 1.35, ease: "easeInOut" }
              : status === "settle"
              ? { duration: 2.4, ease: [0.16, 1, 0.3, 1] }
              : { type: "spring", stiffness: 300, damping: 26 }
          }
        />
      </motion.g>

      {/* 内侧圆润月牙：方案 5 磁吸停泊 */}
      <motion.g
        style={{
          transformBox: "view-box",
          transformOrigin: "50% 50%",
        }}
        animate={moonAnimate}
        transition={moonTransition}
      >
        <circle
          cx={cx}
          cy={cy}
          r={11.5}
          fill="none"
          stroke="transparent"
          strokeWidth={0.01}
        />
        <path
          d={crescentPath}
          fill="currentColor"
          stroke="currentColor"
          strokeWidth={cfg.moonRoundness}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </motion.g>
    </svg>
  );
};
