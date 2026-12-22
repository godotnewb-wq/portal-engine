import { describe, expect, it } from 'vitest'
import { EntrySchema, pool, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, parseReply } from '@engine/scene'
import {
  BookkeepingSchema,
  createInitialState,
  personalKnowledge,
  secretById,
  secretsOf,
  startScene,
  type Beat,
  type Bookkeeping,
  type GameState
} from '@engine/state'
import { fixture, knowing, withKept } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import { applyAudit, readAudit, type AuditOutcome, type Change, type Split } from './audit'

// Revisions and secret splits at the scene-end knowledge audit (knowledge pool design §§8, 10.2; Milestone 6.6 task 6c):
// a demonstrated change makes a new version only those who saw or heard it learn; part of a secret that stands alone
// splits off, kept by the original's keepers, learned alone by new listeners.

const place = fixture.manifest.start.location
const DEBT = 'Mara owes the Tally House forty crowns, and she pays it down by skimming the gate tolls.'
const GATE = 'The yard gate closes at the tenth bell.'
const gate: Entry = EntrySchema.parse({
  id: 'gate-hours',
  version: 1,
  kind: 'fact',
  short: 'The gate closes at ten',
  text: GATE,
  ties: { places: [place] },
  keywords: ['gate'],
  audience: { people: ['mara', 'odo'] },
  origin: 'authored'
})
const pack: Pack = (() => {
  const p = withKept({ ...fixture, knowledge: [...(fixture.knowledge ?? []), gate] }, 'mara', [
    { id: 'debt', text: DEBT, short: 'Her debt and the tolls', topic: 'something about her money', keywords: ['debt'] }
  ])
  return p
})()
const DEBT_ID = 'mara-debt'
const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const yard = (): GameState => startScene(pack, createInitialState(pack, 1), place, ['mara', 'tobin', 'odo'], 'late')
const played = (state: GameState, beats: Beat[], records: Partial<Bookkeeping> = {}) =>
  applyRecords(
    applyTurn(pack, state, { id: 't1', input: 'Tell me.', beats, plan: turnPlan(), tags: parseReply('', []).tags, dice: 1 }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )
const outcome = (over: Partial<AuditOutcome>): AuditOutcome => ({ marks: [], settled: [], problems: [], ...over })
const holds = (state: GameState, who: string, id: string) => personalKnowledge(pack, state, who).find((k) => k.entry.id === id)
const debtSplit = (over: Partial<Split> = {}): Split => ({
  entry: DEBT_ID,
  passage: 't1.1',
  part: 'Mara owes the Tally House forty crowns.',
  partTopic: 'an old obligation',
  rest: 'Mara pays her debt down by skimming the gate tolls.',
  restTopic: 'how she gets by',
  ...over
})

describe('reading splits and changes', () => {
  it('takes every field of a split, and a change shown or told firsthand', () => {
    const state = played(knowing(yard(), 'tobin', DEBT_ID, 'mara', pack), [
      say('mara', 'The debt: I owe the Tally House forty crowns, and the gate closes soon.')
    ])
    const { outcome: o, problems } = readAudit(
      pack,
      state,
      JSON.stringify({
        marks: [],
        split: [
          {
            entry: DEBT_ID,
            at: 't1.1',
            part: 'Mara owes the Tally House forty crowns.',
            topics_safe: true,
            part_topic: 'an obligation',
            rest: 'x',
            rest_topic: 'y'
          },
          { entry: 'gate-hours', at: 't1.1', part: 'x' }
        ],
        changed: [{ entry: 'gate-hours', at: 't1.1', how: 'rumor', text: 'x' }]
      })
    )
    expect(o!.splits).toHaveLength(1)
    expect(problems).toEqual([
      'split gate-hours: needs part, part_topic, rest and rest_topic',
      `changed gate-hours: "rumor" isn't how it came up`
    ])
  })
})

describe('splitting a secret that came out in part', () => {
  const told = () =>
    played(knowing(yard(), 'tobin', DEBT_ID, 'mara', pack), [say('mara', 'Fine. That debt: I owe the Tally House forty crowns.')])
  const mark = {
    entry: DEBT_ID,
    passage: 't1.1',
    degree: 'part' as const,
    words: 'I owe the Tally House forty crowns',
    from: 'proposed' as const
  }

  it('keeps the remainder under the secret, adds the part kept by the same keepers, and teaches new listeners only the part', () => {
    const state = told()
    const { knowledge, refused } = applyAudit(pack, state, outcome({ marks: [mark], splits: [debtSplit()] }))
    expect(refused).toEqual([])
    const after = { ...state, knowledge }
    const view = pool(pack.knowledge!, knowledge)
    expect(view.current.get(DEBT_ID)).toMatchObject({
      version: 2,
      text: 'Mara pays her debt down by skimming the gate tolls.',
      topic: 'how she gets by'
    })
    expect(view.current.get(`${DEBT_ID}~1`)).toMatchObject({ text: 'Mara owes the Tally House forty crowns.', topic: 'an old obligation' })
    // The keeper keeps both, under her one record.
    const mara = pack.characters.find((c) => c.id === 'mara')!
    expect(secretsOf(pack, after, mara).map((s) => s.id)).toEqual(['two-books', 'debt', 'debt~1'])
    expect(secretById(pack, after, 'mara.debt~1')?.entry.id).toBe(`${DEBT_ID}~1`)
    // What she keeps, piece or remainder, is never hers to repeat as plain knowledge.
    expect(holds(after, 'mara', `${DEBT_ID}~1`)?.say).toBeUndefined()
    // Tobin knew it all: he keeps both pieces. Odo and the player learn only what came out.
    expect(holds(after, 'tobin', DEBT_ID)?.account).toMatchObject({ version: 2 })
    expect(holds(after, 'tobin', `${DEBT_ID}~1`)).toBeDefined()
    expect(holds(after, 'odo', `${DEBT_ID}~1`)?.say).toBe('Mara reported: Mara owes the Tally House forty crowns.')
    expect(holds(after, 'odo', DEBT_ID)).toBeUndefined()
    expect(holds(after, 'player', DEBT_ID)).toBeUndefined()
  })

  it('splits nothing for a part that is all of it, not what was said, with an unsafe topic, or past three pieces', () => {
    const state = told()
    const refusedFor = (s: Split) => applyAudit(pack, state, outcome({ marks: [mark], splits: [s] })).refused
    expect(refusedFor(debtSplit({ part: DEBT }))).toEqual([`split ${DEBT_ID} at t1.1: the part is all of it`])
    expect(refusedFor(debtSplit({ part: 'Mara skims the gate tolls every night.' }))).toEqual([
      `split ${DEBT_ID} at t1.1: the part isn't what the passage said`
    ])
    expect(refusedFor(debtSplit({ partTopic: 'the crowns she owes' }))).toEqual([
      `split ${DEBT_ID} at t1.1: the topic shares "crowns", "owes" with what is kept`
    ])
    // A part with no split stays a part that teaches nothing.
    expect(applyAudit(pack, state, outcome({ marks: [mark] })).refused).toEqual([
      `${DEBT_ID} at t1.1: part of a secret that doesn't stand alone teaches nothing`
    ])
    // Two splits make three pieces: a third is blocked and logged, and the secret stays as it is.
    const once = applyAudit(pack, state, outcome({ marks: [mark], splits: [debtSplit()] })).knowledge
    const twice = played({ ...yard(), knowledge: once }, [say('mara', 'The debt? I pay it down from the tolls.')])
    const second = applyAudit(
      pack,
      { ...twice, scene: { ...twice.scene!, id: 'second' } },
      outcome({
        splits: [
          debtSplit({
            part: 'Mara pays the debt down from the tolls.',
            rest: 'She skims the gate tolls to do it.',
            partTopic: 'her income',
            restTopic: 'a habit of hers'
          })
        ]
      })
    ).knowledge
    expect(pool(pack.knowledge!, second).current.has(`${DEBT_ID}~2`)).toBe(true)
    const third = played({ ...yard(), knowledge: second }, [say('mara', 'I skim the gate tolls, there.')])
    expect(
      applyAudit(
        pack,
        { ...third, scene: { ...third.scene!, id: 'third' } },
        outcome({
          splits: [
            debtSplit({ part: 'Mara skims the gate tolls.', rest: 'She does it at night.', partTopic: 'a habit', restTopic: 'her hours' })
          ]
        })
      ).refused
    ).toEqual([`split ${DEBT_ID} at t1.1: at the limit of 3 pieces; it stays whole`])
  })
})

describe('revising a fact the scene showed changed', () => {
  const change = (over: Partial<Change> = {}): Change => ({
    entry: 'gate-hours',
    passage: 't1.1',
    how: 'shown',
    text: 'The yard gate now closes at the eighth bell.',
    short: 'The gate closes at eight',
    ...over
  })

  it('makes a new version that those who saw it learn, while others keep the version they knew', () => {
    const state = played(yard(), [narrate('A fresh notice on the gate: it now closes at the eighth bell.')])
    state.scene!.departed.push('odo')
    state.scene!.presence['odo'] = [{ joined: 0, left: -1 }]
    const { knowledge, refused } = applyAudit(pack, state, outcome({ changes: [change()] }))
    expect(refused).toEqual([])
    const after = { ...state, knowledge }
    expect(pool(pack.knowledge!, knowledge).current.get('gate-hours')).toMatchObject({
      version: 2,
      text: 'The yard gate now closes at the eighth bell.'
    })
    expect(holds(after, 'mara', 'gate-hours')?.account).toMatchObject({ version: 2, basis: 'firsthand' })
    expect(holds(after, 'player', 'gate-hours')?.account).toMatchObject({ version: 2 })
    // Odo left before it: he still says the gate closes at ten, out of date.
    expect(holds(after, 'odo', 'gate-hours')).toMatchObject({ say: GATE, account: expect.objectContaining({ version: 1 }) })
  })

  it('takes a change told firsthand by someone who knew the fact, never a contrary assertion', () => {
    const state = played(yard(), [
      say('mara', 'They moved it: the gate closes at the eighth bell now.'),
      say('tobin', 'The gate closes at the eighth bell, I heard.')
    ])
    const told = applyAudit(pack, state, outcome({ changes: [change({ how: 'firsthand' })] }))
    expect(told.refused).toEqual([])
    expect(holds({ ...state, knowledge: told.knowledge }, 'tobin', 'gate-hours')?.say).toBe(
      'Mara reported: The yard gate now closes at the eighth bell.'
    )
    expect(applyAudit(pack, state, outcome({ changes: [change({ passage: 't1.2', how: 'firsthand' })] })).refused).toEqual([
      'changed gate-hours at t1.2: a contrary assertion; it stays a claim'
    ])
    expect(applyAudit(pack, state, outcome({ changes: [change({ entry: DEBT_ID })] })).refused).toEqual([
      `changed ${DEBT_ID} at t1.1: only a fact that is no secret is revised`
    ])
    expect(applyAudit(pack, state, outcome({ changes: [change({ how: 'firsthand', text: GATE })] })).refused).toEqual([
      'changed gate-hours at t1.1: nothing changed'
    ])
  })
})
