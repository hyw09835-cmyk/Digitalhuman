# ============================================================================
#  start-dh-collector.ps1 — 一键准备环境并启动弹幕采集（转发数字人桥）
#  入口：仓库根目录「启动-弹幕采集.cmd」
#  必须 UTF-8 with BOM，否则 Windows PowerShell 5.1 中文会乱码。
# ============================================================================
param(
  [switch]$Background,  # 由全链路拉起时：新窗口跑采集，本脚本立即返回
  [string[]]$ReaderArgs = @()
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$Root = $PSScriptRoot
Set-Location $Root

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }

Say ''
Say '============================================================' Cyan
Say '  弹幕采集 → 数字人桥' Cyan
Say '  配置房间号：danmaku\config.json 或直播台设置页' Cyan
Say '  停止：关闭采集窗口，或托盘退出' Cyan
Say '============================================================' Cyan
Say ''

# ── Python / venv ──────────────────────────────────────────────
$VenvPy = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $VenvPy)) {
  Say '→ 首次运行：创建虚拟环境 .venv …' Cyan
  $pyLauncher = $null
  if (Get-Command py -ErrorAction SilentlyContinue) { $pyLauncher = 'py' }
  elseif (Get-Command python -ErrorAction SilentlyContinue) { $pyLauncher = 'python' }
  else {
    Say '[错误] 未找到 Python。请安装 Python 3.10+ 并勾选 Add to PATH：' Red
    Say '        https://www.python.org/downloads/' Yellow
    if (-not $Background) { Read-Host '按回车关闭'; exit 1 }
    exit 1
  }
  if ($pyLauncher -eq 'py') {
    & py -3 -m venv (Join-Path $Root '.venv')
  } else {
    & python -m venv (Join-Path $Root '.venv')
  }
  if (-not (Test-Path $VenvPy)) {
    Say '[错误] 虚拟环境创建失败' Red
    if (-not $Background) { Read-Host '按回车关闭'; exit 1 }
    exit 1
  }
  & $VenvPy -m pip install -q --upgrade pip
  & $VenvPy -m pip install -q requests websockets
}

& $VenvPy -c "import requests, websockets" 2>$null
if ($LASTEXITCODE -ne 0) {
  Say '→ 安装依赖 requests / websockets …' Cyan
  & $VenvPy -m pip install -q requests websockets
}

& $VenvPy (Join-Path $Root 'ensure_dh_mode.py')

$dyMac = Join-Path $Root 'bin\douyinLive'
$dyWin = Join-Path $Root 'bin\douyinLive.exe'
if (-not (Test-Path $dyMac) -and -not (Test-Path $dyWin)) {
  Say ''
  Say '⚠ 未找到 bin\douyinLive.exe（抖音采集需要）' Yellow
  Say '  请从 https://github.com/jwwsjlm/douyinLive/releases 下载 Windows 包放到 danmaku\bin\' Yellow
  Say '  B站 / YouTube 不依赖该文件，可直接用。' Yellow
  Say ''
}

# 已有 reader 在跑则跳过，避免双份弹幕
$existing = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.Name -match 'python' -and $_.CommandLine -and $_.CommandLine -match 'reader\.py'
})
if ($existing.Count -gt 0) {
  Say ('→ 采集器已在运行，跳过。PID: ' + (($existing | ForEach-Object { $_.ProcessId }) -join ', ')) Yellow
  exit 0
}

$readerPy = Join-Path $Root 'reader.py'
if ($Background) {
  # 独立可见窗口，小白能看到日志；关窗即停采集
  $args = @($readerPy) + $ReaderArgs
  Start-Process -FilePath $VenvPy -ArgumentList $args -WorkingDirectory $Root
  Say '→ 已在新窗口启动 reader.py' Green
  exit 0
}

Say '→ 启动 reader.py（转发到数字人桥）' Green
Say ''
& $VenvPy @($readerPy) @ReaderArgs
exit $LASTEXITCODE
