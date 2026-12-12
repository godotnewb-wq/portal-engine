import { describe, expect, it } from 'vitest'
import { createInitialState, startScene } from '@engine/state'
import { runTurn, type TurnLlm } from '@engine/scene'
import { content } from './support'

// The 2026-11-25 play session: asked who Oria was, Dunmar and Vex answered in the brief's words; and Oria, whose job
// detail the plan dropped as her secret's, offered pay for no job.
const bar = () => startScene(content, createInitialState(content, 5), 'sump-lantern', ['vex', 'brask', 'oria-senn', 'dunmar'])
// The recitation check (writing issue 2, 2026-11-25) was removed in the Milestone 6.5 revision (user, 2026-12-11): with
// the revised style guide, controls rebuilt from the issue's sessions showed its rewrites only rewording natural answers,
// and sometimes losing what they meant. A card fact said in its own words now costs no rewrite.
describe('a card fact said in the brief’s own words (Milestone 6.5 revision)', () => {
  it('is shown as written, with no rewrite', async () => {
    const line = 'Dunmar: "Oria Senn. Pays her booth\'s tab on the first of every month, never late."'
    const llm: TurnLlm = {
      direct: async () => JSON.stringify({ focus: ['dunmar'], moments: [{ who: 'dunmar', lands: 'a plain question about a regular' }] }),
      write: async (_p, onDelta) => (onDelta(line), line)
    }
    const out = await runTurn(content, bar(), "Dunmar, who's the woman in the back booth?", llm, () => {})
    expect(out.calls).toBe(2)
    expect(out.problems).toEqual([])
    expect(out.beats.map((b) => b.text)).toEqual(["Oria Senn. Pays her booth's tab on the first of every month, never late."])
  })
})

describe('ties in the scene writer’s brief (2026-11-25 audit)', () => {
  it('gives only what the people in the moment hold, and a tie given as an undercurrent once', async () => {
    const plan = {
      focus: ['vex', 'oria-senn'],
      moments: [
        { who: 'vex', lands: 'Oria waves', wants: 'to watch her' },
        { who: 'oria-senn', lands: 'they came', wants: 'to pitch the job' }
      ],
      pressures: [{ who: 'vex', kind: 'tie', with: 'oria-senn' }],
      stakes: 'the job'
    }
    let writer = ''
    const llm: TurnLlm = {
      direct: async () => JSON.stringify(plan),
      write: async (p, onDelta) => ((writer = p.user), onDelta('Oria: "Sit down."'), 'Oria: "Sit down."')
    }
    await runTurn(content, bar(), 'Hello.', llm, () => {})
    const ties = writer.split('# How people here stand with each other')[1]!.split('\n\n')[0]!
    expect(ties).toContain('- Oria → Vex:')
    expect(ties).not.toContain('- Vex → Oria:')
    expect(ties).not.toMatch(/- (Brask|Dunmar) →/)
    expect(writer).toMatch(/Underneath, what Oria is to Vex matters here: /)
    expect(writer).not.toContain("which this brief doesn't give you")
  })
})

describe('a detail the director puts on hand (2026-11-25 play)', () => {
  const plan = (text: string) =>
    JSON.stringify({
      focus: ['oria-senn'],
      moments: [{ who: 'oria-senn', lands: 'they came over', wants: 'to put the job to them' }],
      details: [{ who: 'oria-senn', text }],
      stakes: 'whether they take the job'
    })
  const play = async (text: string) => {
    const llm: TurnLlm = {
      direct: async () => plan(text),
      write: async (_p, onDelta) => (onDelta('Oria: "Sit down."'), 'Oria: "Sit down."')
    }
    return runTurn(content, bar(), 'What do you want?', llm, () => {})
  }

  it('keeps one that only says what the person knows openly, though it shares words with their secret', async () => {
    const out = await play('the job is a sealed case retrieved from Pump Station Nine before the tide')
    expect(out.plan.pools['oria-senn']?.map((f) => f.text)).toContain(
      'the job is a sealed case retrieved from Pump Station Nine before the tide'
    )
  })

  it('still drops one that says what is hidden', async () => {
    const out = await play('her private client is the Grid, and the job pays down her debt to them')
    expect(out.trace.director.corrections).toEqual(expect.arrayContaining([expect.stringMatching(/it says a secret$/)]))
  })
})
