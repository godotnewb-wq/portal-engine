import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import type { TurnLlm } from '@engine/scene'
import { AUTO_SLOT_ID, type GameState, type SaveSummary, type SlotId } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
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
const OPENING = 'NARRATION: Mara counts crates by the gate.\nNARRATION: Tobin leans on the wall.'

/** A scripted game: every call recorded, the bookkeeper held until `release()` when `hold` is set. */
function harness(options: { hold?: boolean; failTurn?: boolean } = {}) {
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
    pack: fixture,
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
    expect(roles()).toEqual(['director', 'writer', 'bookkeeper', 'summary', 'summary', 'summary', 'summary'])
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
    const went = session.travel(STEPS)
    expect(went.minutes).toBe(15)
    expect(went.state).toMatchObject({ at: STEPS, time: 22 * 60 + 15 })
    expect(roles()).toEqual([])
    const next = await session.enterScene()
    expect(next.scene!.locationId).toBe('ferry-steps')
    expect(next.scene!.cast).toEqual(['mara', 'wren'])
  })

  it('refuses to travel during a scene: a scene moves by words', () => {
    const { session } = harness()
    session.resume(yardScene(13))
    expect(() => session.travel(STEPS)).toThrow(/scene is in progress/)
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

  it('refuses a save that doesn’t fit the pack', () => {
    const { session, saved } = harness()
    const state = yardScene(13)
    saved.set('2' as SlotId, { ...state, scene: { ...state.scene!, cast: ['nobody'] } })
    expect(() => session.load('2' as SlotId)).toThrow(/doesn't fit/)
  })
})
