import { create } from 'zustand'
import { createId } from '@/shared/lib/id'
import {
  deriveCharactersFromScript,
  deriveLocationsFromScript,
} from '@/features/editor/lib/derive-entities'
import {
  blocksToFountain,
  blocksToHtml,
  fountainToBlocks,
  htmlToBlocks,
  plainTextFromBlocks,
} from '@/features/editor/lib/fountain'
import {
  deriveBeatsFromScriptAndOutline,
  type BeatItem,
} from '@/features/beats/lib/derive-beats'
import { deriveShotsFromScript } from '@/features/editor/lib/shots'
import { computeScriptStats, extractOutlineFromScript } from '@/features/editor/lib/stats'
import {
  deleteSnapshot,
  getSnapshot,
  listSnapshots,
  saveSnapshot,
  type ProjectSnapshot,
} from '@/features/history/model/versions'
import {
  SAMPLE_OUTLINE,
  SAMPLE_SCRIPT_HTML,
  plainScriptToHtml,
} from '@/features/editor/lib/sample-script'
import {
  SAMPLE_WORLDVIEW,
  applyWorldviewTemplate,
  emptyWorldview,
  type WorldviewTemplateId,
  type WorldviewValues,
} from '@/features/worldview/model/fields'
import {
  loadPersistedProject,
  savePersistedProject,
  type PersistedProject,
} from '@/entities/project/model/persist'
import type {
  CharacterEntity,
  Episode,
  InspirationNote,
  LocationEntity,
  ProjectKind,
  ProjectMeta,
  ScriptFormat,
  ScriptLayoutMode,
  ScriptStats,
  ShotItem,
  WorkspaceDimension,
} from '@/shared/types/screenplay'

interface ProjectState {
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
  beatsByEpisode: Record<string, BeatItem[]>
  outlineAutoSync: boolean
  dirty: boolean
  lastSavedAt: string | null
  pendingSceneJump: string | null

  setDimension: (d: WorkspaceDimension) => void
  setActiveEpisode: (id: string) => void
  addEpisode: () => void
  renameEpisode: (id: string, title: string) => void
  removeEpisode: (id: string) => void
  setFormat: (format: ScriptFormat) => void
  setLayoutMode: (mode: ScriptLayoutMode) => void
  setKind: (kind: ProjectKind) => void
  setTitle: (title: string) => void
  updateEpisodeContent: (payload: {
    text: string
    json: Record<string, unknown>
    html?: string
  }) => void
  replaceEpisodeScript: (htmlText: string, plainText: string) => void
  setOutline: (outline: string) => void
  syncOutlineFromScript: () => void
  setOutlineAutoSync: (value: boolean) => void
  addInspiration: (text: string) => void
  removeInspiration: (id: string) => void
  setWorldviewField: (key: string, value: string) => void
  applyWorldviewTemplate: (template: WorldviewTemplateId) => void
  addWorldviewCustomField: (label: string) => void
  removeWorldviewField: (key: string) => void
  upsertCharacter: (character: CharacterEntity) => void
  removeCharacter: (id: string) => void
  addCharacter: () => void
  upsertLocation: (location: LocationEntity) => void
  removeLocation: (id: string) => void
  setShots: (episodeId: string, shots: ShotItem[]) => void
  upsertShot: (episodeId: string, shot: ShotItem) => void
  removeShot: (episodeId: string, shotId: string) => void
  rebuildShotsFromScript: () => void
  setBeats: (episodeId: string, beats: BeatItem[]) => void
  upsertBeat: (episodeId: string, beat: BeatItem) => void
  removeBeat: (episodeId: string, beatId: string) => void
  exportFountain: () => string
  importFountain: (fountain: string) => void
  persistNow: () => void
  createVersion: (name: string, note?: string) => ProjectSnapshot
  restoreVersion: (id: string) => boolean
  listVersions: () => ProjectSnapshot[]
  removeVersion: (id: string) => void
  requestSceneJump: (heading: string) => void
  clearSceneJump: () => void
  getActiveEpisode: () => Episode
  getActiveShots: () => ShotItem[]
}

function makeEpisode(order: number, partial?: Partial<Episode>): Episode {
  const now = new Date().toISOString()
  return {
    id: `ep_${String(order).padStart(3, '0')}`,
    title: order === 1 ? '第一集' : `第 ${order} 集`,
    order,
    contentJson: {},
    contentHtml: '<p data-type="action"></p>',
    contentText: '',
    outline: '',
    updatedAt: now,
    ...partial,
  }
}

const ep1Text = SAMPLE_SCRIPT_HTML.replace(/<[^>]+>/g, '\n')
  .replace(/\n+/g, '\n')
  .trim()

const ep1 = makeEpisode(1, {
  id: 'ep_001',
  title: '第一集',
  contentHtml: SAMPLE_SCRIPT_HTML,
  contentText: ep1Text,
  outline: SAMPLE_OUTLINE,
})

const initialEpisodes = [
  ep1,
  makeEpisode(2, { id: 'ep_002', title: '第二集' }),
  makeEpisode(3, { id: 'ep_003', title: '第三集' }),
]

const initialCharacters = deriveCharactersFromScript(ep1Text, [
  {
    id: 'char_mara',
    name: '玛拉',
    role: '主角',
    bio: '失踪看守的女儿，理性压抑。',
    derived: false,
  },
])

const initialLocations = deriveLocationsFromScript(ep1Text, [])
const initialShots = { ep_001: deriveShotsFromScript(ep1Text, []) }
const initialBeats = {
  ep_001: deriveBeatsFromScriptAndOutline(ep1Text, SAMPLE_OUTLINE),
}

type BootstrapState = Pick<
  ProjectState,
  | 'project'
  | 'episodes'
  | 'activeEpisodeId'
  | 'dimension'
  | 'stats'
  | 'inspirations'
  | 'worldview'
  | 'characters'
  | 'locations'
  | 'shotsByEpisode'
  | 'beatsByEpisode'
  | 'outlineAutoSync'
  | 'dirty'
  | 'lastSavedAt'
  | 'pendingSceneJump'
>

function buildDefaultState(): BootstrapState {
  return {
    project: {
      id: '458bc9d9-d2cd-4bd0-b7e2-3037323616c7',
      title: '新剧本 3/11 17:20',
      kind: 'series',
      format: 'asian',
      layoutMode: 'flow',
      createdAt: new Date().toISOString(),
    },
    episodes: initialEpisodes,
    activeEpisodeId: 'ep_001',
    dimension: 'script',
    stats: computeScriptStats(ep1Text),
    inspirations: [],
    worldview: { ...SAMPLE_WORLDVIEW },
    characters: initialCharacters,
    locations: initialLocations,
    shotsByEpisode: initialShots,
    beatsByEpisode: initialBeats,
    outlineAutoSync: false,
    dirty: false,
    lastSavedAt: null,
    pendingSceneJump: null,
  }
}

function hydrate(): BootstrapState {
  const saved = loadPersistedProject()
  if (!saved) return buildDefaultState()
  return {
    project: saved.project,
    episodes: saved.episodes,
    activeEpisodeId: saved.activeEpisodeId,
    dimension: saved.dimension,
    stats: saved.stats,
    inspirations: saved.inspirations,
    worldview: saved.worldview,
    characters: saved.characters,
    locations: saved.locations,
    shotsByEpisode: saved.shotsByEpisode || {},
    beatsByEpisode: saved.beatsByEpisode || {},
    outlineAutoSync: false,
    dirty: false,
    lastSavedAt: saved.savedAt,
    pendingSceneJump: null,
  }
}

function persistSlice(get: () => ProjectState) {
  const s = get()
  savePersistedProject({
    project: s.project,
    episodes: s.episodes,
    activeEpisodeId: s.activeEpisodeId,
    dimension: s.dimension,
    stats: s.stats,
    inspirations: s.inspirations,
    worldview: s.worldview,
    characters: s.characters,
    locations: s.locations,
    shotsByEpisode: s.shotsByEpisode,
    beatsByEpisode: s.beatsByEpisode,
  })
}

let persistTimer: number | null = null
function schedulePersist(get: () => ProjectState) {
  if (typeof window === 'undefined') return
  if (persistTimer) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistSlice(get)
    useProjectStore.setState({ dirty: false, lastSavedAt: new Date().toISOString() })
  }, 500)
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  ...hydrate(),

  setDimension: (dimension) => {
    set({ dimension })
    schedulePersist(get)
  },

  setActiveEpisode: (id) => {
    const ep = get().episodes.find((e) => e.id === id)
    if (!ep) return
    set({
      activeEpisodeId: id,
      stats: computeScriptStats(ep.contentText),
      dimension: 'script',
    })
    schedulePersist(get)
  },

  addEpisode: () => {
    const order = get().episodes.length + 1
    const ep = makeEpisode(order)
    set((s) => ({
      episodes: [...s.episodes, ep],
      activeEpisodeId: ep.id,
      shotsByEpisode: { ...s.shotsByEpisode, [ep.id]: [] },
      beatsByEpisode: { ...s.beatsByEpisode, [ep.id]: [] },
      dirty: true,
      dimension: 'script',
    }))
    schedulePersist(get)
  },

  renameEpisode: (id, title) => {
    set((s) => ({
      episodes: s.episodes.map((e) => (e.id === id ? { ...e, title } : e)),
      dirty: true,
    }))
    schedulePersist(get)
  },

  removeEpisode: (id) => {
    const state = get()
    if (state.episodes.length <= 1) return
    const nextEps = state.episodes
      .filter((e) => e.id !== id)
      .map((e, i) => ({ ...e, order: i + 1 }))
    const activeStill = nextEps.some((e) => e.id === state.activeEpisodeId)
    const shotsByEpisode = { ...state.shotsByEpisode }
    const beatsByEpisode = { ...state.beatsByEpisode }
    delete shotsByEpisode[id]
    delete beatsByEpisode[id]
    set({
      episodes: nextEps,
      activeEpisodeId: activeStill ? state.activeEpisodeId : nextEps[0]!.id,
      shotsByEpisode,
      beatsByEpisode,
      dirty: true,
      dimension: 'script',
    })
    schedulePersist(get)
  },

  setFormat: (format) => {
    set((s) => ({ project: { ...s.project, format }, dirty: true }))
    schedulePersist(get)
  },

  setLayoutMode: (layoutMode) => {
    set((s) => ({ project: { ...s.project, layoutMode }, dirty: true }))
    schedulePersist(get)
  },

  setKind: (kind) => {
    set((s) => ({ project: { ...s.project, kind }, dirty: true }))
    schedulePersist(get)
  },

  setTitle: (title) => {
    set((s) => ({ project: { ...s.project, title }, dirty: true }))
    schedulePersist(get)
  },

  updateEpisodeContent: ({ text, json, html }) => {
    const id = get().activeEpisodeId
    const auto = get().outlineAutoSync
    set((s) => {
      const shots = deriveShotsFromScript(text, s.shotsByEpisode[id] || [])
      const baseStats = computeScriptStats(text)
      return {
        dirty: true,
        stats: {
          ...baseStats,
          beats: (s.beatsByEpisode[id] || []).length,
        },
        characters: deriveCharactersFromScript(text, s.characters),
        locations: deriveLocationsFromScript(text, s.locations),
        shotsByEpisode: { ...s.shotsByEpisode, [id]: shots },
        episodes: s.episodes.map((e) =>
          e.id === id
            ? {
                ...e,
                contentText: text,
                contentJson: json,
                contentHtml: html ?? e.contentHtml,
                outline:
                  auto || !e.outline.trim() ? extractOutlineFromScript(text) : e.outline,
                updatedAt: new Date().toISOString(),
              }
            : e,
        ),
      }
    })
    schedulePersist(get)
  },

  replaceEpisodeScript: (htmlText, plainText) => {
    const id = get().activeEpisodeId
    set((s) => {
      const baseStats = computeScriptStats(plainText)
      return {
        dirty: true,
        stats: {
          ...baseStats,
          beats: (s.beatsByEpisode[id] || []).length,
        },
        characters: deriveCharactersFromScript(plainText, s.characters),
        locations: deriveLocationsFromScript(plainText, s.locations),
        shotsByEpisode: {
          ...s.shotsByEpisode,
          [id]: deriveShotsFromScript(plainText, s.shotsByEpisode[id] || []),
        },
        episodes: s.episodes.map((e) =>
          e.id === id
            ? {
                ...e,
                contentText: plainText,
                contentHtml: htmlText || plainScriptToHtml(plainText),
                outline: extractOutlineFromScript(plainText),
                updatedAt: new Date().toISOString(),
                contentJson: { __html: htmlText },
              }
            : e,
        ),
      }
    })
    schedulePersist(get)
  },

  setOutline: (outline) => {
    const id = get().activeEpisodeId
    set((s) => ({
      dirty: true,
      episodes: s.episodes.map((e) =>
        e.id === id ? { ...e, outline, updatedAt: new Date().toISOString() } : e,
      ),
    }))
    schedulePersist(get)
  },

  syncOutlineFromScript: () => {
    const ep = get().getActiveEpisode()
    get().setOutline(extractOutlineFromScript(ep.contentText))
  },

  setOutlineAutoSync: (outlineAutoSync) => set({ outlineAutoSync }),

  addInspiration: (text) => {
    const note: InspirationNote = {
      id: createId('insp'),
      text: text.trim(),
      createdAt: new Date().toISOString(),
    }
    if (!note.text) return
    set((s) => ({ inspirations: [note, ...s.inspirations], dirty: true }))
    schedulePersist(get)
  },

  removeInspiration: (id) => {
    set((s) => ({
      inspirations: s.inspirations.filter((n) => n.id !== id),
      dirty: true,
    }))
    schedulePersist(get)
  },

  setWorldviewField: (key, value) => {
    set((s) => ({
      dirty: true,
      worldview: { ...s.worldview, [key]: value },
    }))
    schedulePersist(get)
  },

  applyWorldviewTemplate: (template) => {
    set((s) => ({
      dirty: true,
      worldview: applyWorldviewTemplate(s.worldview, template),
    }))
    schedulePersist(get)
  },

  addWorldviewCustomField: (label) => {
    const key = `custom_${createId('wv')}`
    set((s) => ({
      dirty: true,
      worldview: {
        ...s.worldview,
        [key]: '',
        [`__label__${key}`]: label.trim() || '自定义设定',
      },
    }))
    schedulePersist(get)
  },

  removeWorldviewField: (key) => {
    set((s) => {
      if (Object.keys(emptyWorldview()).includes(key)) {
        return { dirty: true, worldview: { ...s.worldview, [key]: '' } }
      }
      const next = { ...s.worldview }
      delete next[key]
      delete next[`__label__${key}`]
      return { dirty: true, worldview: next }
    })
    schedulePersist(get)
  },

  upsertCharacter: (character) => {
    set((s) => {
      const exists = s.characters.some((c) => c.id === character.id)
      return {
        dirty: true,
        characters: exists
          ? s.characters.map((c) => (c.id === character.id ? character : c))
          : [...s.characters, character],
      }
    })
    schedulePersist(get)
  },

  removeCharacter: (id) => {
    set((s) => ({
      dirty: true,
      characters: s.characters.filter((c) => c.id !== id),
    }))
    schedulePersist(get)
  },

  addCharacter: () => {
    set((s) => ({
      dirty: true,
      characters: [
        ...s.characters,
        {
          id: createId('char'),
          name: '新角色',
          role: '',
          bio: '',
          gender: '',
          age: '',
          profession: '',
          derived: false,
        },
      ],
      dimension: 'characters',
    }))
    schedulePersist(get)
  },

  upsertLocation: (location) => {
    set((s) => {
      const exists = s.locations.some((l) => l.id === location.id)
      return {
        dirty: true,
        locations: exists
          ? s.locations.map((l) => (l.id === location.id ? location : l))
          : [...s.locations, location],
      }
    })
    schedulePersist(get)
  },

  removeLocation: (id) => {
    set((s) => ({
      dirty: true,
      locations: s.locations.filter((l) => l.id !== id),
    }))
    schedulePersist(get)
  },

  setShots: (episodeId, shots) => {
    set((s) => ({
      dirty: true,
      shotsByEpisode: { ...s.shotsByEpisode, [episodeId]: shots },
    }))
    schedulePersist(get)
  },

  upsertShot: (episodeId, shot) => {
    set((s) => {
      const list = s.shotsByEpisode[episodeId] || []
      const exists = list.some((x) => x.id === shot.id)
      return {
        dirty: true,
        shotsByEpisode: {
          ...s.shotsByEpisode,
          [episodeId]: exists
            ? list.map((x) => (x.id === shot.id ? shot : x))
            : [...list, shot],
        },
      }
    })
    schedulePersist(get)
  },

  removeShot: (episodeId, shotId) => {
    set((s) => ({
      dirty: true,
      shotsByEpisode: {
        ...s.shotsByEpisode,
        [episodeId]: (s.shotsByEpisode[episodeId] || []).filter((x) => x.id !== shotId),
      },
    }))
    schedulePersist(get)
  },

  rebuildShotsFromScript: () => {
    const ep = get().getActiveEpisode()
    set((s) => ({
      dirty: true,
      shotsByEpisode: {
        ...s.shotsByEpisode,
        [ep.id]: deriveShotsFromScript(ep.contentText, []),
      },
    }))
    schedulePersist(get)
  },

  setBeats: (episodeId, beats) => {
    set((s) => ({
      dirty: true,
      beatsByEpisode: { ...s.beatsByEpisode, [episodeId]: beats },
      stats: {
        ...s.stats,
        beats: beats.length,
      },
    }))
    schedulePersist(get)
  },

  upsertBeat: (episodeId, beat) => {
    set((s) => {
      const list = s.beatsByEpisode[episodeId] || []
      const exists = list.some((x) => x.id === beat.id)
      const next = exists
        ? list.map((x) => (x.id === beat.id ? beat : x))
        : [...list, beat]
      return {
        dirty: true,
        beatsByEpisode: { ...s.beatsByEpisode, [episodeId]: next },
        stats: { ...s.stats, beats: next.length },
      }
    })
    schedulePersist(get)
  },

  removeBeat: (episodeId, beatId) => {
    set((s) => {
      const next = (s.beatsByEpisode[episodeId] || []).filter((x) => x.id !== beatId)
      return {
        dirty: true,
        beatsByEpisode: { ...s.beatsByEpisode, [episodeId]: next },
        stats: { ...s.stats, beats: next.length },
      }
    })
    schedulePersist(get)
  },

  exportFountain: () => {
    const s = get()
    const ep = s.getActiveEpisode()
    const blocks = htmlToBlocks(ep.contentHtml || plainScriptToHtml(ep.contentText))
    return blocksToFountain(blocks, s.project.title)
  },

  importFountain: (fountain) => {
    const blocks = fountainToBlocks(fountain)
    const html = blocksToHtml(blocks)
    const plain = plainTextFromBlocks(blocks)
    get().replaceEpisodeScript(html, plain)
    set({ dimension: 'script' })
  },

  persistNow: () => {
    persistSlice(get)
    set({ dirty: false, lastSavedAt: new Date().toISOString() })
  },

  createVersion: (name, note = '') => {
    const s = get()
    const snap = saveSnapshot({
      name: name.trim() || `版本 ${new Date().toLocaleString('zh-CN')}`,
      note,
      activeEpisodeId: s.activeEpisodeId,
      episodes: s.episodes,
      characters: s.characters,
      locations: s.locations,
      worldview: s.worldview,
      shotsByEpisode: s.shotsByEpisode,
      beatsByEpisode: s.beatsByEpisode,
    })
    return snap
  },

  restoreVersion: (id) => {
    const snap = getSnapshot(id)
    if (!snap) return false
    const ep = snap.episodes.find((e) => e.id === snap.activeEpisodeId) ?? snap.episodes[0]
    const beats = snap.beatsByEpisode || {}
    set({
      episodes: snap.episodes,
      activeEpisodeId: snap.activeEpisodeId,
      characters: snap.characters,
      locations: snap.locations,
      worldview: snap.worldview,
      shotsByEpisode: snap.shotsByEpisode,
      beatsByEpisode: beats,
      stats: {
        ...computeScriptStats(ep?.contentText || ''),
        beats: (beats[snap.activeEpisodeId] || []).length,
      },
      dirty: true,
      dimension: 'script',
    })
    schedulePersist(get)
    return true
  },

  listVersions: () => listSnapshots(),

  removeVersion: (id) => {
    deleteSnapshot(id)
  },

  requestSceneJump: (heading) => {
    set({ pendingSceneJump: heading, dimension: 'script' })
  },

  clearSceneJump: () => set({ pendingSceneJump: null }),

  getActiveEpisode: () => {
    const s = get()
    return s.episodes.find((e) => e.id === s.activeEpisodeId) ?? s.episodes[0]!
  },

  getActiveShots: () => {
    const s = get()
    return s.shotsByEpisode[s.activeEpisodeId] || []
  },
}))

export type { PersistedProject }
export { SAMPLE_SCRIPT_HTML }
