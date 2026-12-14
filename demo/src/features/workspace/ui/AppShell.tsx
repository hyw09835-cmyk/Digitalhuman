import type { ReactNode } from 'react'
import { IconRail } from '@/features/workspace/ui/IconRail'
import { ProjectPanel } from '@/features/workspace/ui/ProjectPanel'
import { RightInspector } from '@/features/workspace/ui/RightInspector'
import { ExportModal } from '@/features/workspace/ui/ExportModal'

interface Props {
  children: ReactNode
  onTransform: (mode: 'rewrite' | 'expand' | 'describe') => void
  aiFab: ReactNode
}

export function AppShell({ children, onTransform, aiFab }: Props) {
  return (
    <div className="app-shell">
      <IconRail />
      <ProjectPanel onTransform={onTransform} />
      <main className="main-stage">{children}</main>
      <RightInspector />
      {aiFab}
      <ExportModal />
    </div>
  )
}
