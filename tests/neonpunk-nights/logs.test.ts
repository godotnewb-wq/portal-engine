import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { content, PACK_DIR } from './support'
import { LogSession, readSession, type SessionLog } from '@platform/logs'
import { timeOfDay } from '@engine/time'
import { SCORER_VERSION } from '@engine/review'
import { compareRuns } from '../../tools/bench/report'
import { mockLlm, readRun, runBench, writeRun, type BenchRun } from '../../tools/bench/run'
import { loadScenarios, scenarioState, ScenarioSchema } from '../../tools/bench/scenario'
import { flagsFor, metricInput } from '../../tools/logs/load'
import {
  compareMetrics,
  conversation,
  copiedFromPlan,
  exchangeShape,
  factRepeats,
  gestureRepeats,
  metrics,
  paragraphs,
  relevanceOf,
  renderMetrics,
  repeatedPhrases
} from '../../tools/logs/metrics'
import { blindTest, renderFlags } from '../../tools/logs/review'
import { toScenario } from '../../tools/logs/scenario'
import { scoreSession, type Scorer } from '../../tools/logs/score'
import { renderTurn } from '../../tools/logs/show'
import { renderTranscript } from '../../tools/logs/transcript'

const scenarios = loadScenarios(join(PACK_DIR, 'bench'))
/** Scenarios by id, so a new scenario that sorts first doesn't change what a test plays. */
const byId = (...ids: string[]) => ids.map((id) => scenarios.find((s) => s.id === id)!)
let out: string
let bench: BenchRun
let caught: SessionLog

/** A scorer that marks the first beat of every turn bad and gives every item asked a 2. */
const scorer: Scorer = async (prompt) => ({
  text: JSON.stringify({
    items: [...prompt.system.matchAll(/^(\d+)\. \[/gm)].map((m) => ({ id: Number(m[1]), score: 2, reason: 'meh' })),
    beats: [{ beat: 1, rating: 'bad', reasons: ['generic'], note: 'filler' }]
  }),
  meta: { profile: 'scorer', model: 'judge' }
})

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'logs-'))
  bench = await runBench(content, byId('deception-caught'), mockLlm(), 'logs', { all: 'mock' }, { out })
  writeRun(out, bench)
  const dir = join(out, 'deception-caught-1')
  const log = LogSession.resume(dir)
  const turn = (n: number) => `deception-caught-${n}`
  log.flag({
    session: log.id,
    turnSession: log.id,
    turnId: turn(1),
    beat: 1,
    text: 'The conduit buzzes overhead.',
    flag: { rating: 'bad', reasons: ['generic'], note: 'stock opener' },
    at: '2026-11-05T20:00:00Z'
  })
  log.flag({
    session: log.id,
    turnSession: log.id,
    turnId: turn(1),
    beat: 4,
    speaker: 'oria-senn',
    flag: { rating: 'good', reasons: ['voice'], note: '' },
    at: '2026-11-05T20:00:01Z'
  })
  log.flag({
    session: log.id,
    turnSession: log.id,
    turnId: turn(2),
    flag: { rating: 'meh', reasons: [], note: 'slow' },
    at: '2026-11-05T20:00:02Z'
  })
  caught = readSession(dir)
})

describe('AI scoring of logs (milestone 2, A5)', () => {
  it('scores each turn once per scorer version, into scores.jsonl, its calls into calls.jsonl with the role scorer', async () => {
    const dir = join(out, 'deception-caught-1')
    expect(await scoreSession(content, dir, scorer)).toEqual({ scored: 3, skipped: 0, failed: 0 })
    expect(await scoreSession(content, dir, scorer)).toEqual({ scored: 0, skipped: 3, failed: 0 })
    caught = readSession(dir)
    expect(caught.scores).toHaveLength(3)
    expect(caught.scores[0]).toMatchObject({
      turnSession: 'deception-caught-1',
      turnId: 'deception-caught-1',
      scorer: { version: SCORER_VERSION, model: 'judge' },
      beats: [{ beat: 1, rating: 'bad' }]
    })
    const calls = [...caught.calls.values()].filter((c) => c.role === 'scorer')
    expect(calls).toHaveLength(3)
    expect(caught.scores[0]!.callId).toBe(calls[0]!.id)
  })

  it('keeps empty scores visible as failures and permits a later explicit scoring pass', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'logs-'))
    const run = await runBench(content, byId('deception-uncaught'), mockLlm(), 'x', {}, { out: fresh })
    const dir = join(fresh, run.scenarios[0]!.session)
    expect(await scoreSession(content, dir, async () => '{}')).toEqual({ scored: 0, skipped: 0, failed: 3 })
    expect(readSession(dir).scores).toHaveLength(0)
    expect(await scoreSession(content, dir, scorer)).toEqual({ scored: 3, skipped: 0, failed: 0 })
    const input = metricInput(readSession(dir))
    input.scores[0]!.items = []
    expect(metrics([input]).ai.turnsScored).toBe(2)
  })

  it('logs an unreadable reply as an error and scores nothing', async () => {
    const dir = join(out, 'deception-caught-1')
    const fresh = mkdtempSync(join(tmpdir(), 'logs-'))
    const run = await runBench(content, byId('deception-uncaught'), mockLlm(), 'x', {}, { out: fresh })
    const r = await scoreSession(content, join(fresh, run.scenarios[0]!.session), async () => 'I would rather not.')
    expect(r).toEqual({ scored: 0, skipped: 0, failed: 3 })
    expect(readSession(join(fresh, run.scenarios[0]!.session)).errors[0]).toMatchObject({
      where: 'scorer',
      message: 'The scorer reply could not be read.'
    })
    expect(dir).toBeTruthy()
  })
})

describe('npm run logs (milestone 2, A4)', () => {
  it('transcript: input, plan, beats, with flags, notes and AI scores inline', () => {
    const md = renderTranscript(content, caught, flagsFor(caught))
    expect(md).toMatch(/^# Bench: Deception, caught `deception-caught-1`/)
    expect(md).toMatch(/### Turn 1 `deception-caught-1`\n\n\*\*You:\*\* So, Oria, who's the client, really\?/)
    expect(md).toMatch(/1\. \*The conduit buzzes overhead\.\* ⚑ \*\*bad\*\* \(generic\): “stock opener” 🤖 bad \(generic\): filler/)
    expect(md).toMatch(/### Turn 2 `deception-caught-2` ⚑ \*\*meh\*\*: “slow”/)
    expect(md).toMatch(/🤖 speaker choice 2 ·/)
    expect(md).toMatch(/## After scene `deception-caught`/)
  })

  it('flags: filtered by rating, reason or speaker, each with its brief and the beats around it; --ai adds the scorer’s', () => {
    const all = renderFlags(content, [{ log: caught, flags: caught.flags }])
    expect(all).toMatch(/^# Flags \(3\)/)
    const bad = renderFlags(content, [{ log: caught, flags: caught.flags }], { rating: 'bad' })
    expect(bad).toMatch(/^# Flags \(1\)/)
    expect(bad).toMatch(/\*\*You:\*\* So, Oria/)
    expect(bad).toMatch(/\*\*→\*\* 1\. The conduit/)
    const oria = renderFlags(content, [{ log: caught, flags: caught.flags }], { speaker: 'Oria' })
    expect(oria).toMatch(/GOOD — beat 4 \(Oria\)/)
    expect(oria).toMatch(/Oria's brief: to answer what was asked/)
    expect(renderFlags(content, [{ log: caught, flags: caught.flags }], { ai: true })).toMatch(/^# Flags \(6\)[\s\S]*🤖 AI: BAD/)
  })

  it('stats: the B2 metrics, with flag shares and the scorer’s agreement with people', () => {
    const m = metrics([metricInput(caught)])
    expect(m).toMatchObject({
      turns: 3,
      beats: 12,
      director: { unreadableRate: 1 },
      writer: { rewriteRate: 0 },
      pacing: { beatsPerTurn: 4 }
    })
    expect(m.flags).toMatchObject({ beatsFlagged: 2, turnFlags: 1, byReason: { generic: 1, voice: 1 } })
    expect(m.flags.badShare).toBeCloseTo(1 / 12)
    expect(m.flags.bySpeaker).toEqual({ narration: { good: 0, meh: 0, bad: 1 }, 'oria-senn': { good: 1, meh: 0, bad: 0 } })
    expect(m.ai.agreement).toEqual({ both: 1, same: 1, humanBadMarkedBad: 1, humanBad: 1, aiBadFlaggedBad: 1, aiBad: 3 })
    expect(m.ai.items['7. second person']).toBe(2)
    expect(m.checks.successRate).toBeNaN()
    // Every turn of the mock opens on the same line: the repetition count catches it.
    expect(m.repetition.top).toContainEqual(['the conduit buzzes overhead', 2])
    expect(renderMetrics(m)).toMatch(/\| beats flagged bad \| 8% \|/)
  })

  // Session 2026-11-06_2313_c313, turn 1: Oria, Oria, Vex, Vex with narration between; nobody answered anybody.
  it('measures whether lines answer each other or come as speeches, narration aside', () => {
    const turn = (...who: string[]) =>
      ({
        beats: who.map((w) => ({ beat: w === 'N' ? { kind: 'narration', text: '' } : { kind: 'dialogue', speaker: w, text: '' } }))
      }) as never
    expect(exchangeShape([turn('N', 'oria', 'N', 'oria', 'N', 'vex', 'N', 'vex')])).toEqual({
      answeredBackPerTurn: 0,
      sameSpeakerPerTurn: 2
    })
    expect(exchangeShape([turn('oria', 'vex', 'N', 'oria', 'vex'), turn('brask')])).toEqual({
      answeredBackPerTurn: 1,
      sameSpeakerPerTurn: 0
    })
    // Session 2026-11-07_0039_e46a, t3: Brask's one planned line written as two beats is not a speech; two of his lines in a row are.
    const planned = (exchange: string[], ...who: string[]) =>
      ({
        director: { plan: { exchange: exchange.map((w) => ({ who: w, answers: 'player', point: '' })) } },
        beats: who.map((w) => ({ beat: { kind: 'dialogue', speaker: w, text: '' } }))
      }) as never
    expect(exchangeShape([planned(['oria', 'brask', 'oria'], 'oria', 'brask', 'brask', 'oria')])).toEqual({
      answeredBackPerTurn: 1,
      sameSpeakerPerTurn: 0
    })
    expect(exchangeShape([planned(['oria', 'oria'], 'oria', 'oria')])).toEqual({ answeredBackPerTurn: 0, sameSpeakerPerTurn: 1 })
  })

  // Session 2026-11-07_0013_714e, turn 3: Oria's line was her point, nearly word for word.
  it('measures how much of each line comes straight from its planned point', () => {
    const point = 'Lays out the plan: down the maintenance stair behind the bar, a skiff through the flooded level.'
    const turn = (text: string, plan: string[]) =>
      ({
        director: { plan: { speakers: [], exchange: [{ who: 'oria-senn', answers: 'player', point }] } },
        beats: [{ beat: { kind: 'dialogue', speaker: 'oria-senn', text }, plan }]
      }) as never
    expect(
      copiedFromPlan([
        turn('Down the maintenance stair behind the bar, a skiff through the flooded level.', ['speaker:oria-senn', 'line:1'])
      ])
    ).toBe(1)
    expect(copiedFromPlan([turn('We take the back way down, darling, and a boat does the rest.', ['speaker:oria-senn', 'line:1'])])).toBe(0)
    expect(copiedFromPlan([])).toBeNaN()
  })

  // Milestone 5 task 6: a scene turn, written in paragraphs the game cuts into beats.
  const sceneTurn = (sceneId: string, scene: object, ...lines: [string, string][][]) =>
    ({
      sceneId,
      director: { plan: { speakers: [], scene: { moments: [], pressures: [], pools: {}, ...scene } } },
      beats: lines.flatMap((para, l) =>
        para.map(([who, text]) => ({
          source: 'draft',
          line: l + 1,
          plan: [],
          beat: who === 'N' ? { kind: 'narration', text } : { kind: 'dialogue', speaker: who, text }
        }))
      )
    }) as never

  it('reads a scene turn by its paragraphs: who spoke twice in a row, replies between characters and their openers', () => {
    const t = sceneTurn(
      's',
      {},
      [
        ['oria-senn', 'Darling, the price is three hundred.'],
        ['N', 'Oria smiles.']
      ],
      [['vex', 'Three hundred is a joke.']],
      [['N', 'The pump wheel turns.']],
      [['vex', 'Find someone else.']],
      [['oria-senn', 'Fine.']]
    )
    expect(paragraphs(t).map((p) => p.who)).toEqual(['oria-senn', 'vex', 'narration', 'vex', 'oria-senn'])
    expect(exchangeShape([t])).toEqual({ answeredBackPerTurn: 1, sameSpeakerPerTurn: 1 })
    // Vex picks up "three hundred"; Oria's "Fine." picks up nothing.
    expect(conversation([t])).toEqual({ repliesPerTurn: 2, replyOpenerRate: 0.5, longestRunPerTurn: 2 })
  })

  it('on a scene turn, compares lines with the director’s wording (the moment, the pressure), not the facts offered', () => {
    const scene = {
      moments: [{ who: 'vex', lands: 'a lowball offer', wants: 'to walk away from the table' }],
      pools: { vex: [{ id: 'vex.k1', text: 'Brask owes her two favors', source: 'card', unheard: true }] }
    }
    expect(copiedFromPlan([sceneTurn('s', scene, [['vex', 'To walk away from the table.']])])).toBe(1)
    expect(copiedFromPlan([sceneTurn('s', scene, [['vex', 'No. We are done here.']])])).toBe(0)
    // Stating a fact she was offered is what the pool is for.
    expect(copiedFromPlan([sceneTurn('s', scene, [['vex', 'Brask owes her two favors.']])])).toBe(0)
  })

  it('counts a fact the plan offered said again in a later turn of the scene', () => {
    const pools = { vex: [{ id: 'place.1', text: 'The lower level floods with the tide around midnight', source: 'place', unheard: true }] }
    const floods: [string, string][] = [['vex', 'The lower level floods around midnight, so move.']]
    expect(
      factRepeats([
        sceneTurn('a', { pools }, floods),
        sceneTurn('a', {}, floods),
        sceneTurn('a', {}, floods),
        sceneTurn('b', { pools }, floods)
      ])
    ).toBe(2)
  })

  // Redesign step 2: is the patch back every turn, and how many lines are slang (the aim-line rate retired in Milestone 6.5 task 3).
  it('measures relevance: kept secrets, slang lines, gestures that come back within a scene', () => {
    const turn = (sceneId: string, hiding: boolean, usage: object | undefined, speakers: string[]) =>
      ({
        sceneId,
        director: { plan: { speakers: [{ id: 'teo-varrin', ...(hiding && { hiding: 'x' }) }, { id: 'kesh' }] } },
        beats: speakers.map((w) => ({ beat: { kind: 'dialogue', speaker: w, text: '' } })),
        usage
      }) as never
    const patch = { slang: [], gestures: [{ beat: 1, who: 'teo-varrin', gesture: 'rubs the patch on his jacket' }] }
    const turns = [
      turn('a', true, { ...patch, slang: [{ beat: 1, speaker: 'teo-varrin', terms: ['a cold start'] }] }, ['teo-varrin', 'kesh']),
      turn('a', false, patch, ['teo-varrin', 'kesh']),
      turn('b', false, patch, ['kesh'])
    ]
    expect(gestureRepeats(turns)).toBe(1)
    const r = relevanceOf(turns)
    expect(r).toMatchObject({
      liveSecretRate: 1 / 6,
      slangRate: 1 / 5,
      gestureRepeatsPerTurn: 1 / 3,
      speakersPerTurn: 5 / 3
    })
    expect(r.slangBySpeaker).toEqual({ 'teo-varrin': 0.5 })
    expect(relevanceOf([turn('a', false, undefined, ['kesh'])]).slangRate).toBeNaN()
  })

  it('counts a phrase repeated across turns of one scene once per extra turn, and not across scenes', () => {
    const t = (sceneId: string, turnId: string, text: string) =>
      ({ sceneId, turnId, beats: [{ beat: { kind: 'narration' as const, text } }] }) as never
    const rep = repeatedPhrases([
      t('a', '1', 'rain on the tin roof'),
      t('a', '2', 'More rain on the tin roof.'),
      t('b', '3', 'rain on the tin roof')
    ])
    expect([...rep.entries()]).toEqual([
      ['rain on the tin', 1],
      ['on the tin roof', 1]
    ])
  })

  it('blind: lines without names, shuffled; the key apart', () => {
    const { test, key } = blindTest(content, caught, 3, 7)
    expect(test).toMatch(/Who says each line\? The cast: Brask, Dunmar, Oria, Vex\./)
    const lines = test.split('\n').filter((l) => /^\d+\. /.test(l))
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line).toMatch(/^\d\. “[^”]+”$/)
    expect(key.match(/^\d\. (Oria|Vex|Brask|Dunmar) — deception-caught-\d beat \d$/gm)).toHaveLength(3)
  })

  it('replays bookkeeping from before map discovery fields were recorded', () => {
    const older = { ...caught, bookkeeping: structuredClone(caught.bookkeeping) }
    for (const entry of older.bookkeeping) {
      Reflect.deleteProperty(entry.records, 'places')
      Reflect.deleteProperty(entry.records, 'haunts')
    }
    const scenario = toScenario(older, 3)
    expect(scenario.history[0]?.records).toMatchObject({ places: [], haunts: [] })
    expect(scenarioState(content, scenario).scene?.turns).toHaveLength(2)
  })

  it('replays the logged hour and elapsed minutes across midnight', () => {
    const log = { ...caught, turns: structuredClone(caught.turns) }
    const first = log.turns[0]!.world!
    first.clock.before = 'Tue 10 Mar, 23:55'
    first.minutes = 15
    log.turns[1]!.world!.minutes = 160
    const scene = ScenarioSchema.parse(toScenario(log, 3))
    expect(scene.time).toBe('23:55')
    expect(timeOfDay(scenarioState(content, scene).time)).toBe('02:50')
    delete log.turns[0]!.world
    expect(toScenario(log, 3).time).toBeUndefined()
  })

  it('to-scenario: a logged turn becomes a bench scenario that opens on the scene as it stood', () => {
    const scenario = ScenarioSchema.parse(toScenario(caught, 3))
    expect(scenario).toMatchObject({
      id: 'deception-caught-1-t3',
      location: 'sump-lantern',
      cast: ['vex', 'brask', 'oria-senn', 'dunmar'],
      turns: ["Try again, Oria. Who's the client?"],
      summaries: false
    })
    expect(scenario.history.map((t) => t.player)).toEqual(["So, Oria, who's the client, really?", 'Vex, do you buy that?'])
    expect(scenario.seed).toBe(caught.turns[2]!.dice.before)
    const state = scenarioState(content, scenario)
    expect(state.scene!.turns).toHaveLength(2)
    // Named on turn 1, so known by name on turn 3 though turn 2 doesn't say it (the replays rebuilt prompts without it).
    expect(state.named).toContain('oria-senn')
    expect(state.dice).toBe(caught.turns[2]!.dice.before)
    const flagged = toScenario(caught, 1, caught.flags)
    expect(flagged.watchFor).toMatch(/Beat 1 was flagged bad \(generic\): stock opener\. Beat 4 was flagged good \(voice\)\./)
  })

  it('show: one turn in full, every prompt put back together and the raw reply', () => {
    const md = renderTurn(content, caught, 1)
    const director = bench.scenarios[0]!.turns[0]!.calls[0]!
    expect(md).toContain(director.prompt.system)
    expect(md).toContain(director.prompt.user)
    expect(md).toContain('(mock director: no plan)')
  })
})

describe('bench metrics (milestone 2, B4)', () => {
  it('are in the report, and --compare shows each one’s change', async () => {
    const back = readRun(out)
    expect(back.scenarios[0]!.flags).toHaveLength(3)
    const other = await runBench(content, byId('deception-caught'), mockLlm(), 'B', { all: 'mock' })
    const md = compareRuns(content, back, other)
    expect(md).toMatch(/## Metrics \(matching scenario plays\)\n\n\| Metric \| A \| B \| Change \|/)
    expect(md).toMatch(/\| beats flagged bad \| 8% \| 0% \| -8 pts ✓ \|/)
    expect(readFileSync(join(out, 'run.json'), 'utf8')).not.toMatch(/"turns":/)
  })
})

// Milestone 4c: the rubric is an acceptance check, so a comparison shows the AI scores, with the mean over every score.
describe('AI scores in a comparison', () => {
  it('counts repeats within one play: two plays of a scenario share a scene id but aren’t one scene (task 8)', () => {
    const one = metrics([metricInput(caught)])
    const twice = metrics([metricInput(caught), { ...metricInput(caught), session: 'another-play' }])
    expect(twice.repetition.repeatedPerTurn).toBe(one.repetition.repeatedPerTurn)
    expect(twice.relevance.gestureRepeatsPerTurn).toBe(one.relevance.gestureRepeatsPerTurn)
  })

  it('gives the mean over every score and each item, for both runs', () => {
    const scored = (scores: number[]) =>
      metrics([
        {
          session: 's',
          turns: [],
          calls: [],
          flags: [],
          errors: [],
          scores: [
            {
              turnSession: 's',
              turnId: 't1',
              scorer: { version: SCORER_VERSION, profile: 'p', model: 'm' },
              at: '2026-11-19T00:00:00Z',
              items: scores.map((score, i) => ({ id: i + 1, score, reason: '' })),
              beats: []
            }
          ]
        }
      ])
    const a = scored([4, 2])
    expect(a.ai.mean).toBe(3)
    expect(renderMetrics(a, (id) => id)).toContain('mean over every score 3')
    const md = compareMetrics(a, scored([5, 4]))
    expect(md).toContain('| AI score, mean over every score | 3 | 4.50 | +1.50 ✓ |')
    expect(md).toMatch(/\| AI score 1\. [^|]+ \| 4 \| 5 \| \+1 ✓ \|/)
    expect(compareMetrics(metrics([]), metrics([]))).not.toContain('AI score')
  })
})
