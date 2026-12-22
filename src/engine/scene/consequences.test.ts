import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import { SaveFileSchema, SAVE_VERSION, createInitialState, startScene, toldTo, type GameState, type Beat } from '@engine/state'
import { applyTurn } from './turn'
import { checkBookkeeping, parseBookkeeping } from './bookkeeper'
import { parseReply } from './beats'
import { canSay } from './facts'
import { buildSceneWriterPrompt } from './sceneWriter'
import { buildSceneDirectorPrompt } from './sceneDirector'

const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const reload = (state: GameState) =>
  SaveFileSchema.parse(JSON.parse(JSON.stringify({ version: SAVE_VERSION, savedAt: 'now', pack: fixture.manifest, state }))).state

function play(before: GameState, beats: Beat[], raw: object, input = 'Go on.', pack = fixture) {
  const written = {
    id: 't' + (before.scene!.turns.length + 1),
    input,
    beats,
    plan: turnPlan(),
    tags: parseReply('', []).tags,
    dice: 1
  }
  const records = checkBookkeeping(pack, before, written, parseBookkeeping(JSON.stringify(raw))!)
  return reload(applyTurn(pack, before, { ...written, records }))
}

describe('terms through reload and the next turn', () => {
  const offer = (words: string, to = 'player') => ({ kind: 'offer', at: 1, what: words, words, to })
  const accept = (words: string, at: number | string = 'player') => ({
    kind: 'accept',
    at,
    words,
    scope: 'whole',
    pending: false,
    term: 'term.1'
  })
  const price = '40 coins on delivery.'
  const open = () => play(yardScene(), [say('mara', price)], { terms: [offer(price)] })

  it('preserves separate conditions and recipients without treating a restatement as another obligation', () => {
    let state = open()
    for (const [text, to] of [
      ['I offer 40 coins on delivery.', 'player'],
      ['80 coins on delivery.', 'player'],
      ['80 coins in advance.', 'player'],
      ['80 coins in advance.', 'tobin']
    ] as const) {
      state = play(state, [say('mara', text)], { terms: [offer(text, to)] })
    }
    expect(state.scene!.terms.map((t) => [t.to, t.status])).toEqual([
      ['player', 'open'],
      ['player', 'open'],
      ['player', 'open'],
      ['tobin', 'open']
    ])
    for (const prompt of [buildSceneDirectorPrompt(fixture, state, 'Well?'), buildSceneWriterPrompt(fixture, state, turnPlan(), 'Well?')]) {
      const context = prompt.system + prompt.user
      expect(context).toContain("Mara's offer to Kit: 80 coins on delivery")
      expect(context).toContain("Mara's offer to Tobin: 80 coins in advance")
      expect(context).not.toContain('Accepted by')
    }
  })

  it('applies an explicit refusal to the changed offer and retains it across reload', () => {
    const more = '80 coins on delivery.'
    const revised = play(open(), [say('mara', more)], { terms: [offer(more)] })
    const words = 'No. I decline the 80 coins on delivery.'
    const after = play(
      revised,
      [],
      { terms: [{ kind: 'decline', term: 'term.2', at: 'player', scope: 'whole', pending: false, words }] },
      words
    )
    expect(after.scene!.terms.map((t) => [t.what, t.status])).toEqual([
      [price, 'open'],
      [more, 'declined']
    ])
    expect(after.scene!.terms[1]?.closedBy).toBe('player')
  })

  it('keeps both prices open when a partial reply was misread as a refusal', () => {
    const price = '80 coins on delivery.'
    const revised = play(open(), [say('mara', price)], { terms: [offer(price)] })
    const words = 'The price is still up for discussion.'
    const input = 'The delivery date is fine. ' + words
    for (const pending of [true, undefined, 'false']) {
      const terms = ['term.1', 'term.2'].map((term) => ({ kind: 'decline', at: 'player', term, scope: 'whole', pending, words }))
      expect(play(revised, [], { terms }, input).scene!.terms.map((t) => t.status)).toEqual(['open', 'open'])
    }
  })

  it('checks order, quoted conditions, amounts, the recipient and who heard the reply', () => {
    const before = open()
    for (const words of [
      'I accept if it arrives.',
      'I accept 80 coins.',
      'I decline.',
      'He said “I accept.”',
      'Yes, but only the price.'
    ]) {
      const after = play(before, [], { terms: [accept(words)] }, words)
      expect(after.scene!.terms[0]?.status, words).toBe('open')
    }
    const yes = 'Deal.'
    const player = accept(yes)
    const privateReply = { at: 'player', to: ['tobin'], words: yes }
    expect(play(before, [], { terms: [player], private: [privateReply] }, yes).scene!.terms[0]?.status).toBe('open')
    expect(play(before, [say('tobin', yes)], { terms: [accept(yes, 1)] }).scene!.terms[0]?.status).toBe('open')
    expect(play(before, [], { terms: [{ ...player, scope: 'partial' }] }, yes).scene!.terms[0]?.status).toBe('open')
    expect(play(before, [], { terms: [player] }, yes).scene!.terms[0]).toMatchObject({ status: 'accepted', closedBy: 'player' })
    const early = play(yardScene(), [say('mara', price)], { terms: [offer(price), { ...player, term: 'new' }] }, yes)
    expect(early.scene!.terms[0]?.status).toBe('open')
  })

  it('cannot invent a recipient, discard a condition, or substitute another amount from a different sentence', () => {
    const words = 'Kit, 40 coins on delivery.'
    const proposal = { ...offer(words), what: '40 coins' }
    const deal = play(yardScene(), [say('mara', words + ' I spent 80 coins.')], {
      terms: [{ ...proposal, to: 'tobin' }, { ...proposal, what: '80 coins' }, { ...proposal, words: '' }, proposal]
    })
    expect(deal.scene!.terms.map((t) => t.what)).toEqual([words.slice(0, -1)])
  })
})

describe('direct and reported schedules', () => {
  const pack = structuredClone(fixture)
  const odo = pack.characters.find((c) => c.id === 'odo')!
  odo.haunts.push({ ...odo.haunts[0]!, from: '18:00', to: '21:00' })
  const report = (words: string, when: string) =>
    play(
      yardScene(),
      [say('mara', words)],
      {
        places: [{ name: 'Lamp Street', at: 1, words }],
        haunts: [{ who: 'Odo', place: 'Lamp Street', at: 1, words, when }]
      },
      'Where?',
      pack
    )

  it('distinguishes a visit, conflicting times and a single supported window at the same place', () => {
    for (const [text, when] of [
      ['I saw Odo on Lamp Street.', ''],
      ['I saw Odo on Lamp Street in the morning.', 'morning'],
      ['Odo visited Lamp Street yesterday morning.', 'morning'],
      ['Odo works on Lamp Street on weekday mornings.', 'weekday mornings'],
      ['Odo works on Lamp Street on weekends.', 'weekends'],
      ['Odo works nearby. I visit Lamp Street on weekend mornings.', 'weekend mornings']
    ] as const) {
      const state = report(text, when)
      expect(state.knownHaunts.odo, text).toBeUndefined()
      expect(state.discovered).toContain(odo.haunts[0]!.location)
    }
    expect(report('Odo works on Lamp Street on weekend evenings.', 'weekend evenings').knownHaunts.odo).toEqual([1])
    const separate = 'On Saturdays and Sundays, Odo usually works on Lamp Street in the evening.'
    expect(report(separate, 'evening').knownHaunts.odo).toEqual([1])
    expect(report(separate, 'Saturdays and Sundays in the evening').knownHaunts.odo).toBeUndefined()
    const saturday = { ...createInitialState(pack, 1), time: (5 * 24 + 11) * 60 }
    expect(reload(startScene(pack, saturday, 'lamp-street', ['odo'])).knownHaunts.odo).toEqual([0])
  })
})

it('keeps fallback evidence for review without authorizing retelling or suppressing the answer after reload', () => {
  const fact = { id: 'knowledge.after-hours.1', text: 'Tobin was in the yard after closing.', source: 'knowledge' as const, unheard: true }
  const state = reload(
    applyTurn(fixture, yardScene(), {
      id: 't1',
      input: 'Well?',
      beats: [say('mara', 'Are you sure Tobin was in the yard after closing?')],
      plan: turnPlan({ pools: { mara: [fact] } }),
      tags: parseReply('', []).tags,
      dice: 1
    })
  )
  expect(state.scene!.turns[0]!.records?.said).toMatchObject([{ fact: fact.id }])
  expect(toldTo(state.scene!, fact.id)).toEqual([])
  expect(canSay(state.scene!, { ...fact, owner: 'mara', kind: 'knows' }, 'tobin')).toBe(false)
  const prompt = buildSceneWriterPrompt(fixture, state, turnPlan(), 'Was he?')
  expect(prompt.user).not.toContain('# What the player has been told this scene\n- ' + fact.text)
  const delivered = play(state, [say('mara', fact.text)], { facts: [{ id: fact.id, at: 1, words: fact.text, how: 'said' }] })
  expect(toldTo(delivered.scene!, fact.id)).toContain('tobin')
})
