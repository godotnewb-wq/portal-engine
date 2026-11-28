import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { turnLore } from './lore'
import { buildSceneDirectorPrompt } from './sceneDirector'

// The turn's lore (lore injection.md §8). Lore lines, the situation plan's facts of world lore for the writer, went
// with it in Milestone 5 task 9: the scene plan draws on the lore through its pools.
const ASK = 'What do the tallies say about the Guild?'

describe('the turn’s lore', () => {
  it('records the budgets in effect, and which the player set', () => {
    const state = yardScene()
    expect(turnLore(fixture, state, ASK).budgets).toEqual({ sceneTokens: 1200, triggeredTokens: 800, loreLines: 3, set: [] })
    const lore = turnLore(fixture, state, ASK, { sceneTokens: 0 })
    expect(lore.budgets).toMatchObject({ sceneTokens: 0, set: ['sceneTokens'] })
    expect(lore.layers.scene.entries).toEqual([])
  })

  it('reaches the director as entries with their ids', () => {
    const p = buildSceneDirectorPrompt(fixture, yardScene(), ASK)
    expect(p.system + p.user).toContain('## How the tallies work [faction.guild.tallies]')
  })
})
