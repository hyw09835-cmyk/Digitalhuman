r"""启动器: 单实例 uvicorn(默认 127.0.0.1:8795) + 可选开浏览器。

用法(见根目录 启动-组件版DEV.cmd, 在项目根目录):
  .venv/bin/python -m src.main [--port 8795] [--host 127.0.0.1] [--no-browser]
  .venv/bin/python -m src.main --status   # 看当前锁定进程是否活着
"""
from __future__ import annotations

import argparse
import atexit
import os
import threading
import time
import webbrowser


def _print_banner(conf: dict, url: str, build: str) -> None:
    print()
    print("  Vidu 组件版数字人(源码 DEV) · 单实例")
    print(f"  → {url}")
    print(f"  BUILD  : {build}")
    print(f"  PID    : {os.getpid()}")
    print(f"  会话端点: https://{(conf.get('vidu') or {}).get('host')}  (组件版 /live/s_avatar/component)")
    print(f"  LLM    : {(conf.get('llm') or {}).get('base_url')}  {(conf.get('llm') or {}).get('model')}")
    tts_conf = conf.get("tts") or {}
    _prov = str(tts_conf.get("provider") or "omnivoice").strip().lower()
    if _prov in ("say", "macos"):
        print(f"  TTS    : macOS say(本机)  音色={tts_conf.get('voice') or tts_conf.get('say_voice') or 'Tingting'}")
    elif _prov in ("edge", "edge-tts"):
        print(f"  TTS    : edge-tts(微软在线)  音色={tts_conf.get('voice') or tts_conf.get('edge_voice') or '晓晓'}")
    elif _prov in ("mlx", "mlx-audio"):
        print(f"  TTS    : MLX OmniVoice(本机 Apple Silicon)  音色={tts_conf.get('voice') or 'mlx_default'}")
    elif _prov in ("siliconflow", "cosyvoice", "sf"):
        print(f"  TTS    : siliconflow(CosyVoice2)  音色={tts_conf.get('voice') or tts_conf.get('sf_voice') or 'bella'}")
    else:
        print(f"  TTS    : {tts_conf.get('omnivoice_base')}  音色={tts_conf.get('voice')}")
    print()


def _cmd_status() -> int:
    from . import singleton
    meta = singleton.read_meta()
    pid = singleton.read_pid()
    if not pid:
        print("桥未锁定（没有 run/bridge.pid）")
        return 1
    alive = singleton._pid_alive(pid)
    print(f"pid={pid}  alive={'yes' if alive else 'no'}")
    print(f"build={meta.get('build') or '?'}")
    print(f"url={meta.get('url') or '?'}")
    print(f"started={meta.get('started_at_iso') or '?'}")
    if alive:
        try:
            import urllib.request
            with urllib.request.urlopen(
                f"http://127.0.0.1:{int(meta.get('port') or 8795)}/api/health", timeout=2
            ) as r:
                import json
                h = json.loads(r.read().decode())
            print(f"health.build={h.get('build')}  phase={h.get('phase')}")
        except Exception as e:  # noqa: BLE001
            print(f"health=unreachable ({e})")
    return 0 if alive else 2


def main() -> int:
    ap = argparse.ArgumentParser(description="Vidu 组件版数字人 · 桥（单实例）")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--status", action="store_true", help="查看当前锁定的桥进程")
    ap.add_argument("--no-replace", action="store_true",
                    help="若已有进程在跑则退出，不顶掉")
    args = ap.parse_args()

    if args.status:
        return _cmd_status()

    from . import config as appconf
    from . import singleton
    from .engine import Engine

    conf = appconf.load()
    port = args.port or int((conf.get("bridge") or {}).get("port", 8795))
    host = args.host
    build = Engine.BUILD
    url = f"http://{host}:{port}/stage"

    try:
        singleton.acquire(
            host=host, port=port, build=build, replace=not args.no_replace
        )
    except RuntimeError as e:
        print(f"[bridge] {e}", flush=True)
        return 1

    atexit.register(singleton.clear_if_mine, os.getpid())
    _print_banner(conf, url, build)

    if not args.no_browser:
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()

    import uvicorn
    from .bridge import app
    uvicorn.run(app, host=host, port=port, log_level="info")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
