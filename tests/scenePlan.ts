import type { Pack } from '@engine/pack'
import type { GameState } from '@engine/state'
import {
  buildBriefs,
  gatherScene,
  parseScenePlan,
  sceneView,
  turnLore,
  validateScenePlan,
  type TurnPlan,
  type Gathered
} from '@engine/scene'

/**
 * A scene plan as the turn reads it, for tests that need a plan to work from (Milestone 5 task 9, in place of the
 * situation pipeline's `validatePlan`): the director's raw reply gathered, validated and seen through `sceneView`,
 * exactly as `runTurn` does before the rolls.
 */
export function scenePlan(
  content: Pack,
  state: GameState,
  input: string,
  raw: object
): { plan: TurnPlan; corrections: string[]; gathered: Gathered } {
  const lore = turnLore(content, state, input)
  const gathered = gatherScene(content, state, input, lore, buildBriefs(content, state, input, lore))
  const parsed = parseScenePlan(JSON.stringify(raw))
  if (!parsed) throw new Error('unreadable scene plan')
  const { plan, corrections } = validateScenePlan(content, state, parsed, gathered, input)
  return { plan: sceneView(plan), corrections, gathered }
}

/** A turn's plan with nothing in it, for tests that set only what they need. */
export const turnPlan = (over: Partial<TurnPlan> = {}): TurnPlan => ({
  pipeline: 'scene',
  player_action: { doing: '', uncertain: false },
  checks: [],
  focus: [],
  moments: [],
  strengths: {},
  pressures: [],
  pools: {},
  stakes: '',
  walk_ons: [],
  leaves: [],
  end_scene: false,
  avoid: [],
  time: { word: 'a moment', minutes: 1 },
  speakers: [],
  ...over
})
