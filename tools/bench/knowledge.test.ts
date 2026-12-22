import { describe, expect, it } from 'vitest'
import { renderTurnKnowledge, turnKnowledgeStats } from './knowledge'

// The turn side of the knowledge measures (Milestone 6.6 task 8).
describe('the knowledge measures in turns', () => {
  it('count candidates by source per person-turn, the caps’ cuts and the restricted passages, skipping older turns', () => {
    const stats = turnKnowledgeStats([
      {
        knowledge: {
          pools: {
            a: { offered: ['knowledge.x.1', 'a.k1'], bySource: { knowledge: 5, card: 1 }, over: 4 },
            b: { offered: [], bySource: {}, over: 0 }
          },
          outcomesOver: 2,
          restricted: [{ passage: 'p1', audience: ['a'] }],
          gatherMs: 4
        }
      },
      {
        knowledge: {
          pools: { a: { offered: ['knowledge.x.1'], bySource: { knowledge: 1 }, over: 0 } },
          outcomesOver: 0,
          restricted: [{ passage: 'p1', audience: ['a'] }]
        }
      },
      {}
    ])
    expect(stats).toEqual({
      turns: 2,
      personTurns: 3,
      candidates: { knowledge: 6, card: 1 },
      offered: 3,
      cut: { lists: 1, entries: 4 },
      outcomesCut: { turns: 1, facts: 2 },
      restricted: 1,
      gatherMs: { mean: 4, p95: 4 }
    })
    const text = renderTurnKnowledge(stats)
    expect(text).toContain('| candidates a person-turn, by source | knowledge 2.0, card 0.3 |')
    expect(text).toContain('| lists cut by the cap | 1 of 3, 4 entries left out |')
    expect(renderTurnKnowledge(turnKnowledgeStats([{}]))).toContain('before Milestone 6.6 task 8')
  })

  it('counts the passages only some heard from the bookkeeper’s records when given them', () => {
    const traced = { knowledge: { pools: {}, outcomesOver: 0, restricted: [] } }
    expect(
      turnKnowledgeStats(
        [traced, traced],
        [
          {
            private: [
              { at: 'player', to: ['b'], words: '' },
              { at: 2, to: ['player'], words: '' }
            ]
          },
          { private: [] }
        ]
      ).restricted
    ).toBe(2)
  })
})
