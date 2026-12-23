#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ensure danmaku/config.json exists and forwards to the digital-human bridge.

Used by one-click launchers so beginners never edit JSON by hand for DH mode.
Does not clear room_id / cookie / platform toggles.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONFIG = ROOT / "config.json"
EXAMPLE = ROOT / "config.example.json"
DEFAULT_DH = "http://127.0.0.1:8795"


def main() -> int:
    if not CONFIG.is_file():
        if not EXAMPLE.is_file():
            print(f"[error] 缺少 {EXAMPLE.name}，无法生成配置", file=sys.stderr)
            return 1
        CONFIG.write_text(EXAMPLE.read_text(encoding="utf-8"), encoding="utf-8")
        print(f"已从 {EXAMPLE.name} 生成 config.json")

    try:
        cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        print(f"[error] config.json 不是合法 JSON: {e}", file=sys.stderr)
        return 1

    tts = cfg.setdefault("tts", {})
    changed = []
    if tts.get("output") != "dh":
        tts["output"] = "dh"
        changed.append("tts.output=dh")
    dh = str(tts.get("dh_url") or "").strip()
    if not dh:
        tts["dh_url"] = DEFAULT_DH
        changed.append(f"tts.dh_url={DEFAULT_DH}")

    if changed:
        CONFIG.write_text(
            json.dumps(cfg, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print("已适配数字人桥: " + ", ".join(changed))
    else:
        print(f"配置已是数字人模式 (dh_url={tts.get('dh_url')})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
