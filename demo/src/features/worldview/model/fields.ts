export interface WorldviewFieldDef {
  key: string
  label: string
  placeholder: string
}

/** Official worldview template fields (项目级设定). */
export const WORLDVIEW_FIELDS: WorldviewFieldDef[] = [
  { key: 'one_liner', label: '一句话故事', placeholder: '用一句话讲清故事核…' },
  { key: 'core_issue', label: '核心议题', placeholder: '故事真正讨论什么…' },
  { key: 'theme', label: '主题', placeholder: '主题 / 母题…' },
  { key: 'setting', label: '设定', placeholder: '时代、空间、特殊设定…' },
  { key: 'audience', label: '受众', placeholder: '目标观众画像…' },
  { key: 'info_gap', label: '信息差', placeholder: '观众知道什么、角色不知道什么…' },
  { key: 'synopsis', label: '故事梗概', placeholder: '200–400 字梗概…' },
  { key: 'main_hook', label: '主钩子', placeholder: '第一集必须抓住人的钩子…' },
  { key: 'background', label: '背景', placeholder: '历史 / 社会 / 前史…' },
  { key: 'innovation', label: '创新点', placeholder: '与同类作品的差异…' },
  { key: 'world_rules', label: '世界规则', placeholder: '不可违背的世界法则…' },
  { key: 'core_emotion', label: '核心情绪', placeholder: '全片主导情绪…' },
  { key: 'core_persona', label: '核心人设', placeholder: '主角人设一句到三段…' },
  { key: 'character_bio', label: '人物小传', placeholder: '关键人物小传…' },
  { key: 'plot_frame', label: '情节框架', placeholder: '三幕 / 短剧钩子结构…' },
  { key: 'audience_emotion', label: '观众情绪', placeholder: '希望观众感到什么…' },
  { key: 'commercial', label: '商业价值', placeholder: '平台、题材、传播点…' },
  { key: 'underlying_logic', label: '底层逻辑', placeholder: '因果与欲望驱动逻辑…' },
  { key: 'methodology', label: '创作方法', placeholder: '你希望 AI / 团队遵循的方法…' },
]

export type WorldviewValues = Record<string, string>

export type WorldviewTemplateId = 'blank' | 'short_drama' | 'feature'

export function emptyWorldview(): WorldviewValues {
  return Object.fromEntries(WORLDVIEW_FIELDS.map((f) => [f.key, '']))
}

export function applyWorldviewTemplate(
  current: WorldviewValues,
  template: WorldviewTemplateId,
): WorldviewValues {
  const next = { ...current }
  const fill = (key: string, value: string) => {
    if (!next[key]?.trim()) next[key] = value
  }

  if (template === 'short_drama') {
    fill('audience', '竖屏短剧用户 · 18–35 · 强钩子偏好')
    fill('main_hook', '开场 30 秒必须出现非常规信息或身份反转')
    fill('plot_frame', '每集一个小反转；集末悬念；3–5 场推进')
    fill('core_emotion', '好奇 → 紧张 → 短暂释放 → 更大悬念')
    fill('commercial', '适合系列化连载与高完播率切片')
    fill('methodology', '先定人设与钩子，再写可拍动作，对白短、密、有目的')
  }

  if (template === 'feature') {
    fill('audience', '院线 / 流媒体长片观众')
    fill('plot_frame', '三幕结构：建置 → 对抗 → 解决；中点价值翻转')
    fill('core_emotion', '长期情绪弧，而非单集惊吓')
    fill('commercial', '完整人物弧与主题兑现优先于碎片钩子')
    fill('methodology', '大纲与世界观稳定后再扩写场景；保护主题一致性')
  }

  return next
}

export function worldviewToBriefText(values: WorldviewValues): string {
  return WORLDVIEW_FIELDS.map((f) => {
    const v = values[f.key]?.trim()
    return v ? `【${f.label}】${v}` : ''
  })
    .filter(Boolean)
    .join('\n')
}

export const SAMPLE_WORLDVIEW: WorldviewValues = {
  ...emptyWorldview(),
  one_liner: '孤岛灯塔看守失踪后，女儿收到只喊自己名字的无线电呼叫。',
  core_issue: '当身份被外部声音“命名”，人还能否守住自我边界？',
  theme: '失落、继承与不可返回的海',
  setting: '当代沿海孤岛 · 仍使用老式短波电台的灯塔站',
  audience: '喜欢潮湿悬疑与克制惊悚的青年观众',
  info_gap: '观众先听到呼叫；玛拉后知那是父亲的录音与实时叠加',
  synopsis:
    '玛拉回到废弃灯塔寻找失踪的父亲。暴雨夜无线电突然呼叫她的名字，引导她发现被挫平的铜钥匙与值班日志。她逐渐意识到呼叫来自父亲留下的循环录音，以及另一股仍在海上的活人信号。',
  main_hook: '无线电第一次准确叫出主角全名',
  background: '灯塔因事故停运三年；官方结案为溺亡，家属不信',
  innovation: '把“被命名”做成恐怖机制，而非鬼怪跳吓',
  world_rules: '无线电只会在潮位越过红线时接通；钥匙齿决定哪扇门能开',
  core_emotion: '潮湿的不安与克制的悲伤',
  core_persona: '玛拉：理性、压抑、不肯承认自己其实想留下',
  character_bio: '父亲是固执的老看守；无线电像第三个角色，冷静、重复、带刺',
  plot_frame: '发现呼叫 → 码头物证 → 日志真相 → 决定是否入禁海',
  audience_emotion: '先好奇，再压迫，最后留下未解的海上回声',
  commercial: '适合短剧开篇样片与悬疑系列第一集',
  underlying_logic: '每一次回应呼叫，都会失去一个安全选项',
  methodology: '场次标题可拍；对白短；动作承担信息，不靠解释',
}
