import type { Feeling } from '@engine/characters'
import type { PlannedCheck, PlannedSpeaker, Read, ScenePlan, TurnPlan } from './planShape'

/**
 * The plans older logs hold, for read-outs only: the turn no longer makes them. Until Milestone 6 task 0b.6 a turn's
 * plan was a view of the scene plan in the shape the plans before it had (moves, an exchange, reactions, texture), with
 * the scene plan itself under `scene`; the situation plan (until Milestone 5 task 9) and the line plan before it filled
 * those fields in. `asLogged` reads a turn's plan, old or new, in that shape, so the log tools, the bench report, the AI
 * scorer and Turn details read every log the same way.
 */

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

/** A turn's plan as older logs hold it. */
export interface LegacyPlan {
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

/** A turn's plan as a log holds it: a turn plan, or an older log's. */
export type LoggedPlan = TurnPlan | LegacyPlan

/**
 * An older log's scene plan without the aims Milestone 6.5 task 3 removed: a logged aim (`kind: "goal"`) no longer
 * reaches a replayed writer or a read-out.
 */
function withoutAims<T extends ScenePlan>(plan: T): T {
  return plan.pressures ? { ...plan, pressures: plan.pressures.filter((p) => (p.kind as string) !== 'goal') } : plan
}

/** A turn plan has the scene plan's fields itself; an older log's had them under `scene`, or not at all. */
const isTurnPlan = (plan: LoggedPlan): plan is TurnPlan => 'focus' in plan && !('scene' in plan)

/**
 * A logged plan as a turn plan, for replaying it (the writer replay): a turn plan as it is, an older log's scene plan with
 * the speakers and rolled checks of its view; none for a turn another pipeline made.
 */
export function turnPlanOf(plan: LoggedPlan): TurnPlan | undefined {
  if (isTurnPlan(plan)) return withoutAims(plan)
  if (!plan.scene) return undefined
  return { ...withoutAims(plan.scene), speakers: plan.speakers, checks: plan.checks, ...(plan.reads && { reads: plan.reads }) }
}

/** A logged plan in the older shape the read-outs take: a turn plan as its own `scene`, with none of the older fields. */
export function asLogged(plan: LoggedPlan): LegacyPlan {
  if (!isTurnPlan(plan))
    return {
      ...plan,
      exchange: plan.exchange ?? [],
      reactions: plan.reactions ?? [],
      texture: plan.texture ?? [],
      ...(plan.scene && { scene: withoutAims(plan.scene) })
    }
  const { speakers, checks, reads, walk_ons, avoid, leaves, end_scene, player_action } = plan
  return {
    speakers,
    exchange: [],
    reactions: [],
    checks,
    ...(reads && { reads }),
    walk_ons,
    texture: [],
    avoid,
    leaves,
    end_scene,
    player_action,
    scene: withoutAims(plan)
  }
}

/**
 * A plan's lines for showing, also for plans logged before the exchange existed (a point per speaker): read-outs
 * read old sessions too.
 */
export function planLines(plan: Pick<TurnPlan, 'speakers'> & { exchange?: ExchangeLine[] }): ExchangeLine[] {
  return plan.exchange ?? plan.speakers.flatMap((s) => (s.point ? [{ who: s.id, answers: 'player' as const, point: s.point }] : []))
}

/** "1. Ada → the player: …", for read-outs. */
export const lineText = (lines: ExchangeLine[], i: number, nameOf: (id: string) => string): string => {
  const l = lines[i]!
  return `${i + 1}. ${nameOf(l.who)} → ${l.answers === 'player' ? 'the player' : `${l.answers}`}: ${l.point}`
}
