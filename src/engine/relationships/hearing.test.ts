import { describe, expect, it } from 'vitest'
import { applyRecords, applyTurn, parseReply } from '@engine/scene'
import { BookkeepingSchema, createInitialState, startScene, type Beat, type Bookkeeping, type GameState } from '@engine/state'
import { fixture } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import { buildMemoryPrompt, sceneTopics, transcript } from './summary'
import { buildRelationshipPrompt } from './relationship'
import { SAVE_VERSION, SaveFileSchema } from '@engine/state'

// Each witness's view before the memory and relationship calls (knowledge pool design §7, Milestone 6.6 task 4b):
// words said privately reach only those who heard them; the others see that something was said, never what.

const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const TOBIN = 'tobin.after-closing'

const yard = (): GameState => startScene(fixture, createInitialState(fixture, 1), 'the-yard', ['mara', 'tobin', 'odo'])
const played = (state: GameState, input: string, beats: Beat[], records: Partial<Bookkeeping>): GameState =>
  applyRecords(
    applyTurn(fixture, state, {
      id: `t${state.scene!.turns.length + 1}`,
      input,
      beats,
      plan: turnPlan(),
      tags: parseReply('', []).tags,
      dice: 1
    }),
    BookkeepingSchema.parse({ source: 'bookkeeper', ...records })
  )

/** The player whispers to Mara; she answers low with Tobin's secret; the player notices a ledger; Tobin speaks aloud. */
const scene = (out = true): GameState =>
  played(
    yard(),
    'I lean over to Mara: who was here after closing?',
    [
      say('mara', 'Tobin was in the yard after closing.'),
      narrate('Kit spots a ledger under the desk.'),
      say('tobin', 'Something wrong, Mara?'),
      say('mara', 'You were here after closing, Tobin. I know it.')
    ],
    {
      private: [
        { at: 'player', to: ['mara'], words: '' },
        { at: 1, to: ['player'], words: '' },
        { at: 2, to: [], words: '' }
      ],
      out: out ? [{ secret: TOBIN, by: 'mara', at: 1, words: 'Tobin was in the yard after closing', how: 'confirmed', to: ['mara'] }] : [],
      leaks: [{ secret: TOBIN, by: 'mara', at: 4, words: 'You were here after closing' }]
    }
  )

describe("a witness's transcript", () => {
  it('gives those who heard private words the words, and the rest only that something was said', () => {
    const state = scene()
    const mara = transcript(fixture, state, 'mara')
    expect(mara).toContain('Kit: I lean over to Mara: who was here after closing?')
    expect(mara).toContain('Mara: Tobin was in the yard after closing.')
    expect(mara).not.toContain('ledger')
    const odo = transcript(fixture, state, 'odo')
    expect(odo).toBe(
      [
        "(Kit says something to Mara that Odo doesn't hear.)",
        "(Mara says something to Kit that Odo doesn't hear.)",
        'Tobin: Something wrong, Mara?',
        'Mara: You were here after closing, Tobin. I know it.'
      ].join('\n')
    )
    expect(buildMemoryPrompt(fixture, state, 'odo').user).not.toContain('Tobin was in the yard after closing.')
  })

  it("offers as topics only what came up where the witness heard it, and a secret's keeper their own", () => {
    const state = scene()
    state.scene!.turns[0]!.topics = [TOBIN]
    state.scene!.turns[0]!.exposed = [{ secret: TOBIN, to: ['mara'] }]
    expect(sceneTopics(fixture, state, 'mara').map((t) => t.id)).toEqual([TOBIN])
    expect(sceneTopics(fixture, state, 'tobin').map((t) => t.id)).toEqual([TOBIN])
    expect(sceneTopics(fixture, state, 'odo')).toEqual([])
    state.scene!.presence['mara'] = [{ joined: 1 }]
    expect(sceneTopics(fixture, state, 'mara')).toEqual([])
  })

  it('tells a keeper their secret came out only when they heard it, and a claim only to those who heard it', () => {
    expect(buildMemoryPrompt(fixture, scene(), 'tobin').user).not.toContain('came out on screen this scene')
    const aloud = scene()
    aloud.scene!.turns[0]!.records!.private = aloud.scene!.turns[0]!.records!.private.filter((p) => p.at !== 1)
    expect(buildMemoryPrompt(fixture, aloud, 'tobin').user).toContain('came out on screen this scene')
    // Unconfirmed, Mara's last line is her claim; said aloud, everyone there heard it.
    expect(buildMemoryPrompt(fixture, scene(false), 'odo').user).toContain('Mara said, as if they knew it, "You were here after closing"')
    const whispered = scene(false)
    whispered.scene!.turns[0]!.records!.private.push({ at: 4, to: ['tobin'], words: '' })
    expect(buildMemoryPrompt(fixture, whispered, 'odo').user).not.toContain('as if they knew it')
  })

  it('keeps a private accusation from its target’s calls, before and after a reload (Milestone 6.6 task 9a: earshot)', () => {
    const accused = played(
      yard(),
      'I whisper to Odo: Tobin took the ledger.',
      [say('odo', 'Tobin? You are sure?'), say('tobin', 'Morning, all.')],
      {
        private: [
          { at: 'player', to: ['odo'], words: '' },
          { at: 1, to: ['player'], words: '' }
        ]
      }
    )
    const reloaded = SaveFileSchema.parse(
      JSON.parse(JSON.stringify({ version: SAVE_VERSION, pack: fixture.manifest, savedAt: 'now', state: accused }))
    ).state
    for (const state of [accused, reloaded]) {
      for (const prompt of [buildRelationshipPrompt(fixture, state, 'tobin'), buildMemoryPrompt(fixture, state, 'tobin')]) {
        expect(prompt.user).not.toContain('took the ledger')
        expect(prompt.user).not.toContain('You are sure?')
      }
      expect(transcript(fixture, state, 'tobin')).toContain("(Kit says something to Odo that Tobin doesn't hear.)")
      // Odo, who heard it, has the words for his own calls.
      expect(buildRelationshipPrompt(fixture, state, 'odo').user).toContain('Tobin took the ledger')
    }
  })
})
