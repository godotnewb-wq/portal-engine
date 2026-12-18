import { z } from 'zod'
import { GameStateSchema } from './schema'
import { clockLabel } from '@engine/time'

/**
 * The save file's format version. It moves whenever a save from before couldn't be read as it stands, and older
 * saves are then refused with their own message (no backwards compatibility before release). Versions so far: 4 signed
 * meters and Interest, 5 the `major` tier and the party list, 6 relationship tags, 7 felt moods and reads, 8 the
 * Memory Bank, 9 who a memory is about, 10 the calendar (the first day's date; who joined and left a scene, every
 * time; no per-turn texture list), 11 the map (discovered locations and known haunts), 12 travel and who is where (where
 * the player is, who is accompanying them, a scene's moves, departure and In the room, the location log), 13 the place view (when the player woke and the upkeep last ran,
 * people named to the player), 14 details said on screen with who said them and what known fact they conflict with
 * (Milestone 6.5 task 6), 15 the terms on the table in place of said details (task 6, trimmed after the facts design).
 */
// 16 adds the knowledge overlay and retained scene evidence. 17 (Milestone 6.6 task 3): secrets are pool entries, so
// memories carry no secret pointers and the player's learned secrets are their accounts in the pool, not `facts`.
// 18 (Milestone 6.6 task 9a): a settled rumor stores the answer proof showed, and an account says when it holds it.
export const SAVE_VERSION = 18

/** The slots: the game's own autosave, then the player's numbered ones. Their ids are the save files' names. */
export const [AUTO_SLOT_ID, MANUAL_SLOTS] = ['auto', 8] as const
export const MANUAL_SLOT_IDS: readonly string[] = [...Array(MANUAL_SLOTS).keys()].map((n) => `slot${n + 1}`)
/** Every slot, the autosave first. */
export const SLOT_IDS: readonly string[] = [AUTO_SLOT_ID as string].concat(MANUAL_SLOT_IDS)
export type SlotId = string
export const SlotIdSchema = z.string().refine((id): id is SlotId => SLOT_IDS.includes(id), 'No such save slot')

/** How a slot is named on screen. */
export const slotLabel = (slotId: SlotId): string => (slotId === AUTO_SLOT_ID ? 'Autosave' : `Slot ${slotId.replace(/^slot/, '')}`)

/** The most a save's name may hold; a name is trimmed and cut to it, and empty means none. */
export const SAVE_NAME_CHARS: number = 40
export const SaveNameSchema = z.string().transform((given) => given.trim().substring(0, SAVE_NAME_CHARS))

/** The pack a save was played with (an object, so it can list a playthrough's overlays later; architecture §12). */
export const SavePackSchema = z.object({ id: z.string(), version: z.string() })
export type SavePack = z.infer<typeof SavePackSchema>

/** One save file: its format, its pack, when it was written, the player's name for it, and the game, scene and all. */
export const SaveFileSchema = z.object({
  /** Only this version reads; an older file is refused (`SaveStore`). */
  version: z.literal(SAVE_VERSION),
  pack: SavePackSchema,
  /** When it was written, ISO 8601. */
  savedAt: z.string(),
  name: z.string().optional(),
  state: GameStateSchema
})
export type SaveFile = z.output<typeof SaveFileSchema>

/** A slot as the saves screen lists it. One that can't be read is listed too, so it isn't written over unawares. */
export type SaveSummary = { savedAt: string; slotId: SlotId } & (
  | {
      unreadable: false
      name?: string
      packVersion: string
      playerName: string
      time: number
      /** The in-game clock as the player sees it ("Tue 10 Mar, 21:40"). */
      clock: string
      inScene: boolean
      turns: number
      memories: number
    }
  | { unreadable: true; /** Written in an earlier format: refused, not damaged. */ outdated?: true }
)

/** A save file as its slot is listed. */
export function summaryOf(slotId: SlotId, file: SaveFile): SaveSummary {
  const { state } = file
  return {
    slotId,
    savedAt: file.savedAt,
    unreadable: false,
    ...(file.name ? { name: file.name } : {}),
    packVersion: file.pack.version,
    playerName: state.player.name,
    time: state.time,
    clock: clockLabel(state.startDate, state.time),
    inScene: !!state.scene,
    turns: state.scene ? state.scene.turns.length : 0,
    memories: state.memories.length
  }
}

/** The save Continue takes up: the readable one written last. */
export const latestSave = (saves: SaveSummary[]): SaveSummary | undefined =>
  saves.reduce<SaveSummary | undefined>((latest, s) => (!s.unreadable && (!latest || s.savedAt > latest.savedAt) ? s : latest), undefined)
