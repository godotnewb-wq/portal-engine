import { accountFor, audit, disclosure, outcome, PassageSchema, pool, type Passage, type Proposal, type Reader } from '@engine/knowledge'
import { characterById, knowerOf, type Pack } from '@engine/pack'
import type { GameState } from './schema'
import type { Scene } from './scene'

export const knowledgePool = (content: Pack, state: GameState) => pool(content.knowledge ?? [], state.knowledge)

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
  if (id === 'player') return { id, name: state.player.name, species: state.player.species, holds: [], haunts: [], here: scene?.locationId }
  const c = characterById(content, id)
  if (!c) return undefined
  return {
    ...knowerOf(c),
    haunts: c.haunts.map((h) => h.location),
    here: scene?.cast.includes(id) && !scene.departed.includes(id) ? scene.locationId : undefined
  }
}

export function personalKnowledge(content: Pack, state: GameState, id: string) {
  const who = reader(content, state, id)
  if (!who) return []
  const keeping = characterById(content, id)?.keeping
  const scene = state.scene
  const notes = scene && { ...scene.evidence, passages: scene.evidence.passages.filter((p) => retained(scene, p)) }
  return [...knowledgePool(content, state).current.values()].flatMap((e) => {
    if (e.expires?.at !== undefined && e.expires.at <= state.time) return []
    const a = accountFor(content.setting, who, e, state.knowledge, notes ?? undefined)
    return a ? [{ account: a, say: disclosure(a, keeping), entry: e }] : []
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
