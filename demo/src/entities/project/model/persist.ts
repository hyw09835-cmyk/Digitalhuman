import type { BeatItem } from '@/features/beats/lib/derive-beats'
import type {
  CharacterEntity,
  Episode,
  InspirationNote,
  LocationEntity,
  ProjectMeta,
  ScriptStats,
  ShotItem,
  WorkspaceDimension,
} from '@/shared/types/screenplay'
import type { WorldviewValues } from '@/features/worldview/model/fields'

const STORAGE_KEY = 'script_studio_project_v1'

export interface PersistedProject {
  version: 1
  savedAt: string
  project: ProjectMeta
  episodes: Episode[]
  activeEpisodeId: string
  dimension: WorkspaceDimension
  stats: ScriptStats
  inspirations: InspirationNote[]
  worldview: WorldviewValues
  characters: CharacterEntity[]
  locations: LocationEntity[]
  shotsByEpisode: Record<string, ShotItem[]>
  beatsByEpisode?: Record<string, BeatItem[]>
}

export function loadPersistedProject(): PersistedProject | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as PersistedProject
    if (data.version !== 1 || !data.project || !Array.isArray(data.episodes)) return null
    return data
  } catch {
    return null
  }
}

export function savePersistedProject(data: Omit<PersistedProject, 'version' | 'savedAt'>) {
  const payload: PersistedProject = {
    version: 1,
    savedAt: new Date().toISOString(),
    ...data,
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
}

export function clearPersistedProject() {
  localStorage.removeItem(STORAGE_KEY)
}
