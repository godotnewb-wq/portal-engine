import { describe, expect, it } from 'vitest'
import { EntrySchema, pool, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, parseReply } from '@engine/scene'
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
import { applyAudit, auditKnowledge, buildAuditPrompt, readAudit, tieOptions, type Admission, type AuditOutcome } from './audit'

// Admission, conflict coverage and shared history at the scene-end knowledge audit (knowledge pool design §§5.2, 7, 8;
// Milestone 6.6 task 6b). The model proposes what a passage established; code sets the kind and the first knowers.

const place = fixture.manifest.start.location
const entry = (e: object): Entry => EntrySchema.parse({ version: 1, origin: 'authored', keywords: [], audience: {}, ...e })
const PUMP = 'The yard pump floods the cellar whenever the river runs high.'
const pack: Pack = {
  ...fixture,
  knowledge: [
    ...(fixture.knowledge ?? []),
    entry({
      id: 'pump',
      kind: 'fact',
      short: 'The pump floods the cellar',
      text: PUMP,
      ties: { places: [place], people: ['tobin'] },
      keywords: ['pump'],
      audience: { people: ['tobin'] }
    }),
    entry({
      id: 'lock-order',
      kind: 'fact',
      short: 'Tobin can open the strongroom lock',
      text: 'Tobin knows the order of the strongroom lock.',
      ties: { places: [place], people: ['tobin'] },
      keywords: ['lock', 'strongroom'],
      audience: { people: ['tobin'] },
      conditions: 'The actual order has not been authored.'
    })
  ]
}
const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const yard = (): GameState => startScene(pack, createInitialState(pack, 1), place, ['mara', 'tobin', 'odo'], 'night')
const played = (beats: Beat[], records: Partial<Bookkeeping> = {}, input = 'What changed around here?') =>
  applyRecords(
    applyTurn(pack, yard(), { id: 't1', input, beats, plan: turnPlan(), tags: parseReply('', []).tags, dice: 1 }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )
const admission = (over: Partial<Admission> = {}): Admission => ({
  passage: 't1.1',
  text: 'A new barge berth opened beside the yard this month.',
  short: 'A new barge berth',
  how: 'shown',
  support: [],
  ties: { people: [], places: [place], groups: [] },
  keywords: ['barge', 'berth'],
  compared: [],
  conflicts: [],
  ...over
})
const outcome = (over: Partial<AuditOutcome>): AuditOutcome => ({ marks: [], settled: [], problems: [], ...over })
const added = (state: GameState, o: AuditOutcome) => {
  const { knowledge, refused } = applyAudit(pack, state, o)
  return { changes: knowledge.changes, refused, after: { ...state, knowledge } }
}
const holds = (state: GameState, who: string, id: string) => personalKnowledge(pack, state, who).find((k) => k.entry.id === id)

describe('what the audit may tie a new entry to', () => {
  it('lists the people who were there and the player, the places the scene was at, and the groups of those there', () => {
    const ties = tieOptions(pack, yard())
    expect(ties.people).toEqual(['player', 'mara', 'tobin', 'odo'])
    expect(ties.places).toContain(place)
    expect(ties.groups).toContain('guild')
    expect(buildAuditPrompt(pack, yard()).user).toContain('For ties: people player (Kit), mara (Mara)')
  })
})

describe('reading a new entry', () => {
  // The line never names the pump, so the pump's entry isn't among those shown at first.
  const state = () => played([say('tobin', 'Mind the cellar: when the river runs high, it floods.')])
  const reply = (over: object) =>
    JSON.stringify({ marks: [], missed: [], settled: [], new: [{ ...admission({ passage: 't1.1' }), at: 't1.1', ...over }] })

  it('asks for every relevant entry to be compared, and adds one it was never shown to the correction attempt', () => {
    const read = readAudit(
      pack,
      state(),
      reply({ text: 'When the river runs high the pump floods the cellar.', ties: { people: ['tobin'], places: [place] } })
    )
    expect(read.missing).toContain('pump')
    expect(read.problems.join(' | ')).toMatch(/compare it with .*pump.*, added to the list/)
    const shown = readAudit(
      pack,
      state(),
      reply({ text: 'When the river runs high the pump floods the cellar.', ties: { people: ['tobin'], places: [place] } }),
      ['pump']
    )
    expect(shown.problems.join(' | ')).toMatch(/not compared with .*pump/)
    const checked = readAudit(
      pack,
      state(),
      reply({
        text: 'When the river runs high the pump floods the cellar.',
        ties: { people: ['tobin'], places: [place] },
        compared: ['pump', 'lock-order'],
        review: [{ entry: 'after-closing', meaning: 'distinct' }]
      }),
      ['pump', 'lock-order', 'after-closing']
    )
    expect(checked.problems).toEqual([])
  })

  it('drops ties that are not on the lists', () => {
    const read = readAudit(pack, state(), reply({ ties: { people: ['wren'], places: ['the-moon'], groups: [] } }))
    expect(read.problems).toEqual(
      expect.arrayContaining([`new "A new barge berth opened beside the yard": person "wren" isn't on the list; left out`])
    )
    expect(read.outcome!.admissions![0]!.ties).toEqual({ people: [], places: [], groups: [] })
  })

  it('separates missing context from a malformed proposal in the same reply', async () => {
    const proposed = { text: 'When the river runs high the pump floods the cellar.', ties: { people: ['tobin'], places: [place] } }
    const check = (over: object) => auditKnowledge(pack, state(), async () => reply({ ...proposed, ...over }))
    expect((await check({})).coverage?.correction).toBe('unshown')
    expect((await check({ ties: { people: ['wren'], places: [place] } })).coverage?.correction).toBe('both')
  })

  it('repairs comparisons by id without letting the correction change the claim or its source', async () => {
    const text = 'When the river runs high the pump floods the cellar.'
    const proposed = reply({ text, how: 'hearsay', ties: { people: ['tobin'], places: [place] } })
    const row = {
      id: 'a1',
      at: 't2.5',
      text: 'A different claim.',
      how: 'shown',
      compared: ['pump', 'lock-order'],
      review: [{ entry: 'after-closing', meaning: 'distinct' }]
    }
    for (const comparisons of [[row], [{ ...row, id: 'unknown' }], [row, row]]) {
      const replies = ['{}', proposed, JSON.stringify({ comparisons })]
      const trace = await auditKnowledge(pack, state(), async (p) => {
        if (replies.length === 1) expect(p.user).toContain('[a1] t1.1')
        return replies.shift()!
      })
      if (comparisons.length === 1 && comparisons[0]!.id === 'a1') {
        expect(trace.outcome.admissions).toMatchObject([{ passage: 't1.1', text, how: 'hearsay' }])
        expect(trace.outcome.deferred).toEqual([])
      } else {
        expect(trace.outcome.admissions).toEqual([])
        expect(trace.outcome.deferred).toEqual(['t1.1: ' + text])
      }
    }
  })

  it('holds back a new entry still not compared after the correction attempt', async () => {
    const bad = reply({ text: 'When the river runs high the pump floods the cellar.', ties: { people: ['tobin'], places: [place] } })
    const prompts: string[] = []
    const trace = await auditKnowledge(pack, state(), async (p) => (prompts.push(p.user), bad))
    expect(prompts[2]).toContain(`- [pump] fact: ${PUMP}`)
    expect(trace.outcome.admissions).toEqual([])
    expect(trace.outcome.deferred).toEqual(['t1.1: When the river runs high the pump floods the cellar.'])
  })
})

describe('admitting a new entry', () => {
  it('counts only distinct admissions and keeps a concrete lead ahead of overflow without losing an existing mark', () => {
    const lines = [
      'The east wharf now takes barges.',
      'The dock crane was repaired last week.',
      'The tavern on the quay has a new landlord.',
      'A ferry ticket for tomorrow lies under the bench.'
    ]
    const state = played([...lines.map(narrate), say('tobin', PUMP)])
    const proposals = lines.map((text, i) => admission({ text, short: text, passage: 't1.' + (i + 1), keywords: [], followUp: i === 3 }))
    const result = added(
      state,
      outcome({
        admissions: [proposals[0], ...proposals],
        marks: [{ entry: 'pump', passage: 't1.5', degree: 'said', from: 'missed' }]
      })
    )
    expect(result.changes.map((e) => e.text)).toEqual([lines[3], lines[0], lines[1]])
    expect(result.refused.filter((r) => r.includes('over the limit'))).toHaveLength(1)
    expect(holds(result.after, 'player', 'pump')?.account.source).toBe('tobin')
  })

  it('makes what the narration shows a fact, known firsthand by all who saw it, and by no one through its audience', () => {
    const state = played([narrate('A new barge berth has opened beside the yard this month.')])
    const { changes, after } = added(state, outcome({ admissions: [admission()] }))
    expect(changes).toEqual([
      expect.objectContaining({ id: 'night-n1', kind: 'fact', origin: 'narration', audience: expect.objectContaining({ people: [] }) })
    ])
    expect(holds(after, 'odo', 'night-n1')?.account).toMatchObject({ basis: 'firsthand', degree: 'said' })
  })

  it("makes a firsthand account a fact only when the speaker's own knowledge supports it; otherwise a rumor", () => {
    const line = say('tobin', 'The pump? It floods the cellar every spring now, worse than before.')
    const firsthand = admission({
      how: 'firsthand',
      text: 'The yard pump now floods the cellar every spring.',
      ties: { people: ['tobin'], places: [place], groups: [] }
    })
    const fact = added(played([line]), outcome({ admissions: [{ ...firsthand, support: ['pump'] }] }))
    // "Every spring" adds a frequency the previous account never established.
    expect(fact.changes[0]).toMatchObject({ kind: 'rumor' })
    expect(holds(fact.after, 'tobin', 'night-n1')?.account).toMatchObject({ basis: 'report' })
    expect(holds(fact.after, 'mara', 'night-n1')?.say).toBe('Tobin reported: The yard pump now floods the cellar every spring.')
    const odo = added(
      played([say('odo', 'They say the pump floods the cellar every spring now.')]),
      outcome({ admissions: [{ ...firsthand, passage: 't1.1', support: ['pump'] }] })
    )
    expect(odo.changes[0]).toMatchObject({ kind: 'rumor' })
    const hearsay = added(played([line]), outcome({ admissions: [{ ...firsthand, how: 'hearsay' }] }))
    expect(hearsay.changes[0]).toMatchObject({ kind: 'rumor' })
    expect(holds(hearsay.after, 'tobin', 'night-n1')?.account).toMatchObject({ basis: 'report', source: 'hearsay' })
  })

  it('separates an independent observation from speculation in the same speech', () => {
    const words = 'I bet the guild paid for it.'
    const a = admission({ how: 'firsthand', support: ['experience'], review: { distinct: [] } })
    const state = played([say('mara', a.text + ' ' + words)], { theories: [{ by: 'mara', at: 1, words }] })
    const { changes, refused } = added(state, outcome({ admissions: [{ ...a, text: words, short: 'guild paid' }, a] }))
    expect(refused.join(' ')).toContain('guess')
    expect(changes.map((e) => e.text)).toEqual([a.text])
  })

  it("never makes the player's word a fact", () => {
    const state = played([say('mara', 'If you say so.')], {}, 'I own the barge berth beside the yard now.')
    const { changes } = added(state, outcome({ admissions: [admission({ passage: 't1.p', how: 'firsthand', support: ['experience'] })] }))
    expect(changes[0]).toMatchObject({ kind: 'rumor', origin: 'player' })
  })

  it('turns down a contradiction, a repeat, a secret, a claim, talk about something reserved, and anything past the limit', () => {
    const state = played(
      [
        narrate('Lamps burn along the gate.'),
        say('tobin', 'The gate guard sleeps on duty.'),
        say('mara', 'The strongroom lock goes left, right, left.')
      ],
      { leaks: [{ secret: 'tobin.after-closing', by: 'tobin', at: 2, words: 'The gate guard sleeps' }] }
    )
    const { changes, refused } = added(
      state,
      outcome({
        admissions: [
          admission({ conflicts: ['pump'] }),
          admission({ text: PUMP }),
          admission({ text: 'Tobin let someone into the yard after closing last night.' }),
          admission({ passage: 't1.2', text: 'The gate guard sleeps on duty.', how: 'hearsay' }),
          admission({
            passage: 't1.3',
            text: 'The strongroom lock opens left, right, left.',
            how: 'firsthand',
            ties: { people: [], places: [place], groups: [] }
          })
        ]
      })
    )
    expect(changes).toEqual([])
    expect(refused).toEqual([
      'new "A new barge berth opened beside the yard" at t1.1: contradicts pump; it stays the speaker\'s claim',
      'new "The yard pump floods the cellar whenever" at t1.1: already in the pool as pump',
      'new "Tobin let someone into the yard after cl" at t1.1: it says a secret',
      'new "The gate guard sleeps on duty." at t1.2: the line was a claim, a guess or talk around a secret',
      'new "The strongroom lock opens left, right, l" at t1.3: it rests on lock-order, whose details only the director holds'
    ])
    const many = played([narrate('Barges, berths, cranes and a new tavern line the river.')])
    const four = [
      'A barge berth opened by the east wharf.',
      'The dock crane was repaired last week.',
      'A tavern called the Eel opened on the quay.',
      'The ferry now leaves at dawn only.'
    ].map((text) => admission({ text, keywords: [] }))
    const capped = added(many, outcome({ admissions: four }))
    expect(capped.changes).toHaveLength(pack.ruleset.scene.admit)
    expect(capped.refused.at(-1)).toMatch(/over the limit of 3 new entries a scene/)
  })

  it('teaches only those who took a private passage in', () => {
    const state = played([narrate('Kit notices a new barge berth beside the yard.')], { private: [{ at: 1, to: [], words: '' }] })
    const { after } = added(state, outcome({ admissions: [admission()] }))
    expect(holds(after, 'player', 'night-n1')).toBeDefined()
    expect(holds(after, 'mara', 'night-n1')).toBeUndefined()
  })
})

describe('a shared event', () => {
  const told = () =>
    played(
      [say('mara', 'Tobin and I met the night the cellar flooded; he hauled me out.')],
      {
        history: [
          {
            at: 1,
            by: 'mara',
            with: ['tobin'],
            event: 'Tobin pulled Mara out of the flooded cellar.',
            words: 'Tobin and I met the night the cellar flooded'
          }
        ]
      },
      'How did you two meet?'
    )

  it('keeps the event once, known firsthand to each participant, present or not, and as a report to the other listeners', () => {
    const state = told()
    state.scene!.departed.push('tobin')
    const { changes, after } = added(
      state,
      outcome({
        history: [
          {
            passage: 't1.1',
            by: 'mara',
            participants: ['mara', 'tobin'],
            event: 'Tobin pulled Mara out of the cellar the night it flooded.'
          }
        ]
      })
    )
    expect(changes).toEqual([
      expect.objectContaining({ id: 'night-h1', kind: 'fact', ties: expect.objectContaining({ people: ['mara', 'tobin'] }) })
    ])
    expect(holds(after, 'tobin', 'night-h1')?.account).toMatchObject({ basis: 'firsthand' })
    expect(holds(after, 'odo', 'night-h1')?.say).toBe('Mara reported: Tobin pulled Mara out of the cellar the night it flooded.')
  })

  it('requires comparison with the shared event on a later telling even with no keywords', () => {
    const original = told()
    const event = 'Tobin pulled Mara out of the cellar the night it flooded.'
    const { after } = added(original, outcome({ history: [{ passage: 't1.1', by: 'mara', participants: ['mara', 'tobin'], event }] }))
    const next = { ...told(), knowledge: after.knowledge }
    next.scene!.id = 'later'
    const line = buildAuditPrompt(pack, next)
      .user.split('\n')
      .find((line) => line.includes('[h1]'))
    expect(line).toContain('night-h1')
    const changed = { id: 'h1', keep: true, participants: ['mara', 'tobin'], event: 'Mara rescued Tobin during their first meeting.' }
    const read = readAudit(pack, next, JSON.stringify({ history: [changed] }))
    expect(read.problems.join(' ')).toContain('night-h1')
    expect(read.outcome!.history).toEqual([])
    const held = readAudit(pack, next, JSON.stringify({ history: [{ id: 'h1', keep: false }] }))
    expect(added(next, held.outcome!).changes.map((e) => e.text)).toEqual([event])
  })

  it('needs the teller among the participants, and only those the teller named', () => {
    const read = readAudit(
      pack,
      told(),
      JSON.stringify({
        marks: [],
        history: [{ id: 'h1', keep: true, participants: ['tobin', 'odo'], event: 'Tobin pulled Mara out of the cellar.' }]
      })
    )
    expect(read.problems).toEqual(["history h1: odo wasn't named as taking part; left out", 'history h1: the teller must have taken part'])
    expect(read.outcome!.history).toEqual([])
    const kept = readAudit(pack, told(), JSON.stringify({ marks: [], history: [{ id: 'h1', keep: false }] }))
    expect(kept.outcome!.history).toEqual([])
    expect(pool(pack.knowledge!, applyAudit(pack, told(), kept.outcome!).knowledge).current.has('night-h1')).toBe(false)
  })
})
