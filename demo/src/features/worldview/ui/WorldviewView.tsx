import { useMemo, useState } from 'react'
import { GripVertical, Plus, Trash2 } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import {
  WORLDVIEW_FIELDS,
  type WorldviewTemplateId,
} from '@/features/worldview/model/fields'
import { cn } from '@/shared/lib/cn'

export function WorldviewView() {
  const worldview = useProjectStore((s) => s.worldview)
  const setWorldviewField = useProjectStore((s) => s.setWorldviewField)
  const applyTemplate = useProjectStore((s) => s.applyWorldviewTemplate)
  const addField = useProjectStore((s) => s.addWorldviewCustomField)
  const removeField = useProjectStore((s) => s.removeWorldviewField)
  const [activeKey, setActiveKey] = useState(WORLDVIEW_FIELDS[0]!.key)

  const items = useMemo(() => {
    const official = WORLDVIEW_FIELDS.map((f) => ({
      key: f.key,
      label: f.label,
      placeholder: f.placeholder,
      official: true as const,
    }))
    const custom = Object.keys(worldview)
      .filter((k) => k.startsWith('custom_') && !k.startsWith('__label__'))
      .map((k) => ({
        key: k,
        label: worldview[`__label__${k}`] || '自定义设定',
        placeholder: '在此填写…',
        official: false as const,
      }))
    return [...official, ...custom]
  }, [worldview])

  const apply = (template: WorldviewTemplateId) => {
    applyTemplate(template)
  }

  return (
    <div className="worldview-layout">
      <aside className="worldview-nav">
        <div className="wv-nav-head">
          <h3>世界观</h3>
          <button
            type="button"
            className="icon-chip accent"
            onClick={() => {
              const label = window.prompt('设定名称', '自定义设定')
              if (label == null) return
              addField(label)
            }}
          >
            <Plus size={14} />
            添加设定
          </button>
        </div>
        <ol className="wv-nav-list">
          {items.map((item, idx) => (
            <li key={item.key}>
              <button
                type="button"
                className={cn(activeKey === item.key && 'is-active')}
                onClick={() => {
                  setActiveKey(item.key)
                  document.getElementById(`wv-${item.key}`)?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  })
                }}
              >
                <GripVertical size={12} className="wv-grip" aria-hidden />
                <span className="wv-idx">{idx + 1}</span>
                <span>{item.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <div className="worldview-main">
        <header className="wv-main-head">
          <div>
            <p className="crumb">Setting · 项目级设定</p>
            <h2>世界观</h2>
            <p className="muted">
              官方模板只补空字段，不覆盖已有内容。AI 生成剧本时可读取这些约束。
            </p>
          </div>
          <button
            type="button"
            className="btn-accent"
            onClick={() => {
              const label = window.prompt('设定名称', '自定义设定')
              if (label == null) return
              addField(label)
            }}
          >
            <Plus size={14} />
            添加设定
          </button>
        </header>

        <section className="wv-templates">
          <h4>官方模板</h4>
          <div className="template-row">
            <button type="button" className="ticket-card" onClick={() => apply('short_drama')}>
              <div className="ticket-tags">
                <span className="ticket-tag">Official</span>
                <span className="ticket-tag soft">可补全</span>
              </div>
              <strong>短剧</strong>
              <span className="ticket-desc">强钩子 · 集末悬念 · 可切片</span>
              <div className="ticket-foot">
                <span className="ticket-barcode" aria-hidden />
                <span className="ticket-serial">#8362E2</span>
              </div>
            </button>
            <button type="button" className="ticket-card" onClick={() => apply('feature')}>
              <div className="ticket-tags">
                <span className="ticket-tag">Official</span>
                <span className="ticket-tag soft">可补全</span>
              </div>
              <strong>故事片</strong>
              <span className="ticket-desc">三幕结构 · 主题兑现 · 长弧</span>
              <div className="ticket-foot">
                <span className="ticket-barcode" aria-hidden />
                <span className="ticket-serial">#A91C3D</span>
              </div>
            </button>
          </div>
        </section>

        <div className="wv-grid">
          {items.map((item) => (
            <article
              key={item.key}
              id={`wv-${item.key}`}
              className={cn('wv-card', activeKey === item.key && 'is-active')}
            >
              <header>
                <h3>{item.label}</h3>
                <button
                  type="button"
                  className="icon-ghost"
                  title={item.official ? '清空' : '删除'}
                  onClick={() => removeField(item.key)}
                >
                  <Trash2 size={14} />
                </button>
              </header>
              <textarea
                value={worldview[item.key] ?? ''}
                placeholder={item.placeholder}
                rows={4}
                onChange={(e) => setWorldviewField(item.key, e.target.value)}
                onFocus={() => setActiveKey(item.key)}
              />
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
