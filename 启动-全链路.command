#!/bin/bash
# 一键：直播桥 + 控制台 + 弹幕采集（小白双击即可）
ROOT="$(cd "$(dirname "$0")" && pwd)"
LIVE="$ROOT/backend"
cd "$ROOT" || exit 1

export GOPROXY="${GOPROXY:-https://goproxy.cn,direct}"
export CONSOLE_BRIDGE_URL="${CONSOLE_BRIDGE_URL:-http://127.0.0.1:8795}"
export CONSOLE_STAGE_URL="${CONSOLE_STAGE_URL:-/stage}"

# SKIP_DANMAKU=1 可不启采集（例如只调控制台）
SKIP_DANMAKU="${SKIP_DANMAKU:-0}"

cleanup() {
  [[ -n "$BRIDGE_PID" ]] && kill "$BRIDGE_PID" 2>/dev/null
  [[ -n "$CONSOLE_PID" ]] && kill "$CONSOLE_PID" 2>/dev/null
  [[ -n "$DANMAKU_PID" ]] && kill "$DANMAKU_PID" 2>/dev/null
}
trap cleanup EXIT INT TERM

echo "============================================================"
echo "  小鱼全链路：直播桥 + 控制台 + 弹幕采集"
echo "============================================================"
echo

if ! curl -sf -o /dev/null "http://127.0.0.1:8795/stage"; then
  echo "→ 启动直播桥 :8795"
  cd "$LIVE" || exit 1
  if [[ -x "$LIVE/.venv/bin/python" ]]; then
    "$LIVE/.venv/bin/python" -m src.main --no-browser &
  else
    python3 -m src.main --no-browser &
  fi
  BRIDGE_PID=$!
  for _ in $(seq 1 40); do
    curl -sf -o /dev/null "http://127.0.0.1:8795/stage" && break
    sleep 0.5
  done
else
  echo "→ 直播桥已在运行"
fi

echo "→ 启动控制台 :8080"
cd "$ROOT/backend/console/server" || exit 1
if [[ -x ./bin/console-server ]]; then
  ./bin/console-server &
else
  CGO_ENABLED=1 go run ./cmd/server &
fi
CONSOLE_PID=$!

for _ in $(seq 1 40); do
  curl -sf "http://127.0.0.1:8080/api/health" >/dev/null && break
  sleep 0.5
done

if [[ "$SKIP_DANMAKU" != "1" ]]; then
  echo "→ 启动弹幕采集（转发数字人桥）"
  chmod +x "$ROOT/danmaku/start-dh-collector.sh" 2>/dev/null || true
  # 新终端窗口，关掉该窗口即停采集；找不到 Terminal 则后台跑
  SCRIPT="$ROOT/danmaku/start-dh-collector.sh"
  if [[ "$(uname -s)" == "Darwin" ]] && command -v osascript >/dev/null 2>&1; then
    if ! osascript >/dev/null 2>&1 <<EOF
tell application "Terminal"
  do script "bash $(printf %q "$SCRIPT")"
  activate
end tell
EOF
    then
      bash "$SCRIPT" &
      DANMAKU_PID=$!
    fi
  else
    bash "$SCRIPT" &
    DANMAKU_PID=$!
  fi
else
  echo "→ 已跳过弹幕采集（SKIP_DANMAKU=1）"
fi

echo
echo "→ 控制台 http://127.0.0.1:8080"
echo "→ 直播台 http://127.0.0.1:8080/stage"
echo "  默认账号 admin / admin123（请尽快改密）"
echo "  停止采集：关掉「弹幕采集」那个终端窗口"
echo
open "http://127.0.0.1:8080" 2>/dev/null || true
wait
