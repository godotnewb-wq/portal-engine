import {
  accountFor,
  audit,
  disclosure,
  learned,
  outcome,
  PassageSchema,
  pool,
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
      if (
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

/**
 * The secrets someone keeps now (knowledge pool design §10.1): their keeping records, each with the current version of
 * the pool entry it keeps. One kind of secret: there is no personal or linked secret any more.
 */
export const secretsOf = (content: Pack, state: GameState, c: Character): Kept[] => {
  const current = knowledgePool(content, state).current
  return keptSecrets(c, (id) => current.get(id))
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
  return content.characters
    .filter((c) => c.id !== who)
    .flatMap((c) => secretsOf(content, state, c).filter((s) => !own.has(s.entry.id) && holdsSecret(content, state, who, s)))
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

/**
 * The scene's end (knowledge pool design §10.1): whoever a secret came out in front of becomes a knower of the entry it
 * keeps (the turns' `exposed`, from the bookkeeper's `out` records), and the player when it came out on screen (the
 * scene's `told`, milestone 4c), each as a report from whoever said it. Until the knowledge audit (task 6) confirms what
 * each listener took in, these records are the evidence. Recording them twice changes nothing.
 */
export function learnSecrets(content: Pack, state: GameState): GameState {
  const scene = state.scene
  if (!scene) return state
  const outs = scene.turns.flatMap((t) => t.records?.out ?? [])
  const exposed = scene.turns.flatMap((t) => t.exposed ?? [])
  let save = state.knowledge
  for (const id of new Set([...exposed.map((e) => e.secret), ...scene.told])) {
    const s = secretById(content, state, id)
    if (!s) continue
    const o = outs.find((x) => x.secret === id)
    // Shown on screen (evidence, or the narration) is seen firsthand; said by someone is their report.
    const by = o?.by ?? s.keeper
    const seen = o?.how === 'discovered' || by === 'narration' || by === 'player'
    const learners = [...exposed.filter((e) => e.secret === id).flatMap((e) => e.to), ...(scene.told.includes(id) ? ['player'] : [])]
    for (const person of new Set(learners.filter((x) => x !== s.keeper)))
      save = learned(save, {
        entry: s.entry.id,
        version: s.entry.version,
        person,
        degree: 'said',
        meaning: s.entry.text,
        source: by,
        basis: seen ? 'firsthand' : 'report'
      })
  }
  return save === state.knowledge ? state : { ...state, knowledge: save }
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
  return [...knowledgePool(content, state).current.values()].flatMap((e) => {
    if (e.expires?.at !== undefined && e.expires.at <= state.time) return []
    const a = accountFor(content.setting, who, e, state.knowledge, notes ?? undefined)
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

/** Unsettled guidance is private to the director. It is never a fact or a speaker account. */
export function rumorHints(content: Pack, state: GameState) {
  const scene = state.scene
  if (!scene) return []
  return [...knowledgePool(content, state).current.values()].flatMap((e) =>
    e.kind === 'rumor' &&
    e.hint &&
    (!e.ties.places.length || e.ties.places.includes(scene.locationId)) &&
    (e.expires?.at === undefined || state.time < e.expires.at) &&
    !e.settlement &&
    !scene.evidence.settlements.some((r) => r.entry === e.id && r.version === e.version)
      ? [e.id + ': ' + e.hint]
      : []
  )
}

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
