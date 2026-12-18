import { describe, expect, it } from 'vitest'
import { pool } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, buildSceneDirectorPrompt, gatherScene, parseReply } from '@engine/scene'
import { outcomeLookup } from '../../src/engine/scene/outcomes'
import { BookkeepingSchema, createInitialState, personalKnowledge, startScene, type Beat, type GameState } from '@engine/state'
import { applyAudit, refusalKind, type AuditOutcome } from '@engine/relationships'
import { withKept } from '../fixture'
import { turnPlan } from '../scenePlan'
import { content } from './support'

// Milestone 6.6 task 9a: the plan's cases on the shipped pack that code decides, with the audit's reading given. What
// the director and writer do with them is the bench's (9b).

const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const at = (place: string, cast: string[], pack: Pack = content): GameState =>
  startScene(pack, createInitialState(pack, 1), place, cast, 'late')
const played = (state: GameState, beats: Beat[], input = 'Go on.', pack: Pack = content) =>
  applyRecords(
    applyTurn(pack, state, {
      id: `t${state.scene!.turns.length + 1}`,
      input,
      beats,
      plan: turnPlan(),
      tags: parseReply('', []).tags,
      dice: 1
    }),
    BookkeepingSchema.parse({ source: 'bookkeeper' })
  )
const outcome = (over: Partial<AuditOutcome>): AuditOutcome => ({ marks: [], settled: [], problems: [], ...over })
const between = (state: GameState): GameState => ({ ...state, scene: null })
const holds = (state: GameState, who: string, id: string) => personalKnowledge(content, state, who).find((k) => k.entry.id === id)

describe('the delayed crossing (plan: delayed crossing)', () => {
  const CROSS = 'We cross the lower level at three. Oria says it stays dry until dawn.'

  it('resolves a crossing at three by the midnight tide, conditions whole, whoever is there and whatever they know', () => {
    for (const cast of [['oria-senn'], ['vex']]) {
      const tide = outcomeLookup(content, at('pump-station-nine', cast), CROSS, new Set()).find((x) => x.entry?.id === 'tide')
      expect(tide).toMatchObject({ conditions: expect.stringContaining('including 03:00') })
    }
    // It reaches the director only: no one's facts to draw on carry the conditions.
    const g = gatherScene(content, at('pump-station-nine', ['oria-senn']), CROSS)
    expect(JSON.stringify(g.pools)).not.toContain('including 03:00')
    expect(buildSceneDirectorPrompt(content, at('pump-station-nine', ['oria-senn']), CROSS).user).toContain('including 03:00')
  })

  it('refuses her advice as a contradiction of the tide, not a secret, and teaches no one who was not there', () => {
    const state = played(at('sump-lantern', ['oria-senn', 'vex']), [
      say('oria-senn', 'The lower level stays dry until dawn. Cross at three.')
    ])
    const { refused, knowledge } = applyAudit(
      content,
      state,
      outcome({
        admissions: [
          {
            passage: 't1.1',
            text: 'The lower level of Pump Station Nine stays dry until dawn.',
            short: 'Dry until dawn',
            how: 'firsthand',
            support: ['tide'],
            ties: { people: [], places: ['pump-station-nine'], groups: [] },
            keywords: ['dry', 'dawn'],
            compared: ['tide', 'drain', 'upper'],
            conflicts: ['tide']
          }
        ]
      })
    )
    // A contradiction of the tide, never a secret: the station's name and its "lower level" are what everyone knows.
    expect(refused).toEqual([expect.stringContaining('contradicts tide')])
    expect(knowledge.accounts.some((a) => a.person === 'brask')).toBe(false)
  })
})

describe('the valves (plan: valves, a restricted example)', () => {
  it('gives the director the governing facts with a full brief and nobody present who knows them', () => {
    const tight: Pack = { ...content, ruleset: { ...content.ruleset, scene: { ...content.ruleset.scene, factPool: 1 } } }
    const state = at('pump-station-nine', ['vex'], tight)
    expect(holds(state, 'vex', 'drain')).toBeUndefined()
    const lookup = outcomeLookup(tight, state, 'Can we drain the lower level with the wheel-valves?', new Set())
    expect(lookup.map((x) => x.entry?.id)).toEqual(expect.arrayContaining(['tide', 'drain']))
    expect(lookup.find((x) => x.entry?.id === 'drain')?.text).toContain('only if the seals hold')
  })
})

describe('the revised tithe (plan: revisit the revised tithe through injected lore)', () => {
  it('gives the new landing to those who saw it and the director, and the old one only to those who knew it before', () => {
    let state = played(at('lower-stairs', ['vex']), [
      narrate('The Saints have moved their table: they now collect the tithe at the bottom landing.')
    ])
    state = {
      ...state,
      knowledge: applyAudit(
        content,
        state,
        outcome({
          changes: [
            {
              entry: 'tithe',
              passage: 't1.1',
              how: 'shown',
              text: 'The Drowned Saints collect the tithe from people using the lower stairs at the bottom landing.',
              short: 'The tithe at the bottom'
            }
          ]
        })
      ).knowledge
    }
    expect(pool(content.knowledge!, state.knowledge).current.get('tithe')?.version).toBe(2)
    expect(holds(state, 'vex', 'tithe')?.say).toContain('bottom landing')
    expect(holds(state, 'brask', 'tithe')?.say).toContain('halfway down')
    // At the bar, talk of the tithe brings it to each in the version they hold: Brask's marked out of date for the director.
    const bar = startScene(content, between(state), 'sump-lantern', ['vex', 'brask'], 'later')
    const prompt = buildSceneDirectorPrompt(content, bar, 'Are the Saints still taking the tithe on the stairs?').user
    expect(prompt).toContain('bottom landing')
    expect(prompt).toMatch(/halfway down\.? \(out of date/)
    // Back on the stairs, the director resolves by the new landing.
    const stairs = startScene(content, between(state), 'lower-stairs', ['brask'], 'later')
    expect(outcomeLookup(content, stairs, 'Where do they take the tithe?', new Set()).find((x) => x.entry?.id === 'tithe')?.text).toContain(
      'bottom landing'
    )
  })
})

describe('public place descriptions and secrets (issue 2; design §§8, 10)', () => {
  const station = () => at('pump-station-nine', ['brask', 'vex'])
  const admitAt = (state: GameState, ...admissions: { text: string; short?: string; how?: 'shown' | 'firsthand' }[]) =>
    applyAudit(
      content,
      state,
      outcome({
        admissions: admissions.map((a) => ({
          passage: 't1.1',
          text: a.text,
          short: a.short ?? a.text.split(' ').slice(0, 5).join(' '),
          how: a.how ?? 'shown',
          support: [],
          ties: { people: [], places: ['pump-station-nine'], groups: [] },
          keywords: [],
          compared: [],
          conflicts: []
        }))
      })
    )
  const shown = (text: string, state = station()) => played(state, [narrate(text)])
  const LADDER = 'A new ladder connects the lower level of Pump Station Nine to the roof.'

  it('admits a lasting new fact about the place once, in either wording', () => {
    const state = shown(LADDER)
    const { refused, knowledge } = admitAt(
      state,
      { text: LADDER, short: 'A ladder to the roof' },
      { text: 'Pump Station Nine’s lower level has a new ladder to the roof.', short: 'New ladder to the roof' }
    )
    expect(knowledge.changes.filter((e) => e.origin === 'narration').map((e) => e.text)).toEqual([LADDER])
    expect(refused).toEqual([expect.stringContaining('already in the pool')])
    // Alone, the other wording is admitted too: the station's name doesn't make it the case or the job.
    const other = 'Pump Station Nine’s lower level has a new ladder.'
    expect(admitAt(shown(other), { text: other, short: 'A new ladder below' }).refused).toEqual([])
  })

  it('keeps the case’s contents and what they confer protected, place name or not', () => {
    const CORE = 'The missing control core was inside the sealed case all along.'
    expect(admitAt(shown(CORE), { text: CORE, short: 'The core was in the case' }).refused).toEqual([
      expect.stringContaining('it says a secret')
    ])
    // "Legal" is left once the station's name is set aside, and nothing open about the station says it.
    const LEGAL = 'The contents confer legal ownership of Pump Station Nine.'
    const legal = admitAt(shown(LEGAL), { text: LEGAL, short: 'Legal ownership of the station' })
    expect(legal.refused).toHaveLength(1)
    expect(['secret', 'held']).toContain(refusalKind(legal.refused[0]!))
    expect(legal.knowledge.changes).toEqual([])
    // What one person alone may know (the job, Oria's) is no public context: the sealed case stays the case's.
    const CREW = 'A rival crew searched the lower level of Pump Station Nine for the sealed case.'
    expect(admitAt(shown(CREW), { text: CREW, short: 'A crew searched for the case' }).refused).toEqual([
      expect.stringContaining('it says a secret')
    ])
  })

  it('holds back a new flood that only the secret’s words explain, and counts it', () => {
    const FLOOD = 'The lower level of Pump Station Nine flooded again.'
    const flood = admitAt(shown(FLOOD), { text: FLOOD, short: 'The station flooded again' })
    expect(flood.knowledge.changes).toEqual([])
    expect(flood.refused).toHaveLength(1)
    // Beyond the station's name and its lower level, "flooded" is the secret's word: held back as ambiguous, counted.
    expect(refusalKind(flood.refused[0]!)).toBe('held')
  })

  it('checks the short form, short secrets, split pieces and shared history alike, and leaves unrelated facts alone', () => {
    // The short form gives the secret away while the text doesn't.
    const short = admitAt(shown('Something was moved at Pump Station Nine.'), {
      text: 'Something was moved at Pump Station Nine.',
      short: 'Sealed case holds the control core'
    })
    expect(short.refused).toEqual([expect.stringContaining('it says a secret')])
    // A short secret said again, in full.
    const kept: Pack = withKept(content, 'dunmar', [
      { id: 'gin', text: 'Dunmar waters the gin.', short: 'Watered gin', topic: 'the bar stock', keywords: ['gin'] }
    ])
    const bar = played(
      at('sump-lantern', ['dunmar', 'vex'], kept),
      [narrate('Dunmar waters the gin again, when he thinks no one is looking.')],
      'Go on.',
      kept
    )
    expect(
      applyAudit(
        kept,
        bar,
        outcome({
          admissions: [
            {
              passage: 't1.1',
              text: 'Dunmar waters the gin.',
              short: 'Watered gin',
              how: 'shown',
              support: [],
              ties: { people: ['dunmar'], places: [], groups: [] },
              keywords: [],
              compared: [],
              conflicts: []
            }
          ]
        })
      ).refused
    ).toEqual([expect.stringContaining('it says a secret')])
    // A piece split from the case keeps its protection.
    const piece = station()
    const split: GameState = {
      ...piece,
      knowledge: {
        ...piece.knowledge,
        changes: [
          {
            ...content.knowledge!.find((e) => e.id === 'the-case')!,
            id: 'the-case~1',
            text: 'Someone pays well to retrieve a crate of old rune-keys from the station.',
            short: 'A paid retrieval of rune-keys',
            topic: 'some paid errand'
          }
        ]
      }
    }
    expect(
      admitAt(shown('Someone pays well to retrieve old rune-keys from the station.', split), {
        text: 'Someone pays well to retrieve old rune-keys from the station.'
      }).refused
    ).toEqual([expect.stringContaining('it says a secret')])
    // Shared history: the night of the first flood is Dunmar's secret; the catwalks where two met are not.
    const told = played(station(), [
      say('brask', 'Dunmar and I sealed the gallery door at Pump Station Nine the night the lower level first flooded.')
    ])
    const history = (event: string) =>
      applyAudit(content, told, outcome({ history: [{ passage: 't1.1', by: 'brask', participants: ['brask', 'dunmar'], event }] })).refused
    expect(history('Brask and Dunmar sealed the gallery door at Pump Station Nine the night the lower level first flooded.')).toEqual([
      expect.stringContaining('it says a secret')
    ])
    // Neither a secret nor the catwalks' own fact: the station's name and its public description set aside, they differ.
    expect(history('Brask and Dunmar met on the iron catwalks of Pump Station Nine.')).toEqual([])
    // Something about nothing kept.
    expect(
      admitAt(shown('Ilse sells noodles at the noodle counter.'), { text: 'Ilse sells noodles at the noodle counter.' }).refused
    ).toEqual([])
  })

  it('leaves the revision path as it was: a shown change to a place fact is not a new entry', () => {
    const state = shown('The upper galleries of Pump Station Nine are under water now.')
    const { refused, knowledge } = applyAudit(
      content,
      state,
      outcome({
        changes: [
          {
            entry: 'upper',
            passage: 't1.1',
            how: 'shown',
            text: 'Pump Station Nine’s upper galleries are under water now.',
            short: 'Galleries flooded'
          }
        ]
      })
    )
    expect(refused).toEqual([])
    expect(pool(content.knowledge!, knowledge).current.get('upper')?.version).toBe(2)
  })
})
