import {
  accountFor,
  audit,
  disclosure,
  expire,
  learned,
  outcome,
  PassageSchema,
  pool,
  prune,
  type Account,
  type Entry,
  type Gone,
  type Passage,
  type Proposal,
  type Reader
} from '@engine/knowledge'
import type { Character } from '@engine/characters'
import { characterById, keptSecrets, knowerOf, type Kept, type Pack } from '@engine/pack'
import type { GameState } from './schema'
import type { Scene } from './scene'

const NONE: readonly never[] = []
const pools = new WeakMap<object, WeakMap<object, ReturnType<typeof pool>>>()
/**
 * The merged view of the pack's entries and the save's changes. Kept per pair, since both are replaced rather than
 * changed: secrets are resolved through it many times a turn (Milestone 6.6 task 3).
 */
export function knowledgePool(content: Pack, state: GameState) {
  const authored = content.knowledge ?? NONE
  const bySave = pools.get(authored) ?? new WeakMap<object, ReturnType<typeof pool>>()
  pools.set(authored, bySave)
  const hit = bySave.get(state.knowledge)
  if (hit) return hit
  const made = pool(authored, state.knowledge)
  bySave.set(state.knowledge, made)
  return made
}

export function knowledgeProblems(content: Pack, state: GameState): string[] {
  const problems: string[] = []
  try {
    const view = knowledgePool(content, state)
    const records = new Set<string>()
    for (const a of state.knowledge.accounts) {
      const key = JSON.stringify([a.entry, a.person])
      if (records.has(key)) problems.push('Duplicate account: ' + key)
      records.add(key)
      const version = view.at(a.entry, a.version)
      // An answer is held only as the settled version's stored answer, all of it or a part of it (task 9a).
      const answer = version?.settlement?.answer
      if (a.excerpt) {
        const cited = a.excerpt
        if (
          a.degree !== 'part' || a.holds || !version || version.topic || a.meaning === version.text ||
          cited.entry !== a.entry || cited.version !== a.version || cited.words !== a.meaning
        )
          problems.push('Unsupported account: ' + key)
      } else if (a.holds === 'answer') {
        if (!answer || (a.degree === 'said' ? a.meaning !== answer.text : !answer.text.includes(a.meaning) || a.meaning === answer.text))
          problems.push('Unsupported account: ' + key)
      } else if (
        version &&
        !version.learned?.some((r) => r.person === a.person && r.degree === a.degree && r.meaning === a.meaning) &&
        (a.degree === 'said' ? a.meaning !== version.text : !version.text.includes(a.meaning) || a.meaning === version.text)
      )
        problems.push('Unsupported account: ' + key)
      if (!view.at(a.entry, a.version) || (a.person !== 'player' && !characterById(content, a.person)))
        problems.push('Unknown account reference: ' + a.entry + ' for ' + a.person)
    }
    for (const p of state.scene?.evidence.passages ?? []) {
      if (!state.scene || !retained(state.scene, p)) problems.push('Missing knowledge evidence: ' + p.id)
    }
  } catch (e) {
    problems.push((e as Error).message)
  }
  return problems
}

function reader(content: Pack, state: GameState, id: string): Reader | undefined {
  const scene = state.scene
  if (id === 'player') return { id, name: state.player.name, species: state.player.species, haunts: [], here: scene?.locationId }
  const c = characterById(content, id)
  if (!c) return undefined
  return {
    ...knowerOf(c),
    haunts: c.haunts.map((h) => h.location),
    here: scene?.cast.includes(id) && !scene.departed.includes(id) ? scene.locationId : undefined
  }
}

/** The pieces split from each secret (`<entry>~<n>`, task 6c), indexed once per pool. */
const pieceIndex = new WeakMap<ReadonlyMap<string, Entry>, Map<string, Entry[]>>()
function piecesOf(current: ReadonlyMap<string, Entry>): Map<string, Entry[]> {
  let index = pieceIndex.get(current)
  if (!index) {
    index = new Map()
    for (const e of current.values()) {
      const tilde = e.id.indexOf('~')
      if (tilde > 0) index.set(e.id.slice(0, tilde), [...(index.get(e.id.slice(0, tilde)) ?? []), e])
    }
    pieceIndex.set(current, index)
  }
  return index
}

/**
 * What has gone from the world, for expiry (knowledge pool design §8; Milestone 6.6 task 7). Nothing in the game removes
 * a person, place or group yet, and no business exists to settle (Milestones 10–11), so nothing is gone; expiry by time
 * still runs.
 */
export function goneFromWorld(_content: Pack, _state: GameState): Gone {
  return { people: new Set(), places: new Set(), groups: new Set(), business: new Set() }
}

/**
 * The pool's upkeep at a scene's close (§8, task 7), on the closing snapshot, even if travel starts after: entries whose
 * time is up, whose business is settled or whose ties are all gone expire with nothing stale left, and versions nobody
 * holds any more are removed.
 */
export function closeKnowledge(content: Pack, state: GameState): GameState {
  const authored = content.knowledge ?? NONE
  const { save } = expire(authored, state.knowledge, state.time, goneFromWorld(content, state))
  const pruned = prune(authored, save)
  return pruned === state.knowledge ? state : { ...state, knowledge: pruned }
}

/**
 * Before an entry changes in play (a settlement or a revision, §§5.3, 6, 8; task 7): everyone who holds it through its
 * audience gets the version they hold as their own account, so they keep it when the new version, with an audience of
 * its own, replaces it. Who held it is judged now, group membership and rank included; a place's temporary access (being
 * there) is not holding it. An account already theirs stays as it is.
 */
export function keepWhatTheyHeld(
  content: Pack,
  state: GameState,
  save: GameState['knowledge'],
  entries: readonly string[]
): GameState['knowledge'] {
  const current = pool(content.knowledge ?? NONE, save).current
  let out = save
  for (const id of entries) {
    const e = current.get(id)
    if (!e) continue
    for (const person of ['player', ...content.characters.map((c) => c.id)]) {
      const who = reader(content, state, person)
      if (!who || save.accounts.some((a) => a.entry === id && a.person === person)) continue
      const a = accountFor(content.setting, { ...who, here: undefined }, e, save)
      if (a) out = learned(out, a)
    }
  }
  return out
}

/**
 * The secrets someone keeps now (knowledge pool design §10.1): their keeping records, each with the current version of
 * the pool entry it keeps. One kind of secret: there is no personal or linked secret any more.
 */
export const secretsOf = (content: Pack, state: GameState, c: Character): Kept[] => {
  const current = knowledgePool(content, state).current
  return keptSecrets(
    c,
    (id) => current.get(id),
    (id) => piecesOf(current).get(id) ?? []
  )
}

/** A kept secret by the id plans and turns use, `<keeper>.<record id>`. */
export function secretById(content: Pack, state: GameState, id: string): Kept | undefined {
  const dot = id.indexOf('.')
  const c = dot > 0 ? characterById(content, id.slice(0, dot)) : undefined
  return c ? secretsOf(content, state, c).find((s) => `${c.id}.${s.id}` === id) : undefined
}

/** Every keeper's id for the entry a secret keeps: the same content, however many people keep it. */
const sameEntry = (content: Pack, state: GameState, s: Kept): string[] =>
  content.characters.flatMap((c) =>
    secretsOf(content, state, c)
      .filter((x) => x.entry.id === s.entry.id)
      .map((x) => `${c.id}.${x.id}`)
  )

/** Whether the pool says someone holds all of a secret's current version (what they knew before this scene). */
export function holdsSecret(content: Pack, state: GameState, id: string, s: Kept): boolean {
  const who = reader(content, state, id)
  const a = who && accountFor(content.setting, who, s.entry, state.knowledge)
  return !!a && a.version === s.entry.version && a.degree === 'said' && a.meaning === s.entry.text
}

/**
 * The secrets someone knows without keeping them: other people's, whose current version the pool says they hold,
 * learned in play or known from the start. They can repeat it; no keeping record binds them (§10.1).
 */
export function knownSecrets(content: Pack, state: GameState, who: string): Kept[] {
  const own = new Set(characterById(content, who)?.keeping.map((k) => k.entry) ?? [])
  // A piece of a secret (`<entry>~<n>`, task 6c) is theirs when the whole was.
  const mine = (id: string) => own.has(id.split('~')[0]!)
  return content.characters
    .filter((c) => c.id !== who)
    .flatMap((c) => secretsOf(content, state, c).filter((s) => !mine(s.entry.id) && holdsSecret(content, state, who, s)))
}

/**
 * Who knows a kept secret besides its keeper (knowledge pool design §10.1): whoever holds all of its current version in
 * the pool, the player included, and whoever it came out in front of this scene, before the scene's end records them.
 * A partial or attributed-only account doesn't count: they still don't know what is kept.
 */
export function secretKnowers(content: Pack, state: GameState, s: Kept): string[] {
  const ids = sameEntry(content, state, s)
  const scene = state.scene
  const now = (scene?.turns ?? []).flatMap((t) => (t.exposed ?? []).filter((e) => ids.includes(e.secret)).flatMap((e) => e.to))
  const inPool = ['player', ...content.characters.map((c) => c.id)].filter((id) => holdsSecret(content, state, id, s))
  const told = !!scene && ids.some((id) => scene.told.includes(id))
  return [...new Set([...inPool, ...now, ...(told ? ['player'] : [])])].filter((x) => x !== s.keeper)
}

export function personalKnowledge(content: Pack, state: GameState, id: string) {
  // A report is attributed by the reporter's name: the player's own, a character's first name, or the source as recorded.
  // A pack's own entry has no reporter (`authored`); its text says who reports it.
  const sourceName = (source: string) =>
    source === 'authored'
      ? undefined
      : source === 'player'
        ? state.player.name
        : (characterById(content, source)?.name.split(/\s+/)[0] ?? source)
  const who = reader(content, state, id)
  if (!who) return []
  const keeping = characterById(content, id)?.keeping
  const scene = state.scene
  const notes = scene && { ...scene.evidence, passages: scene.evidence.passages.filter((p) => retained(scene, p)) }
  const view = knowledgePool(content, state)
  // Index this reader's retained versions once per list. accountFor still
  // resolves access, version, attribution and provisional evidence.
  const held = new Map<string, Account[]>()
  for (const account of state.knowledge.accounts) {
    if (account.person !== id) continue
    const list = held.get(account.entry) ?? []
    list.push(account)
    held.set(account.entry, list)
  }
  return [...view.current.values()].flatMap((e) => {
    if (e.expires?.at !== undefined && e.expires.at <= state.time) return []
    const a = accountFor(content.setting, who, e, { ...state.knowledge, accounts: held.get(e.id) ?? [] }, notes ?? undefined)
    return a ? [{ account: a, say: disclosure(a, keeping, sourceName), entry: e }] : []
  })
}

export function worldAnswers(content: Pack, state: GameState) {
  return [...knowledgePool(content, state).current.values()].flatMap((e) => {
    if (e.topic || !e.ties.places.includes(state.scene?.locationId ?? '') || (e.expires?.at !== undefined && state.time >= e.expires.at))
      return []
    if (e.kind === 'rumor' && state.scene) {
      const scene = state.scene
      const decision = scene.evidence.settlements.find((s) => s.entry === e.id && s.version === e.version)
      const proof =
        decision &&
        scene.evidence.passages.find(
          (p) =>
            p.id === decision.evidence &&
            !p.provisional &&
            p.speaker === 'narration' &&
            p.place === scene.locationId &&
            decision.scope === scene.locationId &&
            (decision.result === 'confirmed') === (p.words === e.text) &&
            p.entry === e.id &&
            p.version === e.version &&
            retained(scene, p)
        )
      return proof ? [proof.words] : []
    }
    const text = outcome(e, state.startDate, state.time)
    return text ? [text + (e.conditions ? ' ' + e.conditions : '')] : []
  })
}

/**
 * The rumors settled in this scene so far, oldest first (Milestone 6.6 task 5): the director's settlements kept on the
 * turns, which later turns keep to and which survive a reload.
 */
export const sceneSettlements = (scene: Scene) => scene.turns.flatMap((t) => t.settled ?? [])

function retained(scene: Scene, p: Passage) {
  const beat = scene.turns.find((t) => t.id === p.turn)?.beats[p.beat]
  return scene.id === p.scene && beat && beat.text === p.words && (beat.kind === 'dialogue' ? beat.speaker : 'narration') === p.speaker
}

/** Bind an engine-verified audience to a delivered beat while the original cast is still present. */
export function retainPassage(
  state: GameState,
  input: Pick<Passage, 'id' | 'beat' | 'entry' | 'version' | 'receipts' | 'audience' | 'provisional'>
): GameState {
  const scene = state.scene!
  const turn = scene.turns.at(-1)!
  const beat = turn.beats[input.beat]
  if (!beat) throw new Error('Missing retained beat')
  const speaker = beat.kind === 'dialogue' ? beat.speaker : 'narration'
  const present = ['player', ...scene.cast.filter((id) => !scene.departed.includes(id))]
  if (speaker !== 'narration' && !present.includes(speaker)) throw new Error('Absent speaker')
  const p = PassageSchema.parse({
    ...input,
    scene: scene.id,
    turn: turn.id,
    speaker,
    words: beat.text,
    present,
    time: state.time,
    place: scene.locationId
  })
  const evidence = scene.evidence
  if (evidence.passages.some((x) => x.id === p.id || (x.turn === p.turn && x.beat === p.beat))) throw new Error('Duplicate passage')
  return { ...state, scene: { ...scene, evidence: { ...evidence, passages: [...evidence.passages, p] } } }
}

/** A shared prompt can safely omit a private line. Individual witnesses get their own view. */
export function visibleTurns(scene: Scene, readers: string[]) {
  if (!scene.evidence.passages.length) return scene.turns
  return scene.turns.map((t) => ({
    ...t,
    beats: t.beats.filter((_, i) => {
      const p = scene.evidence.passages.find((x) => x.turn === t.id && x.beat === i)
      return (
        !p ||
        (!p.provisional &&
          retained(scene, p) &&
          readers.every(
            (id) =>
              id === p.speaker ||
              (p.audience.includes(id) && p.receipts.some((r) => r.person === id && r.degree === 'said' && r.meaning === p.words))
          ))
      )
    })
  }))
}

export function auditScene(content: Pack, state: GameState, proposals: Proposal[]) {
  const scene = state.scene!
  const notes = { ...scene.evidence, passages: scene.evidence.passages.filter((p) => retained(scene, p)) }
  const { save, refused } = audit(content.knowledge ?? [], state.knowledge, scene.id, notes, proposals)
  return { state: { ...state, knowledge: save }, refused }
}
