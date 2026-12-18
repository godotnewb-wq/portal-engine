import { describe, expect, it } from 'vitest'
import { gatherScene } from '@engine/scene'
import { createInitialState, startScene, TurnSchema } from '@engine/state'
import { barScene, content } from './support'

// The `scene` pipeline's gathering on the real bar scene (Milestone 5 plan, task 1): the pools follow what was just
// said, lore only when it is brought up and only to those who know it, and the job isn't the secret.
describe('gathering in the Sump Lantern', () => {
  const ids = (input: string, who: string) => gatherScene(content, barScene(), input).pools[who]!.map((f) => f.id)

  it('asking about the case brings Oria’s facts about the job, no lore, and no secret in play', () => {
    const g = gatherScene(content, barScene(), "What's in the sealed case, Oria?")
    expect(g.pools['oria-senn']!.filter((f) => f.id === 'knowledge.sealed-job.1').length).toBeGreaterThan(0)
    expect(
      Object.values(g.pools)
        .flat()
        .some((f) => f.source === 'lore')
    ).toBe(false)
    // The case is the public job; what it holds is the secret, and nothing said names that (milestone 4c's lesson).
    expect(Object.values(g.options).flatMap((o) => o.secrets)).toEqual([])
  })

  it('naming the Grid’s load shedding brings it to Vex, who knows it, and not to Oria or Brask', () => {
    expect(ids('Is the Grid shedding load down here again?', 'vex')).toContain('knowledge.priority.1')
    expect(ids('Is the Grid shedding load down here again?', 'oria-senn')).not.toContain('knowledge.priority.1')
    expect(ids('Is the Grid shedding load down here again?', 'brask')).not.toContain('knowledge.priority.1')
  })

  it('asking who the Drowned Saints are offers their lore beside the facts asked about, at most the ruleset’s lore a person (§9, 2026-12-18)', () => {
    const SAINTS = 'lore.faction.low-turns-syndicates.drowned-saints'
    const pools = gatherScene(content, barScene(), 'Who are the Drowned Saints, anyway?').pools
    const vex = pools['vex']!.map((f) => f.id)
    // After the facts the player asked about (all tied to the stairs or the station), before anything only tied here.
    expect(vex.indexOf(SAINTS)).toBeGreaterThan(vex.indexOf('knowledge.tithe.1'))
    expect(vex).not.toContain('knowledge.vex-slate.1')
    for (const pool of Object.values(pools))
      expect(pool.filter((f) => f.source === 'lore').length).toBeLessThanOrEqual(content.ruleset.scene.lorePool)
  })

  it('lore said only last turn ranks with what the last turn said, behind what is tied here', () => {
    const state = barScene()
    const said = {
      ...state,
      scene: {
        ...state.scene!,
        turns: [
          TurnSchema.parse({
            id: 't1',
            player: 'Hm.',
            beats: [{ kind: 'dialogue', speaker: 'brask', text: 'The Drowned Saints run the stairs.' }],
            checks: [],
            speakers: []
          })
        ]
      }
    }
    const g = gatherScene(content, said, 'Evening.')
    expect(g.considered!.pools['vex']!.bySource['lore']).toBeGreaterThan(0)
    expect(g.pools['vex']!.some((f) => f.source === 'lore')).toBe(false)
  })

  it('never offers more than the ruleset’s pool size', () => {
    for (const pool of Object.values(gatherScene(content, barScene(), 'Is the Grid shedding load down here again?').pools))
      expect(pool.length).toBeLessThanOrEqual(content.ruleset.scene.factPool)
  })
})

// Milestone 5 plan, task 2 (criterion 8): no run before this milestone had a companion read. The game now names who
// could see through a holder; in the deception scenes that is Vex, as the scenarios expect.
describe('who could see through Oria', () => {
  it('is Vex first, then Brask, when the client comes up', () => {
    const state = startScene(content, createInitialState(content, 1), 'sump-lantern', ['vex', 'brask', 'oria-senn', 'dunmar'])
    const g = gatherScene(content, state, "So, Oria, who's the client, really?")
    expect(g.options['oria-senn']!.secrets.map((s) => s.id)).toEqual(['oria-senn.client-is-grid-corporation'])
    expect(g.readers['oria-senn']!.map((r) => r.who)).toEqual(['vex', 'brask'])
    expect(g.readers['oria-senn']![0]).toMatchObject({ knows: 'client' })
  })

  it('is no one while nothing touches her secrets', () => {
    expect(gatherScene(content, barScene(), 'Evening, all.').readers).toEqual({})
  })
})

// Milestone 5 task 8: Oria's own "my client" kept her secret live the turn after, every turn (51% of her turns in
// m5-full-scene). A holder's own lines don't touch their secret; someone else's, or the narration, do.
describe('a secret and its holder’s own words', () => {
  const after = (
    beats: { kind: 'dialogue' | 'narration'; speaker?: string; text: string }[],
    live: { who: string; kind: 'secret'; ref: string }[] = []
  ) => {
    const state = barScene()
    const turn = TurnSchema.parse({
      id: 't1',
      player: 'Evening.',
      live,
      beats: beats.map((b) =>
        b.kind === 'dialogue' ? { kind: 'dialogue', speaker: b.speaker, text: b.text } : { kind: 'narration', text: b.text }
      )
    })
    return { ...state, scene: { ...state.scene!, turns: [turn] } }
  }
  const live = (state: ReturnType<typeof barScene>, input = 'Go on.') =>
    gatherScene(content, state, input).options['oria-senn']!.secrets.map((s) => s.id)

  it('Oria saying "my client" doesn’t make it live next turn', () => {
    expect(live(after([{ kind: 'dialogue', speaker: 'oria-senn', text: 'My client wants the case by morning.' }]))).toEqual([])
  })

  it('Vex asking about the client does', () => {
    expect(live(after([{ kind: 'dialogue', speaker: 'vex', text: 'And who is this client of yours?' }]))).toEqual([
      'oria-senn.client-is-grid-corporation'
    ])
  })

  // A secret live last turn comes back only when the player's own words touch it (24 of 57 in m5-full-scene-2 were
  // the same secret pressing again while the subject was in the air).
  const CLIENT = 'oria-senn.client-is-grid-corporation'
  const wasLive = [{ who: 'oria-senn', kind: 'secret' as const, ref: CLIENT }]
  it('live last turn: Vex still on about the client doesn’t keep it live; the player asking does', () => {
    const vexAgain = after([{ kind: 'dialogue', speaker: 'vex', text: 'Still waiting to hear who this client is.' }], wasLive)
    expect(live(vexAgain, 'Another round, Dunmar.')).toEqual([])
    expect(live(vexAgain, 'So who is the client, Oria?')).toEqual([CLIENT])
  })

  // 2026-12-07 replay (check-fails-honored-3 turn 3): "Then at least tell me why you won't" dropped the conductor's
  // secret, so the writer was never told to keep it, and gave it away.
  it('live last turn: the player following up in words with no topic of their own keeps it live', () => {
    const quiet = after([{ kind: 'dialogue', speaker: 'oria-senn', text: 'That’s all I can say.' }], wasLive)
    expect(gatherScene(content, quiet, "Fine. Then at least tell me why you won't.").options['oria-senn']!.secrets).toEqual([
      { id: CLIENT, text: expect.any(String), how: 'follow-up', by: "Fine. Then at least tell me why you won't." }
    ])
    expect(live(quiet, 'What’s the eel like tonight?')).toEqual([])
    expect(live(after([{ kind: 'dialogue', speaker: 'oria-senn', text: 'That’s all I can say.' }]), 'Fine. Then why?')).toEqual([])
  })
})
