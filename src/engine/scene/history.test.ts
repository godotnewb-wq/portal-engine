import { describe, expect, it } from 'vitest'
import { BookkeepingSchema, createInitialState, startScene, type Beat, type Bookkeeping, type GameState } from '@engine/state'
import { fixture } from '@tests/fixture'
import { scenePlan, turnPlan } from '@tests/scenePlan'
import { checkBookkeeping, planBookkeeping, type WrittenBookkeeping } from './bookkeeper'
import { historyLines } from './context'
import { parseReply } from './beats'
import { applyRecords, applyTurn } from './turn'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { buildSceneWriterPrompt } from './sceneWriter'

// Shared history (knowledge pool design §7, decision 2026-12-11; director writer, bounded improvisation; Milestone 6.6
// task 4c): one account of an observable event for everyone who was there, and only the words delivered support recall.

const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const ASK = 'How long have you two known each other?'
const yard = (): GameState => startScene(fixture, createInitialState(fixture, 1), 'the-yard', ['mara', 'tobin', 'odo'])
const focus = (...who: string[]) => ({
  player_action: { doing: 'asks', uncertain: false },
  focus: who,
  moments: who.map((w) => ({ who: w, lands: 'a question about the old days', wants: '' }))
})
const reply = (history: WrittenBookkeeping['history']): WrittenBookkeeping => ({
  secrets: [],
  facts: [],
  terms: [],
  changed: '',
  moods: [],
  checks: [],
  places: [],
  haunts: [],
  private: [],
  history
})
const written = (beats: Beat[], input = ASK) => ({ id: 't1', input, beats, plan: turnPlan() })
const played = (state: GameState, beats: Beat[], records: Partial<Bookkeeping>): GameState =>
  applyRecords(
    applyTurn(fixture, state, { ...written(beats), tags: parseReply('', []).tags, dice: 1 }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )
const STAIRS = 'Tobin hauled me out of the flooded cellar the winter the yard opened.'

describe('a past event the director plans', () => {
  it('is one per person in focus, with the others there named as people of the pack, never the player', () => {
    const { plan, corrections } = scenePlan(fixture, yard(), ASK, {
      ...focus('mara'),
      history: [
        {
          who: 'mara',
          with: ['Tobin', 'player', 'nobody'],
          event: 'Tobin pulled Mara out of the flooded cellar the winter the yard opened.'
        },
        { who: 'mara', with: [], event: 'A second story.' },
        { who: 'odo', with: [], event: 'Odo sold the yard its first lamps.' }
      ]
    })
    expect(plan.history).toEqual([
      { who: 'mara', with: ['tobin'], event: 'Tobin pulled Mara out of the flooded cellar the winter the yard opened.' }
    ])
    expect(corrections).toEqual(
      expect.arrayContaining([
        "mara's past event: the player's past is theirs to tell; left them out",
        `mara's past event: "nobody" is no one known; left out`,
        "dropped mara's second past event: one each",
        'dropped the past event for "odo": not in focus'
      ])
    )
  })

  it('is never a secret', () => {
    const { plan, corrections } = scenePlan(fixture, yard(), ASK, {
      ...focus('tobin'),
      history: [{ who: 'tobin', with: [], event: 'Tobin let someone into the yard after closing last week.' }]
    })
    expect(plan.history).toBeUndefined()
    expect(corrections.join(' | ')).toMatch(/dropped tobin's past event .*: it says a secret/)
  })

  it('reaches the writer as one account for everyone who was there', () => {
    const state = yard()
    const { plan } = scenePlan(fixture, state, ASK, {
      ...focus('mara', 'tobin'),
      history: [{ who: 'mara', with: ['tobin'], event: 'Tobin pulled Mara out of the flooded cellar the winter the yard opened.' }]
    })
    const user = buildSceneWriterPrompt(fixture, state, plan, ASK).user
    expect(user).toContain(
      '# Their past, if it comes up (one account for everyone who was there: each may tell it their own way or disagree about why, never as a different event; told only when the conversation asks for it)\n- Mara, with Tobin: Tobin pulled Mara out of the flooded cellar the winter the yard opened.'
    )
  })
})

describe('a past event told on screen', () => {
  const beats = [say('mara', STAIRS), narrate('Tobin snorts.'), say('tobin', 'You were in up to your neck, Kit.')]

  it("is recorded from the line that told it, with who the teller says was there; narration is nobody's past", () => {
    const records = checkBookkeeping(
      fixture,
      yard(),
      written(beats),
      reply([
        {
          at: 1,
          with: ['Tobin', 'Kit', 'Wren the stranger'],
          event: 'Tobin pulled Mara out of a flooded cellar.',
          words: 'Tobin hauled me out of the flooded cellar'
        },
        { at: 2, with: [], event: 'Tobin snorted.', words: 'Tobin snorts' },
        { at: 3, with: ['mara'], event: 'Mara was in deep water.', words: 'not in the line' },
        { at: 3, with: [], event: '', words: 'up to your neck' }
      ])
    )
    expect(records.history).toEqual([
      {
        at: 1,
        by: 'mara',
        with: ['tobin'],
        event: 'Tobin pulled Mara out of a flooded cellar.',
        words: 'Tobin hauled me out of the flooded cellar'
      }
    ])
    expect(records.refused).toEqual([
      "history 1: only the player tells the player's past; left them out",
      'history 1: "Wren the stranger" is no one known; left out',
      "history 2: narration is nobody's past",
      `history 3: "not in the line" isn't in line 3`,
      'history 3: no event given'
    ])
  })

  it("takes the player's own past from the player's words, and nothing from the plan alone", () => {
    const records = checkBookkeeping(
      fixture,
      yard(),
      written(beats, 'Mara and I met on the night ferry, years back.'),
      reply([
        { at: 'player', with: ['Mara'], event: 'The player met Mara on the night ferry.', words: 'Mara and I met on the night ferry' }
      ])
    )
    expect(records.history).toEqual([
      {
        at: 'player',
        by: 'player',
        with: ['mara'],
        event: 'The player met Mara on the night ferry.',
        words: 'Mara and I met on the night ferry'
      }
    ])
    expect(
      planBookkeeping(fixture, yard(), { ...written(beats), plan: turnPlan({ history: [{ who: 'mara', with: ['tobin'], event: 'x' }] }) })
        .history
    ).toEqual([])
  })

  it('reaches later turns in the words delivered, with who heard it when not everyone here did', () => {
    const told = played(yard(), [say('mara', STAIRS)], {
      history: [
        { at: 1, by: 'mara', with: ['tobin'], event: 'A rescue (a label only).', words: 'Tobin hauled me out of the flooded cellar' }
      ]
    })
    expect(historyLines(fixture, told)).toEqual(['- Mara, who was there with Tobin: "Tobin hauled me out of the flooded cellar"'])
    expect(buildSceneDirectorPrompt(fixture, told, 'And then?').user).toContain(
      '# Past events told this scene (what happened stays as told; anyone else who was there may remember it differently, never as a different event)\n- Mara, who was there with Tobin: "Tobin hauled me out of the flooded cellar"'
    )
    expect(buildSceneWriterPrompt(fixture, told, turnPlan(), 'And then?').user).toContain(
      '- Mara, who was there with Tobin: "Tobin hauled me out of the flooded cellar"'
    )
    const aside = played(yard(), [say('mara', STAIRS)], {
      history: [{ at: 1, by: 'mara', with: ['tobin'], event: 'A rescue.', words: 'Tobin hauled me out of the flooded cellar' }],
      private: [{ at: 1, to: ['player'], words: '' }]
    })
    expect(historyLines(fixture, aside)).toEqual([
      '- Mara, who was there with Tobin: "Tobin hauled me out of the flooded cellar" (heard by Mara and Kit only)'
    ])
  })
})
