import React, { useEffect, useState } from "react";
import {
  X,
  CheckCircle2,
  Download,
  Square,
  Copy,
  ArrowRight,
  ShieldCheck,
  Loader2,
  Play,
  Rocket,
} from "lucide-react";
import type { NavTab } from "./Sidebar";
import type { ToastTone } from "./ToastViewport";
import {
  formatSpeed,
  isModelDownloadActive,
  type ModelDownloadProgress,
} from "../lib/modelDownloader";
import {
  isEnvBootstrapActive,
  type EnvBootstrapProgress,
} from "../lib/bootstrapService";
import {
  DEFAULT_IMAGE_MODELS,
  cancelImageModelDownload,
  isImageModelDownloadActive,
  loadModelPathOverrides,
  scanComfyModels,
  startImageModelDownload,
  type ImageModelCatalogItem,
  type ImageModelDownloadProgress,
  type ScanComfyModelsResult,
} from "../lib/imageModelsCatalog";
import { formatMirrorUrl } from "../lib/recommendationsService";

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
  engineReady: boolean;
  voiceModelsCount: number;
  comfyConnected: boolean;
  comfyRootDir: string;
  onComfyRootDirChange: (dir: string) => void;
  comfyLauncherPath?: string;
  launchingComfy?: boolean;
  onPickComfyLauncher?: () => void;
  onLaunchComfy?: () => void;
  firewallAllowed: boolean;
  lanUrl: string;
  mirrorPrefix?: string;
  proxyUrl?: string;
  envBootstrapProgress: EnvBootstrapProgress | null;
  onStartEnvBootstrap: () => void;
  onCancelEnvBootstrap: () => void;
  modelDownloadProgress: ModelDownloadProgress | null;
  onQuickDownloadVoiceModel: () => void;
  onCancelVoiceModelDownload: () => void;
  imageModelDownloadProgress: ImageModelDownloadProgress | null;
  onAllowFirewall: () => Promise<string>;
  onNavigate: (tab: NavTab) => void;
  onToast: (tone: ToastTone, text: string) => void;
}

const MOONVOICE_PLUGIN_URL = "https://github.com/shuoshuo1234/st-moonvoice-tts";

export const GuideModal: React.FC<GuideModalProps> = ({
  open,
  onClose,
  engineReady,
  voiceModelsCount,
  comfyConnected,
  comfyRootDir,
  onComfyRootDirChange: _onComfyRootDirChange,
  comfyLauncherPath = "",
  launchingComfy = false,
  onPickComfyLauncher,
  onLaunchComfy,
  firewallAllowed,
  lanUrl,
  mirrorPrefix = "https://gh-proxy.com/",
  proxyUrl,
  envBootstrapProgress,
  onStartEnvBootstrap,
  onCancelEnvBootstrap,
  modelDownloadProgress,
  onQuickDownloadVoiceModel,
  onCancelVoiceModelDownload,
  imageModelDownloadProgress,
  onAllowFirewall,
  onNavigate,
  onToast,
}) => {
  const [mossScan, setMossScan] = useState<ScanComfyModelsResult | null>(null);
  const [fwBusy, setFwBusy] = useState(false);

  const mossRequired = DEFAULT_IMAGE_MODELS.filter((m) => m.requiredForDefault);
  const envBooting = isEnvBootstrapActive(envBootstrapProgress);
  const voiceDl = isModelDownloadActive(modelDownloadProgress);
  const imgDl = isImageModelDownloadActive(imageModelDownloadProgress);

  useEffect(() => {
    if (!open || !comfyRootDir.trim()) {
      setMossScan(null);
      return;
    }
    let cancelled = false;
    void scanComfyModels(comfyRootDir, mossRequired, loadModelPathOverrides())
      .then((res) => {
        if (!cancelled) setMossScan(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, comfyRootDir, imageModelDownloadProgress?.status]);

  if (!open) return null;

  const mossInstalledCount =
    mossScan?.statuses.filter((s) => s.installed).length ?? 0;
  const mossMissingList: ImageModelCatalogItem[] = mossRequired.filter(
    (m) => !mossScan?.statuses.find((s) => s.id === m.id && s.installed)
  );

  const step1Done = engineReady && voiceModelsCount > 0;
  const step3Done = comfyConnected && mossInstalledCount === mossRequired.length;
  const step4Done = firewallAllowed;

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast("success", `已复制${label}`);
    } catch {
      onToast("error", "复制失败");
    }
  };

  const handleDownloadMossModel = async (model: ImageModelCatalogItem) => {
    if (imgDl) return;
    if (!comfyRootDir.trim()) {
      onToast("info", "请先绑定本地 ComfyUI 目录");
      return;
    }
    try {
      await startImageModelDownload({
        comfyRoot: comfyRootDir,
        model,
        sourcePreference: "auto",
        proxyUrl: proxyUrl || null,
      });
      onToast("success", `「${model.name}」下载完成`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(msg.includes("暂停") || msg.includes("取消") ? "info" : "error", msg);
    }
  };

  const handleFirewall = async () => {
    if (fwBusy) return;
    setFwBusy(true);
    try {
      const msg = await onAllowFirewall();
      onToast("success", msg);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setFwBusy(false);
    }
  };

  const goTab = (tab: NavTab) => {
    onNavigate(tab);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[700px] max-h-[85vh] rounded-xl bg-[#141417] border border-white/[0.1] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-medium text-zinc-100">
            新手引导与帮助
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3.5">
          {/* 步骤 1：语音引擎与声音模型 */}
          <section className="rounded-xl bg-[#0D0D0F] border border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-white/[0.08] font-mono text-[11px] text-zinc-200 flex items-center justify-center">
                  1
                </span>
                <h3 className="text-[13px] font-medium text-zinc-100">
                  准备语音引擎与声音模型
                </h3>
              </div>
              {step1Done ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  已就绪
                </span>
              ) : (
                <span className="text-[11px] text-amber-300">待完成</span>
              )}
            </div>

            <div className="text-[12px] text-zinc-400 leading-relaxed space-y-1">
              <p>
                · <strong className="text-zinc-200">难点提示</strong>：绿色整合包不含 4.6 GB 语音大模型，首次打开需下载；8 GB 显存选 Q8_0，12 GB 以上可选 BF16，国内默认走魔搭免梯且支持断点续传。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!engineReady && (
                envBooting ? (
                  <button
                    type="button"
                    onClick={onCancelEnvBootstrap}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.08] text-[12px] text-zinc-200"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    暂停补全 ({Math.round(envBootstrapProgress?.percent ?? 0)}%)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStartEnvBootstrap}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    一键补全基础环境
                  </button>
                )
              )}

              {voiceModelsCount === 0 && (
                voiceDl ? (
                  <button
                    type="button"
                    onClick={onCancelVoiceModelDownload}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.08] text-[12px] text-zinc-200"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    暂停模型下载 ({Math.round(modelDownloadProgress?.percent ?? 0)}% ·{" "}
                    {formatSpeed(modelDownloadProgress?.speed_bps ?? 0)})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onQuickDownloadVoiceModel}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    一键下载声音模型 (Q8_0)
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => goTab("engines")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300"
              >
                前往引擎页
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </section>

          {/* 步骤 2：安装酒馆与月声插件 */}
          <section className="rounded-xl bg-[#0D0D0F] border border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-white/[0.08] font-mono text-[11px] text-zinc-200 flex items-center justify-center">
                2
              </span>
              <h3 className="text-[13px] font-medium text-zinc-100">
                在酒馆中安装月声插件（PC / 手机通用）
              </h3>
            </div>

            <div className="text-[12px] text-zinc-400 leading-relaxed">
              · <strong className="text-zinc-200">难点提示</strong>：国内在酒馆「扩展 → 安装扩展」直接填 GitHub 容易超时，点下方复制国内加速地址粘贴即可安装；更多美化与记忆插件见左侧「推荐」页。
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(
                    formatMirrorUrl(MOONVOICE_PLUGIN_URL, mirrorPrefix),
                    "月声插件加速地址"
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 text-[12px] font-medium"
              >
                <Copy className="w-3.5 h-3.5" />
                复制月声插件加速地址
              </button>
              <button
                type="button"
                onClick={() => goTab("recommendations")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300"
              >
                查看推荐插件
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </section>

          {/* 步骤 3：ComfyUI 与 Moss 模型（可选） */}
          <section className="rounded-xl bg-[#0D0D0F] border border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-white/[0.08] font-mono text-[11px] text-zinc-200 flex items-center justify-center">
                  3
                </span>
                <h3 className="text-[13px] font-medium text-zinc-100">
                  配置画图引擎 ComfyUI 与 Moss 模型（可选）
                </h3>
              </div>
              {step3Done ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  已就绪
                </span>
              ) : (
                <span className="text-[11px] text-zinc-500">
                  只玩语音可跳过
                </span>
              )}
            </div>

            <div className="text-[12px] text-zinc-400 leading-relaxed">
              · <strong className="text-zinc-200">使用提示</strong>：
              {comfyConnected
                ? "ComfyUI 已连接并自动识别本机目录；如缺少 Moss 模型或角色参考插件，可直接前往补齐。"
                : "连接本地 ComfyUI 后会自动识别目录与节点；你也可以绑定常用的 ComfyUI 启动器快捷方式（支持直接拖入窗口），由月坞代为一键启动。"}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!comfyConnected && comfyLauncherPath && onLaunchComfy && (
                <button
                  type="button"
                  disabled={launchingComfy}
                  onClick={onLaunchComfy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[12px] font-medium"
                >
                  {launchingComfy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  启动 ComfyUI
                </button>
              )}
              {!comfyConnected && !comfyLauncherPath && onPickComfyLauncher && (
                <button
                  type="button"
                  onClick={onPickComfyLauncher}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-zinc-200"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  绑定常用启动器快捷方式
                </button>
              )}
              <button
                type="button"
                onClick={() => goTab("engines")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] text-zinc-300"
              >
                ComfyUI 整合包与体检
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {comfyRootDir.trim() && mossMissingList.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] text-zinc-400">
                  Moss 工作流待补齐模型（{mossInstalledCount}/{mossRequired.length}，可直接点击下载）：
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {mossMissingList.map((m) => {
                    const isThisDl =
                      imgDl && imageModelDownloadProgress?.model_id === m.id;
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#141417] border border-white/[0.06] text-[11px]"
                      >
                        <span className="text-zinc-200 truncate">{m.name}</span>
                        {isThisDl ? (
                          <button
                            type="button"
                            onClick={() => void cancelImageModelDownload()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.08] text-zinc-200 shrink-0"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            {Math.round(imageModelDownloadProgress?.percent ?? 0)}%
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={imgDl}
                            onClick={() => void handleDownloadMossModel(m)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 font-medium shrink-0"
                          >
                            <Download className="w-3 h-3" />
                            下载
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 步骤 4：手机端局域网直连 */}
          <section className="rounded-xl bg-[#0D0D0F] border border-white/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-white/[0.08] font-mono text-[11px] text-zinc-200 flex items-center justify-center">
                  4
                </span>
                <h3 className="text-[13px] font-medium text-zinc-100">
                  手机 / 平板局域网直连
                </h3>
              </div>
              {step4Done ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  防火墙已放行
                </span>
              ) : (
                <span className="text-[11px] text-amber-300">待放行 7881</span>
              )}
            </div>

            <div className="text-[12px] text-zinc-400 leading-relaxed">
              · <strong className="text-zinc-200">难点提示</strong>：手机连不上最常见原因是 Windows 防火墙拦了 7881 端口，或手机与电脑不在同一 Wi-Fi；在总览启动服务后扫码或填入地址即可。
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyText(lanUrl, "局域网连接地址")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-zinc-200"
              >
                <Copy className="w-3.5 h-3.5" />
                复制局域网地址 ({lanUrl})
              </button>
              {!firewallAllowed && (
                <button
                  type="button"
                  disabled={fwBusy}
                  onClick={() => void handleFirewall()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-50 text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 text-[12px] font-medium"
                >
                  {fwBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  立即放行防火墙
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
