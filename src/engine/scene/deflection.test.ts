import { describe, expect, it } from 'vitest'
import type { GameState } from '@engine/state'
import { fixture, withKept, yardScene } from '@tests/fixture'
import { scenePlan, turnPlan } from '@tests/scenePlan'
import { deflectionProblems, deflections, givesAway, scrubbed } from './deflection'
import { buildSceneWriterPrompt } from './sceneWriter'
import type { TurnPlan } from './planShape'

// Milestone 6.6 task 3 (knowledge pool design §10.2): a deflecting keeper's writer gets the safe topic, and nothing else
// in the brief or the prose may give away what is kept.
const ASK = 'Is there a second ledger, Mara?'
const deflecting = (state: GameState, wants = 'to close the subject', input = ASK): TurnPlan =>
  scenePlan(fixture, state, input, {
    player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
    focus: ['mara'],
    moments: [{ who: 'mara', lands: 'the question she dreads', wants }],
    pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'deflect' }]
  }).plan
const beat = (speaker: string, text: string) => ({ kind: 'dialogue' as const, speaker, text })

describe('what would give a deflected secret away', () => {
  it('is the entry’s words nobody has said, never the topic’s, the people here, or what is on screen', () => {
    const [d] = deflections(fixture, yardScene(), deflecting(yardScene()), ASK)
    expect(d).toMatchObject({ id: 'mara.two-books', keeper: 'mara', topic: 'clerical duties' })
    // "second" and "ledger" were just said, so they give nothing away; where it is kept does.
    expect(d!.words.has('ledger')).toBe(false)
    expect([...d!.words]).toEqual(expect.arrayContaining(['tally', 'office', 'floor']))
    expect(givesAway(d!, 'Mara keeps her eyes on the gate.')).toBeUndefined()
    expect(givesAway(d!, 'Something under the tally office floor.')).toBe('tally, office, floor')
  })

  it('is nothing when nobody deflects: a lie or a partial truth is built around what is kept', () => {
    const lying = {
      ...deflecting(yardScene()),
      pressures: deflecting(yardScene()).pressures.map((p) => ({ ...p, approach: 'lie' as const }))
    }
    expect(deflections(fixture, yardScene(), lying, ASK)).toEqual([])
    expect(deflections(fixture, yardScene(), turnPlan(), ASK)).toEqual([])
  })

  it('counts one of the entry’s own names alone, since an allowed name can still point at what is kept', () => {
    const content = withKept(fixture, 'mara', [
      {
        id: 'watch-favor',
        text: 'Mara owes the Ward Watch a favor for looking away.',
        short: 'Mara owes a favor.',
        keywords: ['owe'],
        topic: 'an obligation'
      }
    ])
    const state = yardScene()
    const plan = scenePlan(content, state, 'Do you owe anyone, Mara?', {
      player_action: { doing: 'asks Mara about debts', uncertain: false },
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'a pointed question', wants: 'to change the subject' }],
      pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.watch-favor', touched: 'owe', approach: 'deflect' }]
    }).plan
    const [d] = deflections(content, state, plan, 'Do you owe anyone, Mara?')
    expect(givesAway(d!, 'She would rather the Watch never came up.')).toBe('watch')
  })
})

describe('what doesn’t give it away (2026-12-17 writer replay)', () => {
  const content = withKept(fixture, 'mara', [
    {
      id: 'gate-night',
      text: "Mara once broke procedure at the Ward Watch's gate and a porter got hurt. That's why she won't open it after dark.",
      short: 'Mara broke procedure once.',
      keywords: ['procedure'],
      topic: 'a hard memory'
    }
  ])
  // What the player says is on screen: "open" gives nothing away once they've said it.
  const input = 'Why won’t you open the gate after closing? It’s only procedure, Mara.'
  const plan = scenePlan(content, yardScene(), input, {
    player_action: { doing: 'presses Mara', uncertain: false },
    focus: ['mara'],
    moments: [{ who: 'mara', lands: 'an old wound', wants: 'to drop it' }],
    pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.gate-night', touched: 'procedure', approach: 'deflect' }]
  }).plan
  const [d] = deflections(content, yardScene(), plan, input)

  it('is an everyday word or a contraction, which a sentence can share with the secret and still say nothing', () => {
    expect(givesAway(d!, "That's why she won't open it.")).toBeUndefined()
    expect(givesAway(d!, 'Feels dread: the last time, a porter got hurt.')).toBe('porter, hurt')
  })

  it('is one word of a longer name; the whole name, or another name the codex gives the same thing, still is', () => {
    expect(givesAway(d!, 'A ward bell rings somewhere.')).toBeUndefined()
    expect(givesAway(d!, 'She would rather the Ward Watch stayed out of it.')).toBe('ward watch')
  })

  it('takes one clause of a list out, never the list', () => {
    const { text } = scrubbed('# Avoid\nnaming the Ward Watch; naming the second ledger', [d!])
    expect(text).toBe('# Avoid\nnaming the second ledger')
  })
})

describe('the writer’s brief', () => {
  it('loses a sentence that gives it away, keeping the rest of the line and its label', () => {
    const [d] = deflections(fixture, yardScene(), deflecting(yardScene()), ASK)
    const { text, removed } = scrubbed(
      '# What each person brings\n- Mara: Wants to keep the tally office floor out of it. Feels wary.\n- Tobin: Under the tally office floor.',
      [d!]
    )
    expect(text).toBe('# What each person brings\n- Mara: Feels wary.')
    expect(removed).toEqual(['Wants to keep the tally office floor out of it.', 'Under the tally office floor.'])
    expect(scrubbed('- Mara: Feels wary.', [])).toEqual({ text: '- Mara: Feels wary.', removed: [] })
  })

  it('carries the safe topic and none of what is kept, wherever the director put it', () => {
    const state = yardScene()
    const plan = deflecting(state, 'to keep anyone from looking under the tally office floor')
    const { user } = buildSceneWriterPrompt(fixture, state, plan, ASK)
    expect(user).toContain('Underneath, Mara is keeping something about clerical duties, and knows what it is.')
    expect(user).not.toMatch(/tally office|under the floor/)
    // Told to lie, the writer needs the content, and the brief keeps it.
    const lying = { ...plan, pressures: plan.pressures.map((p) => ({ ...p, approach: 'lie' as const })) }
    expect(buildSceneWriterPrompt(fixture, state, lying, ASK).user).toContain('tally office')
  })
})

describe('the prose', () => {
  it('does not let the keeper or narration validate a complete guess during deflection', () => {
    const state = yardScene()
    const claim = 'A second ledger records what the yard really takes in'
    const input = claim + '?'
    const plan = deflecting(state, 'to change the subject', input)
    const beats = [beat('mara', claim + '.'), { kind: 'narration', text: claim + '.' }, beat('mara', 'What ledger?')]
    expect(deflectionProblems(fixture, state, plan, input, { beats } as never).map((p) => p.beat)).toEqual([1, 2])
  })
  it('sends back the keeper’s line or the narration that gives it away, never another speaker’s', () => {
    const state = yardScene()
    const plan = deflecting(state)
    const problems = (beats: { kind: 'dialogue' | 'narration'; speaker?: string; text: string }[]) =>
      deflectionProblems(fixture, state, plan, ASK, { beats } as never)
    expect(problems([beat('mara', 'Ledgers? We keep one. Ask the clerk.')])).toEqual([])
    expect(problems([beat('mara', 'It is under the tally office floor, if you must know.')])).toEqual([
      expect.objectContaining({ kind: 'kept-secret', beat: 1, text: 'tally, office, floor' })
    ])
    expect(problems([{ kind: 'narration', text: 'Her eyes go to the tally office floor.' }])).toHaveLength(1)
    // Someone else telling it is play, recorded by the bookkeeper; the ownership check covers who could know it.
    expect(problems([beat('tobin', 'It is under the tally office floor.')])).toEqual([])
  })

  it('lets the scene say again what it already said', () => {
    const said = { ...yardScene() }
    said.scene = { ...said.scene!, summary: 'Tobin said the tally office floor creaks.' }
    const plan = deflecting(said)
    expect(deflectionProblems(fixture, said, plan, ASK, { beats: [beat('mara', 'The tally office floor creaks, yes.')] } as never)).toEqual(
      []
    )
  })
})
