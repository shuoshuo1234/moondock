import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { cn } from "../lib/utils";

export type ToastTone = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  tone: ToastTone;
  text: string;
  durationMs?: number;
}

interface ToastCardProps {
  item: ToastItem;
  onDismiss: (id: number) => void;
}

const ToastCard: React.FC<ToastCardProps> = ({ item, onDismiss }) => {
  const [hovered, setHovered] = useState(false);
  const remainingRef = useRef<number>(item.durationMs ?? 4200);
  const startedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    if (hovered) return;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(item.id);
    }, Math.max(250, remainingRef.current));

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [hovered, item.id, onDismiss]);

  const icon =
    item.tone === "success" ? (
      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
    ) : item.tone === "error" ? (
      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
    ) : (
      <Info className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
    );

  const borderClass =
    item.tone === "success"
      ? "border-emerald-500/25"
      : item.tone === "error"
      ? "border-rose-500/30"
      : "border-white/[0.12]";

  return (
    <div
      data-keep-dark="true"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        "pointer-events-auto w-[340px] max-w-[calc(100vw-32px)] rounded-xl bg-[#141417]/92 backdrop-blur-md border shadow-2xl px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-zinc-100 transition-all",
        borderClass
      )}
    >
      {icon}
      <div className="flex-1 min-w-0 leading-relaxed break-all">{item.text}</div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="关闭提示"
        className="p-0.5 rounded text-zinc-500 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

export const ToastViewport: React.FC<ToastViewportProps> = ({
  toasts,
  onDismiss,
}) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-10 right-4 z-[70] flex flex-col gap-2 pointer-events-none">
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
};
