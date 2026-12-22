import { describe, expect, it } from 'vitest'
import { EntrySchema } from '@engine/knowledge'
import { applyAudit, readAudit, settleTies } from '@engine/relationships'
import { applyRecords, applyTurn, checkBookkeeping, checkReply, parseBookkeeping, parseReply, planBookkeeping } from '@engine/scene'
import { BookkeepingSchema, createInitialState, startScene, type Beat } from '@engine/state'
import { fixture, yardScene } from './fixture'
import { scenePlan, turnPlan } from './scenePlan'

// Milestone 6.6, diagnostic numbers 1–11. Each incorrect proposal is intentional.
const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const show = (text: string): Beat => ({ kind: 'narration', text })
const turn = (beats: Beat[]) => ({
  id: 't1',
  input: 'Go on.',
  beats,
  plan: turnPlan(),
  tags: parseReply('', []).tags,
  dice: 1
})
const place = fixture.manifest.start.location
const entry = (id: string, text: string, kind = 'fact') =>
  EntrySchema.parse({
    id,
    text,
    short: text,
    kind,
    version: 1,
    ties: { places: [place] },
    keywords: ['cache', 'gate', 'toll'],
    audience: { people: ['mara'] },
    origin: 'authored'
  })
const cache = 'The cache is under the board.'
const price = (amount: string) => 'The gate toll costs ' + amount + ' coins.'
const pack = { ...fixture, knowledge: [...fixture.knowledge!, entry('loose-board', cache, 'rumor'), entry('toll', price('40'))] }
function played(beats: Beat[]) {
  const state = startScene(pack, createInitialState(pack, 1), place, ['mara', 'tobin', 'odo'], 'close')
  return applyRecords(applyTurn(pack, state, turn(beats)), BookkeepingSchema.parse({ source: 'bookkeeper' }))
}
function audited(beat: Beat, reply: object) {
  const state = played([beat])
  const read = readAudit(
    pack,
    state,
    JSON.stringify({ marks: [], ...reply }),
    pack.knowledge.map((e) => e.id)
  )
  expect(read.uncovered).toEqual([])
  return applyAudit(pack, state, read.outcome!)
}

describe('knowledge evidence', () => {
  it('1. never teaches an affirmative answer from a denial', () => {
    const proof = (text: string) =>
      audited(show(text), {
        settled: [
          {
            at: 't1.1',
            entry: 'loose-board',
            scope: 'claim',
            same_observation_possible: false,
            finding: 'as_claimed',
            answer: cache,
            short: 'Cache under board'
          }
        ]
      }).learned.filter((x) => x.person === 'player' && x.holds === 'answer')
    expect(proof(cache)).toHaveLength(1)
    expect(proof('The cache is not under the board.')).toEqual([])
  })

  const revise = (line: string, text: string) =>
    audited(show(line), {
      changed: [{ at: 't1.1', entry: 'toll', how: 'shown', text, short: text }]
    }).knowledge.changes.map((e) => e.text)

  it('2. revises the amount even if no other word changed', () => {
    expect(revise(price('40'), price('40'))).toEqual([])
    expect(revise(price('80'), price('80'))).toEqual([price('80')])
  })

  it('3. requires the price actually shown', () => {
    const rises = (amount: string) => 'The gate toll rises to ' + amount + ' coins.'
    expect(revise(rises('80'), rises('80'))).toEqual([rises('80')])
    expect(revise(rises('80'), rises('900'))).toEqual([])
    expect(revise(rises('80'), rises('80').replace('coins', 'crowns'))).toEqual([])
    expect(revise(rises('eighty'), rises('ninety'))).toEqual([])
  })

  it('4. preserves the report without inventing a firsthand basis', () => {
    const text = 'Tobin owns the eastern warehouse.'
    const result = audited(say('mara', text), {
      new: [
        {
          at: 't1.1',
          text,
          short: 'Tobin owns the warehouse',
          how: 'firsthand',
          support: ['after-hours'],
          keywords: ['warehouse'],
          ties: { people: ['tobin'] },
          compared: fixture.knowledge!.map((e) => e.id),
          conflicts: [],
          review: fixture.knowledge!.filter((e) => e.topic).map((e) => ({ entry: e.id, meaning: 'distinct' }))
        }
      ]
    })
    expect(result.knowledge.changes).toMatchObject([{ kind: 'rumor', text }])
  })

  it('5. settles an identifiable claim, never a collection of words across orders', () => {
    const says = 'Tobin stole the silver.'
    const action = 'I check the recording of the theft.'
    const decide = (input: string) =>
      scenePlan(fixture, yardScene(), input + ' ' + action, {
        player_action: { doing: 'checks the recording', uncertain: false },
        focus: ['mara'],
        moments: [{ who: 'mara', lands: 'watches', wants: '' }],
        settle: [{ rumor: 'new', action, at: 'input', finding: 'as_claimed', reason: 'the watch saw the theft', says }]
      }).plan.settle ?? []
    expect(decide(says)).toMatchObject([{ text: says }])
    expect(decide('Tobin, clean the gate. Mara, count the silver.')).toEqual([])
    expect(decide('Nobody said Tobin stole the silver.')).toEqual([])
  })
})

const check = (beats: Beat[], raw: object) => checkBookkeeping(fixture, yardScene(), turn(beats), parseBookkeeping(JSON.stringify(raw))!)

describe('consequences during the scene and at close', () => {
  it('6. rejects complete denials even when the proposed quotations include the negation', () => {
    const a = 'Tobin will never work for me.'
    const b = 'Mara will never be my master.'
    const state = played([say('mara', a), say('tobin', b)])
    expect(
      settleTies(fixture, state, [
        { by: 'mara', with: 'tobin', now: 'hand', line: a },
        { by: 'tobin', with: 'mara', now: 'master', line: b }
      ]).applied
    ).toEqual([])
  })

  it('6. refuses work ties from two quotes that both dropped never', () => {
    const offer = 'Tobin will work for me again.'
    const yes = 'Mara will be my master again.'
    const ties = (a: string, b: string) =>
      settleTies(fixture, played([say('mara', a), say('tobin', b)]), [
        { by: 'mara', with: 'tobin', now: 'apprentice', line: offer },
        { by: 'tobin', with: 'mara', now: 'master', line: yes }
      ]).applied
    expect(ties(offer, yes)).toHaveLength(1)
    expect(ties(offer.replace('will', 'will never'), yes.replace('will', 'will never'))).toEqual([])
  })

  it('6. cannot cite an unrelated witness or a line the reporting witness did not hear', () => {
    const line = 'I will hire you for good.'
    const state = played([say('odo', line), say('mara', line), say('tobin', 'I agree to work for you.')])
    state.scene!.turns[0]!.records!.private = [{ at: 2, to: ['odo'], words: line }]
    const result = settleTies(fixture, state, [
      { by: 'mara', with: 'tobin', now: 'apprentice', line },
      { by: 'tobin', with: 'mara', now: 'master', line }
    ])
    expect(result.applied).toEqual([])
  })

  it('7. keeps a second price but discards a genuine repeat', () => {
    const offers = (n: string) => {
      const lines = ['40', n].map((cost) => 'I offer ' + cost + ' coins for the red cart.')
      return check(
        lines.map((text) => say('mara', text)),
        {
          terms: lines.map((what, i) => ({ kind: 'offer', at: i + 1, what, words: what }))
        }
      ).terms.map((t) => t.what)
    }
    expect(offers('40')).toHaveLength(1)
    expect(offers('80')).toEqual(['I offer 40 coins for the red cart.', 'I offer 80 coins for the red cart.'])
  })

  it('8. rejects omitted qualifiers and reversed quotation fragments', () => {
    const terms = (text: string, words = 'I will ... accept a price of forty coins') =>
      check([say('mara', text)], { terms: [{ kind: 'offer', at: 1, what: 'I accept a price of forty coins', words }] }).terms
    expect(terms('I will accept a price of forty coins.')).toHaveLength(1)
    expect(terms('I will never accept a price of forty coins.')).toEqual([])
    expect(terms('I will accept a price of forty coins.', 'forty coins ... I will')).toEqual([])
  })

  it('8. cannot close an offer from a negative or conditional answer', () => {
    const offer = 'I offer 40 coins for the cart.'
    const terms = (answer: string) =>
      check([say('mara', offer), say('tobin', answer)], {
        terms: [
          { kind: 'offer', to: 'tobin', at: 1, words: offer, what: offer },
          { kind: 'accept', scope: 'whole', pending: false, at: 2, term: 'new', words: answer }
        ]
      }).terms.map((t) => t.kind)
    expect(terms('I accept.')).toEqual(['offer', 'accept'])
    expect(terms('I do not accept.')).toEqual(['offer'])
    expect(terms('I accept if you deliver it first.')).toEqual(['offer'])
  })

  const flagged = (input: string, line = 'You accept the job.') =>
    checkReply(parseReply('NARRATION: ' + line, []), turnPlan(), [], input, [], { alsoSpeaking: [] }).some(
      (x) => x.kind === 'player-action'
    )
  it('9. only narrates a choice the player made', () => {
    expect(flagged('I accept the job.')).toBe(false)
    expect(flagged('I nod.', 'You nod and accept the job.')).toBe(true)
    expect(flagged('I nod and agree to the job.', 'You nod and accept the job.')).toBe(false)
    expect(flagged('I agree to the price.')).toBe(true)
    expect(flagged('I decline the job.', 'You refuse the job.')).toBe(false)
    for (const input of [
      'I do not accept the job.',
      'What if I accept?',
      'Mara says “I accept.”',
      'If you pay, I accept.',
      'Mara accepts.'
    ])
      expect(flagged(input), input).toBe(true)
  })
  it('9. allows the supplied whisper to be described as asking the question', () => {
    expect(flagged('I whisper to Mara so nobody else hears. Where is the key?', 'A pipe drips as you ask it.')).toBe(false)
  })

  it('10. grants only discoveries actually described in the line', () => {
    const learn = (text: string) => {
      const beats = [say('mara', text)]
      const records = check(beats, {
        places: [{ at: 1, name: 'The Ferry Steps', words: text }],
        haunts: [{ who: 'Odo', place: 'Lamp Street', when: 'weekend mornings', at: 1, words: text }]
      })
      const before = applyTurn(fixture, yardScene(), turn(beats))
      const after = applyRecords(before, records)
      return [after.discovered.length > before.discovered.length, !!after.knownHaunts.odo?.includes(0)]
    }
    expect(learn('Odo works on Lamp Street on weekend mornings, near the Ferry Steps.')).toEqual([true, true])
    expect(learn('Look at the blue cart.')).toEqual([false, false])
    expect(learn('I saw Odo on Lamp Street once.')).toEqual([false, false])
  })

  it('11. a question matched on fallback cannot suppress a later answer', () => {
    const fact = { id: 'knowledge.gate.1', text: 'The north gate opens at midnight.', source: 'knowledge' as const, unheard: true }
    const written = {
      ...turn([say('mara', 'Are you sure the north gate opens at midnight?')]),
      plan: turnPlan({ pools: { mara: [fact] } })
    }
    const scene = yardScene()
    const fallback = planBookkeeping(fixture, scene, written)
    expect(fallback.unaudited).toBe(true)
    expect(applyRecords(applyTurn(fixture, scene, written), fallback).scene!.told).not.toContain(fact.id)
  })
})
