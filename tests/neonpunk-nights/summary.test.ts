import { describe, expect, it } from 'vitest'
import { GameStateSchema, type GameState } from '@engine/state'
import { buildSceneDirectorPrompt } from '@engine/scene'
import { selectMemories } from '@engine/memory'
import {
  applySummaries,
  buildMemoryPrompt,
  buildRelationshipPrompt,
  parseSummary,
  plainSummary,
  transcript,
  witnesses
} from '@engine/relationships'
import { barScene, content } from './support'
import { cameOut } from '@tests/fixture'

/** The bar scene after the worked example's turn, with Brask having left. */
function playedScene(): GameState {
  const state = barScene(2)
  const scene = state.scene!
  scene.turns.push({
    id: 't1',
    player: 'So, Oria, who is the client, really?',
    beats: [
      { kind: 'dialogue', speaker: 'oria-senn', text: 'A private collector, darling.' },
      { kind: 'dialogue', speaker: 'vex', text: "'Darling.' She only says that when she's lying." }
    ],
    checks: [
      {
        id: 'v',
        who: 'vex',
        skill: 'empathy',
        difficulty: 'moderate',
        stakes: 'notices Oria lying',
        natural: 14,
        total: 17,
        dc: 15,
        degree: 'success',
        line: 'Vex — Empathy 17 vs 15: success'
      }
    ],
    speakers: ['oria-senn', 'vex']
  })
  scene.departed.push('brask')
  return state
}

describe('summary prompt', () => {
  it('covers everyone who saw the scene, including those who left', () => {
    expect(witnesses(playedScene()).sort()).toEqual(['brask', 'oria-senn', 'vex'])
  })

  it('reads the scene with names and rolls', () => {
    const text = transcript(content, playedScene())
    expect(text).toMatch(/^Rook: So, Oria/)
    expect(text).toMatch(/\(Vex — Empathy 17 vs 15: success\)/)
    expect(text).toMatch(/Oria: A private collector/)
  })

  it('asks one witness for their meters and feelings toward the others, then for their memory', () => {
    const { system, user } = buildRelationshipPrompt(content, playedScene(), 'oria-senn')
    expect(buildMemoryPrompt(content, playedScene(), 'oria-senn').system).not.toMatch(/approval|"learned"/)
    expect(system).toMatch(/"much less", "less", "a little less", "unchanged"/)
    expect(system).toMatch(/Vex \[vex\]/)
    expect(user).toMatch(/Secret \[client-is-grid-corporation\]/)
    expect(user).toMatch(/toward Rook: approval: no settled opinion; trust: wary, distrustful; interest: intrigued/)
    expect(user).toMatch(
      /Toward Vex: approval: no settled opinion; trust: undecided; interest: intrigued \(a former runner who dislikes her. Oria regrets failing to ask the right questions\)/
    )
    expect(user).not.toMatch(/-?\d+–-?\d+|approval -?\d/)
    expect(buildMemoryPrompt(content, playedScene(), 'brask').user).toMatch(/left before the scene was over/)
  })
})

describe('parseSummary', () => {
  it('maps the words to numbers through the config table', () => {
    const s = parseSummary(
      content.ruleset,
      JSON.stringify({
        memory: 'Oria lied and Vex caught her.',
        level: 'Core',
        reason: 'Rook pressed her in public.',
        approval: 'a little less',
        trust: 'much_less',
        interest: 'more',
        others: [{ with: 'vex', approval: 'less', trust: 'unchanged', interest: 'sideways', reason: 'She exposed me.' }]
      })
    )
    // The shape before milestone 4b, one memory: read as a list of one, its reason standing in as why for Core.
    expect(s).toMatchObject({
      memories: [{ level: 'core', why: 'Rook pressed her in public.' }],
      delta: { approval: -1, trust: -8, interest: 4 }
    })
    expect(s.others).toEqual([{ with: 'vex', delta: { approval: -4, trust: 0, interest: 0 }, reason: 'She exposed me.' }])
  })

  it('takes a reply that is not JSON as the memory alone, changing nothing', () => {
    expect(parseSummary(content.ruleset, 'Vex watched Oria squirm.')).toMatchObject({
      memories: [{ text: 'Vex watched Oria squirm.' }],
      delta: { approval: 0, trust: 0, interest: 0 }
    })
    // Session 2026-11-07_1955_cdd1: a reply cut off mid-JSON became Vex's memory, braces and all.
    const cut =
      '{"memory": "Vex pushed Oria for a name and got \\"charm\\" instead.", "level": "normal", "others": [{"with": "brask", "trust": "'
    expect(parseSummary(content.ruleset, cut)).toMatchObject({
      memories: [{ text: 'Vex pushed Oria for a name and got "charm" instead.' }],
      delta: { approval: 0, trust: 0, interest: 0 }
    })
    expect(parseSummary(content.ruleset, '{"level": "normal", "memo').memories).toEqual([])
  })
})

describe('applySummaries', () => {
  it('stores memories, moves meters, records real secrets, updates relations and clears the scene', () => {
    // Her secret was given away on screen: that record, not the witness's say, is what the player found out (milestone 4c).
    const state = playedScene()
    cameOut(state, 'oria-senn.client-is-grid-corporation', 'oria-senn')
    const { state: next, reports } = applySummaries(content, state, [
      {
        id: 'oria-senn',
        summary: {
          memories: [{ text: 'Oria lied and was caught.', level: 'normal', why: '' }],
          revisited: [],
          reason: 'Pressed in public.',
          delta: { approval: -4, trust: -1, interest: 1 },
          others: [{ with: 'Vex', delta: { approval: -8, trust: -4, interest: 0 }, reason: 'She exposed me.' }],
          toward: [],
          resolved: []
        }
      },
      { id: 'brask', summary: plainSummary(content, state, 'brask'), error: 'timeout' }
    ])
    expect(next.scene).toBeNull()
    expect(next.meters['oria-senn']).toEqual({ approval: -9, trust: -16, interest: 16 })
    // The player is a knower of the entry she keeps, as her report (knowledge pool design §10.1).
    const client = content.knowledge!.find((e) => e.id === 'client-is-grid-corporation')!
    expect(next.knowledge.accounts.filter((a) => a.person === 'player')).toEqual([
      expect.objectContaining({ entry: client.id, person: 'player', meaning: client.text, source: 'oria-senn', basis: 'report' })
    ])
    expect(reports.find((r) => r.id === 'oria-senn')!.learned).toEqual([client.text])
    expect(next.memories.map((m) => m.owner)).toEqual(['oria-senn', 'brask'])
    expect(next.memories[0]!.about).toEqual(expect.arrayContaining(['player', 'vex', 'brask']))
    // Oria → Vex moves; the authored note stays (relationship notes change only through story developments, 4b).
    const toVex = next.relations.find((r) => r.from === 'oria-senn' && r.to === 'vex')!
    expect(toVex.meters).toEqual({ approval: -18, trust: -9, interest: 20 })
    expect(toVex.note).toMatch(/^a former runner who dislikes her/)
    expect(reports.find((r) => r.id === 'brask')).toMatchObject({ error: 'timeout', level: 'fleeting' })
    expect(GameStateSchema.parse(next)).toEqual(next)
  })

  it('creates a relation between witnesses who had none, starting from strangers (0/0/0), with no note', () => {
    const state = playedScene()
    // The cast seeds every pair at the bar, so this takes Brask's tie to Oria out to start from none.
    state.relations = state.relations.filter((r) => !(r.from === 'brask' && r.to === 'oria-senn'))
    const { state: next } = applySummaries(content, state, [
      {
        id: 'brask',
        summary: {
          ...plainSummary(content, state, 'brask'),
          others: [{ with: 'oria-senn', delta: { approval: -8, trust: -8, interest: 0 }, reason: '' }]
        }
      }
    ])
    const r = next.relations.find((x) => x.from === 'brask' && x.to === 'oria-senn')!
    expect(r.meters).toEqual({ approval: -8, trust: -8, interest: 0 })
    expect(r.note).toBeUndefined()
  })

  it('clamps meters to −50 … +50', () => {
    const state = playedScene()
    state.meters['vex'] = { approval: 48, trust: -48, interest: 50 }
    const { state: next } = applySummaries(content, state, [
      { id: 'vex', summary: { ...plainSummary(content, state, 'vex'), delta: { approval: 8, trust: -8, interest: 0 } } }
    ])
    expect(next.meters['vex']).toEqual({ approval: 50, trust: -50, interest: 50 })
  })
})

describe('memories in later scenes', () => {
  it('ranks core first, then the most recent', () => {
    const m = (text: string, level: 'core' | 'normal' | 'fleeting', at: number) => ({
      id: `vex.${text}`,
      owner: 'vex',
      text,
      level,
      at,
      revisits: 0,
      fadeFrom: at,
      about: [],
      focus: [],
      inRecall: true,
      topics: []
    })
    expect(
      selectMemories(content.ruleset, [m('a', 'normal', 1), m('b', 'core', 0), m('c', 'normal', 5), m('d', 'fleeting', 9)], 3, {
        people: []
      }).map((x) => x.text)
    ).toEqual(['b', 'd', 'c'])
  })

  it('reach the director, with the secrets the player already knows', () => {
    const state = playedScene()
    cameOut(state, 'oria-senn.client-is-grid-corporation', 'oria-senn')
    const { state: after } = applySummaries(content, state, [
      {
        id: 'oria-senn',
        summary: {
          ...plainSummary(content, state, 'oria-senn'),
          memories: [{ text: 'Oria was caught lying.', level: 'fleeting', why: '' }]
        }
      }
    ])
    const again = { ...after, scene: barScene(3).scene }
    const { system } = buildSceneDirectorPrompt(content, again, 'Hello again.')
    // The player found out her secret: a game-forced Core memory (memory §4).
    expect(system).toMatch(/Remembers: \(core\) Oria was caught lying\./)
    expect(system).toMatch(/The player already knows: The 'private client' is the Aether Grid Corporation/)
  })
})
