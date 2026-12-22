import React, { useState } from "react";
import { cn } from "../lib/utils";

interface InfoHintProps {
  text: string;
  align?: "left" | "center" | "right";
  className?: string;
}

/**
 * 克制的叹号提示标识：平时低调融入标题旁，鼠标悬停或聚焦时弹出简短说明。
 */
export const InfoHint: React.FC<InfoHintProps> = ({
  text,
  align = "left",
  className,
}) => {
  const [open, setOpen] = useState(false);

  const posClass =
    align === "right"
      ? "right-0"
      : align === "center"
      ? "left-1/2 -translate-x-1/2"
      : "left-0";

  return (
    <span
      className={cn("relative inline-flex items-center align-middle", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label="说明"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="w-[15px] h-[15px] rounded-full border border-white/[0.14] text-zinc-500 hover:text-zinc-200 hover:border-white/[0.28] inline-flex items-center justify-center font-mono text-[10px] leading-none transition-colors cursor-default"
      >
        !
      </button>

      {open && (
        <span
          role="tooltip"
          data-keep-dark="true"
          className={cn(
            "absolute top-full mt-1.5 z-[80] w-max max-w-[280px] px-2.5 py-1.5 rounded-lg bg-[#18181B]/95 backdrop-blur-md border border-white/[0.12] shadow-lg text-[11px] font-normal leading-relaxed text-zinc-300 pointer-events-none whitespace-normal text-left",
            posClass
          )}
        >
          {text}
        </span>
      )}
    </span>
  );
};
