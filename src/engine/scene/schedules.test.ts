import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import { createInitialState, dueToLeave, endingSoon, startScene, type GameState } from '@engine/state'
import { fixture } from '@tests/fixture'
import { runTurn, type TurnLlm } from './runTurn'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { discoveryLines, worldLines } from './travel'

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
    // The turn's trace says so too (task 10), as Turn details and the bench report read it.
    expect(out.trace.world).toMatchObject({ minutes: 15, arrived: ['wren'], place: { before: 'ferry-steps', after: 'ferry-steps' } })
    expect(worldLines(out.trace.world!, (id) => id)).toEqual([
      'Clock: Mon 9 Mar, 21:58 → Mon 9 Mar, 22:13 (15 min)',
      'Arrived on their own schedule: wren'
    ])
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
      '# Time here ends soon (they may start to wrap up, but stay until their time is over unless the scene sends them sooner)\n- Wren: in about 10 minutes.'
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

  it('send someone out whom the plan both sends out and keeps', async () => {
    const over = await runTurn(fixture, lateNight(), 'Long night.', scripted(plan({ time: 'a spell' })))
    const both = await runTurn(
      fixture,
      over.state,
      'Goodnight, Wren.',
      scripted(plan({ leaves: ['wren'], stays: [{ who: 'wren', reason: 'one more crossing' }] }))
    )
    expect(both.corrections).toContain("wren leaves, so doesn't stay")
    expect(both.state.scene!.departed).toContain('wren')
    expect(both.state.scene!.staying).toEqual({})
  })
})

describe('names (task 8)', () => {
  it('are known from the player’s own words, from that turn’s prompts on', async () => {
    const night = at('ferry-steps', 22 * 60 + 5, ['mara', 'wren'])
    const said = "The player doesn't know their name yet"
    const llm = scripted(plan())
    const out = await runTurn(fixture, night, 'Evening, Wren.', llm)
    expect(llm.prompts[0]!.system).not.toContain(said)
    expect(out.state.named).toContain('wren')
  })

  it('tell the director and the writer who the player doesn’t know by name, and how they see them', async () => {
    const night = at('ferry-steps', 22 * 60 + 5, ['mara', 'wren'])
    const said = 'The player doesn\'t know their name yet: to the player they are "Wren, plainly dressed".'
    expect(buildSceneDirectorPrompt(fixture, night, 'Evening.').system).toContain(said)
    expect(buildSceneDirectorPrompt(fixture, { ...night, lastSeen: { wren: 0 } }, 'Evening.').system).not.toContain(said)
    const llm = scripted(plan({ focus: ['mara', 'wren'], moments: [] }))
    await runTurn(fixture, night, 'Evening.', llm)
    const writer = llm.prompts[1]!
    expect(`${writer.system}\n${writer.user}`).toContain(
      '(The player doesn\'t know Wren\'s name yet. Label their lines Wren; in the narration they are "Wren, plainly dressed" until someone names them.)'
    )
  })

  it('are learned from what a turn says: a stranger named in a line is known by name after it', async () => {
    const before = at('ferry-steps', 22 * 60 + 5, ['mara', 'wren'])
    expect(before.named).toEqual([])
    const named: TurnLlm = {
      direct: async () => JSON.stringify(plan()),
      write: async (_p, onDelta) => {
        const text = 'Mara: "That\'s Wren. She runs the ferry."'
        onDelta(text)
        return text
      }
    }
    const out = await runTurn(fixture, before, 'Who is that?', named)
    expect(out.state.named).toEqual(expect.arrayContaining(['mara', 'wren']))
  })
})

describe('the map in Turn details (task 10)', () => {
  it('reads the places and haunts a turn told the player of', () => {
    expect(
      discoveryLines(
        {
          places: [{ place: 'location.lower.riverside.ferry-steps', at: 1, words: 'down at the ferry steps' }],
          haunts: [{ who: 'wren', place: 'location.lower.riverside.ferry-steps', haunts: [0], at: 1, words: 'she runs the night ferry' }]
        },
        (id) => id
      )
    ).toEqual([
      'Discovered ferry steps (“down at the ferry steps”)',
      'Learned where wren can be found: ferry steps (“she runs the night ferry”)'
    ])
  })
})
