# ============================================================================
#  启动-全链路.ps1 — Windows 一键：直播桥 + 控制台 + 弹幕采集
#  入口：仓库根目录「启动-全链路.cmd」
#  保存为 UTF-8 with BOM。
# ============================================================================
param([switch]$NoDanmaku, [switch]$NoBrowser)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$Root = $PSScriptRoot
$Live = Join-Path $Root 'backend'
$ConsoleDir = Join-Path $Live 'console\server'
$VenvPy = Join-Path $Live '.venv\Scripts\python.exe'
$ConsoleBin = Join-Path $ConsoleDir 'bin\console-server.exe'
# Go build output may be console-server without .exe on some setups
if (-not (Test-Path $ConsoleBin)) {
  $alt = Join-Path $ConsoleDir 'bin\console-server'
  if (Test-Path $alt) { $ConsoleBin = $alt }
}

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Test-Port([string]$h, [int]$p, [int]$ms = 1500) {
  try {
    $c = New-Object Net.Sockets.TcpClient
    $t = $c.BeginConnect($h, $p, $null, $null)
    $ok = $t.AsyncWaitHandle.WaitOne($ms) -and $c.Connected
    $c.Close()
    return [bool]$ok
  } catch { return $false }
}

Say ''
Say '============================================================' Cyan
Say '  小鱼全链路：直播桥 + 控制台 + 弹幕采集' Cyan
Say '============================================================' Cyan
Say ''

# ── 1) 直播桥 :8795 ───────────────────────────────────────────
if (Test-Port '127.0.0.1' 8795) {
  Say '→ 直播桥已在运行 :8795' Yellow
} else {
  Say '→ 启动直播桥 :8795' Cyan
  if (-not (Test-Path $VenvPy)) {
    Say '[错误] 找不到 backend\.venv\Scripts\python.exe' Red
    Say '        请先在 backend 按 README 创建虚拟环境并安装依赖。' Yellow
    Read-Host '按回车关闭'
    exit 1
  }
  Start-Process -FilePath $VenvPy -ArgumentList '-m','src.main','--no-browser' -WorkingDirectory $Live -WindowStyle Minimized
  $ok = $false
  for ($i = 0; $i -lt 40; $i++) {
    if (Test-Port '127.0.0.1' 8795) { $ok = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if ($ok) { Say '        直播桥就绪' Green } else { Say '        ⚠ 直播桥尚未响应，可稍后刷新页面' Yellow }
}

# ── 2) 控制台 :8080 ───────────────────────────────────────────
$env:CONSOLE_BRIDGE_URL = 'http://127.0.0.1:8795'
$env:CONSOLE_STAGE_URL = '/stage'
$env:GOPROXY = if ($env:GOPROXY) { $env:GOPROXY } else { 'https://goproxy.cn,direct' }

if (Test-Port '127.0.0.1' 8080) {
  Say '→ 控制台已在运行 :8080' Yellow
} else {
  Say '→ 启动控制台 :8080' Cyan
  if (Test-Path $ConsoleBin) {
    Start-Process -FilePath $ConsoleBin -WorkingDirectory $ConsoleDir -WindowStyle Minimized
  } else {
    # 开发机：go run（需已安装 Go；兼容 Windows PowerShell 5.1）
    if (-not (Get-Command go -ErrorAction SilentlyContinue)) {
      Say '[错误] 没有 bin\console-server，也未安装 Go。请先编译控制台。' Red
      Read-Host '按回车关闭'
      exit 1
    }
    $goCmd = @(
      'set CGO_ENABLED=1'
      "set CONSOLE_BRIDGE_URL=$($env:CONSOLE_BRIDGE_URL)"
      "set CONSOLE_STAGE_URL=$($env:CONSOLE_STAGE_URL)"
      "set GOPROXY=$($env:GOPROXY)"
      'go run ./cmd/server'
    ) -join ' && '
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $goCmd -WorkingDirectory $ConsoleDir -WindowStyle Minimized
  }
  for ($i = 0; $i -lt 40; $i++) {
    if (Test-Port '127.0.0.1' 8080) { break }
    Start-Sleep -Milliseconds 500
  }
}

# ── 3) 弹幕采集 ───────────────────────────────────────────────
if (-not $NoDanmaku) {
  Say '→ 启动弹幕采集（新窗口）' Cyan
  $collector = Join-Path $Root 'danmaku\start-dh-collector.ps1'
  if (Test-Path $collector) {
    powershell -NoProfile -ExecutionPolicy Bypass -File $collector -Background
  } else {
    Say '        ⚠ 找不到 danmaku\start-dh-collector.ps1' Yellow
  }
} else {
  Say '→ 已跳过弹幕采集（-NoDanmaku）' DarkGray
}

Say ''
Say '→ 控制台  http://127.0.0.1:8080' Green
Say '→ 直播台  http://127.0.0.1:8080/stage' Green
Say '  默认账号 admin / admin123（请尽快改密）' DarkGray
Say ''

if (-not $NoBrowser) {
  Start-Process 'http://127.0.0.1:8080'
}

Say '本窗口可关闭；桥/控制台在后台，采集在独立窗口。' DarkGray
Say '停止采集：关闭「弹幕采集」那个窗口。' DarkGray
Start-Sleep -Seconds 8
exit 0
