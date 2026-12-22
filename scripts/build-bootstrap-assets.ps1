<#
.SYNOPSIS
  从已构建的便携整合包目录生成「单 EXE 自动补全基础环境」所需的 4 个 GitHub Release 资产：
    - moondock-runtime.zip
    - moondock-sidecar.zip
    - moondock-base-assets.zip
    - bootstrap-manifest.json

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\build-bootstrap-assets.ps1 -Tag v0.1.0
#>
param(
  [string]$PortableDir = "",
  [string]$OutDir = "",
  [string]$Repo = "shuoshuo1234/moondock",
  [string]$Tag = "v0.1.0"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not $PortableDir) {
  $verNum = $Tag.TrimStart('v', 'V')
  $PortableDir = Join-Path $repoRoot "release\MoonDock-Portable-v$verNum"
}
if (-not $OutDir) {
  $OutDir = Join-Path $repoRoot "release\bootstrap"
}
if (-not (Test-Path -LiteralPath $PortableDir)) {
  throw "未找到便携整合包目录：$PortableDir`n请先运行 scripts\build-portable-bundle.ps1"
}

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

function New-ComponentZip([string]$srcDir, [string]$zipName, [string[]]$excludeDirs) {
  $zipPath = Join-Path $OutDir $zipName
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  $stage = Join-Path ([System.IO.Path]::GetTempPath()) ("md-boot-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
  New-Item -ItemType Directory -Path $stage -Force | Out-Null
  try {
    Get-ChildItem -LiteralPath $srcDir | ForEach-Object {
      if ($excludeDirs -contains $_.Name) { return }
      Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stage $_.Name) -Recurse -Force
    }
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
  } finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
  }
  $info = Get-Item -LiteralPath $zipPath
  $sha = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  return @{
    path = $zipPath
    name = $zipName
    size = [int64]$info.Length
    sha256 = $sha
    url = "https://github.com/$Repo/releases/download/$Tag/$zipName"
  }
}

Write-Host "正在生成单 EXE 自动补全基础环境资产 ($Tag)..." -ForegroundColor Cyan

$rt = New-ComponentZip (Join-Path $PortableDir "backend") "moondock-runtime.zip" @("models")
$sc = New-ComponentZip (Join-Path $PortableDir "sidecar") "moondock-sidecar.zip" @("__pycache__")
$ba = New-ComponentZip (Join-Path $PortableDir "data") "moondock-base-assets.zip" @("packs", "portrait_library", "portraits")

$manifest = [ordered]@{
  schema_version = 1
  version = $Tag
  components = @(
    [ordered]@{
      id = "runtime"
      label = "语音推理引擎 (CUDA Runtime)"
      url = $rt.url
      size = $rt.size
      sha256 = $rt.sha256
      target_dir = "backend"
      check_file = "backend/runtime/audiocpp_server.exe"
    },
    [ordered]@{
      id = "sidecar"
      label = "侧车网关 (Sidecar)"
      url = $sc.url
      size = $sc.size
      sha256 = $sc.sha256
      target_dir = "sidecar"
      check_file = "sidecar/moonvoice-sidecar.exe"
    },
    [ordered]@{
      id = "base-assets"
      label = "基础音色与四轨音效包"
      url = $ba.url
      size = $ba.size
      sha256 = $ba.sha256
      target_dir = "data"
      check_file = "data/voices"
    }
  )
}

$mfPath = Join-Path $OutDir "bootstrap-manifest.json"
$mfTxt = ($manifest | ConvertTo-Json -Depth 6) + "`n"
[System.IO.File]::WriteAllText($mfPath, $mfTxt, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "============================================================" -ForegroundColor Green
Write-Host ("  moondock-runtime.zip     : {0:N2} MB" -f ($rt.size / 1MB)) -ForegroundColor Green
Write-Host ("  moondock-sidecar.zip     : {0:N2} MB" -f ($sc.size / 1MB)) -ForegroundColor Green
Write-Host ("  moondock-base-assets.zip : {0:N2} MB" -f ($ba.size / 1MB)) -ForegroundColor Green
Write-Host ("  bootstrap-manifest.json  : {0}" -f $mfPath) -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
