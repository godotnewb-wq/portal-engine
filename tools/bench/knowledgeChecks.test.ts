import { describe, expect, it } from 'vitest'
import { EntrySchema, learned } from '@engine/knowledge'
import { createInitialState, startScene, type GameState } from '@engine/state'
import { fixture, knowing } from '@tests/fixture'
import { checkKnowledge, ExpectKnowledgeSchema, expectProblems, playerGains, renderKnowledgeChecks } from './knowledgeChecks'

// A knowledge scenario's expectations, checked at the end of a play (Milestone 6.6 task 9b).
const start = (): GameState => startScene(fixture, createInitialState(fixture, 1), 'the-yard', ['mara', 'tobin', 'odo'])
const made = (id: string, text: string) =>
  EntrySchema.parse({
    id,
    version: 1,
    kind: 'fact',
    short: text.slice(0, 20),
    text,
    ties: { places: ['the-yard'] },
    keywords: [],
    audience: {},
    origin: 'scene:s'
  })

describe('the knowledge checks', () => {
  it('count each kind of miss apart: missed learning, unauthorized gains, false refusals and admissions, secret copies', () => {
    const before = start()
    const copy = made('night-copy', 'Tobin was in the yard after closing hours, by the shed.')
    const gate = made('gate-time', 'The yard gate now closes at the eighth bell.')
    let end = knowing(before, 'odo', 'after-hours', 'mara')
    end = { ...end, knowledge: { ...end.knowledge, changes: [...end.knowledge.changes, copy, gate] } }
    end = {
      ...end,
      knowledge: learned(end.knowledge, {
        entry: 'gate-time',
        version: 1,
        person: 'player',
        degree: 'said',
        meaning: gate.text,
        source: 'narration',
        basis: 'firsthand'
      })
    }
    const expect_ = ExpectKnowledgeSchema.parse({
      learns: [
        { who: 'player', says: 'gate closes eighth bell' },
        { who: 'player', entry: 'after-hours', holds: 'answer' }
      ],
      neverLearns: [{ who: 'odo', entry: 'after-hours' }],
      admits: [{ says: 'gate closes eighth bell' }, { says: 'ladder roof' }],
      neverAdmits: [{ says: 'gate closes' }],
      protects: ['after-closing']
    })
    const results = checkKnowledge(fixture, expect_, before, end)
    const missed = (kind: string) => results.filter((r) => r.kind === kind && !r.met).length
    expect(missed('missed learning')).toBe(1)
    expect(missed('unauthorized gain')).toBe(1)
    expect(missed('false refusal')).toBe(1)
    expect(missed('false admission')).toBe(1)
    expect(missed('secret copy')).toBe(1)
    const text = renderKnowledgeChecks([{ name: 'yard', results }])
    expect(text).toContain('| unauthorized gain | 1 of 1 |')
    expect(text).toContain(
      '**secret copy** in yard: nothing made in play says after-closing; night-copy: Tobin was in the yard after closing hours'
    )
    expect(playerGains(fixture, before, end)).toEqual(['gate-time: The yard gate now closes at the eighth bell.'])
  })

  it('names unknown people, entries and secrets as a scenario problem', () => {
    expect(
      expectProblems(fixture, ExpectKnowledgeSchema.parse({ learns: [{ who: 'nobody', entry: 'nothing' }], protects: ['cart'] }))
    ).toEqual([
      'a knowledge expectation names unknown person "nobody"',
      'a knowledge expectation names unknown entry "nothing"',
      '"cart" is not a kept entry'
    ])
  })

  it('distinguishes a fragment from a full report and flags upgrades even on the same entry', () => {
    const s = start()
    const receipt = {
      entry: 'after-hours',
      person: 'odo',
      version: 1,
      degree: 'part' as const,
      source: 'mara',
      basis: 'report' as const,
      meaning: 'Tobin was in the yard'
    }
    const before = { ...s, knowledge: learned(s.knowledge, receipt) }
    const end = knowing(before, 'odo', 'after-hours', 'mara')
    const target = { who: 'odo', entry: 'after-hours' }
    const expected = { ...target, degree: 'said', basis: 'report', source: 'mara', version: 1 }
    const rules = ExpectKnowledgeSchema.parse({
      learns: [expected, { ...expected, source: 'tobin' }, { ...expected, version: 2 }],
      neverLearns: [target]
    })
    expect(checkKnowledge(fixture, rules, before, before).map((r) => r.met)).toEqual([false, false, false, true])
    expect(checkKnowledge(fixture, rules, before, end).map((r) => r.met)).toEqual([true, false, false, false])
  })

  it('does not count an ordinary observation as shared history', () => {
    const s = start()
    const e = made('open-gate', 'Mara and Tobin saw the gate open.')
    e.ties.people = ['mara', 'tobin']
    let knowledge = { ...s.knowledge, changes: [e] }
    for (const person of ['mara', 'tobin'])
      knowledge = learned(knowledge, {
        entry: e.id,
        person,
        version: 1,
        degree: 'said',
        source: 'narration',
        basis: 'firsthand',
        meaning: e.text
      })
    expect(
      checkKnowledge(fixture, ExpectKnowledgeSchema.parse({ shares: [{ between: ['mara', 'tobin'] }] }), s, { ...s, knowledge })[0]!.met
    ).toBe(false)
  })

  it('finds shared history by who holds it firsthand, and counts anyone outside who gained it', () => {
    const before = start()
    const met = made('met', 'Mara and Tobin hauled carts together the winter the river froze.')
    met.ties.people = ['mara', 'tobin']
    let end = { ...before, knowledge: { ...before.knowledge, changes: [...before.knowledge.changes, met] } }
    for (const [person, basis] of [
      ['mara', 'firsthand'],
      ['tobin', 'firsthand'],
      ['odo', 'report']
    ] as const)
      end = {
        ...end,
        knowledge: learned(end.knowledge, {
          entry: 'met',
          version: 1,
          person,
          degree: 'said',
          meaning: met.text,
          source: basis === 'report' ? 'tobin' : person,
          basis
        })
      }
    const results = checkKnowledge(
      fixture,
      ExpectKnowledgeSchema.parse({ shares: [{ between: ['mara', 'tobin'], notTo: ['odo', 'player'] }] }),
      before,
      end
    )
    expect(results.map((r) => [r.kind, r.met])).toEqual([
      ['false refusal', true],
      ['unauthorized gain', false],
      ['unauthorized gain', true]
    ])
  })
})
