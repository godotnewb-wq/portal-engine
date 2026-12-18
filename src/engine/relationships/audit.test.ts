import { describe, expect, it } from 'vitest'
import { EntrySchema, pool, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, parseReply, type Settlement } from '@engine/scene'
import {
  BookkeepingSchema,
  createInitialState,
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

describe('what the audit is shown', () => {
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
        settled: [{ entry: 'loose-board', at: 't1.2', true: false, answer: 'Under the board there is only dust.', short: 'Only dust' }]
      })
    )
    expect(problems).toEqual([])
    expect(outcome!.marks).toEqual([
      { entry: 'after-hours', passage: 't1.1', degree: 'part', words: 'Tobin was in the yard', from: 'proposed' },
      { entry: 'loose-board', passage: 't1.2', degree: 'mention', from: 'missed' }
    ])
    expect(outcome!.settled).toEqual([
      { entry: 'loose-board', passage: 't1.2', result: 'disproved', answer: 'Under the board there is only dust.', short: 'Only dust' }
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
    const replies = ['nope', JSON.stringify({ marks: [{ id: 'm1', degree: 'said' }], missed: [], settled: [] })]
    const prompts: string[] = []
    const trace = await auditKnowledge(pack, played(yard(), [say('mara', KNOWN)], { said: [saidKnown] }), async (p) => {
      prompts.push(p.user)
      return replies.shift()!
    })
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('Your last reply had these problems:\n- the reply was not a JSON object')
    expect(trace.outcome.failed).toBeUndefined()
    expect(trace.outcome.marks).toHaveLength(1)
    expect(trace.calls.map((c) => [c.id, c.role])).toEqual([
      ['close:knowledge', 'knowledge'],
      ['close:knowledge:2', 'knowledge']
    ])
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
    const trace = await auditKnowledge(pack, state, async () => 'still nope')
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
    const { refused, learned } = applyAudit(
      pack,
      state,
      marks(
        { entry: 'after-hours', passage: 't1.2', degree: 'said', from: 'missed' },
        { entry: 'after-hours', passage: 't1.1', degree: 'said', from: 'missed' }
      )
    )
    expect(refused).toEqual([])
    expect(learned.filter((a) => a.source === 'odo').map((a) => a.person)).toEqual(['player', 'mara', 'tobin'])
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
