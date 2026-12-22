<#
.SYNOPSIS
  一键构建 MoonDock 轻量绿色整合包（不含语音大模型，双击 MoonDock.exe 即用）
  同时在 release/ 旁单独生成不落地的 R 级四轨单文件扩展包 ext-audio-r18.mvpack（不打入公开包）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\build-portable-bundle.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\build-portable-bundle.ps1 -IncludeMattingModel
#>
param(
  [string]$SourceRoot = "E:\C\MoonVoice",
  [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot),
  [string]$OutputDir = "",
  [string]$Version = "0.1.0",
  [ValidateSet("7z", "zip")]
  [string]$Format = "7z",
  [string]$Password = "meyou",
  [switch]$IncludeMattingModel,
  [switch]$SkipZip
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (-not $OutputDir) {
  $OutputDir = Join-Path $RepoRoot "release"
}

$exeSrc = Join-Path $RepoRoot "src-tauri\target\release\moondock.exe"
if (-not (Test-Path -LiteralPath $exeSrc)) {
  throw "未找到 Release 版 moondock.exe：$exeSrc`n请先在仓库根目录运行：npm run tauri build -- --no-bundle"
}

$sidecarSrc = Join-Path $SourceRoot "sidecar\moonvoice-sidecar.exe"
if (-not (Test-Path -LiteralPath $sidecarSrc)) {
  throw "未找到新版侧车：$sidecarSrc"
}

$runtimeSrc = Join-Path $SourceRoot "backend\runtime"
if (-not (Test-Path -LiteralPath $runtimeSrc)) {
  throw "未找到语音推理运行时目录：$runtimeSrc"
}

$bundleName = "MoonDock-Portable-v$Version"
$bundleDir = Join-Path $OutputDir $bundleName
$zipOut = Join-Path $OutputDir "$bundleName.zip"
$rPackOut = Join-Path $OutputDir "ext-audio-r18.mvpack"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  MoonDock 轻量绿色整合包构建器 ($bundleName)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  源数据目录 : $SourceRoot"
Write-Host "  输出目录   : $OutputDir"

New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
if (Test-Path -LiteralPath $bundleDir) {
  Remove-Item -LiteralPath $bundleDir -Recurse -Force
}
New-Item -ItemType Directory -Path $bundleDir -Force | Out-Null

# 1. 拷贝 MoonDock.exe 与防火墙辅助脚本
Copy-Item -LiteralPath $exeSrc -Destination (Join-Path $bundleDir "MoonDock.exe") -Force
foreach ($helper in @("_firewall.ps1", "_checkfw.ps1")) {
  $hp = Join-Path $SourceRoot $helper
  if (Test-Path -LiteralPath $hp) {
    Copy-Item -LiteralPath $hp -Destination (Join-Path $bundleDir $helper) -Force
  }
}

# 2. 拷贝 backend/runtime + 生成干净默认 server.json + 建空 models 目录（不含 .gguf 大模型）
$dstBackend = Join-Path $bundleDir "backend"
$dstRuntime = Join-Path $dstBackend "runtime"
$dstModels = Join-Path $dstBackend "models\Breeze-TTS-2-GGUF"
New-Item -ItemType Directory -Path $dstModels -Force | Out-Null
Copy-Item -LiteralPath $runtimeSrc -Destination $dstRuntime -Recurse -Force

$serverJsonSrc = Join-Path $SourceRoot "backend\server.json"
if (Test-Path -LiteralPath $serverJsonSrc) {
  $srv = Get-Content -LiteralPath $serverJsonSrc -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($srv.models -and $srv.models.Count -gt 0) {
    $srv.models[0].path = "models/Breeze-TTS-2-GGUF/breeze-tts-2-q8_0.gguf"
  }
  $srvTxt = ($srv | ConvertTo-Json -Depth 10) + "`n"
  [System.IO.File]::WriteAllText((Join-Path $dstBackend "server.json"), $srvTxt, (New-Object System.Text.UTF8Encoding($false)))
}

# 3. 拷贝 sidecar/moonvoice-sidecar.exe（仅正式 exe，不含 .bak/.prev/__pycache__）
$dstSidecar = Join-Path $bundleDir "sidecar"
New-Item -ItemType Directory -Path $dstSidecar -Force | Out-Null
Copy-Item -LiteralPath $sidecarSrc -Destination (Join-Path $dstSidecar "moonvoice-sidecar.exe") -Force

# 4. 筛选标准基础音色（仅 11 个标准目录 + 22 个标准编号音色，自动排除自定义音色）
$voiceTags = @(
  "男-儿童","男-少年","男-青年","男-中年","男-老年",
  "女-儿童","女-少年","女-青年","女-中年","女-老年",
  "中性-未定"
)
$stdVoiceRegex = '^(男童|男少|男青|男中|男老|女童|女少|女青|女中|女老|中性)\d+$'
$srcVoices = Join-Path $SourceRoot "data\voices"
$dstVoices = Join-Path $bundleDir "data\voices"
foreach ($tag in $voiceTags) {
  New-Item -ItemType Directory -Path (Join-Path $dstVoices $tag) -Force | Out-Null
}
$copiedVoices = 0
if (Test-Path -LiteralPath $srcVoices) {
  $noteFile = Join-Path $srcVoices "_说明.txt"
  if (Test-Path -LiteralPath $noteFile) {
    Copy-Item -LiteralPath $noteFile -Destination (Join-Path $dstVoices "_说明.txt") -Force
  }
  Get-ChildItem -LiteralPath $srcVoices -Recurse -File | Where-Object {
    $_.Extension -match '^\.(wav|mp3|ogg|flac|m4a|opus)$'
  } | ForEach-Object {
    $stem = [System.IO.Path]::GetFileNameWithoutExtension($_.Name)
    if ($stem -notmatch $stdVoiceRegex) { return }
    $relDir = $_.DirectoryName.Substring($srcVoices.Length).TrimStart('\')
    $targetDir = if ($relDir) { Join-Path $dstVoices $relDir } else { $dstVoices }
    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
    $siblings = Get-ChildItem -LiteralPath $_.DirectoryName -File | Where-Object {
      $_.Name.StartsWith("$stem.")
    }
    foreach ($s in $siblings) {
      Copy-Item -LiteralPath $s.FullName -Destination (Join-Path $targetDir $s.Name) -Force
    }
    $copiedVoices++
  }
}
Write-Host "  [音色] 已收录标准基础音色 : $copiedVoices 个（已排除自定义音色）" -ForegroundColor Green

# 5. 四轨音效分流：常规四轨进公开包；R 级四轨进独立单文件 ext-audio-r18.mvpack（严格保留四轨子目录）
$defaultSceneFiles = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
@(
  "乡村_傍晚.ogg","人群.mp3","公园.mp3","办公室.mp3","医院.mp3",
  "咖啡厅.mp3","商场.mp3","图书馆.mp3","夜晚.mp3","小雨.mp3",
  "市场.mp3","微风.mp3","房间.mp3","暴雪.mp3","校园.mp3",
  "森林.ogg","森林_清晨.ogg","森林_起风.ogg","沙滩_海浪.ogg",
  "海浪.mp3","溪流.mp3","瀑布.ogg","狂风.mp3","篝火.mp3",
  "虫鸣.mp3","蛙鸣.mp3","街道.mp3","酒吧.mp3","雨声.ogg",
  "雨声_室内.ogg","雷雨.mp3","餐厅.mp3","鸟鸣.mp3",
  "悬疑.mp3","火车.mp3","时钟.mp3","炒菜.mp3","飞机.mp3",
  "汽车行驶.mp3","地铁.mp3","淋浴.mp3","打字.mp3","钢琴.mp3",
  "倒水.mp3","刀剑.mp3","喝水.mp3","喝水日常.ogg","开瓶.mp3",
  "微信.mp3","房间_开门.ogg","打火机.mp3","拍照.mp3","敲门.mp3",
  "枪声.mp3","爆炸.mp3","短信.mp3","碎裂.mp3","碰杯.mp3",
  "笑声.mp3","翻书.mp3","脚步.mp3","门铃.mp3","雷声.mp3",
  "鼓掌.mp3","震动.mp3",
  "警笛.mp3","鸣笛.mp3","救护车.mp3","关门.mp3","锁门.mp3",
  "挂断.mp3","闹钟.mp3","拉链.mp3","电梯.mp3","开门.mp3",
  "刹车.mp3"
) | ForEach-Object { [void]$defaultSceneFiles.Add($_) }

$rKeywords = @(
  "抽插","打桩","口交","吮吸","手淫","指交","震动棒",
  "舔舐","深喉","体内","粘液","射精","口爆","高潮","潮吹",
  "插入","拔出","亲吻","解皮带","撕裂","吞咽","干呕",
  "衣物拉链","衣物首饰","呼吸嗅闻","心跳-"
)

function Test-IsRLevelAudio([string]$name, [string]$rel) {
  $lower = $rel.Replace('\','/').ToLowerInvariant()
  foreach ($seg in $lower.Split('/')) {
    if ($seg -in @("亲密","intimate","nsfw","r18","r-18")) { return $true }
  }
  if ($defaultSceneFiles.Contains($name)) { return $false }
  foreach ($kw in $rKeywords) {
    if ($name.Contains($kw)) { return $true }
  }
  return $false
}

$tracks = @("环境音效","环境音效01","事件音效","事件音效01")
$srcPjy = Join-Path $SourceRoot "data\pjy"
$dstPjy = Join-Path $bundleDir "data\pjy"
foreach ($t in $tracks) {
  New-Item -ItemType Directory -Path (Join-Path $dstPjy $t) -Force | Out-Null
}

$rStage = Join-Path ([System.IO.Path]::GetTempPath()) ("moondock-rpack-" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
$rStagePjy = Join-Path $rStage "assets\pjy"
$copiedBaseSfx = 0
$copiedRSfx = 0

if (Test-Path -LiteralPath $srcPjy) {
  Get-ChildItem -LiteralPath $srcPjy -Recurse -File | Where-Object {
    $_.Extension -match '^\.(wav|mp3|ogg|flac|m4a|opus|aac)$'
  } | ForEach-Object {
    $rel = $_.FullName.Substring($srcPjy.Length).TrimStart('\')
    if (Test-IsRLevelAudio $_.Name $rel) {
      $dst = Join-Path $rStagePjy $rel
      New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
      $copiedRSfx++
    } elseif ($defaultSceneFiles.Contains($_.Name)) {
      $dst = Join-Path $dstPjy $rel
      New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
      $copiedBaseSfx++
    }
  }
}
Write-Host "  [音效] 已收录基础四轨音效 : $copiedBaseSfx 个（已硬过滤 R 级音效）" -ForegroundColor Green

# 单独生成不落地单文件 ext-audio-r18.mvpack（仅保留四轨目录，不放入公开整合包）
if ($copiedRSfx -gt 0) {
  $rManifest = @{
    pack_id = "ext-audio-r18"
    name = "扩展素材包"
    author = ""
    version = "v1.0.0"
    description = ""
    category = "extension"
    visibility = "hidden"
  } | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText((Join-Path $rStage "manifest.json"), "$rManifest`n", (New-Object System.Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $rPackOut) { Remove-Item -LiteralPath $rPackOut -Force }
  [System.IO.Compression.ZipFile]::CreateFromDirectory($rStage, $rPackOut)
  Remove-Item -LiteralPath $rStage -Recurse -Force
  $rSizeMb = [math]::Round((Get-Item -LiteralPath $rPackOut).Length / 1MB, 2)
  Write-Host "  [私密] 已单独封装四轨扩展包 : $rPackOut ($copiedRSfx 个音效, $rSizeMb MB，未打入公开包)" -ForegroundColor Yellow
} elseif (Test-Path -LiteralPath $rStage) {
  Remove-Item -LiteralPath $rStage -Recurse -Force
}

# 6. 拷贝离线画风图鉴 + 建空个人目录（不带个人立绘与番组立绘）
$srcStyles = Join-Path $SourceRoot "data\styles"
if (Test-Path -LiteralPath $srcStyles) {
  Copy-Item -LiteralPath $srcStyles -Destination (Join-Path $bundleDir "data\styles") -Recurse -Force
}
if ($IncludeMattingModel) {
  $matting = Join-Path $SourceRoot "data\isnetis.onnx"
  if (Test-Path -LiteralPath $matting) {
    Copy-Item -LiteralPath $matting -Destination (Join-Path $bundleDir "data\isnetis.onnx") -Force
    Write-Host "  [可选] 已附带自动抠图模型 isnetis.onnx" -ForegroundColor Cyan
  }
}
New-Item -ItemType Directory -Path (Join-Path $bundleDir "data\portrait_library") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $bundleDir "data\portraits") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $bundleDir "data\packs") -Force | Out-Null

# 7. 写入简洁上手说明
$readmeContent = @"
MoonDock · 月坞 轻量绿色整合包 ($bundleName)
============================================================

1. 首次使用
   - 直接双击 MoonDock.exe 启动（无需安装、无需配置路径）。
   - 首次进入后在「总览」或「引擎与扩展」中一键下载语音模型（推荐 Q8_0 约 4.6 GB，内置魔搭国内免梯源与断点续传）。
   - 模型下载完成后，在「总览」点击「启动服务」即可开始使用。

2. 手机端局域网直连
   - 确保手机与电脑在同一 Wi-Fi 下，保持「运行自动放行防火墙」勾选。
   - 用手机酒馆扫描总览右侧二维码或填入局域网地址即可连接。

3. 资源包导入
   - 直接将 .mvpack 资源包或 .gguf 语音模型文件拖入 MoonDock 窗口即可自动安装。
"@
[System.IO.File]::WriteAllText((Join-Path $bundleDir "使用说明.txt"), $readmeContent, (New-Object System.Text.UTF8Encoding($false)))

# 统计目录总大小
$folderBytes = (Get-ChildItem -LiteralPath $bundleDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
Write-Host ("  [目录] 绿色整合包展开体积 : {0:N2} MB" -f ($folderBytes / 1MB)) -ForegroundColor Cyan

# 8. 打包绿色整合包（优先使用 7-Zip LZMA2 + 加密文件头防网盘风控）
if (-not $SkipZip) {
  $sevenZip = @(
    (Get-Command 7z -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source),
    "C:\Program Files\7-Zip\7z.exe",
    "C:\Program Files (x86)\7-Zip\7z.exe"
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

  if ($Format -eq "7z" -and $sevenZip) {
    $out7z = Join-Path $OutputDir "$bundleName.7z"
    if (Test-Path -LiteralPath $out7z) { Remove-Item -LiteralPath $out7z -Force }
    Write-Host "  正在使用 7-Zip (LZMA2 Ultra 极限固实压缩) 打包整合包..."
    $args7z = @("a", "-t7z", "-m0=lzma2", "-mx=9", "-md=128m", "-mfb=273", "-ms=on", "-mmt=on")
    if ($Password) {
      $args7z += @("-p$Password", "-mhe=on")
      Write-Host "  已启用密码与文件头加密 (-mhe=on)，网盘无法预览内部文件" -ForegroundColor Yellow
    }
    $args7z += @($out7z, $bundleName)
    Push-Location $OutputDir
    try {
      & $sevenZip @args7z
      if ($LASTEXITCODE -ne 0) { throw "7-Zip 压缩失败，退出码: $LASTEXITCODE" }
    } finally {
      Pop-Location
    }
    $arcInfo = Get-Item -LiteralPath $out7z
    $arcHash = (Get-FileHash -LiteralPath $out7z -Algorithm SHA256).Hash.ToLowerInvariant()
  } else {
    if (Test-Path -LiteralPath $zipOut) { Remove-Item -LiteralPath $zipOut -Force }
    Write-Host "  正在压缩公开绿色整合包 ZIP..."
    [System.IO.Compression.ZipFile]::CreateFromDirectory($bundleDir, $zipOut, [System.IO.Compression.CompressionLevel]::Optimal, $true)
    $arcInfo = Get-Item -LiteralPath $zipOut
    $arcHash = (Get-FileHash -LiteralPath $zipOut -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  Write-Host "============================================================" -ForegroundColor Green
  Write-Host ("  构建完成 : {0}" -f $arcInfo.FullName) -ForegroundColor Green
  Write-Host ("  压缩体积 : {0:N2} MB" -f ($arcInfo.Length / 1MB)) -ForegroundColor Green
  Write-Host ("  SHA-256  : {0}" -f $arcHash) -ForegroundColor Green
  Write-Host "============================================================" -ForegroundColor Green
}
