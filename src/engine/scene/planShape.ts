import { z } from 'zod'
import type { CheckResult, Difficulty, Ruleset, Skill } from '@engine/rules'
import { feelingLabel, type Feeling } from '@engine/characters'
import type { Beat, Bookkeeping, Scene } from '@engine/state'
import { characterById, type Pack } from '@engine/pack'
import { type ScenePlan } from './scenePlan'
import type { Tags } from './beats'
import { presentCast } from './sceneText'

/**
 * What the director's plan is once checked (director writer §4): its types, its limits, and the helpers that read
 * it and the scene. `plan.ts` reads the director's reply into this shape and checks it. Raw fields are read leniently:
 * a field the model leaves out or gets the wrong shape of becomes empty rather than failing the turn.
 */
export const text = z.string().catch('')
/** A list read leniently: items of the wrong shape are dropped, and anything but an array is an empty list. */
export const list = <T extends z.ZodType>(item: T) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((xs) =>
      xs.flatMap((x) => {
        const parsed = item.safeParse(x)
        return parsed.success ? [parsed.data as z.infer<T>] : []
      })
    )

/**
 * A list that also takes a single item as a list of one (nothing, null or an empty string as an empty list), for the
 * fields models write as a bare string: the secrets a speaker keeps (`"keeps": "ada.debt"`) and the one detail of
 * texture. Read strictly, every such secret was silently dropped (bench runs of 2026-11-20).
 *
 * Not for a move's `new`: the director writes it as a sentence scripting the line, and once it reached the writer the
 * writer copied it (copied from plan 5% to 19% in the bench run of 2026-11-20, 08-12-00). It stays dropped until
 * Milestone 5 decides what the director hands the writer.
 */
export const oneOrList = <T extends z.ZodType>(item: T) =>
  z.preprocess((x) => (x === undefined || x === null || x === '' || Array.isArray(x) ? x : [x]), list(item))

export const PlannedCheckSchema = z.object({
  id: z.string(),
  who: z.string(),
  skill: z.string(),
  /** Left out for a reading check, whose difficulty the game sets (milestone 4c). */
  difficulty: text,
  /** Who is being read, for a check that reads someone (milestone 4b). */
  target: z.string().optional().catch(undefined),
  stakes: text,
  /** Suggested with a reason; the game applies it, never stacked. */
  edge: z.enum(['advantage', 'disadvantage']).optional().catch(undefined),
  edge_reason: text.optional()
})

export interface PlannedCheck {
  id: string
  who: string
  skill: Skill
  difficulty: Difficulty
  /** Who a reading check reads: a character present. Its difficulty is the game's, from their masking (npc design §7). */
  target?: string
  stakes: string
  edge?: 'advantage' | 'disadvantage'
  /** Filled in by the game once rolled. */
  result?: CheckResult
  /** Companions who helped, once rolled (core rules §1); the result's bonus is what they added. */
  helpers?: string[]
  /** The line shown to the player, e.g. "Ada — Search 17 vs 15: success". */
  line?: string
}

/**
 * A speaker's brief after validation: a person in focus as the scene plan's view gives them (`sceneView`), with
 * `feels`, `pressure`, `hiding`, `approach`, `kept`, and `tell` once settled. `framing` (the situation plan's, removed
 * in Milestone 5 task 9), `mood` (free text, before milestone 4b's `feels`), `point`, `knows` and `depends_on_check`
 * come only from older logs; read-outs still read them.
 */
export interface PlannedSpeaker {
  id: string
  intent: string
  /** What they feel now, checked against the ruleset (npc design §7). Left out, their feeling from before carries. */
  feels?: Feeling
  mood?: string
  /** How hard their aim for the scene presses this turn, as a ruleset pressure word. */
  pressure?: string
  /** The secrets they keep this turn, in full, for the writer. */
  hiding?: string
  approach?: string
  /** The fact ids of the secrets they keep this turn (each touched by something just said). */
  kept?: string[]
  /** The kept secret's tell, when the game lets it show this turn. */
  tell?: string
  /** How they colour what they say about the world ("resentful, street-level view"). */
  framing?: string
  point?: string
  knows?: string
  depends_on_check?: string
}

/** A speaker's or reaction's feeling for read-outs: `feels` as a label, or an older log's mood words. */
export const moodOf = (s: { feels?: Feeling; mood?: string }): string => (s.feels ? feelingLabel(s.feels) : (s.mood ?? ''))

/**
 * One line of the turn's conversation, for read-outs: who says it, what it answers (the player, or an earlier line
 * by its 1-based number) and its point. Older logs only: the situation plan derived it from its moves, and logs before
 * that planned it directly; a scene plan has none.
 */
export interface ExchangeLine {
  who: string
  answers: 'player' | number
  point: string
}

/** Something a move says: a fact by id, or something new the plan brought in. `unheard`: the player hasn't been told it. */
export interface Said {
  text: string
  id?: string
  unheard: boolean
}

/** A move after validation (director writer review, option B): who, what it answers, what kind of move, and what it says. */
export interface Move {
  who: string
  answers: 'player' | number
  move: string
  says: Said[]
  /** A check this move depends on: it happens only if the check succeeds (someone seeing through a lie). */
  needs?: string
}

/**
 * A line of world lore the writer may draw on this turn (lore injection.md §8): the codex entry it comes from,
 * the fact in plain words, and, for insider knowledge, the one speaker who would say it.
 */
export interface LoreLine {
  entry: string
  /** The entry's title, for read-outs. */
  title: string
  line: string
  who?: string
}

/** A reading check that succeeded (npc design §7): who saw through to what someone really feels, and what that was. */
export interface Read {
  by: string
  target: string
  feeling: Feeling
  /** The one read was keeping a secret: the reader saw that something was hidden, never what (milestone 4c). */
  hiding?: boolean
}

/** The validated plan. `exchange` is derived from `moves`, for read-outs and the beat trace. */
export interface BeatPlan {
  speakers: PlannedSpeaker[]
  exchange: ExchangeLine[]
  /** Silent beats; `feels` when something lands on them (milestone 4b). */
  reactions: { id: string; beat: string; feels?: Feeling }[]
  checks: PlannedCheck[]
  /** Reading checks that succeeded this turn, once rolled (`settlePlan`). */
  reads?: Read[]
  walk_ons: { id: string; line: string }[]
  texture: string[]
  avoid: string[]
  /** Characters who leave this turn. */
  leaves: string[]
  end_scene: boolean
  moves?: Move[]
  /** Older logs only: the situation plan's lore lines, apart from the moves (removed in Milestone 5 task 9). */
  lore?: LoreLine[]
  /** reading: who the player is trying to read, when they are (milestone 4d); only then can the player roll to read someone. */
  player_action?: { doing: string; uncertain: boolean; reading?: string }
  change?: string
  /** Older logs only: the line-plan director's note on how the speakers' voices differ. */
  contrast?: string
  /**
   * A turn the `scene` pipeline made (Milestone 5): its own plan. The rest of this plan is a view of it (`sceneView`),
   * so applying the turn, the bookkeeper, the trace and the metrics read it as they read the plans before it. Since
   * task 9 every new turn has one; the other fields of this shape that a scene plan leaves empty (moves, exchange,
   * reactions, texture, lore, change) are there for older logs.
   */
  scene?: ScenePlan
}

/**
 * At most three speakers a turn, so a group of three can all talk (play: with a cap of two, the third was always
 * silent), and few enough checks to keep the turn quick.
 */
export const MAX_SPEAKERS = 3
export const MAX_CHECKS = 2
/** Lines in a turn's exchange: one for each of three speakers and two replies, inside the beat budget (tune). */
export const MAX_LINES = 5
/**
 * After this many turns without a line, the director is shown what a character cares about (round 0 F3). A reminder
 * to look, never a quota: whether they speak stays the director's call (director writer §6).
 */
export const QUIET_TURNS = 2

/**
 * A plan's lines for showing, also for plans logged before the exchange existed (a point per speaker): read-outs
 * read old sessions too.
 */
export function planLines(plan: Pick<BeatPlan, 'speakers'> & { exchange?: ExchangeLine[] }): ExchangeLine[] {
  return plan.exchange ?? plan.speakers.flatMap((s) => (s.point ? [{ who: s.id, answers: 'player' as const, point: s.point }] : []))
}

/** "1. Ada → the player: …", for read-outs. */
export const lineText = (lines: ExchangeLine[], i: number, nameOf: (id: string) => string): string => {
  const l = lines[i]!
  return `${i + 1}. ${nameOf(l.who)} → ${l.answers === 'player' ? 'the player' : `${l.answers}`}: ${l.point}`
}

const normalize = (s: string) => s.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')

/** A skill as the director wrote it, by id or by name. */
export function skillNamed(r: Ruleset, written: string): Skill | undefined {
  const asked = normalize(written)
  return r.skills.find((s) => normalize(s.id) === asked || normalize(s.name) === asked)?.id
}

export function difficultyNamed(r: Ruleset, written: string): Difficulty | undefined {
  const asked = normalize(written)
  return r.difficulties.find((d) => normalize(d.word) === asked)?.word
}

/** Who is meant: an id, a full name or a first name, for someone present. */
export function presentId(content: Pack, scene: Scene, written: string): string | undefined {
  const asked = normalize(written)
  return presentCast(scene).find((id) => {
    const c = characterById(content, id)
    return id === asked || (c && (normalize(c.name) === asked || normalize(c.name.split(' ')[0]!) === asked))
  })
}

/** Words in quotes: double quotes, or single quotes around a phrase (an apostrophe inside a word doesn't count). */
export const QUOTED_WORDS = /["“”]|(?:^|[\s(—–-])'[^']+'(?=$|[\s.,;:!?)—–-])/

export interface TurnWritten {
  id: string
  log?: string
  input: string
  plan: BeatPlan
  beats: Beat[]
  tags: Tags
  /** The dice's state after the plan's checks were rolled. */
  dice: number
  /** Memories the briefs brought in as optional detail this turn (milestone 4b). */
  memories?: string[]
  /** Codex entries the conversation brought up this turn (the triggered layer), for tagging memories (milestone 4b). */
  topics?: string[]
  /** Held secrets that were active this turn, for dormancy (milestone 4b): kept, shown in full, or brought up. */
  secrets?: { id: string; how: 'kept' | 'full' | 'keyword' | 'context' }[]
  /** The turn's records, when they are already known (tests, tools); left out, the plan's stand in until the bookkeeper answers. */
  records?: Bookkeeping
  /** The pressures the `scene` pipeline played live (Milestone 5, task 1), kept on the turn as `live`. */
  live?: { who: string; kind: 'goal' | 'secret' | 'tie'; ref: string }[]
  /** Set by `cutTurn`: the player cut in after `after` of the `of` beats written (Milestone 5 task 8c). */
  cut?: { after: number; of: number }
}
