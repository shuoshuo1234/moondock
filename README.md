<div align="center">
  <img src="./public/moondock-icon.svg" alt="MoonDock Logo" width="108" height="108" />
  <h1>MoonDock（月坞）</h1>
  <p><strong>轻量、极简的本地 AI 语音与图像引擎桌面控制端</strong></p>
  <p>
    <a href="https://github.com/shuoshuo1234/moondock/releases/latest">
      <img src="https://img.shields.io/github/v/release/shuoshuo1234/moondock?style=flat-square&color=18181b&label=Release" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20x64-18181b?style=flat-square" alt="Windows" />
    <img src="https://img.shields.io/badge/Tauri-v2-18181b?style=flat-square" alt="Tauri v2" />
    <a href="https://github.com/shuoshuo1234/moondock/issues">
      <img src="https://img.shields.io/github/issues/shuoshuo1234/moondock?style=flat-square&color=18181b&label=Issues" alt="Issues" />
    </a>
  </p>
</div>

---

**MoonDock（月坞）** 是基于 **Tauri v2 + React + TypeScript** 构建的桌面控制中心，专为 **SillyTavern（酒馆）** 与 **月声插件（[st-moonvoice-tts](https://github.com/shuoshuo1234/st-moonvoice-tts)）** 打造，一站式托管本地 **Breeze TTS 2** 语音推理、局域网侧车网关、四轨场景音效与 **ComfyUI** 图像生成工作流。

## 核心特性

* **单文件启动 & 自动补全**：下载单个 `MoonDock.exe` 即可运行，首次启动自动检测缺失组件并走国内加速镜像按需补全基础环境，后续支持在软件内直接检测更新与无损增量升级（自动保护用户自定义音色、立绘与模型数据）。
* **双进程托管 & 手机局域网直连**：一键启停语音推理后端（`:7870`）与侧车网关（`:7881`），内置二维码扫码连接、Windows 防火墙端口一键放行与实时运行日志流。
* **声坊 & 四轨音效**：管理多角色语音音色与环境/交互四轨音效，支持 `.mvpack` 资源包拖拽导入与热插拔开关，侧车与酒馆插件提示词实时同步。
* **图坊 & MOSS 生图台**：独立角色立绘库与生图工作台，内置 **MOSS-Image + SnapRef** 2 步极速 / 4 步精绘工作流，支持切页保活与本地缓存。
* **引擎与扩展中心**：
  * **ComfyUI 体检**：原生探测服务连通性与工作流必备节点，附精简整合包与 B 站 UP 主自制整合包入口。
  * **语音与图像模型库**：内置 Breeze TTS 2 四档量化模型、Moss 6 件套及四大图像派系库（Moss / SDXL / Anime / 辉煌），支持多源免梯断点续传、秒暂停与手动指定本机已有模型路径。
  * **在线搜模**：直接检索 **魔搭 ModelScope**、**Civitai** 与 **Civitai Red**，一键下载到对应 `ComfyUI/models/` 目录。
* **生态推荐 & 新手引导**：内置酒馆插件推荐页（支持国内加速地址一键复制与仓库热同步）及顶部可视化新手引导。
* **应用内反馈**：在软件左侧「支持与反馈」中可直接提交 Bug 反馈与功能建议，自动附带脱敏环境诊断信息并同步回复状态。

## 快速开始

1. 前往 [**Releases 最新版本**](https://github.com/shuoshuo1234/moondock/releases/latest) 下载单文件 **`MoonDock.exe`**，放到一个独立空文件夹中双击运行。
2. 首次启动在「总览」页点击 **「一键补全基础环境」**，按需下载语音模型（推荐 `Q8_0`）即可启动服务。
3. 如需接入酒馆，可在软件左侧 **「推荐」** 页一键复制 **月声 MoonVoice 插件** 国内加速地址安装。
4. 后续版本更新直接在软件 **「设置 → 更新与加速」** 中检测并升级。

## 反馈与建议

* **软件内提交（推荐）**：打开 MoonDock 左侧 **「支持与反馈」**，即可直接登录提交 Bug 或功能建议。
* **网页提交**：前往 [**Issues 页面**](https://github.com/shuoshuo1234/moondock/issues/new/choose) 选择对应模板反馈。

## 本地开发

```bash
npm install
npm run tauri dev
```

Windows 下也可直接双击根目录 `start-moondock.bat` 启动实时预览。

---

## 致谢与采用的开源项目 / 插件

MoonDock（月坞）与配套生态离不开以下优秀开源项目与社区作者的贡献，在此致以诚挚感谢（各项代码、模型与插件的版权及著作权均归原作者所有）：

| 项目 / 插件 | 作者 / 团队 | 用途说明 | 原址链接 |
|---|---|---|---|
| **SnapRef-Moss-PRE1** | 0ppxnhximxr | MOSS-Image 单/多图角色一致性参考 ComfyUI 节点（MoonDock 为国内免梯一键安装封装其节点文件，未修改原作者归属与许可） | https://huggingface.co/0ppxnhximxr/SnapRef-Moss-PRE1 |
| **ComfyUI** | comfyanonymous | 底层节点式 AI 图像生成引擎 | https://github.com/comfyanonymous/ComfyUI |
| **ComfyUI-Manager** | ltdrdata | ComfyUI 节点与依赖管理扩展 | https://github.com/ltdrdata/ComfyUI-Manager |
| **SillyTavern** | SillyTavern Team | 酒馆前端主程序 | https://github.com/SillyTavern/SillyTavern |
| **ST-indexTTS2-X-Player** | Thirteen-Moons | 月声酒馆插件（`st-moonvoice-tts`）的上游衍生基础（AGPL-3.0） | https://github.com/Thirteen-Moons |
| **时光记忆 Horae** | SenriYuki | 推荐的酒馆时间线与角色档案记忆插件（支持与月声自动配音联动） | https://github.com/SenriYuki/SillyTavern-Horae |
| **MoonlitEchoes Theme** | RivelleDays | 推荐的酒馆界面美化主题 | https://github.com/RivelleDays/SillyTavern-MoonlitEchoesTheme |
| **Tauri / React / Tailwind CSS** | Tauri & 开源社区 | MoonDock 桌面客户端核心框架 | https://github.com/tauri-apps/tauri |
