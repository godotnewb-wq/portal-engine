import { describe, expect, it } from 'vitest'
import type { SceneEndTrace } from '@engine/relationships'
import { coverageRows, renderSceneEnds, sceneEndStats } from './sceneEnds'

// The scene-end measures over a run (Milestone 6 task 11; scene end calls, Measures).
const end = (over: Partial<SceneEndTrace>): SceneEndTrace => ({ sceneId: 's', at: '', witnesses: [], calls: [], ...over })

describe('the scene-end measures', () => {
  it('counts recovered decisions separately from open, omitted and invalid responses', () => {
    const summary = coverageRows([
      {
        required: ['m1', 's1', 'h1'],
        omitted: ['s1'],
        open: ['s1', 'h1'],
        remaining: ['h1'],
        first: 'object',
        retry: 'object',
        correction: 'both'
      },
      { required: ['linked:lock'], omitted: [], open: [], remaining: [], first: 'object', retry: 'empty object', correction: 'unshown' }
    ]).join('\n')
    expect(summary).toContain('output problems including mixed causes | 1 of 2')
    expect(summary).toContain('mandatory proof | 1 required, 1 omitted, 0 submitted but unresolved, 1 recovered, 0 still open')
    expect(summary).toContain('mandatory history | 1 required, 0 omitted, 1 submitted but unresolved, 0 recovered, 1 still open')
    expect(summary).toContain('mandatory linked entries | 1 required, 0 omitted')
    expect(coverageRows([])).toEqual([])
  })

  it('report witnesses per scene, the quiet share, re-runs, disagreement, the wait and "Settling…"', () => {
    const stats = sceneEndStats(
      [
        end({
          endedBy: 'player',
          measures: { witnesses: ['a', 'b', 'c', 'd'], quiet: ['d'], disagree: [{ id: 'a', toward: 'player' }], saveBytes: 3000 },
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
    expect(stats.saveBytes).toEqual({ mean: 3000, max: 3000 })
  })

  it('report calls per scene end and, over the audited ends, what the audit concluded, refused and added', () => {
    const outcome = {
      marks: [
        { entry: 'a', passage: 't1.1', degree: 'said' as const, from: 'proposed' as const },
        { entry: 'b', passage: 't1.2', degree: 'said' as const, from: 'missed' as const }
      ],
      settled: [{ entry: 'r', passage: 't2.1', result: 'disproved' as const }],
      admissions: [
        {
          passage: 't1.3',
          text: 'The pump runs on the hour.',
          short: 'pump hourly',
          how: 'shown' as const,
          support: [],
          ties: { people: [], places: [], groups: [] },
          keywords: [],
          compared: [],
          conflicts: []
        }
      ],
      deferred: ['t2.2: a new entry'],
      problems: []
    }
    const knowledge = {
      sceneId: 's',
      at: '',
      outcome,
      unconfirmed: ['m2'],
      candidates: { shown: ['a', 'b', 'r'], over: 2 },
      missing: ['c'],
      refused: ['new entry "x": over the limit of 3 new entries a scene', "mark m3: Kit couldn't know it; a claim"],
      director: [{ entry: 'q', result: 'confirmed' as const }],
      pool: {
        learned: 3,
        added: [
          { id: 'n1', version: 1, kind: 'fact' as const },
          { id: 'q', version: 2, kind: 'fact' as const }
        ],
        expired: ['old'],
        size: { entries: 12, changes: 2, accounts: 5 }
      }
    }
    const call = (id: string, role: 'knowledge' | 'memory') => ({ id, role })
    const stats = sceneEndStats([
      end({ calls: [] }),
      {
        ...end({}),
        calls: [call('s:knowledge', 'knowledge'), call('s:knowledge:2', 'knowledge'), call('s:memory:a', 'memory')],
        knowledge
      }
    ])
    expect(stats.calls).toEqual({ knowledge: 1, memory: 0.5 })
    expect(stats.knowledge).toMatchObject({
      audits: 1,
      failed: 0,
      corrected: 1,
      proposed: 2,
      confirmed: 1,
      found: 1,
      admitted: { shown: 1 },
      added: { fact: 2 },
      settled: { director: 1, passing: 1 },
      refused: { limit: 1, unauthorized: 1 },
      deferred: 1,
      candidates: { shown: 3, over: 2 },
      missing: 1,
      learned: 3,
      expired: 1,
      pool: { first: 12, last: 12, max: 12, accounts: 5 }
    })
    const text = renderSceneEnds(stats)
    expect(text).toContain('| heard marks | 1 of 2 proposed confirmed, 1 found missed |')
    expect(text).toContain('| refused | limit 1, unauthorized 1; held back 1 |')
    expect(text).toContain('| put to the audit a scene | 3.0 entries; 2 left out by the cap in all |')
    expect(renderSceneEnds(sceneEndStats([end({})]))).toContain('| knowledge audit | never ran |')
  })
})
