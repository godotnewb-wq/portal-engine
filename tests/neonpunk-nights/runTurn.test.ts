import { describe, expect, it } from 'vitest'
import { GameStateSchema } from '@engine/state'
import type { Prompt } from '@engine/core'
import { barScene, content } from './support'
import { runTurn, type TurnEvent, type TurnLlm } from '@engine/scene'

const PLAN = JSON.stringify({
  player_action: { doing: 'asks Oria who the client is', uncertain: false },
  checks: [{ id: 'vex_empathy', who: 'vex', skill: 'empathy', target: 'oria-senn', stakes: 'Vex notices Oria is lying' }],
  focus: ['oria-senn', 'vex'],
  moments: [
    {
      who: 'oria-senn',
      feels: { shade: 'dread', intensity: 3, reason: 'the client could come out' },
      lands: 'the question she came to dodge',
      wants: 'to keep the client hidden',
      pressure: 'keen'
    },
    { who: 'vex', lands: 'a story that sounds rehearsed', wants: 'to catch the lie' }
  ],
  pressures: [{ who: 'oria-senn', kind: 'secret', secret: 'oria-senn.client-is-grid-corporation', approach: 'lie' }],
  draws_on: [],
  stakes: 'whether the crew takes the job on her word'
})

const GOOD = `NARRATION: Water ticks from the cooled pipe onto the table edge.
Oria: "A private collector, darling."
NARRATION: Brask turns his glass in a slow circle, ears flat.
Vex: "'Darling.' She only says that when she's lying."
[Vex: EXPRESSION smirk]
[Brask: COMFORT 2 too loud]
[Oria: MOOD caught out, recalculating]`

/** An LLM that answers from scripts and records every call. */
function scripted(director: string, ...writes: string[]): TurnLlm & { calls: { role: string; prompt: Prompt }[] } {
  const calls: { role: string; prompt: Prompt }[] = []
  return {
    calls,
    async direct(prompt) {
      calls.push({ role: 'director', prompt })
      return director
    },
    async write(prompt, onDelta) {
      calls.push({ role: 'writer', prompt })
      const reply = writes.shift() ?? ''
      for (const line of reply.split('\n')) onDelta(`${line}\n`)
      return reply
    }
  }
}

describe('runTurn', () => {
  it('makes two calls on a clean turn and applies it to the state', async () => {
    const llm = scripted(PLAN, GOOD)
    const events: TurnEvent[] = []
    const outcome = await runTurn(content, barScene(9), 'So, Oria, who is the client, really?', llm, (e) => events.push(e))
    expect(outcome.calls).toBe(2)
    expect(llm.calls.map((c) => c.role)).toEqual(['director', 'writer'])
    expect(outcome.problems).toEqual([])
    expect(events[0]).toMatchObject({ type: 'planned', speakers: ['oria-senn', 'vex'] })
    expect((events[0] as { checks: string[] }).checks[0]).toMatch(/^Vex — Empathy/)

    const scene = outcome.state.scene!
    expect(scene.turns).toHaveLength(1)
    expect(scene.turns[0]!.checks[0]).toMatchObject({ who: 'vex', skill: 'empathy', dc: 20 })
    expect(scene.turns[0]!.speakers).toEqual(['oria-senn', 'vex'])
    expect(scene.expressions['vex']).toBe('smirk')
    expect(scene.comfort['brask']).toBe(2)
    // Felt moods come from the plan's feels; the writer's retired MOOD tag changes nothing, and Vex, given none, keeps hers.
    expect(scene.moods['oria-senn']).toEqual({ shade: 'dread', family: 'fear', intensity: 3, reason: 'the client could come out' })
    expect(scene.moods['vex']).toMatchObject({ shade: 'fondness', text: expect.stringMatching(/wary/) })
    expect(outcome.state.dice).not.toBe(barScene(9).dice)
    expect(GameStateSchema.parse(outcome.state)).toEqual(outcome.state)
  })

  it('rewrites once when a check fails, telling the writer what to fix', async () => {
    const bad = `${GOOD}\nGhost: "Can we go?"\nNARRATION: You nod and take the job.`
    const llm = scripted(PLAN, bad, GOOD)
    const events: TurnEvent[] = []
    const outcome = await runTurn(content, barScene(9), 'Who is the client?', llm, (e) => events.push(e))
    expect(outcome.calls).toBe(3)
    expect(outcome.problems.map((p) => p.kind)).toEqual(['unknown-speaker', 'player-action'])
    expect(llm.calls[2]!.prompt.user).toMatch(/spoken by "Ghost", who is not in the scene/)
    expect(events.find((e) => e.type === 'restart')).toMatchObject({ reason: 'rewrite' })
    expect(outcome.beats).toHaveLength(4)
  })

  it('never makes a fourth call: a rewrite that still fails is salvaged', async () => {
    const bad = `${GOOD}\nGhost: "Can we go?"`
    const llm = scripted(PLAN, bad, bad)
    const outcome = await runTurn(content, barScene(9), 'Who is the client?', llm)
    expect(outcome.calls).toBe(3)
    expect(outcome.remaining.map((p) => p.kind)).toEqual(['unknown-speaker'])
    expect(outcome.beats.some((b) => b.kind === 'dialogue' && b.speaker === 'Ghost')).toBe(false)
  })

  it('plans the turn itself, at no extra call, when the director’s reply can’t be read', async () => {
    const llm = scripted('Sorry, here is my thinking about the scene…', 'NARRATION: Oria smiles.\nOria: "Patience."')
    const outcome = await runTurn(content, barScene(9), 'Oria, talk.', llm)
    expect(outcome.calls).toBe(2)
    expect(outcome.fallback).toBe(true)
    expect(outcome.plan.focus).toEqual(['vex', 'brask', 'oria-senn'])
  })

  // Anyone outside the party may walk out (Milestone 6.5 task 10); a party member leaving waits for Milestone 7.
  it('keeps a party member told to go, and only lets the plan end the scene', async () => {
    const plan = JSON.stringify({
      player_action: { doing: 'tells Brask to go', uncertain: false },
      focus: ['brask'],
      moments: [{ who: 'brask', lands: 'a way out', wants: 'to get back to the workshop' }],
      leaves: ['brask']
    })
    const llm = scripted(plan, 'Brask: "I— sorry. Workshop."\nNARRATION: He looks at the door and stays put.\n[END SCENE]')
    const outcome = await runTurn(content, barScene(9), 'Go on, Brask.', llm)
    expect(outcome.state.scene!.departed).toEqual([])
    expect(outcome.state.scene!.ended).toBe(false)
  })

  it('lets someone outside the party walk out on their own, and the empty room ends the scene', async () => {
    const plan = JSON.stringify({
      player_action: { doing: 'calls Oria a liar', uncertain: false },
      focus: ['oria-senn'],
      moments: [{ who: 'oria-senn', lands: 'an insult in front of the room', wants: 'to be anywhere else' }],
      leaves: ['oria-senn']
    })
    const llm = scripted(plan, 'Oria: "We\'re done."\nNARRATION: She shoves her chair back and storms out.\n[LEAVES: Oria]')
    const outcome = await runTurn(content, barScene(9), "You're lying, Oria.", llm)
    expect(outcome.state.scene!.departed).toEqual(['oria-senn'])
    expect(outcome.state.scene).toMatchObject({ ended: true, endedBy: 'empty' })
  })
})
