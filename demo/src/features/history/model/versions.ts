import type { BeatItem } from '@/features/beats/lib/derive-beats'
import type { Episode, CharacterEntity, LocationEntity, ShotItem } from '@/shared/types/screenplay'
import type { WorldviewValues } from '@/features/worldview/model/fields'
import { createId } from '@/shared/lib/id'

const KEY = 'script_studio_versions_v1'
const MAX = 30

export interface ProjectSnapshot {
  id: string
  name: string
  note: string
  createdAt: string
  activeEpisodeId: string
  episodes: Episode[]
  characters: CharacterEntity[]
  locations: LocationEntity[]
  worldview: WorldviewValues
  shotsByEpisode: Record<string, ShotItem[]>
  beatsByEpisode?: Record<string, BeatItem[]>
}

export function listSnapshots(): ProjectSnapshot[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const list = JSON.parse(raw) as ProjectSnapshot[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function saveSnapshot(
  partial: Omit<ProjectSnapshot, 'id' | 'createdAt'>,
): ProjectSnapshot {
  const snap: ProjectSnapshot = {
    ...partial,
    id: createId('ver'),
    createdAt: new Date().toISOString(),
  }
  const next = [snap, ...listSnapshots()].slice(0, MAX)
  localStorage.setItem(KEY, JSON.stringify(next))
  return snap
}

export function getSnapshot(id: string): ProjectSnapshot | null {
  return listSnapshots().find((s) => s.id === id) ?? null
}

export function deleteSnapshot(id: string) {
  const next = listSnapshots().filter((s) => s.id !== id)
  localStorage.setItem(KEY, JSON.stringify(next))
}

export function renameSnapshot(id: string, name: string, note?: string) {
  const next = listSnapshots().map((s) =>
    s.id === id ? { ...s, name, note: note ?? s.note } : s,
  )
  localStorage.setItem(KEY, JSON.stringify(next))
}
