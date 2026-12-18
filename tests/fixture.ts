import { join } from 'node:path'
import type { Pack } from '@engine/pack'
import { learned } from '@engine/knowledge'
import { BookkeepingSchema, createInitialState, startScene, type GameState } from '@engine/state'
import { loadPack, readPackFiles } from '@platform/packs'

/**
 * The test-fixture pack, which engine tests run against. Its ruleset is deliberately unlike any game's (other
 * attribute and skill names, another difficulty table, two signed meters on −10 … +10), so an engine test that only passes with
 * one game's numbers fails here.
 */
export const FIXTURE_DIR = join(__dirname, '../packs/test-fixture')
export const fixture: Pack = loadPack(FIXTURE_DIR)

/** The fixture's opening scene, freshly started. */
export function yardScene(seed = 1): GameState {
  const { location, cast } = fixture.manifest.start
  return startScene(fixture, createInitialState(fixture, seed), location, cast)
}

/** The fixture's codex files as read from disk, for tests that rebuild the pack with one thing broken. */
export const fixtureCodex = () => readPackFiles(FIXTURE_DIR).files.codex

/**
 * Someone already knows a pool entry, all of it, as a report from `source` (knowledge pool design §10.1): how a test
 * seeds the player or a character knowing a secret from before.
 */
export function knowing(state: GameState, person: string, entry: string, source = 'tobin', content: Pack = fixture): GameState {
  const e = content.knowledge!.find((x) => x.id === entry)!
  return {
    ...state,
    knowledge: learned(state.knowledge, { entry, version: e.version, person, degree: 'said', meaning: e.text, source, basis: 'report' })
  }
}

/** A secret a test adds to someone: its entry's content and how they keep it. */
export interface TestSecret {
  id: string
  text: string
  short?: string
  keywords?: string[]
  topic?: string
  tell?: string
  disclose?: Record<string, string>
  pinned?: boolean
}

/**
 * The pack with `keeper` keeping more secrets (knowledge pool design §10.1): each a pool entry known to them alone,
 * `<keeper>-<id>`, and a keeping record on their card, `<keeper>.<id>` in plans and turns.
 */
export function withKept(content: Pack, keeper: string, secrets: TestSecret[]): Pack {
  return {
    ...content,
    knowledge: [
      ...(content.knowledge ?? []),
      ...secrets.map((s) => ({
        id: `${keeper}-${s.id}`,
        version: 1,
        kind: 'fact' as const,
        short: s.short ?? '',
        text: s.text,
        ties: { people: [keeper], places: [], groups: [], business: [] },
        keywords: s.keywords ?? [],
        audience: { common: false, people: [keeper], groups: [], present: [], regulars: [] },
        origin: 'authored',
        ...(s.topic && { topic: s.topic })
      }))
    ],
    characters: content.characters.map((c) =>
      c.id === keeper
        ? {
            ...c,
            keeping: [
              ...c.keeping,
              ...secrets.map((s) => ({
                id: s.id,
                entry: `${keeper}-${s.id}`,
                tell: s.tell ?? 'Hums',
                ...(s.disclose && { disclose: s.disclose }),
                ...(s.pinned && { pinned: s.pinned })
              }))
            ]
          }
        : c
    )
  }
}

/**
 * A secret that came out on screen in the last turn's first line, as the bookkeeper records it (`records.out`): the
 * scene-end audit's proposal (Milestone 6.6 task 6), which teaches whoever took that line in.
 */
export function cameOut(state: GameState, secret: string, by: string): GameState {
  const t = state.scene!.turns.at(-1)!
  t.records = BookkeepingSchema.parse({
    source: 'bookkeeper',
    ...t.records,
    out: [...(t.records?.out ?? []), { secret, by, at: 1, words: '', how: 'confirmed', to: [] }]
  })
  state.scene!.told.push(secret)
  return state
}
