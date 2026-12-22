import { describe, expect, it } from 'vitest'
import { EntrySchema, pool, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, buildSceneWriterPrompt, parseReply, type Settlement } from '@engine/scene'
import { outcomeLookup } from '../scene/outcomes'
import {
  BookkeepingSchema,
  createInitialState,
  personalKnowledge,
  SAVE_VERSION,
  SaveFileSchema,
  startScene,
  type Beat,
  type Bookkeeping,
  type GameState
} from '@engine/state'
import { fixture, knowing, withKept } from '@tests/fixture'
import { joinScene, knowledgeProblems } from '@engine/state'
import { turnPlan } from '@tests/scenePlan'
import { applyAudit, auditPassages, failedAudit, readAudit, type Admission, type AuditOutcome } from './audit'
import { dailyUpkeep } from './aftermath'
import { closeScene } from './endScene'

// Milestone 6.6 task 9a: the plan's cases that code decides, played through turns and the scene-end audit on the test
// fixture with the audit's conclusions given. What a model must judge (which line says what) is the bench's (9b); here
// the audit's reading is fixed and the rules that follow from it are checked. Each case names its plan bullet.

const place = fixture.manifest.start.location
const DAY = 24 * 60
const rumor = (id: string, text: string, people: string[]): Entry =>
  EntrySchema.parse({
    id,
    version: 1,
    kind: 'rumor',
    short: text.split(' ').slice(0, 5).join(' '),
    text,
    ties: { places: [place] },
    keywords: [id],
    audience: { people },
    origin: 'authored'
  })
const fact = (id: string, text: string, people: string[], over: Partial<Entry> = {}): Entry =>
  EntrySchema.parse({
    id,
    version: 1,
    kind: 'fact',
    short: text.split(' ').slice(0, 5).join(' '),
    text,
    ties: { places: [place] },
    keywords: [id],
    audience: { people },
    origin: 'authored',
    ...over
  })
const BOARD = 'Dockhands say a cache is hidden under the loose board behind the shed.'
const PUMP = 'Someone says the yard pump was sold to the Tally House.'
const GATE = 'The yard gate closes at the tenth bell.'
const BOLT = 'The bolt on the yard gate is loose and will not hold tonight.'
const JOB = 'Tobin took a night job that went bad: a crate fell and the client walked off without paying.'
const pack: Pack = withKept(
  {
    ...fixture,
    knowledge: [
      ...(fixture.knowledge ?? []),
      rumor('board', BOARD, ['mara']),
      rumor('pump', PUMP, ['mara', 'tobin']),
      fact('gate-hours', GATE, ['mara', 'tobin']),
      fact('bolt', BOLT, [])
    ]
  },
  'tobin',
  [{ id: 'job', text: JOB, short: 'The night job that went bad', topic: 'some old work of his', keywords: ['job'] }]
)
const JOB_ID = 'tobin-job'
const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const yard = (cast = ['mara', 'tobin', 'odo']): GameState => startScene(pack, createInitialState(pack, 1), place, cast, 'late')
const played = (
  state: GameState,
  beats: Beat[],
  records: Partial<Bookkeeping> = {},
  plan: Parameters<typeof turnPlan>[0] = {},
  input = 'Go on.'
) =>
  applyRecords(
    applyTurn(pack, state, {
      id: `t${state.scene!.turns.length + 1}`,
      input,
      beats,
      plan: turnPlan(plan),
      tags: parseReply('', []).tags,
      dice: 1
    }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )
const reload = (state: GameState): GameState =>
  SaveFileSchema.parse(JSON.parse(JSON.stringify({ version: SAVE_VERSION, pack: pack.manifest, savedAt: 'now', state }))).state
const outcome = (over: Partial<AuditOutcome>): AuditOutcome => ({ marks: [], settled: [], problems: [], ...over })
const mark = (entry: string, passage: string, degree: 'said' | 'part' | 'mention' = 'said', words?: string) => ({
  entry,
  passage,
  degree,
  ...(words && { words }),
  from: 'missed' as const
})
const knows = (state: GameState, who: string, id: string, source = 'tobin') => knowing(state, who, id, source, pack)
const holds = (state: GameState, who: string, id: string) => personalKnowledge(pack, state, who).find((k) => k.entry.id === id)
/** Between scenes: the state with no scene in progress. */
const between = (state: GameState): GameState => ({ ...state, scene: null })
const closed = (state: GameState, o: AuditOutcome) => ({ ...state, knowledge: applyAudit(pack, state, o).knowledge })
const admission = (over: Partial<Admission>): Admission => ({
  passage: 't1.1',
  text: 'x',
  short: 'x',
  how: 'shown',
  support: [],
  ties: { people: [], places: [place], groups: [] },
  keywords: [],
  compared: [],
  conflicts: [],
  ...over
})

describe('learning (plan: learning)', () => {
  it('teaches a faithful paraphrase and nothing for a line that says the opposite', () => {
    const state = played(knows(yard(), 'mara', 'gate-hours'), [
      say('mara', 'They shut the yard gate at the tenth bell, every night.'),
      say('mara', 'The gate? Never closes. Stays open all night.')
    ])
    // The audit's reading: the first line says it in other words; the second says its opposite, so no mark.
    const after = closed(state, outcome({ marks: [mark('gate-hours', 't1.1')] }))
    expect(holds(after, 'odo', 'gate-hours')?.account).toMatchObject({ source: 'mara', basis: 'report', degree: 'said' })
    const opposite = closed(state, outcome({ marks: [] }))
    expect(holds(opposite, 'odo', 'gate-hours')).toBeUndefined()
  })

  it('keeps what was learned after the memory of the conversation has faded', () => {
    const state = played(knows(yard(), 'mara', 'gate-hours'), [say('mara', 'They shut the yard gate at the tenth bell.')], {
      said: [{ fact: 'knowledge.gate-hours.1', text: GATE, by: 'mara', words: 'They shut the yard gate at the tenth bell', at: 1 }]
    })
    const audit = {
      sceneId: state.scene!.id,
      at: '',
      calls: [],
      outcome: outcome({ marks: [{ ...mark('gate-hours', 't1.1'), from: 'proposed' as const }] }),
      unconfirmed: []
    }
    let after = closeScene(pack, state, [], [], () => 0, audit).state
    const remembered = after.memories.filter((m) => m.owner === 'odo').length
    expect(remembered).toBeGreaterThan(0)
    for (let day = 1; day <= 120; day++) after = dailyUpkeep(pack, { ...after, time: after.time + DAY })
    // However the memories went, the account is the pool's and stays.
    expect(holds(after, 'odo', 'gate-hours')?.account).toMatchObject({ source: 'mara', degree: 'said' })
  })
})

describe('a false claim (plan: a false claim)', () => {
  it('is never admitted against an established fact, nor against a change made earlier in the same audit', () => {
    const state = played(knows(yard(), 'mara', 'gate-hours'), [
      narrate('A new bell rings: the yard gate now closes at the eighth bell.'),
      say('tobin', 'The gate never closes, you know. Open all night.')
    ])
    const { refused, knowledge } = applyAudit(
      pack,
      state,
      outcome({
        changes: [
          { entry: 'gate-hours', passage: 't1.1', how: 'shown', text: 'The yard gate closes at the eighth bell.', short: 'Gate at eight' }
        ],
        admissions: [
          admission({
            passage: 't1.2',
            how: 'firsthand',
            text: 'The yard gate never closes.',
            short: 'Gate never closes',
            conflicts: ['gate-hours'],
            compared: ['gate-hours']
          })
        ]
      })
    )
    expect(refused).toEqual([expect.stringContaining('contradicts gate-hours')])
    expect(pool(pack.knowledge!, knowledge).current.get('gate-hours')).toMatchObject({ version: 2 })
  })
})

describe('rumors (plan: rumors)', () => {
  const settleBoard = (result: 'confirmed' | 'disproved'): Settlement => ({
    ref: 'knowledge.board.1',
    entry: 'board',
    version: 1,
    text: BOARD,
    result,
    reason: 'Odo pried the board up and found the hollow beneath it.'
  })

  it('settles one at resolution and another in passing, each once, and the director comes first', () => {
    const state = played(
      knows(yard(), 'tobin', 'board', 'mara'),
      [narrate('Under the board there is only dust.'), say('mara', 'So the pump is the Guild’s after all.')],
      {},
      {
        settle: [settleBoard('confirmed')]
      }
    )
    const o = outcome({
      // The audit also reads the board as settled, the other way, and the pump as disproved in passing, twice.
      settled: [
        { entry: 'board', passage: 't1.1', result: 'disproved' },
        { entry: 'pump', passage: 't1.2', result: 'disproved' },
        { entry: 'pump', passage: 't1.2', result: 'disproved' }
      ]
    })
    const after = closed(state, o)
    const view = pool(pack.knowledge!, after.knowledge)
    expect(view.current.get('board')).toMatchObject({ kind: 'fact', version: 2 })
    expect(view.current.get('pump')).toMatchObject({ version: 2 })
    expect(after.knowledge.changes.filter((e) => e.id === 'pump')).toHaveLength(1)
    // Settled again at a later close (a reload delivering it twice), nothing changes.
    expect(closed(after, o).knowledge).toEqual(after.knowledge)
  })

  it('keeps the reason the director settled it out of the writer’s brief and the other speakers’ facts', () => {
    const state = played(
      knows(yard(), 'tobin', 'board', 'mara'),
      [narrate('Odo kneels by the shed.')],
      {},
      { settle: [settleBoard('confirmed')] }
    )
    const writer = buildSceneWriterPrompt(pack, state, turnPlan(), 'And then?')
    expect(`${writer.system}\n${writer.user}`).not.toContain('found the hollow beneath it')
  })

  it('leaves someone who heard it and went before the proof with their report, and tells them nothing of the proof', () => {
    // Mara tells Odo the rumor, leaves, and then the narration shows the board hides nothing.
    let state = played(
      yard(),
      [say('mara', BOARD)],
      { said: [{ fact: 'knowledge.board.1', text: BOARD, by: 'mara', words: 'a cache is hidden under the loose board', at: 1 }] },
      { leaves: ['mara'] }
    )
    state = reload(played(state, [narrate('Odo pries the loose board up: there is nothing under it but dust.')]))
    const after = closed(
      state,
      outcome({
        marks: [{ ...mark('board', 't1.1'), from: 'proposed' as const }],
        settled: [{ entry: 'board', passage: 't2.1', result: 'disproved' }]
      })
    )
    expect(pool(pack.knowledge!, after.knowledge).current.get('board')).toMatchObject({ version: 2, settlement: { result: 'disproved' } })
    // Mara, gone before the proof, can still repeat the rumor as she heard it, and nothing tells her it was disproved.
    expect(holds(after, 'mara', 'board')?.say).toBe(BOARD)
  })
})

describe('an aside and a private observation (plan: an aside)', () => {
  it('teaches what the narration shows one witness only to that witness among the cast, and the player, who reads it', () => {
    const state = played(yard(), [narrate('Only Odo sees it: the bolt on the yard gate hangs loose and will not hold tonight.')], {
      private: [{ at: 1, to: ['odo'], words: '' }]
    })
    const after = closed(state, outcome({ marks: [mark('bolt', 't1.1')] }))
    expect(holds(after, 'odo', 'bolt')?.account).toMatchObject({ basis: 'firsthand' })
    expect(holds(after, 'player', 'bolt')?.account).toMatchObject({ basis: 'firsthand' })
    expect(holds(after, 'mara', 'bolt')).toBeUndefined()
  })

  it('teaches the player’s own private observation to the player alone', () => {
    const state = played(yard(), [narrate('You alone notice it: the bolt on the yard gate is loose and will not hold tonight.')], {
      private: [{ at: 1, to: ['player'], words: '' }]
    })
    const after = closed(state, outcome({ marks: [mark('bolt', 't1.1')] }))
    expect(holds(after, 'player', 'bolt')).toBeDefined()
    expect(holds(after, 'odo', 'bolt')).toBeUndefined()
  })
})

describe('a revised fact (plan: a revised fact)', () => {
  it('leaves a knower who was not there with their last version, and the director resolves by the new one', () => {
    let state = played(yard(), [say('tobin', 'Off home.')], {}, { leaves: ['tobin'] })
    state = played(state, [narrate('A clerk nails up a notice: from tonight the yard gate closes at the eighth bell.')])
    const after = closed(
      state,
      outcome({
        changes: [
          { entry: 'gate-hours', passage: 't2.1', how: 'shown', text: 'The yard gate closes at the eighth bell.', short: 'Gate at eight' }
        ]
      })
    )
    expect(holds(after, 'tobin', 'gate-hours')).toMatchObject({ account: { version: 1 }, say: GATE })
    expect(holds(after, 'mara', 'gate-hours')?.account.version).toBe(2)
    const next = startScene(pack, between(after), place, ['tobin'], 'later')
    expect(outcomeLookup(pack, next, 'When does the gate close?', new Set()).find((x) => x.entry?.id === 'gate-hours')).toMatchObject({
      text: 'The yard gate closes at the eighth bell.'
    })
  })
})

describe('partial communication (plan: partial communication)', () => {
  it('goes from a mention to a part to all of it; a listener gone before the last line keeps the narrower account, once', () => {
    const watcher = knowing(yard(), 'mara', JOB_ID, 'tobin', pack)
    let state = played(watcher, [say('tobin', 'There was a job, once.')])
    state = played(state, [say('tobin', 'One job went bad.')], {}, { leaves: ['odo'] })
    state = reload(played(state, [say('tobin', 'A crate fell on the night job, and the client walked off without paying.')]))
    const o = outcome({
      marks: [mark(JOB_ID, 't1.1', 'mention'), mark(JOB_ID, 't2.1', 'part', 'One job went bad'), mark(JOB_ID, 't3.1')],
      splits: [
        {
          entry: JOB_ID,
          passage: 't2.1',
          part: 'Tobin had a night job that went bad.',
          partTopic: 'an old worry',
          rest: 'On the night job a crate fell and the client walked off without paying.',
          restTopic: 'how it ended'
        }
      ]
    })
    const after = closed(state, o)
    // Odo took in the mention and the part, and left before the whole: the part alone.
    expect(holds(after, 'odo', `${JOB_ID}~1`)).toBeDefined()
    expect(holds(after, 'odo', JOB_ID)).toBeUndefined()
    // The player heard it all: the part and the rest.
    expect(holds(after, 'player', `${JOB_ID}~1`)).toBeDefined()
    expect(holds(after, 'player', JOB_ID)).toBeDefined()
    // Delivered again after a reload, nothing doubles.
    const again = closed(reload(after), o)
    expect(again.knowledge.accounts.length).toBe(after.knowledge.accounts.length)
  })
})

describe('shared history (plan: shared history)', () => {
  it('survives a save and reload, known firsthand to both who were there, and gives a stranger named in passing nothing', () => {
    const state = played(yard(), [say('tobin', 'Mara and I met hauling carts the winter the river froze. Pell sold us the rope.')], {
      history: [
        {
          at: 1,
          by: 'tobin',
          with: ['mara'],
          event: 'Tobin and Mara met hauling carts the winter the river froze.',
          words: 'Mara and I met hauling carts'
        }
      ]
    })
    const after = reload(
      closed(
        state,
        outcome({
          history: [
            {
              passage: 't1.1',
              by: 'tobin',
              participants: ['tobin', 'mara'],
              event: 'Tobin and Mara met hauling carts the winter the river froze.'
            }
          ]
        })
      )
    )
    const met = (who: string) => personalKnowledge(pack, after, who).find((k) => k.entry.text.includes('met hauling carts'))
    expect(met('tobin')?.account.basis).toBe('firsthand')
    expect(met('mara')?.account.basis).toBe('firsthand')
    expect(met('odo')?.account).toMatchObject({ basis: 'report', source: 'tobin' })
    expect(after.knowledge.accounts.some((a) => a.person === 'pell')).toBe(false)
  })
})

describe('secrets (plan: secrets)', () => {
  it('starts whole, splits once into two pieces that survive a reload, each with its keeper and the player’s own view', () => {
    const state = played(yard(), [say('tobin', 'One job went bad, that is all.')])
    const after = reload(
      closed(
        state,
        outcome({
          marks: [mark(JOB_ID, 't1.1', 'part', 'One job went bad')],
          splits: [
            {
              entry: JOB_ID,
              passage: 't1.1',
              part: 'Tobin had a night job that went bad.',
              partTopic: 'an old worry',
              rest: 'On the night job a crate fell and the client walked off without paying.',
              restTopic: 'how it ended'
            }
          ]
        })
      )
    )
    const view = pool(pack.knowledge!, after.knowledge)
    expect(view.current.get(JOB_ID)?.version).toBe(2)
    expect(view.current.get(`${JOB_ID}~1`)).toBeDefined()
    // The player holds the part only; its keeper keeps both.
    expect(holds(after, 'player', `${JOB_ID}~1`)).toBeDefined()
    expect(holds(after, 'player', JOB_ID)).toBeUndefined()
    expect(holds(after, 'tobin', JOB_ID)).toBeDefined()
    expect(holds(after, 'tobin', `${JOB_ID}~1`)).toBeDefined()
  })
})

describe('lifecycle (plan: lifecycle)', () => {
  const NOTICE = 'A notice by the yard gate lists tonight’s carts.'
  const visiting: Pack = {
    ...pack,
    knowledge: [
      ...pack.knowledge!,
      fact('notice', NOTICE, [], { audience: { common: false, people: [], groups: [], present: [place], regulars: [] } })
    ]
  }
  it('lets a visitor who leaves keep a place fact said in their scene, and not one they only had by being there', () => {
    const state = startScene(visiting, createInitialState(visiting, 1), place, ['mara', 'tobin', 'odo'], 'late')
    const told = applyRecords(
      applyTurn(visiting, state, {
        id: 't1',
        input: 'What is that?',
        beats: [say('mara', NOTICE)],
        plan: turnPlan(),
        tags: parseReply('', []).tags,
        dice: 1
      }),
      BookkeepingSchema.parse({ source: 'bookkeeper' })
    )
    const knowledge = applyAudit(visiting, told, outcome({ marks: [mark('notice', 't1.1')] })).knowledge
    const away = startScene(visiting, between({ ...told, knowledge }), 'tally-house', ['odo'], 'later')
    expect(personalKnowledge(visiting, away, 'odo').some((k) => k.entry.id === 'notice')).toBe(true)
    const never = startScene(visiting, between(state), 'tally-house', ['odo'], 'later')
    expect(personalKnowledge(visiting, never, 'odo').some((k) => k.entry.id === 'notice')).toBe(false)
  })

  it('revised twice, keeps only the versions someone holds', () => {
    let state = played(yard(['mara']), [narrate('A notice: the yard gate closes at the ninth bell.')])
    state = closed(
      state,
      outcome({
        changes: [
          { entry: 'gate-hours', passage: 't1.1', how: 'shown', text: 'The yard gate closes at the ninth bell.', short: 'Gate at nine' }
        ]
      })
    )
    state = startScene(pack, between(state), place, ['mara'], 'later')
    state = played(state, [narrate('Another notice: the yard gate closes at the eighth bell.')])
    state = closed(
      state,
      outcome({
        changes: [
          { entry: 'gate-hours', passage: 't1.1', how: 'shown', text: 'The yard gate closes at the eighth bell.', short: 'Gate at eight' }
        ]
      })
    )
    const versions = state.knowledge.changes.filter((e) => e.id === 'gate-hours').map((e) => e.version)
    expect(Math.max(...versions)).toBe(3)
    // Tobin was never there: he keeps the first version, by the pack.
    expect(holds(state, 'tobin', 'gate-hours')?.account.version).toBe(1)
    expect(holds(state, 'mara', 'gate-hours')?.account.version).toBe(3)
  })
})

describe('settled answers (issue 1; design §5.3, §7)', () => {
  const EMPTY = 'Odo pries the loose board up: the hollow beneath it is empty.'
  const SEEN = 'There was nothing under the loose board when Odo pried it up.'
  const CACHE = 'Odo pries the loose board up: a tin box of coins sits in the hollow.'
  const FOUND = 'A tin box of coins was in the hollow under the loose board.'
  const decide = (result: 'confirmed' | 'disproved'): Settlement => ({
    ref: 'knowledge.board.1',
    entry: 'board',
    version: 1,
    text: BOARD,
    result,
    reason: 'The Watch cleared the hollow at dawn, and only the director knows it.'
  })
  /** Mara tells Tobin's rumor... Tobin heard it from Mara before the scene; the director decides it on turn 1. */
  const scene = (beats: Beat[], result: 'confirmed' | 'disproved' = 'disproved', records: Partial<Bookkeeping> = {}) =>
    played(knows(yard(), 'tobin', 'board', 'mara'), beats, records, { settle: [decide(result)] })
  const proof = (result: 'confirmed' | 'disproved', passages: string[], answer: string, short: string) =>
    outcome({ proofs: [{ ref: 'knowledge.board.1', result, passages, answer, short }] })
  const answerOf = (state: GameState, who: string) => holds(state, who, 'board')

  it('teaches the answer, either result, to those who saw the proof, firsthand, and stores it once', () => {
    for (const [result, beat, answer] of [
      ['disproved', EMPTY, SEEN],
      ['confirmed', CACHE, FOUND]
    ] as const) {
      const state = scene([narrate(beat)], result)
      // With a separate narration mark at the proof too: counted once, as the answer.
      const after = closed(state, {
        ...proof(result, ['t1.1'], answer, 'The hollow checked'),
        marks: [mark('board', 't1.1')]
      })
      const settled = pool(pack.knowledge!, after.knowledge).current.get('board')!
      expect(settled.settlement).toMatchObject({ result, answer: { text: answer, short: 'The hollow checked' } })
      for (const who of ['player', 'odo', 'tobin', 'mara'])
        expect(answerOf(after, who)).toMatchObject({
          account: { version: 2, holds: 'answer', meaning: answer, source: 'narration', basis: 'firsthand' },
          say: answer
        })
      expect(knowledgeProblems(pack, after)).toEqual([])
    }
  })

  it('teaches nothing when no narration shows the answer, and leaves the player’s view as it was', () => {
    const state = scene([narrate('Odo heaves at the board; it will not budge.')])
    const before = personalKnowledge(pack, knows(state, 'player', 'board', 'mara'), 'player').find((k) => k.entry.id === 'board')!.say
    const after = closed(knows(state, 'player', 'board', 'mara'), outcome({ proofs: [] }))
    // The world is decided privately; nobody's account changes, not even the player's label.
    expect(pool(pack.knowledge!, after.knowledge).current.get('board')).toMatchObject({ version: 2, settlement: { result: 'disproved' } })
    expect(answerOf(after, 'player')?.say).toBe(before)
    expect(answerOf(after, 'odo')).toBeUndefined()
    expect(answerOf(after, 'tobin')?.account).toMatchObject({ version: 1, source: 'mara' })
  })

  it('teaches a private proof only to who took it in, beside a public beat; gone before it, a witness keeps the report', () => {
    let state = played(
      knows(yard(), 'tobin', 'board', 'mara'),
      [say('tobin', 'I am off.')],
      {},
      { leaves: ['tobin'], settle: [decide('disproved')] }
    )
    state = played(state, [narrate('Mara watches the gate.'), narrate(EMPTY)], { private: [{ at: 2, to: ['odo'], words: '' }] })
    const after = closed(
      state,
      outcome({ proofs: [{ ref: 'knowledge.board.1', result: 'disproved', passages: ['t2.2'], answer: SEEN, short: 'Nothing there' }] })
    )
    expect(answerOf(after, 'odo')?.account.holds).toBe('answer')
    expect(answerOf(after, 'player')?.account.holds).toBe('answer')
    expect(answerOf(after, 'mara')?.account.holds).toBeUndefined()
    expect(answerOf(after, 'tobin')?.account).toMatchObject({ version: 1, source: 'mara' })
  })

  it('needs every passage of a proof: someone who arrived for the second learns nothing', () => {
    let state = played(yard(['mara', 'odo']), [narrate('Odo pries the loose board up.')], {}, { settle: [decide('disproved')] })
    state = played(joinScene(pack, state, 'tobin'), [narrate('The hollow beneath it is empty.')])
    expect(auditPassages(pack, state).find((p) => p.id === 't2.1')?.hearers).toContain('tobin')
    const after = closed(
      state,
      outcome({
        proofs: [{ ref: 'knowledge.board.1', result: 'disproved', passages: ['t1.1', 't2.1'], answer: SEEN, short: 'Nothing there' }]
      })
    )
    expect(answerOf(after, 'odo')?.account.holds).toBe('answer')
    expect(answerOf(after, 'tobin')?.account.holds).toBeUndefined()
  })

  it('grants nothing for proof of another answer, a failed audit, or a proof before the decision; the decision stands', () => {
    const state = scene([narrate(CACHE)])
    const wrong = applyAudit(pack, state, proof('confirmed', ['t1.1'], FOUND, 'A box of coins'))
    expect(wrong.refused).toEqual([expect.stringContaining('another answer')])
    expect(wrong.learned.filter((a) => a.holds === 'answer')).toEqual([])
    const failed = { ...state, knowledge: applyAudit(pack, state, failedAudit(state.scene!.id, 'timeout').outcome).knowledge }
    expect(pool(pack.knowledge!, failed.knowledge).current.get('board')).toMatchObject({ settlement: { result: 'disproved' } })
    expect(answerOf(failed, 'odo')).toBeUndefined()
    // Read from the reply: a proof must be narration from the decision's turn on, and every decision answered.
    const later = played(played(yard(), [narrate(EMPTY)]), [say('mara', 'Well then.')], {}, { settle: [decide('disproved')] })
    expect(
      readAudit(pack, later, JSON.stringify({ marks: [], proof: [{ id: 's1', at: ['t1.1'], answer: SEEN, short: 'Nothing there' }] }))
        .problems
    ).toEqual(["proof s1: t1.1 isn't narration from turn 2 on"])
    expect(readAudit(pack, later, JSON.stringify({ marks: [] })).problems).toEqual(['proof s1: no answer'])
    expect(
      readAudit(
        pack,
        scene([narrate(EMPTY)]),
        JSON.stringify({
          marks: [],
          proof: [
            {
              id: 's1',
              at: ['t1.1'],
              scope: 'claim',
              same_observation_possible: false,
              finding: 'ruled_out',
              answer: 'Not so: ' + BOARD,
              short: 'Not so'
            }
          ]
        })
      ).problems
    ).toEqual(["proof s1: the answer isn't what the narration shows"])
  })

  it('settles in passing with the answer, and a rumor settled before is proved later without a second settlement', () => {
    const state = played(knows(yard(), 'tobin', 'board', 'mara'), [narrate(EMPTY)])
    const once = closed(
      state,
      outcome({ settled: [{ entry: 'board', passage: 't1.1', result: 'disproved', answer: SEEN, short: 'Nothing there' }] })
    )
    expect(answerOf(once, 'odo')?.account).toMatchObject({ holds: 'answer', meaning: SEEN, version: 2 })
    // A later scene: Mara, who wasn't told, sees the empty hollow for herself. The same answer, stored once.
    let again = startScene(pack, between(once), place, ['mara'], 'later')
    again = played(again, [narrate('Mara lifts the loose board: the hollow beneath it is still empty.')])
    const later = closed(
      again,
      outcome({
        proofs: [
          {
            entry: 'board',
            result: 'disproved',
            passages: ['t1.1'],
            answer: 'Mara found the hollow under the board empty.',
            short: 'Empty'
          }
        ]
      })
    )
    expect(later.knowledge.changes.filter((e) => e.id === 'board').map((e) => e.version)).toEqual([2])
    expect(answerOf(later, 'mara')?.account).toMatchObject({ holds: 'answer', meaning: SEEN })
  })

  it('passes on what each speaker holds: the stale report stays stale and attributed, the answer goes as a report of it', () => {
    // Tobin left before the proof (he keeps Mara's report); Odo saw it. Next scene, each tells Wren, who saw nothing.
    let first = played(
      knows(yard(), 'tobin', 'board', 'mara'),
      [say('tobin', 'Night.')],
      {},
      { leaves: ['tobin'], settle: [decide('disproved')] }
    )
    first = played(first, [narrate(EMPTY)])
    const seen = closed(first, proof('disproved', ['t2.1'], SEEN, 'Nothing there'))
    expect(answerOf(seen, 'tobin')?.account).toMatchObject({ version: 1, source: 'mara' })
    let next = played(startScene(pack, between(seen), place, ['tobin', 'odo', 'wren'], 'later'), [say('tobin', BOARD), say('odo', SEEN)])
    next = reload(next)
    const after = closed(next, outcome({ marks: [mark('board', 't1.1'), mark('board', 't1.2')] }))
    // Wren heard Tobin's old story first, then Odo's answer: she holds the answer, as Odo's report.
    expect(answerOf(after, 'wren')?.account).toMatchObject({ version: 2, holds: 'answer', meaning: SEEN, source: 'odo', basis: 'report' })
    // Odo, who saw it, keeps the proof though Tobin repeated the rumor in front of him.
    expect(answerOf(after, 'odo')?.account).toMatchObject({ holds: 'answer', basis: 'firsthand' })
    // Tobin's retelling alone gives the version 1 report, attributed to him, never the world's version 2.
    const onlyTobin = closed(
      played(startScene(pack, between(seen), place, ['tobin', 'wren'], 'later'), [say('tobin', BOARD)]),
      outcome({ marks: [mark('board', 't1.1')] })
    )
    expect(answerOf(onlyTobin, 'wren')?.account).toMatchObject({ version: 1, source: 'tobin', basis: 'report', meaning: BOARD })
    expect(knowledgeProblems(pack, after)).toEqual([])
    expect(knowledgeProblems(pack, onlyTobin)).toEqual([])
  })

  it('survives a reload and a second delivery; a forged answer fails validation', () => {
    const after = reload(closed(scene([narrate(EMPTY)]), proof('disproved', ['t1.1'], SEEN, 'Nothing there')))
    const twice = closed(after, proof('disproved', ['t1.1'], SEEN, 'Nothing there'))
    expect(twice.knowledge).toEqual(after.knowledge)
    expect(knowledgeProblems(pack, after)).toEqual([])
    const forged = {
      ...after,
      knowledge: {
        ...after.knowledge,
        accounts: after.knowledge.accounts.map((a) =>
          a.person === 'odo' && a.entry === 'board' ? { ...a, meaning: 'Not so: ' + BOARD } : a
        )
      }
    }
    expect(knowledgeProblems(pack, forged)).toEqual([expect.stringContaining('Unsupported account')])
  })

  it('keeps the director’s reason out of the whole writer prompt and everyone’s words after the close', () => {
    const state = scene([narrate(EMPTY)])
    const writer = buildSceneWriterPrompt(pack, state, turnPlan(), 'And then?')
    expect(`${writer.system}\n${writer.user}`).not.toContain('cleared the hollow')
    const after = closed(state, proof('disproved', ['t1.1'], SEEN, 'Nothing there'))
    for (const who of ['player', 'odo', 'tobin', 'mara'])
      expect(JSON.stringify(personalKnowledge(pack, after, who).map((k) => k.say))).not.toContain('cleared the hollow')
  })

  it('gives a rumor first heard and disproved here one record, its report to those who heard it and its answer to those who saw', () => {
    const WATCH = 'The night watchman sleeps in the shed.'
    let state = played(yard(), [say('tobin', WATCH)])
    state = played(
      state,
      [narrate('Odo opens the shed: it is empty, the cot cold.')],
      {},
      {
        settle: [{ ref: 'said.1.1', text: WATCH, result: 'disproved', reason: 'The watchman walks the river side.' }]
      }
    )
    const after = closed(
      state,
      outcome({
        admissions: [admission({ passage: 't1.1', how: 'hearsay', text: WATCH, short: 'The watchman sleeps' })],
        proofs: [
          {
            ref: 'said.1.1',
            result: 'disproved',
            passages: ['t2.1'],
            answer: 'The shed was empty and the cot cold.',
            short: 'An empty shed'
          }
        ]
      })
    )
    const record = `${state.scene!.id}-said-1-1`
    expect(after.knowledge.changes.filter((e) => e.text === WATCH).map((e) => e.id)).toEqual([record])
    expect(holds(after, 'odo', record)?.account).toMatchObject({ holds: 'answer', basis: 'firsthand' })
    // Mara heard Tobin say it and saw the shed too: the answer. Nobody else was told only the rumor here, so test one who was.
    const told = closed(
      played(yard(), [say('tobin', WATCH)], {}, { settle: [{ ref: 'said.1.1', text: WATCH, result: 'disproved', reason: 'x' }] }),
      outcome({
        admissions: [admission({ passage: 't1.1', how: 'hearsay', text: WATCH, short: 'The watchman sleeps' })],
        proofs: [{ ref: 'said.1.1', result: 'disproved', passages: [], answer: 'x', short: 'x' }]
      })
    )
    expect(holds(told, 'mara', `${state.scene!.id}-said-1-1`)?.account).toMatchObject({
      version: 1,
      source: 'tobin',
      basis: 'report',
      meaning: WATCH
    })
    expect(told.knowledge.changes.filter((e) => e.text === WATCH)).toHaveLength(1)
    expect(knowledgeProblems(pack, after)).toEqual([])
  })
})
