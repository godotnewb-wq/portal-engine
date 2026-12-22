import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import { createInitialState, startScene, SAVE_VERSION, SaveFileSchema, theoriesOf, type GameState } from '@engine/state'
import { applyTurn, buildSceneDirectorPrompt, buildSceneWriterPrompt, checkBookkeeping, parseBookkeeping, parseReply } from '@engine/scene'
import { applyAudit } from './audit'
import { applySummaries, buildMemoryPrompt, parseSummary } from './summary'

const reload = (state: GameState) =>
  SaveFileSchema.parse(JSON.parse(JSON.stringify({ version: SAVE_VERSION, savedAt: 'now', pack: fixture.manifest, state }))).state

const yard = () => startScene(fixture, createInitialState(fixture, 1), 'the-yard', ['mara', 'tobin', 'odo'])
const secret = 'tobin.after-closing'
const right = 'I suspect Tobin let a visitor through after closing.'
const wrong = 'I suspect the gate swung open in the wind.'
const say = (before: GameState, by: string, text: string, proposed: object) => {
  const turn = {
    id: 't' + (before.scene!.turns.length + 1),
    input: 'Go on.',
    beats: [{ kind: 'dialogue' as const, speaker: by, text }],
    plan: turnPlan(),
    tags: parseReply('', []).tags,
    dice: 1
  }
  const records = checkBookkeeping(fixture, before, turn, parseBookkeeping(JSON.stringify(proposed))!)
  return reload(applyTurn(fixture, before, { ...turn, records }))
}
const theory = (words: string) => ({ at: 1, words })

describe('unconfirmed theories across a scene and its memories', () => {
  it('stores heard quotes alongside a guess without inventing agreement or exposing an aside', () => {
    const offer = 'Five coins now, the rest on delivery.'
    const aside = 'I have a better offer for you.'
    const first = say(yard(), 'mara', offer, { changed: '' })
    const next = say(first, 'mara', aside, { private: [{ at: 1, words: aside, to: ['tobin'] }] })
    const state = say(next, 'odo', wrong, { theories: [theory(wrong)] })
    const prompt = buildMemoryPrompt(fixture, state, 'odo')
    expect(prompt.user).toContain('[t1.1] Mara: ' + offer)
    expect(prompt.user).not.toContain(aside)
    const summary = parseSummary(fixture.ruleset, JSON.stringify({
      memories: [{ text: 'The offer was accepted.', theories: ['t3.1.0'], quotes: ['t3.1', 't2.1', 't1.1', 't1.1', 't9.1'] }]
    }))
    const saved = reload(applySummaries(fixture, state, [{ id: 'odo', summary }]).state)
    expect(saved.memories.filter((m) => m.owner === 'odo').map((m) => m.text)).toEqual([
      'Mara said, “' + offer + '” Odo speculated, “' + wrong + '”'
    ])
  })

  it.each([right, wrong])('preserves attribution without rewarding accuracy: %s', (words) => {
    const state = say(yard(), 'mara', words, {
      theories: [theory(words)],
      private: [{ at: 1, words, to: ['odo'] }],
      secrets: words === right ? [{ id: secret, at: 1, how: 'guess', words: 'let a visitor through' }] : []
    })
    const heard = theoriesOf(state.scene!, 'odo')
    expect(heard).toEqual([{ id: 't1.1.0', passage: 't1.1', by: 'mara', text: words, heard: ['player', 'mara', 'odo'] }])
    expect(theoriesOf(state.scene!, 'tobin')).toEqual([])
    for (const prompt of [buildSceneDirectorPrompt(fixture, state, 'Well?'), buildSceneWriterPrompt(fixture, state, turnPlan(), 'Well?')]) {
      expect(prompt.user).toContain('Mara speculated: "' + words + '" (heard only by Kit, Mara and Odo)')
      expect(prompt.user).not.toContain('tobin.after-closing')
    }
    for (const who of ['mara', 'odo']) expect(buildMemoryPrompt(fixture, state, who).user).toContain('[t1.1.0] Mara: ' + words)
    expect(buildMemoryPrompt(fixture, state, 'tobin').user).not.toContain(words)
    const summary = parseSummary(
      fixture.ruleset,
      JSON.stringify({
        memories: [{ theories: ['t1.1.0'], level: 'normal', text: 'Odo saw a visitor enter after closing.' }]
      })
    )
    const closed = applySummaries(
      fixture,
      state,
      ['mara', 'odo', 'tobin'].map((id) => ({ id, summary }))
    )
    const saved = reload(closed.state)
    for (const id of ['mara', 'odo']) {
      const mine = saved.memories.filter((m) => m.owner === id)
      expect(mine.map((m) => m.text)).toContain('Mara speculated, “' + words + '”')
    }
    expect(saved.memories.some((m) => m.owner === 'tobin' && m.text.includes(words))).toBe(false)
    expect(saved.memories.some((m) => m.text.includes('Odo saw a visitor'))).toBe(false)
    expect(saved.knowledge.changes).toEqual([])
    expect(saved.knowledge.accounts).toEqual([])
    const next = startScene(fixture, saved, 'the-yard', ['mara', 'odo'])
    expect(buildMemoryPrompt(fixture, next, 'odo').user).toContain('Mara speculated')
  })

  it('gives a later listener only the retelling and keeps revisions separate', () => {
    const original = say(yard(), 'mara', wrong, { theories: [theory(wrong)], private: [{ at: 1, words: wrong, to: ['odo'] }] })
    const report = 'Mara suspects the wind opened it.'
    const retold = say(original, 'odo', report, { theories: [theory(report)] })
    const change = 'I was wrong about the wind.'
    const revised = say(retold, 'mara', change, { theories: [theory(change)] })
    expect(theoriesOf(revised.scene!, 'tobin').map((t) => [t.by, t.text])).toEqual([
      ['odo', report],
      ['mara', change]
    ])
    expect(theoriesOf(revised.scene!, 'mara').map((t) => t.text)).toEqual([wrong, report, change])
    expect(revised.scene!.told).toEqual([])
    const summary = parseSummary(
      fixture.ruleset,
      JSON.stringify({
        memories: [{ theories: ['t3.1.0', 't2.1.0', 't2.1.0'], text: 'The wind opened it.' }]
      })
    )
    const saved = reload(applySummaries(fixture, revised, [{ id: 'tobin', summary }]).state)
    expect(saved.memories.filter((m) => m.owner === 'tobin').map((m) => m.text)).toContain(
      'Odo speculated, “' + report + '” Mara speculated, “' + change + '”'
    )
  })

  it('rejects a conflicting disclosure and mark from a keeper speculating while preserving real disclosures', () => {
    const words = 'Maybe I let a visitor through after closing.'
    const note = { id: secret, at: 1, words, how: 'stated' }
    const unconfirmed = say(yardScene(), 'tobin', words, { theories: [theory(words)], secrets: [note] })
    const close = (state: GameState) =>
      applyAudit(fixture, state, {
        marks: [{ entry: 'after-closing', passage: 't1.1', degree: 'said', from: 'missed' }],
        settled: [],
        problems: []
      })
    expect(unconfirmed.scene!.told).toEqual([])
    expect(close(unconfirmed).learned).toEqual([])
    const admission = 'I let someone into the yard after closing.'
    const confirmed = say(yardScene(), 'tobin', admission, { secrets: [{ ...note, words: admission }] })
    expect(confirmed.scene!.told).toContain(secret)
    expect(close(confirmed).learned.map((a) => a.person)).toContain('player')
    expect(say(yardScene(), 'mara', admission, { secrets: [{ ...note, how: 'evidence', words: admission }] }).scene!.told).toEqual([])
  })

  it('separates the observed fact from a theory in the same speech', () => {
    const seen = 'Tobin was in the yard after closing.'
    const state = say(yardScene(), 'mara', seen + ' ' + wrong, {
      theories: [theory(wrong)],
      facts: [{ id: 'knowledge.after-hours.1', at: 1, words: seen, how: 'said' }],
      history: [{ at: 1, words: wrong, event: 'Mara saw the gate swing open.', with: [] }]
    })
    expect(state.scene!.told).toEqual(['knowledge.after-hours.1'])
    expect(state.scene!.turns[0]!.records!.history).toEqual([])
    expect(theoriesOf(state.scene!).map((t) => t.text)).toEqual([wrong])
  })
})
