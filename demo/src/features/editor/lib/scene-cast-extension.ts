import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseNode } from '@tiptap/pm/model'

const TYPE_ATTR = 'data-type'

function nodeType(node: ProseNode): string {
  return (node.attrs[TYPE_ATTR] as string) || 'action'
}

/** Collect character cues until the next scene heading. */
function collectCast(doc: ProseNode, from: number): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  doc.nodesBetween(from, doc.content.size, (node, pos) => {
    if (pos < from) return true
    if (node.type.name !== 'paragraph') return true
    const type = nodeType(node)
    if (type === 'scene_heading') return false
    if (type === 'character') {
      const name = node.textContent.trim().replace(/\s*[：:].*$/, '').replace(/\s*\(.*\)$/, '')
      if (name && !seen.has(name)) {
        seen.add(name)
        names.push(name)
      }
    }
    return true
  })
  return names
}

/**
 * Laper-style “出场人物” widget under each scene heading (decorative, not exported text).
 */
export const SceneCastExtension = Extension.create({
  name: 'sceneCastDecorations',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('sceneCastDecorations'),
        props: {
          decorations(state) {
            const decos: ReturnType<typeof Decoration.widget>[] = []
            state.doc.forEach((node, offset) => {
              if (node.type.name !== 'paragraph') return
              if (nodeType(node) !== 'scene_heading') return
              const cast = collectCast(state.doc, offset + node.nodeSize)
              if (cast.length === 0) return
              const label = `出场人物：${cast.join('、')}`
              decos.push(
                Decoration.widget(
                  offset + node.nodeSize,
                  () => {
                    const el = document.createElement('div')
                    el.className = 'sp-scene-cast'
                    el.textContent = label
                    el.contentEditable = 'false'
                    return el
                  },
                  { side: 1, key: `cast-${offset}` },
                ),
              )
            })
            return DecorationSet.create(state.doc, decos)
          },
        },
      }),
    ]
  },
})
