#!/bin/bash
# 一键：准备环境并启动弹幕采集（转发到数字人桥 :8795）
# 小白用法：双击仓库根目录「启动-弹幕采集.command」，或被「启动-全链路」连带拉起。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

echo "============================================================"
echo "  弹幕采集 → 数字人桥"
echo "  配置房间号：danmaku/config.json 或直播台设置页"
echo "  停止：关闭本窗口，或按 Ctrl+C"
echo "============================================================"
echo

PY=""
if [[ -x "$ROOT/.venv/bin/python" ]]; then
  PY="$ROOT/.venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  echo "→ 首次运行：创建虚拟环境 .venv …"
  python3 -m venv "$ROOT/.venv"
  PY="$ROOT/.venv/bin/python"
  "$PY" -m pip install -q --upgrade pip
  "$PY" -m pip install -q requests websockets
else
  echo "[错误] 未找到 Python 3。请先安装：https://www.python.org/downloads/"
  echo "        Mac 也可用：brew install python@3.12"
  exit 1
fi

# 依赖可能缺失（旧 venv）
"$PY" -c "import requests, websockets" 2>/dev/null || {
  echo "→ 安装依赖 requests / websockets …"
  "$PY" -m pip install -q requests websockets
}

"$PY" "$ROOT/ensure_dh_mode.py"

# 抖音：提示放好平台二进制（不阻断启动，其它平台仍可用）
if [[ ! -x "$ROOT/bin/douyinLive" && ! -f "$ROOT/bin/douyinLive.exe" ]]; then
  echo
  echo "⚠ 未找到 bin/douyinLive（Mac）或 douyinLive.exe（Windows）"
  echo "  若要用抖音弹幕，请从上游 Releases 下载对应系统包放到 danmaku/bin/"
  echo "  https://github.com/jwwsjlm/douyinLive/releases"
  echo "  B站 / YouTube 不依赖该文件，可直接用。"
  echo
fi

echo "→ 启动 reader.py（转发到数字人桥）"
echo
exec "$PY" "$ROOT/reader.py" --no-tray "$@"
