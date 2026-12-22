import { describe, expect, it } from 'vitest'
import { BookkeepingSchema, GameStateSchema, TurnSchema, type Beat, type GameState } from '@engine/state'
import { applyRecords } from './turn'
import { termLines } from './terms'
import { fixture, knowing, yardScene } from '@tests/fixture'
import {
  bookkeep,
  buildBookkeeperPrompt,
  checkBookkeeping,
  parseBookkeeping,
  planBookkeeping,
  repeats,
  secretCandidates,
  type WrittenBookkeeping,
  type WrittenSecret
} from './bookkeeper'
import { type TurnPlan, type PlannedCheck } from './planShape'
import { turnPlan } from '@tests/scenePlan'

// The bookkeeper (milestone 4c task 1; milestone-4 plan Part 4c, decisions J–L): the model judges how a secret came up,
// the game decides who could say it and whether anyone learns it.

const TOBIN = 'tobin.after-closing'
const plan = (over: Partial<TurnPlan> = {}): TurnPlan => turnPlan(over)
const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const turn = (beats: Beat[], over: { input?: string; plan?: TurnPlan } = {}) => ({
  id: 't1',
  input: over.input ?? 'What happened last night?',
  beats,
  plan: over.plan ?? plan()
})
const reply = (secrets: Partial<WrittenSecret>[], more: Partial<WrittenBookkeeping> = {}): WrittenBookkeeping => ({
  secrets: secrets.map((s) => ({ id: TOBIN, at: 1, how: 'stated', words: '', ...s })),
  facts: [],
  terms: [],
  changed: '',
  moods: [],
  checks: [],
  places: [],
  haunts: [],
  private: [],
  history: [],
  ...more
})
const check = (
  state: GameState,
  beats: Beat[],
  secrets: Partial<WrittenSecret>[],
  over: Parameters<typeof turn>[1] = {},
  more: Partial<WrittenBookkeeping> = {}
) => checkBookkeeping(fixture, state, turn(beats, over), reply(secrets, more))
/** Mara learned Tobin's secret in an earlier scene: she is a knower in the pool. */
const maraLearned = (state: GameState): GameState => knowing(state, 'mara', 'after-closing')
const tobinText = fixture.knowledge!.find((e) => e.id === 'after-closing')!.text

describe('what the bookkeeper is shown', () => {
  it('watches every secret held here, learned here, or known to the player, whatever was said', () => {
    expect(
      secretCandidates(fixture, yardScene())
        .map((c) => c.id)
        .sort()
    ).toEqual(['mara.two-books', TOBIN])
    // Tobin gone: the player still knows his secret, so it is still watched.
    const gone = yardScene()
    const away: GameState = { ...knowing(gone, 'player', 'after-closing'), scene: { ...gone.scene!, departed: ['tobin'] } }
    expect(secretCandidates(fixture, away).map((c) => c.id)).toContain(TOBIN)
  })

  it('numbers the lines, lists the secrets and checks, and takes the new-detail limit from the ruleset', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn([say('tobin', 'Nothing happened.'), narrate('Mara looks away.')]))
    expect(p.user).toContain(`[${TOBIN}] Tobin's secret: Tobin admitted a visitor. In full: ${tobinText}`)
    // A migrated secret is named by its short form: what is hidden, apart from the background in full.
    expect(p.user).toMatch(/\[mara\.two-books\] Mara's secret: [A-Za-z][^.]*\. In full: /)
    expect(p.system).toContain('Only the hidden part counts')
    expect(p.system).toContain('Omit empty lists')
    expect(parseBookkeeping('{"changed":""}')).toMatchObject({ private: [], terms: [], theories: [], changed: '' })
    expect(parseBookkeeping('{}')).toBeUndefined()
    expect(p.user).toContain('1. Tobin: "Nothing happened."')
    expect(p.user).toContain('2. (narration) Mara looks away.')
    expect(p.user).toContain('(player): What happened last night?')
    expect(p.system).toContain(`At most ${fixture.ruleset.bookkeeper.terms} offers and counteroffers`)
    expect(p.user).not.toContain('Earlier:')
  })
})

describe('reading the reply', () => {
  it('reads a JSON object, thinking and all, and nothing else', () => {
    const r = parseBookkeeping(
      '<think>hm</think>{"secrets":[{"id":"tobin.after-closing","at":"2","how":"Guess","words":"x"}],"changed":"He admits it."}'
    )
    expect(r?.secrets[0]).toMatchObject({ id: TOBIN, at: '2', how: 'guess', words: 'x' })
    expect(r?.changed).toBe('He admits it.')
    expect(parseBookkeeping('no')).toBeUndefined()
  })
})

describe('when a secret comes out (J, K)', () => {
  it('a guess, even a right one, teaches no one', () => {
    const r = check(
      yardScene(),
      [say('mara', 'I bet Tobin let someone in after closing.')],
      [{ how: 'guess', words: 'Tobin let someone in after closing' }]
    )
    expect(r.out).toEqual([])
    expect(r.leaks).toEqual([])
    expect(r.guesses).toMatchObject([{ secret: TOBIN, by: 'mara', at: 1 }])
  })

  it('talk around a secret (a denial, a question, a dodge) is kept and teaches no one, whoever says it', () => {
    // The bench run of 2026-11-19: with no kind for a denial, a holder's "it's not that" was read as stating it.
    const denial = check(
      yardScene(),
      [say('tobin', 'Nobody came by after closing. Not a soul.')],
      [{ how: 'around', words: 'Nobody came by after closing' }]
    )
    expect(denial.out).toEqual([])
    expect(denial.unresolved).toEqual([])
    expect(denial.around).toEqual([{ secret: TOBIN, by: 'tobin', at: 1, words: 'Nobody came by after closing' }])
    const asked = check(yardScene(), [say('mara', 'Did you let someone in, Tobin?')], [{ how: 'around', words: 'Did you let someone in' }])
    expect(asked.leaks).toEqual([])
    expect(asked.guesses).toEqual([])
    expect(asked.around.map((a) => a.by)).toEqual(['mara'])
  })

  it('nobody guesses what they know: a holder’s dodge or a knower’s guess is turned down, not counted', () => {
    const dodge = check(
      yardScene(),
      [say('tobin', 'Who knows who comes by after closing?')],
      [{ how: 'guess', words: 'Who knows who comes by after closing' }]
    )
    expect(dodge.guesses).toEqual([])
    expect(dodge.refused).toEqual([`${TOBIN} at line 1: a guess by tobin, who knows it`])
    const coy = check(
      maraLearned(yardScene()),
      [say('mara', 'Maybe somebody let someone in.')],
      [{ how: 'guess', words: 'Maybe somebody let someone in' }]
    )
    expect(coy.guesses).toEqual([])
    expect(coy.refused).toEqual([`${TOBIN} at line 1: a guess by mara, who knows it`])
  })

  it('said as known by someone who couldn’t know it is a leak: their claim, teaching no one', () => {
    const r = check(
      yardScene(),
      [say('mara', 'Tobin let someone in after closing. Everyone knows it.')],
      [{ words: 'Tobin let someone in after closing' }]
    )
    expect(r.out).toEqual([])
    expect(r.leaks).toMatchObject([{ secret: TOBIN, by: 'mara', why: "mara couldn't know it" }])
  })

  it('the holder confirming it, not keeping it, brings it out in front of everyone present but them', () => {
    const r = check(yardScene(), [say('tobin', 'Yes. I let her in.')], [{ words: 'Yes. I let her in', answers: 'player' }], {
      input: 'Did you let someone in after closing?'
    })
    expect(r.out).toEqual([{ secret: TOBIN, by: 'tobin', at: 1, words: 'Yes. I let her in', how: 'confirmed', to: ['mara'] }])
  })

  it('a holder saying the secret they were keeping that turn is left for review, not taken as a confirmation', () => {
    const keeping = plan({ speakers: [{ id: 'tobin', intent: '', kept: [TOBIN] }] })
    const r = check(yardScene(), [say('tobin', 'Fine, I let someone in.')], [{ words: 'I let someone in' }], { plan: keeping })
    expect(r.out).toEqual([])
    expect(r.unresolved).toMatchObject([{ secret: TOBIN, why: 'tobin said it while keeping it' }])
  })

  it('someone who learned it before can tell it', () => {
    const r = check(
      maraLearned(yardScene()),
      [say('mara', 'He let someone in after closing.')],
      [{ words: 'He let someone in after closing' }]
    )
    expect(r.out).toMatchObject([{ by: 'mara', how: 'confirmed' }])
    expect(r.leaks).toEqual([])
  })

  it('the player tells what they know; said by a player who doesn’t know it, it is a guess', () => {
    const input = 'Tobin let someone in after closing.'
    const known = knowing(yardScene(), 'player', 'after-closing')
    expect(check(known, [], [{ at: 'player', words: input }], { input }).out).toMatchObject([{ by: 'player', at: 'player', to: ['mara'] }])
    const guessing = check(yardScene(), [], [{ at: 'player', words: input }], { input })
    expect(guessing.out).toEqual([])
    expect(guessing.leaks).toEqual([])
    expect(guessing.guesses).toMatchObject([{ by: 'player', why: "the player didn't know it" }])
  })

  it('evidence the prose shows brings it out, whoever is holding it', () => {
    const r = check(
      yardScene(),
      [narrate('The gate book falls open at a name signed in after closing.')],
      [{ how: 'evidence', words: 'a name signed in after closing' }]
    )
    expect(r.out).toMatchObject([{ by: 'narration', how: 'discovered', to: ['mara'] }])
  })

  it('narration that says a hidden fact without showing it is a leak', () => {
    const r = check(
      yardScene(),
      [narrate('Tobin, of course, had let someone in after closing.')],
      [{ words: 'had let someone in after closing' }]
    )
    expect(r.leaks).toMatchObject([{ by: 'narration' }])
  })

  it('goes in order: an earlier leak stays a leak, and a confirmation lets a later speaker say it', () => {
    const beats = [say('mara', 'You let someone in after closing.'), say('tobin', 'I did.'), say('mara', 'So you let her in.')]
    const r = check(yardScene(), beats, [
      { at: 3, words: 'So you let her in' },
      { at: 1, words: 'You let someone in after closing' },
      { at: 2, words: 'I did', answers: 1 }
    ])
    expect(r.leaks).toMatchObject([{ at: 1, by: 'mara' }])
    expect(r.out).toMatchObject([{ at: 2, by: 'tobin' }])
    expect(r.out).toHaveLength(1)
  })

  it('a unclear case is left for review and teaches no one', () => {
    const r = check(yardScene(), [say('tobin', 'Maybe.')], [{ how: 'unclear', words: 'Maybe' }])
    expect(r.out).toEqual([])
    expect(r.unresolved).toMatchObject([{ why: "the bookkeeper couldn't tell" }])
  })

  it('turns down what it can’t check: an unlisted secret, a line that isn’t there, a way it came up that isn’t one, words in no line', () => {
    const beats = [say('tobin', 'I did.')]
    const r = check(yardScene(), beats, [
      { id: 'tobin.nothing' },
      { at: 4, words: 'I did' },
      { at: 1, how: 'shouted', words: 'I did' },
      { at: 1, words: 'I let her in' }
    ])
    expect(r.out).toEqual([])
    expect(r.refused).toHaveLength(4)
  })

  it('takes words from the one line they are in, and leaves out an answer that isn’t before it, keeping the observation', () => {
    const input = 'Did you let her in? Tobin let someone in after closing.'
    const known = knowing(yardScene(), 'player', 'after-closing')
    const moved = check(known, [say('mara', 'Well?')], [{ at: 1, words: 'Tobin let someone in after closing', answers: 'player' }], {
      input
    })
    expect(moved.out).toMatchObject([{ by: 'player', at: 'player' }])
    expect(moved.refused.join(' | ')).toMatch(/is in the player's words, not line 1; taken from there.*isn't before it; left out/)
    const r = check(yardScene(), [say('tobin', 'I did.')], [{ at: 1, words: 'I did', answers: 1 }])
    expect(r.out).toMatchObject([{ by: 'tobin', at: 1 }])
    // Punctuation, case and ellipses don't decide a match.
    expect(
      check(yardScene(), [say('tobin', 'Yes — I did, all right? I let her in.')], [{ words: 'yes i did ... i let her in' }]).out
    ).toHaveLength(1)
  })
})

describe('the other records', () => {
  const beats = [say('tobin', 'Three pennies, at the east gate, by the bell.'), say('mara', 'I bet he let someone in after closing.')]

  it('keeps moods in the ruleset’s shades for people present, and checks for this turn’s checks, for the logs only', () => {
    const rolled = {
      id: 'c1',
      who: 'player',
      skill: 'insight',
      stakes: 'spot the lie',
      line: 'Ada — Insight 9 vs 12: failure',
      result: { degree: 'failure' }
    } as unknown as PlannedCheck
    const r = check(
      yardScene(),
      beats,
      [],
      { plan: plan({ checks: [rolled] }) },
      {
        changed: 'Mara suspects Tobin.',
        moods: [
          { id: 'mara', shade: 'sore', family: 'mad', intensity: 3 },
          { id: 'mara', shade: 'sore', intensity: 3 },
          { id: 'ghost', shade: 'glum', intensity: 1 }
        ],
        checks: [
          { id: 'c1', shown: 'happens', at: 1, words: 'at the east gate' },
          { id: 'c9', shown: 'happens' },
          { id: 'c1', shown: 'maybe' }
        ]
      }
    )
    expect(r.changed).toBe('Mara suspects Tobin.')
    expect(r.moods).toEqual([{ id: 'mara', feeling: { shade: 'sore', family: 'mad', intensity: 3 } }])
    expect(r.checks).toEqual([
      { id: 'c1', honored: false, shown: 'happens', at: 1, words: 'at the east gate', note: 'rolled failure; in the prose it happens' }
    ])
    expect(r.refused).toHaveLength(4)
  })
})

describe('when the call fails (decision L, change 1)', () => {
  it('takes no secret from the plan, and marks the turn unaudited', () => {
    const records = planBookkeeping(
      fixture,
      yardScene(),
      turn([say('tobin', 'All right, I let someone in after closing.')], { plan: plan({ speakers: [{ id: 'tobin', intent: '' }] }) })
    )
    expect(records).toMatchObject({ source: 'plan', unaudited: true, out: [], leaks: [], terms: [] })
  })

  it('falls back on a failed or unreadable call, and records the call either way', async () => {
    const written = turn([say('tobin', 'I did.')])
    const failed = await bookkeep(fixture, yardScene(), written, async () => {
      throw new Error('timeout')
    })
    expect(failed.records).toMatchObject({ source: 'plan', unaudited: true })
    expect(failed.trace).toMatchObject({ turnId: 't1', error: 'timeout', calls: [{ role: 'bookkeeper', error: 'timeout' }] })
    const garbled = await bookkeep(fixture, yardScene(), written, async () => 'sorry')
    expect(garbled.trace.error).toBe('the reply was not a nonempty JSON object')
    const empty = await bookkeep(fixture, yardScene(), written, async () => '{}')
    expect(empty.records).toMatchObject({ source: 'plan', unaudited: true, out: [] })
    expect(empty.trace.error).toBeDefined()
    const negative = await bookkeep(fixture, yardScene(), written, async () => '{"facts":[],"secrets":[]}')
    expect(negative.records).toMatchObject({ source: 'bookkeeper', said: [], out: [] })
    expect(negative.trace.error).toBeUndefined()
    const good = await bookkeep(fixture, yardScene(), written, async () =>
      JSON.stringify({ secrets: [{ id: TOBIN, at: 1, how: 'stated', words: 'I did', answers: 'player' }] })
    )
    expect(good.records).toMatchObject({ source: 'bookkeeper', out: [{ secret: TOBIN }] })
    expect(good.trace.error).toBeUndefined()
    expect(good.trace.calls[0]).toMatchObject({ id: 't1:bookkeeper', role: 'bookkeeper', turnId: 't1' })
  })
})

describe('facts the scene writer was offered (Milestone 5 task 4, Q12)', () => {
  const TALLY = {
    id: 'lore.guild.tallies',
    text: 'Every tally at the gate is rounded up a crate or two',
    source: 'lore' as const,
    unheard: true
  }
  const scenePlan = (pools: Record<string, (typeof TALLY)[]>) => plan({ pools })
  const offeredTo = (who: string) => ({ plan: scenePlan({ [who]: [TALLY] }) })

  it('lists them for the bookkeeper, and says so when there are none', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn([say('mara', 'Every tally is rounded.')], offeredTo('mara')))
    expect(p.user).toContain('Facts the writer could use:\n- [lore.guild.tallies] Every tally at the gate is rounded up a crate or two')
    expect(p.system).toContain('- facts: each fact under "Facts the writer could use" that a line said as true')
    const none = buildBookkeeperPrompt(fixture, yardScene(), turn([say('mara', 'Every tally is rounded.')]))
    expect(none.user).toContain('Facts the writer could use:\n(none)')
  })

  it('records a fact a line stated, by someone it was offered to, and turns down what it can’t check', () => {
    const beats = [say('mara', 'Every tally at the gate gets rounded up.'), narrate('Tobin shrugs.'), say('tobin', 'Not by me.')]
    const facts = [
      { id: TALLY.id, at: 1, words: 'Every tally at the gate' },
      { id: 'lore.nothing', at: 1, words: 'Every tally' },
      { id: TALLY.id, at: 3, words: 'rounded up' }
    ]
    const records = check(yardScene(), beats, [], offeredTo('mara'), { facts })
    expect(records.said).toEqual([{ fact: TALLY.id, text: TALLY.text, by: 'mara', words: 'Every tally at the gate', at: 1 }])
    expect(records.refused).toEqual(['fact lore.nothing: not on the list', 'fact lore.guild.tallies: "rounded up" isn\'t in line 3'])
    // Said aloud by someone it wasn't offered to, who doesn't know it: still heard, marked as not theirs to know.
    const tobin = check(yardScene(), [say('tobin', 'Every tally at the gate gets rounded up.')], [], offeredTo('mara'), {
      facts: [{ id: TALLY.id, at: 1, words: 'Every tally' }]
    })
    expect(tobin.said).toEqual([{ fact: TALLY.id, text: TALLY.text, by: 'tobin', words: 'Every tally', unowned: true, at: 1 }])
    expect(tobin.refused).toEqual([])
  })

  // Milestone 6.5 revision 3B (2026-12-11 play and replays, 3 of 3): an opaque name for a job ("the Harbor run. Her
  // story didn't hold up.") was marked as telling the whole fact. Only the whole, as a newcomer would learn it, is heard.
  it('marks a fact heard only when said whole; a part or a mention marks nothing and says why', () => {
    const beats = [say('mara', 'The gate. You know.')]
    const records = check(yardScene(), beats, [], offeredTo('mara'), {
      facts: [
        { id: TALLY.id, at: 1, words: 'The gate', how: 'mention' },
        { id: TALLY.id, at: 1, words: 'The gate', how: 'part' }
      ]
    })
    expect(records.said).toEqual([])
    expect(records.refused).toEqual([
      `fact ${TALLY.id}: only mentioned; not marked heard`,
      `fact ${TALLY.id}: said only in part; not marked heard`
    ])
    const whole = check(yardScene(), [say('mara', 'Every tally at the gate gets rounded up.')], [], offeredTo('mara'), {
      facts: [{ id: TALLY.id, at: 1, words: 'Every tally at the gate', how: 'said' }]
    })
    expect(whole.said.map((s) => s.fact)).toEqual([TALLY.id])
  })

  it('when the call fails, takes a fact a line by someone it was offered to repeats in its own words', () => {
    const said = planBookkeeping(
      fixture,
      yardScene(),
      turn([say('mara', 'Every tally at the gate is rounded up, Kit.')], offeredTo('mara'))
    )
    expect(said.said).toEqual([{ fact: TALLY.id, text: TALLY.text, by: 'mara', words: '', at: 1 }])
    expect(planBookkeeping(fixture, yardScene(), turn([say('mara', 'The tallies are fine.')], offeredTo('mara'))).said).toEqual([])
  })
})

describe('checks: what the prose shows, against the roll (task 4)', () => {
  const beats = [say('mara', 'You were here after closing, Tobin.'), narrate('Mara watches him and learns nothing.')]
  const rolledAs = (degree: string) =>
    ({
      id: 'c1',
      who: 'mara',
      skill: 'insight',
      target: 'tobin',
      stakes: 'Mara sees he is lying',
      line: `Mara — Insight: ${degree}`,
      result: { degree }
    }) as unknown as PlannedCheck
  const checked = (degree: string, c: Record<string, unknown>) =>
    check(yardScene(), beats, [], { plan: plan({ checks: [rolledAs(degree)] }) }, { checks: [{ id: 'c1', ...c }] })

  it('asks what the attempt shows, without its result', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn(beats, { plan: plan({ checks: [rolledAs('failure')] }) }))
    expect(p.user).toContain('- [c1] Mara tries insight on Tobin. If it works: Mara sees he is lying')
    expect(p.system).toContain("Judge that person's attempt only: someone else's dodge landing is the attempt failing.")
    expect(p.user).not.toContain('failure')
  })

  it('a failure that doesn’t happen in the prose is kept; one that happens isn’t', () => {
    expect(checked('failure', { shown: "doesn't happen", at: 2, words: 'learns nothing' }).checks).toEqual([
      { id: 'c1', honored: true, shown: "doesn't happen", at: 2, words: 'learns nothing' }
    ])
    expect(checked('failure', { shown: 'happens', at: 2, words: 'Mara watches him' }).checks[0]).toMatchObject({
      honored: false,
      note: 'rolled failure; in the prose it happens'
    })
    expect(checked('cost', { shown: 'at a cost', at: 2, words: 'Mara watches him' }).checks[0]).toMatchObject({ honored: true })
  })

  it('unclear records no verdict; a quote that isn’t in the line records nothing', () => {
    expect(checked('success', { shown: 'unclear' }).checks).toEqual([{ id: 'c1', shown: 'unclear' }])
    const r = checked('success', { shown: 'happens', at: 1, words: 'she sees it' })
    expect(r.checks).toEqual([])
    expect(r.refused).toEqual(['check c1: "she sees it" isn\'t in line 1'])
  })
})

describe('part of a secret (Q11)', () => {
  it('is kept and shown, and teaches no one', () => {
    const beats = [say('mara', 'Someone was let in after closing, that much I know.')]
    const r = check(yardScene(), beats, [{ at: 1, how: 'partial', words: 'Someone was let in after closing' }])
    expect(r.partial).toEqual([{ secret: TOBIN, by: 'mara', at: 1, words: 'Someone was let in after closing' }])
    expect(r.out).toEqual([])
    expect(r.leaks).toEqual([])
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn(beats))
    expect(p.system).toContain('- "partial": part of the hidden part said as true and known, but not all of it')
  })
})

// Discovery through the story (Milestone 6 task 4, decided 2026-11-29, user): the bookkeeper names a place or a haunt
// in words; code finds the words in the line and matches the names to the pack.
describe('the bookkeeper records places and haunts the prose told the player of', () => {
  const beats = [say('tobin', 'Wren runs the night ferry off the Ferry Steps, ten till two.'), narrate('Rain drums on the Guild Yard.')]
  const run = (more: Partial<WrittenBookkeeping>) => check(yardScene(), beats, [], {}, more)

  it('matches a place by its name and a haunt by the person and the place', () => {
    const records = run({
      places: [{ name: 'the ferry steps', at: 1, words: 'the Ferry Steps' }],
      haunts: [{ who: 'Wren', place: 'Ferry Steps', when: 'night', at: 1, words: 'Wren runs the night ferry off the Ferry Steps' }]
    })
    expect(records.places).toEqual([{ place: 'location.lower.riverside.ferry-steps', at: 1, words: 'the Ferry Steps' }])
    expect(records.haunts).toEqual([
      {
        who: 'wren',
        place: 'location.lower.riverside.ferry-steps',
        haunts: [0],
        at: 1,
        words: 'Wren runs the night ferry off the Ferry Steps'
      }
    ])
    expect(records.refused).toEqual([])
  })

  it("leaves out the scene's own place, and turns down an unknown name, the player's words, words not in the line and a haunt the card lacks", () => {
    const records = run({
      places: [
        { name: 'The Guild Yard', at: 2, words: 'the Guild Yard' },
        { name: 'the Moon Docks', at: 1, words: 'the night ferry' },
        { name: 'the Ferry Steps', at: 'player', words: 'ferry' },
        { name: 'the Ferry Steps', at: 2, words: 'the Ferry Steps' }
      ],
      haunts: [{ who: 'Tobin', place: 'the Ferry Steps', at: 1, words: 'the night ferry' }]
    })
    expect(records.places).toEqual([])
    expect(records.haunts).toEqual([])
    expect(records.refused).toEqual([
      'place "the Moon Docks": not one of the pack\'s places',
      'place "the Ferry Steps": the player\'s words',
      'place "the Ferry Steps": "the Ferry Steps" isn\'t in line 2',
      'haunt of Tobin at "the Ferry Steps": tobin has no haunt there'
    ])
  })

  it('reads places and haunts from the reply', () => {
    const raw = parseBookkeeping(
      '{"secrets": [], "places": [{"name": "the Ferry Steps", "at": 1, "words": "x"}], "haunts": [{"who": "Wren", "place": "the Ferry Steps", "at": "1", "words": "y"}]}'
    )
    expect(raw?.places).toEqual([{ name: 'the Ferry Steps', at: 1, words: 'x' }])
    expect(raw?.haunts).toEqual([{ who: 'Wren', place: 'the Ferry Steps', at: '1', words: 'y' }])
    expect(parseBookkeeping('{"secrets": []}')?.places).toEqual([])
  })

  it('asks for them in its prompt', () => {
    const prompt = buildBookkeeperPrompt(fixture, yardScene(), turn(beats))
    expect(prompt.system).toMatch(/- places: each place a line names as somewhere real the player could go, other than where the scene is/)
    expect(prompt.system).toMatch(/- haunts: each time a line tells the player where someone can usually be found, and when/)
  })
})

describe('applying the records discovers the places and haunts', () => {
  it('adds them to the map, and applying them again changes nothing', () => {
    const scene = yardScene()
    const state = { ...scene, scene: { ...scene.scene!, turns: [TurnSchema.parse({ id: 't1', player: 'Where now?', beats: [] })] } }
    const records = BookkeepingSchema.parse({
      source: 'bookkeeper',
      places: [{ place: 'location.upper.lamp-hill.lamp-street', at: 1, words: 'Lamp Street' }],
      haunts: [{ who: 'wren', place: 'location.lower.riverside.ferry-steps', haunts: [0], at: 1, words: 'Wren runs the night ferry' }]
    })
    const after = applyRecords(state, records)
    expect(after.discovered).toEqual(
      expect.arrayContaining([
        'location.upper.lamp-hill.lamp-street',
        'location.upper',
        'location.lower.riverside.ferry-steps',
        'location.lower.riverside'
      ])
    )
    expect(after.knownHaunts).toEqual({ wren: [0] })
    expect(applyRecords(after, records)).toEqual(after)
  })
})

// Milestone 6.5 task 6 (W2, W3, W16): a detail said on screen is its speaker's, one that can't be true alongside what
// someone here knows is marked, and an offer is never an agreement.
describe('keeping the record true (task 6)', () => {
  const offer = (_unused: string, what: string, at: number | 'player' = 1) => ({
    kind: 'offer',
    term: '',
    answers: '',
    what,
    at,
    words: what,
    to: 'player'
  })
  const change = (kind: string, term: string, at: number | 'player' = 1, more: object = {}) => ({
    kind,
    term,
    answers: '',
    what: '',
    at,
    words: 'Done.',
    scope: 'whole',
    pending: false,
    ...more
  })
  /** The yard scene after the records of earlier turns, so their terms stand on the table. */
  const afterTurns = (...records: WrittenBookkeeping['terms'][]): GameState => {
    let state = yardScene()
    records.forEach((terms, i) => {
      const id = `t${i + 1}`
      const input = 'Done.'
      const beats: Beat[] = []
      const cited = terms.map((c) => {
        if (c.at === 'player') return c
        const words = c.words || c.what
        beats.push(say(c.at === 1 ? 'tobin' : 'mara', words))
        return { ...c, at: beats.length, words }
      })
      const base = {
        ...state,
        scene: { ...state.scene!, turns: [...state.scene!.turns, TurnSchema.parse({ id, player: input, beats })] }
      }
      const kept = checkBookkeeping(fixture, state, turn(beats, { input }), reply([], { terms: cited }))
      state = applyRecords(base, kept)
    })
    return state
  }

  it('shows the bookkeeper the terms on the table and the speakers’ own facts, and tells it an offer is not an agreement', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn([say('tobin', 'Nothing happened.')]))
    expect(p.user).toContain('Terms on the table:\n(none)')
    expect(p.user).not.toContain('[knowledge.after-hours.1]')
    expect(p.system).toContain('An offer, a demand or a counteroffer is not an agreement')
    expect(p.system).toContain('only as exact as the line: "it\'s not far" gives no distance')
    const mara = buildBookkeeperPrompt(fixture, yardScene(), turn([say('mara', 'Tobin was in the yard.')]))
    expect(mara.user).toContain('Other things the speakers know:\n- [knowledge.after-hours.1] Tobin was in the yard after closing')
    expect(p.user).not.toContain('What people here know')
  })

  it('records an offer with who made it, from the line, and its exact terms', () => {
    const state = afterTurns([offer('ignored', 'three pennies a crate, paid at the gate')])
    expect(state.scene!.terms).toEqual([
      { id: 'term.1', by: 'tobin', to: 'player', what: 'three pennies a crate, paid at the gate', turn: 't1', status: 'open' }
    ])
    expect(termLines(fixture, state)).toEqual([
      "- [term.1] Tobin's offer to Kit: three pennies a crate, paid at the gate. Open: not agreed."
    ])
  })

  it('an acceptance only by the one the offer was made to, on screen; the player only in the player’s words', () => {
    const open = [offer('', 'three pennies a crate, paid at the gate')]
    const byPlayer = afterTurns(open, [change('accept', 'term.1', 'player')])
    expect(byPlayer.scene!.terms[0]).toMatchObject({ status: 'accepted', closedBy: 'player', closedTurn: 't2' })
    const ownOffer = afterTurns(open, [change('accept', 'term.1', 1)])
    expect(ownOffer.scene!.terms[0]!.status).toBe('open')
    expect(ownOffer.scene!.turns.at(-1)!.records!.refused.join(' | ')).toMatch(/tobin can't accept their own term\.1/)
  })

  it('a demand or a counteroffer is no agreement; a counteroffer closes the term it answers and opens its own', () => {
    const state = afterTurns(
      [{ ...offer('', 'three pennies a crate, paid at the gate'), to: 'mara' }],
      [{ kind: 'counter', term: '', answers: 'term.1', what: 'two pennies a crate, half now', at: 2, words: '' }]
    )
    expect(state.scene!.terms.map((t) => [t.id, t.by, t.status, t.answers])).toEqual([
      ['term.1', 'tobin', 'countered', undefined],
      ['term.2', 'mara', 'open', 'term.1']
    ])
    expect(termLines(fixture, state)[1]).toBe("- [term.2] Mara's counteroffer to Tobin: two pennies a crate, half now. Open: not agreed.")
    // A counteroffer changes the points it names; the rest of the term still stands (facts design §8, 2026-12-11).
    expect(termLines(fixture, state)[0]).toBe(
      "- [term.1] Tobin's offer to Mara: three pennies a crate, paid at the gate. Countered by Mara on the points the counteroffer changes; the rest stands."
    )
  })

  // Milestone 6.5 revision 3A and 3B (2026-12-11 play, replayed 3 of 3): a fixer's payment condition stated before any
  // price went unrecorded, and a runner's opaque name for a job was marked as telling the whole fact.
  it('asks for a condition as soon as it is stated, and counts a fact said only when a newcomer would learn it', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn([say('tobin', 'Nothing happened.')]))
    expect(p.system).toContain('A condition counts as an offer as soon as someone states it, before any price')
    expect(p.system).toContain('Agreeing to one point is not accepting the rest.')
    expect(p.system).toContain('how is "said" (someone who had never heard it would learn the whole of it from the line)')
  })

  it('saying an open term again changes nothing', () => {
    const state = afterTurns(
      [offer('', 'three pennies a crate, paid at the gate')],
      [offer('', 'three pennies a crate, paid at the gate, as I said')]
    )
    expect(state.scene!.terms).toHaveLength(1)
    expect(state.scene!.turns.at(-1)!.records!.refused.join(' | ')).toMatch(/says term\.1 again; no change/)
  })

  it('a term is made in speech, and an acceptance of "new" means an offer made earlier this turn', () => {
    const state = yardScene()
    const beats = [narrate('Tobin slides the tally across.'), say('tobin', 'Three pennies a crate.'), say('mara', 'Done.')]
    const r = check(
      state,
      beats,
      [],
      {},
      {
        terms: [
          offer('', 'the tally, for nothing', 1),
          { ...offer('', 'three pennies a crate', 2), to: 'mara' },
          change('accept', 'new', 3)
        ]
      }
    )
    expect(r.terms.map((t) => [t.kind, t.term, t.by])).toEqual([
      ['offer', 'term.1', 'tobin'],
      ['accept', 'term.1', 'mara']
    ])
    expect(r.refused.join(' | ')).toMatch(/made in speech/)
  })

  // Milestone 6.5 revision 3A (facts design §8, decided 2026-12-11): a negotiation kept as it emerges. A condition comes
  // before any price; the price follows as its own offer; talk about something else leaves them open; agreeing to one
  // point leaves the others open; a counteroffer on one point leaves the rest standing.
  describe('an unfinished negotiation', () => {
    const condition = offer('', 'paid if the crates come back dry; opened, they talk again')

    it('keeps a condition stated before any price, and the price said later beside it, both open', () => {
      const state = afterTurns([condition], [offer('', 'three pennies a crate')])
      expect(state.scene!.terms.map((t) => [t.id, t.by, t.what, t.status])).toEqual([
        ['term.1', 'tobin', 'paid if the crates come back dry; opened, they talk again', 'open'],
        ['term.2', 'tobin', 'three pennies a crate', 'open']
      ])
    })

    it('keeps them open through a turn about something else, and closes only what is accepted', () => {
      const state = afterTurns([condition, offer('', 'back before the night bell')], [], [change('accept', 'term.2', 'player')])
      expect(state.scene!.terms.map((t) => [t.id, t.status])).toEqual([
        ['term.1', 'open'],
        ['term.2', 'accepted']
      ])
    })

    it('a counteroffer on one point leaves the rest of the term standing, and its acceptance closes it', () => {
      const state = afterTurns(
        [{ ...condition, to: 'mara' }],
        [{ kind: 'counter', term: '', answers: 'term.1', what: 'paid if dry, and paid half if opened', at: 2, words: '' }],
        [change('accept', 'term.2', 1)]
      )
      expect(state.scene!.terms.map((t) => [t.id, t.status])).toEqual([
        ['term.1', 'countered'],
        ['term.2', 'accepted']
      ])
      expect(termLines(fixture, state)[0]).toContain('on the points the counteroffer changes; the rest stands.')
    })
  })

  it('a mid-scene reload keeps each term whole: who, the turn, the exact terms and what became of it', () => {
    const state = afterTurns(
      [offer('', 'forty a head, half when the case is in your hands, half on delivery')],
      [change('accept', 'term.1', 'player')]
    )
    const reloaded = GameStateSchema.parse(JSON.parse(JSON.stringify(state)))
    expect(reloaded.scene!.terms).toEqual([
      {
        id: 'term.1',
        by: 'tobin',
        to: 'player',
        what: 'forty a head, half when the case is in your hands, half on delivery',
        turn: 't1',
        status: 'accepted',
        closedBy: 'player',
        closedTurn: 't2'
      }
    ])
  })

  it('applying the same records again changes nothing', () => {
    const state = afterTurns([offer('', 'three pennies a crate, paid at the gate')], [change('accept', 'term.1', 'player')])
    expect(applyRecords(state, state.scene!.turns.at(-1)!.records!)).toEqual(state)
  })

  it('records a known fact its knower said, offered or not, and refuses it from anyone else', () => {
    const said = { facts: [{ id: 'knowledge.after-hours.1', at: 1, words: 'Tobin was in the yard after closing' }] }
    const mara = check(yardScene(), [say('mara', 'Tobin was in the yard after closing.')], [], {}, said)
    expect(mara.said).toEqual([
      {
        fact: 'knowledge.after-hours.1',
        text: 'Tobin was in the yard after closing.',
        by: 'mara',
        words: 'Tobin was in the yard after closing',
        at: 1
      }
    ])
    const tobin = check(yardScene(), [say('tobin', 'Tobin was in the yard after closing.'), say('mara', 'Was he.')], [], {}, said)
    expect(tobin.said).toEqual([])
    expect(tobin.refused.join(' | ')).toMatch(/fact knowledge\.after-hours\.1: not said by the one who knows it/)
  })

  it('tells the bookkeeper that saying a fact’s opposite or only part of it doesn’t say it', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn([say('tobin', 'Nothing happened.')]))
    expect(p.system).toContain('"part" (some of it, the rest left out) or "mention"')
    expect(p.system).toContain('denying it, hinting at it or saying its opposite is none of these')
    expect(repeats('the gate was locked at six', 'Tobin went home at six')).toBe(false)
    expect(repeats('three pennies a crate, paid at the gate', 'three pennies a crate, paid at the gate, as I said')).toBe(true)
  })
})

// Milestone 6.5 revision, phase 4 (scored run 2026-12-12): of 6 failed reads the bookkeeper marked as happening, 4 quoted
// the one being read (her dodge on screen) as the reader noticing.
describe('a check to read someone', () => {
  it('happens only when the reader shows they noticed', () => {
    const p = buildBookkeeperPrompt(fixture, yardScene(), turn([say('tobin', 'Nothing happened.')]))
    expect(p.system).toContain('A check to notice or read someone happens only when that person shows they noticed')
    expect(p.system).toContain("the other one's dodge or tell on screen is not anyone noticing it")
    // A reader may keep what they saw to themselves (task 9, C3): the 2026-12-12 run marked two such successes "doesn't
    // happen" until this said they are unclear.
    expect(p.system).toContain(
      'Someone other than the player who succeeds may keep it to themselves: when nothing shows either way, that is "unclear".'
    )
  })
})
