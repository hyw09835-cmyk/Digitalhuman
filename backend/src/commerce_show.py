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
    """换装口令：短、硬切语义（官方 type11 user_text / 形象描述配合）。"""
    name = (hit.get("name") or hit.get("short") or "这套衣服").strip()
    custom = (hit.get("user_text") or "").strip()
    if custom:
        # 硬切：去掉「慢慢」「渐变」类措辞，压到官方建议短上下文
        t = re.sub(r"(慢慢|逐渐|渐变|过渡|融化|溶解)", "", custom)
        return (t.strip() or f"整套换成「{name}」，立刻切换，不要残留旧衣服")[:120]
    return f"整套换成「{name}」，立刻切换，不要残留旧衣服"[:120]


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
        self._current_garment_id = ""  # 当前 garment 套装 id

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
        self._apply_commerce_persona(True)
        try:
            self.engine._prompt_holder = "commerce"
        except Exception:  # noqa: BLE001
            pass
        # 专场期间强制开编排，缩短罚站
        try:
            self.engine._choreo_enabled = True
            self.engine._choreo_runs = 0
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
        self._note("带货专场开始 · 整形象硬切 · 讲完/安静就切，弹幕可打断")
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
        self._apply_commerce_persona(False)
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

    def _apply_commerce_persona(self, on: bool) -> None:
        """专场切到带货人设（官方 persona 模板风格）；结束恢复。"""
        try:
            if not on:
                prev = getattr(self, "_persona_before", None)
                if prev:
                    appconf.patch({"llm": {"persona": prev}})
                setattr(self, "_persona_before", None)
                return
            cur = str((appconf.load().get("llm") or {}).get("persona") or "").strip()
            cat = load_catalog()
            want = str(cat.get("persona") or "commerce_host").strip() or "commerce_host"
            self._persona_before = cur or "xiaoyu"
            if cur != want:
                appconf.patch({"llm": {"persona": want}})
                self._note(f"人设 → {want}")
        except Exception as e:  # noqa: BLE001
            print(f"[commerce] persona skip: {e}", flush=True)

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
                    await self._host_gesture(idx + 3)
                    await self._say(f"行，这套先这样。下一套「{nname}」。")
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

        # 1) 换装：编排短暂停 + 话术盖场；硬切瞬间不发 type9
        try:
            self.engine._choreo_pause(12.0)
            self.engine._mark_feed_pressure(4.0)
        except Exception:  # noqa: BLE001
            pass
        dress_task = asyncio.create_task(self._dress(it, wait_s))
        cover = self._dress_cover_lines(it)
        for ci, line in enumerate(cover):
            if self._stop or dress_task.done():
                break
            await self._say(line)
            await asyncio.sleep(0.22 if ci == 0 else 0.38)
        # 换装还没完再补一句互动，避免干等冷场
        if not dress_task.done() and not self._stop:
            await self._say("喜欢的先扣数字占着，我换好继续讲细节。")
        ok = False
        try:
            ok = await dress_task
        except Exception as e:  # noqa: BLE001
            self._note(f"换装异常: {str(e)[:80]}")
        if self._stop:
            return
        if not ok:
            self._note(f"「{name}」换装未确认，仍继续本 SKU 导演")
        else:
            # 硬切后稳住一下，再连续两条展示（有间隔），恢复互动感
            await asyncio.sleep(0.55)
            await self._host_gesture(1)
            await asyncio.sleep(0.45)
            await self._host_gesture(2)

        # 2) 换装完成后才开始计软超时（不把换装等待算进「死卡」）
        pitch_start = time.time()
        self._soft_deadline = pitch_start + soft_s
        self._slot_until = pitch_start + max_s
        self._last_intent_at = pitch_start

        self._sku_open = True
        slices = self._sku_slices(it)
        if not slices:
            slices = [f"身上这套是「{name}」，喜欢扣数字，尺码直接问。"]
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
                await asyncio.sleep(0.28)
                continue
            elapsed = now - pitch_start
            if self._should_advance_sku(elapsed, min_s, pitch_loops, now):
                break
            line = slices[si % len(slices)]
            si += 1
            if si % len(slices) == 0:
                self._sku_loops_done += 1
                self._note(f"{name} · 话术第 {self._sku_loops_done}/{pitch_loops} 轮")
            # 句句前带展示动作（压力期 _host_gesture 会自行跳过，不冷场也不硬叠）
            await self._host_gesture(si)
            await self._say(line)
            await asyncio.sleep(0.16)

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
        """短切片: intro → 多卖点 → 细节/场景/搭配 → 面料 → 上身感 → 尺码 → 促单。"""
        name = it.get("short") or it.get("name") or "这套"
        order = it.get("order") or ""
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

        def add_many(items, *, limit: int = 72, prefix: str = "") -> None:
            for raw in items or []:
                s = str(raw).strip()
                if not s:
                    continue
                add((prefix + s) if prefix else s, limit=limit)

        intro = (it.get("intro") or "").strip()
        intro = re.sub(
            r"(我)?(现在)?(马上)?换上(给你们看|给你看|看看)?[上身效果]*[。！]?$",
            "", intro).strip()
        add(intro)
        add(it.get("pitch") or "")
        add_many(it.get("pitch_lines") or [], limit=78)
        highs = [str(x).strip() for x in (it.get("highlights") or []) if str(x).strip()]
        if highs:
            add("细节看这儿，" + "，".join(highs[:4]), limit=78)
            # 单点拆开讲，避免一整串念完就空
            for h in highs[:4]:
                add(f"这一处是{h}", limit=40)
        add_many(it.get("details") or [], limit=78)
        add_many(it.get("scenes") or it.get("occasions") or [], limit=72)
        add_many(it.get("styling") or [], limit=72, prefix="")
        add(it.get("who_for") or "", limit=64)
        add(it.get("compare") or "", limit=72)
        add(it.get("fabric_short") or "", limit=64)
        # 面料再补一句长描述首句（与 short 不同才加）
        fab = (it.get("fabric") or "").strip()
        fab_s = (it.get("fabric_short") or "").strip()
        if fab and fab != fab_s:
            add(fab, limit=70)
        add(it.get("on_body") or "", limit=52)
        add_many(it.get("feel_lines") or [], limit=64)
        sg = (it.get("size_guide") or "").strip()
        if sg:
            add("尺码说一句，" + sg, limit=68)
        add(it.get("size_tip") or "", limit=64)
        ctas = [str(x).strip() for x in (it.get("cta_lines") or []) if str(x).strip()]
        if ctas:
            add_many(ctas, limit=56)
        else:
            dig = str(order) if order else "数字"
            add(it.get("urgency") or f"喜欢「{name}」扣{dig}，车里挂着。", limit=52)
            add(f"还想对比别的直接扣一到四，这套是「{name}」。", limit=52)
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
        """默认整形象硬切；失败可降级只换衣。"""
        if not self.engine._ws_ok():
            return False
        self._dressing = True
        try:
            out = await self.dress_outfit(it, holder="commerce")
            return bool((out or {}).get("ok"))
        finally:
            self._dressing = False

    async def dress_outfit(self, it: dict, *, holder: str = "commerce") -> dict:
        """对外统一换装：默认整形象硬切(switch_avatar 无转场)；可选 garment 兜底。"""
        cat = load_catalog()
        want = str(it.get("id") or "")
        name = it.get("short") or it.get("name") or want
        fresh = self._outfit_by_id(want, cat.get("outfits") or []) or it
        it = fresh
        mode = str(cat.get("dress_mode") or "avatar").strip().lower()
        fb_garment = bool(cat.get("dress_fallback_garment", True))
        fb_avatar = bool(cat.get("dress_fallback_avatar", False))
        # 显式只要 garment
        if mode in ("garment", "garment_only", "soft"):
            if self._current_garment_id and self._current_garment_id == want:
                self._note(f"「{name}」已是当前服装，跳过")
                return {"ok": True, "skipped": True, "mode": "same_garment", "outfit_id": want}
            try:
                out = await self._dress_via_garment(it, holder=holder)
                if out.get("ok"):
                    return out
                self._note(f"「{name}」只换衣未确认" + ("，尝试切形象" if fb_avatar else ""))
            except Exception as e:  # noqa: BLE001
                self._note(f"只换衣失败: {str(e)[:90]}" + (" → 切形象" if fb_avatar else ""))
                out = {"ok": False, "mode": "garment", "error": str(e)[:120]}
            if fb_avatar:
                return await self._dress_via_avatar(it, holder=holder)
            return out if isinstance(out, dict) else {"ok": False, "mode": "garment"}
        # 默认 / avatar：整体硬切（官方 type16，switch_videos=[]）
        try:
            out = await self._dress_via_avatar(it, holder=holder)
            if out.get("ok") or out.get("skipped"):
                return out
            self._note(f"「{name}」硬切未确认" + ("，尝试只换衣兜底" if fb_garment else ""))
        except Exception as e:  # noqa: BLE001
            self._note(f"硬切失败: {str(e)[:90]}" + (" → 只换衣兜底" if fb_garment else ""))
            out = {"ok": False, "mode": "switch_avatar", "error": str(e)[:120]}
        if not fb_garment:
            return out if isinstance(out, dict) else {"ok": False, "mode": "switch_avatar"}
        return await self._dress_via_garment(it, holder=holder)

    async def _dress_via_garment(self, it: dict, *, holder: str) -> dict:
        """type11 kind=garment：同一会话只换衣服；可与背景同帧挂上。"""
        want = str(it.get("id") or "")
        name = it.get("short") or it.get("name") or want
        uri = await self._upload_dress(it)
        ut = dress_user_text(it)
        stamp = int(time.time()) % 100000
        imgs = [{
            "image_uri": uri,
            "image_id": f"garment-{want}-{stamp}",
            "kind": "garment",
            "user_text": ut,
        }]
        # 与固定背景同一次 switch，避免 remove 后只挂景把衣服顶掉
        bg_cfg = appconf.load().get("background") or {}
        if bg_cfg.get("enabled", True):
            try:
                bg_uri, _src = await self.engine._resolve_background_uri(bg_cfg)
                self.engine._bg_cached_uri = bg_uri
                self.engine._bg_seq = int(getattr(self.engine, "_bg_seq", 0) or 0) + 1
                imgs.append({
                    "image_uri": bg_uri,
                    "image_id": f"live-bg-{self.engine._bg_seq}",
                    "kind": "background",
                    "user_text": (bg_cfg.get("user_text") or
                                  "保持固定直播棚景，人物主体与比例不变")[:200],
                })
            except Exception as e:  # noqa: BLE001
                print(f"[commerce] bg bundle skip: {e}", flush=True)
        self._note(f"只换衣「{name}」…")
        # 不用 prompt_replace（它会强制全部 kind=garment）；自管 remove→cool→switch
        who = (holder or "commerce").strip() or "commerce"
        async with self.engine._dress_lock:
            self.engine._prompt_holder = who
            if self.engine._prompt_mounted:
                await self.engine.prompt_op([], "remove", holder=who, force=True, cool_s=12.0)
                left = float(self.engine._prompt_cool_until or 0) - time.time()
                if left > 0:
                    await asyncio.sleep(left)
            else:
                await asyncio.sleep(0.8)
            t0 = time.time()
            out = await self.engine.prompt_op(imgs, "switch", holder=who, force=True)
            seq = int(out.get("seq_id") or 0)
            final = await self.engine.prompt_wait_final(t0, seq_id=seq, timeout=22.0)
            await asyncio.sleep(5.0)
            out["final"] = final
            out["final_ok"] = bool(final.get("success")) if final.get("success") is not None else True
        ok = bool(out.get("final_ok") or out.get("ok"))
        if ok:
            self._current_garment_id = want
            self.current_id = want
            self.engine._bg_active = any(
                str(x.get("kind")) == "background" for x in imgs)
            self._note(f"已换上 {name}（只换衣 garment"
                       + ("+背景" if self.engine._bg_active else "") + "）")
        out = dict(out or {})
        out.update({"ok": ok, "mode": "garment", "outfit_id": want, "name": name})
        return out

    async def _dress_via_avatar(self, it: dict, *, holder: str) -> dict:
        """降级：整形象 switch_avatar（更硬，但差异大）。"""
        want = str(it.get("id") or "")
        name = it.get("short") or it.get("name") or want
        aid = str(it.get("avatar_id") or "").strip()
        ready = str(it.get("prepare_status") or "").lower() == "ready" and bool(aid)
        if not ready:
            self._note(f"「{name}」无可用形象，无法降级切形象")
            return {"ok": False, "mode": "switch_avatar", "outfit_id": want,
                    "message": "造型未就绪"}
        cur_aid = str(getattr(self, "_current_avatar_id", "") or "")
        if cur_aid and cur_aid == aid and self._current_garment_id == want:
            self._note(f"「{name}」与当前画面同一形象，跳过")
            return {"ok": True, "skipped": True, "mode": "same_avatar",
                    "outfit_id": want, "avatar_id": aid}
        try:
            # settle 缩短：官方无转场时准备好即切，少空等
            out = await self.engine.switch_outfit_avatar(
                avatar_id=aid, holder=holder, settle_s=2.8)
        except Exception as e:  # noqa: BLE001
            self._note(f"形象切换失败: {str(e)[:100]}")
            return {"ok": False, "mode": "switch_avatar", "error": str(e)[:120]}
        ok = bool((out or {}).get("final_ok") or (out or {}).get("ok"))
        if ok:
            self._current_avatar_id = aid
            self._current_garment_id = want
            self.current_id = want
            self._note(f"已换上 {name}（整形象硬切 → {aid[:12]}…）")
        out = dict(out or {})
        out.update({"ok": ok, "mode": "switch_avatar", "outfit_id": want,
                    "name": name, "avatar_id": aid})
        return out

    async def _upload_dress(self, it: dict) -> str:
        """优先无人脸 *-dress.jpg；缺失则从预览自动裁头生成。"""
        oid = str(it.get("id") or "outfit")
        dress_name = str(it.get("ref_dress") or f"{oid}-dress.jpg")
        p = _asset(dress_name)
        if not p:
            preview = _asset(str(it.get("ref_preview") or ""))
            if not preview:
                raise RuntimeError(f"换装素材缺失: {dress_name}")
            dest = ASSETS / f"{oid}-dress.jpg"
            _crop_dress_from_preview(preview, dest)
            p = dest
            self._note(f"已自动生成无人脸换装图 {dest.name}")
        REFS.mkdir(parents=True, exist_ok=True)
        dest = REFS / p.name
        if p.resolve() != dest.resolve():
            dest.write_bytes(p.read_bytes())
        vu.configure(appconf.load().get("vidu") or {})
        ctype = mimetypes.guess_type(str(p))[0] or "image/jpeg"
        return await vu.upload_bytes(p.read_bytes(), ctype)

    # ── 带货主播肢体动作(官方 type=9，不出声) ─────────────
    # 官方 type9：单条明确动作；走动优先，禁热舞/定格；句末锁中景全身构图
    _HOST_GESTURES = (
        "向前自然走两步后站定看镜头，保持中景全身入画",
        "向左横移两步再走回画面中央看镜头，保持全身入画",
        "向右横移两步再走回画面中央看镜头，保持全身入画",
        "边向前走边抬手介绍身上衣服，保持全身入画",
        "侧身走两步展示全身再回正看镜头，镜头不推近",
        "右手掌心朝镜头介绍一下身上衣服，保持全身入画",
        "双手在腰侧比划版型和长度，保持全身入画",
        "双手捧着衣摆轻轻抖开展示面料，保持全身入画",
        "抬手顺着衣身向下比划长度，保持全身入画",
        "缓慢转四分之一圈展示侧面再回正看镜头，保持全身入画",
        "面向镜头微笑点头，保持中景全身入画",
        "身体前倾看弹幕再抬头笑，保持全身入画",
        "对镜头轻轻挥手，保持中景全身入画",
        "自然歪头看镜头笑一下，保持全身入画",
        "抬手整理衣领或袖口，保持中景构图",
        "后退半步再向前走半步站定，保持中景全身入画",
        "重心换到另一只脚站稳再看镜头，保持全身入画",
        "双手张开像在推荐好物再收回，保持全身入画",
    )

    def _dress_cover_lines(self, it: dict) -> list[str]:
        """换装等待时的盖场口播：先 intro，再卖点/细节，减少「静音干等」感。"""
        name = it.get("short") or it.get("name") or "这套"
        out: list[str] = []
        intro = (it.get("intro") or it.get("pitch") or "").strip()
        intro = re.sub(
            r"(我)?(现在)?(马上)?换上(给你们看|给你看|看看)?[上身效果]*[。！]?$",
            "", intro).strip()
        if intro:
            out.append(intro if intro.endswith(("。", "！", "？")) else intro + "。")
        else:
            out.append(f"先换上「{name}」，稍等我一下。")
        for key in ("pitch_lines", "details", "feel_lines"):
            for raw in (it.get(key) or [])[:2]:
                s = str(raw).strip()
                if not s:
                    continue
                if not s.endswith(("。", "！", "？", "~", "～")):
                    s += "。"
                if s not in out:
                    out.append(s)
                if len(out) >= 4:
                    break
            if len(out) >= 4:
                break
        out.append("造型这边马上好，喜欢的先盯着看。")
        return out[:5]

    async def _host_gesture(self, idx: int = 0) -> None:
        """切片间隙发一条自然语言动作；失败不影响口播。"""
        if not self.engine._ws_ok() or self._dressing:
            return
        busy = getattr(self.engine, "_auto_action_busy", None)
        if callable(busy):
            # 允许说话时比划；只在换装/喂流压力/硬切冷却时跳过
            why = busy(allow_while_speaking=True)
            if why in ("dressing", "feed_pressure", "avatar_switch"):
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
            pl = [str(x).strip() for x in (hit.get("pitch_lines") or []) if str(x).strip()]
            if pl:
                bits.append(pl[0])
            elif hit.get("pitch"):
                bits.append(str(hit.get("pitch")))
            if hit.get("fabric_short") or hit.get("fabric"):
                bits.append(hit.get("fabric_short") or hit["fabric"])
            det = [str(x).strip() for x in (hit.get("details") or []) if str(x).strip()]
            if det:
                bits.append(det[0])
            elif hit.get("on_body"):
                bits.append(str(hit.get("on_body")))
            await self._say("".join(bits[:4]))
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
            extra = ""
            pl = [str(x).strip() for x in (hit.get("pitch_lines") or []) if str(x).strip()]
            if pl:
                extra = pl[0]
            elif hit.get("pitch"):
                extra = str(hit.get("pitch"))
            who = (hit.get("who_for") or "").strip()
            await self._say(
                f"{nick}，你说的是「{hit.get('short')}」。{extra}"
                + (f"{who}" if who else "")
                + f"想看上身扣「再看{hit.get('order') or ''}」，问尺码面料搭配直接问。"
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
            f"你是服装直播间主播小鱼。只围绕下面目录答，口语一两句，总共不超过45字。\n"
            f"目录：\n" + "\n".join(lines) + "\n"
            f"硬性规则：{guards}\n"
            f"写法：像真人带货，别书面腔，别「首先其次」，别自称AI。"
            f"目录外衣服/色情/脱衣/嘲身材：一句拒并拉回四套。"
            f"闲聊就短回，顺口提扣一到四。别瞎报价瞎报库存。"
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


def _crop_dress_from_preview(preview: pathlib.Path, dress: pathlib.Path) -> None:
    from PIL import Image, ImageEnhance
    im = Image.open(preview).convert("RGB")
    w, h = im.size
    top = int(h * 0.20)
    crop = im.crop((int(w * 0.05), top, int(w * 0.95), h))
    crop = ImageEnhance.Contrast(crop).enhance(1.05)
    dress.parent.mkdir(parents=True, exist_ok=True)
    crop.save(dress, quality=93, optimize=True)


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