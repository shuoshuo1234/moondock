import React, { useEffect, useState } from "react";
import {
  Plus,
  Stethoscope,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Loader2,
  RefreshCw,
  Check,
  FolderSearch,
} from "lucide-react";
import { cn } from "../lib/utils";
import { MOSS_WORKFLOW_REQUIRED_NODES } from "../lib/comfyWorkflow";

interface EnginesPageProps {
  comfyUrl: string;
  onComfyUrlChange: (url: string) => void;
  comfyConnected: boolean;
  onComfyConnectedChange: (connected: boolean) => void;
  voiceRootDir: string;
  onVoiceRootDirChange: (dir: string) => void;
  onVoiceModelsUpdated?: () => void;
  onAppendLog: (
    source: "tts" | "comfy" | "unpack",
    level: "info" | "warn" | "error",
    message: string
  ) => void;
}

interface CheckItem {
  id: string;
  status: "ok" | "warn" | "error";
  text: string;
}

interface VoiceModelInfo {
  name: string;
  rel_path: string;
  full_path: string;
  size_bytes: number;
  active: boolean;
}

interface VoiceScanResult {
  root_dir: string;
  models_dir: string;
  server_json_path: string | null;
  active_model_path: string | null;
  models: VoiceModelInfo[];
  error: string | null;
}

interface RustComfyAuditResult {
  reachable: boolean;
  gpu_name: string | null;
  error: string | null;
  nodes: Array<{
    class_type: string;
    exists: boolean;
    error: string | null;
  }>;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const EnginesPage: React.FC<EnginesPageProps> = ({
  comfyUrl,
  onComfyUrlChange,
  comfyConnected,
  onComfyConnectedChange,
  voiceRootDir,
  onVoiceRootDirChange,
  onVoiceModelsUpdated,
  onAppendLog,
}) => {
  const [comfyMode, setComfyMode] = useState<"external" | "portable">("external");
  const [checking, setChecking] = useState(false);
  const [checkResults, setCheckResults] = useState<CheckItem[] | null>(null);
  const [checkNote, setCheckNote] = useState<string>("");

  const [scanningModels, setScanningModels] = useState(false);
  const [voiceScan, setVoiceScan] = useState<VoiceScanResult | null>(null);
  const [switchingModel, setSwitchingModel] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string>("");

  const runVoiceScan = async (dirToScan = voiceRootDir) => {
    const cleanDir = dirToScan.trim();
    if (!cleanDir) return;
    setScanningModels(true);
    setVoiceNotice("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<VoiceScanResult>("scan_voice_models", {
        rootDir: cleanDir,
      });
      setVoiceScan(res);
      if (res.error) {
        onAppendLog("tts", "warn", `扫描语音模型目录失败: ${res.error}`);
      } else {
        onAppendLog(
          "tts",
          "info",
          `已扫描 ${res.models_dir}，检测到 ${res.models.length} 个语音模型`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setVoiceScan({
        root_dir: cleanDir,
        models_dir: "",
        server_json_path: null,
        active_model_path: null,
        models: [],
        error: `仅在桌面端支持本地目录扫描（${msg}）`,
      });
    } finally {
      setScanningModels(false);
    }
  };

  useEffect(() => {
    void runVoiceScan(voiceRootDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectVoiceModel = async (model: VoiceModelInfo) => {
    if (model.active || switchingModel) return;
    setSwitchingModel(model.rel_path);
    setVoiceNotice("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<string>("select_voice_model", {
        rootDir: voiceRootDir,
        modelRelPath: model.rel_path,
      });
      setVoiceNotice(`已切换为 ${model.name} 并写入 server.json`);
      onAppendLog("tts", "info", `已切换语音模型为 ${model.name} (${model.rel_path})`);
      await runVoiceScan(voiceRootDir);
      onVoiceModelsUpdated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setVoiceNotice(`切换失败：${msg}`);
      onAppendLog("tts", "error", `切换语音模型失败: ${msg}`);
    } finally {
      setSwitchingModel(null);
    }
  };

  const runComfyAudit = async () => {
    const base = comfyUrl.trim().replace(/\/+$/, "");
    if (!base) return;
    setChecking(true);
    setCheckResults(null);
    setCheckNote("");

    const results: CheckItem[] = [];
    const nodeNames = MOSS_WORKFLOW_REQUIRED_NODES.map((n) => n.classType);

    // 优先通过 Tauri Rust 原生直连（彻底绕过 WebView2 CORS 跨域拦截）
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const audit = await invoke<RustComfyAuditResult>("audit_comfyui", {
        args: { origin: base, nodes: nodeNames },
      });

      if (!audit.reachable) {
        onComfyConnectedChange(false);
        const errMsg = audit.error || "连接被拒绝或超时";
        results.push({
          id: "unreachable",
          status: "error",
          text: `无法连接到 ${base}（${errMsg}）`,
        });
        setCheckNote("请确认 ComfyUI 已完全启动并监听在对应端口（常见为 8188）");
        onAppendLog("comfy", "error", `ComfyUI 体检未连通 ${base}: ${errMsg}`);
      } else {
        onComfyConnectedChange(true);
        results.push({
          id: "stats",
          status: "ok",
          text: `/system_stats 连通正常（${audit.gpu_name || "已就绪"}）`,
        });

        let missingCount = 0;
        for (const item of audit.nodes) {
          const meta = MOSS_WORKFLOW_REQUIRED_NODES.find(
            (n) => n.classType === item.class_type
          );
          const label = meta?.label || item.class_type;
          if (item.exists) {
            results.push({
              id: item.class_type,
              status: "ok",
              text: `${label} 已就绪`,
            });
          } else {
            missingCount += 1;
            results.push({
              id: item.class_type,
              status: item.error ? "warn" : "error",
              text: item.error
                ? `节点校验异常：${item.class_type}（${item.error}）`
                : `缺少工作流节点：${label}`,
            });
          }
        }

        const summary =
          missingCount === 0
            ? `MOSS-Image + SnapRef 工作流所需的全部 ${nodeNames.length} 项节点均已就绪`
            : `检测到 ${missingCount} 项节点未就绪，请检查 ComfyUI 插件安装`;
        setCheckNote(summary);
        onAppendLog(
          "comfy",
          missingCount === 0 ? "info" : "warn",
          `ComfyUI 体检完成 (${base})：${summary}`
        );
      }

      setCheckResults(results);
      setChecking(false);
      return;
    } catch {
      // 非 Tauri 环境（浏览器直接预览）降级到 fetch
    }

    try {
      const statsRes = await fetch(`${base}/system_stats`);
      if (!statsRes.ok) throw new Error(`HTTP ${statsRes.status}`);
      onComfyConnectedChange(true);
      results.push({
        id: "stats",
        status: "ok",
        text: "/system_stats 连通正常",
      });
      setCheckNote("浏览器预览模式已连通（完整节点检测请在桌面窗口运行）");
    } catch (err) {
      onComfyConnectedChange(false);
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        id: "unreachable",
        status: "error",
        text: `无法连接到 ${base}（${msg}）`,
      });
      setCheckNote("浏览器模式下受 CORS 限制，请在 MoonDock 桌面窗口内检测");
    } finally {
      setCheckResults(results);
      setChecking(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          引擎与扩展
        </h1>
      </div>

      {/* 顶部双卡 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* 语音引擎组 */}
        <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-medium text-zinc-100">语音引擎组</h2>
            <span className="font-mono text-[11px] text-zinc-500">
              {voiceScan ? `${voiceScan.models.length} 个本地模型` : "检测中"}
            </span>
          </div>

          {/* 语音引擎根目录 + 重新扫描 */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-zinc-400">
              MoonVoice / Breeze 根目录
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={voiceRootDir}
                onChange={(e) => onVoiceRootDirChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void runVoiceScan(voiceRootDir);
                }}
                placeholder="例如 E:\C\MoonVoice"
                className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
              />
              <button
                type="button"
                disabled={scanningModels}
                onClick={() => void runVoiceScan(voiceRootDir)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] text-zinc-100 transition-colors shrink-0"
              >
                {scanningModels ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                检测模型
              </button>
            </div>
          </div>

          {/* 扫描结果：可手动点选切换的语音模型列表 */}
          <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">检测到的本地语音模型（点击切换）</span>
              {voiceScan?.server_json_path && (
                <span className="font-mono text-[10px] text-emerald-400">
                  已关联 server.json
                </span>
              )}
            </div>

            {voiceScan?.error ? (
              <div className="text-[12px] text-rose-400 py-2">
                {voiceScan.error}
              </div>
            ) : !voiceScan || voiceScan.models.length === 0 ? (
              <div className="py-4 flex flex-col items-center text-center text-zinc-500 gap-1.5">
                <FolderSearch className="w-5 h-5 text-zinc-600" />
                <span className="text-[12px]">未在该目录下检测到 .gguf 等语音模型</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {voiceScan.models.map((m) => {
                  const busy = switchingModel === m.rel_path;
                  return (
                    <button
                      key={m.rel_path}
                      type="button"
                      disabled={Boolean(switchingModel)}
                      onClick={() => void handleSelectVoiceModel(m)}
                      className={cn(
                        "w-full text-left px-3 py-2.5 rounded-md border transition-colors flex items-center justify-between gap-3",
                        m.active
                          ? "bg-white/[0.09] border-white/[0.22] text-zinc-50"
                          : "bg-[#141417]/70 border-white/[0.06] text-zinc-300 hover:border-white/[0.16] hover:bg-white/[0.05]"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[12px] font-medium truncate">
                            {m.name}
                          </span>
                          {m.active && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] shrink-0">
                              <Check className="w-2.5 h-2.5" />
                              当前选用
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-500 truncate mt-0.5">
                          {m.rel_path}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-zinc-400 shrink-0">
                        {busy ? "写入中..." : formatBytes(m.size_bytes)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {voiceNotice && (
              <div className="pt-2 border-t border-white/[0.06] text-[11px] text-zinc-300">
                {voiceNotice}
              </div>
            )}
          </div>

          <button
            type="button"
            className="w-full py-2.5 rounded-lg border border-dashed border-white/[0.12] hover:border-white/[0.22] text-[12px] text-zinc-400 hover:text-zinc-200 flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            接入更多 TTS 引擎（预留扩展接口）
          </button>
        </section>

        {/* 图像引擎组 ComfyUI */}
        <section className="rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-medium text-zinc-100">
                图像引擎组（ComfyUI）
              </h2>
              <span
                className={cn(
                  "w-1.5 h-1.5 rounded-full",
                  comfyConnected ? "bg-emerald-400" : "bg-zinc-600"
                )}
              />
            </div>
            <div className="flex items-center bg-[#09090B] p-0.5 rounded-md border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setComfyMode("external")}
                className={cn(
                  "px-2.5 py-1 rounded text-[11px] transition-colors",
                  comfyMode === "external"
                    ? "bg-white/[0.1] text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-300"
                )}
              >
                连接已有
              </button>
              <button
                type="button"
                onClick={() => setComfyMode("portable")}
                className={cn(
                  "px-2.5 py-1 rounded text-[11px] transition-colors",
                  comfyMode === "portable"
                    ? "bg-white/[0.1] text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-300"
                )}
              >
                托管便携版
              </button>
            </div>
          </div>

          {comfyMode === "external" ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={comfyUrl}
                  onChange={(e) => onComfyUrlChange(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  placeholder="http://127.0.0.1:8188"
                />
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void runComfyAudit()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[12px] font-medium transition-colors shrink-0"
                >
                  {checking ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Stethoscope className="w-3.5 h-3.5" />
                  )}
                  {checking ? "体检中..." : "环境体检"}
                </button>
              </div>

              {checkResults && (
                <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3 space-y-1.5 text-[11px] font-mono">
                  {checkResults.map((item) => (
                    <div
                      key={item.id}
                      className={cn(
                        "flex items-center gap-2",
                        item.status === "ok"
                          ? "text-emerald-400"
                          : item.status === "warn"
                          ? "text-amber-400"
                          : "text-rose-400"
                      )}
                    >
                      {item.status === "ok" ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : item.status === "warn" ? (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{item.text}</span>
                    </div>
                  ))}
                  {checkNote && (
                    <div className="pt-2 mt-1 border-t border-white/[0.06] font-sans text-[11px] text-zinc-400">
                      {checkNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-lg bg-[#0D0D0F] border border-white/[0.06] p-3.5 space-y-2.5 text-[12px] text-zinc-400">
              <div>绑定本地便携版 ComfyUI 目录后，可一键跟随 MoonDock 启停。</div>
              <button
                type="button"
                className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-[12px] transition-colors"
              >
                选择便携版目录...
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
