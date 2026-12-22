import { sceneSettlements, type GameState, type TieChange } from '@engine/state'
import { characterById, type Pack } from '@engine/pack'
import { firstName } from '@engine/core'
import { whoIs } from './aftermath'
import { traced, TracedError, type CallTrace, type LlmReply, type Prompt } from '@engine/core'
import { applyAudit, auditKnowledge, type AuditTrace } from './audit'
import { pool } from '@engine/knowledge'
import {
  applySummaries,
  buildMemoryPrompt,
  noChange,
  parseSummary,
  plainSummary,
  witnesses,
  type Summary,
  type WitnessReport
} from './summary'

/** The knowledge audit shares the summary profile but needs room for every required decision. */
export type Summarize = (prompt: Prompt, purpose?: 'knowledge' | 'knowledge-recovery') => Promise<LlmReply>

/** What the end of a scene did, for the logs: each witness's call, what was read from it, and what changed. */
export interface SceneEndTrace {
  sceneId: string
  at: string
  witnesses: { id: string; callId: string; summary: Summary; error?: string; report?: WitnessReport }[]
  /** The player's answers to relationship changes waiting on them (milestone 4b), asked before the memory calls. */
  answered?: { change: TieChange; accepted: boolean }[]
  calls: CallTrace[]
  /** Why the scene ended (Milestone 6 task 10): the player's End scene, travel to another tier, or the empty room. */
  endedBy?: 'player' | 'travel' | 'empty'
  /** How the end went in time (task 10; scene end calls, Measures), when the session ran it as jobs. */
  timing?: SceneEndTiming
  /** The scene end's measures (Milestone 6 task 11; scene end calls, Measures): counted, nothing changes by them. */
  measures?: SceneEndMeasures
  /**
   * The knowledge audit (Milestone 6.6 tasks 6 and 8): what it concluded, what applying it turned down, and what the
   * close did to the pool: accounts made or changed, entries and versions added (with their kind), entries expired, and
   * the pool's size after. Its calls are with the others.
   */
  knowledge?: Omit<AuditTrace, 'calls'> & { refused: string[]; director: DirectorSettled[]; pool: PoolChange }
}

/** A rumor the director settled during the scene (task 5), as the close applied it. */
export interface DirectorSettled {
  entry: string
  result: 'confirmed' | 'disproved'
}

/** What a scene's close did to the knowledge pool (task 8), for the logs and the bench. */
export interface PoolChange {
  /** Accounts made or changed: someone learned something, or kept what they held at a change. */
  learned: number
  /** Entries and versions added, by id and version, with their kind: a new entry is version 1. */
  added: { id: string; version: number; kind: 'fact' | 'rumor' }[]
  expired: string[]
  /** After the close: entries in force, versions the save keeps, accounts. */
  size: { entries: number; changes: number; accounts: number }
}

/** How the pool changed from one save's knowledge to the next. */
export function poolChange(content: Pack, before: GameState['knowledge'], after: GameState['knowledge']): PoolChange {
  const had = new Set(before.changes.map((e) => `${e.id}@${e.version}`))
  const old = new Map(before.accounts.map((a) => [`${a.entry}|${a.person}`, JSON.stringify(a)]))
  return {
    learned: after.accounts.filter((a) => old.get(`${a.entry}|${a.person}`) !== JSON.stringify(a)).length,
    added: after.changes.filter((e) => !had.has(`${e.id}@${e.version}`)).map((e) => ({ id: e.id, version: e.version, kind: e.kind })),
    expired: after.retired.filter((id) => !before.retired.includes(id)),
    size: { entries: pool(content.knowledge ?? [], after).current.size, changes: after.changes.length, accounts: after.accounts.length }
  }
}

/**
 * What task 11 counts at each scene end (scene end calls, Measures): the witnesses; those who would be **quiet** under
 * Milestone 7's rule (#3a), counted only; and the witnesses whose memories and meter changes **disagree**, the check on
 * the one wave: a meter toward someone moved past the smallest step, and none of the memories they made this scene is
 * about that person.
 * Past a threshold *(tune)*, the two calls merge into one per witness (#4's fallback).
 */
export interface SceneEndMeasures {
  witnesses: string[]
  quiet: string[]
  disagree: { id: string; toward: string }[]
  /** UTF-8 bytes of the game state's JSON after the close, without the save file's wrapper (Milestone 6.6 task 8). */
  saveBytes?: number
}

/**
 * Who would be a **quiet** witness (scene end calls #3a): none of these in the scene they saw: spoke or acted (a line
 * of theirs, or their name in the narration), was addressed or named (their name in the player's words), felt anything
 * at intensity 3 or more, a secret came out in front of them or was theirs, a tie change involved them, or a check or a
 * read involved them.
 */
export function quietWitnesses(content: Pack, state: GameState): string[] {
  const scene = state.scene!
  return witnesses(state).filter((id) => {
    const c = characterById(content, id)
    const names = c ? [c.name, firstName(c.name)] : [id]
    const said = (text: string) =>
      names.some((n) => new RegExp(`(?<![\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(text))
    const loud = scene.turns.some(
      (t) =>
        t.beats.some((b) => (b.kind === 'dialogue' ? b.speaker === id : said(b.text))) ||
        said(t.player) ||
        (t.exposed ?? []).some((e) => e.to.includes(id) || e.secret.startsWith(`${id}.`)) ||
        t.checks.some((x) => x.who === id) ||
        (t.reads ?? []).some((r) => r.by === id || r.target === id)
    )
    const felt = (scene.peaks[id] ?? 0) >= 3
    const tied = scene.tieEvents.some((e) => e.from === id || e.to === id)
    return !loud && !felt && !tied
  })
}

/**
 * Witnesses whose meters toward someone moved past the word scale's smallest step while none of the memories their
 * memory call wrote names that person (in its `about` or its words). The game's own `about` on a stored memory adds
 * whoever the meters moved toward, so it can't be the check. The smallest step ("a little more") doesn't count when the
 * scale has a larger one (decided 2026-12-02, user, from task 11's second runs: nearly every disagreement was a
 * background witness warming a little toward someone, which no memory needs to record).
 */
function disagreements(content: Pack, state: GameState, summaries: { id: string; summary: Summary }[]): SceneEndMeasures['disagree'] {
  // Whom a relationship call's "others" entry means, as `applySummaries` reads it: an id, or a name's start.
  const whom = (self: string, w: string) =>
    witnesses(state).find(
      (x) => x !== self && (x === w.toLowerCase() || characterById(content, x)?.name.toLowerCase().startsWith(w.toLowerCase()))
    )
  const steps = [...new Set(content.ruleset.wordScale.map((w) => Math.abs(w.value)).filter((v) => v > 0))].sort((a, b) => a - b)
  const least = steps.length > 1 ? steps[0]! : 0
  const moved = (d: Record<string, number>) => Object.values(d).some((v) => Math.abs(v) > least)
  return summaries.flatMap(({ id, summary }) => {
    const named = (who: string) => {
      const name = who === 'player' ? state.player.name : firstName(characterById(content, who)?.name ?? who)
      return summary.memories.some(
        (m) => (m.about ?? []).some((w) => whoIs(content, state, id, w) === who) || new RegExp(`\\b${name}\\b`, 'i').test(m.text)
      )
    }
    const toward = [
      ...(moved(summary.delta) ? ['player'] : []),
      ...summary.others.filter((o) => moved(o.delta)).flatMap((o) => whom(id, o.with) ?? [])
    ]
    return toward.filter((who) => !named(who)).map((who) => ({ id, toward: who }))
  })
}

/**
 * The scene end's timings (Milestone 6 task 10): how long the player waited before the summary screen (the end calls
 * they waited for, not the time they took to answer), each job's start (from the first call) and length, and which
 * memory calls were re-run and why. How long "Settling…" showed is logged where it showed (the session's place events).
 */
export interface SceneEndTiming {
  waitedMs: number
  jobs: { id: string; kind: string; startMs: number; ms?: number; failed?: string; replaced?: boolean }[]
  reruns: { id: string; why: string }[]
}

export interface SceneEnd {
  state: GameState
  reports: WitnessReport[]
  trace: SceneEndTrace
}

/**
 * A witness's two end-of-scene calls as one summary (milestone 4c): the memories, revisits and learned secrets from the
 * memory call's reply, and the meters and feelings from the relationship call the scene kept (`judged`). A witness with
 * no relationship answers, because the call failed or was never made, changes no meters and carries nothing.
 */
function summaryOf(content: Pack, state: GameState, id: string, memory: Summary): Summary {
  const r = content.ruleset
  const judged = state.scene!.judged?.[id]
  const delta = (d: Record<string, number> | undefined) => ({ ...noChange(r), ...d })
  return {
    memories: memory.memories,
    revisited: memory.revisited,
    ...(memory.heard && { heard: memory.heard }),
    reason: judged?.reason ?? '',
    delta: delta(judged?.delta),
    others: (judged?.others ?? []).map((o) => ({ ...o, delta: delta(o.delta) })),
    ...(judged?.feels && { feels: judged.feels }),
    toward: judged?.toward ?? [],
    resolved: judged?.resolved ?? []
  }
}

/** One witness's memory call, as it came back: what it remembered, or why it couldn't (then a plain memory stands in). */
export interface Remembered {
  id: string
  memory: Summary
  error?: string
}

const memoryCallId = (sceneId: string, id: string) => `${sceneId}:memory:${id}`

/**
 * One witness's memory call (memory §3; scene end calls #4, Milestone 6 task 9): run in the same wave as the
 * relationship calls, on the scene as it ended, so it sees none of the relationship answers and assumes no tie changed.
 * A re-run after a tie change is the same call on the state with the change in it (`tieEvents`), which its prompt
 * tells. A failed or unusable reply keeps the plain memory. An explicit empty list is a valid choice.
 */
export async function rememberScene(
  content: Pack,
  state: GameState,
  id: string,
  summarize: Summarize,
  calls: CallTrace[] = [],
  now: () => number = Date.now
): Promise<Remembered> {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const prompt = buildMemoryPrompt(content, state, id)
  try {
    const reply = await traced(calls, { id: memoryCallId(scene.id, id), role: 'memory', sceneId: scene.id }, prompt, now, () =>
      summarize(prompt)
    )
    const memory = parseSummary(content.ruleset, reply)
    return {
      id,
      memory:
        memory.memories.length > 0 || memory.intentionalEmpty ? memory : { ...memory, memories: plainSummary(content, state, id).memories }
    }
  } catch (error) {
    return { id, memory: plainSummary(content, state, id), error: (error as Error).message }
  }
}

/**
 * The witnesses a tie change touched (scene end calls #4): both sides of each change the scene's end applied, a Yes to
 * an arrangement among them. Their memory call is re-run, told the change. A No changes nothing the memory call didn't
 * already assume, so it re-runs no one (m6-set-3: the re-run got the same prompt as the first call).
 */
export function touchedByTies(state: GameState): string[] {
  const scene = state.scene
  if (!scene) return []
  const ids = scene.tieEvents.flatMap((e) => [e.from, e.to])
  return witnesses(state).filter((id) => ids.includes(id))
}

/**
 * Closes the scene from every witness's memory call and the relationship answers the scene kept (`judged`): everything
 * is applied together. A witness whose memory call failed has a plain memory; one whose relationship call failed changes
 * no meters. One bad reply never loses the others.
 */
export function closeScene(
  content: Pack,
  state: GameState,
  remembered: Remembered[],
  calls: CallTrace[] = [],
  now: () => number = Date.now,
  audit?: AuditTrace
): SceneEnd {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  // A relationship call that failed is reported with the witness, as a failed memory call is.
  const failed = (id: string) => (scene.judged?.[id]?.error ? `relationship call: ${scene.judged[id]!.error}` : undefined)
  const summaries = witnesses(state).map((id): { id: string; summary: Summary; error?: string } => {
    const r = remembered.find((x) => x.id === id) ?? { id, memory: plainSummary(content, state, id), error: 'no memory call' }
    const error = r.error ?? failed(id)
    return { id, summary: summaryOf(content, state, id, r.memory), ...(error && { error }) }
  })
  // The knowledge audit's conclusions (task 6); without one (a tool, the preview), the bookkeeper's marks as proposed.
  const { state: next, reports } = applySummaries(content, state, summaries, audit?.outcome)
  const refused = audit ? applyAudit(content, state, audit.outcome).refused : []
  const measures: SceneEndMeasures = {
    witnesses: witnesses(state),
    quiet: quietWitnesses(content, state),
    disagree: disagreements(content, state, summaries),
    saveBytes: new TextEncoder().encode(JSON.stringify(next)).length
  }
  const trace: SceneEndTrace = {
    measures,
    sceneId: scene.id,
    at: new Date(now()).toISOString(),
    witnesses: summaries.map((s) => {
      const report = reports.find((r) => r.id === s.id)
      return {
        id: s.id,
        callId: memoryCallId(scene.id, s.id),
        summary: s.summary,
        ...(s.error && { error: s.error }),
        ...(report && { report })
      }
    }),
    ...(scene.answered.length > 0 && { answered: scene.answered.map(({ accepted, ...change }) => ({ change, accepted })) }),
    // Parallel calls finish in any order, and a re-run follows the first: the log reads better in witness order.
    calls: [...witnesses(state).flatMap((id) => calls.filter((c) => c.id === memoryCallId(scene.id, id))), ...(audit?.calls ?? [])],
    ...(audit && {
      knowledge: {
        sceneId: audit.sceneId,
        at: audit.at,
        outcome: audit.outcome,
        unconfirmed: audit.unconfirmed,
        ...(audit.candidates && { candidates: audit.candidates }),
        ...(audit.missing && { missing: audit.missing }),
        ...(audit.coverage && { coverage: audit.coverage }),
        refused,
        director: sceneSettlements(state.scene!).flatMap((s) => (s.entry ? [{ entry: s.entry, result: s.result }] : [])),
        pool: poolChange(content, state.knowledge, next.knowledge)
      }
    })
  }
  return { state: next, reports, trace }
}

/**
 * What the summary screen can show before the memory calls are in (Milestone 6 task 9; scene end calls #2): each
 * witness's meters, the ties and what the player learned, from the relationship answers, with the memories pending.
 * The scene's real close (`closeScene`) gives the same meters, once the memories it waited for are in.
 */
export function previewClose(content: Pack, state: GameState): WitnessReport[] {
  const blank: Summary = { memories: [], revisited: [], reason: '', delta: noChange(content.ruleset), others: [], toward: [], resolved: [] }
  return closeScene(
    content,
    state,
    witnesses(state).map((id) => ({ id, memory: blank }))
  ).reports.map((r) => {
    const { error: _error, ...rest } = r
    const failed = state.scene!.judged?.[r.id]?.error
    return {
      ...rest,
      memory: '',
      memories: [],
      revisited: [],
      memoryNotes: [],
      heard: [],
      pending: true,
      ...(failed && { error: `relationship call: ${failed}` })
    }
  })
}

/**
 * Closes the scene in one go, after the relationship calls (`judgeScene`) and the player's answers: every witness's
 * memory call at once, then everything applied together (tests and tools; the app runs the calls as jobs, task 9).
 */
export async function endScene(content: Pack, state: GameState, summarize: Summarize, now: () => number = Date.now): Promise<SceneEnd> {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const calls: CallTrace[] = []
  try {
    // The knowledge audit runs beside the memory calls (Milestone 6.6 task 6), started after them.
    const memories = witnesses(state).map((id) => rememberScene(content, state, id, summarize, calls, now))
    const audit = auditKnowledge(content, state, summarize, [], now)
    const remembered = await Promise.all(memories)
    return closeScene(content, state, remembered, calls, now, await audit)
  } catch (error) {
    throw new TracedError((error as Error).message, calls)
  }
}
