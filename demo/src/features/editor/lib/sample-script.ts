/** Default demo screenplay (Asian-style friendly plain text → TipTap HTML). */
export const SAMPLE_SCRIPT_HTML = `
<p data-type="scene_heading">内景 · 灯塔控制室 · 夜</p>
<p data-type="action">暴雨敲打铁皮屋顶。玛拉把湿透的无线电贴在耳边，灯火忽明忽暗。</p>
<p data-type="character">玛拉</p>
<p data-type="parenthetical">压低声音</p>
<p data-type="dialogue">重复一遍。你说——灯塔还在吗？</p>
<p data-type="action">静电爆发。她盯着黑暗中的海平线，像在等一个不可能出现的回答。</p>
<p data-type="character">无线电</p>
<p data-type="dialogue">……玛拉……你自己的名字……</p>
<p data-type="transition">切至：</p>
<p data-type="scene_heading">外景 · 礁石码头 · 夜</p>
<p data-type="action">一艘无人小艇撞击木桩。甲板上只有一只铜钥匙，齿尖被挫平。</p>
`.trim()

export const SAMPLE_OUTLINE = `1. 开场：暴雨夜的灯塔——玛拉收到异常呼叫
2. 激励事件：无线电喊出她的名字
3. 码头发现：铜钥匙指向失踪的灯塔看守
4. 中点预告：她必须决定是否进入禁海区`

export function plainScriptToHtml(text: string): string {
  const lines = text.split('\n')
  const html: string[] = []

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) continue

    let type = 'action'
    if (/^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|内景|外景|内\/外)/i.test(line.trim())) {
      type = 'scene_heading'
    } else if (/^(切至|淡出|淡入|CUT TO|FADE)/i.test(line.trim())) {
      type = 'transition'
    } else if (/^\(.*\)$/.test(line.trim())) {
      type = 'parenthetical'
    } else if (
      /^[A-Z\u4e00-\u9fff][A-Z0-9 \u4e00-\u9fff·]{0,20}$/.test(line.trim()) &&
      line.trim().length <= 16
    ) {
      type = 'character'
    } else if (html.length > 0 && html[html.length - 1]?.includes('data-type="character"')) {
      type = 'dialogue'
    } else if (html.length > 0 && html[html.length - 1]?.includes('data-type="parenthetical"')) {
      type = 'dialogue'
    }

    const escaped = line
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
    html.push(`<p data-type="${type}">${escaped}</p>`)
  }

  return html.join('') || '<p data-type="action"></p>'
}
