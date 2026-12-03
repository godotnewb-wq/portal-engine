import { describe, expect, it } from 'vitest'
import type { SceneEndTrace } from '@engine/relationships'
import { renderSceneEnds, sceneEndStats } from './sceneEnds'

// The scene-end measures over a run (Milestone 6 task 11; scene end calls, Measures).
const end = (over: Partial<SceneEndTrace>): SceneEndTrace => ({ sceneId: 's', at: '', witnesses: [], calls: [], ...over })

describe('the scene-end measures', () => {
  it('report witnesses per scene, the quiet share, re-runs, disagreement, the wait and "Settling…"', () => {
    const stats = sceneEndStats(
      [
        end({
          endedBy: 'player',
          measures: { witnesses: ['a', 'b', 'c', 'd'], quiet: ['d'], disagree: [{ id: 'a', toward: 'player' }] },
          timing: { waitedMs: 3000, jobs: [], reruns: [{ id: 'a', why: 'a tie change touched them' }] }
        }),
        end({
          endedBy: 'empty',
          measures: { witnesses: ['a', 'b'], quiet: [], disagree: [] },
          timing: { waitedMs: 1000, jobs: [], reruns: [] }
        })
      ],
      [800, 1200]
    )
    expect(stats).toMatchObject({ scenes: 2, witnesses: 6, perScene: 3, endedBy: { player: 1, empty: 1 } })
    expect(stats.quietShare).toBeCloseTo(1 / 6)
    expect(stats.rerunRate).toBeCloseTo(1 / 6)
    expect(stats.disagreeRate).toBeCloseTo(1 / 6)
    expect(stats.waitMs).toEqual({ mean: 2000, max: 3000 })
    expect(stats.settling).toEqual({ shown: 2, meanMs: 1000, maxMs: 1200 })
    expect(renderSceneEnds(stats)).toContain('| memories and meters disagree (moves past the smallest step) | 17% |')
  })
})
