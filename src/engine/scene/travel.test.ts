import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import type { GameState } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { runTurn, type TurnLlm } from './runTurn'
import { cutTurn, applyTurn } from './turn'
import { buildSceneDirectorPrompt } from './sceneDirector'

// Going somewhere by words in a scene, and going along (time and travel §3; npc design §2; Milestone 6 task 5). The
// fixture's yard is in East Gate, in the lower tier; the Tally House is next door, the Ferry Steps in another region of
// the tier, and Lamp Street in the upper tier.

const STEPS = 'location.lower.riverside.ferry-steps'
const STREET = 'location.upper.lamp-hill.lamp-street'

/** The yard, knowing the whole map, at an hour when Wren's night ferry has just begun. */
function yard(time = 22 * 60): GameState {
  const state = yardScene(3)
  return { ...state, time, discovered: [...state.discovered, STEPS, STREET, 'location.lower.riverside', 'location.upper.lamp-hill'] }
}

const plan = (extra: object) => ({
  player_action: { doing: 'heads off', uncertain: false },
  checks: [],
  focus: ['mara'],
  moments: [{ who: 'mara', lands: 'the player wants to go', wants: 'to go along' }],
  pressures: [],
  draws_on: [],
  stakes: 'where the night goes',
  ...extra
})

const WRITTEN = 'Mara: "Fine. Let\'s go."\nNARRATION: You set off together.'

function scripted(directed: object): TurnLlm & { prompts: Prompt[] } {
  const prompts: Prompt[] = []
  return {
    prompts,
    direct: async (p) => (prompts.push(p), JSON.stringify(directed)),
    write: async (p, onDelta) => (prompts.push(p), onDelta(WRITTEN), WRITTEN)
  }
}

describe('a move in a scene', () => {
  it('is offered to the director with the places the player knows, their minutes, and which leave the tier', () => {
    const { user } = buildSceneDirectorPrompt(fixture, yard(), 'Let’s go.')
    expect(user).toContain('# Places the player could go')
    expect(user).toContain('- The Ferry Steps (Riverside, The Lower Ward): 15 min.')
    expect(user).toMatch(/- Lamp Street \([^)]*\): 30 min, another tier\./)
  })

  it('within the tier: the scene goes on at the new place, with whoever comes and whoever is scheduled there', async () => {
    const llm = scripted(plan({ move: { to: 'the ferry steps', with: [] } }))
    const out = await runTurn(fixture, yard(), 'Let’s go down to the ferry.', llm)
    // The writer is told where to, who comes and who stays, and to stop at setting off.
    expect(llm.prompts[1]!.user).toContain('# Setting off\nThis turn ends with you setting off for The Ferry Steps, 15 minutes away.')
    expect(llm.prompts[1]!.user).toContain('Staying here: Tobin.')
    const s = out.state
    expect(s.scene!.locationId).toBe('ferry-steps')
    expect(s.at).toBe(STEPS)
    expect(s.scene!.departed).toEqual(['tobin'])
    expect(s.scene!.cast).toContain('wren')
    expect(s.scene!.ended).toBe(false)
    expect(s.time).toBe(22 * 60 + 1 + 15)
    // The next turn knows it has just arrived, and who was there.
    const next = buildSceneDirectorPrompt(fixture, s, 'Evening, Wren.')
    expect(next.user).toContain('The player just came here from The Guild Yard, 15 minutes away. Here on arrival: Wren.')
  })

  it('to another tier: the scene ends after this turn, and the way waits for the scene to close', async () => {
    const out = await runTurn(fixture, yard(), 'Up to Lamp Street.', scripted(plan({ move: { to: 'Lamp Street', with: ['Tobin'] } })))
    const s = out.state
    expect(s.scene!.ended).toBe(true)
    expect(s.scene!.departure).toEqual({ to: STREET, minutes: 30 })
    expect(s.scene!.locationId).toBe('the-yard')
    expect(out.corrections).toContain('tobin stays: only the party and those going along cross to another tier')
  })

  it('is refused to a place the player doesn’t know that isn’t nearby, and to where the scene already is', async () => {
    const start = yardScene(3)
    const far = await runTurn(fixture, start, 'To the ferry.', scripted(plan({ move: { to: 'The Ferry Steps', with: [] } })))
    expect(far.corrections).toContain("no move: the player doesn't know The Ferry Steps, and it isn't nearby")
    expect(far.state.scene!.locationId).toBe('the-yard')
    const here = await runTurn(fixture, start, 'Stay.', scripted(plan({ move: { to: 'The Guild Yard', with: [] } })))
    expect(here.corrections).toContain('no move: the scene is already at The Guild Yard')
  })

  it('finds a nearby place the player didn’t know yet, and discovers it on arrival', async () => {
    const start = yardScene(3)
    start.discovered = start.discovered.filter((id) => id !== 'location.lower.east-gate.tally-house')
    const out = await runTurn(fixture, start, 'Somewhere quieter?', scripted(plan({ move: { to: 'The Tally House', with: [] } })))
    expect(out.state.scene!.locationId).toBe('tally-house')
    expect(out.state.discovered).toContain('location.lower.east-gate.tally-house')
  })

  it('never happens on a turn the player cut in on before its end', async () => {
    const out = await runTurn(fixture, yard(), 'Let’s go.', scripted(plan({ move: { to: 'The Ferry Steps', with: [] } })))
    const before = yard()
    const cut = applyTurn(fixture, before, cutTurn(fixture, out.written, 1))
    expect(cut.scene!.locationId).toBe('the-yard')
  })
})

describe('going along', () => {
  it('starts on the director’s word, so the one who agreed crosses a tier with the player', async () => {
    const out = await runTurn(
      fixture,
      yard(),
      'Come up to Lamp Street with me, Tobin.',
      scripted(
        plan({
          set_accompanying: [{ who: 'tobin', reason: 'keeping the player company', until: 'until morning' }],
          move: { to: 'Lamp Street', with: ['tobin'] }
        })
      )
    )
    // The player spoke to Tobin, so he is in focus (Milestone 6.5 task 4).
    expect(out.corrections).toEqual(['added tobin to focus: the player addressed them'])
    expect(out.state.accompanying).toEqual([
      { id: 'tobin', reason: 'keeping the player company', until: 'until morning', since: 22 * 60 + 1 }
    ])
    expect(out.state.scene!.departure).toEqual({ to: STREET, minutes: 30 })
  })

  it('is refused for a party member, and ends on the director’s word', async () => {
    const asked = await runTurn(fixture, yard(), 'Come along.', scripted(plan({ set_accompanying: [{ who: 'mara', reason: 'x' }] })))
    expect(asked.corrections).toContain("mara can't go along: mara is in the party")
    const going = { ...yard(), accompanying: [{ id: 'tobin', reason: 'company', since: 0 }] }
    const done = await runTurn(
      fixture,
      going,
      'Go home, Tobin.',
      scripted(plan({ end_accompanying: [{ who: 'Tobin', reason: 'sent home' }] }))
    )
    expect(done.state.accompanying).toEqual([])
  })
})

describe('In the room and the location log (task 6)', () => {
  const small = { ...fixture, ruleset: { ...fixture.ruleset, cast: { ...fixture.ruleset.cast, cap: 2 } } }

  /** The yard with Wren over the cap, In the room. */
  const crowded = (): GameState => {
    const state = yard()
    return { ...state, scene: { ...state.scene!, inRoom: ['wren'] } }
  }

  it('shows those In the room to the director with their id, and to the writer by how the player would know them', async () => {
    const llm = scripted(plan({}))
    await runTurn(small, crowded(), 'Who’s that by the gate?', llm)
    const [director, writer] = llm.prompts
    expect(director!.user).toMatch(/# In the room[^\n]*\n- [^\n]*\[wren\], whom the player hasn't met/)
    expect(writer!.user).toContain('# In the room')
    // By her look (the fixture's look happens to start with her name), never her id.
    expect(writer!.user).toContain('- Wren, plainly dressed.')
    expect(writer!.user).not.toContain('[wren]')
  })

  it('draws someone in only when a place is free after the turn’s departures', async () => {
    const full = await runTurn(small, crowded(), 'Wren! Over here.', scripted(plan({ draw_in: ['Wren'] })))
    expect(full.corrections).toContain('wren stays In the room: the scene is full (at most 2)')
    expect(full.state.scene!.inRoom).toEqual(['wren'])
    const freed = await runTurn(small, crowded(), 'Wren! Over here.', scripted(plan({ leaves: ['tobin'], draw_in: ['Wren'] })))
    expect(freed.state.scene!.inRoom).toEqual([])
    expect(freed.state.scene!.cast).toContain('wren')
  })

  it('remembers a walk-on’s line for the next scene at the place', async () => {
    const out = await runTurn(
      fixture,
      yard(),
      'Morning, clerk.',
      scripted(plan({ walk_ons: [{ id: 'clerk', line: 'stamps the ledger' }] }))
    )
    expect(out.state.locationLog.map((e) => e.line)).toEqual(['stamps the ledger'])
    const next = { ...out.state, time: out.state.time + 24 * 60, scene: { ...out.state.scene!, id: 'scene-next', turns: [] } }
    expect(buildSceneDirectorPrompt(fixture, next, 'Back again.').user).toMatch(
      /# Walk-ons seen here before[^\n]*\n- [^\n]*1 day ago: stamps the ledger/
    )
  })
})
