import { type Usage } from './repeats'
import type { CallTrace } from '@engine/core'
import { feelingLabel, type Feeling, type Meters } from '@engine/characters'
import type { Beat, GameState } from '@engine/state'
import type { Degree, Edge } from '@engine/rules'
import type { Pack } from '@engine/pack'
import { type Tags } from './beats'
import { type Problem } from './checks'
import { type TurnPlan } from './planShape'
import type { LoggedPlan } from './legacy'
import { feelingsNow, shown, type Shown } from './feelings'
import { type LoreTrace } from './lore'
import { type Pipeline } from './pipeline'
import { type BriefTrace } from './brief'
import { presentCast } from './sceneText'

/**
 * Everything one turn did, for the logs (milestone 2, A1): the engine builds it, the platform writes it. Calls are
 * kept whole here; the log writer splits their prompts into sections stored once.
 */
/**
 * A turn's knowledge for the logs (Milestone 6.6 task 8). `pools`: for each person present, the ids offered to the
 * director as theirs to draw on (a pool entry's id is `knowledge.<entry>.<version they hold>`, the evidence the
 * bookkeeper's heard marks and the audit point back to), how many candidates each source gave before `scene.factPool`
 * cut them, and how many the cut left out. `outcomesOver`: tied facts `scene.outcomeFacts` left out of the director's
 * resolution. `restricted`: the scene's passages that only some of those present heard, as the director was told.
 * `gatherMs` is set by `runTurn` only.
 */
export interface KnowledgeTurnTrace {
  /** Milliseconds to gather the director's material (lore, briefs, pools, the lookup), as task 0's baseline timed it. */
  gatherMs?: number
  pools: Record<string, { offered: string[]; bySource: Record<string, number>; over: number }>
  outcomesOver: number
  restricted: { passage: string; audience: string[] }[]
}

export interface TurnTrace {
  turnId: string
  sceneId: string
  /** 1-based, within the scene. */
  turn: number
  /** ISO time the turn started. */
  at: string
  input: string
  cast: { before: CastSnapshot[]; after: CastSnapshot[] }
  director: {
    callId: string
    /** How the reply was read: as JSON; as JSON after the endpoint refused `response_format`; or not at all, so the game planned the turn. */
    read: 'json' | 'json-retried' | 'unreadable'
    /** The plan after validation, with its checks rolled; an older log's in the shape of its day (`asLogged`). */
    plan: LoggedPlan
    corrections: string[]
    /** Which pipeline made the turn (Milestone 5 plan, task 0b); absent in logs from before the choice, which are all `situation` since Milestone 3.6. */
    pipeline?: Pipeline
  }
  dice: { before: number; after: number }
  checks: CheckTrace[]
  /** Which codex entries reached the director, layer by layer, and their rough size (milestone 3); older logs have none. */
  lore?: LoreTrace
  /** What the director's briefs carried: always-on cost per character, optional detail chosen and why, and cuts (milestone 4a); older logs have none. */
  brief?: BriefTrace
  /**
   * The director's outcome lookup this turn (Milestone 6.6 tasks 5 and 8): the facts it could resolve actions by and the
   * rumors tied to the moment, each line as the director read it. Its settlements are the plan's `settle`. Older logs
   * have none.
   */
  outcomes?: { facts: string[]; rumors: string[] }
  /** What reached the director's knowledge lists and what the caps left out (Milestone 6.6 task 8); older logs have none. */
  knowledge?: KnowledgeTurnTrace
  /**
   * How much each feeling showed this turn and why (npc design §7; milestone 4d, for Turn details' People tab): each
   * character present with a feeling, its masking for that family, the audience and why, the visibility number and its
   * band, as the writer was told. Always set since then, so an older log is the one without it.
   */
  shown?: ShownTrace[]
  /** `reshaped`: lines of the shown reply where code split speech from action (round 0 F1). */
  writer: { callId: string; reshaped?: number[] }
  /** What the code checks found in the draft; the rewrite was asked to fix these. */
  findings: Problem[]
  rewrite?: {
    callId: string
    /** Problems still in the rewrite. */
    remaining: Problem[]
    /** Set when the game salvaged the rewrite: beats dropped (1-based, in the rewrite) and how many were cut to the budget. */
    salvage?: { dropped: number[]; cut: number }
  }
  /** The beats as shown, each traced to its line in the reply it came from and to the plan item it carries out. */
  beats: BeatTrace[]
  /** Slang and gestures in the beats shown (scene system redesign.md §11); older logs have none, or an aim count too. */
  usage?: Usage
  /** `dropped`: tags that didn't parse or named no one here, then tags that parsed but don't count (`acceptTags`), each with why. */
  tags: { parsed: Tags; dropped: string[] }
  cost: { calls: number; ms: number; tokens?: { input: number; output: number } }
  calls: CallTrace[]
  /**
   * The player cut in after `after` of the `of` beats written (Milestone 5 task 8c): `beats` and `usage` hold only the
   * beats shown, and `cut` the beats that never happened, kept for debugging. Set by `cutTrace`.
   */
  interrupted?: { after: number; of: number }
  cut?: BeatTrace[]
  /**
   * Time and who is where (Milestone 6 task 10): the clock before and after, the minutes the turn took (its duration word
   * and any travel), the scene's place before and after, who arrived on their own schedule after it, whose time here
   * was ending or over when it was planned, and why the scene ended by itself, if it did. Older logs have none.
   */
  world?: {
    clock: { before: string; after: string }
    minutes: number
    place: { before: string; after: string }
    arrived: string[]
    soon: string[]
    over: string[]
    endedBy?: 'travel' | 'empty'
  }
}

/**
 * A turn's trace once the player cut in after `after` beats (Milestone 5 task 8c): the beats shown stay as `beats`, the
 * rest move to `cut`, and the usage counts (slang, gestures) keep only the beats shown, so metrics, the
 * scorer and transcripts read what happened. Works on a trace or its logged record; a cut at or past the end is none.
 */
export function cutTrace<T extends Pick<TurnTrace, 'beats' | 'usage' | 'interrupted' | 'cut'>>(trace: T, after: number): T {
  const of = trace.beats.length
  if (trace.interrupted || after >= of) return trace
  const keep = Math.max(1, Math.floor(after))
  const usage = trace.usage && {
    slang: trace.usage.slang.filter((u) => u.beat <= keep),
    gestures: trace.usage.gestures.filter((u) => u.beat <= keep)
  }
  return {
    ...trace,
    beats: trace.beats.slice(0, keep),
    cut: trace.beats.slice(keep),
    interrupted: { after: keep, of },
    ...(usage && { usage })
  }
}

/** One character's feeling as it showed in a turn: `Shown` without the writer's sentence for the band. */
export type ShownTrace = Omit<Shown, 'shows'>

/**
 * Everyone present with a feeling, as it showed once the turn's plan applied: the same numbers the writer's brief
 * gives in words (`sceneWriter.ts`).
 */
export function shownTraces(content: Pack, state: GameState, plan: Pick<TurnPlan, 'speakers' | 'walk_ons'>): ShownTrace[] {
  const felt = feelingsNow(state, plan)
  return presentCast(state.scene!).flatMap((id) => {
    const f = felt[id]
    const s = f && shown(content, state, id, f, plan)
    if (!s) return []
    const { shows: _shows, ...rest } = s
    return [rest]
  })
}

/** How someone in the scene stood, before or after a turn. */
export interface CastSnapshot {
  id: string
  /** What they feel, as a label; `feeling` holds it whole (milestone 4b; older logs have the mood's words only). */
  mood: string
  feeling?: Feeling
  comfort: number
  expression: string
  /** Toward the player. */
  meters?: Meters
  departed?: boolean
}

export interface CheckTrace {
  id: string
  who: string
  skill: string
  attribute: string
  difficulty: string
  dc: number
  /** Every die rolled, and the one that counted. */
  rolls: number[]
  natural: number
  /** The edge the director asked for, and the edge that applied once everything was combined. */
  edgeAsked?: 'advantage' | 'disadvantage'
  edge: Edge
  modifier: number
  rank: number
  bonus: number
  /** Companions who helped; `bonus` is what they added. */
  helpers?: string[]
  total: number
  degree: Degree
  critical: 'hit' | 'miss' | null
  line: string
  stakes: string
}

export interface BeatTrace {
  /** 1-based, as the player reads them in this turn. */
  index: number
  beat: Beat
  /** `game`: a line the game narrated itself (a planned departure the prose didn't show), not from any reply. */
  source: 'draft' | 'rewrite' | 'game'
  /** Its line in that reply's raw text, 1-based; 0 for a line the game narrated. */
  line: number
  /** The turn was salvaged and this beat survived it. */
  salvaged: boolean
  /** Which parts of the plan it carries out: `speaker:<id>`, `line:<n>` (its exchange line), `reaction:<id>`, `walk-on:<id>`, `check:<id>`, `leaves:<id>`, or `narration`. */
  plan: string[]
}

export function castSnapshot(state: GameState): CastSnapshot[] {
  const scene = state.scene
  if (!scene) return []
  return scene.cast.map((id) => ({
    id,
    mood: feelingLabel(scene.moods[id]),
    ...(scene.moods[id] && { feeling: scene.moods[id] }),
    comfort: scene.comfort[id] ?? 3,
    expression: scene.expressions[id] ?? 'neutral',
    ...(state.meters[id] && { meters: state.meters[id] }),
    ...(scene.departed.includes(id) && { departed: true })
  }))
}

export function checkTraces(plan: TurnPlan): CheckTrace[] {
  return plan.checks.flatMap((c) => {
    const r = c.result
    if (!r || !c.line) return []
    return [
      {
        id: c.id,
        who: c.who,
        skill: r.skill,
        attribute: r.attribute,
        difficulty: r.difficulty,
        dc: r.dc,
        rolls: r.rolls,
        natural: r.natural,
        ...(c.edge && { edgeAsked: c.edge }),
        edge: r.edge,
        modifier: r.modifier,
        rank: r.rank,
        bonus: r.bonus,
        ...(c.helpers && { helpers: c.helpers }),
        total: r.total,
        degree: r.degree,
        critical: r.critical,
        line: c.line,
        stakes: c.stakes
      }
    ]
  })
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Which plan items a beat carries out: a line by someone in focus is theirs, a walk-on's line is theirs, and narration
 * that names a planned walk-on is theirs too; anything else is plain narration (or, for a line by someone else here,
 * nothing planned). The situation plan's lines, reactions and gated checks were traced too, until Milestone 5 task 9;
 * older logs keep what they recorded.
 */
export function planItems(plan: TurnPlan, beat: Beat): string[] {
  if (beat.kind === 'dialogue') {
    if (plan.speakers.some((s) => s.id === beat.speaker)) return [`speaker:${beat.speaker}`]
    if (plan.walk_ons.some((w) => w.id === beat.speaker)) return [`walk-on:${beat.speaker}`]
    return []
  }
  const items = plan.walk_ons
    .filter((w) => new RegExp(`\\b${escape(w.id.replace(/-/g, ' '))}\\b`, 'i').test(beat.text.replace(/-/g, ' ')))
    .map((w) => `walk-on:${w.id}`)
  return items.length > 0 ? items : ['narration']
}
