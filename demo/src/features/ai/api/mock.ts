import type { GenerateBrief } from '@/shared/types/screenplay'

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

export async function mockGenerateScript(brief: GenerateBrief): Promise<string> {
  await sleep(900 + Math.random() * 600)

  const hero = brief.protagonist?.trim() || '玛拉'
  const foe = brief.antagonist?.trim() || '失踪的看守'
  const tone = brief.tone?.trim() || '悬疑 · 潮湿 · 克制'
  const premise = brief.premise.trim() || '一座孤岛灯塔收到不该存在的呼叫'
  const hookLine = brief.worldviewContext?.includes('主钩子')
    ? '无线电第一次准确叫出她的全名。'
    : '静电里忽然出现她的名字。'

  return [
    `内景 · 灯塔控制室 · 夜`,
    `暴雨砸在玻璃上。${hero}把湿透的无线电贴在耳边。仪表盘的指针乱跳，像在说谎。`,
    ``,
    hero,
    `（压低声音）`,
    `重复一遍。你说——灯塔还在吗？`,
    ``,
    `静电撕开寂静。${hookLine}她盯着黑暗里的海平线，等一个不该出现的回答。`,
    ``,
    `无线电`,
    `……${hero}……你自己的名字……`,
    ``,
    `切至：`,
    ``,
    `外景 · 礁石码头 · 夜`,
    `一艘无人小艇撞击木桩。甲板上只有一只铜钥匙——齿尖被挫平。远处，${foe}留下的脚印被潮水一点点抹掉。`,
    ``,
    hero,
    `你想让我来找你。那就别躲在雨里。`,
    ``,
    `内景 · 档案室 · 日`,
    `${hero}翻开发霉的值班日志。最后一页只写着一行字：「当无线电学会叫你的名字，海就会要人。」笔迹与${foe}的签名一致。`,
    ``,
    `字幕`,
    `【基调：${tone}】`,
    `【故事核：${premise}】`,
    brief.worldviewContext ? `【已参考世界观设定】` : '',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
}

export async function mockRewrite(selection: string, mode: 'rewrite' | 'expand' | 'describe') {
  await sleep(700)
  const base = selection.trim() || '（空选区）'
  if (mode === 'expand') {
    return `${base}\n她停顿半秒，雨水顺着袖口滴进掌心。远处雷声像有人在敲舱门。`
  }
  if (mode === 'describe') {
    return `【场面描写】灯光忽明忽暗。空气里有铁锈与柴油的味道。${base}`
  }
  return base
    .replace(/突然/g, '忽然')
    .replace(/非常/g, '格外')
    .concat('\n（改写：收紧对白，强化可拍动作）')
}
