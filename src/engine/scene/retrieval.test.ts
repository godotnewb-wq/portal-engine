import { describe, expect, it } from 'vitest'
import type { Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { personalKnowledge, type GameState, type Turn } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { scenePlan } from '@tests/scenePlan'
import { gatherScene } from './gather'
import { recovered, retrieve } from './retrieval'
import { buildSceneDirectorPrompt } from './sceneDirector'

// Milestone 6.6 task 4 (knowledge pool design §9). The yard: Mara, a Guild clerk, and Tobin, a porter, at the Guild Yard
// by the East Gate in the Lower Ward. What each knows comes from the pool, ranked ties first, then words.

const turn = (over: Partial<Turn> = {}): Turn => ({ id: 't1', player: 'Evening.', beats: [], checks: [], speakers: [], ...over })
const withTurns = (state: GameState, ...turns: Turn[]): GameState => ({ ...state, scene: { ...state.scene!, turns } })
const ids = (content: Pack, state: GameState, who: string, input = 'Evening.', brought: string[] = []) =>
  retrieve(content, state, who, input, { brought: new Set(brought) }).map((r) => r.id)
const entry = (over: Partial<Entry> & Pick<Entry, 'id' | 'text'>): Entry => ({
  version: 1,
  kind: 'fact',
  short: over.text,
  ties: { people: [], places: [], groups: [], business: [] },
  keywords: [],
  audience: { common: false, people: [], groups: [], present: [], regulars: [] },
  origin: 'authored',
  ...over
})
const withEntries = (...entries: Entry[]): Pack => ({ ...fixture, knowledge: [...fixture.knowledge!, ...entries] })

describe('ranking what someone knows (§9)', () => {
  it('brings in what is closely tied to the moment, the people here and this place, but not what everyone here knows', () => {
    // Mara's own note about Tobin, tied to him and the yard. The yard's broken cart, which everyone knows, waits until the
    // conversation reaches it (§9, decided 2026-12-18): the director has it for outcomes.
    expect(ids(fixture, yardScene(), 'mara')).toEqual(['knowledge.after-hours.1'])
    expect(ids(fixture, yardScene(), 'tobin')).toEqual([])
    expect(ids(fixture, yardScene(), 'tobin', 'Whose is the broken cart?')).toEqual(['knowledge.cart.1'])
  })

  it('leaves out a wider tie on its own: the region, or a group of someone here', () => {
    // The East Gate's queue (the yard's region) and the Guild's tallies (Mara's group) wait to be asked about.
    const mara = ids(fixture, yardScene(), 'mara')
    expect(mara).not.toContain('knowledge.gate.1')
    expect(mara).not.toContain('knowledge.tallies.1')
    expect(ids(fixture, yardScene(), 'mara', 'Are the tallies honest?')[0]).toBe('knowledge.tallies.1')
  })

  it('puts what the player asks about first, then what is tied, then what only the last turn said', () => {
    const lamps = withTurns(yardScene(), turn({ beats: [{ kind: 'dialogue', speaker: 'tobin', text: 'Lamp Hill keeps its lamps lit.' }] }))
    // The tallies (asked, and Mara's group's) first; the Tally House's clerks (asked, another place) next; then what is
    // tied here; Lamp Hill's lamps, said last turn and tied to nothing here, last.
    expect(ids(fixture, lamps, 'mara', 'Are the tallies honest?')).toEqual([
      'knowledge.tallies.1',
      'knowledge.books.1',
      'knowledge.after-hours.1',
      'knowledge.lamps.1'
    ])
  })

  it('counts a tie to someone here for what few know, or what is the knower’s own, never for common knowledge they share', () => {
    const content = withEntries(
      entry({
        id: 'tobin-boots',
        text: 'Tobin wears his late father’s boots.',
        ties: { people: ['tobin'], places: [], groups: [], business: [] },
        audience: { common: true, people: [], groups: [], present: [], regulars: [] }
      }),
      entry({
        id: 'tobin-oath',
        text: 'Tobin swore never to work the night shift.',
        ties: { people: ['tobin'], places: [], groups: [], business: [] },
        keywords: ['night shift'],
        audience: { common: true, people: ['tobin', 'mara'], groups: [], present: [], regulars: [] }
      })
    )
    expect(ids(content, yardScene(), 'mara')).not.toContain('knowledge.tobin-boots.1')
    // Mara's own knowledge about Tobin, who is here, comes in for her.
    expect(ids(content, yardScene(), 'mara')).toContain('knowledge.tobin-oath.1')
    expect(ids(content, yardScene(), 'tobin')).not.toContain('knowledge.tobin-boots.1')
  })

  it('takes no tie from the knower being here: what is about them alone waits to be asked about (§9, decided 2026-12-18)', () => {
    const content = withEntries(
      entry({
        id: 'tobin-oath',
        text: 'Tobin swore never to work the night shift.',
        ties: { people: ['tobin'], places: [], groups: [], business: [] },
        keywords: ['night shift'],
        audience: { common: false, people: ['tobin'], groups: [], present: [], regulars: [] }
      })
    )
    expect(ids(content, yardScene(), 'tobin')).not.toContain('knowledge.tobin-oath.1')
    expect(ids(content, yardScene(), 'tobin', 'Do you ever work the night shift?')).toContain('knowledge.tobin-oath.1')
  })

  it('brings in what is tied to a thing the conversation just brought up (lore injection)', () => {
    expect(ids(fixture, yardScene(), 'tobin')).not.toContain('knowledge.fee.1')
    const [fee] = retrieve(fixture, yardScene(), 'tobin', 'Evening.', { brought: new Set(['concept.pennies']) }).filter(
      (r) => r.id === 'knowledge.fee.1'
    )
    expect(fee).toMatchObject({ lore: true, rank: 3 })
    // The gathering passes what the conversation brought up.
    expect(gatherScene(fixture, yardScene(), 'Are pennies still stamped?').pools['tobin']!.map((f) => f.id)).toContain('knowledge.fee.1')
  })

  it('never brings in a secret, even to someone who knows it without keeping it', () => {
    expect(ids(fixture, yardScene(), 'mara', 'Is there a second ledger?')).not.toContain('knowledge.two-books.1')
  })
})

describe('out-of-date knowledge', () => {
  // The yard's cart was finally hauled off; nobody here saw it go. Mara still holds what she knew.
  const hauled = (): GameState => {
    const state = yardScene()
    const cart = fixture.knowledge!.find((e) => e.id === 'after-hours')!
    return {
      ...state,
      knowledge: {
        ...state.knowledge,
        changes: [{ ...cart, version: 2, text: 'Tobin left the yard before closing.', audience: { ...cart.audience, people: [] } }],
        accounts: [
          { entry: 'after-hours', version: 1, person: 'mara', degree: 'said', meaning: cart.text, source: 'authored', basis: 'firsthand' }
        ]
      }
    }
  }

  it('is theirs to say, as they hold it, and marked for the director only', () => {
    const [mine] = retrieve(fixture, hauled(), 'mara', 'Evening.').filter((r) => r.entry.id === 'after-hours')
    expect(mine).toMatchObject({ id: 'knowledge.after-hours.1', stale: true, say: 'Tobin was in the yard after closing.' })
    const pool = gatherScene(fixture, hauled(), 'Evening.').pools['mara']!
    expect(pool.find((f) => f.id === 'knowledge.after-hours.1')).toMatchObject({ stale: true })
    expect(buildSceneDirectorPrompt(fixture, hauled(), 'Evening.').user).toContain(
      '- [knowledge.after-hours.1] Tobin was in the yard after closing. (out of date: what they last learned; things have changed since)'
    )
  })
})

describe('a report, attributed', () => {
  it('adds nothing to a pack’s own rumor, whose text says who reports it, and names a reporter, never an id', () => {
    const content = withEntries(
      entry({
        id: 'fog',
        kind: 'rumor',
        text: 'Odo says the fog comes in early.',
        audience: { common: true, people: [], groups: [], present: [], regulars: [] }
      }),
      entry({ id: 'boat', text: 'The night boat is cancelled.' })
    )
    const state = yardScene()
    expect(personalKnowledge(content, state, 'mara').find((k) => k.entry.id === 'fog')!.say).toBe('Odo says the fog comes in early.')
    const told = {
      ...state,
      knowledge: {
        ...state.knowledge,
        accounts: [
          {
            entry: 'boat',
            version: 1,
            person: 'tobin',
            degree: 'said' as const,
            meaning: 'The night boat is cancelled.',
            source: 'mara',
            basis: 'report' as const
          }
        ]
      }
    }
    expect(personalKnowledge(content, told, 'tobin').find((k) => k.entry.id === 'boat')!.say).toBe(
      'Mara reported: The night boat is cancelled.'
    )
  })
})

describe('the one bounded lookup on a miss (§9)', () => {
  // The East Gate's queue isn't in Mara's pool (a wider tie), but Tobin raised it two turns ago.
  const raised = withTurns(
    yardScene(),
    turn({ id: 't1', beats: [{ kind: 'dialogue', speaker: 'tobin', text: 'The carts at the east gate were queuing again.' }] }),
    turn({ id: 't2', player: 'Hm.', beats: [{ kind: 'narration', text: 'Mara writes something down.' }] })
  )

  it('finds what the director drew on when its subject was said on screen and the player asks after it', () => {
    expect(gatherScene(fixture, raised, 'Mara, how long does that take?').pools['mara']!.map((f) => f.id)).not.toContain('knowledge.gate.1')
    expect(recovered(fixture, raised, 'mara', 'knowledge.gate.1', 'Mara, how long does that take?')).toMatchObject({
      id: 'knowledge.gate.1',
      say: 'Carts queue at East Gate from dawn, and the Guild counts every one of them.'
    })
    const { plan, corrections } = scenePlan(fixture, raised, 'Mara, how long does that take?', {
      player_action: { doing: 'asks Mara', uncertain: false },
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'a plain question', wants: 'to answer' }],
      draws_on: [{ who: 'mara', facts: [{ id: 'knowledge.gate.1', for: 'someone asks how long the queue takes' }] }]
    })
    expect(plan.pools['mara']!.map((f) => f.id)).toEqual(['knowledge.gate.1'])
    expect(corrections.join(' | ')).not.toMatch(/knowledge\.gate/)
  })

  it('finds nothing without the subject on screen, on a change of subject, for a secret, or for what they don’t hold', () => {
    expect(recovered(fixture, yardScene(), 'mara', 'knowledge.gate.1', 'Mara, how long does that take?')).toBeUndefined()
    expect(recovered(fixture, raised, 'mara', 'knowledge.gate.1', 'Mara, pour me a cup of tea.')).toBeUndefined()
    expect(recovered(fixture, raised, 'mara', 'knowledge.two-books.1', 'What is in it?')).toBeUndefined()
    expect(recovered(fixture, raised, 'tobin', 'knowledge.after-hours.1', 'What about that?')).toBeUndefined()
  })

  it('finds nothing when something else they know fits the same words as well', () => {
    const content = withEntries(
      entry({
        id: 'gate-toll',
        text: 'Carts at the east gate pay a toll in winter.',
        short: 'Carts at the east gate pay a winter toll.',
        keywords: ['east gate', 'carts'],
        ties: { people: [], places: ['location.lower.east-gate'], groups: [], business: [] },
        audience: { common: true, people: [], groups: [], present: [], regulars: [] }
      })
    )
    expect(recovered(content, raised, 'mara', 'knowledge.gate.1', 'Mara, how long does that take?')).toBeUndefined()
  })
})
