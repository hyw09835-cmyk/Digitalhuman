import { useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { useProjectStore } from '@/entities/project/model/store'
import { htmlFromGeneratedPlain, useEditorBridge } from '@/features/editor/model/editor-bridge'
import { useExportUiStore } from '@/features/workspace/model/export-ui'

export function ProjectIoBar() {
  const importFountain = useProjectStore((s) => s.importFountain)
  const persistNow = useProjectStore((s) => s.persistNow)
  const dirty = useProjectStore((s) => s.dirty)
  const lastSavedAt = useProjectStore((s) => s.lastSavedAt)
  const setExportOpen = useExportUiStore((s) => s.setOpen)
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <div className="io-bar">
      <button type="button" className="btn-ghost compact" onClick={() => setExportOpen(true)}>
        <Download size={13} />
        导出
      </button>
      <button type="button" className="btn-ghost compact" onClick={() => fileRef.current?.click()}>
        <Upload size={13} />
        导入
      </button>
      <button type="button" className="btn-ghost compact" onClick={persistNow}>
        {dirty ? '保存本地' : '已保存'}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".fountain,.txt,text/plain"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          const text = await file.text()
          importFountain(text)
          const html = htmlFromGeneratedPlain(text)
          const editor = useEditorBridge.getState().editor
          if (editor && !editor.isDestroyed) {
            editor.commands.setContent(html, { emitUpdate: true })
          }
        }}
      />
      {lastSavedAt && (
        <span className="io-meta">
          {new Date(lastSavedAt).toLocaleTimeString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      )}
    </div>
  )
}
