import { useCallback } from 'react'
import { AppShell } from '@/features/workspace/ui/AppShell'
import { ScreenplayEditor } from '@/features/editor/ui/ScreenplayEditor'
import { OutlineView } from '@/features/outline/ui/OutlineView'
import { ScenesView } from '@/features/scenes/ui/ScenesView'
import { WorldviewView } from '@/features/worldview/ui/WorldviewView'
import { CharactersView } from '@/features/characters/ui/CharactersView'
import { LocationsView } from '@/features/locations/ui/LocationsView'
import { StoryboardView } from '@/features/storyboard/ui/StoryboardView'
import { BeatsView } from '@/features/beats/ui/BeatsView'
import { HistoryView } from '@/features/history/ui/HistoryView'
import { AiPanel } from '@/features/ai/ui/AiPanel'
import { AiFabButton } from '@/features/ai/ui/AiFabButton'
import { useAiStore } from '@/features/ai/model/store'
import { useProjectStore } from '@/entities/project/model/store'
import {
  applyGeneratedScriptAnimated,
  useEditorBridge,
} from '@/features/editor/model/editor-bridge'

export function ScriptWorkspacePage() {
  const dimension = useProjectStore((s) => s.dimension)
  const episode = useProjectStore((s) => {
    return s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
  })
  const setOpen = useAiStore((s) => s.setOpen)
  const open = useAiStore((s) => s.open)
  const busy = useAiStore((s) => s.busy)
  const runTransform = useAiStore((s) => s.runTransform)
  const configured = useAiStore((s) => s.configured)
  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen)
  const setDimension = useProjectStore((s) => s.setDimension)
  const selectionText = useEditorBridge((s) => s.selectionText)

  const applyGenerated = useCallback(
    async (plain: string) => {
      setDimension('script')
      await applyGeneratedScriptAnimated(plain)
    },
    [setDimension],
  )

  const handleTransform = useCallback(
    async (mode: 'rewrite' | 'expand' | 'describe') => {
      setOpen(true)
      if (!configured) {
        setSettingsOpen(true)
        return
      }
      const source =
        selectionText.trim() ||
        episode.contentText.split('\n').slice(0, 12).join('\n') ||
        '内景 · 未命名地点 · 日'
      const result = await runTransform(source, mode)
      if (!result) return
      await applyGenerated(result)
    },
    [
      selectionText,
      episode.contentText,
      runTransform,
      setOpen,
      applyGenerated,
      configured,
      setSettingsOpen,
    ],
  )

  const showEditor = dimension === 'script' || dimension === 'cover'

  return (
    <AppShell
      onTransform={handleTransform}
      aiFab={
        <AiFabButton open={open} busy={busy} onToggle={() => setOpen(!open)} />
      }
    >
      {showEditor && <ScreenplayEditor onTransform={handleTransform} />}
      {dimension === 'outline' && <OutlineView />}
      {dimension === 'beats' && <BeatsView key={episode.id} />}
      {dimension === 'storyboard' && <StoryboardView key={episode.id} />}
      {dimension === 'characters' && <CharactersView />}
      {dimension === 'worldview' && <WorldviewView />}
      {dimension === 'scenes' && <ScenesView />}
      {dimension === 'locations' && <LocationsView />}
      {dimension === 'history' && <HistoryView />}
      <AiPanel onApplyScript={(plain) => void applyGenerated(plain)} />
    </AppShell>
  )
}
