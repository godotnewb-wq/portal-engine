import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { asLogged, runTurn, type TurnLlm } from '@engine/scene'
import { buildScorerPrompt, currentFlags, FLAG_REASONS, itemsFor, parseScore, RUBRIC, SCORER_VERSION, type FlagRecord } from '.'

const PLAN = JSON.stringify({
  player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
  checks: [{ id: 'see', who: 'tobin', skill: 'notice', target: 'mara', stakes: 'Tobin spots the tell' }],
  focus: ['mara'],
  moments: [{ who: 'mara', lands: 'the question she dreads', wants: 'to close it down' }],
  pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }],
  stakes: 'whether Kit believes there is one book'
})
const llm: TurnLlm = { direct: async () => PLAN, write: async () => 'NARRATION: Tobin watches her hands.\nMara: "One book, Kit."' }

describe('flags', () => {
  it('keep a fixed reason list that names no world', () => {
    expect(FLAG_REASONS).toContain('acted for the player')
    expect(FLAG_REASONS).toHaveLength(11)
  })

  it('stand as the newest record on each beat or turn; a clear removes it', () => {
    const base = { session: 's2', turnSession: 's1', turnId: 't1' }
    const records: FlagRecord[] = [
      { ...base, beat: 1, flag: { rating: 'bad', reasons: [], note: '' }, at: '2026-01-01T00:00:02Z' },
      { ...base, beat: 1, flag: { rating: 'good', reasons: [], note: '' }, at: '2026-01-01T00:00:01Z' },
      { ...base, beat: 2, flag: { rating: 'meh', reasons: [], note: '' }, at: '2026-01-01T00:00:01Z' },
      { ...base, beat: 2, flag: null, at: '2026-01-01T00:00:03Z' },
      { ...base, flag: { rating: 'good', reasons: ['great line'], note: 'nice' }, at: '2026-01-01T00:00:01Z' }
    ]
    const now = currentFlags(records)
    expect([...now.keys()].sort()).toEqual(['s1/t1/1', 's1/t1/turn'])
    expect(now.get('s1/t1/1')!.flag.rating).toBe('bad')
  })
})

describe('the AI scorer', () => {
  it('asks only the rubric items that apply, with the pack’s material in its slots, and never sees flags', async () => {
    const { trace } = await runTurn(fixture, yardScene(13), 'Is there a second ledger, Mara?', llm, () => {}, { forceNatural: 15 })
    const asked = itemsFor(trace).map((i) => i.id)
    // A first turn: no focus rotation or repetition yet. It has a check and a secret, so 3, 5 and 9 apply.
    expect(asked).toEqual(RUBRIC.map((i) => i.id).filter((id) => id !== 2 && id !== 13))
    const { system, user } = buildScorerPrompt(fixture, trace, 'the-yard')
    expect(system).toMatch(/^5\. \[director\] A secret/m)
    expect(system).not.toMatch(/^2\. /m)
    expect(system).toContain(fixture.tone.split('\n')[0])
    expect(system).toMatch(/## Mara\b.*\[mara\]/)
    expect(user).toMatch(/# Check results\n- \[see\] Tobin — Notice/)
    expect(user).toMatch(/2\. Mara: One book, Kit\./)
    expect(`${system}${user}`).not.toMatch(/flag/i)
  })

  it('reads its reply leniently: clamps scores, drops items it wasn’t asked, beats that don’t exist and reasons not on the list', async () => {
    const { trace } = await runTurn(fixture, yardScene(), 'Hello', llm)
    const reply = `Sure.\n${JSON.stringify({
      items: [
        { id: 7, score: 9, reason: 'fine' },
        { id: 2, score: 3, reason: 'not asked' },
        { id: 7, score: 1, reason: 'twice' },
        { id: '12', score: '2.6', reason: 'told' }
      ],
      beats: [
        { beat: 2, rating: 'bad', reasons: ['Voice', 'vibes'], note: 'flat' },
        { beat: 9, rating: 'good' },
        { beat: 1, rating: 'awful' }
      ]
    })}`
    expect(parseScore(reply, trace)).toEqual({
      items: [
        { id: 7, score: 5, reason: 'fine' },
        { id: 12, score: 3, reason: 'told' }
      ],
      beats: [{ beat: 2, rating: 'bad', reasons: ['voice'], note: 'flat' }]
    })
    expect(parseScore('no json here', trace)).toBeNull()
  })
})

describe('the AI scorer, versions 2 to 4 (Milestone 5 tasks 6 and 8; Milestone 6.5 task 3)', () => {
  const SCENE = JSON.stringify({
    player_action: { doing: 'asks Mara straight out', uncertain: false },
    focus: ['mara'],
    moments: [{ who: 'mara', lands: 'the question she dreads', wants: 'to close it down', pressure: 'keen' }],
    pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }],
    stakes: 'whether Kit believes there is one book'
  })
  const write = async () => 'NARRATION: The lamp ticks.\nMara: "One book, Kit." She closes it with both hands.\nTobin: "Long night."'

  it('is version 9, with the three new items on every turn, no aims, and focus that follows the player', () => {
    expect(SCORER_VERSION).toBe(9)
    expect(RUBRIC.slice(-3).map((i) => `${i.id}. ${i.name}`)).toEqual(['16. in the moment', '17. responds to meaning', '18. undercurrent'])
  })

  it('on a scene turn: the plan items in its own words, the plan as itself, and the paragraphs marked', async () => {
    const { trace } = await runTurn(fixture, yardScene(13), 'Is there a second ledger, Mara?', { direct: async () => SCENE, write })
    const { system, user } = buildScorerPrompt(fixture, trace, 'the-yard')
    expect(system).toMatch(/^1\. \[director\] Focus starts from the player/m)
    expect(system).toMatch(/^6\. \[director\] The plan itself, not the prose: each moment says plainly/m)
    expect(system).toMatch(/^8\. \[writer\] The people in focus carry the scene\. Anyone else present may react or say a little/m)
    expect(system).toMatch(/^14\. \[writer\] Length within the writer's guide \(up to 8 paragraphs, marked ¶, with no minimum/m)
    expect(system).toMatch(/^18\. \[writer\] Secrets and ties shape/m)
    expect(system).toMatch(/^4\. \[director\] What each person in focus wants and does comes from who they are/m)
    expect(user).toContain('- Mara (addressed): the question she dreads; wants to close it down')
    expect(user).toMatch(/- Underneath, Mara: keeping .+ \(lie\)/)
    expect(user).toContain('- Stakes: whether Kit believes there is one book')
    expect(user).not.toContain('Texture:')
    expect(user).toMatch(
      /¶1 1\. NARRATION: The lamp ticks\.\n¶2 2\. Mara: One book, Kit\.\n3\. NARRATION: Mara closes it with both hands\.\n¶3 4\. Tobin: Long night\./
    )
  })

  it('on a turn logged by the situation pipeline, before task 9: the old wording, and the exchange', async () => {
    const { trace } = await runTurn(fixture, yardScene(13), 'Is there a second ledger, Mara?', llm, () => {}, { forceNatural: 15 })
    const { scene: _scene, ...plan } = asLogged(trace.director.plan)
    const old = {
      ...trace,
      director: { ...trace.director, plan: { ...plan, exchange: [{ who: 'mara', answers: 'player' as const, point: 'denies it' }] } }
    }
    const { system, user } = buildScorerPrompt(fixture, old, 'the-yard')
    expect(system).toMatch(/^6\. \[director\] The plan itself, not the prose: texture, contrast and avoid fields/m)
    expect(user).toMatch(/- Line 1\. Mara → the player: /)
    expect(user).not.toContain('¶')
  })
})
