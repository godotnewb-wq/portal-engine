import { describe, expect, it } from 'vitest'
import { EntrySchema, pool, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, parseReply, type Settlement } from '@engine/scene'
import {
  BookkeepingSchema,
  createInitialState,
  GameStateSchema,
  stateProblems,
  personalKnowledge,
  startScene,
  type Beat,
  type Bookkeeping,
  type GameState
} from '@engine/state'
import { fixture } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import {
  applyAudit,
  AUDIT_CANDIDATES,
  auditCandidates,
  auditKnowledge,
  auditPassages,
  buildAuditPrompt,
  confirmedAsProposed,
  proposedMarks,
  readAudit,
  type AuditOutcome
} from './audit'
import { closeScene } from './endScene'

// The scene-end knowledge audit (knowledge pool design §§5.3, 7; Milestone 6.6 task 6a): the model confirms the
// bookkeeper's heard marks by meaning; code decides who took each passage in, who could say it and who learns it.

const place = fixture.manifest.start.location
const KNOWN = 'Tobin was in the yard after closing.'
const SECRET = 'Tobin let someone into the yard after closing.'
const BOARD = 'Dockhands say a cache is hidden under the loose board behind the shed.'
const rumor: Entry = EntrySchema.parse({
  id: 'loose-board',
  version: 1,
  kind: 'rumor',
  short: 'A cache under the board',
  text: BOARD,
  ties: { places: [place] },
  keywords: ['cache', 'board'],
  audience: { people: ['mara'] },
  origin: 'authored'
})
const pack: Pack = { ...fixture, knowledge: [...(fixture.knowledge ?? []), rumor] }
const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const yard = (): GameState => startScene(pack, createInitialState(pack, 1), place, ['mara', 'tobin', 'odo'], 'close')
const played = (
  state: GameState,
  beats: Beat[],
  records: Partial<Bookkeeping>,
  input = 'What happened last night?',
  settle?: Settlement[]
) =>
  applyRecords(
    applyTurn(pack, state, {
      id: `t${state.scene!.turns.length + 1}`,
      input,
      beats,
      plan: turnPlan(settle ? { settle } : {}),
      tags: parseReply('', []).tags,
      dice: 1
    }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )
const saidKnown = { fact: 'knowledge.after-hours.1', text: KNOWN, by: 'mara', words: 'Tobin was in the yard', at: 1 }
const held = (state: GameState, who: string, entry: string) =>
  personalKnowledge(pack, state, who).find((k) => k.entry.id === entry)?.account
const marks = (...m: AuditOutcome['marks']): AuditOutcome => ({ marks: m, settled: [], problems: [] })

describe('9d · missing answers and question audiences', () => {
  it('requires a verdict on the direct question even without a bookkeeper mark', async () => {
    const state = played(
      yard(),
      [say('mara', 'Yes, that is what they say.')],
      { private: [{ at: 'player', to: ['mara'], words: '' }] },
      'Is there a cache under that board?'
    )
    const replies = ['{}', '{}', JSON.stringify({ missed: [{ entry: rumor.id, at: 't1.1', degree: 'said', context: ['t1.p'] }] })]
    const trace = await auditKnowledge(pack, state, async () => replies.shift()!)
    expect(trace.coverage).toMatchObject({ omitted: ['linked:loose-board'], remaining: [] })
    expect(applyAudit(pack, state, trace.outcome).learned.map((a) => a.person)).toEqual(['player'])
    const bad = readAudit(pack, state, JSON.stringify({ missed: [{ entry: rumor.id, at: 't1.1', degree: 'said', context: ['t2.p'] }] }))
    expect(bad.problems.join(' ')).toContain('invalid question context')
    expect(bad.outcome?.marks).toEqual([])
  })

  it('focuses an empty hearing retry on required answers without accepting an unsolicited mark', async () => {
    const content = {
      ...pack,
      knowledge: [...pack.knowledge!, { ...rumor, id: 'noise', kind: 'fact' as const, audience: { ...rumor.audience, people: [] } }]
    }
    const state = played(yard(), [say('mara', 'I heard about it.')], {}, 'Is there a cache under the board?')
    const replies = [
      '{}',
      '{}',
      JSON.stringify({
        missed: [
          { entry: rumor.id, degree: 'none' },
          { entry: 'noise', degree: 'said', at: 't1.1' }
        ]
      })
    ]
    const purposes: string[] = []
    const trace = await auditKnowledge(content, state, async (_, purpose) => {
      purposes.push(purpose)
      return replies.shift()!
    })
    expect(purposes).toEqual(['knowledge', 'knowledge', 'knowledge-recovery'])
    expect(trace.calls[0]!.prompt.user).toContain('[noise] fact')
    expect(trace.calls[2]!.prompt.user).not.toContain('[noise] fact')
    expect(trace.calls[2]!.prompt.user).toContain('[loose-board] rumor')
    expect(trace.coverage?.remaining).toEqual([])
    expect(trace.outcome.marks).toEqual([])
    expect(trace.outcome.problems.join(' ')).toContain('outside the requested hearing correction')
  })

  it('retains the speaking role’s selected fact through silent bookkeeping but accepts a negative decision', () => {
    const state = applyTurn(pack, yard(), {
      id: 'selected',
      input: 'Well?',
      beats: [say('mara', 'Ask someone else.')],
      plan: turnPlan({
        pools: {
          mara: [{ id: 'knowledge.loose-board.1', text: BOARD, source: 'knowledge', unheard: true }],
          tobin: [{ id: 'knowledge.after-hours.1', text: KNOWN, source: 'knowledge', unheard: true }]
        }
      }),
      tags: parseReply('', []).tags,
      dice: 1
    })
    expect(state.scene!.turns[0]!.reviewFacts).toEqual(['knowledge.loose-board.1'])
    expect(readAudit(pack, state, '{}').problems).toContain('related entry loose-board: no answer in missed')
    const no = readAudit(pack, state, JSON.stringify({ missed: [{ entry: rumor.id, degree: 'none' }] }))
    expect(no.problems).toEqual([])
    expect(applyAudit(pack, state, no.outcome!).learned).toEqual([])
  })
})

describe('what the audit is shown', () => {
  it('retains mandatory comparisons and related entries beyond the optional cap', () => {
    const many = Array.from({ length: AUDIT_CANDIDATES + 2 }, (_, i) => ({ ...rumor, id: 'item-' + i }))
    const linked = { ...rumor, id: 'connected', related: [many[0]!.id] }
    const content = { ...pack, knowledge: [...many, linked, rumor] }
    const proposed = many.map((e, i) => ({ id: 'm' + i, entry: e.id, passage: 't1.1' }))
    const ids = auditCandidates(content, yard(), [], proposed, [rumor.id]).map((e) => e.id)
    expect(ids).toEqual([...many.map((e) => e.id), linked.id, rumor.id])
  })

  it('adds missing comparisons without dropping the last optional candidate', () => {
    const many = Array.from({ length: AUDIT_CANDIDATES }, (_, i) => ({ ...rumor, id: 'item-' + i, keywords: ['dock'] }))
    const content = { ...pack, knowledge: [...many, { ...rumor, keywords: [] }] }
    const passage = { id: 't1.1', turn: 0, text: 'The dock is busy.', speaker: 'mara', hearers: ['player'] }
    const ids = auditCandidates(content, yard(), [passage], [], [rumor.id]).map((e) => e.id)
    expect(ids).toEqual([...many.map((e) => e.id), rumor.id])
  })

  it('keeps a speaker’s local report when the bookkeeper missed a paraphrase and optional entries filled the list', () => {
    const noise = Array.from({ length: AUDIT_CANDIDATES + 2 }, (_, i) => ({
      ...rumor,
      kind: 'fact' as const,
      id: 'item-' + i,
      keywords: ['yard']
    }))
    const content = { ...pack, knowledge: [...noise, rumor] }
    const state = played(yard(), [say('mara', 'In the yard, they hid a stash under that plank.')], {})
    const prompt = buildAuditPrompt(content, state, [], 'hearing')
    expect(prompt.user).toContain('[loose-board] rumor')
    expect(readAudit(content, state, '{}').outcome?.marks).toEqual([])
    const reply = { missed: [{ entry: rumor.id, at: 't1.1', degree: 'said' }] }
    const read = readAudit(content, state, JSON.stringify(reply))
    expect(applyAudit(content, state, read.outcome!).learned).toContainEqual(
      expect.objectContaining({ person: 'player', entry: rumor.id, basis: 'report', source: 'mara' })
    )
  })

  it('checks linked explanations separately and intersects the cited audiences', async () => {
    const content = { ...pack, knowledge: pack.knowledge!.map((e) => (e.id === rumor.id ? { ...e, related: ['after-hours'] } : e)) }
    const state = played(
      yard(),
      [say('mara', KNOWN), say('mara', 'The dockhands say there is a cache.'), say('mara', 'Under the loose board behind the shed.')],
      { said: [saidKnown], private: [{ at: 2, to: ['tobin'], words: '' }] }
    )
    const replies = [{ marks: [{ id: 'm1', degree: 'said' }] }, {}, { missed: [{ entry: rumor.id, degree: 'said', at: ['t1.2', 't1.3'] }] }]
    const trace = await auditKnowledge(content, state, async (p) => {
      if (replies.length === 2) {
        expect(p.user).toContain('[after-hours] t1.1: said')
        expect(p.user).not.toContain('Proposed marks:')
      } else expect(p.user).toContain('Related entries requiring separate answers: loose-board')
      return JSON.stringify(replies.shift())
    })
    expect(trace.calls).toHaveLength(3)
    expect(trace.coverage).toMatchObject({ required: ['m1', 'linked:loose-board'], omitted: ['linked:loose-board'], remaining: [] })
    expect(trace.outcome.marks.map((m) => m.entry)).toEqual(['after-hours', rumor.id])
    const learned = applyAudit(content, state, trace.outcome).learned.filter((a) => a.entry === rumor.id)
    expect(learned.map((a) => a.person).sort()).toEqual(['player', 'tobin'])
    for (const at of [
      ['t1.3', 't1.2'],
      ['t1.2', 't1.2'],
      ['t1.p', 't1.3'],
      ['absent', 't1.3']
    ]) {
      const read = readAudit(content, state, JSON.stringify({ missed: [{ entry: rumor.id, degree: 'said', at }] }))
      expect(read.outcome!.marks).toEqual([])
    }
    const mixed = [
      { marks: [{ id: 'm1', degree: 'said' }] },
      {},
      { missed: [{ entry: rumor.id, at: 't1.3', degree: 'part', words: 'Under the loose board behind the shed.' }] }
    ]
    const corrected = await auditKnowledge(content, state, async (p) => {
      if (mixed.length === 1) {
        expect(p.user).toContain('replace the invalid at list')
        expect(p.user).toContain('cite only t1.3')
      }
      const reply = mixed.shift()
      return JSON.stringify(mixed.length === 2
        ? { ...reply, missed: [{ entry: rumor.id, at: ['t1.3', 't1.3'], degree: 'part', words: 'Under the loose board behind the shed.' }] }
        : reply)
    })
    expect(corrected.coverage?.remaining).toEqual([])
    expect(corrected.outcome.marks.map((m) => m.degree)).toEqual(['said', 'part'])
    const part = (words: string) =>
      readAudit(
        content,
        state,
        JSON.stringify({
          missed: [{ entry: rumor.id, degree: 'part', words, at: ['t1.2', 't1.3'] }]
        })
      ).outcome!
    const fragment = 'Under the loose board behind the shed.'
    const applied = applyAudit(content, state, part(fragment))
    const partial = applied.learned.filter((a) => a.entry === rumor.id)
    expect(partial.map((a) => a.person).sort()).toEqual(['player', 'tobin'])
    expect(partial.every((a) => a.degree === 'part' && a.meaning === fragment)).toBe(true)
    const loaded = GameStateSchema.parse(JSON.parse(JSON.stringify({ ...state, knowledge: applied.knowledge })))
    expect(stateProblems(content, loaded)).toEqual([])
    const report = loaded.knowledge.accounts.find((a) => a.person === 'tobin' && a.entry === rumor.id)!
    expect(report.excerpt).toMatchObject({ passage: 't1.3', words: fragment })
    expect(JSON.stringify(report)).not.toContain(BOARD)
    report.meaning = 'Someone moved the cache.'
    expect(stateProblems(content, loaded)).toContain('Unsupported account: ["loose-board","tobin"]')
    report.meaning = fragment
    report.degree = 'said'
    expect(stateProblems(content, loaded)).toContain('Unsupported account: ["loose-board","tobin"]')
    expect(part('The dockhands say there is a cache.').marks).toEqual([])
    const no = await auditKnowledge(content, state, async () =>
      JSON.stringify({ marks: [{ id: 'm1', degree: 'said' }], missed: [{ entry: rumor.id, degree: 'none' }] })
    )
    expect(no.calls).toHaveLength(2)
    expect(no.outcome.marks.map((m) => m.entry)).toEqual(['after-hours'])
  })

  it("numbers every passage with who took it in, and puts the bookkeeper's marks to it as proposals", () => {
    const state = played(yard(), [say('mara', KNOWN), say('tobin', 'I let someone in.')], {
      said: [saidKnown],
      out: [{ secret: 'tobin.after-closing', by: 'tobin', at: 2, words: 'I let someone in', how: 'confirmed', to: ['mara', 'odo'] }],
      private: [{ at: 1, to: ['player'], words: '' }]
    })
    const passages = auditPassages(pack, state)
    expect(passages.map((p) => [p.id, p.speaker, [...p.hearers].sort()])).toEqual([
      ['t1.p', 'player', ['clerk', 'mara', 'odo', 'player', 'tobin']],
      ['t1.1', 'mara', ['mara', 'player']],
      ['t1.2', 'tobin', ['clerk', 'mara', 'odo', 'player', 'tobin']]
    ])
    expect(proposedMarks(pack, state)).toEqual([
      { id: 'm1', entry: 'after-hours', passage: 't1.1' },
      { id: 'm2', entry: 'after-closing', passage: 't1.2' }
    ])
    const { user } = buildAuditPrompt(pack, state)
    expect(user).toContain('- [m1] t1.1: after-hours')
    expect(user).toContain(`[t1.1] Mara (heard by Kit, Mara): ${KNOWN}`)
    expect(user).toContain(`- [after-hours] fact: ${KNOWN}`)
  })
})

describe("reading the audit's reply", () => {
  const state = () => played(yard(), [say('mara', KNOWN), narrate('Under the board there is only dust.')], { said: [saidKnown] })

  it('takes a degree for each proposed mark, a part only in words from its passage, and a rumor settled by the narration', () => {
    const { outcome, problems } = readAudit(
      pack,
      state(),
      JSON.stringify({
        marks: [{ id: 'm1', degree: 'part', words: 'Tobin was in the yard' }],
        missed: [{ entry: 'loose-board', at: 't1.2', degree: 'mention' }],
        settled: [
          {
            entry: 'loose-board',
            at: 't1.2',
            scope: 'claim',
            same_observation_possible: false,
            finding: 'ruled_out',
            answer: 'Under the board there is only dust.',
            short: 'Only dust'
          }
        ]
      })
    )
    expect(problems).toEqual([])
    expect(outcome!.marks).toEqual([
      { entry: 'after-hours', passage: 't1.1', degree: 'part', words: 'Tobin was in the yard', from: 'proposed' },
      { entry: 'loose-board', passage: 't1.2', degree: 'mention', from: 'missed' }
    ])
    expect(outcome!.settled).toEqual([
      {
        entry: 'loose-board',
        passage: 't1.2',
        result: 'disproved',
        answer: 'Under the board there is only dust.',
        short: 'Under the board there is only dust.'
      }
    ])
  })

  it('says what was wrong: an unanswered mark, words not in the passage, an entry off the list, a settlement not shown', () => {
    const { problems } = readAudit(
      pack,
      state(),
      JSON.stringify({
        marks: [{ id: 'm9', degree: 'said' }],
        missed: [
          { entry: 'nothing', at: 't1.1', degree: 'said' },
          { entry: 'after-hours', at: 't1.2', degree: 'part', words: 'in the cellar' }
        ],
        settled: [{ entry: 'loose-board', at: 't1.1', true: true }]
      })
    )
    expect(problems).toEqual([
      'mark m9: not a proposed mark',
      'mark m1: no answer',
      'missed nothing at t1.1: not on the list',
      `missed after-hours at t1.2: "in the cellar" isn't in the passage`,
      "settled loose-board: t1.1 isn't a narration passage"
    ])
    expect(readAudit(pack, state(), 'I think Mara said it.').problems).toEqual(['the reply was not a JSON object'])
  })
})

describe('the audit call', () => {
  it('makes one correction attempt, told what was wrong, and uses it', async () => {
    const replies = ['nope', '{}', JSON.stringify({ marks: [{ id: 'm1', degree: 'said' }], missed: [], settled: [] })]
    const prompts: string[] = []
    const trace = await auditKnowledge(pack, played(yard(), [say('mara', KNOWN)], { said: [saidKnown] }), async (p) => {
      prompts.push(p.user)
      return replies.shift()!
    })
    expect(prompts).toHaveLength(3)
    expect(prompts[2]).toContain('Your last reply had these problems:\n- the reply was not a JSON object')
    expect(trace.outcome.failed).toBeUndefined()
    expect(trace.outcome.marks).toHaveLength(1)
    expect(trace.calls.map((c) => [c.id, c.role])).toEqual([
      ['close:knowledge', 'knowledge'],
      ['close:knowledge:world', 'knowledge'],
      ['close:knowledge:2', 'knowledge']
    ])
  })

  const decision: Settlement = {
    ref: 'rumor.loose-board',
    entry: 'loose-board',
    version: 1,
    text: BOARD,
    result: 'disproved',
    reason: 'dust'
  }
  const withProof = () =>
    played(yard(), [say('mara', KNOWN), narrate('The hollow is empty.')], { said: [saidKnown] }, 'Lift the board.', [decision])

  it.each(['{}', 'not JSON', '{"marks":[{"id":"m1","degree":"none"}]}'])(
    'keeps the valid mark and the private decision on an incomplete retry %s',
    async (retry) => {
      const state = withProof()
      const replies = ['{"marks":[{"id":"m1","degree":"said"}]}', '{}', retry]
      const trace = await auditKnowledge(pack, state, async () => replies.shift()!)
      expect(trace.calls).toHaveLength(3)
      expect(trace.unconfirmed).toEqual([])
      expect(trace.outcome.marks).toHaveLength(1)
      const result = applyAudit(pack, state, trace.outcome)
      expect(result.learned.some((a) => a.person === 'player' && a.entry === 'after-hours')).toBe(true)
      expect(result.learned.some((a) => a.holds === 'answer')).toBe(false)
    }
  )

  it('distinguishes an omitted mark, an invalid proof and an empty correction', async () => {
    const state = withProof()
    const replies = [
      JSON.stringify({ missed: [{ entry: 'after-hours', at: 't1.1', degree: 'said' }] }),
      JSON.stringify({
        proof: [{ id: 's1', at: ['t1.1'], finding: 'ruled_out' }]
      }),
      '{}'
    ]
    const trace = await auditKnowledge(pack, state, async () => replies.shift()!)
    expect(trace.coverage).toEqual({
      first: 'object',
      world: 'object',
      retry: 'empty object',
      correction: 'output',
      required: ['m1', 's1'],
      omitted: ['m1'],
      open: ['m1', 's1'],
      remaining: ['m1', 's1']
    })
    expect(trace.outcome.marks).toEqual([])
    expect(applyAudit(pack, state, trace.outcome).learned).toEqual([])
  })

  it('keeps a failed call separate from invalid output and counts explicit negatives as recovery', async () => {
    let first = true
    const trace = await auditKnowledge(pack, withProof(), async () => {
      if (first) {
        first = false
        throw new Error('offline')
      }
      return JSON.stringify({ marks: [{ id: 'm1', degree: 'none' }], proof: [{ id: 's1', at: [] }] })
    })
    expect(trace.coverage).toMatchObject({
      first: 'failed',
      correction: 'call failure',
      retry: 'object',
      open: ['m1'],
      remaining: []
    })
    expect(trace.outcome.marks).toEqual([])
    expect(trace.outcome.proofs).toEqual([])
  })

  it('keeps a negative mark closed while correcting proof, including against missed marks', async () => {
    const replies = [
      { marks: [{ id: 'm1', degree: 'none' }] },
      {},
      {
        marks: [{ id: 'm1', degree: 'said' }],
        missed: [{ entry: 'after-hours', at: 't1.1', degree: 'said' }],
        proof: [{ id: 's1', at: [] }]
      }
    ]
    const trace = await auditKnowledge(pack, withProof(), async () => JSON.stringify(replies.shift()))
    expect(trace.calls).toHaveLength(3)
    expect(trace.outcome.marks).toEqual([])
  })

  it('prevents cross-stage answers and preserves the checked delivery when world review fails', async () => {
    const replies = [
      JSON.stringify({ marks: [{ id: 'm1', degree: 'said' }], proof: [{ id: 's1', at: [] }] }),
      'unreadable',
      JSON.stringify({ marks: [{ id: 'm1', degree: 'none' }], missed: [{ entry: 'loose-board', degree: 'said', at: 't1.2' }] })
    ]
    const prompts: string[] = []
    const trace = await auditKnowledge(pack, withProof(), async (prompt) => {
      prompts.push(prompt.system)
      return replies.shift()!
    })
    expect(prompts[0]).not.toContain('"proof"')
    expect(prompts[1]).not.toContain('"marks"')
    expect(prompts[2]).not.toContain('"marks"')
    expect(trace.coverage).toMatchObject({ first: 'object', world: 'unreadable', remaining: ['s1'] })
    expect(trace.outcome.marks.map((m) => m.entry)).toEqual(['after-hours'])
  })

  it('repairs both stages with one correction and ignores out-of-stage proposals', async () => {
    const replies = [
      { proof: [{ id: 's1', at: [] }] },
      { marks: [{ id: 'm1', degree: 'none' }] },
      { marks: [{ id: 'm1', degree: 'said' }], proof: [{ id: 's1', at: [] }] }
    ]
    const trace = await auditKnowledge(pack, withProof(), async () => JSON.stringify(replies.shift()))
    expect(trace.calls).toHaveLength(3)
    expect(trace.coverage).toMatchObject({ omitted: ['m1', 's1'], remaining: [] })
    expect(trace.outcome.marks).toHaveLength(1)
  })

  it('shows a proof example only when the scene has a director decision', () => {
    const empty = buildAuditPrompt(pack, yard())
    expect(empty.system).toContain('"proof": []')
    expect(empty.system).not.toContain('"s1"')
    expect(buildAuditPrompt(pack, withProof()).system).toContain('"id":"s1"')
  })

  it('hides the verdict and reason from the auditor while retaining the complete allegation', () => {
    const user = buildAuditPrompt(pack, withProof()).user
    expect(user).toContain(`[s1] t1: [loose-board] ${BOARD}`)
    expect(user).toContain('Eligible narration IDs: t1.2.')
    expect(user).not.toContain('dust')
    expect(user).not.toContain('settled: false')
    expect(user).not.toContain('loose-board: false')
  })

  it.each([undefined, 'as_claimed'])('requires an independent, matching proof judgment (%s)', (finding) => {
    const state = withProof()
    const reply = {
      marks: [{ id: 'm1', degree: 'said' }],
      proof: [
        {
          id: 's1',
          at: ['t1.2'],
          scope: 'claim',
          same_observation_possible: false,
          finding,
          answer: 'The hollow is empty.',
          short: 'Empty hollow'
        }
      ]
    }
    const read = readAudit(pack, state, JSON.stringify(reply))
    expect(read.problems).toContainEqual(expect.stringContaining('proof s1'))
    expect(read.outcome!.proofs).toEqual([])
    expect(applyAudit(pack, state, read.outcome!).learned.some((a) => a.holds === 'answer')).toBe(false)
  })

  it('never lets an in-passing row bypass an explicit negative or omitted proof', () => {
    for (const proof of [[{ id: 's1', at: [] }], []]) {
      const reply = {
        marks: [{ id: 'm1', degree: 'none' }],
        settled: [
          {
            entry: 'loose-board',
            at: 't1.2',
            scope: 'claim',
            same_observation_possible: false,
            finding: 'ruled_out',
            answer: 'The hollow is empty.',
            short: 'Empty hollow'
          }
        ],
        proof
      }
      const read = readAudit(pack, withProof(), JSON.stringify(reply))
      expect(read.problems).toEqual(proof.length ? [] : ['proof s1: no answer'])
      expect(read.outcome!.proofs).toEqual([])
      expect(read.outcome!.settled).toEqual([])
    }
  })

  it('requires the short form to keep the negation', () => {
    const answer = 'The cache is not under the board.'
    const state = played(yard(), [narrate(answer)], {}, 'Look.', [decision])
    const read = (short: string) =>
      readAudit(
        pack,
        state,
        JSON.stringify({
          proof: [{ id: 's1', at: ['t1.1'], scope: 'claim', same_observation_possible: false, finding: 'ruled_out', answer, short }]
        })
      )
    for (const caption of ['Cache under board', 'Cache not under board']) {
      expect(read(caption).outcome!.proofs).toMatchObject([{ answer, short: answer }])
    }
  })

  it('uses the event label only to find comparisons and repeats newly required targets on the same event', async () => {
    const words = 'I saw it there myself.'
    const event = 'Mara saw the cache.'
    const told = (label: string) => played(yard(), [say('mara', words)], {
      history: [{ at: 1, by: 'mara', with: [], event: label, words }]
    })
    const line = (p: { user: string }) => p.user.split('\n').find((x) => x.startsWith('- [h1]'))
    const prompt = buildAuditPrompt(pack, told(event))
    expect(line(prompt)).toContain('loose-board')
    expect(prompt.user).not.toContain(event)
    const prompts: string[] = []
    const replies = [{}, { history: [{ id: 'h1', keep: true, event, participants: ['mara'] }] },
      { history: [{ id: 'h1', keep: false }] }]
    const trace = await auditKnowledge(pack, told('Mara saw something.'), async (p) => {
      prompts.push(line(p) ?? '')
      return JSON.stringify(replies.shift())
    })
    expect(prompts[1]).not.toContain('loose-board')
    expect(prompts[2]).toContain('loose-board')
    expect(trace.outcome.history).toEqual([])
    expect(trace.coverage?.remaining).toEqual([])
  })

  it('reviews an earlier rumor before making a retelling into firsthand history', async () => {
    const event = 'Mara left a hidden purse behind the shed.'
    const words = 'I left the purse there myself. I also returned a lost purse to the ferryman.'
    const state = played(yard(), [say('mara', words)], { history: [{ at: 1, by: 'mara', with: [], event, words }] })
    // Mara originally heard the rumor. No keyword from its entry appears in her retelling.
    const source = {
      ...state,
      knowledge: {
        ...state.knowledge,
        accounts: [
          { person: 'mara', entry: rumor.id, version: 1, basis: 'report' as const, source: 'odo', degree: 'said' as const, meaning: BOARD }
        ]
      }
    }
    expect(buildAuditPrompt(pack, source).user).toContain('Allowed participant IDs: mara (teller mara).')
    expect(buildAuditPrompt(pack, source).user).toContain('If this retells or answers loose-board, use keep:false.')
    const item = { id: 'h1', keep: true, participants: ['mara'], event }
    const read = async (meaning: string) => {
      const proposal = meaning === 'distinct' ? { ...item, event: 'Mara returned a lost purse to the ferryman.' } : item
      const replies = [
        proposal,
        {
          ...proposal,
          review: [
            { entry: 'two-books', meaning: 'distinct' },
            { entry: rumor.id, meaning }
          ]
        }
      ]
      return auditKnowledge(pack, source, async (p) =>
        p.user.includes('Told events:') ? JSON.stringify({ history: [replies.shift()] }) : '{}'
      )
    }
    const same = await read('duplicate')
    expect(same.coverage).toMatchObject({ required: ['h1'], open: ['h1'], omitted: [], remaining: [] })
    expect(same.outcome.history).toEqual([])
    expect(applyAudit(pack, source, same.outcome).knowledge.changes).toEqual([])
    const distinct = await read('distinct')
    expect(distinct.outcome.history).toHaveLength(1)
  })

  it('does not partially accept history with an unsupported participant', async () => {
    const event = 'Mara repaired a cart.'
    const state = played(yard(), [say('mara', event)], { history: [{ at: 1, by: 'mara', with: [], event, words: event }] })
    const replies = [{}, { history: [{ id: 'h1', keep: true, participants: ['mara', 'odo'], event }] }, {}]
    const trace = await auditKnowledge(pack, state, async () => JSON.stringify(replies.shift()))
    expect(trace.outcome.history).toEqual([])
    expect(trace.coverage?.remaining).toEqual(['h1'])
  })

  it('merges a proof-only correction with the original mark', async () => {
    const state = withProof()
    const replies = [
      { marks: [{ id: 'm1', degree: 'said' }] },
      { proof: [{ id: 's1' }] },
      {
        proof: [
          {
            id: 's1',
            at: ['t1.2'],
            scope: 'claim',
            same_observation_possible: false,
            finding: 'ruled_out',
            answer: 'The hollow is empty.',
            short: 'Empty hollow'
          }
        ]
      }
    ]
    const trace = await auditKnowledge(pack, state, async () => JSON.stringify(replies.shift()))
    expect(trace.calls).toHaveLength(3)
    expect(trace.outcome.marks).toHaveLength(1)
    expect(trace.outcome.proofs).toHaveLength(1)
    expect(trace.outcome.problems).not.toContain('mark m1: no answer')
    expect(applyAudit(pack, state, trace.outcome).learned.some((a) => a.holds === 'answer')).toBe(true)
  })

  it('treats an explicit negative mark and empty proof list as complete', async () => {
    const trace = await auditKnowledge(pack, withProof(), async () =>
      JSON.stringify({ marks: [{ id: 'm1', degree: 'none' }], proof: [{ id: 's1', at: [] }] })
    )
    expect(trace.calls).toHaveLength(2)
    expect(trace.outcome.problems).toEqual([])
    expect(trace.outcome.marks).toEqual([])
  })

  it('fails when neither reply can be read, granting nothing but the director’s settlements', async () => {
    const settle: Settlement = {
      ref: 'rumor.loose-board',
      entry: 'loose-board',
      version: 1,
      text: BOARD,
      result: 'disproved',
      reason: 'dust'
    }
    const state = played(yard(), [say('mara', KNOWN)], { said: [saidKnown] }, 'I lift the board.', [settle])
    const attempts: (string | undefined)[] = []
    const trace = await auditKnowledge(pack, state, async (_, purpose) => {
      attempts.push(purpose)
      return 'still nope'
    })
    expect(attempts).toEqual(['knowledge', 'knowledge', 'knowledge'])
    expect(trace.coverage).toMatchObject({ first: 'unreadable', retry: 'unreadable', remaining: ['m1', 's1'] })
    expect(trace.outcome.failed).toBe('the reply was not a JSON object')
    const { knowledge, learned } = applyAudit(pack, state, trace.outcome)
    expect(learned).toEqual([])
    expect(pool(pack.knowledge!, knowledge).current.get('loose-board')).toMatchObject({ version: 2, settlement: { result: 'disproved' } })
  })
})

describe('applying the audit', () => {
  it('teaches everyone who took the passage in, as a report from the speaker; not the speaker, nor anyone left out', () => {
    const state = played(yard(), [say('mara', KNOWN)], { said: [saidKnown], private: [{ at: 1, to: ['tobin'], words: '' }] })
    const { knowledge, learned } = applyAudit(
      pack,
      state,
      marks({ entry: 'after-hours', passage: 't1.1', degree: 'said', from: 'proposed' })
    )
    expect(learned.map((a) => a.person).sort()).toEqual(['player', 'tobin'])
    const after = { ...state, knowledge }
    expect(held(after, 'player', 'after-hours')).toMatchObject({ meaning: KNOWN, source: 'mara', basis: 'report', degree: 'said' })
    expect(held(after, 'odo', 'after-hours')).toBeUndefined()
  })

  it("turns down a line its speaker couldn't know, unless they heard it earlier in the scene", () => {
    let state = played(yard(), [say('odo', KNOWN)], {})
    expect(applyAudit(pack, state, marks({ entry: 'after-hours', passage: 't1.1', degree: 'said', from: 'missed' })).refused).toEqual([
      "after-hours at t1.1: Odo couldn't know it; a claim"
    ])
    state = played(yard(), [say('mara', KNOWN), say('odo', 'So Tobin was here after closing.')], {})
    const { refused, learned, knowledge } = applyAudit(
      pack,
      state,
      marks(
        { entry: 'after-hours', passage: 't1.2', degree: 'said', from: 'missed' },
        { entry: 'after-hours', passage: 't1.1', degree: 'said', from: 'missed' }
      )
    )
    expect(refused).toEqual([])
    expect(learned.filter((a) => a.source === 'odo').map((a) => a.person)).toEqual(['player', 'mara', 'tobin'])
    expect(held({ ...state, knowledge }, 'player', 'after-hours')).toMatchObject({ source: 'mara', basis: 'report' })
  })

  it('keeps a part as the part said, teaches nothing by a mention, and nothing by part of a secret', () => {
    const state = played(yard(), [say('mara', KNOWN), say('tobin', 'Someone came in after closing, yes.')], {})
    const { knowledge, refused, learned } = applyAudit(
      pack,
      state,
      marks(
        { entry: 'after-hours', passage: 't1.1', degree: 'part', words: 'Tobin was in the yard', from: 'proposed' },
        { entry: 'after-closing', passage: 't1.2', degree: 'part', words: 'Someone came in after closing', from: 'proposed' },
        { entry: 'loose-board', passage: 't1.1', degree: 'mention', from: 'missed' }
      )
    )
    expect(refused).toEqual(["after-closing at t1.2: part of a secret that doesn't stand alone teaches nothing"])
    expect(learned.every((a) => a.entry === 'after-hours' && a.degree === 'part')).toBe(true)
    expect(personalKnowledge(pack, { ...state, knowledge }, 'player').find((k) => k.entry.id === 'after-hours')?.say).toBe(
      'Mara reported: Tobin was in the yard'
    )
  })

  it('teaches a secret said by its keeper to everyone who heard but the keepers; what the narration shows, firsthand', () => {
    const state = played(yard(), [say('tobin', SECRET)], {})
    const { learned } = applyAudit(pack, state, marks({ entry: 'after-closing', passage: 't1.1', degree: 'said', from: 'proposed' }))
    expect(learned.map((a) => a.person).sort()).toEqual(['mara', 'odo', 'player'])
    const shown = played(yard(), [narrate(SECRET)], {})
    expect(
      applyAudit(pack, shown, marks({ entry: 'after-closing', passage: 't1.1', degree: 'said', from: 'proposed' })).learned[0]
    ).toMatchObject({ basis: 'firsthand', source: 'narration' })
  })

  it('settles a rumor the narration showed, teaching the answer to those who saw it; the director’s settlement comes first', () => {
    const state = played(yard(), [say('mara', BOARD), narrate('Under the loose board: a cache, just as the dockhands say.')], {})
    const outcome: AuditOutcome = {
      marks: [
        { entry: 'loose-board', passage: 't1.1', degree: 'said', from: 'missed' },
        { entry: 'loose-board', passage: 't1.2', degree: 'said', from: 'missed' }
      ],
      settled: [{ entry: 'loose-board', passage: 't1.2', result: 'confirmed' }],
      problems: []
    }
    const { knowledge } = applyAudit(pack, state, outcome)
    const after = { ...state, knowledge }
    expect(pool(pack.knowledge!, knowledge).current.get('loose-board')).toMatchObject({
      version: 2,
      kind: 'fact',
      settlement: { result: 'confirmed' }
    })
    expect(held(after, 'odo', 'loose-board')).toMatchObject({ version: 2, basis: 'firsthand' })
    const directed = played(yard(), [narrate('Dust under the board.')], {}, 'I lift it.', [
      { ref: 'rumor.loose-board', entry: 'loose-board', version: 1, text: BOARD, result: 'disproved', reason: 'moved' }
    ])
    const first = applyAudit(pack, directed, {
      marks: [],
      settled: [{ entry: 'loose-board', passage: 't1.1', result: 'confirmed' }],
      problems: []
    })
    expect(pool(pack.knowledge!, first.knowledge).current.get('loose-board')).toMatchObject({ settlement: { result: 'disproved' } })
  })

  it('does not treat tentative fallback matches as confirmed in a preview', () => {
    const state = played(yard(), [say('mara', KNOWN)], { said: [saidKnown], unaudited: true })
    expect(proposedMarks(pack, state)).toHaveLength(1)
    expect(confirmedAsProposed(pack, state).marks).toEqual([])
  })

  it('applies once per scene, however often the close is delivered', () => {
    const state = played(yard(), [say('mara', KNOWN)], { said: [saidKnown] })
    const once = applyAudit(pack, state, confirmedAsProposed(pack, state)).knowledge
    const twice = applyAudit(pack, { ...state, knowledge: once }, confirmedAsProposed(pack, state))
    expect(twice.knowledge).toBe(once)
    expect(twice.learned).toEqual([])
  })

  it('closes the scene with the audit’s trace and what applying it turned down', async () => {
    const state = played(yard(), [say('odo', KNOWN)], { said: [{ ...saidKnown, by: 'odo' }] })
    const audit = await auditKnowledge(pack, state, async () =>
      JSON.stringify({ marks: [{ id: 'm1', degree: 'said' }], missed: [], settled: [] })
    )
    const ended = closeScene(pack, state, [], [], () => 0, audit)
    expect(ended.trace.knowledge?.refused).toEqual(["after-hours at t1.1: Odo couldn't know it; a claim"])
    expect(ended.state.knowledge.accounts).toEqual([])
  })
})
