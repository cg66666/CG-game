export type EntryKind = 'narration' | 'action' | 'system'

export interface NarrativeEntry {
  id: string
  kind: EntryKind
  text: string
}
