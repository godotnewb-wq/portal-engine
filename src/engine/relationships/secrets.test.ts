import { describe, expect, it } from 'vitest'
import { entryById, knows } from '@engine/codex'
import { characterById, type Pack } from '@engine/pack'
import {
  applyRecords,
  applyTurn,
  buildBriefs,
  canSay,
  knowerIn,
  parseReply,
  sceneFacts,
  settlePlan,
  turnLore,
  type TurnPlan
} from '@engine/scene'
import { BookkeepingSchema, GameStateSchema, startScene, type Bookkeeping, type GameState } from '@engine/state'
import type { CheckResult } from '@engine/rules'
import { fixture as legacy } from '@tests/legacyCodex'
import { fixture, yardScene } from '@tests/fixture'
import { scenePlan } from '@tests/scenePlan'
import { applySummaries, buildMemoryPrompt, plainSummary, type Summary } from './summary'

// Milestone 4b, task 5b: secrets learned in play, who knows them, and dormant secrets (decided 2026-11-13).
const ASK = 'Tobin, who did you let in?'
/** A scene plan with these people in focus. */
const focus = (...who: string[]) => ({
  player_action: { doing: 'asks', uncertain: false },
  focus: who,
  moments: who.map((w) => ({ who: w, lands: 'a question', wants: 'to answer' }))
})
const plan = (raw: object, state = yardScene(), input = ASK) => scenePlan(fixture, state, input, raw).plan
const said = (state: GameState, p: TurnPlan, speaker: string) =>
  applyTurn(fixture, state, {
    id: 't1',
    input: ASK,
    plan: p,
    beats: [{ kind: 'dialogue', speaker, text: 'x' }],
    tags: parseReply('', []).tags,
    dice: 1
  })
/** A turn where the bookkeeper read `by` saying their secret `id` aloud, in front of `to`. */
const outBy = (state: GameState, by: string, id: string, to: string[]) =>
  applyRecords(said(state, plan(focus(by), state), by), {
    ...BookkeepingSchema.parse({ source: 'bookkeeper' }),
    out: [{ secret: id, by, at: 1, words: 'x', how: 'confirmed', to }]
  })
const end = (state: GameState, id: string, over: Partial<Summary>) =>
  applySummaries(fixture, state, [{ id, summary: { ...plainSummary(fixture, state, id), ...over } }])
const tells = (state = yardScene()) => outBy(state, 'tobin', 'tobin.after-closing', ['mara'])

// Since milestone 4c (decisions J–L, 2026-11-18, user) a secret comes out through the turn's records; since Milestone
// 5 task 9 only the bookkeeper's: the plan's records, when it fails, never bring one out. The bookkeeper's own rules are
// tested in @engine/scene's bookkeeper.test.ts.
describe('a secret coming out on screen', () => {
  const run = (p: TurnPlan, text = 'x', input = ASK, state = yardScene()) => {
    const next = applyTurn(fixture, state, {
      id: 't1',
      input,
      plan: p,
      beats: text ? [{ kind: 'dialogue', speaker: 'tobin', text }] : [],
      tags: parseReply('', []).tags,
      dice: 1
    })
    return { exposed: next.scene!.turns.at(-1)!.exposed ?? [], told: next.scene!.told }
  }
  const none = { exposed: [], told: [] }
  const out = { exposed: [{ secret: 'tobin.after-closing', to: ['mara'] }], told: ['tobin.after-closing'] }

  it('never comes out on the plan’s records alone, whoever says what', () => {
    expect(run(plan(focus('tobin')), 'Fine. I let someone in after closing.')).toEqual(none)
    const text = fixture.characters.find((c) => c.id === 'tobin')!.secrets[0]!.text
    const knowing = { ...yardScene(), facts: { tobin: [text] } }
    expect(run(plan(focus('mara'), knowing), '', 'Mara, Tobin let someone in after closing.', knowing)).toEqual(none)
    expect(said(yardScene(), plan(focus('tobin')), 'tobin').scene!.turns[0]!.records).toMatchObject({ source: 'plan', unaudited: true })
  })

  it('a reading check that sees through someone keeping one shows that something is hidden, never what', () => {
    const input = 'Mara, is there a second ledger?'
    const p = plan(
      {
        player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
        checks: [{ id: 'look', who: 'tobin', skill: 'notice', target: 'mara', stakes: 'sees she is lying' }],
        focus: ['mara'],
        moments: [{ who: 'mara', lands: 'the question she dreads', wants: 'to close it down' }],
        pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }]
      },
      yardScene(),
      input
    )
    const settled = settlePlan(fixture, yardScene(), {
      ...p,
      checks: p.checks.map((c) => ({ ...c, result: { degree: 'success', natural: 15, total: 15, dc: 13 } as CheckResult }))
    })
    expect(settled.reads).toMatchObject([{ by: 'tobin', target: 'mara', hiding: true }])
    const next = applyTurn(fixture, yardScene(), {
      id: 't1',
      input,
      plan: settled,
      beats: [{ kind: 'dialogue', speaker: 'mara', text: 'One book.' }],
      tags: parseReply('', []).tags,
      dice: 1
    })
    expect(next.scene!.turns[0]!.exposed).toBeUndefined()
    expect(buildMemoryPrompt(fixture, next, 'tobin').user).toMatch(
      /Tobin saw through to what Mara really felt: .*, and saw that Mara was hiding something, though not what\./
    )
  })

  it('takes the bookkeeper’s records in place of the plan’s, and the same records twice change nothing', () => {
    const quiet = applyTurn(fixture, yardScene(), {
      id: 't1',
      input: ASK,
      plan: plan(focus('tobin')),
      beats: [{ kind: 'dialogue', speaker: 'tobin', text: 'I let her in, all right?' }],
      tags: parseReply('', []).tags,
      dice: 1
    })
    const records: Bookkeeping = {
      ...BookkeepingSchema.parse({ source: 'bookkeeper' }),
      out: [{ secret: 'tobin.after-closing', by: 'tobin', at: 1, words: 'I let her in', how: 'confirmed', to: ['mara'] }],
      terms: [{ kind: 'offer', term: 'term.1', what: 'three pennies', by: 'tobin', at: 1, words: '' }]
    }
    const once = applyRecords(quiet, records)
    expect(once.scene!.told).toEqual(['tobin.after-closing'])
    expect(once.scene!.turns[0]).toMatchObject({
      exposed: out.exposed,
      toldSecrets: ['tobin.after-closing'],
      records: { source: 'bookkeeper' }
    })
    expect(once.scene!.terms).toEqual([{ id: 'term.1', by: 'tobin', what: 'three pennies', turn: 't1', status: 'open' }])
    expect(applyRecords(once, records)).toEqual(once)
    // Records that take it back (a second reading of the turn, say) undo what the first had added.
    const back = applyRecords(once, BookkeepingSchema.parse({ source: 'bookkeeper' }))
    expect(back.scene!.told).toEqual([])
    expect(back.scene!.turns[0]!.exposed).toBeUndefined()
  })
})

describe('learning a secret', () => {
  const told = tells()

  it('offers the summary what came out in front of them, and keeps what they took in as a memory of at least Normal with the secret', () => {
    expect(buildMemoryPrompt(fixture, told, 'mara').user).toContain(
      "- Other people's secrets that came out in front of Mara this scene:\n  - [tobin.after-closing] Tobin: Tobin let someone into the yard after closing."
    )
    expect(buildMemoryPrompt(fixture, told, 'mara').system).toContain(
      "- heard: every one of the other people's secrets listed as coming out in front of Mara"
    )
    expect(buildMemoryPrompt(fixture, told, 'tobin').system).not.toContain('- heard:')
    const { state, reports } = end(told, 'mara', {
      memories: [{ text: 'A long night.', level: 'fleeting', why: '' }],
      heard: [
        { id: 'tobin.after-closing', memory: 'Tobin let someone in after closing.' },
        { id: 'tobin.made-up', memory: 'x' }
      ]
    })
    expect(state.memories.map((m) => [m.id, m.level, m.secret, m.about])).toEqual([
      ['mara.m1', 'fleeting', undefined, ['player', 'tobin']],
      ['mara.m2', 'normal', 'tobin.after-closing', ['tobin']]
    ])
    expect(reports[0]!).toMatchObject({
      heard: ['tobin.after-closing'],
      memoryNotes: ['heard "tobin.made-up": it didn\'t come out in front of them this scene']
    })
    // Once learned, it isn't offered again.
    const again = tells(state.scene ? state : startScene(fixture, state, 'the-yard', ['mara', 'tobin']))
    expect(buildMemoryPrompt(fixture, again, 'mara').user).not.toContain("Other people's secrets")
  })

  it('teaches it to everyone present even when the summary leaves it out of heard (decided 2026-11-16)', () => {
    const { state, reports } = end(told, 'mara', { memories: [{ text: 'A long night.', level: 'fleeting', why: '' }], heard: [] })
    expect(state.memories.map((m) => [m.level, m.secret, m.text])).toEqual([
      ['fleeting', undefined, 'A long night.'],
      ['normal', 'tobin.after-closing', "Mara learned Tobin's secret: Tobin let someone into the yard after closing."]
    ])
    expect(reports[0]!).toMatchObject({
      heard: ['tobin.after-closing'],
      memoryNotes: ['heard "tobin.after-closing": left out of the summary, learned all the same']
    })
    // A failed summary call (the plain summary) learns it too.
    expect(end(told, 'mara', {}).state.memories.some((m) => m.secret === 'tobin.after-closing')).toBe(true)
  })

  it('carries a linked secret’s codex pointer, so the knowledge filter counts the learner, and the knowledge outlasts recall', () => {
    // Mara warm enough toward the player to tell it (her secret's disclosure minimums).
    const base = { ...yardScene(), meters: { ...yardScene().meters, mara: { warmth: 9, bond: 9 } } }
    const exposed = outBy(base, 'mara', 'mara.two-books', ['tobin'])
    const fixture = legacy
    const { state } = applySummaries(fixture, exposed, [
      {
        id: 'tobin',
        summary: { ...plainSummary(fixture, exposed, 'tobin'), heard: [{ id: 'mara.two-books', memory: 'Mara keeps a second ledger.' }] }
      }
    ])
    const learned = state.memories.find((m) => m.secret === 'mara.two-books')!
    expect(learned.codex).toBe('faction.guild.second-ledger')
    const entry = entryById(fixture.codex, 'faction.guild.second-ledger')!
    const tobin = characterById(fixture, 'tobin')!
    expect(knows(fixture.setting, entry, knowerIn(state, tobin))).toBe(true)
    expect(knows(fixture.setting, entry, knowerIn({ ...state, memories: state.memories.filter((m) => m !== learned) }, tobin))).toBe(false)
    const faded = { ...state, memories: state.memories.map((m) => (m === learned ? { ...m, inRecall: false } : m)) }
    expect(knows(fixture.setting, entry, knowerIn(faded, tobin))).toBe(true)
  })
})

describe('after a save and reload (acceptance 8)', () => {
  it('lets the learner use the secret when it comes up, holder here or not, with no kept-secret cue, and nobody else', () => {
    const { state } = end(tells(), 'mara', { heard: [{ id: 'tobin.after-closing', memory: 'Tobin let someone in.' }] })
    const reloaded = GameStateSchema.parse(JSON.parse(JSON.stringify(state)))
    // A scene with Mara and without Tobin: she can say it, and her brief brings it in when the player asks about it.
    const alone = startScene(fixture, reloaded, 'the-yard', ['mara'])
    const fact = sceneFacts(fixture, alone).find((f) => f.id === 'tobin.after-closing')!
    expect(fact).toMatchObject({ owner: 'tobin', knownBy: ['mara'] })
    expect(canSay(alone.scene!, fact, 'mara')).toBe(true)
    const briefs = buildBriefs(fixture, alone, 'Who came into the yard after closing?')
    expect(briefs.details.find((d) => d.id === 'mara:tobin.after-closing')).toMatchObject({
      kind: 'knows',
      rank: 'answer',
      text: "[tobin.after-closing] Learned Tobin's secret: Tobin let someone into the yard after closing."
    })
    expect(briefs.sheets['mara']).not.toContain('Secret [tobin.after-closing]')
    // Tobin, who never learned Mara's, gains nothing.
    const other = startScene(fixture, reloaded, 'the-yard', ['tobin'])
    expect(sceneFacts(fixture, other).some((f) => f.id === 'mara.two-books')).toBe(false)
  })

  it('keeps a secret on the holder’s sheet only from those here who don’t know it', () => {
    const { state } = end(tells(), 'mara', { heard: [{ id: 'tobin.after-closing', memory: 'Tobin let someone in.' }] })
    const scene = startScene(fixture, state, 'the-yard', ['mara', 'tobin'])
    const line = (s: GameState) =>
      buildBriefs(fixture, s, 'Evening.')
        .sheets['tobin']!.split('\n')
        .find((l) => l.includes('tobin.after-closing'))
    expect(line(scene)).toMatch(/Already known to Mara\.$/)
    // Once the player knows it too, everyone here does: it costs no cue.
    expect(line({ ...scene, facts: { tobin: ['Tobin let someone into the yard after closing.'] } })).toBeUndefined()
  })
})

describe('dormant secrets (acceptance 9)', () => {
  // A variant where Mara holds two secrets and the sheet shows one.
  const two: Pack = {
    ...fixture,
    ruleset: { ...fixture.ruleset, codex: { ...fixture.ruleset.codex, activeSecrets: 1 } },
    characters: fixture.characters.map((c) =>
      c.id === 'mara'
        ? {
            ...c,
            secrets: [
              ...c.secrets,
              { id: 'dockmaster', text: 'Mara owes the dockmaster a favor.', tell: 'Changes the subject', keywords: ['dockmaster'] }
            ]
          }
        : c
    )
  }
  const sheet = (s: GameState, input = 'Evening.') => buildBriefs(two, s, input, turnLore(two, s, input)).sheets['mara']!
  const shownIds = (s: GameState, input?: string) => [...sheet(s, input).matchAll(/Secret \[(mara\.[a-z-]+)\]/g)].map((m) => m[1])

  it('shows the most recently active, keeps the rest off across scenes and reloads, and brings one back on its keyword', () => {
    const start = startScene(two, { ...yardScene(), scene: null }, 'the-yard', ['mara', 'tobin'])
    // Nothing active yet: the card's order.
    expect(shownIds(start)).toEqual(['mara.two-books'])
    // The dockmaster comes up: it is back, and that is saved.
    expect(shownIds(start, 'Do you know the dockmaster?')).toEqual(['mara.dockmaster'])
    const lore = turnLore(two, start, 'Do you know the dockmaster?')
    const p = scenePlan(two, start, 'Do you know the dockmaster?', focus('mara')).plan
    const after = applyTurn(two, start, {
      id: 't1',
      input: 'Do you know the dockmaster?',
      plan: p,
      beats: [],
      tags: parseReply('', []).tags,
      dice: 1,
      secrets: lore.secrets.filter((x) => x.priority).map((x) => ({ id: x.id, how: x.priority! }))
    })
    expect(after.secretActivity['mara.dockmaster']).toEqual({ at: start.time, how: 'keyword' })
    const reloaded = GameStateSchema.parse(JSON.parse(JSON.stringify({ ...after, scene: null })))
    const later = startScene(two, { ...reloaded, time: reloaded.time + 60 }, 'the-yard', ['mara', 'tobin'])
    expect(shownIds(later)).toEqual(['mara.dockmaster'])
    expect(turnLore(two, later, 'Evening.').secrets.find((x) => x.id === 'mara.two-books')).toMatchObject({ form: 'off', off: 'dormant' })
  })

  it('keeps a pinned secret on the sheet, counting toward the limit', () => {
    const pinned: Pack = {
      ...two,
      characters: two.characters.map((c) =>
        c.id === 'mara' ? { ...c, secrets: c.secrets.map((s) => (s.id === 'dockmaster' ? { ...s, pinned: true } : s)) } : c
      )
    }
    const s = startScene(pinned, { ...yardScene(), scene: null }, 'the-yard', ['mara', 'tobin'])
    expect(
      [...buildBriefs(pinned, s, 'Evening.', turnLore(pinned, s, 'Evening.')).sheets['mara']!.matchAll(/Secret \[(mara\.[a-z-]+)\]/g)].map(
        (m) => m[1]
      )
    ).toEqual(['mara.dockmaster'])
  })
})
