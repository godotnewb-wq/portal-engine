import { describe, expect, it } from 'vitest'
import { applyTurn, buildSceneDirectorPrompt, gatherScene, parseReply } from '@engine/scene'
import { turnPlan } from '../scenePlan'
import { barScene, content } from './support'
import { scaleProbe } from './scaleProbe'

describe('9c · retrieval under pressure', () => {
  it.each([false, true])('keeps the exception in all three lists with no new holders (catalog %s)', (single) => {
    const small = scaleProbe(32, single)
    const large = scaleProbe(128, single)
    for (const p of [small, large]) {
      expect(p.speaker).toMatchObject({ hit: true, rank: 1, shown: content.ruleset.scene.factPool })
      expect(p.outcome.hit).toBe(true)
      expect(p.audit).toMatchObject({ rank: 1, hit: true })
      for (const list of [p.speaker, p.outcome, p.audit]) expect(list.unrelated).toBe(0)
      expect(p.other).toBe(false)
      if (single) expect(p.supplementary).toEqual({ count: content.ruleset.bookkeeper.otherFacts, hit: true })
    }
    expect(large.save).toBeGreaterThan(small.save)
    expect(large.prompt.bookkeeper).toBe(small.prompt.bookkeeper)
    expect(large.prompt.writer).toBe(small.prompt.writer)
  })
  it('keeps conditional rules about the named station for the follow-up, without teaching anyone', () => {
    let state = barScene()
    const rule = 'including 03:00'
    const input = 'Oria, is the lower level at Pump Station Nine dry tonight?'
    expect(buildSceneDirectorPrompt(content, state, input).user).toContain(rule)
    for (const [i, text] of [input, 'So at three?'].entries())
      state = applyTurn(content, state, { id: 't' + i, input: text, plan: turnPlan(), tags: parseReply('', []).tags, dice: 1, beats: [] })
    expect(buildSceneDirectorPrompt(content, state, 'We cross the lower level at three.').user).toContain(rule)
    expect(state.knowledge.accounts).toEqual([])
    expect(gatherScene(content, state, 'Another drink?').outcomes.map((o) => o.ref)).not.toContain('fact.tide')
  })
  it('includes the checkpoint for Vex without putting her suspicion on the ordinary list', () => {
    const g = gatherScene(content, barScene(), 'Vex, what happened with Sef?')
    const ids = g.pools.vex.map((f) => f.id)
    expect(ids).toContain('knowledge.sef-stop.1')
    expect(ids).not.toContain('knowledge.partner-sold-out.1')
    expect(g.pools.brask.map((f) => f.id)).not.toContain('knowledge.sef-stop.1')
  })
})
