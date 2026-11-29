import { describe, expect, it } from 'vitest'
import type { Pack } from '@engine/pack'
import { fixture, yardScene } from '@tests/fixture'
import { scenePlan } from '@tests/scenePlan'
import { childGuard } from './guard'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { buildSceneWriterPrompt } from './sceneWriter'

/** The fixture with Tobin at its minor age stage ("young"). */
const young: Pack = { ...fixture, characters: fixture.characters.map((c) => (c.id === 'tobin' ? { ...c, age: 'young' } : c)) }
const plan = {
  player_action: { doing: 'greets Mara', uncertain: false },
  focus: ['mara'],
  moments: [{ who: 'mara', lands: 'a greeting', wants: 'to answer' }]
}

// Milestone 4a task 6 (director writer §5): the simple child guard, an engine line packs can't turn off.
describe('the child guard', () => {
  it('says nothing when no minor is present', () => {
    expect(childGuard(fixture, yardScene())).toBe('')
    expect(buildSceneDirectorPrompt(fixture, yardScene(), 'Hello.').system).not.toMatch(/Minors present/)
  })

  it('names minors present, by the ruleset’s minor stages, to the director and the writer', () => {
    const state = yardScene()
    const line = '# Minors present\nTobin (young) is a minor. Nothing romantic or sexual involves them or is directed at them.'
    expect(childGuard(young, state)).toBe(line)
    const director = buildSceneDirectorPrompt(young, state, 'Hello.').system
    expect(director).toContain(line)
    expect(director).toMatch(/## Tobin \[id: tobin\] — recurring character, young, automaton/)
    expect(buildSceneWriterPrompt(young, state, scenePlan(young, state, 'Hello.', plan).plan, 'Hello.').system).toContain(line)
  })

  it('leaves out a minor who has left the scene', () => {
    const state = yardScene()
    state.scene!.departed.push('tobin')
    expect(childGuard(young, state)).toBe('')
  })
})
