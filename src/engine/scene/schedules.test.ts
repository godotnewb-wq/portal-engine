import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import { createInitialState, dueToLeave, endingSoon, startScene, type GameState } from '@engine/state'
import { fixture } from '@tests/fixture'
import { runTurn, type TurnLlm } from './runTurn'
import { buildSceneDirectorPrompt } from './sceneDirector'

// Schedules during a scene (time and travel §6–7; Milestone 6 task 7). In the test pack Wren runs the night ferry at the
// Ferry Steps, 22:00–02:00 every day; the copyist copies tallies at the Tally House 06:00–12:00 and 12:00–18:00 on weekdays.
// The game opens on a Monday; the test pack's duration words are "a breath" (1 min) and "a spell" (15).

/** A scene in play at a place and hour, with the schedules running. */
function at(location: string, time: number, cast: string[], scheduled = true): GameState {
  const state = { ...createInitialState(fixture, 5), time }
  return startScene(fixture, state, location, cast, `scene-${time}`, undefined, [], scheduled)
}

const plan = (extra: object = {}) => ({
  player_action: { doing: 'waits by the water', uncertain: false },
  checks: [],
  focus: ['mara'],
  moments: [{ who: 'mara', lands: 'a quiet night', wants: 'to keep watch' }],
  pressures: [],
  draws_on: [],
  stakes: 'nothing much',
  ...extra
})

function scripted(directed: object): TurnLlm & { prompts: Prompt[] } {
  const prompts: Prompt[] = []
  const text = 'Mara: "Quiet."'
  return {
    prompts,
    direct: async (p) => (prompts.push(p), JSON.stringify(directed)),
    write: async (p, onDelta) => (prompts.push(p), onDelta(text), text)
  }
}

describe('arrivals', () => {
  it('bring in whoever’s haunt here begins as the turn’s time passes, and the next turn is told', async () => {
    const before = at('ferry-steps', 21 * 60 + 58, ['mara'])
    const out = await runTurn(fixture, before, 'We wait.', scripted(plan({ time: 'a spell' })))
    const scene = out.state.scene!
    expect(scene.cast).toEqual(['mara', 'wren'])
    expect(scene.arrivals).toEqual([{ id: 'wren', after: 1 }])
    expect(scene.hauntsHere).toContain('wren')
    const next = buildSceneDirectorPrompt(fixture, out.state, 'Evening.')
    expect(next.user).toContain('# Just arrived (on their own schedule)\n- Wren: runs the night ferry.')
  })

  it('go In the room when the scene is full, and not at all in a bench scene’s fixed cast', async () => {
    const small = { ...fixture, ruleset: { ...fixture.ruleset, cast: { ...fixture.ruleset.cast, cap: 1 } } }
    const full = await runTurn(small, at('ferry-steps', 21 * 60 + 58, ['mara']), 'We wait.', scripted(plan({ time: 'a spell' })))
    expect(full.state.scene!.cast).toEqual(['mara'])
    expect(full.state.scene!.inRoom).toEqual(['wren'])
    const bench = await runTurn(fixture, at('ferry-steps', 21 * 60 + 58, ['mara'], false), 'We wait.', scripted(plan({ time: 'a spell' })))
    expect(bench.state.scene!.cast).toEqual(['mara'])
  })
})

describe('departures', () => {
  const lateNight = () => at('ferry-steps', 24 * 60 + 110, ['mara', 'wren'])

  it('are told ahead, by the ruleset’s minutes, and back-to-back windows at one place run on', () => {
    expect(endingSoon(fixture, lateNight())).toEqual([{ id: 'wren', minutes: 10 }])
    expect(buildSceneDirectorPrompt(fixture, lateNight(), 'Nearly two.').user).toContain(
      '# Time here ends soon\n- Wren: in about 10 minutes.'
    )
    // The copyist's morning window ends at 12:00, but her afternoon one at the same desk begins then.
    expect(endingSoon(fixture, at('tally-house', 11 * 60 + 50, ['mara', 'pim']))).toEqual([])
    // The party keeps the player's hours, never their own.
    expect(endingSoon(fixture, at('ferry-steps', 24 * 60 + 110, ['mara']))).toEqual([])
  })

  it('happen once the time is over, unless the scene gives a reason to stay', async () => {
    const over = await runTurn(fixture, lateNight(), 'Long night.', scripted(plan({ time: 'a spell' })))
    expect(dueToLeave(fixture, over.state)).toEqual(['wren'])
    const left = await runTurn(fixture, over.state, 'Goodnight, Wren.', scripted(plan()))
    expect(left.corrections).toContain("wren's time here is over: leaves")
    expect(left.state.scene!.departed).toContain('wren')

    const kept = await runTurn(
      fixture,
      over.state,
      'One more crossing?',
      scripted(plan({ stays: [{ who: 'Wren', reason: 'one last crossing for a friend' }] }))
    )
    expect(kept.state.scene!.departed).not.toContain('wren')
    expect(kept.state.scene!.staying).toEqual({ wren: 'one last crossing for a friend' })
    // Asked once: with a reason given, she isn't told to go again.
    expect(dueToLeave(fixture, kept.state)).toEqual([])
  })

  it('refuse a reason to stay for someone whose time isn’t running out', async () => {
    const out = await runTurn(
      fixture,
      at('ferry-steps', 22 * 60 + 30, ['mara', 'wren']),
      'Stay.',
      scripted(plan({ stays: [{ who: 'wren', reason: 'x' }] }))
    )
    expect(out.corrections).toContain('"wren" has no time here running out')
  })
})
