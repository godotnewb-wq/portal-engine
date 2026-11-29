import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import {
  SAVE_VERSION,
  SaveFileSchema,
  SLOT_IDS,
  slotLabel,
  summaryOf,
  type GameState,
  type SaveFile,
  type SavePack,
  type SaveSummary,
  type SlotId
} from '@engine/state'

/**
 * Writes a file so that a crash can't lose what was there: the new contents go to a file beside it and reach the
 * disk before that file takes the old one's place. A crash midway leaves the old file whole, and a `.tmp` beside it.
 */
export function writeDurably(path: string, contents: string): void {
  const temporary = `${path}.tmp`
  const fd = openSync(temporary, 'w')
  try {
    writeSync(fd, contents)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temporary, path)
}

/** What reading a slot's file found. */
type Read = { kind: 'save'; file: SaveFile } | { kind: 'outdated' } | { kind: 'damaged' }

/** Reads a save file: a save, one in an earlier format, or one that can't be read at all. */
function readSave(path: string): Read {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { kind: 'damaged' }
  }
  const version = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['version'] : undefined
  if (typeof version === 'number' && version < SAVE_VERSION) return { kind: 'outdated' }
  const parsed = SaveFileSchema.safeParse(raw)
  return parsed.success ? { kind: 'save', file: parsed.data } : { kind: 'damaged' }
}

/**
 * A pack's save slots: a folder with a JSON file per slot (architecture §9). Each save names its pack; one from
 * another pack is refused. One from another version of the same pack is handed back, and the caller checks it still
 * fits the pack's content.
 */
export class SaveStore {
  constructor(
    private readonly folder: string,
    private readonly pack: SavePack
  ) {}

  private fileOf(slotId: SlotId): string {
    return join(this.folder, `${slotId}.json`)
  }

  /** Every slot that holds something, readable or not. Leftovers of an interrupted write are cleared first. */
  list(): SaveSummary[] {
    const out: SaveSummary[] = []
    for (const slotId of SLOT_IDS) {
      const path = this.fileOf(slotId)
      rmSync(`${path}.tmp`, { force: true })
      if (!existsSync(path)) continue
      const read = readSave(path)
      if (read.kind === 'save') out.push(summaryOf(slotId, read.file))
      else
        out.push({
          slotId,
          savedAt: statSync(path).mtime.toISOString(),
          unreadable: true,
          ...(read.kind === 'outdated' && { outdated: true as const })
        })
    }
    return out
  }

  /** Writes the game to a slot. Without a name, a save written over another keeps the other's name. */
  save(slotId: SlotId, state: GameState, now = new Date(), name?: string): SaveSummary {
    const path = this.fileOf(slotId)
    const before = name === undefined && existsSync(path) ? readSave(path) : undefined
    const kept = name ?? (before?.kind === 'save' ? before.file.name : undefined)
    const file: SaveFile = { version: SAVE_VERSION, pack: this.pack, savedAt: now.toISOString(), ...(kept && { name: kept }), state }
    mkdirSync(this.folder, { recursive: true })
    writeDurably(path, JSON.stringify(file))
    return summaryOf(slotId, file)
  }

  /** The game in a slot, or why it can't be loaded. */
  load(slotId: SlotId): GameState {
    const label = slotLabel(slotId)
    const path = this.fileOf(slotId)
    if (!existsSync(path)) throw new Error(`${label} is empty`)
    const read = readSave(path)
    if (read.kind === 'outdated') throw new Error(`${label} was made with an earlier version of the game and can't be loaded`)
    if (read.kind === 'damaged') throw new Error(`${label} could not be read`)
    if (read.file.pack.id !== this.pack.id) throw new Error(`${label} belongs to the pack "${read.file.pack.id}"`)
    return read.file.state
  }

  delete(slotId: SlotId): void {
    rmSync(this.fileOf(slotId), { force: true })
  }
}
