import React, { useEffect, useState } from "react";
import {
  FolderCheck,
  FolderOpen,
  Loader2,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
} from "lucide-react";
import type { PortableRelocationInfo } from "../lib/updaterService";

interface RelocationGuardModalProps {
  info: PortableRelocationInfo | null;
  busy: boolean;
  errorText: string;
  onPickDir: () => Promise<string | null>;
  onConfirmRelocate: (targetDir: string) => void;
  onDismissFresh: () => void;
}

export const RelocationGuardModal: React.FC<RelocationGuardModalProps> = ({
  info,
  busy,
  errorText,
  onPickDir,
  onConfirmRelocate,
  onDismissFresh,
}) => {
  const [selectedDir, setSelectedDir] = useState("");

  useEffect(() => {
    if (info?.suggested_target_dir) {
      setSelectedDir(info.suggested_target_dir);
    }
  }, [info]);

  if (!info || !info.should_prompt) return null;

  const handleBrowse = async () => {
    const picked = await onPickDir();
    if (picked) {
      setSelectedDir(picked);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-[460px] rounded-2xl bg-[#131316]/95 border border-white/[0.11] shadow-2xl p-6 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 border border-emerald-400/20 flex items-center justify-center">
            <FolderCheck className="w-5 h-5 text-emerald-300" />
          </div>
          <h2 className="text-[16px] font-semibold tracking-tight text-zinc-50">
            检测到电脑中已有月坞目录
          </h2>
          <p className="text-[12px] text-zinc-400 leading-relaxed">
            你当前是从独立位置启动的新版 MoonDock.exe。直接升级已有目录可保留全部模型、音色与立绘，无需手动复制覆盖。
          </p>
        </div>

        {/* 目标目录卡片 */}
        <div className="rounded-xl bg-[#0B0B0E] border border-white/[0.08] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500">将升级至已有月坞目录</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBrowse()}
              className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3 h-3" />
              更换目录
            </button>
          </div>

          {info.candidates.length > 1 ? (
            <select
              value={selectedDir}
              disabled={busy}
              onChange={(e) => setSelectedDir(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#141418] border border-white/[0.08] font-mono text-[11.5px] text-zinc-100 focus:outline-none focus:border-white/25"
            >
              {info.candidates.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              {selectedDir && !info.candidates.includes(selectedDir) && (
                <option value={selectedDir}>{selectedDir}</option>
              )}
            </select>
          ) : (
            <div className="px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.06] font-mono text-[11.5px] text-zinc-200 break-all">
              {selectedDir || info.suggested_target_dir}
            </div>
          )}

          <div className="text-[11px] text-zinc-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
            <span>自动关闭旧版托盘、仅替换主程序并重启，绝不动个人数据</span>
          </div>
        </div>

        {errorText && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11.5px] text-rose-300 flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{errorText}</span>
          </div>
        )}

        <div className="flex flex-col items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy || !selectedDir.trim()}
            onClick={() => onConfirmRelocate(selectedDir.trim())}
            className="w-full h-10 rounded-xl bg-zinc-50 hover:bg-zinc-200 text-zinc-950 font-medium text-[13px] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>正在自动覆盖并重启...</span>
              </>
            ) : (
              <>
                <span>一键升级已有月坞（推荐）</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          {!busy && (
            <button
              type="button"
              onClick={onDismissFresh}
              className="text-[11.5px] text-zinc-500 hover:text-zinc-300 transition-colors py-1 px-3 cursor-pointer"
            >
              留在此处全新使用
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
