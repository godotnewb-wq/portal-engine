import type { Beat, GameState } from '@engine/state'
import { clockOf, dueToLeave, endingSoon, justArrived, nameFrom } from '@engine/state'
import { parseReply, type ParsedReply } from './beats'
import type { Pack } from '@engine/pack'
import { traced, TracedError, type CallTrace, type LlmReply, type Prompt } from '@engine/core'
import { checkReply, droppedBeats, loreProblems, salvaged, withoutSpeech, type Problem } from './checks'
import { settlePlan } from './plan'
import { type TurnPlan, type TurnWritten } from './planShape'
import { resolvePlan, type ResolveOptions } from './resolve'
import { castSnapshot, checkTraces, planItems, shownTraces, type BeatTrace, type TurnTrace } from './trace'
import { activeSecrets } from './secrets'
import { acceptTags, applyTurn, showDepartures } from './turn'
import { buildRewritePrompt, sceneSpeakers } from './writerParts'
import { RECENT_USE_TURNS, recentlyUsed, repeatProblems, usageOf } from './repeats'
import { loreTrace, turnLore } from './lore'
import type { LoreBudgetOverrides } from '@engine/rules'
import { PIPELINE } from './pipeline'
import { gatherScene } from './gather'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { liveRecords, parseScenePlan, sceneFallback, sceneView, validateScenePlan } from './scenePlan'
import { buildSceneWriterPrompt, ownedProblems } from './sceneWriter'
import { deflectionProblems } from './deflection'
import { buildBriefs } from './sheets'
import { presentCast } from './sceneText'
import { outcomeLines } from './outcomes'
import type { Gathered } from './gather'
import type { KnowledgeTurnTrace } from './trace'

/**
 * The LLM calls a turn may make. `write` streams; it is used for the scene writer and its one rewrite. Either may
 * return the text alone, or the text with what the platform knows about the call (profile, model, tokens), which
 * goes into the turn trace.
 */
export interface TurnLlm {
  direct(prompt: Prompt): Promise<LlmReply>
  write(prompt: Prompt, onDelta: (text: string) => void, onRestart: () => void): Promise<LlmReply>
}

/**
 * What the renderer is told as the turn goes, so beats can show while the writer streams. A `restart` means what was
 * streamed so far is being replaced: by another profile, or by the rewrite.
 */
export type TurnEvent =
  | { type: 'planned'; speakers: string[]; checks: string[]; corrections: string[]; fallback: boolean }
  | { type: 'delta'; text: string }
  | { type: 'restart'; reason: 'fallback-profile' | 'rewrite'; problems?: string[] }

export interface TurnOutcome {
  state: GameState
  beats: Beat[]
  plan: TurnPlan
  /** How many LLM calls the turn made: 2 normally, 3 with a rewrite. Never more. */
  calls: number
  corrections: string[]
  /** Problems found in the first draft, which the rewrite was asked to fix. */
  problems: Problem[]
  /** Problems still in the rewrite, which the game salvaged around. */
  remaining: Problem[]
  /** The director's reply could not be read and the game planned the turn itself. */
  fallback: boolean
  /** Everything the turn did, for the logs. */
  trace: TurnTrace
  /**
   * The turn as written, before it was applied: with the state the turn started from, what `cutTurn` and `applyTurn`
   * need to apply it again with only the beats the player saw (Milestone 5 task 8c).
   */
  written: TurnWritten
}

/** The scene writer's repeats of recently used slang and gestures are sent back from this many (Q10; *tune*). */
export const SCENE_REPEAT_REWRITE = 3

export interface TurnOptions extends ResolveOptions {
  /** The turn's id; by default the scene's id and the turn's number. The app passes one unique across sessions. */
  turnId?: string
  /** The log session recording this turn, kept on the turn so flags made after a reload can name it. */
  log?: string
  /** The clock, in milliseconds; injected so tests can fix timings. */
  now?: () => number
  /** Lore budgets the player set in Settings, over the pack's; left out, the pack's apply (milestone 3, task 10). */
  loreBudgets?: LoreBudgetOverrides
}

/**
 * The code checks on the writer's reply, as a turn runs them before deciding on a rewrite. Shared with the log tools'
 * writer replay (Milestone 5 task 8), so a replayed draft is judged exactly as a played one.
 */
export function writerChecks(content: Pack, state: GameState, plan: TurnPlan, input: string): (reply: ParsedReply) => Problem[] {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const speakers = sceneSpeakers(content, state)
  const recent = recentlyUsed(content, scene, RECENT_USE_TURNS, scene.turns.length)
  // Anyone present may speak, length is in words, repeats are sent back from the third (Q10), and someone saying what
  // only another knows is a problem (redesign §6.4). The recitation check (a fact said in the brief's own words, writing
  // issue 2) was removed in the Milestone 6.5 revision (user, 2026-12-11): with the revised style guide its rewrites only
  // reworded natural answers, and sometimes lost what they meant (revision record, 1C).
  return (reply) => [
    ...checkReply(reply, plan, speakers, input, content.phrases, { alsoSpeaking: presentCast(scene) }),
    ...repeatProblems(content, reply, recent, SCENE_REPEAT_REWRITE),
    ...loreProblems(content, state, reply),
    ...ownedProblems(content, state, reply),
    ...deflectionProblems(content, state, plan, input, reply)
  ]
}

/**
 * What the player sees of a rewrite (director writer §8): the beats the problems still in it leave standing, with speech
 * taken out of narration. Shared with the writer replay, so its comparison shows what play would have shown.
 */
export function settleRewrite(rewrite: ParsedReply, remaining: Problem[]): { parsed: ParsedReply; kept: number[] } {
  let parsed = rewrite
  let kept = remaining.length > 0 ? salvaged(parsed.beats.length, remaining) : parsed.beats.map((_, i) => i)
  const spoken = new Set(remaining.filter((p) => p.kind === 'speech-in-narration').map((p) => p.beat! - 1))
  if (spoken.size > 0) {
    parsed = { ...parsed, beats: parsed.beats.map((b, i) => (spoken.has(i) ? { ...b, text: withoutSpeech(b.text) } : b)) }
    kept = kept.filter((i) => /\p{L}/u.test(parsed.beats[i]!.text))
  }
  return { parsed, kept }
}

/**
 * One player turn (director writer §3): director → game resolves mechanics → streamed writer → code checks →
 * one targeted rewrite if a check fails. At most three calls; anything still wrong after the rewrite is salvaged by
 * code rather than costing a fourth. A failed call throws a `TracedError` carrying the calls made so far.
 */
export async function runTurn(
  content: Pack,
  state: GameState,
  input: string,
  llm: TurnLlm,
  emit: (event: TurnEvent) => void = () => {},
  options: TurnOptions = {}
): Promise<TurnOutcome> {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  if (scene.ended) throw new Error('The scene has ended')
  // Someone the player names knows their name is known to them, from this turn's prompts on (m6-set-4).
  state = nameFrom(content, state, [input])
  const now = options.now ?? Date.now
  const started = now()
  const turnId = options.turnId ?? `${scene.id}-${scene.turns.length + 1}`
  const calls: CallTrace[] = []
  const call = (role: CallTrace['role'], prompt: Prompt, run: Parameters<typeof traced>[4]) =>
    traced(calls, { id: `${turnId}:${role}`, role, turnId, sceneId: scene.id }, prompt, now, run)

  try {
    // Call 1: the director. What it is given is timed apart from the calls, on the clock the task 0 baseline used.
    const gatherStarted = performance.now()
    const lore = turnLore(content, state, input, options.loreBudgets)
    const briefs = buildBriefs(content, state, input, lore)
    // The scene plan is read through its view (Milestone 5 task 3): everything after the director reads that plan shape.
    const gathered = gatherScene(content, state, input, lore, briefs)
    const gatherMs = performance.now() - gatherStarted
    const directorPrompt = buildSceneDirectorPrompt(content, state, input, lore, briefs, gathered)
    const raw = parseScenePlan(await call('director', directorPrompt, () => llm.direct(directorPrompt)))
    const checked = raw
      ? validateScenePlan(content, state, raw, gathered, input)
      : { plan: sceneFallback(content, state, gathered), corrections: [] }
    const directed = !!raw
    const validated: { plan: TurnPlan; corrections: string[] } = { plan: sceneView(checked.plan), corrections: checked.corrections }
    const resolved = resolvePlan(content, state, validated.plan, options)
    const dice = resolved.dice
    const settled = settlePlan(content, state, resolved.plan, input)
    const plan: TurnPlan = settled
    emit({
      type: 'planned',
      speakers: plan.speakers.map((s) => s.id),
      checks: plan.checks.flatMap((c) => (c.line ? [c.line] : [])),
      corrections: validated.corrections,
      fallback: !directed
    })

    // Call 2: the writer, streamed.
    const speakers = sceneSpeakers(content, state)
    const writerPrompt = buildSceneWriterPrompt(content, state, plan, input)
    const stream = (role: 'writer' | 'rewrite', prompt: Prompt) =>
      call(role, prompt, (hooks) =>
        llm.write(
          prompt,
          (text) => {
            hooks.first()
            emit({ type: 'delta', text })
          },
          () => {
            hooks.restart()
            emit({ type: 'restart', reason: 'fallback-profile' })
          }
        )
      )
    const draft = await stream('writer', writerPrompt)
    let parsed: ParsedReply = parseReply(draft, speakers)
    const check = writerChecks(content, state, plan, input)
    const problems = check(parsed)
    let remaining: Problem[] = []
    let kept = parsed.beats.map((_, i) => i)

    // Call 3, only if a check failed: one rewrite told exactly what to fix.
    if (problems.length > 0) {
      emit({ type: 'restart', reason: 'rewrite', problems: problems.map((p) => p.fix) })
      const rewrite = await stream(
        'rewrite',
        buildRewritePrompt(
          writerPrompt,
          draft,
          problems.map((p) => p.fix)
        )
      )
      const rewritten = parseReply(rewrite, speakers)
      remaining = check(rewritten)
      ;({ parsed, kept } = settleRewrite(rewritten, remaining))
    }
    const accepted = acceptTags(
      content,
      plan,
      parsed.tags,
      parsed.beats,
      kept.map((i) => parsed.beats[i]!)
    )
    const departures = showDepartures(
      content,
      plan,
      kept.map((i) => parsed.beats[i]!)
    )
    const beats = departures.beats

    const written: TurnWritten = {
      id: turnId,
      ...(options.log && { log: options.log }),
      input,
      plan,
      beats,
      tags: accepted.tags,
      dice,
      memories: briefs.details.filter((d) => d.kind === 'memory').map((d) => d.id),
      secrets: activeSecrets(lore.secrets),
      topics: lore.layers.triggered.entries.map((e) => e.id),
      live: liveRecords(plan)
    }
    const next = applyTurn(content, state, written)
    const rewritten = problems.length > 0
    const salvage = rewritten && remaining.length > 0
    const dropped = salvage ? droppedBeats(remaining).filter((n) => n <= parsed.beats.length) : []
    const beatTraces: BeatTrace[] = kept.map((i, n) => ({
      index: n + 1,
      beat: parsed.beats[i]!,
      source: rewritten ? 'rewrite' : 'draft',
      line: parsed.lines[i]!,
      salvaged: salvage,
      plan: planItems(plan, parsed.beats[i]!)
    }))
    for (const { id, beat } of departures.added)
      beatTraces.push({ index: beatTraces.length + 1, beat, source: 'game', line: 0, salvaged: false, plan: [`leaves:${id}`] })
    const directorCall = calls.find((c) => c.role === 'director')!
    const usage = calls.flatMap((c) => (c.meta?.usage ? [c.meta.usage] : []))
    const trace: TurnTrace = {
      turnId,
      sceneId: scene.id,
      turn: scene.turns.length + 1,
      at: new Date(started).toISOString(),
      input,
      cast: { before: castSnapshot(state), after: castSnapshot(next) },
      director: {
        callId: directorCall.id,
        read: !directed ? 'unreadable' : directorCall.meta?.jsonRetried ? 'json-retried' : 'json',
        plan,
        corrections: validated.corrections,
        pipeline: PIPELINE
      },
      dice: { before: state.dice, after: dice },
      checks: checkTraces(plan),
      lore: loreTrace(lore),
      brief: briefs.trace,
      outcomes: outcomeLines(gathered.outcomes),
      knowledge: { ...knowledgeTrace(state, gathered), gatherMs },
      // Always set, even empty, so a log without it is known to be older than milestone 4d.
      shown: shownTraces(content, state, plan),
      writer: { callId: `${turnId}:writer`, ...(parsed.reshaped.length > 0 && { reshaped: parsed.reshaped }) },
      findings: problems,
      ...(rewritten && {
        rewrite: {
          callId: `${turnId}:rewrite`,
          remaining,
          ...(salvage && { salvage: { dropped, cut: parsed.beats.length - kept.length - dropped.length } })
        }
      }),
      beats: beatTraces,
      usage: usageOf(content, beats),
      tags: { parsed: parsed.tags, dropped: [...parsed.droppedTags, ...accepted.rejected] },
      cost: {
        calls: calls.length,
        ms: now() - started,
        ...(usage.length > 0 && {
          tokens: { input: usage.reduce((n, u) => n + (u.input ?? 0), 0), output: usage.reduce((n, u) => n + (u.output ?? 0), 0) }
        })
      },
      calls,
      world: {
        clock: { before: clockOf(state), after: clockOf(next) },
        minutes: next.time - state.time,
        place: { before: scene.locationId, after: next.scene!.locationId },
        arrived: justArrived(next),
        soon: endingSoon(content, state).map((e) => e.id),
        over: dueToLeave(content, state),
        ...(next.scene!.endedBy && { endedBy: next.scene!.endedBy })
      }
    }
    return {
      state: next,
      beats,
      plan,
      calls: calls.length,
      corrections: validated.corrections,
      problems,
      remaining,
      fallback: !directed,
      trace,
      written
    }
  } catch (error) {
    if (error instanceof TracedError) throw error
    throw new TracedError((error as Error).message, calls)
  }
}

/** What the turn's knowledge lists offered and what their caps left out, for the logs (Milestone 6.6 task 8). */
function knowledgeTrace(state: GameState, gathered: Gathered): KnowledgeTurnTrace {
  return {
    pools: Object.fromEntries(
      Object.entries(gathered.pools).map(([id, pool]) => [
        id,
        {
          offered: pool.map((f) => f.id),
          bySource: gathered.considered?.pools[id]?.bySource ?? {},
          over: gathered.considered?.pools[id]?.over ?? 0
        }
      ])
    ),
    outcomesOver: gathered.considered?.outcomesOver ?? 0,
    restricted: state
      .scene!.evidence.passages.filter((p) => p.provisional || p.audience.length < p.present.length)
      .map((p) => ({ passage: p.id, audience: p.provisional ? [] : p.audience }))
  }
}
