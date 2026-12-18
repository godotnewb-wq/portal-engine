import { describe, expect, it } from 'vitest'
import { EntrySchema, expire, pool, prune, type Entry, type Gone } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, parseReply } from '@engine/scene'
import {
  BookkeepingSchema,
  closeKnowledge,
  createInitialState,
  knowledgeProblems,
  personalKnowledge,
  SaveFileSchema,
  SAVE_VERSION,
  startScene,
  type Beat,
  type GameState
} from '@engine/state'
import { fixture } from '@tests/fixture'
import { turnPlan } from '@tests/scenePlan'
import { applyAudit, type AuditOutcome } from './audit'
import { applySummaries } from './summary'

// The pool's lifecycle (knowledge pool design §§6, 8; Milestone 6.6 task 7): expiry on the closing snapshot, versions
// nobody holds removed, and access through a group ending with membership while what someone learned stays theirs.

const place = fixture.manifest.start.location
const entry = (e: object): Entry => EntrySchema.parse({ version: 1, origin: 'authored', keywords: [], audience: {}, ...e })
const FAIR = 'The river fair runs on the quay until the tenth bell tonight.'
const DUES = 'Guild dues are paid at the tally window.'
const pack: Pack = {
  ...fixture,
  knowledge: [
    ...(fixture.knowledge ?? []),
    entry({
      id: 'fair',
      kind: 'fact',
      short: 'The river fair',
      text: FAIR,
      ties: { places: [place] },
      audience: { common: true },
      expires: { at: 60 * 22 }
    }),
    entry({
      id: 'dues',
      kind: 'fact',
      short: 'Where dues are paid',
      text: DUES,
      ties: { groups: ['guild'] },
      keywords: ['dues'],
      audience: { groups: ['guild'] }
    }),
    entry({
      id: 'lamp',
      kind: 'fact',
      short: 'The old lamp',
      text: 'The old lamp over the yard gate never goes out.',
      ties: {},
      audience: { common: true }
    })
  ]
}
const NOTHING: Gone = { people: new Set(), places: new Set(), groups: new Set(), business: new Set() }
const yard = (time = 60 * 20): GameState =>
  startScene(pack, { ...createInitialState(pack, 1), time }, place, ['mara', 'tobin', 'odo'], 'evening')
const played = (state: GameState, beats: Beat[]) =>
  applyRecords(
    applyTurn(pack, state, { id: 't1', input: 'Anything new?', beats, plan: turnPlan(), tags: parseReply('', []).tags, dice: 1 }),
    BookkeepingSchema.parse({ source: 'bookkeeper' })
  )
const outcome = (over: Partial<AuditOutcome>): AuditOutcome => ({ marks: [], settled: [], problems: [], ...over })
const holds = (content: Pack, state: GameState, who: string, id: string) =>
  personalKnowledge(content, state, who).find((k) => k.entry.id === id)
const reload = (state: GameState): GameState =>
  SaveFileSchema.parse(JSON.parse(JSON.stringify({ version: SAVE_VERSION, pack: pack.manifest, savedAt: 'now', state }))).state
/** Mara, expelled from the guild. */
const expelled: Pack = {
  ...pack,
  characters: pack.characters.map((c) => (c.id === 'mara' ? { ...c, faction: undefined, level: undefined } : c))
}

describe('expiry', () => {
  it('retires an entry whose time is up at the close, leaving nothing stale, and it never returns on reload', () => {
    const late = yard(60 * 22)
    late.knowledge = {
      ...late.knowledge,
      accounts: [{ entry: 'fair', version: 1, person: 'odo', degree: 'said', meaning: FAIR, source: 'authored', basis: 'firsthand' }]
    }
    const closed = applySummaries(pack, late, []).state
    expect(closed.knowledge.retired).toContain('fair')
    expect(closed.knowledge.accounts.filter((a) => a.entry === 'fair')).toEqual([])
    expect(pool(pack.knowledge!, reload(closed).knowledge).current.has('fair')).toBe(false)
    // Before its time, it stays; and nothing goes by disuse.
    const early = applySummaries(pack, yard(60 * 20), []).state
    expect(pool(pack.knowledge!, early.knowledge).current.has('fair')).toBe(true)
    expect(pool(pack.knowledge!, closed.knowledge).current.has('lamp')).toBe(true)
  })

  it('retires an entry when everything it is tied to is gone, or the business it served is settled; never one tied to nothing', () => {
    const save = createInitialState(pack, 1).knowledge
    const guildGone = expire(pack.knowledge!, save, 0, { ...NOTHING, groups: new Set(['guild']) })
    expect(guildGone.expired).toContain('dues')
    expect(guildGone.expired).not.toContain('lamp')
    const yardGone = expire(pack.knowledge!, save, 0, { ...NOTHING, places: new Set([place]) })
    // The yard's own facts go; one tied to the yard and someone still here stays.
    expect(yardGone.expired).toContain('fair')
    expect(yardGone.expired).not.toContain('after-hours')
    const tied = [...pool(pack.knowledge!, save).current.values()].find((e) => e.id === 'after-hours')!
    expect(tied.ties.people.length + tied.ties.places.length).toBeGreaterThan(1)
    const job = {
      ...pack,
      knowledge: [
        ...pack.knowledge!,
        entry({ id: 'job', kind: 'fact', short: 'A job', text: 'Crates wait at the gate.', ties: {}, expires: { business: 'delivery' } })
      ]
    }
    expect(expire(job.knowledge!, save, 0, { ...NOTHING, business: new Set(['delivery']) }).expired).toEqual(['job'])
    expect(expire(job.knowledge!, save, 0, NOTHING).expired).toEqual([])
  })
})

describe('a change and who keeps what', () => {
  const NEW_DUES = 'Guild dues are now paid at the gatehouse.'
  const changed = () => {
    const state = played(yard(), [{ kind: 'narration', text: 'A notice on the tally window: dues are now paid at the gatehouse.' }])
    return applyAudit(
      pack,
      state,
      outcome({ changes: [{ entry: 'dues', passage: 't1.1', how: 'shown', text: NEW_DUES, short: 'Dues at the gatehouse' }] })
    )
  }

  it('lets group members who held the old version keep it by their own account, and gives a later joiner neither', () => {
    const state = yard()
    // Tobin isn't in the guild; Mara is.
    expect(holds(pack, state, 'mara', 'dues')).toBeDefined()
    expect(holds(pack, state, 'tobin', 'dues')).toBeUndefined()
    const { knowledge } = changed()
    const after = { ...state, knowledge }
    expect(holds(pack, after, 'mara', 'dues')?.account).toMatchObject({ version: 2 })
    // Wren, in the guild but not there, keeps the version from before.
    const wrenInGuild = {
      ...pack,
      characters: pack.characters.map((c) => (c.id === 'wren' ? { ...c, faction: 'guild', level: 'member' as const } : c))
    }
    const wrenBefore = holds(wrenInGuild, state, 'wren', 'dues')
    const changedForWren = applyAudit(
      wrenInGuild,
      played(yard(), [{ kind: 'narration', text: 'A notice: dues are now paid at the gatehouse.' }]),
      outcome({ changes: [{ entry: 'dues', passage: 't1.1', how: 'shown', text: NEW_DUES, short: 'x' }] })
    )
    expect(wrenBefore).toBeDefined()
    expect(holds(wrenInGuild, { ...state, knowledge: changedForWren.knowledge }, 'wren', 'dues')).toMatchObject({ say: DUES })
    // Someone who joins the guild after the change gets neither version through it.
    expect(holds(wrenInGuild, { ...state, knowledge }, 'wren', 'dues')).toBeUndefined()
  })

  it('removes a version nobody holds any more, and the pool reads the gap', () => {
    const state = yard()
    let { knowledge } = changed()
    // Everyone who held the old version learns the new one.
    knowledge = {
      ...knowledge,
      accounts: knowledge.accounts.map((a) => (a.entry === 'dues' ? { ...a, version: 2, meaning: NEW_DUES } : a))
    }
    const third = {
      ...pool(pack.knowledge!, knowledge).current.get('dues')!,
      version: 3,
      text: 'Guild dues are paid at the tally window again.'
    }
    knowledge = { ...knowledge, changes: [...knowledge.changes, third] }
    const pruned = prune(pack.knowledge!, knowledge)
    expect(pruned.changes.filter((e) => e.id === 'dues').map((e) => e.version)).toEqual([2, 3])
    knowledge = { ...pruned, accounts: pruned.accounts.filter((a) => a.entry !== 'dues') }
    const gap = prune(pack.knowledge!, knowledge)
    expect(gap.changes.filter((e) => e.id === 'dues').map((e) => e.version)).toEqual([3])
    expect(pool(pack.knowledge!, gap).current.get('dues')?.version).toBe(3)
    expect(knowledgeProblems(pack, { ...state, knowledge: gap })).toEqual([])
    expect(closeKnowledge(pack, { ...state, knowledge: gap }).knowledge).toBe(gap)
  })
})

describe('leaving a group', () => {
  it('ends access through the group, while what was learned stays', () => {
    const state = yard()
    expect(holds(expelled, state, 'mara', 'dues')).toBeUndefined()
    // Learning is recorded even while the group already gives access (§6): Mara heard it said, so it stays hers.
    const heard = applyAudit(
      pack,
      played(yard(), [{ kind: 'narration', text: 'The tally window has a sign: dues paid here.' }]),
      outcome({ marks: [{ entry: 'dues', passage: 't1.1', degree: 'said', from: 'missed' }] })
    )
    expect(holds(expelled, { ...state, knowledge: heard.knowledge }, 'mara', 'dues')?.account).toMatchObject({
      basis: 'firsthand',
      source: 'narration'
    })
  })
})
