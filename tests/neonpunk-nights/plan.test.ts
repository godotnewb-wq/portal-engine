import { describe, expect, it } from 'vitest'
import { buildSceneDirectorPrompt, gatherScene, parseScenePlan, resolvePlan, sceneFallback, sceneView, silence } from '@engine/scene'
import { scenePlan } from '../scenePlan'
import { barScene, content } from './support'

/** The worked example's turn 1 plan (director writer §11), as a scene plan, with nothing pressing. */
const WORKED = {
  player_action: { doing: 'asks Oria who the client is', uncertain: false },
  checks: [{ id: 'vex_empathy', who: 'vex', skill: 'Empathy', difficulty: 'moderate', stakes: 'notices Oria is lying' }],
  focus: ['oria', 'vex'],
  moments: [
    { who: 'oria', lands: 'the one question she came to dodge', wants: 'to claim a private collector' },
    { who: 'vex', lands: 'an answer too smooth', wants: 'to call out the evasion if she catches it' }
  ],
  stakes: 'whether the crew takes the job on her word',
  avoid: ['eyes narrowed']
}
const ASKED = 'Who is the client?'
const plan = (over: object = {}, state = barScene()) => scenePlan(content, state, ASKED, { ...WORKED, ...over })
/** An attempt in doubt, so a player check stands. */
const attempt = { player_action: { doing: 'presses Oria', uncertain: true } }

describe('reading the scene plan', () => {
  it('reads JSON wrapped in a fence or prose, and fills what is missing', () => {
    const raw = parseScenePlan('Here you go:\n```json\n' + JSON.stringify(WORKED) + '\n```')!
    expect(raw.focus).toEqual(['oria', 'vex'])
    expect(raw.walk_ons).toEqual([])
    expect(raw.end_scene).toBe(false)
  })

  it('returns null for something that is not a plan', () => {
    expect(parseScenePlan('I would have Oria speak first.')).toBeNull()
    expect(parseScenePlan('{ broken')).toBeNull()
  })

  it('keeps the good entries of a list and drops malformed ones', () => {
    expect(
      parseScenePlan(
        JSON.stringify({ focus: ['vex'], moments: [{ who: 'vex', lands: 'x', wants: 'y' }, 'nonsense', { lands: 'no one' }] })
      )!.moments
    ).toHaveLength(1)
  })
})

describe('validating it against the bar', () => {
  it('resolves first names to ids and normalises skills and difficulty words', () => {
    const { plan: p, corrections } = plan()
    expect(p.speakers.map((s) => s.id)).toEqual(['oria-senn', 'vex'])
    expect(p.checks[0]).toMatchObject({ who: 'vex', skill: 'empathy', difficulty: 'moderate' })
    expect(corrections).toEqual([])
  })

  it('takes up to three in focus and drops anyone not present', () => {
    const who = ['vex', 'brask', 'oria', 'ghost']
    const { plan: p, corrections } = plan({ focus: who, moments: who.map((w) => ({ who: w, lands: 'x', wants: 'y' })) })
    expect(p.speakers.map((s) => s.id)).toEqual(['vex', 'brask', 'oria-senn'])
    expect(corrections.join('\n')).toMatch(/ghost/)
  })

  it('drops checks with unknown skills, difficulties or people', () => {
    const { plan: p } = plan({
      ...attempt,
      checks: [
        { id: 'a', who: 'vex', skill: 'mind reading', difficulty: 'moderate', stakes: '' },
        { id: 'b', who: 'vex', skill: 'empathy', difficulty: 'impossible', stakes: '' },
        { id: 'c', who: 'nobody', skill: 'empathy', difficulty: 'easy', stakes: '' },
        { id: 'd', who: 'Rook', skill: 'very_hard', difficulty: 'easy', stakes: '' },
        { id: 'e', who: 'player', skill: 'persuasion', difficulty: 'very_hard', stakes: 'Oria names the client' }
      ]
    })
    expect(p.checks).toEqual([expect.objectContaining({ id: 'e', who: 'player', skill: 'persuasion', difficulty: 'very hard' })])
  })

  it('only keeps walk-ons who are here, by id, label or name', () => {
    expect(
      plan({
        walk_ons: [
          { id: 'Hollis', line: 'slaps down a hand' },
          { id: 'the bouncer', line: 'x' }
        ]
      }).plan.walk_ons
    ).toEqual([{ id: 'card-player', line: 'slaps down a hand' }])
  })
})

describe('resolvePlan', () => {
  it('rolls the plan’s checks with the game’s seeded dice and writes the results in', () => {
    const state = barScene(42)
    const { plan: p } = plan({}, state)
    const first = resolvePlan(content, state, p)
    const again = resolvePlan(content, state, p)
    expect(first).toEqual(again)
    expect(first.dice).not.toBe(state.dice)
    const check = first.plan.checks[0]!
    expect(check.result?.modifier).toBe(2)
    expect(check.result?.rank).toBe(2)
    expect(check.line).toMatch(/^Vex — Empathy \d+ vs 15: /)
  })

  it('rolls the forced number for every check and leaves the dice where they were (test bench)', () => {
    const state = barScene(42)
    const { plan: p } = plan({}, state)
    const caught = resolvePlan(content, state, p, { forceNatural: 18 })
    expect(caught.plan.checks[0]!.result).toMatchObject({ natural: 18, degree: 'strong' })
    expect(caught.dice).toBe(state.dice)
    expect(resolvePlan(content, state, p, { forceNatural: 3 }).plan.checks[0]!.result!.degree).toBe('failure')
  })
})

describe('silence and the fallback', () => {
  it('counts silence from the start of the scene, and puts everyone here in focus when nobody has spoken', () => {
    const state = barScene()
    expect(silence(state.scene!)).toEqual({ vex: 0, brask: 0, 'oria-senn': 0 })
    const fallback = sceneView(sceneFallback(state, gatherScene(content, state, 'So, Oria, who is the client?')))
    expect(fallback.speakers.map((s) => s.id).sort()).toEqual(['brask', 'oria-senn', 'vex'])
  })

  it('keeps whoever spoke last in focus', () => {
    const state = barScene()
    state.scene!.turns = [
      {
        id: 't1',
        player: 'Go on.',
        beats: [{ kind: 'dialogue', speaker: 'vex', text: 'Fine.' }],
        speakers: ['vex'],
        texture: [],
        checks: []
      }
    ]
    expect(sceneFallback(state, gatherScene(content, state, 'And?')).focus).toEqual(['vex'])
  })
})

describe('the scene director’s prompt', () => {
  it('gives the director every present sheet, secrets included, and puts the player’s words last', () => {
    const { system, user } = buildSceneDirectorPrompt(content, barScene(), 'Who is the client?')
    expect(system).toMatch(/client-is-grid-corporation/)
    expect(system).toMatch(/Oria Senn \[id: oria-senn\]/)
    expect(system).toMatch(/Dunmar/)
    expect(user.trim().endsWith('Return the JSON plan.')).toBe(true)
    expect(user).toMatch(/Who is the client\?/)
  })

  // Session 2026-11-06_1757_9630: Oria and Vex spoke every turn; Brask never did.
  it('says how long each person has been silent', () => {
    const state = barScene()
    const turn = {
      id: 't',
      player: 'Go on.',
      beats: [{ kind: 'dialogue' as const, speaker: 'vex', text: 'Fine.' }],
      speakers: ['vex'],
      texture: [],
      checks: []
    }
    state.scene!.turns = [structuredClone(turn), structuredClone(turn)]
    expect(buildSceneDirectorPrompt(content, state, 'Why are we here?').user).toContain(
      '# Turns since each last spoke\nvex: 0, brask: 2, oria-senn: 2'
    )
  })
})
