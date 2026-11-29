import { describe, expect, it } from 'vitest'
import type { Pack } from '@engine/pack'
import type { GameState } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { wouldDisclose } from './resolve'
import { buildSceneDirectorPrompt } from './sceneDirector'

// Mara's ledger secret asks bond "fond" (≥ 5) and warmth "fair" (≥ 1) of her feelings toward whoever she tells.
// She starts at warmth 2, bond 3 toward the player, and warmth 1, bond −1 toward Tobin.
const withMeters = (state: GameState, toPlayer: Record<string, number>): GameState => ({
  ...state,
  meters: { ...state.meters, mara: toPlayer }
})
const would = (content: Pack, state: GameState, secret: string, listener = 'player') =>
  wouldDisclose(content, state, 'mara', secret, listener)

// Milestone 4a, task 5: whether a holder would share a secret is checked against the secret's own minimums toward the
// listener, and the director is told it in words (since Milestone 5 task 9 that is where it acts: the scene plan has
// no moves for the game to gate).
describe('voluntary disclosure', () => {
  it('refuses a secret the holder won’t share yet', () => {
    expect(would(fixture, yardScene(), 'two-books')).toBe(false)
  })

  it('needs every meter the secret names, and nothing of meters it leaves out', () => {
    expect(would(fixture, withMeters(yardScene(), { warmth: 1, bond: 5 }), 'two-books')).toBe(true)
    expect(would(fixture, withMeters(yardScene(), { warmth: 0, bond: 9 }), 'two-books')).toBe(false)
    // A secret whose minimums name only warmth passes on warmth alone, however low bond is.
    const lenient = withSecret({ id: 'spare-key', text: 'Mara keeps a spare key.', tell: 'x', disclose: { warmth: 'cool' } })
    expect(would(lenient, withMeters(yardScene(), { warmth: -4, bond: -10 }), 'spare-key')).toBe(true)
  })

  it('holds each secret to its own minimums, and asks nothing of a secret with none', () => {
    const two = withSecret({ id: 'spare-key', text: 'Mara keeps a spare key.', tell: 'x', disclose: { warmth: 'cool' } })
    const state = withMeters(yardScene(), { warmth: 2, bond: 3 })
    expect(would(two, state, 'spare-key')).toBe(true)
    expect(would(two, state, 'two-books')).toBe(false)
    expect(would(withSecret({ id: 'open', text: 'Mara hums.', tell: 'x' }), state, 'open')).toBe(true)
  })

  it('reads the holder’s feelings toward the listener, not the player', () => {
    // Warm enough toward the player, cold toward Tobin: telling Tobin is refused.
    const state = withMeters(yardScene(), { warmth: 9, bond: 9 })
    expect(would(fixture, state, 'two-books')).toBe(true)
    expect(would(fixture, state, 'two-books', 'tobin')).toBe(false)
    // Warm toward Tobin, cold toward the player: telling Tobin is fine.
    const fond = { ...withMeters(yardScene(), { warmth: -9, bond: -9 }) }
    fond.relations = fond.relations.map((r) => (r.from === 'mara' && r.to === 'tobin' ? { ...r, meters: { warmth: 3, bond: 6 } } : r))
    expect(would(fixture, fond, 'two-books', 'tobin')).toBe(true)
  })

  it('tells the director in words whether the holder would tell the player now', () => {
    expect(buildSceneDirectorPrompt(fixture, yardScene(), 'Hello.').system).toMatch(
      /Secret \[mara\.two-books\][^\n]*Won't tell the player yet\./
    )
    expect(buildSceneDirectorPrompt(fixture, withMeters(yardScene(), { warmth: 1, bond: 5 }), 'Hello.').system).toMatch(
      /Would tell the player now, if it fits\./
    )
  })
})

function withSecret(secret: Pack['characters'][number]['secrets'][number]): Pack {
  return { ...fixture, characters: fixture.characters.map((c) => (c.id === 'mara' ? { ...c, secrets: [...c.secrets, secret] } : c)) }
}
