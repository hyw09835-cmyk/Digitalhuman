"""带货专场导演: 当前 SKU 切片轮播 + 全程可打断弹幕。

阶段:
  idle        未开专场
  showcase    整场进行中(按套进入「当前 SKU 导演」)
  interactive 四套过完后的自由互动

节奏(经典 SKU 导演，不卡死满时长):
  换装成功 → 本 SKU 短切片循环(卖点/面料/尺码/促单)
  全程可被弹幕打断；答完回到本套切片
  切下一套(谁先到谁先切):
    · 话术轮满 N 圈(默认 1) → 立刻走
    · 安静软超时(无人问；有弹幕则往后延)
    · 硬上限兜底

约束(写死 + 注入 LLM):
  · 只展示目录内服装
  · 拒绝色情 / 脱衣 / 体脂羞辱 / 过分盯身材等
"""
from __future__ import annotations

import asyncio
import json
import mimetypes
import pathlib
import re
import time
from collections import deque

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import config as appconf
from .vidu import client as vu

ROOT = pathlib.Path(__file__).resolve().parent.parent
CATALOG_PATH = ROOT / "data" / "commerce-outfits.json"
ASSETS = ROOT / "assets" / "commerce"
REFS = ROOT / "refs"

router = APIRouter()
ENGINE = None
DIRECTOR = None

# 越界 / 猎奇（命中即拒，不进 LLM）
_REFUSE_RE = re.compile(
    r"(色情|黄暴|裸[体奔]|脱光|脱衣|脱裤子|脱了|开腿|内衣|胸罩|内裤|丝袜诱惑|"
    r"援交|约炮|性[交爱]|自慰|漏[胸点]|露[胸点]|摸胸|摸腿|掀衣服|掀裙|"
    r"体脂|体重羞辱|嘲[讽笑]胖|骂胖|肥猪|瘦成|看奶|看胸|看屁股|看腿根|"
    r"恋足癖|偷拍|走光)",
    re.I,
)
_SIZE_RE = re.compile(r"(尺码|尺寸|码数|多大码|[SsMmLl]码|均码|合不合身|胖能穿|瘦能穿|身高|腰围)")
_FABRIC_RE = re.compile(r"(面料|材质|布料|透不透|会不会勾丝|起球|掉色|弹性|厚薄|季[节候])")
_SHOW_RE = re.compile(
    r"(再看|再试|再穿|换上|试试|看看|展示|上身|穿一下|试一下|来一套|来第)"
)


def init(engine) -> None:
    global ENGINE, DIRECTOR
    ENGINE = engine
    DIRECTOR = CommerceDirector(engine)
    engine.commerce = DIRECTOR


def err(status: int, msg: str) -> HTTPException:
    return HTTPException(status, msg)


def load_catalog() -> dict:
    if not CATALOG_PATH.is_file():
        return {"outfits": [], "switch_wait_seconds": 16}
    return json.loads(CATALOG_PATH.read_text(encoding="utf-8"))


def _asset(name: str) -> pathlib.Path | None:
    safe = pathlib.Path(name).name
    if safe != name or not safe:
        return None
    for base in (ASSETS, REFS):
        p = base / safe
        if p.is_file():
            return p
    return None


def dress_user_text(hit: dict) -> str:
    """换装口令：短句；官方建议配合 kind=garment。"""
    name = (hit.get("name") or hit.get("short") or "这套衣服").strip()
    custom = (hit.get("user_text") or "").strip()
    if custom and len(custom) <= 80:
        return custom[:120]
    return f"换上参考图里的「{name}」整套衣服"[:120]


class CommerceDirector:
    def __init__(self, engine) -> None:
        self.engine = engine
        self.phase = "idle"          # idle | showcase | interactive
        self.task: asyncio.Task | None = None
        self.dan_task: asyncio.Task | None = None
        self.current_id = ""
        self.queue: deque[dict] = deque(maxlen=24)
        self.log: deque[str] = deque(maxlen=40)
        self.started_at = 0.0
        self._stop = False
        self._busy = False          # 口播中（挡弹幕抢麦）
        self._dressing = False      # 换装中
        self._sku_open = False      # 当前 SKU 导演已开(弹幕可打断)
        self._slot_until = 0.0      # 本套硬上限(epoch)
        self._soft_deadline = 0.0   # 安静软超时(有意图会延后)
        self._sku_loops_done = 0
        self._last_intent_at = 0.0  # 最近一次有意义弹幕(延后软超时)
        self._current_avatar_id = ""  # 专场内当前形象，避免重复 switch

    # ── 对外状态 ─────────────────────────────────────────
    def active(self) -> bool:
        return self.phase in ("showcase", "interactive")

    def wants_danmaku(self) -> bool:
        return self.active()

    def state(self) -> dict:
        cat = load_catalog()
        left = max(0.0, float(self._slot_until or 0) - time.time())
        return {
            "ok": True,
            "phase": self.phase,
            "active": self.active(),
            "current_id": self.current_id,
            "queue": len(self.queue),
            "busy": self._busy,
            "dressing": self._dressing,
            "sku_open": self._sku_open,
            "sku_loops_done": self._sku_loops_done,
            "slot_left_s": int(left),
            "started_at": self.started_at,
            "log": list(self.log)[-12:],
            "outfit_count": len(cat.get("outfits") or []),
            "title": cat.get("title") or "",
            "pitch_loops": int(cat.get("pitch_loops") or 1),
            "soft_timeout_seconds": int(cat.get("soft_timeout_seconds") or 48),
            "max_seconds": int(cat.get("max_seconds") or cat.get("present_seconds") or 75),
        }

    def _note(self, msg: str) -> None:
        line = f"{time.strftime('%H:%M:%S')} {msg}"
        self.log.append(line)
        print(f"[commerce] {msg}", flush=True)
        try:
            self.engine.tr_add("sys", f"🛍 {msg}")
        except Exception:  # noqa: BLE001
            pass

    # ── 启停 ─────────────────────────────────────────────
    async def start(self) -> dict:
        if not self.engine._ws_ok():
            raise RuntimeError("请先开始直播连线")
        # 重复点「开始」先停掉旧任务，避免两路串讲抢换装
        if self.active():
            await self.stop()
            await asyncio.sleep(0.3)
        self._stop = False
        self.queue.clear()
        self.phase = "showcase"
        self.started_at = time.time()
        self.current_id = ""
        self._apply_fast_speech(True)
        try:
            self.engine._prompt_holder = "commerce"
        except Exception:  # noqa: BLE001
            pass
        self._sku_open = False
        self._slot_until = 0.0
        self._soft_deadline = 0.0
        self._sku_loops_done = 0
        self._last_intent_at = 0.0
        # 开播底图形象：与某套 avatar_id 相同则切换无视觉差（不是渲染慢）
        try:
            conf_av = (appconf.load().get("avatar") or {})
            self._current_avatar_id = str(conf_av.get("avatar_id") or "").strip()
        except Exception:  # noqa: BLE001
            self._current_avatar_id = ""
        if self._current_avatar_id:
            self._note(f"开播底图 {self._current_avatar_id[:12]}…（同款套装会跳过切换）")
        self._note("带货专场开始 · 经典SKU导演：讲完/安静就切，弹幕可打断")
        self.task = asyncio.create_task(self._run_showcase())
        if self.dan_task is None or self.dan_task.done():
            self.dan_task = asyncio.create_task(self._dan_worker())
        return self.state()

    async def stop(self) -> dict:
        self._stop = True
        self.phase = "idle"
        self.current_id = ""
        self._sku_open = False
        self._slot_until = 0.0
        self._soft_deadline = 0.0
        self._sku_loops_done = 0
        self._apply_fast_speech(False)
        try:
            self.engine.prompt_release("commerce")
        except Exception:  # noqa: BLE001
            pass
        t = self.task
        self.task = None
        if t and not t.done():
            t.cancel()
            try:
                await t
            except Exception:  # noqa: BLE001
                pass
        self.queue.clear()
        self._note("带货专场已停止")
        return self.state()

    def _apply_fast_speech(self, on: bool) -> None:
        """带货场抬高 TTS 语速；停专场后恢复默认。"""
        if not on:
            setattr(self.engine, "_tts_rate_override", None)
            return
        cat = load_catalog()
        rate = str(cat.get("speech_rate") or "+32%").strip() or "+32%"
        if not rate.startswith(("+", "-")):
            rate = f"+{rate}"
        if not rate.endswith("%"):
            rate = f"{rate}%"
        setattr(self.engine, "_tts_rate_override", rate)
        self._note(f"带货语速 {rate}")

    # ── 弹幕接入(引擎 hook) ───────────────────────────────
    def enqueue_danmaku(self, text: str, priority: str = "normal", *,
                        answer_only: bool = False, nick: str = "",
                        content: str = "", platform: str = "") -> dict:
        raw = (content or text or "").strip()
        if not raw:
            return {"ok": False, "queued": False, "reason": "empty"}
        if not self.active():
            return {"ok": False, "queued": False, "reason": "idle"}
        item = {
            "text": raw[:160],
            "nick": (nick or "")[:40],
            "content": (content or raw)[:200],
            "platform": (platform or "")[:20],
            "priority": priority,
            "answer_only": bool(answer_only),
            "at": time.time(),
        }
        # SKU 导演开着即可入队；VIP 插队。换装中也会攒着，结束后读。
        if str(priority or "").lower() in ("vip", "high", "gift"):
            self.queue.appendleft(item)
        else:
            self.queue.append(item)
        if self.dan_task is None or self.dan_task.done():
            self.dan_task = asyncio.create_task(self._dan_worker())
        return {"ok": True, "queued": True, "reason": "commerce",
                "phase": self.phase, "depth": len(self.queue)}

    # ── 串讲主流程 ───────────────────────────────────────
    async def _run_showcase(self) -> None:
        try:
            cat = load_catalog()
            outfits = sorted(cat.get("outfits") or [], key=lambda x: int(x.get("order") or 0))
            # 与开播底图同形象的套装往后排，先切「能看出变化」的那套
            base = str(getattr(self, "_current_avatar_id", "") or "")
            if base:
                same = [x for x in outfits if str(x.get("avatar_id") or "") == base]
                diff = [x for x in outfits if str(x.get("avatar_id") or "") != base]
                outfits = diff + same
                if diff:
                    self._note(
                        f"先展示与底图不同的「{diff[0].get('short') or diff[0].get('name')}」以便看出换装"
                    )
            wait_s = max(14, int(cat.get("switch_wait_seconds") or 16))
            opening = (cat.get("opening") or "").strip()
            closing = (cat.get("closing") or "").strip()
            if opening:
                await self._say(opening)
            if self._stop:
                return
            for idx, it in enumerate(outfits):
                if self._stop or not self.engine._ws_ok():
                    break
                await self._present_outfit(it, wait_s, cat)
                if self._stop or not self.engine._ws_ok():
                    break
                if idx < len(outfits) - 1:
                    nxt = outfits[idx + 1]
                    nname = nxt.get("short") or nxt.get("name") or "下一套"
                    await self._say(f"好，这套先讲到这儿。接下来看「{nname}」。")
            if self._stop or not self.engine._ws_ok():
                return
            self._sku_open = True
            self._slot_until = 0.0
            if closing:
                await self._say(closing)
            if self._stop:
                return
            self.phase = "interactive"
            self._note("四套轮完 · 进入自由弹幕互动")
            await self._say("想再看哪套扣一到四，问尺码面料直接弹幕。我继续在线答。")
        except asyncio.CancelledError:
            self.phase = "idle"
            self._sku_open = False
            raise
        except Exception as e:  # noqa: BLE001
            self._note(f"串讲异常: {type(e).__name__}: {str(e)[:120]}")
            self.phase = "interactive" if self.engine._ws_ok() else "idle"
            self._sku_open = bool(self.phase == "interactive")
        finally:
            self.task = None
            try:
                if self.phase == "idle":
                    self.engine.prompt_release("commerce")
            except Exception:  # noqa: BLE001
                pass

    async def _present_outfit(self, it: dict, wait_s: int, cat: dict) -> None:
        """经典 SKU 导演: 换装 → 短切片(可打断) → 讲完/安静软超时/硬上限即切。"""
        oid = str(it.get("id") or "")
        name = it.get("short") or it.get("name") or oid
        pitch_loops = max(1, int(cat.get("pitch_loops") or 1))
        soft_s = max(28, int(cat.get("soft_timeout_seconds") or 48))
        soft_ext = max(12, int(cat.get("soft_extend_seconds") or max(20, soft_s // 2)))
        max_s = max(soft_s + 10, int(cat.get("max_seconds") or cat.get("present_seconds") or 75))
        min_s = max(12, int(cat.get("min_seconds") or 18))
        # 与开播底图同形象：缩短停留，尽快进到能看出变化的下一套
        same_as_base = bool(
            self._current_avatar_id
            and str(it.get("avatar_id") or "") == self._current_avatar_id
        )
        if same_as_base:
            pitch_loops = 1
            soft_s = min(soft_s, 28)
            soft_ext = min(soft_ext, 16)
            max_s = min(max_s, 40)
            min_s = min(min_s, 12)

        self.current_id = oid
        self._sku_open = False
        self._sku_loops_done = 0
        slot_start = time.time()
        self._slot_until = slot_start + max_s
        self._soft_deadline = 0.0
        self._last_intent_at = 0.0
        self._note(
            f"SKU「{name}」· {pitch_loops}轮 / 软超时{soft_s}s(+延{soft_ext}s) / 硬上限{max_s}s"
            + (" · 同底图缩短" if same_as_base else "")
        )
        if self._stop:
            return

        # 1) 换装：开场钩子并行；换装期暂不抢麦
        dress_task = asyncio.create_task(self._dress(it, wait_s))
        hook = (it.get("intro") or it.get("pitch") or "").strip()
        hook = re.sub(
            r"(我)?(现在)?(马上)?换上(给你们看|给你看|看看)?[上身效果]*[。！]?$",
            "", hook).strip()
        await asyncio.sleep(0.3)
        if hook and not self._stop:
            await self._say(hook)
        ok = False
        try:
            ok = await dress_task
        except Exception as e:  # noqa: BLE001
            self._note(f"换装异常: {str(e)[:80]}")
        if self._stop:
            return
        if not ok:
            self._note(f"「{name}」换装未确认，仍继续本 SKU 导演")

        # 2) 换装完成后才开始计软超时（不把换装等待算进「死卡」）
        pitch_start = time.time()
        self._soft_deadline = pitch_start + soft_s
        self._slot_until = pitch_start + max_s
        self._last_intent_at = pitch_start

        self._sku_open = True
        slices = self._sku_slices(it)
        if not slices:
            slices = [f"现在看的是「{name}」，喜欢扣数字，尺码面料直接问。"]
        self._note(f"{name} · SKU 导演开(可打断) · {len(slices)} 切片")
        await self._host_gesture(0)

        si = 0
        while not self._stop and self.engine._ws_ok():
            now = time.time()
            # 有意图弹幕 → 把软超时往后推（经典直播：有人问就多留一会儿）
            if self._last_intent_at > pitch_start:
                bumped = float(self._last_intent_at) + soft_ext
                if bumped > self._soft_deadline:
                    self._soft_deadline = min(bumped, float(self._slot_until))
            # 有弹幕时让出麦：等 worker 消化（不推进切片）
            if self.queue or self._busy:
                await asyncio.sleep(0.35)
                continue
            elapsed = now - pitch_start
            if self._should_advance_sku(elapsed, min_s, pitch_loops, now):
                break
            line = slices[si % len(slices)]
            si += 1
            if si % len(slices) == 0:
                self._sku_loops_done += 1
                self._note(f"{name} · 话术第 {self._sku_loops_done}/{pitch_loops} 轮")
            # 每隔一切片塞一个展示动作（type9，不出声），避免主播站桩
            if si % 2 == 1:
                await self._host_gesture(si)
            await self._say(line)
            await asyncio.sleep(0.28)

        self._sku_open = False
        reason = self._advance_reason(
            time.time() - pitch_start, min_s, soft_s, max_s, pitch_loops
        )
        self._note(f"{name} · 离开本 SKU（{reason}）")

    def _should_advance_sku(
        self, elapsed: float, min_s: int, pitch_loops: int, now: float,
    ) -> bool:
        # 硬上限
        if self._slot_until and now >= float(self._slot_until):
            return True
        if elapsed < min_s:
            return False
        # 话术讲完且无人排队 → 立刻切下一套（经典：不空转满时）
        if self._sku_loops_done >= pitch_loops and not self.queue and not self._busy:
            return True
        # 安静软超时
        if self._soft_deadline and now >= float(self._soft_deadline) and not self.queue:
            return True
        return False

    def _advance_reason(
        self, elapsed: float, min_s: int, soft_s: int, max_s: int, pitch_loops: int,
    ) -> str:
        now = time.time()
        if self._slot_until and now >= float(self._slot_until) - 0.05:
            return f"硬上限 {max_s}s"
        if self._sku_loops_done >= pitch_loops:
            return f"话术满 {pitch_loops} 轮 · {int(elapsed)}s"
        if self._soft_deadline and now >= float(self._soft_deadline) - 0.05:
            return f"软超时 · {int(elapsed)}s"
        return f"已播 {int(elapsed)}s"

    def _sku_slices(self, it: dict) -> list[str]:
        """短切片: intro → 卖点 → 细节 → 面料 → 尺码一句 → 促单。"""
        name = it.get("short") or it.get("name") or "这套"
        out: list[str] = []

        def add(text: str, *, limit: int = 90) -> None:
            t = (text or "").strip()
            if not t:
                return
            # 只取首句/短句，避免一整段尺码讲到卡死
            if "。" in t and len(t) > limit:
                t = t.split("。", 1)[0].strip()
            if len(t) > limit:
                t = t[: limit - 1].rstrip("，,、 ") + "…"
            if not t.endswith(("。", "！", "？", "~", "～", "…")):
                t += "。"
            out.append(t)

        intro = (it.get("intro") or "").strip()
        intro = re.sub(
            r"(我)?(现在)?(马上)?换上(给你们看|给你看|看看)?[上身效果]*[。！]?$",
            "", intro).strip()
        add(intro)
        add(it.get("pitch") or "")
        highs = [str(x).strip() for x in (it.get("highlights") or []) if str(x).strip()]
        if highs:
            add("看细节：" + "，".join(highs[:3]), limit=80)
        add(it.get("fabric_short") or it.get("fabric") or "", limit=70)
        add(it.get("on_body") or "", limit=50)
        add(it.get("size_guide") or "", limit=70)
        add(it.get("urgency") or f"喜欢「{name}」扣对应数字，小黄车挂着。", limit=60)
        # 去重保序
        seen: set[str] = set()
        uniq: list[str] = []
        for s in out:
            if s in seen:
                continue
            seen.add(s)
            uniq.append(s)
        return uniq

    # ── 换装 ─────────────────────────────────────────────
    async def _dress(self, it: dict, wait_s: int) -> bool:
        """可靠换装：先 remove → 冷却 → switch。
        不打断口播；直切容易「回执成功但半换/异形」。"""
        if not self.engine._ws_ok():
            return False
        self._dressing = True
        try:
            want = str(it.get("id") or "")
            name = it.get("short") or it.get("name") or want
            # 用目录最新状态（上传后异步建形象）
            fresh = self._outfit_by_id(want, load_catalog().get("outfits") or []) or it
            it = fresh
            aid = str(it.get("avatar_id") or "").strip()
            ready = str(it.get("prepare_status") or "").lower() == "ready" and bool(aid)
            if not ready:
                self._note(f"「{name}」造型未就绪，跳过切形象（请上传试穿照并等「可直播」）")
                return False
            cur_aid = str(getattr(self, "_current_avatar_id", "") or "")
            if cur_aid and cur_aid == aid:
                # 不是渲染慢：目标就是当前画面，切换无视觉差
                self._note(f"「{name}」与当前画面同一形象，跳过切换（请试下一套如紫色）")
                return True
            try:
                out = await self.engine.switch_outfit_avatar(
                    avatar_id=aid, holder="commerce", settle_s=5.0)
            except Exception as e:  # noqa: BLE001
                self._note(f"形象切换失败: {str(e)[:100]}")
                return False
            if self._stop:
                return False
            ok = bool((out or {}).get("final_ok") or (out or {}).get("ok"))
            if ok:
                self._current_avatar_id = aid
                self._note(f"已换上 {name}（整图形象切换 → {aid[:12]}…）")
                return True
            self._note(f"形象切换未确认 · {name}")
            return False
        finally:
            self._dressing = False

    async def _upload_dress(self, it: dict) -> str:
        # 优先无人脸裁切版；没有再退回全身预览
        name = str(it.get("ref_dress") or it.get("ref_preview") or "")
        p = _asset(name)
        if not p:
            raise RuntimeError(f"换装素材缺失: {name}")
        REFS.mkdir(parents=True, exist_ok=True)
        dest = REFS / p.name
        if p.resolve() != dest.resolve():
            dest.write_bytes(p.read_bytes())
        vu.configure(appconf.load().get("vidu") or {})
        ctype = mimetypes.guess_type(str(p))[0] or "image/jpeg"
        return await vu.upload_bytes(p.read_bytes(), ctype)

    # ── 带货主播肢体动作(官方 type=9，不出声) ─────────────
    _HOST_GESTURES = (
        "面对镜头轻轻点头微笑",
        "右手掌心朝镜头轻轻介绍一下身上的衣服",
        "侧身半步展示全身再回正",
        "双手在腰侧比划一下版型",
        "身体微微前倾像在看弹幕",
        "对镜头轻轻挥手",
        "自然歪头笑一下",
        "抬手整理一下衣袖",
    )

    async def _host_gesture(self, idx: int = 0) -> None:
        """切片间隙发一条自然语言动作；失败不影响口播。"""
        if not self.engine._ws_ok() or self._dressing:
            return
        text = self._HOST_GESTURES[int(idx) % len(self._HOST_GESTURES)]
        try:
            await self.engine.cmd(text, source="choreo")
        except Exception as e:  # noqa: BLE001
            print(f"[commerce] gesture skip: {e}", flush=True)

    # ── 说话(等待说完) ───────────────────────────────────
    async def _say(self, text: str) -> None:
        text = (text or "").strip()
        if not text or not self.engine._ws_ok():
            return
        self._busy = True
        try:
            # 直接 await，保证串讲顺序
            await self.engine._safe_say_text(text, send_transcript=True)
        except Exception as e:  # noqa: BLE001
            self._note(f"播报失败: {str(e)[:100]}")
        finally:
            self._busy = False
            self.engine.last_activity = time.time()

    # ── 弹幕互动 ─────────────────────────────────────────
    async def _dan_worker(self) -> None:
        try:
            while self.engine.phase == "live" and (self.active() or self.queue):
                # 当前 SKU 导演开着或自由互动期可读弹幕；换装/口播中让出
                can_talk = self.phase == "interactive" or self._sku_open
                if (not can_talk) or self._busy or self._dressing:
                    await asyncio.sleep(0.35)
                    continue
                if not self.queue:
                    if not self.active():
                        break
                    await asyncio.sleep(0.35)
                    continue
                item = self.queue.popleft()
                try:
                    await self._handle_item(item)
                except asyncio.CancelledError:
                    raise
                except Exception as e:  # noqa: BLE001
                    self._note(f"互动异常: {str(e)[:100]}")
                await asyncio.sleep(0.45)
        finally:
            self.dan_task = None

    async def _handle_item(self, item: dict) -> None:
        text = (item.get("content") or item.get("text") or "").strip()
        nick = (item.get("nick") or "").strip() or "宝宝"
        if not text:
            return
        cat = load_catalog()
        outfits = cat.get("outfits") or []
        self._last_intent_at = time.time()

        # 1) 硬拒
        if _REFUSE_RE.search(text):
            await self._say(f"{nick}，这个要求超纲了，咱们只正经试穿目录里的四套服装哈。")
            return

        # 2) 再看某套（会暂时切走当前 SKU 画面；讲完仍由主循环决定是否换套）
        hit = self._match_outfit(text, outfits)
        if hit and (_SHOW_RE.search(text) or self._alias_only(text, hit)):
            wait_s = max(14, int(cat.get("switch_wait_seconds") or 16))
            self._note(f"弹幕点看 {hit.get('short')} · 插队换装")
            self.current_id = str(hit.get("id") or self.current_id)
            dress_task = asyncio.create_task(self._dress(hit, wait_s))
            bits = [f"好，给{nick}再看一遍「{hit.get('short') or hit.get('name')}」。"]
            if hit.get("fabric_short") or hit.get("fabric"):
                bits.append(hit.get("fabric_short") or hit["fabric"])
            if hit.get("on_body") or hit.get("pitch"):
                bits.append(hit.get("on_body") or hit.get("pitch"))
            await self._say("".join(bits))
            try:
                await dress_task
            except Exception:  # noqa: BLE001
                pass
            return

        # 3) 尺码
        if _SIZE_RE.search(text):
            target = hit or self._outfit_by_id(self.current_id, outfits) or (outfits[0] if outfits else None)
            if not target:
                await self._say("尺码以小黄车商品页为准哦。")
                return
            guide = (target.get("size_guide") or "").strip()
            policy = (cat.get("size_policy") or "").strip()
            await self._say(
                f"{nick}问尺码：「{target.get('short') or target.get('name')}」"
                f"{guide} {policy}".strip()
            )
            return

        # 4) 面料
        if _FABRIC_RE.search(text):
            target = hit or self._outfit_by_id(self.current_id, outfits) or (outfits[0] if outfits else None)
            if not target:
                return
            fabric = (target.get("fabric") or "具体面料以商品页为准").strip()
            await self._say(f"{nick}，这套「{target.get('short')}」面料：{fabric}")
            return

        # 5) 点名某套但没说看 → 简要介绍
        if hit:
            await self._say(
                f"{nick}，你说的是「{hit.get('short')}」。"
                f"{hit.get('pitch') or ''} 想看上身扣「再看{hit.get('order') or ''}」，问尺码直接问。"
            )
            return

        # 6) 目录外服装 / 其他 → LLM 但强约束
        await self._llm_reply(nick, text, cat)

    async def _llm_reply(self, nick: str, text: str, cat: dict) -> None:
        outfits = cat.get("outfits") or []
        lines = []
        for o in outfits:
            lines.append(
                f"- {o.get('order')} {o.get('short')}/{o.get('name')}: "
                f"卖点={(o.get('pitch') or '')}；面料={(o.get('fabric') or '')[:40]}"
            )
        guards = "；".join(cat.get("guardrails") or [])
        prompt = (
            f"【带货专场·弹幕】观众「{nick}」说：{text}\n"
            f"你是服装专场主播，只能围绕下面目录回答，口语一两句，不超过60字。\n"
            f"目录：\n" + "\n".join(lines) + "\n"
            f"硬性规则：{guards}\n"
            f"若对方要目录外的衣服/色情/脱衣/体脂羞辱/盯身体敏感部位：明确拒绝并拉回四套服装。"
            f"若只是闲聊：短回并引导扣一到四看服装。不要承诺下单价格库存。"
        )
        try:
            sents = await asyncio.wait_for(
                self.engine._llm_collect(prompt, record=False), timeout=20
            )
        except Exception:  # noqa: BLE001
            await self._say(f"{nick}，咱们还是看目录里的四套哈，扣一到四我再试给你看。")
            return
        out = "".join(sents).strip()
        if not out:
            out = f"{nick}，四套都在专场里，扣数字我再穿给你看。"
        # 二次护栏：模型若仍漏出越界词，改写
        if _REFUSE_RE.search(out):
            out = f"{nick}，这个不能聊，咱们继续看正经穿搭。"
        await self._say(out[:120])

    # ── 匹配工具 ─────────────────────────────────────────
    def _outfit_by_id(self, oid: str, outfits: list[dict]) -> dict | None:
        if not oid:
            return None
        return next((x for x in outfits if str(x.get("id")) == oid), None)

    def _match_outfit(self, text: str, outfits: list[dict]) -> dict | None:
        t = text.strip().lower()
        # 优先更长别名
        scored: list[tuple[int, dict]] = []
        for o in outfits:
            aliases = list(o.get("aliases") or [])
            aliases += [str(o.get("short") or ""), str(o.get("name") or ""),
                        str(o.get("order") or "")]
            for a in aliases:
                a = (a or "").strip().lower()
                if not a:
                    continue
                if a in t or a in text:
                    scored.append((len(a), o))
        if not scored:
            return None
        scored.sort(key=lambda x: -x[0])
        return scored[0][1]

    def _alias_only(self, text: str, outfit: dict) -> bool:
        """弹幕几乎只是数字/短名，也视为点看。"""
        t = re.sub(r"[\s，。！？!?、]+", "", text)
        aliases = [str(x) for x in (outfit.get("aliases") or []) if x]
        aliases += [str(outfit.get("short") or ""), str(outfit.get("order") or "")]
        return t in aliases or t in {f"第{a}套" for a in aliases}


# ── HTTP ─────────────────────────────────────────────────
class _Empty(BaseModel):
    pass


@router.get("/api/commerce/show/state")
async def show_state():
    if not DIRECTOR:
        raise err(503, "带货导演未初始化")
    return DIRECTOR.state()


@router.post("/api/commerce/show/start")
async def show_start():
    if not DIRECTOR:
        raise err(503, "带货导演未初始化")
    try:
        return await DIRECTOR.start()
    except RuntimeError as e:
        raise err(409, str(e)) from e


@router.post("/api/commerce/show/stop")
async def show_stop():
    if not DIRECTOR:
        raise err(503, "带货导演未初始化")
    return await DIRECTOR.stop()