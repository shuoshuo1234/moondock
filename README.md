# MoonDock（月坞）

MoonDock 是基于 **Tauri v2 + React 19 + TypeScript + Tailwind CSS v4** 构建的本地语音与图像引擎桌面控制端，用于托管 Breeze TTS 2 推理后端、局域网侧车网关与 ComfyUI 工作流。

## 主要功能

* **双进程托管**：原生托管本地语音推理后端（`:7870`）与局域网侧车网关（`:7881`），支持健康检查、实时日志流与防火墙 TCP 7881 放行。
* **声音模型热切换**：自动扫描本地模型目录并支持运行中热切换（带二次确认与 `server.json` 更新）。
* **图坊 & 生图台**：独立的立绘管理与 MOSS-Image + SnapRef 生图工作台，支持 2 步 / 4 步工作流切换、切页常驻保活与 IndexedDB 最近 8 张临时图缓存。
* **引擎体检**：通过 Rust 原生 TCP 请求直连 ComfyUI 检测工作流所需节点，绕开 WebView 跨域限制。
* **全屏拖拽接入**：支持原生拖拽遮罩与月坞磁吸动效（资源包解包与热重载持续完善中）。

## 本地开发

```bash
npm install
npm run tauri dev
```

Windows 下也可以直接双击 `start-moondock.bat` 启动。

## 校验命令

```bash
npx tsc --noEmit
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
```
