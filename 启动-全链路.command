#!/bin/bash
# 一键：直播桥 + 控制台（同源连调）
ROOT="$(cd "$(dirname "$0")" && pwd)"
LIVE="$ROOT/backend"
cd "$ROOT" || exit 1

export GOPROXY="${GOPROXY:-https://goproxy.cn,direct}"
export CONSOLE_BRIDGE_URL="${CONSOLE_BRIDGE_URL:-http://127.0.0.1:8795}"
export CONSOLE_STAGE_URL="${CONSOLE_STAGE_URL:-/stage}"

cleanup() {
  [[ -n "$BRIDGE_PID" ]] && kill "$BRIDGE_PID" 2>/dev/null
  [[ -n "$CONSOLE_PID" ]] && kill "$CONSOLE_PID" 2>/dev/null
}
trap cleanup EXIT INT TERM

if ! curl -sf -o /dev/null "http://127.0.0.1:8795/stage"; then
  echo "→ 启动直播桥 :8795"
  cd "$LIVE" || exit 1
  if [[ -x "$LIVE/.venv/bin/python" ]]; then
    "$LIVE/.venv/bin/python" -m src.main --no-browser &
  else
    python3 -m src.main --no-browser &
  fi
  BRIDGE_PID=$!
  for i in $(seq 1 40); do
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

for i in $(seq 1 40); do
  curl -sf "http://127.0.0.1:8080/api/health" >/dev/null && break
  sleep 0.5
done

echo "→ 控制台 http://127.0.0.1:8080"
echo "→ 直播台 http://127.0.0.1:8080/stage"
open "http://127.0.0.1:8080" 2>/dev/null || true
wait
