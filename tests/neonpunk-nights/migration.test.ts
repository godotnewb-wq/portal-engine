import { describe, expect, it } from 'vitest'
import { createInitialState, personalKnowledge, startScene, worldAnswers } from '@engine/state'
import { content } from './support'
const base = createInitialState(content, 1)
const view = (who: string, id: string, state = base) => personalKnowledge(content, state, who).find((x) => x.entry.id === id)
describe('approved starting knowledge', () => {
  it('keeps one editable home for each statement and a topic for every keeper', () => {
    const entries = content.knowledge!
    expect(entries).toHaveLength(233)
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length)
    expect(content.locations.flatMap((l) => l.texture.current)).toEqual([])
    expect(content.characters.flatMap((c) => c.keeping ?? [])).toHaveLength(21)
    for (const c of content.characters)
      for (const k of c.keeping ?? []) {
        expect(view(c.id, k.entry)?.entry.topic).toBeTruthy()
        expect(view(c.id, k.entry)?.say).toBeUndefined()
      }
  })
  it('separates the observed tide, operating conditions and valve knowledge', () => {
    const state = startScene(content, base, 'pump-station-nine', ['brask', 'vex'])
    expect(view('player', 'tide')?.say).toContain('around midnight')
    expect(view('player', 'tide')?.say).not.toContain('05:00')
    expect(worldAnswers(content, state).join(' ')).toMatch(/00:00.*03:00.*05:00.*observed clearance/)
    expect(view('brask', 'drain')?.say).toMatch(/twenty minutes.*seals/)
    expect(view('brask', 'sequence')?.say).toBeTruthy()
    expect(view('oria-senn', 'sequence')).toBeUndefined()
    expect(view('vex', 'sequence')).toBeUndefined()
  })
  it('separates public collection, Courier runs and an individual waiver', () => {
    expect(view('player', 'tithe')?.say).toContain('halfway')
    expect(view('player', 'courier-pass')).toBeUndefined()
    expect(view('vex', 'courier-pass')?.say).toContain('on a run')
    expect(view('vex', 'brask-pass')).toBeUndefined()
    for (const who of ['brask', 'ysolde-crane']) expect(view(who, 'brask-pass')?.say).toBeTruthy()
  })
  it('limits place news to presence and preserves the two distinct reports', () => {
    const state = startScene(content, base, 'pump-station-nine', ['vex'])
    expect(view('player', 'visits', state)?.say).toContain('two visits')
    expect(view('player', 'visits')).toBeUndefined()
    expect(view('player', 'corvin-visits', state)).toBeUndefined()
    expect(content.knowledge!.find((e) => e.id === 'corvin-visits')!.text).toContain('three trips')
  })
  it('distinguishes a suspicion, a limited account and a keeper', () => {
    expect(view('brask', 'partner-sold-out')?.account).toMatchObject({ source: 'vex', basis: 'report' })
    expect(view('brask', 'partner-sold-out')?.say).toContain('suspects')
    expect(view('vex', 'partner-sold-out')?.say).toBeUndefined()
    expect(view('harl-brennick', 'final-warning')?.account.degree).toBe('part')
    expect(view('harl-brennick', 'final-warning')?.say).not.toMatch(/debt|costs him/)
    expect(view('tam-dace', 'warns-the-clinic')?.say).toBeUndefined()
    expect(view('jun-halloway', 'warns-the-clinic')).toBeUndefined()
    expect(content.knowledge!.filter((e) => e.id === 'kesh-grip')).toHaveLength(1)
  })
})
