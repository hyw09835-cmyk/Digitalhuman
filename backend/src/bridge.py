"""FastAPI 桥: 舞台页 + 会话/聊天/点播/设置/动作库 路由。密钥只在本进程, 不下浏览器。

端点一览:
  页面    GET  /stage                     舞台页(Vidu)
  会话    POST /api/live/start            创建组件版会话 + conn_init(可带覆盖参数)
          GET  /api/live/status?since=N   状态 + 增量字幕
          POST /api/live/stop             挂断
          POST /api/interrupt             打断(type7)
  对话    POST /api/chat {content}        用户话 → LLM → TTS → 喂流(自动打断上一轮)
          POST /api/llm/reset             清对话记忆
  开口    POST /api/say {text}            直接开口(TTS)
          POST /api/say/file {file_name}  点播音频目录里的文件
          GET  /api/tts/files             音频目录列表
          POST /api/tts/upload            上传音频文件到点播目录(multipart)
  声音    GET  /api/tts/voices            音色预设列表
          POST /api/tts/voice {name}      热切音色(立即生效, 持久化)
          POST /api/tts/preview {text}    试听(返回 wav, 不进会话)
  设置    GET/POST /api/settings          读取(脱敏)/深合并更新 config.json
          POST /api/settings/reload       外部手改 config.json 后强制重读
  动作库  GET/POST /api/actions/libs      列表/新建; .../actions 列表/新增
  其他    GET  /api/credits               积分余额
  带货    GET  /api/commerce/outfits      服装目录
          PUT  /api/commerce/catalog      专场文案/语速/自动开场
          POST /api/commerce/outfits      新增服装槽位
          PUT  /api/commerce/outfits/{id} 更新服装文案
          POST /api/commerce/outfits/{id}/images  上传预览图/换装图
          DELETE /api/commerce/outfits/{id}
          GET  /api/commerce/assets/{name} 参考图预览
          POST /api/commerce/dress        按目录 id 一键换装
          GET  /api/commerce/show/state   专场状态
          POST /api/commerce/show/start   自动串讲+互动
          POST /api/commerce/show/stop    停止专场
"""
from __future__ import annotations

import asyncio
import subprocess
import base64
import pathlib
import re
import shutil
import sys
import time

_FILE_RE = re.compile(r"^[^\\/]+$")          # 点播文件名: 只允许纯文件名(防目录穿越)

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel

from . import config as appconf
from . import logging_setup
from . import dm_router
from . import commerce_show as _commerce_show
from . import koubo as _koubo
from .engine import Engine
from .tts import audio
from .tts import build as build_tts
from .tts import provider_name as tts_provider
from .vidu import client as vu

# 日志落盘(必须在 engine 实例化之前): 事故现场(完整堆栈/断线原因)不再只留在那个
# 最小化的控制台窗口里 → logs/bridge.log, 用 tools/watch-bridge-log.ps1 跟屏看。
LOG_PATH = logging_setup.attach()

ROOT = pathlib.Path(__file__).resolve().parent.parent
STAGE = ROOT / "stage"

app = FastAPI(title="vidu-dh-s2-component")
app.include_router(_koubo.router)   # 口播工作台(切分/分段合成/连播)
app.include_router(_commerce_show.router)  # 带货专场自动导演
engine = Engine()
_koubo.init(engine)
_commerce_show.init(engine)
# 动作**真正发出**时的回调(2026-10-16): 手动直发登记改由 engine 回调触发, 而不是
# 在 /api/cmd 里"受理即登记" —— 唱歌窗口内连点会被节流合并, 特效高亮/日志必须反映
# 真正发给 Vidu 的那一条(否则画面亮 10 次、她只做 3 个)。
engine.on_action_fire = dm_router.note_manual

# ── 弹幕→指令 自动触发路由(Stage B): T0本地匹配 / T2编译器 / 确认条 / Top10 ──
async def _fetch_action_names() -> list[str]:
    """dm_router 的动态词表来源: 连线所带动作库(默认自建库)的全部动作名。"""
    _configure_vu()
    libs = await vu.list_action_libraries()
    items = libs.get("items") or []
    lib_id = str((appconf.load().get("action") or {}).get("library_id") or "")
    lib = next((l for l in items if str(l.get("id")) == lib_id), None) or (items[0] if items else {})
    if not lib:
        return []
    acts = await vu.list_actions(str(lib.get("id")))
    return [a.get("name") for a in (acts.get("items") or []) if a.get("name")]

dm_router.init(engine, fetch_names=_fetch_action_names,
               conf_get=lambda: (appconf.load().get("danmaku_cmd") or {}))

_credits_state: dict = {"remain": None, "start": None, "spent": 0, "at": 0.0}


async def _credits_loop() -> None:
    """Vidu 积分轮询(2026-11-01): 每 stats.credits_poll_s 秒查一次余额。

    本场消耗 = 开播时余额 - 当前余额; 只在 live 期间记 start。
    """
    while True:
        try:
            c = (appconf.load().get("stats") or {})
            interval = max(30, int(c.get("credits_poll_s") or 60))
            if engine.phase != "live":
                await asyncio.sleep(5)
                continue
            # 开播第一次: 尽快取基线(2s), 之后按 interval
            await asyncio.sleep(2 if _credits_state.get("start") is None else interval)
            _configure_vu()
            try:
                r = await vu.credits()
            except Exception as e:                      # noqa: BLE001
                _credits_state["err"] = str(e)[:120]
                continue
            rem = None
            for x in (r.get("remains") or []):
                if x.get("credit_remain") is not None:
                    rem = int(x["credit_remain"]); break
            if rem is None:
                continue
            if _credits_state.get("start") is None:
                _credits_state["start"] = rem
            _credits_state.update({"remain": rem, "at": time.time(),
                                   "spent": max(0, int(_credits_state["start"]) - rem),
                                   "err": ""})
        except asyncio.CancelledError:
            raise
        except Exception:                                # noqa: BLE001
            await asyncio.sleep(10)


@app.on_event("startup")
async def _dmcmd_startup():
    await dm_router.start()
    asyncio.create_task(_tts_cache_gc_loop())
    asyncio.create_task(_tts_health_loop())
    asyncio.create_task(_credits_loop())          # Vidu 积分轮询(2026-11-01)


# ══════════════════════ TTS 显存看门狗(2026-10-29) ══════════════════════
# 背景: OmniVoice 跑久了显存从 5.2GB 涨到 15.7/16.3GB(反复换音色后尤其明显),
# 快打满时每次合成都要腾挪显存 → 偶发 9~35s 停顿(听感就是她突然不说话)。
# 对策: 定期看 ①显存占用 ②最近几次合成耗时, 任一超标 → 重启 WSL 里的 OmniVoice。
# 只在"她没在说话、没在放歌"时动手, 带冷却, 绝不打断正在说的话。

OMNI_RESTART_PS1 = r"<语音桥目录>\start-omnivoice-wsl.ps1"
OMNI_WSL_DISTRO = "Ubuntu-22.04"


def _health_cfg() -> dict:
    tts_conf = appconf.load().get("tts") or {}
    c = (tts_conf.get("health") or {})
    # 本机 TTS(say/edge/mlx)没有"引擎进程"可重启, 看门狗对它们无意义 → 直接停用
    native = str(tts_conf.get("provider") or "").strip().lower() in (
        "say", "macos", "edge", "edge-tts", "mlx", "mlx-audio")
    return {
        "enabled": bool(c.get("enabled", True)) and not native,
        "check_sec": int(c.get("check_sec", 60) or 60),
        "vram_mb_max": int(c.get("vram_mb_max", 15800) or 15800),
        "slow_ms": int(c.get("slow_ms", 4000) or 4000),
        "slow_n": int(c.get("slow_n", 3) or 3),
        "cooldown_sec": int(c.get("cooldown_sec", 900) or 900),
    }


def _vram_used_mb():
    """nvidia-smi 读显存(MiB)。读不到返回 None(别因此误判)。
    2026-10-29: 计划任务里 PATH 可能不含 System32, 加绝对路径兜底并留诊断日志。"""
    cands = [
        ["nvidia-smi"],
        [r"C:\Windows\System32\nvidia-smi.exe"],
        [r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"],
    ]
    for exe in cands:
        try:
            r = subprocess.run(
                exe + ["--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=8,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if r.returncode != 0:
                print(f"[tts] nvidia-smi({exe[0]}) rc={r.returncode} err={r.stderr[:120]!r}",
                      flush=True)
                continue
            vals = [int(x.strip()) for x in r.stdout.splitlines() if x.strip().isdigit()]
            if vals:
                return max(vals)
            print(f"[tts] nvidia-smi({exe[0]}) 输出异常: {r.stdout[:120]!r}", flush=True)
        except FileNotFoundError:
            continue
        except Exception as e:                          # noqa: BLE001
            print(f"[tts] nvidia-smi({exe[0]}) 异常: {type(e).__name__}: {e}", flush=True)
            continue
    return None


def _port_open(host: str, port: int, timeout: float = 1.5) -> bool:
    import socket as _s
    try:
        with _s.create_connection((host, port), timeout=timeout):
            return True
    except Exception:                                  # noqa: BLE001
        return False


def _restart_omnivoice_sync() -> bool:
    """杀 WSL 里的 OmniVoice → 用现成脚本重新拉起 → 等 9877 就绪。阻塞, 放线程跑。"""
    if sys.platform != "win32":
        # macOS/Linux 上没有 WSL/powershell: 重启逻辑不适用(非 Windows 用户自行重启服务)
        print("[tts] 非 Windows 环境, 跳过 OmniVoice 自动重启", flush=True)
        return False
    print("[tts] ♻ 开始重启 OmniVoice(WSL)…", flush=True)
    try:
        subprocess.run(["wsl", "-d", OMNI_WSL_DISTRO, "--", "bash", "-c",
                        "pkill -f demo_flashinfer.py"],
                       capture_output=True, timeout=25,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception as e:                              # noqa: BLE001
        print(f"[tts] 杀旧进程失败(继续拉起): {type(e).__name__}: {e}", flush=True)
    time.sleep(2)
    try:
        subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                          "-WindowStyle", "Hidden", "-File", OMNI_RESTART_PS1],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception as e:                              # noqa: BLE001
        print(f"[tts] 拉起脚本失败: {type(e).__name__}: {e}", flush=True)
        return False
    for _ in range(90):                                 # 最多 180s
        if _port_open("127.0.0.1", 9877):
            time.sleep(2)
            return True
        time.sleep(2)
    return False


async def _tts_health_loop():
    """见上方说明。状态写 engine.tts_health, 经 /api/live/status 暴露。"""
    print("[tts] 看门狗已启动(45s 后开始巡检)", flush=True)
    await asyncio.sleep(45)                              # 启动别急着判
    while True:
        cfg = _health_cfg()
        if not cfg["enabled"]:
            await asyncio.sleep(cfg["check_sec"])
            continue
        try:
            vram = await asyncio.to_thread(_vram_used_mb)
            tts = engine.tts
            slow = tts.slow_recent(cfg["slow_ms"], cfg["slow_n"])
            recent = list(tts.recent_ms)[-cfg["slow_n"]:]
            engine.tts_health.update({
                "vram_mb": vram,
                "last_slow_ms": (max(recent) if recent else None),
                "restarts": getattr(tts, "restart_count", 0),
                "last_restart_at": getattr(tts, "last_restart_at", 0) or None,
            })
            fails = getattr(tts, "fail_streak", 0)
            # 2026-10-29 实测: 显存 15.3GB/16.3GB 时合成仍只有 1.5s → **显存高不等于卡**,
            # 所以主判据是"连续慢/连续失败", 显存只在逼近上限(默认 15800MB)时兜底。
            over = vram is not None and vram >= cfg["vram_mb_max"]
            if over or slow or fails >= 3:
                print(f"[tts] 巡检 vram={vram}MB slow={slow} fails={fails}", flush=True)
            elif int(time.time()) % 1800 < cfg["check_sec"]:
                print(f"[tts] 巡检(常规) vram={vram}MB slow={slow}", flush=True)
            if not (over or slow or fails >= 3):
                engine.tts_health["state"] = "ok"
                engine.tts_health["note"] = ""
                await asyncio.sleep(cfg["check_sec"])
                continue
            since = time.time() - (getattr(tts, "last_restart_at", 0) or 0)
            if since < cfg["cooldown_sec"]:
                engine.tts_health["state"] = "throttled"
                engine.tts_health["note"] = f"需重启但冷却中({int(since)}s/{cfg['cooldown_sec']}s)"
                await asyncio.sleep(cfg["check_sec"])
                continue
            if engine._speaking_now() or engine._song_playing or engine._chat_busy:
                engine.tts_health["state"] = "deferred"
                engine.tts_health["note"] = "她正在说/唱, 等空闲再重启"
                await asyncio.sleep(15)
                continue
            why = []
            if over:
                why.append(f"显存 {vram}MB >= {cfg['vram_mb_max']}")
            if slow:
                why.append(f"最近 {cfg['slow_n']} 次合成都 > {cfg['slow_ms']}ms")
            if fails >= 3:
                why.append(f"连续 {fails} 次合成失败")
            reason = "; ".join(why)
            print(f"[tts] ⚠ 触发自动重启 OmniVoice: {reason}", flush=True)
            engine.tts_health["state"] = "restarting"
            engine.tts_health["note"] = reason
            ok = await asyncio.to_thread(_restart_omnivoice_sync)
            tts.restart_count = getattr(tts, "restart_count", 0) + 1
            tts.last_restart_at = time.time()
            tts.recent_ms.clear()
            try:
                tts._reset_client()
            except Exception:                            # noqa: BLE001
                pass
            engine.tts_health.update({
                "state": "ok" if ok else "error",
                "restarts": tts.restart_count,
                "last_restart_at": tts.last_restart_at,
                "note": "已重启" if ok else "重启失败",
            })
            print(f"[tts] {'✅ OmniVoice 已重启' if ok else '❌ OmniVoice 重启失败'}", flush=True)
            try:
                engine.tr_add("sys", (f"♻ TTS 服务已自愈重启（{reason}）" if ok
                                      else "❌ TTS 服务重启失败，请手动检查"))
            except Exception:                            # noqa: BLE001
                pass
            await asyncio.sleep(60)
        except Exception as e:                           # noqa: BLE001
            print(f"[tts] 看门狗异常(忽略): {type(e).__name__}: {e}", flush=True)
            await asyncio.sleep(cfg["check_sec"])


async def _tts_cache_gc_loop():
    """gradio 客户端缓存兜底清理(详见 omnivoice.sweep_client_cache)。
    启动即清一次, 之后每 30 分钟一次。为什么不能只靠合成后的逐个删:
    `%TEMP%\\gradio` 与 D:\\speech-to-speech 那个语音桥(8765)**共用同一个目录**,
    它下载的 wav 我们没机会删 → 这里按年龄兜底(>2 小时)。开销: 每 30 分钟一次目录遍历。"""
    from .tts import omnivoice as _ov
    while True:
        try:
            n = await asyncio.to_thread(_ov.sweep_client_cache, 7200)
            if n:
                print(f"[tts] 清理 gradio 客户端缓存: {n} 个超过 2 小时的旧文件", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"[tts] 缓存清理异常(忽略): {type(e).__name__}: {e}", flush=True)
        await asyncio.sleep(1800)

print(f"[bridge] BUILD = {engine.BUILD} (进程加载的代码版本; 改代码后必须重启桥才生效)", flush=True)
if LOG_PATH:
    print(f"[bridge] 日志落盘 = {LOG_PATH}", flush=True)


def _configure_vu() -> None:
    """把当前配置(含切换后的 key)注入 Vidu 客户端 —— 每次打平台接口前都调,
    空闲态也能查资产/积分, 且 key 切换立即对查询类接口生效。"""
    vu.configure(appconf.load().get("vidu") or {})

NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate"}


def err(status: int, msg: str) -> HTTPException:
    return HTTPException(status, msg)


# ───────────────────────── 页面 ─────────────────────────

@app.get("/")
async def index():
    return RedirectResponse("/stage")


@app.get("/stage")
async def stage():
    return FileResponse(STAGE / "index.html", headers=NO_CACHE)


@app.get("/api/health")
async def health():
    """build/pid = 当前锁定进程 —— 确认「改动是否生效 / 哪个进程能用」。"""
    import os as _os
    from . import singleton as _singleton
    sig = engine.sig
    meta = _singleton.read_meta()
    return {"ok": True, "ts": time.time(), "phase": engine.phase,
            "build": engine.BUILD,
            "pid": _os.getpid(),
            "singleton": {
                "pid": meta.get("pid"),
                "build": meta.get("build"),
                "url": meta.get("url"),
                "started_at_iso": meta.get("started_at_iso"),
                "mine": int(meta.get("pid") or 0) == _os.getpid(),
            },
            "song_playing": engine._song_playing,
            "chat_busy": engine._chat_busy,
            "danmaku_pending": len(engine._dan_vipq) + (1 if engine._dan_latest else 0),
            "audio_owner": "busy" if (engine._audio_owner and not engine._audio_owner.done()) else "free",
            "feed_lag_n": engine._feed_lag_n,
            "ended": engine.ended,
            "ws": (sig.stats() if sig else None),
            "close_info": (getattr(sig, "close_info", {}) or None) if sig else None,
            "log": str(LOG_PATH) if LOG_PATH else None}


# ───────────────────────── 会话 ─────────────────────────

class StartBody(BaseModel):
    model: str | None = None
    avatar_id: str | None = None
    image_uri: str | None = None
    mode: str | None = None            # managed | customer
    managed_provider: str | None = None
    customer_provider: str | None = None
    channel_id: str | None = None


@app.post("/api/live/start")
async def live_start(body: StartBody | None = None):
    _credits_state.update({"start": None, "spent": 0, "remain": None})   # 新一场: 积分基线重置
    try:
        return await engine.start((body.model_dump(exclude_none=True) if body else {}))
    except RuntimeError as e:
        engine.tr_add("sys", f"启动失败: {e}")
        raise err(502, str(e)) from e


@app.get("/api/live/status")
async def live_status(since: int = -1):
    st = engine.status(since)
    # 指令流水(2026-10-14): 舞台页画面中间偏右的"动作指令"特效用 —— 从弹幕里精简出的
    # 指令滚动展示, 最近真正执行的那条高亮放大 + 小礼花。只读, 不影响任何主链路。
    try:
        st["dm_feed"] = dm_router.cmd_feed()
    except Exception:                                # noqa: BLE001
        st["dm_feed"] = {"last": {}, "recent": []}
    st = st
    try:
        st.setdefault('stats', {})['credits'] = dict(_credits_state)
    except Exception:
        pass
    return st


@app.post("/api/live/stop")
async def live_stop():
    return await engine.stop("user_end")


# ───────────────────────── 服务端录播(2026-10-23) ─────────────────────────

class RecordBody(BaseModel):
    enabled: bool


@app.get("/api/record")
async def record_get():
    """开关状态 + 当前场次的录播进度。开关取 config(下次连线生效), 进度取引擎实时状态。"""
    conf = appconf.load().get("rtc") or {}
    return {"enabled": bool(conf.get("managed_recording")),
            "record_dir": conf.get("record_dir") or "",
            "state": dict(engine.record)}


@app.post("/api/record")
async def record_set(body: RecordBody):
    """开/关服务端录播。⚠ 建会话时才生效 —— 直播中切换要下一场才起作用。"""
    appconf.patch({"rtc": {"managed_recording": bool(body.enabled)}})
    conf = appconf.load().get("rtc") or {}
    return {"ok": True, "enabled": bool(conf.get("managed_recording")),
            "note": "已保存；本场已连线的话，下一场生效"}


class RecordFetchBody(BaseModel):
    live_id: str = ""


@app.post("/api/record/fetch")
async def record_fetch(body: RecordFetchBody | None = None):
    """手动再拉一次录播(自动等待超时/漏掉时用)。不传 live_id 就用最近一场。"""
    lid = (body.live_id if body else "") or ""
    return await engine.fetch_recording(lid)


@app.post("/api/interrupt")
async def interrupt():
    return await engine.interrupt()


@app.post("/api/cmd/clear")
async def cmd_clear():
    """只清空待发的动作队列（不打断正在说的话）。"""
    return {"ok": True, "cleared": engine.clear_actions()}


@app.post("/api/cmd/stop")
async def cmd_stop():
    """停止动作：清空队列 + type7 打断当前播报。"""
    return await engine.act_interrupt()


@app.post("/api/act/interrupt")
async def act_interrupt():
    """⏹ 中断当前动作：清空待执行队列 + 停掉正在念的话（已在 Vidu 播的动作撤不回）。"""
    try:
        return await engine.act_interrupt()
    except Exception as e:                          # noqa: BLE001
        raise err(409, f"中断失败: {type(e).__name__}: {str(e)[:160]}") from e


# ───────────────────────── 对话 ─────────────────────────

class ChatBody(BaseModel):
    content: str


@app.post("/api/chat")
async def chat(body: ChatBody):
    try:
        return await engine.chat(body.content)
    except RuntimeError as e:
        raise err(409, str(e)) from e


class CmdBody(BaseModel):
    text: str
    silent: bool = False      # 随机表演(2026-10-17): 不写字幕流/不亮特效/不计 Top10


@app.post("/api/cmd")
async def vidu_cmd(body: CmdBody):
    """快捷指令直通 Vidu(type9): 不经 LLM/TTS/队列, 她默默做动作。
    ⭐ 手动路径不受任何时间闸限制(用户 2026-10-13 拍板)。
    ⭐ 2026-10-16: 唱歌窗口内由 engine 侧做"最小间隔 + 最新优先合并"(防 Vidu 队列积压
       → 症状"卡在一个动作一直做"); 返回值带 `deferred=True` 表示这条被合并/排队了。
       手动登记(note_manual: 特效高亮 + 日志)已改为 engine 的 on_action_fire 回调,
       在**真正发出**那一刻触发(见文件顶部 `engine.on_action_fire = ...`)。
    ⭐ 2026-10-17: `silent=True`(随机表演) → source="random": 不写字幕流、不回调特效、
       不计 Top10 —— 观众不该在画面上看到一串随机动作名。"""
    try:
        if body.silent:
            return await engine.cmd(body.text, source="random")
        r = await engine.cmd(body.text, source="manual")
        dm_router.count(body.text)          # Top10 计数: 手点/直发输入框/确认条 都汇于此
        return r
    except RuntimeError as e:
        raise err(409, str(e)) from e


class DmToggleBody(BaseModel):
    enabled: bool | None = None
    mode: str | None = None


@app.post("/api/dmcmd/toggle")
async def dmcmd_toggle(body: DmToggleBody):
    """自动匹配开关/模式(确认|auto)。关=恢复纯手点(2026-10-12 用户拍板)。"""
    return {"ok": True, "state": dm_router.set_config(enabled=body.enabled, mode=body.mode)}


@app.get("/api/dmcmd/state")
async def dmcmd_state():
    """开关状态 + Top10(近1天) + 待确认列表(确认条轮询这个)。"""
    return dm_router.state()


class DmIdBody(BaseModel):
    id: int


@app.post("/api/dmcmd/confirm")
async def dmcmd_confirm(body: DmIdBody):
    ok = dm_router.confirm(body.id)
    if not ok:
        raise err(404, "待确认项不存在或已过期")
    return {"ok": True}


@app.post("/api/dmcmd/dismiss")
async def dmcmd_dismiss(body: DmIdBody):
    return {"ok": dm_router.dismiss(body.id)}


@app.post("/api/llm/reset")
async def llm_reset():
    engine.llm.reset_history()
    return {"ok": True}


# ───────────────────────── 直接开口 / 点播 ─────────────────────────

class SayBody(BaseModel):
    text: str


@app.post("/api/say")
async def say(body: SayBody):
    try:
        return await engine.say_text(body.text)
    except RuntimeError as e:
        raise err(409, str(e)) from e


class SayFileBody(BaseModel):
    file_name: str
    script: str = ""


@app.post("/api/say/file")
async def say_file(body: SayFileBody):
    try:
        return await engine.say_file(body.file_name, body.script)
    except RuntimeError as e:
        raise err(409, str(e)) from e


def _files_dir() -> pathlib.Path:
    d = pathlib.Path((appconf.load().get("tts") or {}).get(
        "files_dir", str(ROOT / "audio")))
    d.mkdir(parents=True, exist_ok=True)
    return d


def _song_dirs() -> list[pathlib.Path]:
    return [pathlib.Path(d) for d in ((appconf.load().get("tts") or {}).get("song_dirs") or [])
            if d]


def _song_files() -> list[pathlib.Path]:
    """单曲入歌单(2026-10-30): 不想整目录挂载时, 把具体文件列进 tts.song_files。"""
    raw = ((appconf.load().get("tts") or {}).get("song_files") or [])
    return [pathlib.Path(x) for x in raw if x]


@app.get("/api/tts/files")
async def tts_files():
    """files_dir + song_dirs 全集; song_dirs 的文件带 lib 标记(只读歌单, 上传/删除仍限 files_dir)。"""
    d = _files_dir()
    items = []
    seen = set()
    for f in sorted(d.iterdir()):
        if f.is_file() and f.suffix.lower() in _AUDIO_EXTS:
            items.append({"name": f.name, "size": f.stat().st_size,
                          "mtime": int(f.stat().st_mtime), "lib": "main"})
            seen.add(f.name)
    for sd in _song_dirs():
        if not sd.is_dir():
            continue
        for f in sorted(sd.iterdir()):
            if f.is_file() and f.suffix.lower() in _AUDIO_EXTS and f.name not in seen:
                items.append({"name": f.name, "size": f.stat().st_size,
                              "mtime": int(f.stat().st_mtime), "lib": sd.name})
                seen.add(f.name)
    # 单文件挂载(tts.song_files): 只收点名的, 不牵扯同目录其它文件
    for sf in _song_files():
        if sf.is_file() and sf.suffix.lower() in _AUDIO_EXTS and sf.name not in seen:
            items.append({"name": sf.name, "size": sf.stat().st_size,
                          "mtime": int(sf.stat().st_mtime), "lib": sf.parent.name})
            seen.add(sf.name)
    return {"dir": str(d), "files": items}


_AUDIO_EXTS = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".opus", ".webm"}


def _clean_upload_name(raw: str) -> str:
    """尽量还原真实文件名; 处理四种形态:
    1. 浏览器 FormData 正常 UTF-8 文件名(直接可用)
    2. RFC 2047 编词(PowerShell 5.1 -Form 实测形态): =?utf-8?B?<base64>?=
    3. RFC5987: filename*=utf-8''%E7%82%B9...
    4. __utf-8_B_<base64>__ 包装(部分客户端变体, base64 里 / 和 = 被换成 _)
    还原不了就退回时间戳名, 保证永远是合法音频文件名。"""
    import base64 as _b64
    import urllib.parse as _up
    name = (raw or "").strip()
    m = re.match(r"=\?([\w-]+)\?[Bb]\?([^?]*)\?=$", name)
    if m:
        try:
            dec = _b64.b64decode(m.group(2)).decode(m.group(1).lower(), "replace")
            if dec and dec.isprintable():
                name = dec
        except Exception:
            pass
    m = re.search(r"utf-8''([^;\s]+)", name, re.I)
    if m:
        name = _up.unquote(m.group(1))
    else:
        m = re.match(r"__utf-8_B_(.+?)_{0,4}$", name)
        if m:
            inner = m.group(1)
            for cand in (inner, inner.replace("_", "/")):
                try:
                    pad = cand + "=" * (-len(cand) % 4)
                    dec = _b64.b64decode(pad).decode("utf-8")
                    if dec and dec.isprintable() and not dec.startswith("__utf-8"):
                        name = dec
                        break
                except Exception:
                    continue
    name = re.sub(r"[^\w.\-\u4e00-\u9fff]", "_", pathlib.Path(name).name).strip("_")
    if not name:
        name = f"clip-{int(time.time())}"
    if pathlib.Path(name).suffix.lower() not in _AUDIO_EXTS:
        name += ".wav"           # 扩展名丢了就补; ffmpeg 按 content 解码, 不看扩展名
    return name


@app.post("/api/tts/upload")
async def tts_upload(files: list[UploadFile] = File(...)):
    """批量上传: 浏览器 <input multiple>/webkitdirectory 全部塞进 files 字段。"""
    results = []
    for uf in files:
        name = _clean_upload_name(uf.filename or "")
        data = await uf.read()
        if len(data) > 200 * 1024 * 1024:
            results.append({"file_name": name, "ok": False, "error": "文件过大(>200MB)"})
            continue
        (_files_dir() / name).write_bytes(data)
        results.append({"file_name": name, "ok": True, "size": len(data)})
    return {"ok": True, "count": sum(1 for r in results if r["ok"]), "results": results}


class ImportFolderBody(BaseModel):
    path: str


@app.post("/api/tts/import-folder")
async def tts_import_folder(body: ImportFolderBody):
    """把本机一个文件夹里的歌批量拷进点播目录(递归找音频, 平铺进来, 重名自动加序号)。"""
    src = pathlib.Path(body.path.strip().strip('"')).expanduser()
    if not src.is_dir():
        raise err(400, f"文件夹不存在: {src}")
    dest_dir = _files_dir()
    found: list[pathlib.Path] = []
    for f in src.rglob("*"):
        if f.is_file() and f.suffix.lower() in _AUDIO_EXTS and not f.name.startswith("."):
            found.append(f)
    if not found:
        raise err(400, "该文件夹(含子文件夹)里没有音频文件")

    def do_copy() -> dict:
        imported = skipped = failed = 0
        errs: list[str] = []
        for f in found:
            try:
                dest = dest_dir / f.name
                n = 2
                stem, ext = f.stem, f.suffix.lower()
                while dest.exists() and dest.stat().st_size != f.stat().st_size:
                    dest = dest_dir / f"{stem} ({n}){ext}"   # 同名不同文件 → 加序号, 同名同大小 → 视为重复跳过
                    n += 1
                    if n > 99:
                        break
                if dest.exists() and dest.stat().st_size == f.stat().st_size:
                    skipped += 1
                    continue
                shutil.copy2(f, dest)
                imported += 1
            except Exception as e:  # noqa: BLE001
                failed += 1
                if len(errs) < 5:
                    errs.append(f"{f.name}: {str(e)[:80]}")
        return {"ok": True, "imported": imported, "skipped": skipped,
                "failed": failed, "errors": errs, "dir": str(dest_dir)}

    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, do_copy)


class DanmakuBody(BaseModel):
    text: str
    priority: str = "normal"        # "vip" = 送礼观众的弹幕(优先取件, 守 VIP 间隔)
    answer_only: bool = False       # True = 不复读弹幕, 只把 LLM 回答喂给数字人(托盘关"念弹幕"时)
    nick: str = ""                  # 观众名/内容/平台: 给 LLM 打的标签(2026-10-10)
    content: str = ""
    platform: str = ""
    # ---- 礼物合并感谢(2026-10-19): 采集器送礼时带 kind=gift + 结构化字段, 桥侧攒窗口 ----
    kind: str = ""                  # "" 普通弹幕 / "gift" 礼物事件
    gift_item: str = ""             # 礼物名(小星星/入团卡/跑车…)
    gift_num: int = 1               # 数量
    gift_value: int = 0             # 折算钻(采集器算好)
    say_nick: str = ""              # 采集器已经缩写好的念法(桥侧兜底再缩一次)


@app.post("/api/danmaku")
async def danmaku(body: DanmakuBody):
    """弹幕采集器转发口: 数字人主播模式。
    · Stage B 弹幕→指令: 入指令队列(最新优先, 默认 5s 一跳, 2026-10-13 用户拍板节流),
      worker 取最新一条跑 T0/T2 → 命中静默 type9 / 疑似进确认条; 其余照旧复读+LLM。
    · 默认: 复读弹幕 → 再把 LLM 完整回答喂给数字人
    · answer_only=true: 不复读, 只喂 LLM 回答(标签带上观众名/平台, 互动感更好)
    永远返回 200, 结果在字段里(采集器可无脑转发):
    ok/queued/reason=idle|empty|filtered|latest|vip。"""
    content = body.content or body.text
    # 2026-10-19 礼物合并感谢: 采集器送礼时带 kind=gift → 进窗口, 不走走弹幕播报那条路
    if (body.kind or "").strip().lower() in ("gift", "gifts"):
        return await engine.enqueue_gift({"nick": body.nick, "say_nick": body.say_nick,
                                          "item": body.gift_item, "num": body.gift_num,
                                          "value": body.gift_value, "platform": body.platform})
    try:
        dm_router.enqueue(body.nick, content)
    except Exception:                            # noqa: BLE001
        pass
    # 2026-10-19 用户拍板「动作类弹幕不念、其他照旧」: 命中动作指令的弹幕不再复读原话
    # (观众点的动作, 念出来像在念参数), 但仍照常让 LLM 接话 → 复用 answer_only 这条老通道。
    silent_read = False
    try:
        silent_read = dm_router.looks_like_cmd(content)
    except Exception:                            # noqa: BLE001
        silent_read = False
    return engine.enqueue_danmaku(body.text, body.priority,
                                  answer_only=bool(body.answer_only or silent_read),
                                  nick=body.nick, content=body.content,
                                  platform=body.platform)


class DeleteFileBody(BaseModel):
    file_name: str


@app.post("/api/tts/delete")
async def tts_delete(body: DeleteFileBody):
    if not _FILE_RE.match(body.file_name or ""):
        raise err(400, "file_name 非法")
    p = _files_dir() / body.file_name
    if p.is_file():
        p.unlink()
        return {"ok": True, "deleted": body.file_name}
    raise err(404, f"不存在: {body.file_name}")


# ───────────────────────── 声音 ─────────────────────────

@app.get("/api/tts/voices")
async def tts_voices():
    c = appconf.load().get("tts") or {}
    voices = engine._voices()
    return {"current": c.get("voice", ""),
            "voices": [{"name": k, "label": v.get("label", k), "kind": v.get("kind")}
                       for k, v in sorted(voices.items())],
            "active_base": engine.tts.active_base()}


class VoiceBody(BaseModel):
    name: str


@app.post("/api/tts/voice")
async def tts_set_voice(body: VoiceBody):
    voices = engine._voices()
    if body.name not in voices:
        raise err(400, f"音色不存在: {body.name}")
    appconf.patch({"tts": {"voice": body.name}})
    return {"ok": True, "voice": body.name}


class PreviewBody(BaseModel):
    text: str
    voice: str = ""


@app.post("/api/tts/preview")
async def tts_preview(body: PreviewBody):
    voices = engine._voices()
    preset = voices.get(body.voice) or engine._voice_preset()
    try:
        pcm = await engine.tts.synth_pcm(body.text.strip() or "你好，这是音色试听。", preset)
    except RuntimeError as e:
        raise err(502, str(e)) from e
    return Response(content=audio.wav_bytes(pcm), media_type="audio/wav",
                    headers=NO_CACHE)


# ───────────────────────── 设置 ─────────────────────────

_EDGE_VOICE_ZH = "zh-CN-XiaoxiaoNeural"
_EDGE_VOICE_EN = "en-US-JennyNeural"


def _normalize_reply_lang(lang) -> str:
    s = str(lang or "zh").strip().lower()
    return s if s in ("zh", "en") else "zh"


def _sync_edge_voice_for_reply_lang(merged: dict) -> dict:
    """reply_lang 切换时：仅当 edge_voice 仍是语种默认族时，自动跟到对应 Neural 音色。
    不覆盖用户自选的非 zh-/en- 音色或克隆预设名。"""
    llm = merged.get("llm") or {}
    lang = _normalize_reply_lang(llm.get("reply_lang"))
    tts = merged.get("tts") or {}
    if tts_provider(tts) != "edge":
        return merged
    ev = str(tts.get("edge_voice") or "").strip()
    want = _EDGE_VOICE_EN if lang == "en" else _EDGE_VOICE_ZH
    # 空、或仍是对方语种默认族 → 可跟随；其它自定义音色不动
    follow = (not ev) or ev.startswith("zh-CN-") or ev.startswith("zh-") or ev.startswith("en-")
    if not follow or ev == want:
        return merged
    if lang == "en" and (not ev or ev.startswith("zh")):
        return appconf.patch({"tts": {"edge_voice": want}})
    if lang == "zh" and (not ev or ev.startswith("en")):
        return appconf.patch({"tts": {"edge_voice": want}})
    return merged


def _refresh_engine_tts(merged: dict) -> None:
    c = merged.get("tts") or {}
    if getattr(engine.tts, "provider", "omnivoice") != tts_provider(c):
        engine.tts = build_tts(c)
        return
    engine.tts.cfg_base = (c.get("omnivoice_base") or "").rstrip("/")
    if hasattr(engine.tts, "default_voice"):
        engine.tts.default_voice = str(c.get("edge_voice") or getattr(engine.tts, "default_voice", ""))


@app.get("/api/settings")
async def settings_get():
    return appconf.public()


@app.post("/api/settings")
async def settings_post(body: dict):
    body = dict(body or {})
    # 规范化直播语言
    if isinstance(body.get("llm"), dict) and "reply_lang" in body["llm"]:
        body["llm"] = dict(body["llm"])
        body["llm"]["reply_lang"] = _normalize_reply_lang(body["llm"].get("reply_lang"))
    merged = appconf.patch(body)
    if isinstance(body.get("llm"), dict) and "reply_lang" in body["llm"]:
        merged = _sync_edge_voice_for_reply_lang(merged)
    # 引擎里的 TTS 基址 / edge 默认音色跟随配置
    _refresh_engine_tts(merged)
    return {"ok": True, "settings": appconf.public()}


@app.post("/api/settings/reload")
async def settings_reload():
    appconf.reload()
    c = appconf.load().get("tts") or {}
    if getattr(engine.tts, "provider", "omnivoice") != tts_provider(c):
        engine.tts = build_tts(c)          # 手改 config.json 后热切 provider 也生效
    return {"ok": True, "settings": appconf.public()}


# ───────────────────────── 关联直播间(弹幕采集 danmaku/config.json) ─────────────────────────
# 舞台页填写房间号 → 写入 Digitalhuman/danmaku/config.json；朗读器/采集按此连接平台。

def _danmaku_conf_path() -> pathlib.Path:
    return pathlib.Path(__file__).resolve().parent.parent.parent / "danmaku" / "config.json"


def _danmaku_conf_read() -> dict:
    import json as _json
    p = _danmaku_conf_path()
    if not p.exists():
        ex = p.with_name("config.example.json")
        if ex.exists():
            try:
                return _json.loads(ex.read_text(encoding="utf-8")) or {}
            except Exception:                                 # noqa: BLE001
                pass
        return {}
    try:
        return _json.loads(p.read_text(encoding="utf-8")) or {}
    except Exception:                                         # noqa: BLE001
        return {}


def _danmaku_conf_write(conf: dict) -> None:
    import json as _json
    p = _danmaku_conf_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    bak = p.with_suffix(".json.bak")
    try:
        if p.exists():
            bak.write_text(p.read_text(encoding="utf-8"), encoding="utf-8")
    except Exception:                                         # noqa: BLE001
        pass
    tmp = p.with_suffix(".json.tmp")
    tmp.write_text(_json.dumps(conf, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(p)


def _live_rooms_public(conf: dict | None = None) -> dict:
    c = conf if conf is not None else _danmaku_conf_read()
    dy = c.get("douyin") or {}
    bili = c.get("bilibili") or {}
    yt = c.get("youtube") or {}
    return {
        "path": str(_danmaku_conf_path()),
        "douyin": {
            "enabled": bool(dy.get("enabled", True)),
            "room_id": str(dy.get("room_id") or "").strip(),
        },
        "bilibili": {
            "enabled": bool(bili.get("enabled", False)),
            "room_id": str(bili.get("room_id") or "").strip(),
        },
        "youtube": {
            "enabled": bool(yt.get("enabled", False)),
            "channel": str(yt.get("channel") or "").strip(),
            "video_id": str(yt.get("video_id") or "").strip(),
        },
    }


@app.get("/api/live-rooms")
async def live_rooms_get():
    return {"ok": True, **_live_rooms_public()}


@app.post("/api/live-rooms")
async def live_rooms_post(body: dict):
    """深合并房间绑定字段到 danmaku/config.json（不碰 cookie 等敏感项的明文覆盖）。"""
    cur = _danmaku_conf_read()
    body = body or {}

    def _merge_plat(key: str, fields: tuple[str, ...]) -> None:
        patch = body.get(key)
        if not isinstance(patch, dict):
            return
        base = dict(cur.get(key) or {})
        for f in fields:
            if f not in patch:
                continue
            v = patch[f]
            if f == "enabled":
                base[f] = bool(v)
            else:
                base[f] = str(v or "").strip()
        cur[key] = base

    _merge_plat("douyin", ("enabled", "room_id"))
    _merge_plat("bilibili", ("enabled", "room_id"))
    _merge_plat("youtube", ("enabled", "channel", "video_id"))
    # 首次保存时补默认骨架，避免只有房间号缺其它键
    cur.setdefault("douyin", {}).setdefault("ws_base", "ws://127.0.0.1:1089")
    cur.setdefault("douyin", {}).setdefault("auto_start", True)
    _danmaku_conf_write(cur)
    return {"ok": True, **_live_rooms_public(cur)}


# ───────────────────────── 专属会员(2026-11-01) ─────────────────────────
# data/patrons.json: 手动维护的会员名单; 进场时由 reader 转发过来 → 播欢迎词。

class PatronJoinBody(BaseModel):
    nick: str = ""
    uid: str = ""
    note: str = ""


class PatronsSaveBody(BaseModel):
    items: list = []


def _patrons_path() -> pathlib.Path:
    d = pathlib.Path(__file__).resolve().parent.parent / "data"
    d.mkdir(parents=True, exist_ok=True)
    return d / "patrons.json"


def _patrons_read() -> dict:
    import json as _json
    try:
        d = _json.loads(_patrons_path().read_text(encoding="utf-8")) or {}
    except Exception:                                    # noqa: BLE001
        d = {}
    if not isinstance(d.get("items"), list):
        d["items"] = []
    return d


@app.get("/api/patrons")
async def patrons_list():
    d = _patrons_read()
    return {"ok": True, "items": d["items"], "path": str(_patrons_path()),
            "state": {"welcomed": len(engine._patron_welcomed), "count": engine._patron_welcomes}}


@app.get("/api/patrons/ids")
async def patrons_ids():
    """给 reader 用: 只要昵称列表(进场时本地比对, 避免全量转发进场事件)。"""
    items = _patrons_read()["items"]
    return {"nicks": [str(x.get("nick") or "").strip() for x in items if x.get("nick")],
            "uids": [str(x.get("uid") or "").strip() for x in items if x.get("uid")]}


@app.post("/api/patrons/save")
async def patrons_save(body: PatronsSaveBody):
    items = []
    for x in (body.items or []):
        if not isinstance(x, dict):
            continue
        nick = str(x.get("nick") or "").strip()
        if not nick:
            continue
        items.append({"nick": nick,
                      "alias": str(x.get("alias") or "").strip(),
                      "note": str(x.get("note") or "").strip(),
                      "since": str(x.get("since") or time.strftime("%Y-%m-%d"))})
    import json as _json
    _patrons_path().write_text(_json.dumps({"items": items}, ensure_ascii=False, indent=2),
                               encoding="utf-8")
    return {"ok": True, "count": len(items)}


@app.post("/api/patron/join")
async def patron_join(body: PatronJoinBody):
    """reader 转发: 名单里的会员进场 → 播欢迎词。"""
    nick = (body.nick or "").strip()
    if not nick:
        raise err(400, "nick 为空")
    items = _patrons_read()["items"]
    hit = next((x for x in items
                if str(x.get("nick") or "").strip() == nick
                or (body.uid and str(x.get("uid") or "").strip() == body.uid)), None)
    if not hit:
        return {"ok": True, "skipped": "not_patron"}
    if engine.phase != "live":
        return {"ok": True, "skipped": "idle"}
    r = await engine.welcome_patron(nick, uid=body.uid, note=body.note or hit.get("note") or "")
    return r


@app.post("/api/patron/welcome")
async def patron_welcome(body: PatronJoinBody):
    """手动测试: 强制给某个名字播一句欢迎词。"""
    if engine.phase != "live":
        raise err(409, "先连线再试")
    return await engine.welcome_patron((body.nick or "").strip(),
                                       uid=body.uid, note=body.note)


# ───────────────────────── 固定编排(2026-11-01) ─────────────────────────
# data/choreo.json: 多组动作序列 + 组内间隔 + 组间间隔。桥侧调度(不依赖页面)。

class ChoreoSaveBody(BaseModel):
    groups: list = []
    step_gap_s: float = 2.0
    group_gap_s: float = 15.0
    step_order: str = "random"     # random=组内随机 / order=按顺序


class ChoreoRunBody(BaseModel):
    group_id: str = ""


def _choreo_path() -> pathlib.Path:
    d = pathlib.Path(__file__).resolve().parent.parent / "data"
    d.mkdir(parents=True, exist_ok=True)
    return d / "choreo.json"


def _choreo_read() -> dict:
    import json as _json
    f = _choreo_path()
    try:
        d = _json.loads(f.read_text(encoding="utf-8")) or {}
    except Exception:                                    # noqa: BLE001
        d = {}
    d.setdefault("enabled", False)
    d.setdefault("step_gap_s", 2)
    d.setdefault("group_gap_s", 15)
    d.setdefault("groups", [])
    return d


def _choreo_write(d: dict) -> dict:
    import json as _json
    _choreo_path().write_text(_json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    # 引擎按 mtime 热读, 写完把缓存失效
    engine._choreo_cfg_mtime = -1.0
    return d


@app.get("/api/choreo")
async def choreo_get():
    d = _choreo_read()
    d["state"] = {
        "running": engine._choreo_enabled,
        "group": engine._choreo_group,
        "step": engine._choreo_step,
        "runs": engine._choreo_runs,
    }
    d["path"] = str(_choreo_path())
    return d


@app.post("/api/choreo/save")
async def choreo_save(body: ChoreoSaveBody):
    d = _choreo_read()
    d["groups"] = body.groups or []
    d["step_gap_s"] = max(0.5, float(body.step_gap_s or 2))
    d["group_gap_s"] = max(1.0, float(body.group_gap_s or 15))
    d["step_order"] = "order" if str(body.step_order).lower() == "order" else "random"
    _choreo_write(d)
    return {"ok": True, "groups": len(d["groups"]),
            "steps": sum(len(g.get("steps") or []) for g in d["groups"])}


@app.post("/api/choreo/start")
async def choreo_start():
    d = _choreo_read()
    groups = [g for g in (d.get("groups") or []) if (g.get("steps") or [])]
    if not groups:
        raise err(400, "编排里还没有动作组，先建一组")
    if engine.phase != "live":
        raise err(409, "先连线再开编排")
    if getattr(engine, "_song_random_on", False):
        pass
    engine._choreo_enabled = True
    engine._choreo_runs = 0
    engine._choreo_group = ""
    engine._choreo_step = 0
    print(f"[choreo] 已启动 · {len(groups)} 组 · 组内 {d.get('step_gap_s')}s / 组间 {d.get('group_gap_s')}s",
          flush=True)
    return {"ok": True, "groups": len(groups)}


@app.post("/api/choreo/stop")
async def choreo_stop():
    engine._choreo_enabled = False
    print("[choreo] 已停止", flush=True)
    return {"ok": True, "runs": engine._choreo_runs}


@app.post("/api/choreo/run_once")
async def choreo_run_once(body: ChoreoRunBody):
    """试跑某一组(不进循环, 方便调参数)。"""
    d = _choreo_read()
    g = next((x for x in (d.get("groups") or []) if str(x.get("id")) == body.group_id), None)
    if not g:
        raise err(404, f"没有这个动作组: {body.group_id}")
    if engine.phase != "live":
        raise err(409, "先连线再试跑")
    gap = float(d.get("step_gap_s") or 2)
    try:
        min_gap = max(0.0, float((appconf.load().get("action") or {}).get("choreo_min_gap_s", 0)))
    except Exception:                                    # noqa: BLE001
        min_gap = 0.0
    n = 0
    loop = asyncio.get_running_loop()
    _steps = [x for x in (g.get("steps") or []) if str(x.get("cmd") or "").strip()]
    _order = str(g.get("order") or d.get("step_order") or "random").lower()
    if _order == "random" and len(_steps) > 1:
        import random as _r
        _steps = _r.sample(_steps, len(_steps))
    for st in _steps:
        text = str(st.get("cmd") or "").strip()
        if not text:
            continue
        # 与循环模式一致: 相邻两次发送至少间隔 min_gap, 免得堆在 Vidu 侧
        if min_gap > 0:
            _w = getattr(engine, "_act_last", 0.0) + min_gap - loop.time()
            while _w > 0:
                await asyncio.sleep(min(0.2, _w))
                _w = getattr(engine, "_act_last", 0.0) + min_gap - loop.time()
        try:
            await engine.cmd(text, source="choreo")
            n += 1
            print(f"[choreo] 试跑 {n}/{len(g.get('steps') or [])} → {text}", flush=True)
        except Exception as e:                           # noqa: BLE001
            raise err(400, f"第 {n + 1} 条发送失败: {str(e)[:100]}") from e
        await asyncio.sleep(max(0.3, float(st.get("gap_s") or gap)))
    return {"ok": True, "sent": n, "group": g.get("name") or g.get("id")}


# ───────────────────────── 人设库(2026-10-29) ─────────────────────────
# 多套人设并存: personas/<id>.json; config.llm.persona 指向当前那套。
# llm.py 的 system_prompt() 会优先读它 —— 切人设不用改 config 里那一大段 prompt。

class PersonaSelBody(BaseModel):
    id: str = ""


class PersonaSaveBody(BaseModel):
    id: str = ""
    name: str = ""
    tagline: str = ""
    voice: str = ""
    avatar_note: str = ""
    system_prompt: str = ""


@app.get("/api/personas")
async def personas_list():
    from . import personas as _per
    conf = appconf.load()
    cur = _per.active_id(conf)
    items = [_per.brief(d) for d in _per.load_all()]
    act = _per.get(cur) if cur else None
    return {"ok": True, "active": cur, "items": items,
            "dir": str(_per.DIR),
            # 当前人设的完整提示词 —— 设置里那个「人设 system」文本框要显示它,
            # 否则会一直显示旧的全局 llm.system_prompt(表现为"选了小汐还写着小雅")
            "prompt": (act or {}).get("system_prompt") or "",
            "prompt_chars": len((act or {}).get("system_prompt") or "")}


@app.post("/api/personas/select")
async def personas_select(body: PersonaSelBody):
    from . import personas as _per
    pid = (body.id or "").strip()
    d = _per.get(pid)
    if not d:
        raise err(404, f"人设不存在: {pid}")
    appconf.patch({"llm": {"persona": pid}})
    print(f"[persona] 已切换到 {pid}（{d.get('name')}）· {len(d.get('system_prompt') or '')} 字", flush=True)
    # 提示词换了 → 之前的对话记忆没意义了, 清掉免得串味
    try:
        engine.llm.reset_history()
    except Exception:                            # noqa: BLE001
        pass
    return {"ok": True, "active": pid, "name": d.get("name"), "chars": len(d.get("system_prompt") or "")}


@app.post("/api/personas/save")
async def personas_save(body: PersonaSaveBody):
    from . import personas as _per
    try:
        d = _per.save(body.id, body.model_dump())
    except ValueError as e:
        raise err(400, str(e)) from e
    return {"ok": True, "persona": _per.brief(d)}


@app.delete("/api/personas/{pid}")
async def personas_delete(pid: str):
    from . import personas as _per
    if _per.active_id(appconf.load()) == pid:
        raise err(409, "不能删当前正在用的人设，先切到别的")
    ok = _per.delete(pid)
    if not ok:
        raise err(404, f"人设不存在: {pid}")
    return {"ok": True, "deleted": pid}


# ───────────────────────── 动作库 ─────────────────────────

@app.get("/api/actions/libs")
async def actions_libs():
    _configure_vu()                      # 空闲态也要注入 key(否则 _headers KeyError: api_key → 500)
    try:
        return await vu.list_action_libraries()
    except RuntimeError as e:
        raise err(502, str(e)) from e


class LibBody(BaseModel):
    name: str
    description: str = ""


@app.post("/api/actions/libs")
async def actions_libs_create(body: LibBody):
    _configure_vu()
    try:
        return await vu.create_action_library(body.name.strip(), body.description.strip())
    except RuntimeError as e:
        raise err(502, str(e)) from e


@app.delete("/api/actions/libs/{lib_id}")
async def actions_libs_delete(lib_id: str):
    _configure_vu()
    try:
        return await vu.delete_action_library(lib_id)
    except RuntimeError as e:
        raise err(502, str(e)) from e


@app.get("/api/actions/libs/{lib_id}/actions")
async def actions_list(lib_id: str):
    _configure_vu()
    try:
        return await vu.list_actions(lib_id)
    except RuntimeError as e:
        raise err(502, str(e)) from e


class ActionBody(BaseModel):
    name: str
    description: str


@app.post("/api/actions/libs/{lib_id}/actions")
async def actions_create(lib_id: str, body: ActionBody):
    _configure_vu()
    try:
        return await vu.create_action(lib_id, body.name.strip(), body.description.strip())
    except RuntimeError as e:
        raise err(502, str(e)) from e


@app.delete("/api/actions/libs/{lib_id}/actions/{action_id}")
async def actions_delete(lib_id: str, action_id: str):
    _configure_vu()
    try:
        return await vu.delete_action(lib_id, action_id)
    except RuntimeError as e:
        raise err(502, str(e)) from e


# ───────────────────────── 形象资产库(实时版同款) ─────────────────────────

def _avatar_item(it: dict) -> dict:
    return {"id": str(it.get("id") or ""),
            "name": it.get("name") or ("形象" + str(it.get("id"))[-4:]),
            "image": it.get("image_uri") or "", "status": it.get("status") or "",
            "created_at": it.get("created_at") or ""}


# ───────────────────────── 参考图(type11 prompt_operation) ─────────────────────────
# 2026-10-17 接入(交接笔记): 会话内发 type=11 就能换装 / 拿起指定商品 / 换背景,
# **同一条会话、1 积分/秒不变、信令不额外计费**。三条实测铁律:
#   ① 成功**没有回执**(数秒内画面自己变), 失败才回 type=14; 服务端**不去重** → 别重发
#   ② 换装**不要传 kind**、图里**不能有人脸**; 商品 kind=object; 背景 kind=background
#   ③ 上一张还挂着时新切换常静默不生效 → 先 remove 再等 15~20s(页面已自动这么做)

REFS_DIR = ROOT / "refs"


def _ctype_of(p: pathlib.Path) -> str:
    import mimetypes
    return mimetypes.guess_type(str(p))[0] or "image/jpeg"


def _decode_data_url(uri: str) -> tuple[bytes, str] | None:
    """data:image/png;base64,xxx → (bytes, ctype); 不是 data URL 返回 None。"""
    m = re.match(r"^data:(image/[\w.+-]+)?;base64,(.*)$", uri, re.S | re.I)
    if not m:
        return None
    ctype = (m.group(1) or "image/jpeg").lower()
    try:
        return base64.b64decode(m.group(2), validate=False), ctype
    except Exception:  # noqa: BLE001
        return None


class PromptImage(BaseModel):
    image_uri: str = ""      # ssupload:?id=… 短链 / data:image/*;base64,… / https 公网地址
    ref_name: str = ""       # 或 refs/ 里的文件名(端点内上传拿短链)
    image_id: str = ""       # 留空自动生成; 单次内不可重复
    kind: str = ""           # object / background；**换装请留空**(实测更稳)
    user_text: str = ""      # 自然语言描述, 很关键: 「给数字人换上这件毛衣」


class PromptBody(BaseModel):
    op_type: str = "switch"
    images: list[PromptImage] = []


async def _upload_local(p: pathlib.Path) -> str:
    """本机图片 → 三步上传拿 ssupload 短链(平台才取得到)。"""
    _configure_vu()
    try:
        return await vu.upload_bytes(p.read_bytes(), _ctype_of(p))
    except RuntimeError as e:
        raise err(502, f"参考图上传失败: {str(e)[:160]}") from e


async def _prepare_uri(it: PromptImage, idx: int) -> str:
    """把一张参考图变成**服务端取得到**的地址。

    ⚠️ 2026-10-17 事故: 用户把 Explorer「复制路径」的 `"C:\\...\\扇子.jpg"` 粘进了地址框,
        旧代码**不校验就放行** → Vidu 回 prompt_operation_ack success=false、画面不变。
        现在: 引号自动剥掉; **本机绝对路径直接读盘上传成短链**; 认不出的地址一律 400 说清支持哪些形式。"""
    raw = (it.image_uri or "").strip().strip('"').strip("'").strip()
    if not raw and (it.ref_name or "").strip():
        p = REFS_DIR / pathlib.Path(it.ref_name.strip()).name       # 防目录穿越
        if not p.is_file():
            raise err(404, f"refs/ 里没有 {it.ref_name}")
        return await _upload_local(p)
    if not raw:
        raise err(400, "每张参考图都要有 image_uri 或 ref_name")
    if raw.startswith("data:"):
        dec = _decode_data_url(raw)
        if not dec:
            raise err(400, f"第 {idx + 1} 张 data URL 解析失败")
        data, ctype = dec
        _configure_vu()
        try:
            return await vu.upload_bytes(data, ctype)                # 转短链: 不受 WS 16MB 限制
        except RuntimeError as e:
            raise err(502, f"参考图上传失败: {str(e)[:160]}") from e
    # 本机文件路径(绝对路径 / UNC / file://) → 读盘上传
    if re.match(r"^[A-Za-z]:[\\/]", raw) or raw.startswith("\\\\") or raw.startswith("file://"):
        p = pathlib.Path(raw[len("file://"):] if raw.startswith("file://") else raw)
        if not p.is_absolute():
            p = REFS_DIR / p.name
        if not p.is_file():
            raise err(404, f"本机找不到这个文件: {p}")
        return await _upload_local(p)
    if raw.startswith(("http://127.0.0.1", "http://localhost")):
        raise err(400, "平台取不到本机回环地址, 请用 ssupload 短链 / data URL / 公网地址 / 本机文件路径")
    if raw.startswith("ssupload:") or raw.startswith(("http://", "https://")):
        return raw
    raise err(400, "参考图地址不支持（支持: 本机文件路径 / refs 文件名 / ssupload 短链 / data:base64 / 公网 http(s)）")


@app.get("/api/prompt")
async def prompt_state():
    """当前参考图状态(给页面显示"已挂什么")。"""
    return {"ok": True, **engine.prompt_state()}


@app.post("/api/prompt")
async def prompt_op(body: PromptBody):
    """会话内切换/清除参考图(type=11): 换装 / 拿起指定商品 / 换背景。"""
    op = (body.op_type or "switch").strip().lower()
    if op == "remove":
        try:
            return await engine.prompt_op([], "remove", holder="manual", force=True, cool_s=0)
        except RuntimeError as e:
            raise err(409, str(e)) from e
    if op != "switch":
        raise err(400, "op_type 只支持 switch / remove")
    if not body.images:
        raise err(400, "switch 至少需要 1 张参考图")
    if len(body.images) > 3:
        raise err(400, "单次最多 3 张参考图")
    used: set[str] = set()
    images: list[dict] = []
    now = int(time.time())
    for i, it in enumerate(body.images):
        uri = await _prepare_uri(it, i)
        iid = (it.image_id or "").strip() or f"ref-{now}-{i + 1}"
        if iid in used:
            raise err(400, f"image_id 单次内不可重复: {iid}")
        used.add(iid)
        item: dict = {"image_uri": uri, "image_id": iid[:128]}
        if (it.kind or "").strip():
            item["kind"] = it.kind.strip().lower()
        if (it.user_text or "").strip():
            item["user_text"] = it.user_text.strip()[:200]
        images.append(item)
    try:
        return await engine.prompt_op(images, "switch", holder="manual", force=True)
    except RuntimeError as e:
        msg = str(e)
        raise err(409 if ("占用" in msg or "冷却" in msg) else 502, msg) from e


@app.get("/api/refs")
async def refs_list():
    """refs/ 目录里可用的参考图(商品图/服装图/背景图放这儿, /api/prompt 用 ref_name 引用)。"""
    REFS_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for p in sorted(REFS_DIR.iterdir()):
        if p.is_file() and p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"):
            if p.name.startswith("_"):
                continue
            items.append({"name": p.name, "size": p.stat().st_size})
    return {"ok": True, "dir": str(REFS_DIR), "items": items}


# ───────────────────────── 固定直播背景(S3 kind=background) ─────────────────────────

def _bg_file_path(name: str = "") -> pathlib.Path | None:
    safe = pathlib.Path((name or "").strip() or "live-studio-bg.jpg").name
    if not safe or safe.startswith(".") or ".." in safe:
        return None
    for base in (REFS_DIR, ROOT / "assets" / "commerce", ROOT / "assets"):
        p = base / safe
        if p.is_file() and p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"):
            return p
    return None


@app.get("/api/background")
async def background_get():
    """当前背景配置 + 本场挂载状态。"""
    cfg = dict((appconf.load().get("background") or {}))
    name = (cfg.get("ref_name") or "live-studio-bg.jpg").strip()
    p = _bg_file_path(name)
    st = engine.prompt_state().get("background") or {}
    return {
        "ok": True,
        "enabled": bool(cfg.get("enabled", True)),
        "ref_name": name,
        "has_file": bool(p),
        "preview_url": f"/api/background/preview?t={int(p.stat().st_mtime) if p else 0}",
        "apply_on_start": bool(cfg.get("apply_on_start", True)),
        "reapply_after_avatar_switch": bool(cfg.get("reapply_after_avatar_switch", True)),
        "user_text": (cfg.get("user_text") or ""),
        "session": st,
        "model": (appconf.load().get("model") or engine.model or ""),
    }


@app.get("/api/background/preview")
async def background_preview():
    cfg = appconf.load().get("background") or {}
    p = _bg_file_path((cfg.get("ref_name") or "live-studio-bg.jpg"))
    if not p:
        raise err(404, "还没有背景图")
    return FileResponse(p, media_type=_ctype_of(p))


class BackgroundBody(BaseModel):
    enabled: bool | None = None
    ref_name: str | None = None
    user_text: str | None = None
    apply_on_start: bool | None = None
    reapply_after_avatar_switch: bool | None = None
    apply_now: bool = False


@app.post("/api/background")
async def background_post(body: BackgroundBody):
    """更新背景开关/文案；可选立刻在直播中挂上或卸掉。"""
    patch: dict = {}
    if body.enabled is not None:
        en = bool(body.enabled)
        patch["enabled"] = en
        # 关开关时一并关掉开播/换装后自动挂，避免「关了又被重挂」
        if not en:
            patch["apply_on_start"] = False
            patch["reapply_after_avatar_switch"] = False
        elif body.apply_on_start is None and body.reapply_after_avatar_switch is None:
            patch["apply_on_start"] = True
            patch["reapply_after_avatar_switch"] = True
    if body.ref_name is not None:
        name = pathlib.Path(body.ref_name.strip()).name
        if name and not _bg_file_path(name):
            raise err(404, f"refs/ 里没有 {name}")
        patch["ref_name"] = name
    if body.user_text is not None:
        patch["user_text"] = (body.user_text or "")[:200]
    if body.apply_on_start is not None:
        patch["apply_on_start"] = bool(body.apply_on_start)
    if body.reapply_after_avatar_switch is not None:
        patch["reapply_after_avatar_switch"] = bool(body.reapply_after_avatar_switch)
    if patch:
        appconf.patch({"background": patch})
        if "ref_name" in patch:
            engine._bg_cached_uri = ""
            engine._bg_active = False
    applied = None
    if body.apply_now:
        en_now = bool((appconf.load().get("background") or {}).get("enabled", True))
        try:
            if en_now:
                applied = await engine.apply_session_background(reason="manual", force=True)
            else:
                applied = await engine.clear_session_background(reason="manual_off")
        except RuntimeError as e:
            raise err(409 if "会话" in str(e) else 502, str(e)) from e
    return {"ok": True, "settings": (appconf.public().get("background") or {}),
            "applied": applied}


@app.post("/api/background/upload")
async def background_upload(file: UploadFile = File(...)):
    """上传并设为固定直播背景；直播中会清缓存，下次开播/点重挂生效。"""
    raw = await file.read()
    if not raw:
        raise err(400, "空文件")
    if len(raw) > 12 * 1024 * 1024:
        raise err(400, "背景图太大（>12MB）")
    ctype = (file.content_type or "").lower()
    if ctype and not ctype.startswith("image/"):
        raise err(400, "只支持图片")
    name = pathlib.Path(file.filename or "live-bg.jpg").name
    ext = pathlib.Path(name).suffix.lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".jpg"
        name = "live-custom-bg.jpg"
    else:
        name = f"live-custom-bg{ext}"
    REFS_DIR.mkdir(parents=True, exist_ok=True)
    dest = REFS_DIR / name
    dest.write_bytes(raw)
    appconf.patch({"background": {
        "enabled": True,
        "ref_name": name,
        "image_uri": "",
        "apply_on_start": True,
        "reapply_after_avatar_switch": True,
    }})
    engine._bg_cached_uri = ""
    engine._bg_active = False
    applied = None
    if engine._ws_ok():
        try:
            applied = await engine.apply_session_background(reason="upload", force=True)
        except Exception as e:  # noqa: BLE001
            applied = {"ok": False, "error": str(e)[:120]}
    return {
        "ok": True,
        "ref_name": name,
        "preview_url": f"/api/background/preview?t={int(dest.stat().st_mtime)}",
        "applied": applied,
    }


# ───────────────────────── 带货服装目录(commerce) ─────────────────────────
COMMERCE_CATALOG = ROOT / "data" / "commerce-outfits.json"
COMMERCE_ASSETS = ROOT / "assets" / "commerce"


def _load_commerce() -> dict:
    if not COMMERCE_CATALOG.is_file():
        return {"title": "", "outfits": [], "switch_wait_seconds": 16}
    try:
        import json as _json
        return _json.loads(COMMERCE_CATALOG.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        raise err(500, f"带货目录读取失败: {e}") from e


def _save_commerce(data: dict) -> None:
    """原子写入带货目录 JSON（面向客户可配置，不改代码）。"""
    import json as _json
    COMMERCE_CATALOG.parent.mkdir(parents=True, exist_ok=True)
    COMMERCE_ASSETS.mkdir(parents=True, exist_ok=True)
    tmp = COMMERCE_CATALOG.with_suffix(".tmp")
    tmp.write_text(_json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(COMMERCE_CATALOG)


def _commerce_asset(name: str) -> pathlib.Path | None:
    """只允许纯文件名, 优先 assets/commerce, 其次 refs/。"""
    safe = pathlib.Path(name).name
    if safe != name or not safe or safe.startswith(".") or ".." in name:
        return None
    for base in (COMMERCE_ASSETS, REFS_DIR):
        p = base / safe
        if p.is_file() and p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"):
            return p
    return None


def _commerce_prepare_label(status: str, *, avatar_ready: bool, dress_ready: bool = False) -> str:
    st = (status or "").strip().lower()
    if st == "ready" and avatar_ready:
        return "可直播"
    if st == "preparing":
        return "生成造型中…"
    if st == "failed":
        return "生成失败·点重试"
    if avatar_ready:
        return "可直播"
    return "请上传试穿照"


def _commerce_outfits_payload(data: dict | None = None) -> dict:
    data = data or _load_commerce()
    outfits = []
    for it in data.get("outfits") or []:
        row = dict(it)
        dress = str(row.get("ref_dress") or "")
        preview = str(row.get("ref_preview") or "")
        aid = str(row.get("avatar_id") or "").strip()
        st = str(row.get("prepare_status") or "").strip().lower()
        row["dress_ready"] = bool(_commerce_asset(dress)) if dress else False
        row["preview_ready"] = bool(_commerce_asset(preview)) if preview else False
        row["avatar_ready"] = bool(aid) and st == "ready"
        if not st:
            st = "ready" if row["avatar_ready"] else ("none" if not row["preview_ready"] else "none")
            row["prepare_status"] = st
        mode = str(data.get("dress_mode") or "avatar").strip().lower()
        garment_first = mode in ("garment", "garment_only", "soft")
        row["live_ready"] = bool(row["avatar_ready"]) or (
            garment_first and row["dress_ready"])
        # avatar 硬切：需形象就绪；garment：有无人脸换装图即可
        row["can_dress"] = bool(row["dress_ready"]) if garment_first else bool(row["avatar_ready"])
        if (not garment_first) and row["avatar_ready"]:
            row["status_label"] = "可直播(整形象硬切)"
        elif garment_first and row["dress_ready"]:
            row["status_label"] = "可试穿(只换衣)"
        else:
            row["status_label"] = _commerce_prepare_label(
                st, avatar_ready=row["avatar_ready"], dress_ready=row["dress_ready"])
        outfits.append(row)
    outfits.sort(key=lambda x: int(x.get("order") or 0))
    return {
        "ok": True,
        "title": data.get("title") or "",
        "avatar_note": data.get("avatar_note") or "",
        "opening": data.get("opening") or "",
        "closing": data.get("closing") or "",
        "auto_start": bool(data.get("auto_start", True)),
        "speech_rate": data.get("speech_rate") or "+32%",
        "switch_wait_seconds": int(data.get("switch_wait_seconds") or 16),
        "dress_mode": str(data.get("dress_mode") or "avatar"),
        "dress_fallback_garment": bool(data.get("dress_fallback_garment", True)),
        "dress_fallback_avatar": bool(data.get("dress_fallback_avatar", False)),
        "avatar_outfit_id": data.get("avatar_outfit_id") or "",
        "koubo_script": "koubo/scripts/outfit-showcase.txt",
        "beginner_mode": True,
        "outfits": outfits,
    }


# 小白模式：上传试穿照后后台建形象（同 id 不并发）
_OUTFIT_PREP_TASKS: dict[str, asyncio.Task] = {}


def _patch_outfit_fields(oid: str, **fields) -> dict | None:
    data = _load_commerce()
    outfits = list(data.get("outfits") or [])
    hit = next((x for x in outfits if str(x.get("id")) == oid), None)
    if not hit:
        return None
    for k, v in fields.items():
        hit[k] = v
    data["outfits"] = outfits
    _save_commerce(data)
    return hit


async def _prepare_outfit_avatar(oid: str) -> None:
    """上传试穿照 → create_avatar → 轮询 success。用户只看到「生成造型中→可直播」。"""
    oid = (oid or "").strip()
    try:
        data = _load_commerce()
        hit = next((x for x in (data.get("outfits") or []) if str(x.get("id")) == oid), None)
        if not hit:
            return
        preview = str(hit.get("ref_preview") or "")
        p = _commerce_asset(preview)
        if not p:
            _patch_outfit_fields(oid, prepare_status="failed",
                                 prepare_error="找不到试穿照，请重新上传")
            return
        # 轻校验：能打开、别太小
        try:
            from PIL import Image
            im = Image.open(p)
            w, h = im.size
            if min(w, h) < 256:
                _patch_outfit_fields(
                    oid, prepare_status="failed",
                    prepare_error="图片太小，请上传更清晰的正面全身试穿照")
                return
        except Exception:  # noqa: BLE001
            pass
        _patch_outfit_fields(oid, prepare_status="preparing", prepare_error="",
                             avatar_id="")
        _configure_vu()
        uri = await vu.upload_bytes(p.read_bytes(), _ctype_of(p))
        name = str(hit.get("short") or hit.get("name") or oid)[:20]
        created = await vu.create_avatar(uri, name=f"带货-{name}")
        item = created.get("avatar") or created.get("item") or created
        aid = str(item.get("id") or item.get("avatar_id") or "").strip()
        if not aid:
            _patch_outfit_fields(oid, prepare_status="failed",
                                 prepare_error="平台未返回形象 ID，请换张图重试")
            return
        _patch_outfit_fields(oid, avatar_id=aid, prepare_status="preparing",
                             prepare_error="")
        # 轮询直到 success / failed
        st = str(item.get("status") or "created")
        for _ in range(60):
            if st in ("success", "failed"):
                break
            await asyncio.sleep(3)
            try:
                d = await vu.get_avatar(aid)
            except Exception:  # noqa: BLE001
                # 列表兜底
                try:
                    listed = await vu.list_avatars(0, 50)
                    items = listed.get("items") or listed.get("avatars") or []
                    d = next((x for x in items if str(x.get("id")) == aid), {}) or {}
                except Exception:  # noqa: BLE001
                    d = {}
            av = d.get("avatar") or d
            st = str(av.get("status") or st)
            _patch_outfit_fields(oid, avatar_id=aid, prepare_status="preparing")
        if st == "success":
            _patch_outfit_fields(oid, avatar_id=aid, prepare_status="ready",
                                 prepare_error="")
            print(f"[commerce] 造型就绪 {oid} → avatar {aid}", flush=True)
        else:
            _patch_outfit_fields(
                oid, avatar_id=aid, prepare_status="failed",
                prepare_error="造型生成失败，请换一张正面全身、光线均匀的试穿照重试")
            print(f"[commerce] 造型失败 {oid} status={st}", flush=True)
    except Exception as e:  # noqa: BLE001
        _patch_outfit_fields(
            oid, prepare_status="failed",
            prepare_error=f"生成失败：{type(e).__name__}: {str(e)[:80]}")
        print(f"[commerce] prepare {oid} err: {e}", flush=True)
    finally:
        _OUTFIT_PREP_TASKS.pop(oid, None)


def _kick_prepare_outfit(oid: str) -> None:
    oid = (oid or "").strip()
    if not oid:
        return
    old = _OUTFIT_PREP_TASKS.get(oid)
    if old and not old.done():
        return
    _OUTFIT_PREP_TASKS[oid] = asyncio.create_task(_prepare_outfit_avatar(oid))


def _new_outfit_id(existing: list[dict]) -> str:
    used = {str(x.get("id") or "") for x in existing}
    n = max([int(x.get("order") or 0) for x in existing] or [0]) + 1
    for _ in range(200):
        oid = f"outfit-{n:02d}-item"
        if oid not in used:
            return oid
        n += 1
    return f"outfit-{int(time.time())}"


def _auto_dress_from_preview(preview: pathlib.Path, dress: pathlib.Path) -> None:
    """从新素材预览生成换装图：裁掉头部（无人脸），保留整套服装轮廓。"""
    from PIL import Image, ImageEnhance
    im = Image.open(preview).convert("RGB")
    w, h = im.size
    # 约从下巴以下起裁，避免人脸；保留肩袖/斗篷等关键轮廓
    top = int(h * 0.20)
    crop = im.crop((int(w * 0.05), top, int(w * 0.95), h))
    crop = ImageEnhance.Contrast(crop).enhance(1.05)
    dress.parent.mkdir(parents=True, exist_ok=True)
    crop.save(dress, quality=93, optimize=True)


def _sync_commerce_to_refs(*names: str) -> None:
    REFS_DIR.mkdir(parents=True, exist_ok=True)
    for name in names:
        p = _commerce_asset(name)
        if not p:
            continue
        dest = REFS_DIR / p.name
        if p.resolve() != dest.resolve():
            shutil.copy2(p, dest)


@app.get("/api/commerce/outfits")
async def commerce_outfits():
    """带货目录（含专场文案元数据；客户可在面板编辑，无需改代码）。"""
    return _commerce_outfits_payload()


class CommerceCatalogBody(BaseModel):
    title: str | None = None
    opening: str | None = None
    closing: str | None = None
    auto_start: bool | None = None
    speech_rate: str | None = None
    switch_wait_seconds: int | None = None
    avatar_outfit_id: str | None = None
    avatar_note: str | None = None


@app.put("/api/commerce/catalog")
async def commerce_catalog_update(body: CommerceCatalogBody):
    """更新专场级配置：开场/收尾文案、语速、是否开播自动带货。"""
    data = _load_commerce()
    patch = body.model_dump(exclude_unset=True)
    for k, v in patch.items():
        if k == "switch_wait_seconds" and v is not None:
            data[k] = max(12, min(30, int(v)))
        elif k == "speech_rate" and v is not None:
            s = str(v).strip() or "+32%"
            if not s.startswith(("+", "-")):
                s = f"+{s}"
            if not s.endswith("%"):
                s = f"{s}%"
            data[k] = s
        elif v is not None:
            data[k] = v
    _save_commerce(data)
    return _commerce_outfits_payload(data)


class CommerceOutfitUpsert(BaseModel):
    name: str = ""
    short: str = ""
    order: int | None = None
    intro: str = ""
    on_body: str = ""
    fabric_short: str = ""
    fabric: str = ""
    pitch: str = ""
    user_text: str = ""
    size_guide: str = ""
    highlights: list[str] | None = None
    aliases: list[str] | None = None
    skip_if_avatar: bool | None = None


@app.post("/api/commerce/outfits")
async def commerce_outfit_create(body: CommerceOutfitUpsert):
    """新增一套服装槽位（文案可先填，图后传）。"""
    data = _load_commerce()
    outfits = list(data.get("outfits") or [])
    oid = _new_outfit_id(outfits)
    order = body.order if body.order is not None else (max([int(x.get("order") or 0) for x in outfits] or [0]) + 1)
    name = (body.name or body.short or f"服装{order}").strip()
    short = (body.short or name)[:12]
    aliases = body.aliases if body.aliases is not None else [str(order), short]
    row = {
        "id": oid,
        "name": name,
        "short": short,
        "order": int(order),
        "aliases": [str(a).strip() for a in aliases if str(a).strip()][:12],
        "intro": (body.intro or "").strip(),
        "on_body": (body.on_body or "").strip(),
        "fabric_short": (body.fabric_short or "").strip(),
        "fabric": (body.fabric or "").strip(),
        "pitch": (body.pitch or "").strip(),
        "user_text": (body.user_text or f"给数字人换上这套「{name}」，贴合身体不穿模。").strip()[:120],
        "size_guide": (body.size_guide or "").strip(),
        "highlights": [str(h).strip() for h in (body.highlights or []) if str(h).strip()][:8],
        "ref_preview": f"{oid}.jpg",
        "ref_dress": f"{oid}-dress.jpg",
        "kind": "",
        "skip_if_avatar": bool(body.skip_if_avatar) if body.skip_if_avatar is not None else False,
        "source": "panel-upload",
        "avatar_id": "",
        "prepare_status": "none",
        "prepare_error": "",
    }
    outfits.append(row)
    data["outfits"] = outfits
    _save_commerce(data)
    return {"ok": True, "outfit": row, **_commerce_outfits_payload(data)}


@app.put("/api/commerce/outfits/{outfit_id}")
async def commerce_outfit_update(outfit_id: str, body: CommerceOutfitUpsert):
    """更新单套服装文案（不改代码，面板可改）。"""
    oid = (outfit_id or "").strip()
    data = _load_commerce()
    outfits = list(data.get("outfits") or [])
    hit = next((x for x in outfits if str(x.get("id")) == oid), None)
    if not hit:
        raise err(404, f"目录里没有 {oid}")
    patch = body.model_dump(exclude_unset=True)
    for k, v in patch.items():
        if k in ("highlights", "aliases") and v is not None:
            hit[k] = [str(a).strip() for a in v if str(a).strip()][:12]
        elif k == "order" and v is not None:
            hit[k] = int(v)
        elif k == "skip_if_avatar" and v is not None:
            hit[k] = bool(v)
        elif k in ("name", "short", "intro", "on_body", "fabric_short", "fabric",
                   "pitch", "user_text", "size_guide") and v is not None:
            hit[k] = str(v).strip()[:500] if k != "user_text" else str(v).strip()[:120]
    # 若勾选「形象底图同款」，同步到专场配置
    if hit.get("skip_if_avatar"):
        data["avatar_outfit_id"] = oid
    data["outfits"] = outfits
    _save_commerce(data)
    return {"ok": True, "outfit": hit, **_commerce_outfits_payload(data)}


@app.delete("/api/commerce/outfits/{outfit_id}")
async def commerce_outfit_delete(outfit_id: str):
    """删除一套服装（素材文件一并清理）。"""
    oid = (outfit_id or "").strip()
    data = _load_commerce()
    outfits = list(data.get("outfits") or [])
    hit = next((x for x in outfits if str(x.get("id")) == oid), None)
    if not hit:
        raise err(404, f"目录里没有 {oid}")
    for key in ("ref_preview", "ref_dress"):
        name = str(hit.get(key) or "")
        p = _commerce_asset(name)
        if p and p.parent == COMMERCE_ASSETS:
            try:
                p.unlink()
            except Exception:  # noqa: BLE001
                pass
        rp = REFS_DIR / pathlib.Path(name).name
        if rp.is_file():
            try:
                rp.unlink()
            except Exception:  # noqa: BLE001
                pass
    data["outfits"] = [x for x in outfits if str(x.get("id")) != oid]
    if data.get("avatar_outfit_id") == oid:
        data["avatar_outfit_id"] = ""
    _save_commerce(data)
    return _commerce_outfits_payload(data)


@app.post("/api/commerce/outfits/{outfit_id}/images")
async def commerce_outfit_images(
    outfit_id: str,
    preview: UploadFile | None = File(None),
    dress: UploadFile | None = File(None),
    auto_crop_dress: str = Form("0"),
):
    """上传试穿全身照 → 自动建形象。默认不裁头（小白稳路径用 switch_avatar）。"""
    oid = (outfit_id or "").strip()
    data = _load_commerce()
    outfits = list(data.get("outfits") or [])
    hit = next((x for x in outfits if str(x.get("id")) == oid), None)
    if not hit:
        raise err(404, f"目录里没有 {oid}")
    if not preview and not dress:
        raise err(400, "请上传正面全身试穿照")
    COMMERCE_ASSETS.mkdir(parents=True, exist_ok=True)

    async def _save_img(uf: UploadFile, dest_name: str) -> str:
        raw = await uf.read()
        if not raw:
            raise err(400, f"{uf.filename or dest_name} 空文件")
        if len(raw) > 12 * 1024 * 1024:
            raise err(400, "图片过大（>12MB）")
        ctype = (uf.content_type or "").lower()
        if ctype and not ctype.startswith("image/"):
            raise err(400, "只支持图片文件")
        ext = pathlib.Path(dest_name).suffix.lower() or ".jpg"
        if ext not in (".jpg", ".jpeg", ".png", ".webp"):
            ext = ".jpg"
            dest_name = pathlib.Path(dest_name).stem + ext
        dest = COMMERCE_ASSETS / dest_name
        # 统一存 jpg，便于预览
        try:
            from PIL import Image
            import io
            im = Image.open(io.BytesIO(raw)).convert("RGB")
            dest = COMMERCE_ASSETS / (pathlib.Path(dest_name).stem + ".jpg")
            im.save(dest, quality=92, optimize=True)
        except Exception:  # noqa: BLE001
            dest.write_bytes(raw)
        return dest.name

    preview_name = str(hit.get("ref_preview") or f"{oid}.jpg")
    dress_name = str(hit.get("ref_dress") or f"{oid}-dress.jpg")
    if preview is not None:
        preview_name = await _save_img(preview, preview_name)
        hit["ref_preview"] = preview_name
    if dress is not None:
        dress_name = await _save_img(dress, dress_name)
        hit["ref_dress"] = dress_name
    elif preview is not None and str(auto_crop_dress or "1") not in ("0", "false", "False"):
        # 自动从预览裁换装图
        src = COMMERCE_ASSETS / preview_name
        dress_path = COMMERCE_ASSETS / (pathlib.Path(preview_name).stem + "-dress.jpg"
                                        if not preview_name.endswith("-dress.jpg")
                                        else preview_name)
        # 规范为 {oid}-dress.jpg
        dress_path = COMMERCE_ASSETS / f"{oid}-dress.jpg"
        try:
            _auto_dress_from_preview(src, dress_path)
            hit["ref_dress"] = dress_path.name
            dress_name = dress_path.name
        except Exception as e:  # noqa: BLE001
            raise err(500, f"自动裁换装图失败: {e}") from e

    data["outfits"] = outfits
    _save_commerce(data)
    _sync_commerce_to_refs(hit.get("ref_preview") or "", hit.get("ref_dress") or "")
    # 小白模式：上传试穿照后自动建形象（可直播）
    if preview is not None:
        hit["prepare_status"] = "preparing"
        hit["prepare_error"] = ""
        hit["avatar_id"] = ""
        data["outfits"] = outfits
        _save_commerce(data)
        _kick_prepare_outfit(oid)
    return {"ok": True, "outfit": hit, **_commerce_outfits_payload(data)}


@app.post("/api/commerce/outfits/{outfit_id}/prepare")
async def commerce_outfit_prepare(outfit_id: str):
    """重试生成造型（小白：换张图或点重试）。"""
    oid = (outfit_id or "").strip()
    data = _load_commerce()
    hit = next((x for x in (data.get("outfits") or []) if str(x.get("id")) == oid), None)
    if not hit:
        raise err(404, f"目录里没有 {oid}")
    if not _commerce_asset(str(hit.get("ref_preview") or "")):
        raise err(400, "请先上传正面全身试穿照")
    _patch_outfit_fields(oid, prepare_status="preparing", prepare_error="", avatar_id="")
    _kick_prepare_outfit(oid)
    return {"ok": True, **_commerce_outfits_payload()}


@app.get("/api/commerce/script")
async def commerce_script():
    """带货口播稿原文(给口播工作台一键填入)。"""
    p = ROOT / "koubo" / "scripts" / "outfit-showcase.txt"
    if not p.is_file():
        raise err(404, "口播稿不存在: koubo/scripts/outfit-showcase.txt")
    return {"ok": True, "name": p.name, "text": p.read_text(encoding="utf-8")}


@app.get("/api/commerce/assets/{name}")
async def commerce_asset(name: str):
    """带货参考图预览(assets/commerce 或 refs/)。"""
    p = _commerce_asset(name)
    if not p:
        raise err(404, f"找不到素材: {name}")
    return FileResponse(p)


async def _ensure_ref_from_commerce(name: str) -> str:
    """把 commerce 素材同步到 refs/, 返回可给 /api/prompt 用的 ref_name。"""
    safe = pathlib.Path(name).name
    p = _commerce_asset(safe)
    if not p:
        raise err(404, f"带货素材不存在: {safe}")
    REFS_DIR.mkdir(parents=True, exist_ok=True)
    dest = REFS_DIR / safe
    if p.resolve() != dest.resolve():
        shutil.copy2(p, dest)
    return safe


class CommerceDressBody(BaseModel):
    outfit_id: str = ""


@app.post("/api/commerce/dress")
async def commerce_dress(body: CommerceDressBody):
    """一键试穿：默认整形象硬切(switch_avatar)；失败可降级只换衣。"""
    oid = (body.outfit_id or "").strip()
    if not oid:
        raise err(400, "需要 outfit_id")
    data = _load_commerce()
    hit = next((x for x in (data.get("outfits") or []) if str(x.get("id")) == oid), None)
    if not hit:
        raise err(404, f"目录里没有 {oid}")
    mode = str(data.get("dress_mode") or "avatar").strip().lower()
    garment_first = mode in ("garment", "garment_only", "soft")
    dress_ok = bool(_commerce_asset(str(hit.get("ref_dress") or "")))
    preview_ok = bool(_commerce_asset(str(hit.get("ref_preview") or "")))
    aid = str(hit.get("avatar_id") or "").strip()
    avatar_ready = str(hit.get("prepare_status") or "").lower() == "ready" and bool(aid)
    if garment_first:
        if not dress_ok and preview_ok:
            src = _commerce_asset(str(hit.get("ref_preview") or ""))
            dest = COMMERCE_ASSETS / f"{oid}-dress.jpg"
            if src:
                _auto_dress_from_preview(src, dest)
                hit["ref_dress"] = dest.name
                _patch_outfit_fields(oid, ref_dress=dest.name)
                dress_ok = True
        if not dress_ok and not avatar_ready:
            raise err(400, "请先上传试穿照（系统会生成无人脸换装图）")
    elif not avatar_ready:
        if preview_ok:
            _kick_prepare_outfit(oid)
            raise err(409, "造型还在生成中，请等「可直播」再试穿")
        raise err(400, "请先上传试穿照并等造型就绪")
    com = getattr(engine, "commerce", None)
    if com is None:
        raise err(503, "带货导演未初始化")
    if not engine._ws_ok():
        raise err(409, "请先开始直播")
    try:
        out = await com.dress_outfit(hit, holder="manual")
        return {
            **(out or {}),
            "outfit_id": oid,
            "name": hit.get("name"),
            "status_label": (
                "可试穿(只换衣)" if (out or {}).get("mode") == "garment"
                else "可直播(整形象硬切)"),
        }
    except RuntimeError as e:
        msg = str(e)
        raise err(409 if ("占用" in msg or "忙" in msg) else 502, msg) from e


@app.get("/api/avatars")
async def avatars_list():
    """账号资产清单 + 当前配置用的是哪个。"""
    _configure_vu()
    try:
        out, page = [], 0
        while page <= 4:
            d = await vu.list_avatars(page, 100)
            items = d.get("items") or d.get("avatars") or []
            out += [_avatar_item(it) for it in items]
            if len(items) < 100:
                break
            page += 1
    except RuntimeError as e:
        raise err(502, f"拉取资产失败: {str(e)[:200]}") from e
    cur = appconf.load().get("avatar") or {}
    return {"items": out,
            "current_avatar_id": str(cur.get("avatar_id") or ""),
            "current_image_uri": cur.get("image_uri") or ""}


@app.post("/api/avatars/upload")
async def avatars_upload(file: UploadFile):
    """传图 → 三步上传拿 ssupload 短链 → 平台注册成形象资产。"""
    data = await file.read()
    if not data:
        raise err(400, "空文件")
    if len(data) > 20 * 1024 * 1024:
        raise err(400, "图片超过 20MB")
    ctype = file.content_type or "image/png"
    if not ctype.startswith("image/"):
        raise err(400, f"只收图片, 收到 {ctype}")
    _configure_vu()
    try:
        uri = await vu.upload_bytes(data, ctype)
        name = _clean_upload_name(file.filename or "").rsplit(".", 1)[0][:20] or "我的形象"
        created = await vu.create_avatar(uri, name)
    except RuntimeError as e:
        raise err(502, f"建形象失败: {str(e)[:200]}") from e
    item = created.get("avatar") or created.get("item") or created
    return {"ok": True, "id": str(item.get("id") or item.get("avatar_id") or ""),
            "name": item.get("name") or name, "uri": uri}


class AvatarUseBody(BaseModel):
    avatar_id: str = ""
    image_uri: str = ""


@app.post("/api/avatars/use")
async def avatars_use(body: AvatarUseBody):
    """启用某个资产(avatar_id)或临时图(image_uri); 两者互斥, 引擎 image_uri 优先所以必须清另一个。"""
    if not body.avatar_id and not body.image_uri:
        raise err(400, "avatar_id / image_uri 至少一项")
    patch: dict = {"avatar": {}}
    if body.avatar_id:
        patch["avatar"] = {"avatar_id": body.avatar_id.strip(), "image_uri": None}
    else:
        patch["avatar"] = {"avatar_id": None, "image_uri": body.image_uri.strip()}
    appconf.patch(patch)
    return {"ok": True, "avatar": appconf.load().get("avatar")}


class AvatarDeleteBody(BaseModel):
    avatar_id: str


@app.post("/api/avatars/delete")
async def avatars_delete(body: AvatarDeleteBody):
    _configure_vu()
    try:
        await vu.delete_avatar(body.avatar_id.strip())
    except RuntimeError as e:
        raise err(502, f"删除失败: {str(e)[:200]}") from e
    return await avatars_list()


# ───────────────────────── Vidu API Key 管理(额度用完换号) ─────────────────────────

def _key_name(key: str) -> str:
    return key[-8:] if len(key) > 8 else key


def _vidu_keys() -> list[str]:
    vidu = appconf.load().get("vidu") or {}
    keys = [k for k in (vidu.get("api_keys") or []) if isinstance(k, str) and k]
    active = vidu.get("api_key") or ""
    if active and active not in keys:
        keys.insert(0, active)               # 当前生效的 key 永远在列表里
    return keys


def _keys_view() -> dict:
    active = (appconf.load().get("vidu") or {}).get("api_key") or ""
    masked = (active[:6] + "…" + active[-4:]) if len(active) > 12 else active
    return {"active": _key_name(active), "active_masked": masked,
            "keys": [_key_name(k) for k in _vidu_keys()]}


@app.get("/api/vidu/keys")
async def vidu_keys_get():
    """首次访问把当前 key 落进备用列表(以后切走还能切回来)。"""
    vidu = appconf.load().get("vidu") or {}
    active = vidu.get("api_key") or ""
    stored = vidu.get("api_keys") or []
    if active and active not in stored:
        appconf.patch({"vidu": {"api_keys": [active] + [k for k in stored if k]}})
    return _keys_view()


class ViduKeyBody(BaseModel):
    action: str                      # add | activate | delete
    key: str = ""
    name: str = ""                   # key 尾8位
    activate: bool = True            # add 时是否立即启用


@app.post("/api/vidu/keys")
async def vidu_keys_post(body: ViduKeyBody):
    if body.action == "add":
        key = body.key.strip()
        if not key.startswith("vda_") or len(key) < 16:
            raise err(400, "key 格式不对: 应以 vda_ 开头")
        keys = _vidu_keys()
        if key not in keys:
            keys.append(key)
        updates: dict = {"vidu": {"api_keys": keys}}
        if body.activate:
            updates["vidu"]["api_key"] = key
        appconf.patch(updates)
        return {"ok": True, **_keys_view()}
    if body.action == "activate":
        target = next((k for k in _vidu_keys() if _key_name(k) == body.name), "")
        if not target:
            raise err(404, "备用列表里没有这个 key")
        appconf.patch({"vidu": {"api_key": target}})
        return {"ok": True, **_keys_view()}
    if body.action == "delete":
        active = (appconf.load().get("vidu") or {}).get("api_key") or ""
        if body.name == _key_name(active):
            raise err(400, "不能删除当前生效的 key, 先切到别的")
        appconf.patch({"vidu": {"api_keys": [k for k in _vidu_keys()
                                             if _key_name(k) != body.name]}})
        return {"ok": True, **_keys_view()}
    raise err(400, f"未知 action: {body.action}")


# ───────────────────────── 其他 ─────────────────────────

@app.get("/api/credits")
async def credits():
    _configure_vu()
    try:
        return await vu.credits()
    except RuntimeError as e:
        raise err(502, str(e)) from e


@app.exception_handler(Exception)
async def unhandled(request, exc):  # pragma: no cover
    return JSONResponse(status_code=500, content={"detail": f"{type(exc).__name__}: {exc}"})
