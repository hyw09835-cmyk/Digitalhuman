"""桥进程单实例：固定端口只保留一个可用进程，PID/BUILD 落盘便于核对。

约定:
  · run/bridge.pid   当前持有进程
  · run/bridge.meta.json  pid / build / port / started_at / url
启动时若旧进程仍在，先优雅结束再占位 → 新起的永远是「最新可用」。
"""
from __future__ import annotations

import json
import os
import pathlib
import signal
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
RUN_DIR = ROOT / "run"
PID_PATH = RUN_DIR / "bridge.pid"
META_PATH = RUN_DIR / "bridge.meta.json"


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


def read_meta() -> dict:
    if not META_PATH.is_file():
        return {}
    try:
        return json.loads(META_PATH.read_text(encoding="utf-8")) or {}
    except Exception:  # noqa: BLE001
        return {}


def read_pid() -> int:
    if PID_PATH.is_file():
        try:
            return int(PID_PATH.read_text(encoding="utf-8").strip() or "0")
        except Exception:  # noqa: BLE001
            pass
    return int((read_meta().get("pid") or 0) or 0)


def write_meta(*, pid: int, build: str, host: str, port: int) -> None:
    RUN_DIR.mkdir(parents=True, exist_ok=True)
    meta = {
        "pid": int(pid),
        "build": build or "",
        "host": host,
        "port": int(port),
        "url": f"http://{host}:{port}/stage",
        "started_at": time.time(),
        "started_at_iso": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    PID_PATH.write_text(str(pid) + "\n", encoding="utf-8")
    META_PATH.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def clear_if_mine(pid: int | None = None) -> None:
    me = int(pid or os.getpid())
    cur = read_pid()
    if cur and cur != me:
        return
    try:
        if PID_PATH.is_file():
            PID_PATH.unlink()
    except Exception:  # noqa: BLE001
        pass
    try:
        if META_PATH.is_file():
            META_PATH.unlink()
    except Exception:  # noqa: BLE001
        pass


def _stop_pid(pid: int, *, wait_s: float = 8.0) -> bool:
    """SIGTERM → 等 → 必要时 SIGKILL。返回是否已退出。"""
    if not _pid_alive(pid):
        return True
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return True
    except Exception as e:  # noqa: BLE001
        print(f"[bridge] 结束旧进程 {pid} 失败: {e}", flush=True)
    deadline = time.time() + wait_s
    while time.time() < deadline:
        if not _pid_alive(pid):
            return True
        time.sleep(0.2)
    if _pid_alive(pid):
        try:
            os.kill(pid, signal.SIGKILL)
        except Exception:  # noqa: BLE001
            pass
        time.sleep(0.4)
    return not _pid_alive(pid)


def acquire(*, host: str, port: int, build: str, replace: bool = True) -> dict:
    """占住单实例。replace=True 时顶掉旧进程（默认，保证最新代码）。"""
    me = os.getpid()
    old = read_pid()
    meta = read_meta()
    if old and old != me and _pid_alive(old):
        if not replace:
            raise RuntimeError(
                f"桥已在运行 pid={old} build={meta.get('build') or '?'} "
                f"→ {meta.get('url') or f'http://{host}:{port}/stage'}"
            )
        print(f"[bridge] 单实例：顶掉旧进程 pid={old} build={meta.get('build') or '?'}",
              flush=True)
        _stop_pid(old)
    elif old and old != me:
        print(f"[bridge] 单实例：清理失效 PID 文件（旧 pid={old}）", flush=True)

    # 端口仍被占（非我们的 pid 文件）→ 再尝试清监听方
    if _port_busy(port):
        holder = _listener_pid(port)
        if holder and holder != me and _pid_alive(holder):
            print(f"[bridge] 单实例：端口 {port} 被 pid={holder} 占用，结束它", flush=True)
            _stop_pid(holder)
            time.sleep(0.5)
        if _port_busy(port):
            raise RuntimeError(f"端口 {port} 仍被占用，请手动检查后再开")

    write_meta(pid=me, build=build, host=host, port=port)
    print(f"[bridge] 单实例锁定 · pid={me} · BUILD={build} · http://{host}:{port}/stage",
          flush=True)
    return read_meta()


def _port_busy(port: int, host: str = "127.0.0.1") -> bool:
    import socket
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except Exception:  # noqa: BLE001
        return False


def _listener_pid(port: int) -> int:
    """尽量用 lsof 找出占用端口的进程；失败返回 0。"""
    import subprocess
    try:
        r = subprocess.run(
            ["lsof", f"-tiTCP:{port}", "-sTCP:LISTEN"],
            capture_output=True, text=True, timeout=3,
        )
        for line in (r.stdout or "").strip().splitlines():
            try:
                return int(line.strip())
            except ValueError:
                continue
    except Exception:  # noqa: BLE001
        pass
    return 0
