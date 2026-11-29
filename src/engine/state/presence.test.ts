import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { transcript } from '@engine/relationships'
import { joinScene, sawTurn, startScene } from './state'
import type { GameState, Turn } from './index'

// Joining a scene in progress, and who saw which turns (Milestone 6 task 0b.9).

const turn = (n: number, speaker = 'mara'): Turn => ({
  id: `t${n}`,
  player: `Line ${n}.`,
  beats: [{ kind: 'dialogue', speaker, text: `Answer ${n}.` }],
  checks: [],
  speakers: [speaker],
  texture: []
})
const played = (state: GameState, n: number): GameState => ({
  ...state,
  scene: {
    ...state.scene!,
    turns: [...state.scene!.turns, ...Array.from({ length: n }, (_, i) => turn(state.scene!.turns.length + i + 1))]
  }
})

describe('joining a scene', () => {
  it('opens a scene with everyone’s stay starting at its first turn', () => {
    const scene = yardScene(3).scene!
    expect(scene.presence).toEqual({ mara: [{ joined: 0 }], tobin: [{ joined: 0 }] })
  })

  it('sets up someone who arrives as the scene’s start sets up its cast', () => {
    const before = played(yardScene(3), 2)
    const after = joinScene(fixture, before, 'wren')
    const opened = startScene(fixture, before, 'the-yard', ['mara', 'tobin', 'wren']).scene!
    const scene = after.scene!
    expect(scene.cast).toEqual(['mara', 'tobin', 'wren'])
    expect(scene.moods['wren']).toEqual(opened.moods['wren'])
    expect([scene.comfort['wren'], scene.expressions['wren']]).toEqual([3, 'neutral'])
    expect(scene.baseline['wren']).toEqual(before.meters['wren'])
    expect(scene.presence['wren']).toEqual([{ joined: 2 }])
    expect(joinScene(fixture, after, 'wren')).toBe(after)
  })

  it('starts a new stay for someone who left and comes back, keeping their meters from the scene’s start', () => {
    const start = yardScene(3)
    const left: GameState = {
      ...played(start, 2),
      scene: { ...played(start, 2).scene!, departed: ['tobin'], presence: { ...start.scene!.presence, tobin: [{ joined: 0, left: 1 }] } }
    }
    const back = joinScene(fixture, { ...left, meters: { ...left.meters, tobin: { warmth: 9, bond: 9 } } }, 'tobin').scene!
    expect(back.departed).toEqual([])
    expect(back.presence['tobin']).toEqual([{ joined: 0, left: 1 }, { joined: 2 }])
    expect(back.baseline['tobin']).toEqual(start.scene!.baseline['tobin'])
  })
})

describe('who saw what', () => {
  it('gives each witness the turns of their stays, and everyone the whole scene without a record', () => {
    const scene = { ...played(yardScene(3), 4).scene!, presence: { mara: [{ joined: 0 }], tobin: [{ joined: 1, left: 2 }, { joined: 3 }] } }
    expect([0, 1, 2, 3].map((i) => sawTurn(scene, 'tobin', i))).toEqual([false, true, false, true])
    expect([0, 1, 2, 3].map((i) => sawTurn(scene, 'nobody', i))).toEqual([true, true, true, true])
    const state = { ...yardScene(3), scene }
    expect(transcript(fixture, state, 'tobin')).toBe('Kit: Line 2.\nMara: Answer 2.\n\nKit: Line 4.\nMara: Answer 4.')
    expect(transcript(fixture, state, 'mara').split('\n\n')).toHaveLength(4)
  })
})
