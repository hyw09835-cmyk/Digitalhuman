#!/bin/bash
# 小白：双击本文件即可启动弹幕采集（转发到本机数字人桥）
cd "$(dirname "$0")" || exit 1
chmod +x danmaku/start-dh-collector.sh 2>/dev/null || true
exec bash danmaku/start-dh-collector.sh
