import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import type { TurnLlm } from '@engine/scene'
import { AUTO_SLOT_ID, closeKnowledge, type GameState, type SaveSummary, type SlotId } from '@engine/state'
import { EntrySchema } from '@engine/knowledge'
import { fixture, yardScene } from '@tests/fixture'
import type { Pack } from '@engine/pack'
import { GameSession, type SessionHooks, type SessionLlm } from './session'

// The session controller (Milestone 6 task 0b.7): the order of a game's events, written once for the app, the bench
// and the preview. These are the sequences the Electron main process ran untested until it.

const PLAN = {
  player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
  checks: [],
  focus: ['mara', 'tobin'],
  moments: [
    { who: 'mara', lands: 'the question she has no good answer to', wants: 'to close it down' },
    { who: 'tobin', lands: 'a question he could answer', wants: 'to stay out of it' }
  ],
  pressures: [],
  draws_on: [],
  stakes: 'whether Kit believes there is one book'
}
const STEPS = 'location.lower.riverside.ferry-steps'
const STREET = 'location.upper.lamp-hill.lamp-street'
const SCENE = ['Mara: "One book, Kit."', 'Tobin: "That\'s not what the shelf says."', 'NARRATION: Tobin looks at the floor.'].join('\n')
const OPENING = 'NARRATION: Tobin leans on the wall by the gate.\nNARRATION: You come into the yard with Mara at your side.'

/** A scripted game: every call recorded, the bookkeeper held until `release()` when `hold` is set. */
function harness(options: { hold?: boolean; failTurn?: boolean; pack?: Pack } = {}) {
  const calls: { role: string; prompt?: Prompt }[] = []
  const saved = new Map<SlotId, GameState>()
  const errors: string[] = []
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const turn: TurnLlm = {
    direct: async (prompt) => {
      calls.push({ role: 'director', prompt })
      if (options.failTurn) throw new Error('the endpoint is down')
      return JSON.stringify(PLAN)
    },
    write: async (prompt, onDelta) => {
      const opening = prompt.system.includes('establishing')
      calls.push({ role: opening ? 'opening' : 'writer', prompt })
      const text = opening ? OPENING : SCENE
      onDelta(text)
      return text
    }
  }
  const llm: SessionLlm = {
    turn,
    bookkeeper: {
      call: async (prompt) => {
        calls.push({ role: 'bookkeeper', prompt })
        if (options.hold) await held
        return '{"secrets": [], "new": [], "changed": "Mara denied a second book."}'
      },
      waitMs: 10_000
    },
    summarize: async (prompt) => {
      calls.push({ role: 'summary', prompt })
      return ''
    }
  }
  const hooks: SessionHooks = { error: (where, message) => errors.push(`${where}: ${message}`) }
  let n = 0
  const session = new GameSession({
    pack: options.pack ?? fixture,
    llm: () => llm,
    saves: {
      save: (slotId, state) => (saved.set(slotId, state), { slotId } as SaveSummary),
      load: (slotId) => saved.get(slotId)!
    },
    hooks,
    sceneId: () => `scene-${++n}`,
    autosave: true
  })
  const roles = () => calls.map((c) => c.role)
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { session, calls, roles, saved, errors, release, settled }
}

describe('a game session', () => {
  it('starts a new game on the pack’s start and opens its first scene', async () => {
    const { session, roles, saved, settled } = harness()
    const state = await session.newGame(7)
    expect(state.scene).toMatchObject({ id: 'scene-1', locationId: fixture.manifest.start.location })
    expect(state.scene!.cast).toEqual(fixture.manifest.start.cast)
    expect(roles()).toEqual(['opening'])
    await settled()
    expect(saved.get(AUTO_SLOT_ID)).toBe(session.state)
  })

  it('keeps a turn provisional until it is settled, then applies its bookkeeper before the next turn', async () => {
    const { session, roles } = harness()
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    expect(roles()).toEqual(['director', 'writer'])
    expect(session.state!.scene!.turns[0]!.records?.source).not.toBe('bookkeeper')
    session.settle(session.state!.scene!.turns[0]!.id)
    await session.turn('And the shelf?')
    expect(roles()).toEqual(['director', 'writer', 'bookkeeper', 'director', 'writer'])
    expect(session.state!.scene!.turns[0]!.records).toMatchObject({ source: 'bookkeeper', changed: 'Mara denied a second book.' })
  })

  it('settles the last turn whole when the next is sent without a cut', async () => {
    const { session, roles } = harness()
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    await session.turn('And the shelf?')
    expect(roles().filter((r) => r === 'bookkeeper')).toHaveLength(1)
    expect(session.state!.scene!.turns[0]!.interrupted).toBeUndefined()
  })

  it('cuts the last turn where the player cut in, and its bookkeeper reads only the beats kept', async () => {
    const { session, calls } = harness()
    session.resume(yardScene(13))
    const first = await session.turn('Is there a second ledger, Mara?')
    const turnId = first.state.scene!.turns[0]!.id
    const events: string[] = []
    await session.turn('Wait.', { cut: { turnId, after: 1 }, emit: (e) => events.push(e.type) })
    const cut = session.state!.scene!.turns[0]!
    expect(cut.interrupted).toEqual({ after: 1, of: 3 })
    expect(cut.beats).toHaveLength(1)
    const kept = calls.filter((c) => c.role === 'bookkeeper')
    expect(kept).toHaveLength(1)
    expect(kept[0]!.prompt!.user).not.toContain("That's not what the shelf says")
    expect(events.slice(0, 2)).toEqual(['catching-up', 'caught-up'])
  })

  it('autosaves a turn the player hasn’t finished reading as it stands; a save by hand waits for its records', async () => {
    const { session, saved, roles, release, settled } = harness({ hold: true })
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    await settled()
    expect(roles()).not.toContain('bookkeeper')
    expect(saved.get(AUTO_SLOT_ID)!.scene!.turns).toHaveLength(1)
    const manual = session.save('1' as SlotId)
    await settled()
    expect(roles()).toContain('bookkeeper')
    expect(saved.has('1' as SlotId)).toBe(false)
    release()
    await manual
    expect(saved.get('1' as SlotId)!.scene!.turns[0]!.records?.source).toBe('bookkeeper')
  })

  it('cancels the calls in flight when aborted, and goes on afterwards', async () => {
    const harnessed = harness()
    let signal: AbortSignal | undefined
    const session = new GameSession({
      pack: fixture,
      llm: (s) => {
        signal = s
        return {
          turn: {
            direct: () => new Promise((_resolve, reject) => s.addEventListener('abort', () => reject(s.reason))),
            write: async () => ''
          },
          summarize: async () => ''
        }
      },
      saves: { save: () => ({}) as SaveSummary, load: () => harnessed.session.state! }
    })
    const before = session.resume(yardScene(13))
    const turn = session.turn('Is there a second ledger, Mara?')
    while (!signal) await new Promise((resolve) => setTimeout(resolve, 0))
    session.abort('The game was closed.')
    await expect(turn).rejects.toThrow('The game was closed.')
    expect(signal!.aborted).toBe(true)
    expect(session.state).toEqual(before)
    expect(session.running).toBe(false)
  })

  it('runs one request at a time', async () => {
    const { session } = harness()
    session.resume(yardScene(13))
    const one = session.turn('Is there a second ledger, Mara?')
    await expect(session.turn('And another?')).rejects.toThrow('A turn is still running.')
    await one
  })

  it('reports a failed turn and leaves the game as it was', async () => {
    const { session, errors } = harness({ failTurn: true })
    const before = session.resume(yardScene(13))
    await expect(session.turn('Is there a second ledger, Mara?')).rejects.toThrow('the endpoint is down')
    expect(errors).toEqual(['turn: the endpoint is down'])
    expect(session.state).toEqual(before)
    expect(session.running).toBe(false)
  })

  it('ends a scene: the relationship calls, the player’s answers, the memory calls, and the scene closes', async () => {
    const { session, roles } = harness()
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    await session.judge()
    while (session.state!.scene!.pendingTies.length > 0) session.answerTie(true)
    const closed = await session.endScene()
    expect(closed.state.scene).toBeNull()
    expect(closed.reports.map((r) => r.id).sort()).toEqual(['mara', 'tobin'])
    // Two relationship calls, two memory calls, and the knowledge audit with its one correction attempt (the stand-in
    // model's empty reply can't be read; Milestone 6.6 task 6).
    expect(roles()).toEqual(['director', 'writer', 'bookkeeper', 'summary', 'summary', 'summary', 'summary', 'summary', 'summary', 'summary'])
  })

  it('ends a scene in one wave: the summary waits only for the relationship calls, the memories settle after (task 9)', async () => {
    let release: () => void = () => {}
    const memoriesHeld = new Promise<void>((r) => (release = r))
    const roles: string[] = []
    const closes: string[][] = []
    const session = new GameSession({
      pack: fixture,
      llm: () => ({
        turn: {
          direct: async () => JSON.stringify(PLAN),
          write: async (_p, onDelta) => (onDelta(SCENE), SCENE)
        },
        summarize: async (prompt) => {
          const memory = prompt.system.startsWith('You write what one character remembers')
          roles.push(memory ? 'memory' : prompt.system.startsWith('You check what one scene') ? 'knowledge' : 'relationship')
          if (memory) {
            await memoriesHeld
            return JSON.stringify({ memories: [{ text: 'Kit asked about the books.', level: 'normal', why: '' }] })
          }
          return JSON.stringify({ warmth: 'warmer', bond: 'same' })
        }
      }),
      saves: { save: () => ({}) as SaveSummary, load: () => yardScene(13) },
      hooks: { settled: ({ reports }) => closes.push(reports.map((r) => r.memories[0]?.text ?? '')) }
    })
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    await session.judge()
    // Every witness's relationship and memory call started together, with the knowledge audit; the memories are still out.
    expect(roles.sort()).toEqual(['knowledge', 'knowledge', 'memory', 'memory', 'relationship', 'relationship'])
    expect(session.settling).toBe(true)
    const shown = await session.endScene()
    expect(shown.state.scene).toBeNull()
    expect(shown.reports.map((r) => [r.id, r.pending, r.memories.length])).toEqual([
      ['mara', true, 0],
      ['tobin', true, 0]
    ])
    // Meters move once the memories are in, with the rest of the close.
    expect(shown.state.meters['mara']).toEqual(yardScene(13).meters['mara'])
    let saved = false
    const save = session.save(AUTO_SLOT_ID).then(() => (saved = true))
    await new Promise((r) => setTimeout(r, 0))
    expect(saved).toBe(false)
    release()
    await session.settled()
    await save
    expect(session.settling).toBe(false)
    expect(closes).toEqual([['Kit asked about the books.', 'Kit asked about the books.']])
    expect(session.state!.memories.map((m) => m.owner).sort()).toEqual(['mara', 'tobin'])
    expect(session.state!.meters['mara']!['warmth']).toBeGreaterThan(yardScene(13).meters['mara']!['warmth']!)
    expect(session.jobRecords.map((j) => j.kind).sort()).toEqual(['close', 'knowledge', 'memory', 'memory', 'relationship'])
  })

  it('logs why a scene ended, its timings and the re-runs, and what the player did between scenes (task 10)', async () => {
    const events: string[] = []
    const ends: { endedBy?: string; kinds: string[]; reruns: number }[] = []
    let clock = 0
    const session = new GameSession({
      pack: { ...fixture, player: { ...fixture.player, home: 'the-yard' } },
      llm: () => ({
        turn: { direct: async () => JSON.stringify(PLAN), write: async (_p, onDelta) => (onDelta(SCENE), SCENE) },
        summarize: async () => JSON.stringify({ warmth: 'same', bond: 'same', memories: [{ text: 'A quiet night.', level: 'fleeting' }] })
      }),
      saves: { save: () => ({}) as SaveSummary, load: () => yardScene(13) },
      now: () => new Date(++clock * 1000),
      hooks: {
        place: (e) => events.push(e.type),
        sceneEnd: (t) =>
          ends.push({
            ...(t.endedBy && { endedBy: t.endedBy }),
            kinds: (t.timing?.jobs ?? []).map((j) => j.kind).sort(),
            reruns: t.timing?.reruns.length ?? -1
          })
      }
    })
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    await session.judge()
    await session.endScene()
    await session.settled()
    expect(ends).toEqual([{ endedBy: 'player', kinds: ['close', 'knowledge', 'memory', 'memory', 'relationship'], reruns: 0 }])
    const start = session.state!
    session.resume({ ...start, discovered: [...start.discovered, 'location.lower.riverside', STEPS] })
    await session.travel(STEPS)
    await session.wait({ kind: 'minutes', minutes: 15 })
    await session.travel('location.lower.east-gate.the-yard')
    await session.sleep()
    await session.save('slot1' as SlotId)
    expect(events).toEqual(['travel', 'wait', 'travel', 'sleep', 'save'])
  })

  it('closes a scene where nothing was said with no calls', () => {
    const { session, roles } = harness()
    session.resume(yardScene(13))
    expect(session.leaveScene().scene).toBeNull()
    expect(roles()).toEqual([])
  })

  it('moves to the next morning between scenes, then opens the next scene', async () => {
    const { session } = harness()
    const start = session.resume({ ...yardScene(13), scene: null })
    const night = await session.nextDay()
    expect(night.state.time).toBeGreaterThan(start.time)
    const next = await session.enterScene()
    expect(next.scene!.id).toBe('scene-1')
    expect(next.scene!.opening?.length).toBeGreaterThan(0)
  })

  it('travels between scenes, then opens the next scene where the player is, with whoever is there (task 5)', async () => {
    const { session, roles } = harness()
    const start = { ...yardScene(13), scene: null, time: 22 * 60 }
    session.resume({ ...start, discovered: [...start.discovered, 'location.lower.riverside', STEPS] })
    const went = await session.travel(STEPS)
    expect(went.minutes).toBe(15)
    expect(went.state).toMatchObject({ at: STEPS, time: 22 * 60 + 15 })
    expect(roles()).toEqual([])
    const next = await session.enterScene()
    expect(next.scene!.locationId).toBe('ferry-steps')
    expect(next.scene!.cast).toEqual(['mara', 'wren'])
  })

  // Milestone 6.5 task 12 (2026-12-11 play): the next scene's opening knows what the player was just doing.
  it('keeps what a scene left behind, and the next opening reads it with where the player came from', async () => {
    const { session, calls } = harness()
    const start = { ...yardScene(13), time: 22 * 60 }
    session.resume({ ...start, discovered: [...start.discovered, 'location.lower.riverside', STEPS] })
    await session.turn('Is there a second ledger, Mara?')
    await session.endScene()
    await session.settled()
    expect(session.state!.lastScene).toMatchObject({ location: 'the-yard', endedBy: 'player', with: ['mara'], others: ['tobin'] })
    await session.travel(STEPS)
    await session.enterScene()
    const opening = calls.filter((c) => c.role === 'opening').at(-1)!.prompt!.user
    expect(opening).toContain("# You now\nYou're arriving now, from The Guild Yard (the way took 15 minutes).")
    expect(opening).toMatch(
      /# Just before this[^\n]*\n- Your last scene was at The Guild Yard, 15 minutes ago, with Mara and Tobin\.\n- How it ended:\n  [^\n]+: Is there a second ledger, Mara\?/
    )
  })

  it('refuses to travel during a scene: a scene moves by words', async () => {
    const { session } = harness()
    session.resume(yardScene(13))
    await expect(session.travel(STEPS)).rejects.toThrow(/scene is in progress/)
  })

  it('closes a scene that set off for another tier, then travels the way (task 5)', async () => {
    const { session } = harness()
    session.resume(yardScene(13))
    await session.turn('Is there a second ledger, Mara?')
    const played = await session.caughtUp()
    const leaving = { ...played, scene: { ...played.scene!, ended: true, departure: { to: STREET, minutes: 30 } } }
    session.resume(leaving)
    await session.judge()
    while (session.state!.scene!.pendingTies.length > 0) session.answerTie(true)
    const closed = await session.endScene()
    expect(closed.state.scene).toBeNull()
    expect(closed.state.at).toBe(STREET)
    expect(closed.state.time).toBe(leaving.time + 30)
    expect(closed.state.discovered).toContain(STREET)
  })

  it('settles a scene that set off for another tier by its closing snapshot, not the trip after it (Milestone 6.6 task 9a)', async () => {
    // A notice that expires ten minutes after the scene closes: the close keeps it, though the trip takes thirty.
    const start = yardScene(13)
    const notice = EntrySchema.parse({
      id: 'gate-notice',
      version: 1,
      kind: 'fact',
      short: 'A notice on the gate',
      text: 'A notice on the yard gate lists tonight’s carts.',
      ties: { places: ['the-yard'] },
      keywords: ['notice'],
      audience: { common: true },
      origin: 'authored',
      expires: { at: start.time + 10 }
    })
    const pack: Pack = { ...fixture, knowledge: [...(fixture.knowledge ?? []), notice] }
    const { session } = harness({ pack })
    session.resume(start)
    await session.turn('Is there a second ledger, Mara?')
    const played = await session.caughtUp()
    const leaving = { ...played, scene: { ...played.scene!, ended: true, departure: { to: STREET, minutes: 30 } } }
    session.resume(leaving)
    await session.judge()
    while (session.state!.scene!.pendingTies.length > 0) session.answerTie(true)
    await session.endScene()
    const settled = await session.caughtUp()
    expect(settled.time).toBe(leaving.time + 30)
    expect(settled.memories.length).toBeGreaterThan(leaving.memories.length)
    expect(settled.knowledge.retired).not.toContain('gate-notice')
    // Closed at the time it is now, it would have gone.
    expect(closeKnowledge(pack, settled).knowledge.retired).toContain('gate-notice')
  })

  it('sleeps only at home, to the next morning, awake from then (task 8)', async () => {
    const { session } = harness()
    session.resume({ ...yardScene(13), scene: null })
    await expect(session.sleep()).rejects.toThrow('You can only sleep at home.')
    const homed: Pack = { ...fixture, player: { ...fixture.player, home: 'the-yard' } }
    const athome = harness({ pack: homed })
    athome.session.resume({ ...yardScene(13), scene: null })
    const morning = (await athome.session.sleep()).state
    expect(morning.time).toBe(24 * 60 + fixture.ruleset.clock.morning)
    expect(morning).toMatchObject({ awake: morning.time, upkept: morning.time })
  })

  it('waits at the place, cut short by an arrival (task 8)', async () => {
    const { session } = harness()
    const start = { ...yardScene(13), scene: null, time: 21 * 60 }
    session.resume({ ...start, discovered: [...start.discovered, 'location.lower.riverside', STEPS] })
    await session.travel(STEPS)
    const waited = await session.wait({ kind: 'period', period: 'night' })
    expect(waited).toMatchObject({ minutes: 45, arrived: ['wren'] })
    expect(waited.state.time).toBe(22 * 60)
  })

  it('runs the daily upkeep once the player has stayed up past the limit, at the next stop between scenes (task 8)', async () => {
    const { session } = harness()
    const start = { ...yardScene(13), scene: null }
    // Awake since 06:00 Monday; the limit is 20 hours, so the upkeep is due from 02:00 Tuesday.
    const late = { ...start, time: 24 * 60 + 90, discovered: [...start.discovered, 'location.lower.riverside', STEPS] }
    session.resume(late)
    expect((await session.travel(STEPS)).state.upkept).toBe(late.upkept)
    const after = await session.wait({ kind: 'minutes', minutes: 15 })
    expect(after.state.upkept).toBe(after.state.time)
    // Once: staying up further runs nothing more until the player sleeps.
    const again = await session.wait({ kind: 'minutes', minutes: 15 })
    expect(again.state.upkept).toBe(after.state.upkept)
  })

  it('refuses a save that doesn’t fit the pack', () => {
    const { session, saved } = harness()
    const state = yardScene(13)
    saved.set('2' as SlotId, { ...state, scene: { ...state.scene!, cast: ['nobody'] } })
    expect(() => session.load('2' as SlotId)).toThrow(/doesn't fit/)
  })
})
