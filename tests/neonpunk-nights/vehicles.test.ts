import { describe, expect, it } from 'vitest'
import { packProblems } from '@engine/pack'
import { routeAt } from '@engine/world'
import {
  createInitialState,
  destinations,
  outsideText,
  positionOf,
  startScene,
  stopNow,
  travelTo,
  vehiclesAt,
  waitAt,
  waitOptions,
  type GameState
} from '@engine/state'
import { runTurn, type TurnLlm } from '@engine/scene'
import { content } from './support'

// Places that move (time and travel §3; Milestone 6 task 5b): Coil Line car 14 runs the foundry stop and the market
// stop, 6 minutes a stretch and 2 at each stop, 21:00–05:00 on weekdays, resting at the foundry stop. The game opens on
// Tuesday 2026-03-10 at 21:00 (day 0).

const CAR = 'location.bulk.kilnworks.coil-line-car-14'
const FOUNDRY = 'location.bulk.kilnworks.foundry-stop'
const MARKET = 'location.bulk.wheel.market-stop'
const route = content.locations.find((l) => l.id === 'coil-line-car-14')!.route!
const at = (hhmm: string, day = 0) => day * 24 * 60 + Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

/** Between scenes at a place, at a time. */
const standing = (place: string, time: number): GameState => ({ ...createInitialState(content, 1), at: place, time })

describe('car 14’s timetable', () => {
  it('runs a 16-minute loop in service hours, and rests at the foundry stop, doors shut, outside them', () => {
    const where = (time: number) => routeAt(route, '2026-03-10', time)
    expect(where(at('21:00'))).toEqual({ at: 'foundry-stop', open: true })
    expect(where(at('21:02'))).toEqual({ between: ['foundry-stop', 'market-stop'] })
    expect(where(at('21:08'))).toEqual({ at: 'market-stop', open: true })
    expect(where(at('21:10'))).toEqual({ between: ['market-stop', 'foundry-stop'] })
    expect(where(at('21:16'))).toEqual({ at: 'foundry-stop', open: true })
    // Across midnight the night run goes on; at 05:00 it stops.
    expect(where(at('00:04', 1))).toEqual({ at: 'market-stop', open: true })
    expect(where(at('05:00', 1))).toEqual({ at: 'foundry-stop', open: false })
    // Saturday (day 4) has no service.
    expect(where(at('22:00', 4))).toEqual({ at: 'foundry-stop', open: false })
  })

  it('is checked with the pack: stops are scene files, and it rests at one of them', () => {
    const broken = {
      ...content,
      locations: content.locations.map((l) => (l.route ? { ...l, route: { ...l.route, rests: 'nowhere' } } : l))
    }
    expect(packProblems(broken as typeof content)).toContain(
      'locations/coil-line-car-14.json: route: it rests at "nowhere", which isn\'t one of its stops'
    )
  })
})

describe('boarding and getting off between scenes', () => {
  it('boards the car where it stands, rides it, and gets off only where it stops; no time passes for either', () => {
    expect(vehiclesAt(content, standing(FOUNDRY, at('21:00')), FOUNDRY).map((v) => v.id)).toEqual([CAR])
    expect(vehiclesAt(content, standing(FOUNDRY, at('21:03')), FOUNDRY)).toEqual([])
    const onboard = travelTo(content, standing(FOUNDRY, at('21:00')), CAR)
    expect(onboard).toMatchObject({ minutes: 0, state: { at: CAR, time: at('21:00') } })
    // Riding: the map has nowhere to go, and there's no getting off between stops.
    const riding = { ...onboard.state, time: at('21:04') }
    expect(destinations(content, riding)).toEqual([])
    expect(stopNow(content, riding)).toBeUndefined()
    expect(() => travelTo(content, riding, MARKET)).toThrow(/only get off where/)
    expect(outsideText(content, riding, CAR)).toMatch(/^Between The Foundry Stop and The Market Stop\./)
    const off = travelTo(content, { ...riding, time: at('21:08') }, MARKET)
    expect(off).toMatchObject({ minutes: 0, state: { at: MARKET } })
  })

  it('never offers the car as a map destination, and refuses boarding when it isn’t there', () => {
    const state = { ...standing(MARKET, at('21:03')), discovered: [...createInitialState(content, 1).discovered, CAR, MARKET] }
    expect(destinations(content, state).some((d) => d.place.id === CAR)).toBe(false)
    expect(() => travelTo(content, state, CAR)).toThrow(/isn't at this stop now/)
  })
})

describe('waiting for it', () => {
  it('waits at a stop for the car, and on board for the next stop', () => {
    const stop = standing(FOUNDRY, at('21:03'))
    expect(waitOptions(content, stop).map((o) => o.label)).toContain('for Coil Line car 14')
    expect(waitAt(content, stop, { kind: 'vehicle', id: CAR }).state.time).toBe(at('21:16'))
    const riding = standing(CAR, at('21:03'))
    expect(waitOptions(content, riding)[0]!.label).toBe('until the next stop')
    expect(waitAt(content, riding, { kind: 'stop' }).state.time).toBe(at('21:08'))
    // At a stop already, the next one is the other end.
    expect(waitAt(content, standing(CAR, at('21:08')), { kind: 'stop' }).state.time).toBe(at('21:16'))
  })
})

describe('in a scene', () => {
  const plan = (move: object) => ({
    player_action: { doing: 'moves on', uncertain: false },
    checks: [],
    focus: ['vex'],
    moments: [{ who: 'vex', lands: 'time to go', wants: 'to keep up' }],
    pressures: [],
    draws_on: [],
    stakes: 'where the night goes',
    time: 'a moment',
    move
  })
  const prompts: string[] = []
  const llm = (directed: object): TurnLlm => ({
    direct: async (p) => (prompts.push(p.user), JSON.stringify(directed)),
    write: async (_p, onDelta) => (onDelta('Vex: "Fine."'), 'Vex: "Fine."')
  })
  const scene = (location: string, time: number, held?: boolean) =>
    startScene(
      content,
      { ...createInitialState(content, 1), time },
      location,
      ['vex', 'brask'],
      `scene-${time}`,
      held ? { aims: {}, held: { between: ['foundry-stop', 'market-stop'] } } : undefined
    )

  it('boards by words where the car stands, and gets off where it stops, the scene going on', async () => {
    const boarded = await runTurn(content, scene('foundry-stop', at('21:00')), 'We take the tram.', llm(plan({ to: 'Coil Line car 14' })))
    expect(boarded.corrections.filter((c) => /move/.test(c))).toEqual([])
    expect(boarded.state.scene!.locationId).toBe('coil-line-car-14')
    expect(boarded.state.scene!.cast).toContain('kesh')
    const at21h08 = { ...boarded.state, time: at('21:08') }
    const off = await runTurn(content, at21h08, 'We get off here.', llm(plan({ to: 'The Market Stop' })))
    expect(off.state.scene!.locationId).toBe('market-stop')
    expect(off.state.scene!.ended).toBe(false)
  })

  it('keeps a held car where the setup put it: no getting off, and the outside said as the stall', async () => {
    const stalled = scene('coil-line-car-14', at('21:08'), true)
    expect(positionOf(content, stalled, CAR)).toEqual({ between: ['foundry-stop', 'market-stop'] })
    const out = await runTurn(content, stalled, 'Open the doors.', llm(plan({ to: 'The Market Stop' })))
    expect(out.corrections).toContain('no move: Coil Line car 14 is between stops, and no one can get off')
    expect(prompts.at(-1)).toContain('# Outside\nBetween The Foundry Stop and The Market Stop.')
  })
})
