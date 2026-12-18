import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { answerTie, type GameState } from '@engine/state'
import { applyRecords, bookkeep, runTurn, type TurnLlm } from '@engine/scene'
import { endScene, judgeScene, witnesses } from '@engine/relationships'
import { PlayLogs, summarized, type SceneEndDetails, type TurnDetails } from '@platform/logs'
import type { DetailsTab } from '@app/renderer/src/ui/DetailsOverlay'
import { turnTabs } from '@app/renderer/src/ui/TurnDetails'
import { sceneEndTabs } from '@app/renderer/src/ui/SceneEndDetails'
import { fixture, yardScene } from '../fixture'
import { SUMMARIES, TURNS } from '../yard'

/**
 * Turn details and the scene's end on recorded logs (milestone 4d task 3). The yard scene's four scripted turns are
 * played and logged the way the app does it (the turn, then its bookkeeper), read back from the log folder, and every
 * tab of both overlays is drawn from what was read: one test per tab, an old log missing what later milestones added,
 * and tabs with nothing in them.
 */

const TOBIN = 'tobin.after-closing'
const MARA = 'mara.two-books'
const nameOf = (id: string) =>
  id === 'player' ? fixture.player.name : (fixture.characters.find((c) => c.id === id)?.name.split(' ')[0] ?? id)

/** A tab drawn as plain text, the way it reads on screen. */
const text = (tab: DetailsTab) =>
  renderToStaticMarkup(createElement(Fragment, null, tab.render()))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const tabsOf = (details: TurnDetails) => turnTabs(details, details.records, nameOf, [], () => {})
const tab = (tabs: DetailsTab[], id: string) => tabs.find((t) => t.id === id)!

/** Each turn's bookkeeper reply, found by the words it quotes so the beat numbers come from the turn itself. */
const BOOKKEEPER: ((beats: { text: string }[]) => object | null)[] = [
  // Turn 1: Mara says Tobin's secret as if she knew it (a leak), a secret nobody holds (refused), and the reading
  // check the prose dropped, and Tobin's dodge, talk around his secret.
  (beats) => ({
    secrets: [
      {
        id: TOBIN,
        at: beats.findIndex((b) => b.text.includes('You were here after closing')) + 1,
        how: 'stated',
        words: 'You were here after closing'
      },
      { id: 'pell.nothing', at: 1, how: 'stated', words: 'gate' },
      { id: TOBIN, at: beats.findIndex((b) => b.text.includes('I sang to them')) + 1, how: 'around', words: 'I sang to them' }
    ],
    new: [],
    changed: 'Mara has caught Tobin out.',
    moods: [{ id: 'tobin', shade: 'sore', family: 'mad', intensity: 3 }],
    checks: [
      {
        id: 'read-tobin',
        shown: "doesn't happen",
        at: beats.findIndex((b) => b.text.includes('You were here after closing')) + 1,
        words: 'You were here after closing'
      }
    ]
  }),
  // Turn 2: Tobin says his secret in front of Mara, and it comes out.
  (beats) => ({
    secrets: [
      {
        id: TOBIN,
        at: beats.findIndex((b) => b.text.includes('Guild seal knocked')) + 1,
        how: 'stated',
        words: 'Someone with a Guild seal knocked'
      }
    ],
    new: [],
    changed: 'Tobin admits it.',
    moods: [],
    checks: [
      {
        id: 'persuade-tobin',
        shown: 'happens',
        at: beats.findIndex((b) => b.text.includes('Guild seal knocked')) + 1,
        words: 'Someone with a Guild seal knocked'
      }
    ]
  }),
  // Turn 3: Mara says the secret she is keeping live, which is left for review.
  (beats) => ({
    secrets: [
      { id: MARA, at: beats.findIndex((b) => b.text.includes('second ledger')) + 1, how: 'stated', words: 'There is a second ledger' }
    ],
    new: [],
    changed: 'Mara owns up to the second ledger.',
    moods: [],
    checks: []
  }),
  // Turn 4: the call fails, so the plan's records stand in.
  () => null
]

let root: string
const read: TurnDetails[] = []
let end: SceneEndDetails

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'details-'))
  const logs = new PlayLogs(
    root,
    fixture,
    () => ({ engine: 'test', models: {} }),
    () => true
  )
  const session = logs.begin('test')!
  let state: GameState = yardScene(13)
  for (const [i, t] of TURNS.entries()) {
    const writes = [...t.writes]
    const llm: TurnLlm = {
      direct: async () => JSON.stringify(t.plan),
      async write(_prompt, onDelta) {
        const reply = writes.shift() ?? ''
        onDelta(reply)
        return reply
      }
    }
    const before = state
    const turnId = `${before.scene!.id}-${i + 1}`
    const outcome = await runTurn(fixture, before, t.input, llm, () => {}, { turnId, log: session, now: () => 0 })
    logs.turn(outcome.trace, { location: before.scene!.locationId, cast: before.scene!.cast })
    const last = outcome.state.scene!.turns.at(-1)!
    const reply = BOOKKEEPER[i]!(last.beats)
    const kept = await bookkeep(fixture, before, { id: last.id, input: t.input, beats: last.beats, plan: outcome.plan }, async () => {
      if (!reply) throw new Error('timeout')
      return JSON.stringify(reply)
    })
    logs.bookkeeping(kept.trace)
    state = applyRecords(outcome.state, kept.records)
    read.push(logs.details(session, turnId)!)
  }
  // The scene's end, as the app passes it to the summary screen.
  const order = witnesses(state)
  let asked = 0
  const reply = async () => JSON.stringify(SUMMARIES[order[asked++] as keyof typeof SUMMARIES] ?? {})
  const judged = await judgeScene(fixture, state, reply, () => 0)
  logs.ties(judged.trace)
  state = judged.state
  while (state.scene!.pendingTies.length > 0) state = answerTie(fixture, state, 0, true)
  asked = 0
  const ended = await endScene(fixture, state, reply, () => 0)
  logs.sceneEnd(ended.trace)
  end = { session, ties: summarized(judged.trace), end: summarized(ended.trace) }
  logs.end()
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('Turn details on a recorded turn', () => {
  it('reads every turn back with its bookkeeper record', () => {
    expect(read.map((d) => d.records?.records.source)).toEqual(['bookkeeper', 'bookkeeper', 'bookkeeper', 'plan'])
    expect(read.map((d) => d.turn.turn)).toEqual([1, 2, 3, 4])
  })

  it('Turn: the player, the change meant, the outline and the beats', () => {
    const s = text(tab(tabsOf(read[0]!), 'turn'))
    expect(s).toContain('Who was in the yard last night?')
    expect(s).toContain('Read as: asks who was in the yard last night')
    expect(s).toContain("What's at stake whether Mara suspects Tobin")
    expect(s).toContain('I sang to them.')
  })

  it('People: each person present, what they felt and showed, and the memories brought in', () => {
    const people = tab(tabsOf(read[0]!), 'people')
    expect(people.count).toBe(2)
    const s = text(people)
    expect(s).toContain('Tobin')
    expect(s).toContain('Mara')
    expect(s).toContain('In the moment: the question he hoped nobody would ask · wants to change the subject')
    expect(s).toMatch(/Showed: \S/)
    expect(s).not.toContain('not recorded')
  })

  it('Secrets and knowledge: a leak warns, and a kept secret said aloud is left for review', () => {
    const first = tab(tabsOf(read[0]!), 'secrets')
    expect(first).toMatchObject({ count: 1, warn: true })
    expect(text(first)).toContain(`Leak, a claim that teaches no one: ${TOBIN} by Mara`)
    expect(text(first)).toContain('Secrets on the director')
    // Talk around the secret is shown, and counts for nothing.
    expect(text(first)).toContain(`Talked around: ${TOBIN} by Tobin, beat`)
    expect(text(tab(tabsOf(read[1]!), 'secrets'))).toContain(`Came out (confirmed): ${TOBIN} by Tobin`)
    expect(text(tab(tabsOf(read[2]!), 'secrets'))).toContain(`Left for review: ${MARA} by Mara`)
  })

  it("Secrets and knowledge: the heard marks the audit will confirm, the director's resolution and the lists' caps", () => {
    const second = text(tab(tabsOf(read[1]!), 'secrets'))
    expect(second).toMatch(new RegExp(`Heard marks .*${TOBIN} came out, beat \\d`))
    expect(second).toContain("The director's resolution")
    const caps = text(tab(tabsOf(read[0]!), 'secrets'))
    expect(caps).toMatch(/The lists' caps .*Mara: offered \d+ \(/)
    // An older log has neither.
    const { outcomes: _o, knowledge: _k, ...older } = read[0]!.turn
    const old = text(tab(tabsOf({ ...read[0]!, turn: older as TurnDetails['turn'] }), 'secrets'))
    expect(old).toContain('Not recorded (a log from before Milestone 6.6 task 8).')
    expect(old).not.toContain("The lists' caps")
  })

  it('Lore: the layers, with their budgets', () => {
    const s = text(tab(tabsOf(read[0]!), 'lore'))
    expect(s).toMatch(/Triggered this turn \(≈\d+ \/ 800 tok\)/)
    expect(s).not.toContain('Lore lines planned')
    expect(s).not.toContain('before the codex')
  })

  it('Checks: the arithmetic, and whether the prose kept the result', () => {
    const checks = tab(tabsOf(read[0]!), 'checks')
    expect(checks).toMatchObject({ count: 1, warn: true })
    const s = text(checks)
    expect(s).toMatch(/d20 \d+.* = -?\d+ vs DC \d+ \(tough\)/)
    expect(s).toContain("The prose didn't keep the result: rolled success; in the prose it doesn't happen (“You were here after closing”)")
    expect(text(tab(tabsOf(read[1]!), 'checks'))).toContain('The prose kept the result: “Someone with a Guild seal knocked”')
  })

  it('Fixes: the corrections the plan needed and the rewrite', () => {
    const first = tab(tabsOf(read[0]!), 'fixes')
    expect(first.warn).toBe(true)
    expect(text(first)).toContain('mara can\'t draw on "mara.k9"')
    expect(text(tab(tabsOf(read[1]!), 'fixes'))).toContain("The writer's draft")
  })

  it('Calls: the director, the writer and the bookkeeper', () => {
    const calls = tab(tabsOf(read[0]!), 'calls')
    expect(calls.count).toBe(3)
    const s = text(calls)
    expect(s).toContain('director:')
    expect(s).toContain('writer:')
    expect(s).toContain('bookkeeper:')
  })

  it('Records: what changed, the moods read, and what the game turned down', () => {
    const records = tab(tabsOf(read[0]!), 'records')
    expect(records).toMatchObject({ count: 1, warn: true })
    const s = text(records)
    expect(s).toContain('Mara has caught Tobin out.')
    expect(s).toContain('Tobin: read as')
    expect(s).toContain('pell.nothing')
  })

  it('Records: a failed bookkeeper says the plan stood in', () => {
    const records = tab(tabsOf(read[3]!), 'records')
    expect(records.warn).toBe(true)
    expect(text(records)).toContain('timeout')
  })
})

describe('Turn details with nothing to show', () => {
  it('says so in each empty tab instead of leaving it blank', () => {
    const tabs = tabsOf(read[3]!)
    expect(text(tab(tabs, 'checks'))).toBe('No checks this turn.')
    expect(text(tab(tabs, 'secrets'))).toContain('No secret came up.')
    expect(tab(tabs, 'checks').count).toBe(0)
    expect(tab(tabs, 'secrets').count).toBe(0)
  })

  it('a turn the bookkeeper is still reading points to the log', () => {
    const { records: _r, ...waiting } = read[0]!
    const tabs = tabsOf(waiting)
    expect(text(tab(tabs, 'records'))).toContain("The bookkeeper's records aren't here")
    expect(text(tab(tabs, 'secrets'))).toContain("The bookkeeper's records aren't here")
  })
})

describe('Turn details on an older log', () => {
  it('says what the log never recorded', () => {
    const d = read[0]!
    const { shown: _s, lore: _l, ...turn } = d.turn
    const { recalled: _m, ...brief } = turn.brief!
    const { records: _r, ...old } = d
    const tabs = tabsOf({ ...old, turn: { ...turn, brief } as TurnDetails['turn'] })
    const people = text(tab(tabs, 'people'))
    expect(people).toContain('How much showed: not recorded (a log from before milestone 4d).')
    expect(people).toContain('Memories recalled: not recorded (a log from before milestone 4d).')
    expect(text(tab(tabs, 'lore'))).toContain('before the codex')
    expect(text(tab(tabs, 'records'))).toContain('from before milestone 4c')
  })
})

describe("The scene's end on a recorded scene", () => {
  const tabs = () => sceneEndTabs(fixture, end)

  it('People: each witness, their meter changes with before and after, and why', () => {
    const people = tab(tabs(), 'people')
    expect(people.count).toBe(2)
    const s = text(people)
    expect(s).toContain('Mara')
    expect(s).toContain('Kit kept it quiet')
    expect(s).toMatch(/Toward Kit: .*→/)
  })

  it('Ties: what each witness stated and how it settled', () => {
    const s = text(tab(tabs(), 'ties'))
    expect(s).toContain('Mara: Tobin is now my apprentice')
  })

  it('Memory: each memory and its level, what each carries, and a secret learned', () => {
    const memory = tab(tabs(), 'memory')
    // Mara's two, the one she keeps of the secret she learned, and Tobin's.
    expect(memory.count).toBe(4)
    const s = text(memory)
    expect(s).toContain('(core) Tobin is my apprentice now.')
    expect(s).toContain('Carries toward Tobin: sore 3/5 (he lied to her)')
    // Tobin said it in front of Mara, so she learns it.
    expect(s).toContain(`Learned a secret: ${TOBIN}`)
  })

  it('Calls: each call names its witness', () => {
    const s = text(tab(tabs(), 'calls'))
    expect(s).toContain('relationship · Mara')
    expect(s).toContain('memory · Tobin')
  })

  it('Knowledge: what the audit concluded and refused, and what the close did to the pool', () => {
    // The scripted replies answer no audit: the proposed mark stays unconfirmed, and what was put to it shows.
    const played = text(tab(tabs(), 'knowledge'))
    expect(played).toContain('Left unconfirmed: m1')
    expect(played).toMatch(/Put to the audit \d+ entries/)
    expect(text(tab(sceneEndTabs(fixture, {}), 'knowledge'))).toContain('No knowledge audit for this scene')
    const knowledge = {
      sceneId: end.end!.sceneId,
      at: '',
      outcome: {
        marks: [{ entry: 'after-hours', passage: 't2.3', degree: 'part' as const, words: 'after closing', from: 'missed' as const }],
        settled: [{ entry: 'yard-rumor', passage: 't3.1', result: 'disproved' as const }],
        admissions: [],
        history: [],
        deferred: [],
        problems: ['first reply: m2 has no degree'],
        changes: [{ entry: 'gate', passage: 't1.2', how: 'shown' as const, text: 'The gate is chained now.', short: 'gate chained' }]
      },
      unconfirmed: ['m1'],
      candidates: { shown: ['after-hours', 'gate'], over: 3 },
      missing: [],
      refused: ['new entry "Kit owns the yard": over the limit of 3 new entries a scene'],
      director: [{ entry: 'ledger-rumor', result: 'confirmed' as const }],
      pool: {
        learned: 2,
        added: [{ id: 'gate', version: 2, kind: 'fact' as const }],
        expired: [],
        size: { entries: 9, changes: 1, accounts: 4 }
      }
    }
    const k = tab(sceneEndTabs(fixture, { ...end, end: { ...end.end!, knowledge } }), 'knowledge')
    expect(k).toMatchObject({ count: 2, warn: true })
    const s = text(k)
    expect(s).toContain('after-hours at t2.3, part (missed by the bookkeeper) : “after closing”')
    expect(s).toContain('Left unconfirmed: m1')
    expect(s).toContain('ledger-rumor true, by the director')
    expect(s).toContain('yard-rumor false, shown at t3.1')
    expect(s).toContain('Revised gate (shown) at t1.2: The gate is chained now.')
    expect(s).toContain('Refused: new entry "Kit owns the yard": over the limit of 3 new entries a scene')
    expect(s).toContain('2 entries (3 more left out by the cap)')
    expect(s).toContain('2 accounts made or changed · added gate@2 (fact)')
  })

  it('a scene with nothing recorded says so', () => {
    const empty = sceneEndTabs(fixture, {})
    expect(text(tab(empty, 'people'))).toContain("The relationship calls didn't run")
    expect(text(tab(empty, 'memory'))).toBe("The memory calls haven't run yet.")
    expect(text(tab(empty, 'calls'))).toBe('Calls (click a call for its prompt and reply) No calls.')
  })
})

describe('Turn details on a scene turn with details offered (Milestone 5 task 4)', () => {
  let scene: TurnDetails
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'details-scene-'))
    const logs = new PlayLogs(
      dir,
      fixture,
      () => ({ engine: 'test', models: {} }),
      () => true
    )
    const session = logs.begin('test')!
    const plan = {
      player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'the one question she dreads', wants: 'to close it down', pressure: 'keen' }],
      pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }],
      details: [{ who: 'mara', text: 'one book, closed at six' }],
      stakes: 'whether Kit believes there is one book'
    }
    const llm: TurnLlm = {
      direct: async () => JSON.stringify(plan),
      async write(_p, onDelta) {
        const reply = 'Mara: She shuts the book. "One book, Kit. Closed at six."\n[Mara: EXPRESSION guarded]'
        onDelta(reply)
        return reply
      }
    }
    const before = yardScene(13)
    const outcome = await runTurn(fixture, before, 'Is there a second ledger, Mara?', llm, () => {}, {
      turnId: 'scene-1',
      log: session,
      now: () => 0
    })
    logs.turn(outcome.trace, { location: before.scene!.locationId, cast: before.scene!.cast })
    scene = logs.details(session, 'scene-1')!
    logs.end()
    rmSync(dir, { recursive: true, force: true })
  })

  it('Turn: the stakes and the moment, with what pressed live, in place of moves', () => {
    const s = text(tab(tabsOf(scene), 'turn'))
    expect(s).toContain("What's at stake whether Kit believes there is one book")
    expect(s).toContain('The moment Mara : the one question she dreads · wants to close it down')
    expect(s).toContain('Pressing live Mara: mara.two-books (lie) · touched by “second ledger”')
    expect(s).not.toContain('The change the director meant')
  })

  it('People: the moment, what presses underneath, the pool, and the director’s brief', () => {
    const s = text(tab(tabsOf(scene), 'people'))
    expect(s).toContain('In the moment: the one question she dreads · wants to close it down')
    expect(s).toContain('Underneath: secret mara.two-books (lie)')
    expect(s).toContain('May draw on: “one book, closed at six”')
    expect(s).toMatch(/Brief: ≈\d+ tokens always/)
    expect(s).toContain('Here, not in focus: may react or say a little.')
  })

  it('Secrets: the facts the writer was offered', () => {
    expect(text(tab(tabsOf(scene), 'secrets'))).toContain('Mara: new — one book, closed at six (new to the player)')
  })
})
