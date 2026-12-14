#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""兼容入口：弹幕转发已迁到 Digitalhuman/danmaku/douyin_relay.py。"""
from __future__ import annotations

import runpy
import sys
from pathlib import Path

# tools → backend → Digitalhuman
_TARGET = Path(__file__).resolve().parents[2] / "danmaku" / "douyin_relay.py"
if not _TARGET.is_file():
    sys.stderr.write(f"找不到弹幕转发脚本: {_TARGET}\n")
    sys.exit(1)
runpy.run_path(str(_TARGET), run_name="__main__")
