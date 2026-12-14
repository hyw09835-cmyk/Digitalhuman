#!/bin/bash
cd "$(dirname "$0")/backend/console/server" || exit 1
export GOPROXY="${GOPROXY:-https://goproxy.cn,direct}"
export CONSOLE_BRIDGE_URL="${CONSOLE_BRIDGE_URL:-http://127.0.0.1:8795}"
export CONSOLE_STAGE_URL="${CONSOLE_STAGE_URL:-/stage}"
echo "小鱼控制台 → http://127.0.0.1:8080  （直播台同源 /stage，反代 $CONSOLE_BRIDGE_URL）"
if [[ -x ./bin/console-server ]]; then
  exec ./bin/console-server
fi
exec env CGO_ENABLED=1 go run ./cmd/server
