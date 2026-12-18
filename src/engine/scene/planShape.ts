import { z } from 'zod'
import type { CheckResult, Difficulty, Ruleset, Skill } from '@engine/rules'
import { feelingLabel, type Feeling } from '@engine/characters'
import type { Beat, Bookkeeping, Scene, SceneMove } from '@engine/state'
import type { Settled } from '@engine/knowledge'
import { characterById, type Pack } from '@engine/pack'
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
  cost: text.optional(),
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
  cost?: string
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
  /** Older logs only: how hard their aim pressed that turn, as a pressure word (aims removed in Milestone 6.5 task 3). */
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

/** A reading check that succeeded (npc design §7): who saw through to what someone really feels, and what that was. */
export interface Read {
  by: string
  target: string
  feeling: Feeling
  /** The one read was keeping a secret: the reader saw that something was hidden, never what (milestone 4c). */
  hiding?: boolean
}

/**
 * What touched a secret, as the gathering found it: one of its keywords, its subject, someone it names who isn't here, or
 * the player following up on it the turn after it was live, in words with no topic of their own; or, by the director's
 * reading that the game checked (`referencedSecret`), what was just said referring back to the secret's subject.
 */
export type SecretTouch = 'keyword' | 'subject' | 'person' | 'follow-up' | 'reference'
/** How a tie is in play: the other person is here, or was just named. */
export type TieReach = 'present' | 'named'

/** A fact a character may draw on this turn, marked by where it came from (decided 2026-11-20, user: one pool, marked). */
export interface PoolFact {
  /** Its id: a card fact `<character>.k<n>`, a memory's id, `lore.<entry>`, `place.<n>`, or a director's detail `detail.<turn>.<n>`. */
  id: string
  text: string
  /** `plan`: a concrete detail the director added this turn (task 4). */
  source: 'card' | 'memory' | 'lore' | 'place' | 'plan' | 'knowledge'
  /** The player hasn't been told it on screen this scene. */
  unheard: boolean
  /**
   * Knowledge they hold in an older version than the world's current one (knowledge pool design §§8–9): what they would
   * say, marked for the director only. The writer gets their account as it is.
   */
  stale?: boolean
  /**
   * What it is for, from the director's `draws_on` (Milestone 6.5 task 5, decided 2026-12-08 after the wording test):
   * the question it answers or the terms it states, as the clause after "If" ("someone asks when the boat leaves"). The
   * writer gets the fact only on that condition. Left out by a director that didn't give it, and on older logs.
   */
  for?: string
}

/** How what just happened lands on someone in focus, and what they want right now (Q3: `feels` plus a line in words). */
export interface Moment {
  who: string
  /** What they feel now, checked and eased (`feltNow`); left out, their feeling from before carries. */
  feels?: Feeling
  /** How what just happened lands on them, in plain situational words. */
  lands: string
  /** An immediate intention, when it explains how they respond; empty when their answer speaks for itself (task 4). */
  wants: string
}

/** A pressure played live this turn: at most one per character, from what the game found could be live (Q5). */
export interface LivePressure {
  who: string
  kind: 'secret' | 'tie'
  /** A secret by its fact id, a tie by the other person (an id, or `player`). */
  ref: string
  /** For the writer: the secret in full, or the tie in words with its note. */
  text: string
  /** A secret: what touched it, as the game found it. A tie: whether the other person is here or was just named. */
  how?: SecretTouch | TieReach
  /** A secret: the words that touched it. */
  touched?: string
  /** A secret: how they handle it this turn (redesign §5.2). */
  approach?: Approach
}

/** How someone handles a live secret (redesign §5.2): engine words the writer reads. */
export const APPROACHES = ['deflect', 'partial truth', 'lie'] as const
export type Approach = (typeof APPROACHES)[number]

export interface ScenePlan {
  pipeline: 'scene'
  player_action: { doing: string; uncertain: boolean; reading?: string }
  checks: PlannedCheck[]
  /** Reading checks that succeeded, once rolled. */
  reads?: Read[]
  /** Who the moment is about, at most `MAX_SPEAKERS`. Anyone else present may react or say a little. */
  focus: string[]
  /** Whom the player addressed this turn (task 4): in focus, and answering the player first. Absent when no one. */
  addressed?: string[]
  /** The player put a question to everyone present (task 4). */
  toEveryone?: boolean
  /** What the turn asks about, as key words (`askedAbout`), for the facts drawn on and the bench's railroading measure. */
  asked?: string[]
  moments: Moment[]
  /** Older logs only: each present character's aim strength after that turn (aims removed in Milestone 6.5 task 3). */
  strengths?: Record<string, string>
  pressures: LivePressure[]
  /** The facts each character in focus may draw on: a pool, not a script. */
  pools: Record<string, PoolFact[]>
  /** What this turn could settle or change, and what a check result changes (Q4: replaces `change`). */
  stakes: string
  walk_ons: { id: string; line: string }[]
  leaves: string[]
  end_scene: boolean
  /** Phrases the writer should keep off, the director's avoid list (redesign §6.4). */
  avoid: string[]
  /** How long the turn took in the story: the director's duration word and the ruleset's minutes for it (Milestone 6 task 2). */
  time: TurnTime
  /**
   * The player sets off somewhere at the end of the turn (Milestone 6 task 5): the checked destination, who comes, the
   * minutes and whether it leaves the tier. Absent when nobody goes anywhere.
   */
  move?: SceneMove
  /** People whose time here was over who stay, with the scene's reason (task 7). */
  stays?: { who: string; reason: string }[]
  /** People In the room who join the scene after this turn, once checked for a place under the cap (task 6). */
  draw_in?: string[]
  /** Who starts going along with the player this turn (npc design §2): the reason and end condition in words. */
  accompany?: { who: string; reason: string; until?: string }[]
  /** Who stops going along this turn, and why. */
  unaccompany?: { who: string; reason: string }[]
  /** Words meant for some of those present and not the rest, as planned (Milestone 6.6 task 4b). */
  private?: Private[]
  /** Past events someone in focus may tell, one account for everyone who was there (Milestone 6.6 task 4c). */
  history?: History[]
  /** Rumors this turn's outcome rests on, settled by the director (Milestone 6.6 task 5). */
  settle?: Settlement[]
}

/**
 * A rumor the director settled because an outcome rested on it (knowledge pool design §5.3): a pool rumor by entry and
 * version, or one first heard this scene by its scene reference and the words said; true or false, why, and the check
 * whose outcome rests on it, if one does.
 */
export interface Settlement extends Settled {
  check?: string
}

/**
 * A past event planned for a turn (knowledge pool design §7, shared history; director writer, bounded improvisation):
 * `who` (in focus) lived through it, `with` the others who were there (characters by id; never the player, whose past is
 * theirs to tell), and `event` is what anyone there would have seen happen: one account, which each may tell their own way.
 */
export interface History {
  who: string
  with: string[]
  event: string
}

/**
 * Private words planned for a turn (knowledge pool design §7): `who` (the player or someone present) says them to `to`
 * (people present, or the player) and no one else. `what` is the gist, for the writer and the bookkeeper.
 */
export interface Private {
  who: string
  to: string[]
  what: string
}

/** A turn's length in the story: the duration word and its minutes from the ruleset. */
export interface TurnTime {
  word: string
  minutes: number
}

/**
 * The turn's plan: the director's checked scene plan with what the game settled. `speakers` is everyone in focus as
 * the rest of the turn reads them: what they want (`intent`), how they feel, and the secret they
 * keep live, with its tell once the checks are rolled (`sceneView`, `settlePlan`). The checks carry their rolls and the
 * reads that succeeded once resolved.
 */
export interface TurnPlan extends ScenePlan {
  speakers: PlannedSpeaker[]
}

/**
 * At most three speakers a turn, so a group of three can all talk (play: with a cap of two, the third was always
 * silent), and few enough checks to keep the turn quick.
 */
export const MAX_SPEAKERS = 3
export const MAX_CHECKS = 2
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
  plan: TurnPlan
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
  live?: { who: string; kind: 'secret' | 'tie'; ref: string }[]
  /** Set by `cutTurn`: the player cut in after `after` of the `of` beats written (Milestone 5 task 8c). */
  cut?: { after: number; of: number }
}
