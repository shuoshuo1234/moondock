param(
  [string]$MsRepo = "shuoshuo/moondock-releases",
  [string]$ShellVersion = "0.1.9",
  [string]$SidecarVersion = "0.1.8",
  [string]$LocalMirrorDir = "C:\Users\shuo\.cache\moondock-modelscope-repo",
  [switch]$IncludeBootstrap
)

$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot

$token = $env:MODELSCOPE_TOKEN
if (-not $token) {
  $tokFile = Join-Path $env:USERPROFILE ".moondock-modelscope-token"
  if (Test-Path -LiteralPath $tokFile) {
    $token = (Get-Content -LiteralPath $tokFile -Raw -Encoding UTF8).Trim()
  }
}
if (-not $token) {
  throw "ModelScope token not found. Set MODELSCOPE_TOKEN or save to $env:USERPROFILE\.moondock-modelscope-token"
}

foreach ($v in @("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")) {
  [Environment]::SetEnvironmentVariable($v, "", "Process")
}
$env:GIT_TERMINAL_PROMPT = "0"

$proto = "https://"
$msHost = "www.modelscope.cn"
$remoteUrl = $proto + "oauth2:" + $token + "@" + $msHost + "/" + $MsRepo + ".git"
$cleanUrl = $proto + $msHost + "/" + $MsRepo + ".git"

Write-Output "=== STEP 1: PREPARE LOCAL MIRROR ($MsRepo) ==="
if (-not (Test-Path -LiteralPath (Join-Path $LocalMirrorDir ".git"))) {
  $parent = Split-Path -Parent $LocalMirrorDir
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  if (Test-Path -LiteralPath $LocalMirrorDir) {
    Remove-Item -LiteralPath $LocalMirrorDir -Recurse -Force
  }
  $env:GIT_LFS_SKIP_SMUDGE = "1"
  git clone $remoteUrl $LocalMirrorDir
  if ($LASTEXITCODE -ne 0) { throw "git clone failed" }
}

Set-Location $LocalMirrorDir
git remote set-url origin $remoteUrl
git lfs install --local | Out-Null
git lfs track "*.exe" "*.zip" "*.7z" "*.mvpack" "*.gguf" "*.onnx" | Out-Null

$readmePath = Join-Path $LocalMirrorDir "README.md"
$readmeText = @(
  "# MoonDock Releases (ModelScope Domestic Mirror)",
  "",
  "Domestic high-speed mirror for MoonDock incremental updates and bootstrap assets.",
  "",
  "- releases/vX.Y.Z/MoonDock.exe",
  "- releases/vX.Y.Z/moonvoice-sidecar.exe",
  "- bootstrap/moondock-runtime.zip",
  "- bootstrap/moondock-sidecar.zip",
  "- bootstrap/moondock-base-assets.zip"
) -join "`n"
[System.IO.File]::WriteAllText($readmePath, $readmeText + "`n", (New-Object System.Text.UTF8Encoding($false)))

Write-Output "=== STEP 2: COPY RELEASE ARTIFACTS ==="
$shellSrc = Join-Path $repoRoot "release\v$ShellVersion\MoonDock.exe"
if (-not (Test-Path -LiteralPath $shellSrc)) {
  $shellSrc = Join-Path $repoRoot "src-tauri\target\release\moondock.exe"
}
if (-not (Test-Path -LiteralPath $shellSrc)) {
  throw "MoonDock.exe not found for v$ShellVersion"
}
$shellDstDir = Join-Path $LocalMirrorDir "releases\v$ShellVersion"
New-Item -ItemType Directory -Path $shellDstDir -Force | Out-Null
Copy-Item -LiteralPath $shellSrc -Destination (Join-Path $shellDstDir "MoonDock.exe") -Force
Write-Output ("  [OK] releases/v$ShellVersion/MoonDock.exe (" + [math]::Round((Get-Item $shellSrc).Length / 1MB, 2) + " MB)")

$sidecarSrc = Join-Path $repoRoot "release\v$SidecarVersion\moonvoice-sidecar.exe"
if (Test-Path -LiteralPath $sidecarSrc) {
  $sidecarDstDir = Join-Path $LocalMirrorDir "releases\v$SidecarVersion"
  New-Item -ItemType Directory -Path $sidecarDstDir -Force | Out-Null
  Copy-Item -LiteralPath $sidecarSrc -Destination (Join-Path $sidecarDstDir "moonvoice-sidecar.exe") -Force
  Write-Output ("  [OK] releases/v$SidecarVersion/moonvoice-sidecar.exe (" + [math]::Round((Get-Item $sidecarSrc).Length / 1MB, 2) + " MB)")
}

if ($IncludeBootstrap) {
  $bootSrcDir = Join-Path $repoRoot "release\bootstrap"
  $bootDstDir = Join-Path $LocalMirrorDir "bootstrap"
  New-Item -ItemType Directory -Path $bootDstDir -Force | Out-Null
  foreach ($zipName in @("moondock-runtime.zip", "moondock-sidecar.zip", "moondock-base-assets.zip")) {
    $src = Join-Path $bootSrcDir $zipName
    if (Test-Path -LiteralPath $src) {
      Copy-Item -LiteralPath $src -Destination (Join-Path $bootDstDir $zipName) -Force
      Write-Output ("  [OK] bootstrap/$zipName (" + [math]::Round((Get-Item $src).Length / 1MB, 2) + " MB)")
    } else {
      Write-Output "  [WARN] Missing $src"
    }
  }
}

Write-Output "=== STEP 3: GIT LFS COMMIT & PUSH ==="
git -c core.autocrlf=false add .gitattributes README.md releases bootstrap
if ($LASTEXITCODE -ne 0) { throw "git add failed" }
$staged = git diff --cached --name-only
if (-not $staged) {
  Write-Output "No new changes to push."
} else {
  git -c user.name="shuoshuo" -c user.email="shuoshuo1234@users.noreply.github.com" commit -m "chore: sync MoonDock v$ShellVersion (sidecar v$SidecarVersion) artifacts"
  if ($LASTEXITCODE -ne 0) { throw "git commit failed" }
  git push origin HEAD:master
  if ($LASTEXITCODE -ne 0) { throw "git push failed" }
}

git remote set-url origin $cleanUrl
Write-Output "MODELSCOPE_SYNC_DONE"
