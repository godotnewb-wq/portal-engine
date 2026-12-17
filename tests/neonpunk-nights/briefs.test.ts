import { describe, expect, it } from 'vitest'
import { createInitialState, startScene, type GameState } from '@engine/state'
import { buildBriefs, buildSceneDirectorPrompt, fullDetails, selectDetails } from '@engine/scene'
import { tokensOf } from '@engine/codex'
import { content } from './support'

/**
 * Milestone 4a acceptance 9: on the same crowded scene, selected briefs against full cards. The selection must cost
 * fewer director tokens, keep the facts needed to answer the player, and give a quiet character a relevant opening
 * (director writer §7). Carrying detail through a follow-up was retired with `situation` (Milestone 5 task 9).
 */
const crowded = (): GameState =>
  startScene(content, createInitialState(content, 1), 'sump-lantern', ['vex', 'brask', 'oria-senn', 'dunmar'])

describe('selected briefs on a crowded scene', () => {
  const question = 'Oria, who is the client, really?'

  it('cost fewer director tokens than full cards', () => {
    const state = crowded()
    const briefs = buildBriefs(content, state, question)
    const full = fullDetails(content, state).reduce((n, d) => n + d.tokens, 0)
    expect(briefs.trace.used).toBeLessThan(full / 2)
    const prompt = buildSceneDirectorPrompt(content, state, question, undefined, briefs)
    expect(tokensOf(prompt.system)).toBeLessThan(tokensOf(prompt.system) - briefs.trace.used + full)
  })

  it('keep the fact needed to answer the player, and give quiet Vex her reason to speak', () => {
    const chosen = selectDetails(content, crowded(), question).details
    expect(chosen.find((d) => d.id === 'knowledge.job-pay.1')).toMatchObject({ rank: 'answer' })
    // Vex isn't addressed: naming Oria brings in what Oria knows, not what Vex knows about her (task 7, W14).
    expect(chosen.find((d) => d.id === 'vex.k1')).toBeUndefined()
    const toVex = selectDetails(content, crowded(), 'Vex, can we trust Oria?').details
    expect(toVex.find((d) => d.id === 'vex.k1')).toMatchObject({ rank: 'answer', trigger: expect.stringContaining('named: Oria') })
  })

  it('stay within the shared budget across everyone present', () => {
    const { trace } = selectDetails(content, crowded(), 'Brask, Vex, what do you make of Pump Station Nine?')
    expect(trace.used).toBeLessThanOrEqual(content.ruleset.briefs.detailTokens)
    expect(new Set(trace.selected.map((d) => d.owner)).size).toBeGreaterThan(1)
  })
})
