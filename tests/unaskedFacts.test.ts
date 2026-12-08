import { describe, expect, it } from 'vitest'
import { unaskedFacts } from '../tools/logs/metrics'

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
