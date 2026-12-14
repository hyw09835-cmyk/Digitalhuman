export type MicroEffectId =
  | 'float-shadow'
  | 'scale-feedback'
  | 'press-inset'
  | 'outer-glow'
  | 'border-flow'
  | 'gradient-swap'
  | 'text-rise'
  | 'icon-orbit'
  | 'dashed-ring'
  | 'ripple'
  | 'double-bounce'
  | 'longpress-fill'
  | 'loading'
  | 'success'
  | 'error-shake'
  | 'disabled-tip'
  | 'pulse-breath'
  | 'magnetic'

export interface MicroEffectMeta {
  id: MicroEffectId
  title: string
  blurb: string
}

export const MICRO_EFFECTS: MicroEffectMeta[] = [
  { id: 'float-shadow', title: '上浮阴影', blurb: '悬停抬升并加深阴影' },
  { id: 'scale-feedback', title: '缩放反馈', blurb: '按下轻微缩小，松开回弹' },
  { id: 'press-inset', title: '按压凹陷', blurb: '内阴影模拟物理按压' },
  { id: 'outer-glow', title: '外发光高亮', blurb: '悬停外圈柔光描边' },
  { id: 'border-flow', title: '边框流光', blurb: '旋转渐变描边流光' },
  { id: 'gradient-swap', title: '背景渐变切换', blurb: '悬停背景渐变位移' },
  { id: 'text-rise', title: '文字上移', blurb: '标签上浮露出副文案' },
  { id: 'icon-orbit', title: '图标旋转位移', blurb: '图标旋转并横向位移' },
  { id: 'dashed-ring', title: '外围虚线环绕', blurb: '虚线环悬停旋转' },
  { id: 'ripple', title: '点击涟漪波纹', blurb: '点击位置扩散涟漪' },
  { id: 'double-bounce', title: '双击弹跳放大', blurb: '双击触发弹性放大' },
  { id: 'longpress-fill', title: '长按进度填充', blurb: '长按进度条填满触发' },
  { id: 'loading', title: '加载状态切换', blurb: '切换为加载环与禁用' },
  { id: 'success', title: '成功态切换', blurb: '完成后勾选反馈' },
  { id: 'error-shake', title: '错误抖动', blurb: '失败时横向抖动' },
  { id: 'disabled-tip', title: '禁用悬浮提示', blurb: '禁用态悬停显示原因' },
  { id: 'pulse-breath', title: '脉冲呼吸', blurb: '轻呼吸光晕吸引注意' },
  { id: 'magnetic', title: '磁吸跟随', blurb: '指针靠近时轻微跟随' },
]
