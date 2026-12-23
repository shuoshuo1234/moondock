import React, { useState } from "react";
import { cn } from "../lib/utils";

interface InfoHintProps {
  text: string;
  align?: "left" | "center" | "right";
  tone?: "default" | "warn" | "error";
  className?: string;
}

/**
 * 克制的叹号提示标识：平时低调融入标题旁，鼠标悬停或聚焦时弹出简短说明。
 */
export const InfoHint: React.FC<InfoHintProps> = ({
  text,
  align = "left",
  tone = "default",
  className,
}) => {
  const [open, setOpen] = useState(false);

  const posClass =
    align === "right"
      ? "right-0"
      : align === "center"
      ? "left-1/2 -translate-x-1/2"
      : "left-0";

  const btnToneClass =
    tone === "error"
      ? "border-rose-400/50 text-rose-300 hover:text-rose-200 hover:border-rose-400/80 bg-rose-500/10"
      : tone === "warn"
      ? "border-amber-400/45 text-amber-300 hover:text-amber-200 hover:border-amber-400/80 bg-amber-500/10"
      : "border-white/[0.14] text-zinc-500 hover:text-zinc-200 hover:border-white/[0.28]";

  return (
    <span
      className={cn("relative inline-flex items-center align-middle shrink-0", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label="说明"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className={cn(
          "w-[15px] h-[15px] rounded-full border inline-flex items-center justify-center font-mono text-[10px] leading-none transition-colors cursor-default",
          btnToneClass
        )}
      >
        !
      </button>

      {open && (
        <span
          role="tooltip"
          data-keep-dark="true"
          className={cn(
            "absolute top-full mt-1.5 z-[80] w-max max-w-[300px] px-3 py-2 rounded-lg bg-[#18181B]/95 backdrop-blur-md border border-white/[0.12] shadow-xl text-[11px] font-normal leading-relaxed text-zinc-300 pointer-events-none whitespace-pre-line text-left",
            posClass
          )}
        >
          {text}
        </span>
      )}
    </span>
  );
};
