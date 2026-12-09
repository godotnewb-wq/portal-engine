import { describe, expect, it } from 'vitest'
import { relevanceOf, unaskedFacts } from '../tools/logs/metrics'

// Milestone 6.5 task 4 (decided 2026-12-06): railroading, as facts said by someone the player didn't address, about
// nothing the turn asked about.
const turn = (turnId: string, scene: Record<string, unknown> | undefined) =>
  ({
    turnId,
    director: { plan: { focus: [], speakers: [], checks: [], walk_ons: [], leaves: [], avoid: [], end_scene: false, ...scene } }
  }) as never

describe('unasked facts said', () => {
  it('counts a fact said by someone not addressed that shares nothing with what was asked', () => {
    const turns = [
      turn('t1', { addressed: ['ada'], asked: ['boat'] }),
      turn('t2', { asked: ['boat'], toEveryone: true }),
      turn('t3', undefined)
    ]
    const said = [
      {
        turnId: 't1',
        said: [
          { fact: 'ben.k1', text: 'The weir floods at midnight', by: 'ben' },
          { fact: 'ben.k2', text: 'The night boat is late', by: 'ben' },
          { fact: 'ada.k1', text: 'Her ledger balances', by: 'ada' }
        ]
      },
      { turnId: 't2', said: [{ fact: 'ben.k1', text: 'The weir floods at midnight', by: 'ben' }] },
      { turnId: 't3', said: [{ fact: 'ben.k1', text: 'The weir floods at midnight', by: 'ben' }] }
    ]
    expect(unaskedFacts([{ turns: turns as never, said }])).toBe(1 / 2)
  })

  it('is NaN for runs whose plans didn’t record what was asked', () => {
    expect(unaskedFacts([{ turns: [turn('t1', undefined)] as never, said: [] }])).toBeNaN()
  })
})

// Milestone 6.5 task 5 (2026-12-08): the director gives each fact on hand what it is for; the ones without are counted.
describe('facts without what they are for', () => {
  const fact = (id: string, source: string, why?: string) => ({ id, text: id, source, unheard: true, ...(why && { for: why }) })
  it('is the share of facts on hand with no for, leaving out the director’s details', () => {
    const turns = [
      {
        ...(turn('t1', { pools: { ada: [fact('ada.k1', 'card', 'someone asks about the boat'), fact('detail.1.1', 'plan')] } }) as object),
        beats: []
      },
      { ...(turn('t2', { pools: { ben: [fact('ben.k1', 'card'), fact('lore.x', 'lore', 'someone asks about x')] } }) as object), beats: [] }
    ]
    expect(relevanceOf(turns as never).factsWithoutForRate).toBe(1 / 3)
    expect(relevanceOf([{ ...(turn('t1', { pools: {} }) as object), beats: [] }] as never).factsWithoutForRate).toBeNaN()
  })
})
