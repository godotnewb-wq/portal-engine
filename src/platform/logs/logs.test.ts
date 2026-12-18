import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SettingsSchema } from '@llm'
import { bookkeep, runTurn, type TurnLlm } from '@engine/scene'
import { endScene } from '@engine/relationships'
import { fixture, yardScene } from '@tests/fixture'
import { FILES, findSessions, joinSections, LogSession, PlayLogs, promptOf, readSession, roleModels, sections } from '.'

const PLAN = JSON.stringify({
  speakers: [{ id: 'mara', intent: 'Press him.', mood: 'sharp' }],
  reactions: [{ id: 'tobin', beat: 'looks at his boots' }]
})
const llm: TurnLlm = {
  direct: async () => PLAN,
  write: async (_p, onDelta) => {
    const reply = 'NARRATION: Tobin looks at his boots.\nMara: "Well?"'
    onDelta(reply)
    return reply
  }
}

const root = () => mkdtempSync(join(tmpdir(), 'portal-logs-'))
const info = {
  kind: 'play' as const,
  pack: { id: fixture.manifest.id, version: fixture.manifest.version },
  engine: '0.2.0',
  prompts: 'abc',
  models: {}
}

describe('prompt sections', () => {
  it('cut before headings and join back exactly', () => {
    const text = 'Rules.\n\n# World\nA place.\n\n## Ada\nA voice.\n\nPlain paragraph.\n# not a break'
    expect(sections(text)).toEqual(['Rules.', '# World\nA place.', '## Ada\nA voice.\n\nPlain paragraph.\n# not a break'])
    expect(joinSections(sections(text))).toBe(text)
  })
})

describe('LogSession (milestone 2, A2)', () => {
  it('writes a session folder whose files join back into the turn, prompts stored once', async () => {
    const dir = root()
    const log = LogSession.open(dir, info, new Date(2026, 10, 5, 20, 3), '2026-11-05_2003_a1b2')
    expect(log.id).toBe('2026-11-05_2003_a1b2')
    let state = yardScene()
    log.sceneStart({ sceneId: state.scene!.id, location: state.scene!.locationId, cast: state.scene!.cast })
    const first = await runTurn(fixture, state, 'Tobin?', llm, () => {}, { log: log.id })
    log.turn(first.trace)
    state = first.state
    const second = await runTurn(fixture, state, 'And?', llm, () => {}, { log: log.id })
    log.turn(second.trace)
    const end = await endScene(fixture, second.state, async () => JSON.stringify({ memory: 'Rain.', level: 'fleeting' }))
    log.sceneEnd(end.trace)
    log.close()

    expect(readdirSync(log.dir).sort()).toEqual([FILES.calls, FILES.prompts, FILES.scenes, FILES.session, FILES.turns].sort())
    const read = readSession(log.dir)
    expect(read.session).toMatchObject({ id: log.id, startedAt: expect.any(String), endedAt: expect.any(String) })
    expect(read.turns.map((t) => t.calls)).toEqual([
      [`${state.scene!.id}-1:director`, `${state.scene!.id}-1:writer`],
      [`${state.scene!.id}-2:director`, `${state.scene!.id}-2:writer`]
    ])
    expect(read.scenes.map((s) => s.type)).toEqual(['start', 'end'])
    // Four turn calls, two memory calls and the knowledge audit (Milestone 6.6 task 6).
    expect(read.calls.size).toBe(4 + 2 + 1)
    // Every prompt comes back exactly as sent.
    const call = read.calls.get(`${state.scene!.id}-2:writer`)!
    expect(promptOf(read, call)).toEqual(second.trace.calls[1]!.prompt)
    // The director's rules, world and location are the same on both turns: stored once. The character sheets change
    // with the moods.
    const ids = readFileSync(join(log.dir, FILES.prompts), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l).id)
    expect(new Set(ids).size).toBe(ids.length)
    const [a, b] = [1, 2].map((n) => read.calls.get(`${state.scene!.id}-${n}:director`)!.prompt.system)
    expect(a!.slice(0, 3)).toEqual(b!.slice(0, 3))
    expect(read.unreadable).toBe(0)
  })

  it('records errors with the calls made before them, and survives a half-written line', async () => {
    const dir = root()
    const log = LogSession.open(dir, info)
    log.error({ where: 'turn', message: 'rate limited', turnId: 't1', calls: [] })
    const resumed = LogSession.resume(log.dir)
    resumed.flag({
      session: log.id,
      turnSession: log.id,
      turnId: 't1',
      beat: 2,
      flag: { rating: 'bad', reasons: ['voice'], note: '' },
      at: '2026-11-05T20:00:00Z'
    })
    const read = readSession(log.dir)
    expect(read.errors).toEqual([expect.objectContaining({ where: 'turn', message: 'rate limited', turnId: 't1' })])
    expect(read.flags).toHaveLength(1)
    expect(read.session.endedAt).toBeUndefined()
    expect(findSessions(dir)).toEqual([log.dir])
  })

  it('keeps each turn’s bookkeeper: its records, its call by id, and whether the turn stopped waiting (milestone 4c)', async () => {
    const log = LogSession.open(root(), info)
    const turn = await runTurn(fixture, yardScene(), 'Tobin?', llm, () => {}, { log: log.id })
    const written = { id: turn.trace.turnId, input: 'Tobin?', beats: turn.beats, plan: turn.plan }
    const kept = await bookkeep(fixture, yardScene(), written, async () => '{"secrets": [], "changed": "Mara presses him."}')
    log.bookkeeping(kept.trace)
    log.bookkeeping({ ...kept.trace, turnId: 'late-turn', calls: [] }, true)
    const read = readSession(log.dir)
    expect(read.bookkeeping).toMatchObject([
      {
        turnId: turn.trace.turnId,
        calls: [`${turn.trace.turnId}:bookkeeper`],
        records: { source: 'bookkeeper', changed: 'Mara presses him.' }
      },
      { turnId: 'late-turn', calls: [], late: true }
    ])
    expect(read.calls.get(`${turn.trace.turnId}:bookkeeper`)).toMatchObject({ role: 'bookkeeper' })
  })

  it('reads a turn the player cut in on as it was shown, with the cut beats kept aside (Milestone 5 task 8c)', async () => {
    const log = LogSession.open(root(), info)
    const turn = await runTurn(fixture, yardScene(), 'Tobin?', llm, () => {}, { log: log.id })
    log.turn(turn.trace)
    log.cut({ sceneId: turn.trace.sceneId, turnId: turn.trace.turnId, after: 1, of: 2 })
    const read = readSession(log.dir).turns[0]!
    expect(read.beats.map((b) => b.beat)).toEqual(turn.beats.slice(0, 1))
    expect(read.cut!.map((b) => b.beat)).toEqual(turn.beats.slice(1))
    expect(read.interrupted).toEqual({ after: 1, of: 2 })
    // The turns file itself keeps every beat written.
    expect(readFileSync(join(log.dir, FILES.turns), 'utf8')).toContain('Well?')
  })

  it('never writes an API key: session models carry profile, model and temperature only', () => {
    const settings = SettingsSchema.parse({
      writer: { baseUrl: 'https://x.example/v1?key=sk-secret', apiKey: 'sk-secret', model: 'strong' },
      director: { baseUrl: 'https://x', apiKey: 'sk-other', model: 'fast' }
    })
    const models = roleModels(settings)
    expect(models).toEqual({
      director: { profile: 'director', model: 'fast', temperature: 0.8 },
      writer: { profile: 'writer', model: 'strong', temperature: 0.8 },
      bookkeeper: { profile: 'writer', model: 'strong', temperature: 0.8 },
      summary: { profile: 'writer', model: 'strong', temperature: 0.8 }
    })
    const log = LogSession.open(root(), { ...info, models })
    log.close()
    expect(readFileSync(join(log.dir, FILES.session), 'utf8')).not.toMatch(/sk-|x\.example/)
  })
})

describe('PlayLogs', () => {
  const make = (on = true) =>
    new PlayLogs(
      root(),
      fixture,
      () => ({ engine: '0.2.0', models: {} }),
      () => on
    )

  it('logs turns into the open session, starting one if none was begun, and closes it on end', async () => {
    const logs = make()
    const id = logs.sessionForTurn()!
    const outcome = await runTurn(fixture, yardScene(), 'Tobin?', llm, () => {}, { log: id })
    const details = logs.turn(outcome.trace, { location: 'the-yard', cast: ['mara', 'tobin'] })!
    expect(details).toMatchObject({ session: id, turn: { turnId: outcome.trace.turnId }, scores: [] })
    expect(details.calls.map((c) => c.role)).toEqual(['director', 'writer'])
    logs.end()
    const read = readSession(join(logs.dir, id))
    expect(read.session.from).toBe('unknown')
    expect(read.session.endedAt).toBeDefined()
    expect(read.scenes).toEqual([expect.objectContaining({ type: 'start', location: 'the-yard' })])
    // Read back from disk, the details match.
    expect(logs.details(id, outcome.trace.turnId)!.turn).toEqual(details.turn)
  })

  it('flags a turn from an earlier session in the current one, and finds it again; newer replaces older, a clear removes', async () => {
    const logs = make()
    const first = logs.begin('new game')!
    const outcome = await runTurn(fixture, yardScene(), 'Tobin?', llm, () => {}, { log: first })
    logs.turn(outcome.trace, { location: 'the-yard', cast: [] })
    const second = logs.begin('slot1')!
    expect(second).not.toBe(first)
    const target = { turnSession: first, turnId: outcome.trace.turnId, beat: 2, speaker: 'mara', text: 'Well?' }
    logs.flag({ ...target, flag: { rating: 'meh', reasons: [], note: '' } }, new Date('2026-11-05T20:00:00Z'))
    logs.flag({ ...target, flag: { rating: 'bad', reasons: ['voice'], note: 'too polite' } }, new Date('2026-11-05T20:01:00Z'))
    const flags = logs.flagsFor([{ session: first, turnId: outcome.trace.turnId }])
    expect(flags).toEqual([
      expect.objectContaining({
        session: second,
        turnSession: first,
        beat: 2,
        flag: { rating: 'bad', reasons: ['voice'], note: 'too polite' }
      })
    ])
    logs.flag({ ...target, flag: null }, new Date('2026-11-05T20:02:00Z'))
    expect(logs.flagsFor([{ session: first, turnId: outcome.trace.turnId }])).toEqual([])
  })

  it('writes nothing with logging off', async () => {
    const logs = make(false)
    expect(logs.begin('new game')).toBeNull()
    expect(logs.sessionForTurn()).toBeNull()
    const outcome = await runTurn(fixture, yardScene(), 'Tobin?', llm)
    expect(logs.turn(outcome.trace, { location: 'the-yard', cast: [] })).toBeNull()
    expect(readdirSync(logs.dir)).toEqual([])
  })
})

describe('the place view in the play log (Milestone 6 task 10)', () => {
  it('records what the player did between scenes in the scenes file, and reads it back', () => {
    const dir = root()
    const log = LogSession.open(dir, info, new Date(2026, 10, 30, 20, 0), '2026-11-30_2000_p1a2')
    log.place({ type: 'travel', from: 'location.a.b.yard', to: 'location.a.c.steps', minutes: 15, time: 1215 })
    log.place({ type: 'wait', at: 'location.a.c.steps', for: { kind: 'minutes', minutes: 60 }, minutes: 45, arrived: ['wren'], time: 1260 })
    log.place({ type: 'settling', by: 'talk', ms: 1200 })
    log.close(new Date(2026, 10, 30, 20, 5))
    const read = readSession(join(dir, log.id))
    expect(read.scenes.map((s) => (s.type === 'place' ? s.event.type : s.type))).toEqual(['travel', 'wait', 'settling'])
  })
})
