import { describe, expect, it } from 'vitest'
import { GameStateSchema, type GameState } from '@engine/state'
import { fixture, yardScene, cameOut } from '@tests/fixture'
import { endScene, previewClose, quietWitnesses, touchedByTies } from './endScene'
import { buildRelationshipPrompt, judgeScene } from './relationship'
import { addMeters, applySummaries, buildMemoryPrompt, parseSummary, plainSummary, transcript } from './summary'
import { buildConsolidationPrompt } from './consolidate'

const R = fixture.ruleset

/** The yard scene after one turn. */
function played(): GameState {
  const state = yardScene(2)
  state.scene!.turns.push({
    id: 't1',
    player: 'Tobin?',
    beats: [{ kind: 'dialogue', speaker: 'tobin', text: 'I could not say.' }],
    checks: [],
    speakers: ['tobin']
  })
  return state
}

describe('feelings in the summary (milestone 4b)', () => {
  it('gives each witness their mood in words, and what they saw through to with a reading check', () => {
    const state = played()
    state.scene!.moods['tobin'] = { shade: 'sore', family: 'mad', intensity: 4, reason: 'she keeps asking' }
    state.scene!.turns[0]!.reads = [
      { by: 'mara', target: 'tobin', feeling: { shade: 'sore', family: 'mad', intensity: 4, reason: 'she keeps asking' } }
    ]
    expect(buildMemoryPrompt(fixture, state, 'mara').user).toContain(
      '- Mara saw through to what Tobin really felt: sore (mad), 4 of 5: she keeps asking.'
    )
    const tobin = buildMemoryPrompt(fixture, state, 'tobin').user
    expect(tobin).toContain('- Mood at the end: sore (mad), 4 of 5: she keeps asking; comfort 3/5.')
    expect(tobin).not.toContain('saw through')
  })
})

describe('the memory call (milestone 4c)', () => {
  it('is not told what the same witness’s relationship call said: the two calls run in one wave (Milestone 6 task 9)', () => {
    const state = played()
    state.scene!.judged = {
      mara: {
        reason: 'Tobin dodged her',
        delta: { warmth: 0, bond: 0 },
        others: [],
        feels: { shade: 'glum', intensity: 2, reason: 'a long day' },
        toward: [
          { who: 'Tobin', shade: 'livid', intensity: 4, reason: 'he lied' },
          { who: 'Kit', shade: 'glum', intensity: 1 }
        ],
        resolved: ['player']
      }
    }
    const { system, user } = buildMemoryPrompt(fixture, state, 'mara')
    expect(user).not.toMatch(/own judgment|leaves the scene feeling|this scene left Mara with|was settled in this scene/)
    expect(system).toMatch(/^You write what one character remembers/)
    expect(system).not.toMatch(/warmth|"learned"|"ties"/)
  })
})

describe('summaries in the pack’s meters and words', () => {
  it('asks for the ruleset’s meters, in its scale words, with what each meter means', () => {
    const { system, user } = buildRelationshipPrompt(fixture, played(), 'mara')
    expect(system).toMatch(/"warmth": "\.\.\.", "bond": "\.\.\."/)
    expect(system).toMatch(/each one of: "colder", "same", "warmer"/)
    expect(system).toMatch(/warmth is how much they like the other; bond is how much they would do for the other/)
    expect(system).not.toMatch(/approval|interest/)
    expect(user).toMatch(/toward Kit: warmth: civil; bond: loose/)
    expect(user).toMatch(/Toward Tobin: warmth: civil; bond: loose \(has known him since the guild took him on\)/)
  })

  it('maps the words to numbers through the ruleset, ignoring words not on its scale', () => {
    const s = parseSummary(
      R,
      JSON.stringify({
        memory: 'Tobin dodged.',
        level: 'normal',
        warmth: 'Warmer',
        bond: 'much more',
        others: [{ with: 'tobin', warmth: 'colder' }]
      })
    )
    expect(s.delta).toEqual({ warmth: 3, bond: 0 })
    expect(s.others[0]!.delta).toEqual({ warmth: -3, bond: 0 })
  })

  it('keeps meters within the ruleset’s signed range, and reads a missing meter as neutral', () => {
    expect(addMeters(R, { warmth: 9, bond: -9 }, { warmth: 3, bond: -3 })).toEqual({ warmth: 10, bond: -10 })
    expect(addMeters(R, { warmth: 2 }, { bond: -3 })).toEqual({ warmth: 2, bond: -3 })
  })

  it('applies summaries: memories, meters, real secrets, new relations from the ruleset’s start values', () => {
    // What the player found out is what came out on screen (milestone 4c), not the witness's say.
    const state = played()
    cameOut(state, 'tobin.after-closing', 'tobin')
    const { state: next, reports } = applySummaries(fixture, state, [
      {
        id: 'tobin',
        summary: {
          ...plainSummary(fixture, state, 'tobin'),
          memories: [{ text: 'Tobin was asked about last night.', level: 'normal', why: '' }],
          delta: { warmth: -3, bond: 0 },
          others: [{ with: 'Mara', delta: { warmth: 3, bond: 0 }, reason: '' }]
        }
      }
    ])
    expect(next.scene).toBeNull()
    expect(next.meters['tobin']).toEqual({ warmth: -5, bond: -2 })
    // Everyone who took the line in is a knower of the entry Tobin keeps, as his report (knowledge pool design §10.1; Milestone 6.6 task 6).
    expect(next.knowledge.accounts.filter((a) => a.person === 'player')).toEqual([
      {
        entry: 'after-closing',
        version: 1,
        person: 'player',
        degree: 'said',
        meaning: 'Tobin let someone into the yard after closing.',
        source: 'tobin',
        basis: 'report'
      }
    ])
    expect(reports[0]!.learned).toEqual(['Tobin let someone into the yard after closing.'])
    // Tobin had no relation to Mara: it starts at the ruleset's 8 / 5 and moves from there.
    expect(next.relations.find((r) => r.from === 'tobin' && r.to === 'mara')).toEqual({
      from: 'tobin',
      to: 'mara',
      tags: [],
      meters: { warmth: 3, bond: 0 }
    })
    expect(reports[0]!.after).toEqual({ warmth: -5, bond: -2 })
    expect(GameStateSchema.parse(next)).toEqual(next)
  })

  it('ends a scene with two calls per witness, a failure costing only that witness and that half', async () => {
    const memoryCall = (prompt: { system: string }) => prompt.system.startsWith('You write what one character remembers')
    // Tobin's memory call fails: a plain memory, and his meters still move by his relationship call.
    const judged = await judgeScene(fixture, played(), async () => JSON.stringify({ warmth: 'warmer', bond: 'same' }))
    const { reports } = await endScene(fixture, judged.state, async (prompt) => {
      expect(memoryCall(prompt)).toBe(true)
      if (/^About Tobin/.test(prompt.user)) throw new Error('timeout')
      return JSON.stringify({ memories: [{ text: 'Mara counted the crates.', level: 'normal' }], warmth: 'colder' })
    })
    // The memory call's reply moves no meters, whatever it says.
    expect(reports.find((r) => r.id === 'mara')).toMatchObject({ memory: 'Mara counted the crates.', after: { warmth: 5, bond: 3 } })
    expect(reports.find((r) => r.id === 'tobin')).toMatchObject({
      error: 'timeout',
      memory: 'Tobin spent time with Kit at The Guild Yard.',
      after: { warmth: 1, bond: -2 }
    })
    // Mara's relationship call fails: her meters stay, her memory is still written, and the report says which call failed.
    const half = await judgeScene(fixture, played(), async (prompt) => {
      if (/^About Mara/.test(prompt.user)) throw new Error('timeout')
      return JSON.stringify({ warmth: 'warmer', bond: 'same' })
    })
    expect(half.trace.witnesses.map((w) => [w.id, w.error])).toEqual([
      ['mara', 'timeout'],
      ['tobin', undefined]
    ])
    const ended = await endScene(fixture, half.state, async () =>
      JSON.stringify({ memories: [{ text: 'A quiet evening.', level: 'fleeting' }] })
    )
    expect(ended.reports.find((r) => r.id === 'mara')).toMatchObject({
      error: 'relationship call: timeout',
      memory: 'A quiet evening.',
      before: { warmth: 2, bond: 3 },
      after: { warmth: 2, bond: 3 }
    })
    // A scene closed without its relationship calls writes memories and changes no meters.
    const bare = await endScene(fixture, played(), async () =>
      JSON.stringify({ memories: [{ text: 'A quiet evening.', level: 'fleeting' }], warmth: 'warmer' })
    )
    expect(bare.reports.map((r) => [r.after, r.error])).toEqual([
      [{ warmth: 2, bond: 3 }, undefined],
      [{ warmth: -2, bond: -2 }, undefined]
    ])
  })
})

describe('the scene-end trace (milestone 2, A1)', () => {
  it('records each witness: the call, what was read, and what changed; a failed call is kept with its error', async () => {
    const state = played()
    const reply = async (prompt: { user: string }) => {
      if (prompt.user.startsWith('About Tobin')) throw new Error('timed out')
      return {
        text: JSON.stringify({ memory: 'Mara saw through him.', level: 'normal', warmth: 'warmer', bond: 'same' }),
        meta: { model: 'judge' }
      }
    }
    const judged = await judgeScene(fixture, state, reply)
    expect(judged.trace.calls.map((c) => [c.id, c.role, c.meta?.model ?? c.error])).toEqual([
      [`${state.scene!.id}:relationship:mara`, 'relationship', 'judge'],
      [`${state.scene!.id}:relationship:tobin`, 'relationship', 'timed out']
    ])
    expect(judged.trace.witnesses).toMatchObject([
      { id: 'mara', relationship: { delta: { warmth: 3, bond: 0 }, ties: [] } },
      { id: 'tobin', error: 'timed out' }
    ])
    const end = await endScene(fixture, judged.state, reply)
    const { trace } = end
    expect(trace.sceneId).toBe(state.scene!.id)
    expect(trace.calls.map((c) => [c.id, c.role, c.meta?.model ?? c.error])).toEqual([
      [`${state.scene!.id}:memory:mara`, 'memory', 'judge'],
      [`${state.scene!.id}:memory:tobin`, 'memory', 'timed out'],
      // The knowledge audit (Milestone 6.6 task 6) comes after the witnesses' calls.
      [`${state.scene!.id}:knowledge`, 'knowledge', 'judge'],
      [`${state.scene!.id}:knowledge:world`, 'knowledge', 'judge']
    ])
    const mara = trace.witnesses.find((w) => w.id === 'mara')!
    expect(mara.summary).toMatchObject({ memories: [{ text: 'Mara saw through him.', level: 'normal' }], delta: { warmth: 3, bond: 0 } })
    expect(mara.report).toMatchObject({ before: { warmth: 2, bond: 3 }, after: { warmth: 5, bond: 3 } })
    expect(trace.witnesses.find((w) => w.id === 'tobin')).toMatchObject({
      error: 'timed out',
      summary: { memories: [{ level: 'fleeting' }] }
    })
  })
})

describe('the one wave (Milestone 6 task 9)', () => {
  it('re-runs memory only for the witnesses a tie change touched, either side; a No to an arrangement touches no one', () => {
    const state = played()
    expect(touchedByTies(state)).toEqual([])
    state.scene!.answered = [{ from: 'mara', to: 'player', add: 'contractor', reason: '', accepted: false }]
    expect(touchedByTies(state)).toEqual([])
    state.scene!.tieEvents = [{ from: 'mara', to: 'player', added: ['x'], ended: [], reason: '' }]
    expect(touchedByTies(state)).toEqual(['mara'])
    state.scene!.tieEvents = [{ from: 'mara', to: 'tobin', added: ['x'], ended: [], reason: '' }]
    expect(touchedByTies(state)).toEqual(['mara', 'tobin'])
  })

  it('previews the close with the meters from the relationship answers and the memories pending', () => {
    const state = played()
    state.scene!.judged = { mara: { reason: 'kept her word', delta: { warmth: 3, bond: 0 }, others: [], toward: [], resolved: [] } }
    const preview = previewClose(fixture, state)
    const mara = preview.find((r) => r.id === 'mara')!
    expect(mara).toMatchObject({ pending: true, memories: [], memory: '' })
    expect(mara.after['warmth']).toBe(mara.before['warmth']! + 3)
  })
})

describe('the scene-end measures (Milestone 6 task 11)', () => {
  it('count a witness as quiet only when nothing in the scene touched them', () => {
    const state = played()
    // Tobin speaks in the played scene; Mara, who only stood there, would be quiet.
    expect(quietWitnesses(fixture, state)).toEqual(['mara'])
    const silent = {
      ...state,
      scene: { ...state.scene!, cast: [...state.scene!.cast, 'wren'], presence: { ...state.scene!.presence, wren: [{ joined: 0 }] } }
    }
    expect(quietWitnesses(fixture, silent)).toEqual(['mara', 'wren'])
    silent.scene.peaks = { ...silent.scene.peaks, wren: 3 }
    expect(quietWitnesses(fixture, silent)).toEqual(['mara'])
  })

  it('record where meters moved toward someone no memory of the scene is about', async () => {
    const judged = await judgeScene(fixture, played(), async () => JSON.stringify({ warmth: 'warmer', bond: 'same' }))
    const ended = await endScene(fixture, judged.state, async () =>
      JSON.stringify({ memories: [{ text: 'Tobin dodged the question.', level: 'normal', about: ['tobin'] }] })
    )
    expect(ended.trace.measures!.witnesses).toEqual(['mara', 'tobin'])
    expect(ended.trace.measures!.disagree.map((d) => d.toward)).toEqual(expect.arrayContaining(['player']))
  })

  it("don't count a move of the smallest step as a disagreement when the scale has a larger one", async () => {
    const scale = [
      { word: 'colder', value: -3 },
      { word: 'a bit colder', value: -1 },
      { word: 'same', value: 0 },
      { word: 'a bit warmer', value: 1 },
      { word: 'warmer', value: 3 }
    ]
    const pack = { ...fixture, ruleset: { ...fixture.ruleset, wordScale: scale } }
    const remembered = async () => JSON.stringify({ memories: [{ text: 'Tobin dodged the question.', level: 'normal', about: ['tobin'] }] })
    const toward = async (word: string) => {
      const judged = await judgeScene(pack, played(), async () => JSON.stringify({ warmth: word, bond: 'same' }))
      return (await endScene(pack, judged.state, remembered)).trace.measures!.disagree.map((d) => d.toward)
    }
    expect(await toward('a bit warmer')).not.toContain('player')
    expect(await toward('warmer')).toContain('player')
  })
})

// Milestone 6.5 revision 3C (memory §3, decided 2026-12-11; findings §3.8): a fixer in a booth at the back remembered
// hearing a story told at the bar, and the player coming to her booth, which never happened (her portrait as an event).
describe('what a witness took in', () => {
  const opened = (): GameState => {
    const state = played()
    state.scene!.opening = [{ kind: 'narration', text: 'Mara is behind the tally desk; Tobin is out in the yard by the gate.' }]
    return state
  }

  it('tells the witness calls where everyone was when the scene opened, if they were there for it', () => {
    expect(transcript(fixture, opened(), 'mara')).toMatch(/^\(How the scene opened\.\)\nMara is behind the tally desk/)
    const late = opened()
    late.scene!.presence['mara'] = [{ joined: 1 }]
    expect(transcript(fixture, late, 'mara')).not.toContain('How the scene opened')
    const empty = opened()
    empty.scene!.turns = []
    expect(transcript(fixture, empty, 'mara')).toBe('')
  })

  it('asks both calls to judge from what the witness could see and hear, never from who they are', () => {
    for (const { system } of [buildMemoryPrompt(fixture, opened(), 'mara'), buildRelationshipPrompt(fixture, opened(), 'mara')]) {
      expect(system).toContain(
        "- What Mara took in: the scene below leaves out words said privately that Mara didn't hear, but is otherwise everything said and done, not what Mara saw and heard."
      )
      expect(system).toContain('never a quiet conversation elsewhere')
      expect(system).toContain('then it is remembered as told, and by whom')
      expect(system).toContain('are not events. A visit, a greeting or a conversation counts only if the scene shows it.')
    }
    expect(buildMemoryPrompt(fixture, opened(), 'mara').system).toContain(
      'Keep apart what happened, what Mara already knew, how Mara felt about it and what Mara made of it'
    )
  })

  it('keeps who told what, and a guess a guess, when memories are merged', () => {
    const state = played()
    const g = { owner: 'mara', subject: { kind: 'player' as const, id: 'player' }, memories: [] }
    expect(buildConsolidationPrompt(fixture, state, g as never).system).toContain(
      'Keep who told Mara what, and keep a guess or a suspicion one.'
    )
  })
})
