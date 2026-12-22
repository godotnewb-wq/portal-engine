import { describe, expect, it } from 'vitest'
import {
  BookkeepingSchema,
  createInitialState,
  hearersOf,
  presentOn,
  startScene,
  toldTo,
  type Beat,
  type Bookkeeping,
  type GameState
} from '@engine/state'
import { fixture, knowing } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import { checkBookkeeping, parseBookkeeping, planBookkeeping, type WrittenBookkeeping } from './bookkeeper'
import { canSay, sceneFacts } from './facts'
import { parseReply } from './beats'
import { applyRecords, applyTurn } from './turn'
import { termLines } from './terms'
import { turnText } from './sceneText'
import { privateText } from './sceneWriter'
import { validatePrivate } from './scenePlan'
import { type TurnPlan } from './planShape'

// Delivered evidence per listener during play (knowledge pool design §7, Milestone 6.6 task 4b): a passage reaches
// everyone present that turn and the player, unless it was private; then only its speaker, the player and those named.

const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const KNOWN = 'knowledge.after-hours.1'
const TOBIN = 'tobin.after-closing'

/** The yard with Odo there too, so a private line has someone to leave out (and the yard's clerk, a walk-on). */
const yard = (): GameState => startScene(fixture, createInitialState(fixture, 1), 'the-yard', ['mara', 'tobin', 'odo'])
const written = (beats: Beat[], plan: Partial<TurnPlan> = {}, input = 'Mara, a word?') => ({
  id: `t${Math.random()}`,
  input,
  beats,
  plan: turnPlan(plan)
})
const reply = (more: Partial<WrittenBookkeeping>): WrittenBookkeeping => ({
  secrets: [],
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
/** Plays a turn and puts records on it. */
const played = (state: GameState, beats: Beat[], records: Partial<Bookkeeping>, input = 'Mara, a word?'): GameState =>
  applyRecords(
    applyTurn(fixture, state, { ...written(beats, {}, input), tags: parseReply('', []).tags, dice: 1 }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )

describe('who took in a passage', () => {
  it('is everyone present on the turn and the player, unless the records say it was private', () => {
    const state = played(yard(), [say('mara', 'Tobin was in the yard after closing.'), say('tobin', 'Was I.')], {
      private: [{ at: 1, to: ['player'], words: '' }]
    })
    const scene = state.scene!
    expect(presentOn(scene, 0).sort()).toEqual(['clerk', 'mara', 'odo', 'player', 'tobin'])
    expect(hearersOf(scene, 0, 1).sort()).toEqual(['mara', 'player'])
    expect(hearersOf(scene, 0, 2).sort()).toEqual(['clerk', 'mara', 'odo', 'player', 'tobin'])
  })

  it('leaves out anyone who arrived after it was said, and names only people present then', () => {
    const state = played(yard(), [narrate('Mara leans in.'), say('mara', 'Keep this between us.')], {
      private: [{ at: 2, to: ['tobin', 'wren'], words: '' }]
    })
    state.scene!.presence['odo'] = [{ joined: 1 }]
    expect(presentOn(state.scene!, 0).sort()).toEqual(['clerk', 'mara', 'player', 'tobin'])
    expect(hearersOf(state.scene!, 0, 2).sort()).toEqual(['mara', 'player', 'tobin'])
  })
})

describe('what the bookkeeper may mark private', () => {
  const beats = [narrate('Mara leans close to Kit.'), say('mara', 'Tobin was in the yard after closing.'), say('odo', 'Hm?')]

  it('names who heard it among those present; a secret comes out only to them', () => {
    const state = knowing(yard(), 'mara', 'after-closing')
    const records = checkBookkeeping(
      fixture,
      state,
      written(beats),
      reply({
        secrets: [{ id: TOBIN, at: 2, how: 'stated', words: 'Tobin was in the yard after closing' }],
        private: [{ at: 2, to: ['Kit'], words: 'Tobin was in the yard' }]
      })
    )
    expect(records.private).toEqual([{ at: 2, to: ['player'], words: 'Tobin was in the yard' }])
    expect(records.out).toEqual([expect.objectContaining({ secret: TOBIN, to: ['mara'] })])
  })

  it("turns down a passage that isn't there, words not in it, and anyone not present", () => {
    const records = checkBookkeeping(
      fixture,
      yard(),
      written(beats),
      reply({
        private: [
          { at: 9, to: ['player'], words: '' },
          { at: 3, to: ['mara'], words: 'not said' },
          { at: 2, to: ['wren', 'tobin'], words: '' }
        ]
      })
    )
    expect(records.private).toEqual([{ at: 2, to: ['tobin'], words: '' }])
    expect(records.refused).toEqual([
      'private 9: no such line',
      `private 3: "not said" isn't in line 3`,
      `private 2: "wren" isn't present; left out`
    ])
  })

  it('never lets more in than the plan meant: a planned aside it missed stays private, one marked wider is narrowed', () => {
    const plan = { private: [{ who: 'mara', to: ['player'], what: 'what she saw after closing' }] }
    const missed = checkBookkeeping(fixture, yard(), written(beats, plan), reply({}))
    expect(missed.private).toEqual([{ at: 2, to: ['player'], words: '' }])
    expect(missed.refused).toEqual(['planned private words by mara not marked; their line kept to player'])
    const wider = checkBookkeeping(fixture, yard(), written(beats, plan), reply({ private: [{ at: 2, to: ['player', 'odo'], words: '' }] }))
    expect(wider.private).toEqual([{ at: 2, to: ['player'], words: '' }])
    expect(wider.refused).toEqual(["private 2: odo wasn't one the plan meant it for; left out"])
    // With no reading of the prose, the plan's records keep every line of the speaker private.
    expect(planBookkeeping(fixture, yard(), written(beats, plan)).private).toEqual([{ at: 2, to: ['player'], words: '' }])
  })

  it("marks the player's own words private when they whisper", () => {
    const plan = { private: [{ who: 'player', to: ['mara'], what: 'asks about Tobin' }] }
    const records = checkBookkeeping(fixture, yard(), written(beats, plan, 'I whisper to Mara: was Tobin here late?'), reply({}))
    expect(records.private).toEqual([
      { at: 'player', to: ['mara'], words: '' },
      { at: 2, to: ['player'], words: '' }
    ])
  })

  it('protects the question on fallback when only the sole addressee’s answer was planned private', () => {
    const plan = { private: [{ who: 'mara', to: ['player'], what: 'answers in confidence' }] }
    const fallback = (addressed: string[]) => planBookkeeping(fixture, yard(), written(beats, { ...plan, addressed })).private
    expect(fallback(['mara'])).toEqual([
      { at: 'player', to: ['mara'], words: '' },
      { at: 2, to: ['player'], words: '' }
    ])
    expect(fallback(['mara', 'odo']).map((p) => p.at)).toEqual([2])
    expect(fallback(['odo']).map((p) => p.at)).toEqual([2])
  })

  it('protects each reply when only a gesture was marked and requires evidence for a public switch', () => {
    const plan = { private: [{ who: 'player', to: ['mara'], what: 'asks about Tobin' }] }
    const cue = 'Mara turns to address everyone in the yard.'
    const turn = written([...beats, say('mara', 'After midnight.'), narrate(cue), say('mara', 'Everyone, back to work!')], plan)
    const check = (cue: string) =>
      checkBookkeeping(
        fixture,
        yard(),
        turn,
        parseBookkeeping(
          JSON.stringify({
            private: [{ at: 1, to: ['player'], words: 'Mara leans close' }],
            aloud: [{ at: 6, cue }]
          })
        )!
      ).private
    expect(check(cue).map((p) => p.at)).toEqual(['player', 1, 2, 4])
    expect(check('Mara turns').map((p) => p.at)).toEqual(['player', 1, 2, 4, 6])
    const marked = checkBookkeeping(fixture, yard(), turn, reply({ private: [{ at: 2, to: ['player', 'odo'], words: '' }] }))
    expect(marked.private.find((p) => p.at === 2)?.to).toEqual(['player'])
  })
})

describe('what someone heard, and may say', () => {
  it('lets only those who heard a fact say it again: not one left out of a private line, nor a late arrival', () => {
    const known = (state: GameState) => sceneFacts(fixture, state).find((f) => f.id === KNOWN)!
    const aside = played(yard(), [say('mara', 'Tobin was in the yard after closing.')], {
      said: [{ fact: KNOWN, text: 'Tobin was in the yard after closing.', by: 'mara', words: 'Tobin was in the yard', at: 1 }],
      private: [{ at: 1, to: ['player'], words: '' }]
    })
    expect(toldTo(aside.scene!, KNOWN).sort()).toEqual(['mara', 'player'])
    expect(canSay(aside.scene!, known(aside), 'tobin')).toBe(false)
    expect(canSay(aside.scene!, known(aside), 'odo')).toBe(false)

    const aloud = played(yard(), [say('mara', 'Tobin was in the yard after closing.')], {
      said: [{ fact: KNOWN, text: 'Tobin was in the yard after closing.', by: 'mara', words: 'Tobin was in the yard', at: 1 }]
    })
    expect(canSay(aloud.scene!, known(aloud), 'tobin')).toBe(true)
    aloud.scene!.presence['odo'] = [{ joined: 1 }]
    expect(canSay(aloud.scene!, known(aloud), 'odo')).toBe(false)
  })

  it('shows a private passage in the last turns with who took it in', () => {
    const state = played(
      yard(),
      [narrate('Kit spots a ledger under the desk.'), say('mara', 'Keep it quiet.'), say('tobin', 'Evening.')],
      {
        private: [
          { at: 'player', to: ['mara'], words: '' },
          { at: 1, to: [], words: '' },
          { at: 2, to: ['player'], words: '' }
        ]
      },
      'I lean over to Mara.'
    )
    expect(turnText(fixture, 'Kit', state.scene!.turns[0]!)).toBe(
      [
        '[Private line to Mara only]',
        'Kit: I lean over to Mara.',
        '(Only Kit noticed this.) Kit spots a ledger under the desk.',
        '[Private line to Kit only]',
        'Mara: "Keep it quiet."',
        'Tobin: "Evening."'
      ].join('\n')
    )
  })

  it('keeps terms made in private words between those who heard them', () => {
    const state = played(yard(), [say('mara', 'Forty a crate, and Tobin never hears of it.')], {
      terms: [{ kind: 'offer', term: 'term.1', what: 'forty a crate, kept from Tobin', by: 'mara', at: 1, words: 'Forty a crate' }],
      private: [{ at: 1, to: ['player'], words: '' }]
    })
    expect(state.scene!.terms[0]!.heard).toEqual(['player', 'mara'])
    expect(termLines(fixture, state)).toEqual([
      "- [term.1] Mara's offer: forty a crate, kept from Tobin. Open: not agreed. Made privately: only Kit, Mara heard it."
    ])
  })
})

describe('private words in the plan', () => {
  it('takes the player or someone present, to people present or the player, and drops one for no one', () => {
    const fixes: string[] = []
    const state = yard()
    const asides = validatePrivate(
      fixture,
      state,
      [
        { who: 'you', to: ['Mara'], what: 'asks about Tobin' },
        { who: 'tobin', to: ['player', 'wren'], what: 'a warning' },
        { who: 'odo', to: ['odo'], what: 'nothing' },
        { who: 'wren', to: ['mara'], what: 'gossip' }
      ],
      (x) => fixes.push(x)
    )
    expect(asides).toEqual([
      { who: 'player', to: ['mara'], what: 'asks about Tobin' },
      { who: 'tobin', to: ['player'], what: 'a warning' }
    ])
    expect(fixes).toEqual([
      'private words by tobin: dropped "wren", not present',
      'dropped private words by odo: meant for no one present',
      'dropped private words by "wren": not present'
    ])
  })

  it('tells the writer to keep the words in the line and what others see in narration of its own', () => {
    const name = (id: string) => ({ mara: 'Mara', tobin: 'Tobin', odo: 'Odo' })[id] ?? id
    const text = privateText(
      turnPlan({
        private: [
          { who: 'player', to: ['mara'], what: 'asks about Tobin' },
          { who: 'tobin', to: ['odo'], what: 'a warning' }
        ]
      }),
      name
    )
    expect(text).toContain('- You, to Mara only: asks about Tobin. The others see you lean in, not what you say.')
    expect(text).toContain('Keep the reply between you too')
    expect(text).toContain('details from either side')
    expect(text).toContain("- Tobin, to Odo only: a warning. You aren't close enough to hear it: show only what you can see.")
    expect(text).toContain("Private words go in the speaker's own line")
    expect(privateText(turnPlan(), name)).toBe('')
  })
})

describe('when the records change', () => {
  it("replaces the plan's private passages with the bookkeeper's, so applying records again changes nothing twice", () => {
    const beats = [say('mara', 'Between us.'), say('odo', 'What?')]
    const first = played(yard(), beats, {
      private: [
        { at: 1, to: ['player'], words: '' },
        { at: 2, to: [], words: '' }
      ]
    })
    const again = applyRecords(first, BookkeepingSchema.parse({ source: 'bookkeeper', private: [{ at: 1, to: ['player'], words: '' }] }))
    expect(hearersOf(again.scene!, 0, 2).sort()).toEqual(['clerk', 'mara', 'odo', 'player', 'tobin'])
    expect(hearersOf(again.scene!, 0, 1).sort()).toEqual(['mara', 'player'])
  })
})
