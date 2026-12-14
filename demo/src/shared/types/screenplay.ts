/** Screenplay block kinds aligned with industry tools (Final Draft / Fountain). */
export type ScreenplayElementType =
  | 'scene_heading'
  | 'action'
  | 'character'
  | 'parenthetical'
  | 'dialogue'
  | 'transition'
  | 'note'
  | 'subtitle'

/** Script workspace dimensions (no video generation). */
export type WorkspaceDimension =
  | 'script'
  | 'cover'
  | 'outline'
  | 'beats'
  | 'storyboard'
  | 'characters'
  | 'worldview'
  | 'scenes'
  | 'locations'
  | 'history'

export interface ShotItem {
  id: string
  sceneHeading: string
  description: string
  camera: string
}

export type ScriptFormat = 'hollywood' | 'asian'
export type ScriptLayoutMode = 'flow' | 'paginated' | 'performance'
export type ProjectKind = 'movie' | 'series'

export interface Episode {
  id: string
  title: string
  order: number
  /** TipTap JSON document */
  contentJson: Record<string, unknown>
  /** HTML snapshot for remounting editor */
  contentHtml: string
  /** Plain text for stats / AI */
  contentText: string
  outline: string
  updatedAt: string
}

export interface CharacterEntity {
  id: string
  name: string
  role: string
  bio: string
  /** Optional profile fields (Laper character card). */
  gender?: string
  age?: string
  profession?: string
  derived: boolean
}

export interface LocationEntity {
  id: string
  name: string
  notes: string
  derived: boolean
}

export interface ProjectMeta {
  id: string
  title: string
  kind: ProjectKind
  format: ScriptFormat
  layoutMode: ScriptLayoutMode
  createdAt: string
}

export interface ScriptStats {
  scenes: number
  words: number
  characters: number
  locations: number
  beats: number
  relationships: number
}

export interface InspirationNote {
  id: string
  text: string
  createdAt: string
}

export interface AiMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: string
}

export interface GenerateBrief {
  premise: string
  protagonist?: string
  antagonist?: string
  tone?: string
  formatHint?: string
  /** Flattened worldview context */
  worldviewContext?: string
}
