import { describe, expect, it } from 'vitest'
import type { GameState, Turn } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { gatherScene, readersOf, tellApplies } from './gather'
import { liveRecords, parseScenePlan, RawScenePlanSchema, validateScenePlan, type RawScenePlan } from './scenePlan'

// The `scene` pipeline's plan (Milestone 5 plan, task 1): the director sets the situation and what's at stake and
// plans no lines; the game checks it against what it gathered.

const raw = (over: Record<string, unknown> = {}): RawScenePlan =>
  RawScenePlanSchema.parse({ focus: ['mara'], moments: [{ who: 'mara', lands: 'A fair question.', wants: 'to be accurate' }], ...over })
const check = (input: string, over: Record<string, unknown> = {}, state: GameState = yardScene()) =>
  validateScenePlan(fixture, state, raw(over), gatherScene(fixture, state, input), input)

describe('reading the plan', () => {
  it('takes a focus and moments, leniently, and nothing from a reply without them', () => {
    const p = parseScenePlan(
      '<think>hm</think>{"focus": "mara", "moments": [{"who": "mara", "lands": "x", "wants": "y"}], "pressures": "nonsense", "end_scene": "no"}'
    )!
    expect(p.focus).toEqual(['mara'])
    expect(p.pressures).toEqual([])
    expect(p.end_scene).toBe(false)
    expect(parseScenePlan('{"moves": []}')).toBeNull()
    expect(parseScenePlan('No plan.')).toBeNull()
  })
})

describe('focus and moments', () => {
  it('removes a rejected secret from the moment while keeping its independent clause', () => {
    const result = check('Evening.', {
      moments: [{ who: 'mara', lands: 'a friendly greeting', wants: 'to answer plainly without mentioning the second ledger' }],
      pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books' }]
    })
    expect(result.plan.moments[0]).toMatchObject({ lands: 'a friendly greeting', wants: 'to answer plainly' })
    expect(result.corrections).toContain("removed wording from mara's wants about the dropped secret")
  })

  it('clears a name introduced only by a rejected pressure, including people without cards', () => {
    // Mara's secret, as a version of its entry that names someone with no card.
    const content = {
      ...fixture,
      knowledge: fixture.knowledge!.map((e) => (e.id === 'two-books' ? { ...e, text: 'An old friend named Leto paid the debt.' } : e)),
      characters: fixture.characters.map((c) =>
        c.id === 'mara' ? { ...c, keeping: c.keeping.map(({ role: _r, angle: _a, ...k }) => k) } : c
      )
    }
    const state = yardScene()
    const plan = raw({
      moments: [{ who: 'mara', lands: 'a fair question', wants: 'to answer without bringing up Leto' }],
      pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books' }]
    })
    const result = validateScenePlan(content, state, plan, gatherScene(content, state, 'Evening.'), 'Evening.')
    expect(result.plan.moments[0]?.wants).toBe('to answer')
  })

  it('keeps people present, at most three, and takes the focus from the moments when none is given', () => {
    expect(check('Evening.', { focus: ['mara', 'ghost', 'mara'] })).toMatchObject({
      plan: { focus: ['mara'] },
      corrections: ['dropped "ghost" from focus: not present']
    })
    expect(check('Evening.', { focus: [], moments: [{ who: 'tobin', lands: 'a', wants: 'b' }] }).plan.focus).toEqual(['tobin'])
  })

  it('needs a moment for everyone in focus, and none for anyone else; without one, a person is here but out of focus', () => {
    const { plan, corrections } = check('Evening.', {
      focus: ['mara', 'tobin'],
      moments: [
        { who: 'mara', lands: 'a', wants: 'b' },
        { who: 'kit', lands: 'c', wants: 'd' }
      ]
    })
    expect(plan.moments.map((m) => m.who)).toEqual(['mara'])
    expect(plan.focus).toEqual(['mara'])
    expect(corrections).toEqual(['dropped the moment for "kit": not in focus', 'tobin is in focus with no moment: here, out of focus'])
  })

  it('checks and eases a feeling as the situation plan does, and keeps the lines to a situation in words', () => {
    const { plan, corrections } = check('Evening.', {
      moments: [
        {
          who: 'mara',
          feels: { shade: 'nonsense', intensity: 3 },
          lands: 'She says "go away" and means it.',
          wants: Array(40).fill('word').join(' ')
        }
      ]
    })
    expect(plan.moments[0]!.feels).toBeUndefined()
    expect(plan.moments[0]!.wants.split(' ')).toHaveLength(30)
    expect(corrections).toEqual([
      expect.stringMatching(/^mara's feeling: .*; their feeling from before carries$/),
      "mara's moment quotes dialogue",
      'what mara wants was 40 words; cut to 30'
    ])
  })
})

describe('pressures', () => {
  it('take a secret only when something just said touches it, with the game’s trigger', () => {
    const touched = check('Is there a second ledger?', {
      pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'ledger' }]
    })
    expect(touched.plan.pressures).toEqual([
      {
        who: 'mara',
        kind: 'secret',
        ref: 'mara.two-books',
        text: expect.any(String),
        how: 'keyword',
        touched: 'second ledger',
        approach: 'deflect'
      }
    ])
    expect(touched.corrections).toEqual([])
    expect(check('Cold tonight.', { pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books' }] })).toMatchObject({
      plan: { pressures: [] },
      corrections: ['dropped mara\'s secret "mara.two-books": nothing just said touches it']
    })
    // A quote the director made up doesn't stand in for what touched it.
    expect(
      check('Is there a second ledger?', { pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'the books' }] })
        .corrections
    ).toEqual(['mara\'s secret: "the books" isn\'t in what was just said; "second ledger" touched it'])
  })

  it('take a tie in play, by id or name', () => {
    expect(check('Evening.', { pressures: [{ who: 'mara', kind: 'tie', with: 'Tobin' }] }).plan.pressures).toEqual([
      { who: 'mara', kind: 'tie', ref: 'tobin', text: 'rival; has known him since the guild took him on', how: 'present' }
    ])
    expect(check('Evening.', { pressures: [{ who: 'mara', kind: 'tie', with: 'player' }] }).corrections).toEqual([
      'dropped mara\'s tie to "player": not in play'
    ])
  })

  // Milestone 6.5 task 3: aims were removed, so a goal is no kind of pressure.
  it('take no aim', () => {
    expect(check('Evening.', { pressures: [{ who: 'mara', kind: 'goal' }] }).corrections).toEqual([
      'dropped mara\'s pressure: no kind "goal"'
    ])
  })

  it('are at most one each, for people in focus, of a known kind', () => {
    const { plan, corrections } = check('Is there a second ledger?', {
      pressures: [
        { who: 'mara', kind: 'tie', with: 'tobin' },
        { who: 'mara', kind: 'secret', secret: 'mara.two-books' },
        { who: 'tobin', kind: 'tie', with: 'player' },
        { who: 'mara', kind: 'mood' }
      ]
    })
    expect(plan.pressures.map((p) => p.kind)).toEqual(['tie'])
    expect(corrections).toEqual([
      'dropped a second pressure for mara: at most one',
      'dropped a pressure for "tobin": not in focus',
      'dropped a second pressure for mara: at most one'
    ])
    expect(liveRecords(plan)).toEqual([{ who: 'mara', kind: 'tie', ref: 'tobin' }])
  })
})

describe('facts drawn on', () => {
  it('come only from the character’s pool', () => {
    const { plan, corrections } = check('Who was in the yard after closing?', {
      draws_on: [{ who: 'mara', facts: ['[knowledge.after-hours.1]', 'knowledge.after-hours.1', 'tobin.after-closing'] }]
    })
    expect(plan.pools['mara']!.map((f) => f.id)).toEqual(['knowledge.after-hours.1'])
    expect(corrections).toEqual(['mara can\'t draw on "tobin.after-closing": not in their pool'])
  })
})

describe('checks, walk-ons and departures', () => {
  it('are checked as in the situation plan: a player check only for an uncertain attempt', () => {
    const plain = check('Evening.', { checks: [{ id: 'c1', who: 'player', skill: 'notice', difficulty: 'routine', stakes: 'x' }] })
    expect(plain).toMatchObject({
      plan: { checks: [] },
      corrections: ['dropped the player check: the player action is not an uncertain attempt']
    })
    const trying = check('I climb the crates.', {
      player_action: { doing: 'climbs the crates', uncertain: true },
      checks: [{ id: 'c1', who: 'player', skill: 'notice', difficulty: 'routine', stakes: 'x' }],
      leaves: ['tobin', 'ghost']
    })
    expect(trying.plan.checks.map((c) => c.id)).toEqual(['c1'])
    expect(trying.plan.leaves).toEqual(['tobin'])
    expect(trying.corrections).toEqual(['ignored departure of "ghost": not present'])
  })

  // Anyone outside the party may walk out for any reason that fits; a party member leaving waits for Milestone 7.
  it('never sends out a party member, and someone going along who walks out stops going along', () => {
    const party = check('Get out.', { leaves: ['mara', 'tobin'] })
    expect(party.plan.leaves).toEqual(['tobin'])
    expect(party.corrections).toEqual(['ignored departure of "mara": in the player\'s party'])

    const going = yardScene()
    going.party = []
    going.accompanying = [{ id: 'tobin', reason: 'to show the way', since: 0 }]
    expect(check('Get out.', { leaves: ['tobin'] }, going).plan).toMatchObject({
      leaves: ['tobin'],
      unaccompany: [{ who: 'tobin', reason: '' }]
    })
    const both = check('Get out.', { leaves: ['tobin'], end_accompanying: [{ who: 'tobin', reason: 'furious' }] }, going)
    expect(both.plan.unaccompany).toEqual([{ who: 'tobin', reason: 'furious' }])
  })
})

// Milestone 5 plan, task 2: seeing through someone takes a roll, and the game says who could.
describe('reading a live secret', () => {
  // Tobin has known Mara for years in this copy of the yard, so he could see through her.
  const knowing = (): GameState => {
    const state = yardScene()
    state.relations = [
      ...state.relations,
      { from: 'tobin', to: 'mara', tags: [], note: 'has worked under her a year', meters: { warmth: 0, bond: 0 } }
    ]
    return state
  }
  const ledger = (over: Record<string, unknown> = {}) => {
    const state = knowing()
    return validateScenePlan(
      fixture,
      state,
      raw({ pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', approach: 'lie' }], ...over }),
      gatherScene(fixture, state, 'Is there a second ledger?'),
      'Is there a second ledger?'
    )
  }

  it('names who knows the holder, with their reading bonus', () => {
    expect(readersOf(fixture, knowing(), 'mara')).toEqual([
      { who: 'tobin', bonus: expect.any(Number), knows: 'has worked under her a year' }
    ])
    expect(readersOf(fixture, yardScene(), 'mara')).toEqual([])
  })

  // Since 2026-11-27 (user; the closing run: a companion read in 1 of 6 deception plays) the game adds the missed read.
  it('adds the read when a live secret is played with someone to see through it and no one reads', () => {
    const out = ledger()
    expect(out).toMatchObject({
      plan: { pressures: [{ approach: 'lie' }] },
      corrections: ['added a read: mara plays mara.two-books live, and tobin could see through it']
    })
    expect(out.plan.checks).toEqual([
      expect.objectContaining({ id: 'tobin-reads-mara', who: 'tobin', target: 'mara', stakes: 'Tobin notices Mara dodging the question.' })
    ])
  })

  it('only notes the missed read when the turn already has as many checks as it may', () => {
    const full = ledger({
      player_action: { doing: 'slips past the gate twice', uncertain: true },
      checks: [1, 2].map((n) => ({ id: `sneak-${n}`, who: 'player', skill: 'sneak', difficulty: 'tough', stakes: 'past the gate' }))
    })
    expect(full.plan.checks).toHaveLength(2)
    expect(full.corrections).toContain('mara plays mara.two-books live with tobin here to see through it, and no one reads them')
    expect(full.plan.checks.some((c) => c.target === 'mara')).toBe(false)
  })

  it('is satisfied by a read on the holder, and reads an unknown approach as deflect', () => {
    const read = ledger({ checks: [{ id: 'read-mara', who: 'tobin', skill: 'notice', target: 'mara', stakes: 'he sees the lie' }] })
    expect(read.plan.checks.map((c) => c.who)).toEqual(['tobin'])
    expect(read.corrections).toEqual([])
    expect(ledger({ pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', approach: 'stonewall' }] }).corrections[0]).toBe(
      'mara\'s secret: no approach "stonewall"; deflect'
    )
  })
})

// Milestone 6.5 revision, phase 2 (findings §3.7; director writer §4): asked "What is in it?" just after a fixer named
// the sealed case, the director read her secret about the case, and the game dropped it for want of a keyword. The
// director's reading stands when the conversation supports it; a pronoun alone supports nothing.
describe('a reference back to what a secret is about', () => {
  const turn = (text: string, speaker = 'mara'): Turn => ({
    id: 't1',
    player: 'Who keeps the accounts here?',
    beats: [{ kind: 'dialogue', speaker, text }],
    checks: [],
    speakers: [speaker]
  })
  const after = (text: string, speaker = 'mara'): GameState => ({
    ...yardScene(),
    scene: { ...yardScene().scene!, turns: [turn(text, speaker)] }
  })
  const books = (touched = 'the books') => ({ pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched }] })
  const DROPPED = 'dropped mara\'s secret "mara.two-books": nothing just said touches it'

  it('keeps the director’s reading when the holder just named the thing and the player asks after it', () => {
    const state = after('I keep the books for the whole yard.')
    // Nothing just said carries a keyword or the subject: the game alone offers nothing.
    expect(gatherScene(fixture, state, 'What’s really in them?').options['mara']!.secrets).toEqual([])
    const r = check('What’s really in them?', books(), state)
    expect(r.corrections).toEqual([])
    expect(r.plan.pressures).toEqual([
      {
        who: 'mara',
        kind: 'secret',
        ref: 'mara.two-books',
        text: expect.any(String),
        how: 'reference',
        touched: 'the books',
        approach: 'deflect'
      }
    ])
    // The tell's condition holds: the player asked after it, by referring back.
    expect(tellApplies(fixture, state, r.plan.pressures[0]!, 'What’s really in them?')).toBe(true)
  })

  it('needs the thing said on screen: a pronoun alone refers to nothing', () => {
    expect(check('What’s really in them?', books()).corrections).toEqual([DROPPED])
  })

  it('needs the director’s words to name what the secret is about', () => {
    expect(check('What’s really in it?', books('the yard'), after('I keep the books for the whole yard.')).corrections).toEqual([DROPPED])
  })

  it('needs the player still on it: a change of subject drops it', () => {
    expect(check('Pour me a cup of tea.', books(), after('I keep the books for the whole yard.')).corrections).toEqual([DROPPED])
  })

  it('takes the thing named by someone else too, or by the player now', () => {
    expect(check('What’s in them?', books(), after('Mara keeps the books.', 'tobin')).plan.pressures[0]?.how).toBe('reference')
    expect(check('What do the books really say?', books()).plan.pressures[0]?.how).toBe('reference')
  })

  it('gives no reading to someone who doesn’t hold the secret', () => {
    const r = check(
      'What’s in them?',
      {
        focus: ['tobin'],
        moments: [{ who: 'tobin', lands: 'x' }],
        pressures: [{ who: 'tobin', kind: 'secret', secret: 'mara.two-books', touched: 'the books' }]
      },
      after('I keep the books.')
    )
    expect(r.plan.pressures).toEqual([])
  })
})
