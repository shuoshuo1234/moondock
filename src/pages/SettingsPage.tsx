import React, { useState } from "react";
import { cn } from "../lib/utils";

type SettingsSection = "general" | "network" | "mirrors";

export const SettingsPage: React.FC = () => {
  const [section, setSection] = useState<SettingsSection>("general");
  const [autoStart, setAutoStart] = useState(false);
  const [closeToTray, setCloseToTray] = useState(true);
  const [dataDir, setDataDir] = useState("D:\\MoonDockData");
  const [port, setPort] = useState("7881");
  const [lanEnabled, setLanEnabled] = useState(true);
  const [mirror, setMirror] = useState("modelscope");

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-50">
          设置
        </h1>
      </div>

      {/* 30% 左侧锚点 + 70% 右侧表单 */}
      <div className="grid grid-cols-12 gap-5">
        <div className="col-span-12 md:col-span-4 space-y-1">
          {(
            [
              ["general", "基础与存储迁移"],
              ["network", "网络与防火墙"],
              ["mirrors", "下载与镜像源"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={cn(
                "w-full text-left px-3 py-2 rounded-md text-[13px] transition-colors",
                section === id
                  ? "bg-white/[0.08] text-zinc-50 font-medium"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="col-span-12 md:col-span-8 rounded-xl bg-[#141417] border border-white/[0.07] p-5 space-y-5">
          {section === "general" && (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    开机自动启动
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    登录 Windows 后静默在系统托盘拉起 MoonDock
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoStart}
                  onChange={(e) => setAutoStart(e.target.checked)}
                  className="w-4 h-4 accent-zinc-100"
                />
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    关闭按钮最小化到托盘
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    防止误点关闭中断手机酒馆的语音播放
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={closeToTray}
                  onChange={(e) => setCloseToTray(e.target.checked)}
                  className="w-4 h-4 accent-zinc-100"
                />
              </div>

              <div className="pt-4 border-t border-white/[0.06] space-y-2">
                <div className="text-[13px] font-medium text-zinc-100">
                  数据存储根目录（模型与资源包）
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={dataDir}
                    onChange={(e) => setDataDir(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                  />
                  <button
                    type="button"
                    className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] text-[12px] text-zinc-200 transition-colors"
                  >
                    迁移目录
                  </button>
                </div>
              </div>
            </>
          )}

          {section === "network" && (
            <>
              <div className="space-y-2">
                <div className="text-[13px] font-medium text-zinc-100">
                  TTS 侧车监听端口
                </div>
                <input
                  type="text"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-36 px-3 py-1.5 rounded-md bg-[#09090B] border border-white/[0.08] font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
                />
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    允许局域网设备访问
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    绑定 0.0.0.0，供同一 Wi-Fi 下的手机和平板连接
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lanEnabled}
                  onChange={(e) => setLanEnabled(e.target.checked)}
                  className="w-4 h-4 accent-zinc-100"
                />
              </div>
            </>
          )}

          {section === "mirrors" && (
            <div className="space-y-3">
              <div className="text-[13px] font-medium text-zinc-100">
                大模型下载镜像源
              </div>
              <select
                value={mirror}
                onChange={(e) => setMirror(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-[#09090B] border border-white/[0.08] text-[12px] text-zinc-200 focus:outline-none focus:border-white/25"
              >
                <option value="modelscope">魔搭 ModelScope（国内直连推荐）</option>
                <option value="hf-mirror">HF-Mirror 镜像站</option>
                <option value="huggingface">HuggingFace 官方源</option>
              </select>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
