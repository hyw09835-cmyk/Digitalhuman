"""把短动作口令扩成更适合 Vidu 的写实动作描述。

舞台面板/弹幕仍可用短词（吃西瓜、拿出花）；真正 type9 下发前在这里补全：
实物从何而来、如何接触、如何咀嚼/展示，并强调不穿模、不凭空出现。
"""
from __future__ import annotations

import re

# 已经很长的描述不再二次扩写
_MAX_SHORT = 16

_EAT_RE = re.compile(r"^(吃|咬|啃)(.+)$")
_DRINK_RE = re.compile(r"^(喝|饮)(.+)$")
_TAKE_RE = re.compile(r"^(拿出|拿起|手持|举起)(.+)$")
_WEAR_RE = re.compile(r"^(戴上|戴|穿上|换上)(.+)$")


def _clean(s: str) -> str:
    return re.sub(r"\s+", "", (s or "").strip())


def enrich_action(text: str) -> str:
    """短口令 → Vidu 写实描述；已足够具体则原样返回。"""
    raw = (text or "").strip()
    if not raw:
        return raw
    # 英文手势 id（如 akanbe / finger_snap）：原样下发
    if re.match(r"^[A-Za-z][A-Za-z0-9_\- ]*$", raw.strip()):
        return raw
    t = _clean(raw)
    if len(t) > _MAX_SHORT and ("咀嚼" in t or "实物" in t or "不穿模" in t or "从" in t):
        return raw

    m = _EAT_RE.match(t)
    if m:
        food = m.group(2)
        return (
            f"双手从身侧自然端起一份真实的{food}实物，送到嘴边咬一口，"
            f"张合下巴认真咀嚼再吞咽，食物始终是实体、不漂浮、不穿模、不凭空变出"
        )

    m = _DRINK_RE.match(t)
    if m:
        drink = m.group(2)
        return (
            f"双手从身侧端起一杯装满的{drink}，凑到唇边小口喝，"
            f"喉部自然吞咽，杯子保持实体、不穿模、不凭空出现"
        )

    if t.startswith("嗑"):
        item = t[1:] or "瓜子"
        return (
            f"手里捏着真实的{item}，一颗一颗放进嘴里嗑开，腮帮轻动，"
            f"壳体实体不穿模、不凭空变出"
        )

    m = _TAKE_RE.match(t)
    if m:
        verb, item = m.group(1), m.group(2)
        # 玩具类保留玩具语义，但仍要求实体交接
        return (
            f"双手从身侧{verb}真实的{item}，举到胸口高度对着镜头展示，"
            f"物品从手中被拿出而非凭空出现，保持实体、不穿模、不漂浮"
        )

    m = _WEAR_RE.match(t)
    if m:
        verb, item = m.group(1), m.group(2)
        return (
            f"双手拿起真实的{item}，自然{verb}，动作连贯贴合身体，"
            f"配件实体不穿模、不凭空出现在头上"
        )

    # 涂口红 / 别头发等常见外表
    if "涂口红" in t:
        return "右手拿起一支真实口红，对着镜头轻轻涂抹嘴唇，动作慢、不穿模、口红实体不凭空出现"
    if t in ("别头发", "头发别到耳后"):
        return "用手指把耳侧头发轻轻别到耳后，动作自然连贯，不穿模"
    if t in ("甩头发",):
        return "轻轻甩动头发，发丝自然落下，动作幅度克制、不穿模"
    if t in ("双马尾", "高马尾", "扎丸子头", "编辫子"):
        return f"双手在脑后整理头发，自然变成{t}造型，发丝贴合头皮、不穿模、不瞬变"
    if t in ("反戴棒球帽",):
        return "双手拿起一顶真实棒球帽反戴到头上，帽檐朝后，实体不穿模、不凭空出现"
    if "墨镜" in t:
        return "双手拿起一副真实墨镜戴上，镜腿贴合耳侧，不穿模、不凭空出现"

    # 表情/手势短词：补一条写实约束，避免 Vidu 夸张瞬变
    if len(t) <= 12:
        return f"{raw}，动作自然连贯，肢体不穿模，不要瞬变、不要凭空出现道具"

    return raw
