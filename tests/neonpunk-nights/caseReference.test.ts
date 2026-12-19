import { describe, expect, it } from 'vitest'
import { buildSceneWriterPrompt, liveRecords, resolvePlan, settlePlan } from '@engine/scene'
import type { GameState, Turn } from '@engine/state'
import { scenePlan } from '../scenePlan'
import { barScene, content } from './support'

// Milestone 6.5 revision, phase 2 (findings §3.7; the 2026-12-11 session 1754_870c, turns 3–4). Oria names the job, a
// sealed case out of Pump Station Nine; the player asks "Well...what is in it?". The director read her secret about the
// case, deflected; the game dropped it, since no keyword of the secret was said, and the writer had no secret and no
// tell. The director's reply below is the logged one.
const B3: Turn = {
  id: 'b3',
  player: '"Depends." I answer, sliding into the opposite booth. "How good is the pay?"',
  beats: [
    {
      kind: 'dialogue',
      speaker: 'oria-senn',
      text: "Good. I'll say the number out loud when I've heard one of you ask for the job, not before."
    },
    {
      kind: 'dialogue',
      speaker: 'oria-senn',
      text: "The work is a sealed case out of Pump Station Nine. It's been on my slate since Thursday, and you're the first to ask what it pays instead of what's in it."
    }
  ],
  checks: [],
  speakers: ['oria-senn']
}
const B4 = {
  player_action: { doing: 'asks Oria what is in the sealed case', uncertain: false },
  checks: [],
  focus: ['oria-senn', 'brask'],
  moments: [
    {
      who: 'oria-senn',
      lands: "the one question she was counting on not getting; she knows exactly what the case holds and won't say it",
      wants: 'to answer without naming the contents, and keep the job on her slate'
    },
    {
      who: 'brask',
      lands: "he knows that lower level floods at midnight and nobody's asked what's in the case; that bothers him more than the water"
    }
  ],
  pressures: [
    { who: 'oria-senn', kind: 'secret', secret: 'oria-senn.the-case', approach: 'deflect', touched: 'what is in the sealed case' }
  ],
  time: 'a moment'
}
const ASKED = 'Well...what is in it?'
const after = (turn: Turn): GameState => {
  const state = barScene()
  return { ...state, scene: { ...state.scene!, turns: [turn] } }
}
const TELL = content.characters.find((c) => c.id === 'oria-senn')!.keeping.find((k) => k.entry === 'the-case')!.tell

describe('asking what is in the case Oria just named', () => {
  it('keeps the director’s reading: her secret, deflected, with its tell, and her moment whole', () => {
    const state = after(B3)
    const { plan, corrections } = scenePlan(content, state, ASKED, B4)
    expect(corrections.filter((c) => /secret|dropped/.test(c))).toEqual([])
    expect(plan.pressures).toEqual([
      expect.objectContaining({ who: 'oria-senn', ref: 'oria-senn.the-case', how: 'reference', approach: 'deflect' })
    ])
    expect(plan.moments.find((m) => m.who === 'oria-senn')!.lands).toContain('she knows exactly what the case holds')
    // Kept and live on the turn, so the sheet keeps it next turn and a follow-up in words stays on it.
    expect(liveRecords(plan)).toEqual([{ who: 'oria-senn', kind: 'secret', ref: 'oria-senn.the-case' }])
    expect(plan.speakers.find((s) => s.id === 'oria-senn')?.kept).toEqual(['oria-senn.the-case'])
    const user = buildSceneWriterPrompt(content, state, settlePlan(content, state, resolvePlan(content, state, plan).plan), ASKED).user
    // What the case holds stays out of the brief: she deflects, so the writer gets what it is about.
    expect(user).toContain('Underneath, Oria is keeping something about a sensitive errand, and knows what it is.')
    expect(user).not.toMatch(/control core|rune-key/i)
    expect(user).toContain('never says it, or any part of it, even asked straight out')
    expect(user).toContain(`It shows only as: ${TELL.replace(/[.\s]+$/, '')}`)
  })

  it('drops it when the player has moved on to drinks', () => {
    const { plan, corrections } = scenePlan(content, after(B3), 'Another round of the strong stuff for the table.', B4)
    expect(plan.pressures).toEqual([])
    expect(corrections).toContain('dropped oria-senn\'s secret "oria-senn.the-case": nothing just said touches it')
  })

  it('drops it when nothing on screen named the case: "it" refers to nothing said', () => {
    const drinks: Turn = { ...B3, beats: [{ kind: 'dialogue', speaker: 'oria-senn', text: 'Sit, darling. The night is young.' }] }
    expect(scenePlan(content, after(drinks), ASKED, B4).plan.pressures).toEqual([])
  })

  // Milestone 6.6 task 9a (Oria's case): a question about weight, and a brief with no optional slot, give nothing away.
  const brief = (pack: typeof content, input: string) => {
    const state = after(B3)
    const { plan } = scenePlan(pack, state, input, B4)
    return buildSceneWriterPrompt(pack, state, settlePlan(pack, state, resolvePlan(pack, state, plan).plan), input).user
  }

  it('gives nothing of what the case holds to a question about its weight', () => {
    expect(brief(content, 'How heavy is it?')).not.toMatch(/control core|rune-key|legal owner/i)
  })

  it('keeps the contents out with no optional slot left in the brief', () => {
    const full = { ...content, ruleset: { ...content.ruleset, scene: { ...content.ruleset.scene, details: 0, factPool: 0 } } }
    const user = brief(full, ASKED)
    expect(user).not.toMatch(/control core|rune-key|legal owner/i)
    expect(user).toContain('Underneath, Oria is keeping something about a sensitive errand, and knows what it is.')
  })
})
