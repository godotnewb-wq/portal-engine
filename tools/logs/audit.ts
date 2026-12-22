import type { Pack } from '@engine/pack'
import { replyText, type Prompt } from '@engine/core'
import {
  applyAudit,
  auditCallId,
  auditCoverage,
  auditWorldId,
  combineAuditReads,
  type AuditCoverage,
  auditKnowledge,
  poolChange,
  readAudit,
  refusalKind,
  type AuditOutcome,
  type PoolChange,
  type Summarize
} from '@engine/relationships'
import { closeKnowledge, type GameState } from '@engine/state'
import { promptOf, type SessionLog } from '@platform/logs'
import { scenarioContent, scenarioState } from '../bench/scenario'
import { coverageRows } from '../bench/sceneEnds'
import { endedScenes } from './remember'
import { toSceneEnd } from './scenario'

/**
 * Audit replay (Milestone 6.6 task 8): a logged scene's end rebuilt from its logs, and its knowledge audit sent again on
 * the current prompt (or, with `asLogged`, on the logged one), so a change to the audit is read on the same scene several
 * times. Each sample is applied as the close would apply it, against the pool as it stood, and nothing is kept: what
 * it would teach, add and refuse is reported beside what play concluded.
 *
 * A session's scenes are replayed in order, and the pool each one starts from is the previous scenes' logged audits
 * applied in turn, as play applied them, so a later scene sees what earlier ones admitted. The pool starts from the
 * pack and what the rebuilt scenario carries: anything learned before the session's first logged scene end is not there.
 */

export interface AuditSample {
  coverage?: AuditCoverage
  outcome?: AuditOutcome
  ms: number
  /** Calls made: 2 when the correction attempt ran. */
  calls: number
  refused: string[]
  change?: PoolChange
  error?: string
}

export interface AuditReplay {
  session: string
  sceneId: string
  asLogged?: boolean
  /** What play concluded and refused, from the logged scene end; absent when the scene ended before the audit existed. */
  played?: { outcome: AuditOutcome; refused: string[] }
  samples: AuditSample[]
}

/** The logged audit of a scene's end, if it ran. */
function loggedAudit(log: SessionLog, sceneId: string) {
  const end = log.scenes.find((s) => s.type === 'end' && s.sceneId === sceneId)
  return end?.type === 'end' ? end.knowledge : undefined
}

/** The scene's end as play reached it, its scene named as play named it, on the pool `knowledge`. */
function sceneAtEnd(content: Pack, log: SessionLog, sceneId: string, knowledge?: GameState['knowledge']) {
  const scenario = toSceneEnd(log, sceneId)
  const played = scenarioContent(content, scenario)
  const state = scenarioState(played, scenario)
  // The rebuilt scene is named for its scenario; the audit's passages, call ids and once-only keys use play's name.
  return { played, state: { ...state, scene: { ...state.scene!, id: sceneId }, ...(knowledge && { knowledge }) } }
}

/** Revalidate exactly the responses in a log. A current requirement may not have appeared in an older prompt.
 * Never generate a replacement response, or carry simulated changes forward into the next recorded scene. */
export function recordedCoverage(content: Pack, log: SessionLog) {
  let running: GameState['knowledge'] | undefined
  return endedScenes(log).map((sceneId) => {
    const { played, state } = sceneAtEnd(content, log, sceneId, running)
    const logged = loggedAudit(log, sceneId)
    running = logged
      ? closeKnowledge(played, { ...state, knowledge: applyAudit(played, state, logged.outcome).knowledge }).knowledge
      : state.knowledge
    const first = log.calls.get(auditCallId(sceneId))
    const retry = log.calls.get(auditCallId(sceneId, 2))
    const row = { session: log.session.id, sceneId }
    if (!first) return { ...row, coverage: undefined }
    const failed = { form: 'failed' as const, problems: ['recorded call failed'], missing: [], uncovered: [] }
    const world = log.calls.get(auditWorldId(sceneId))
    const heard = first.error ? failed : readAudit(played, state, first.reply, [], undefined, world ? 'hearing' : 'both')
    const a = world ? combineAuditReads(heard, world.error ? failed : readAudit(played, state, world.reply, [], heard, 'world')) : heard
    const b = !retry ? undefined : retry.error ? failed : readAudit(played, state, retry.reply, a.missing, a)
    return { ...row, coverage: auditCoverage(played, state, a, b) }
  })
}

export function renderRecordedCoverage(rows: ReturnType<typeof recordedCoverage>): string {
  const items = rows.flatMap((r) => (r.coverage ? [r.coverage] : []))
  const ids = (values: string[]) => values.join(', ') || '—'
  return [
    '# Recorded knowledge decisions',
    '',
    'Offline check of logged replies against current requirements. Older prompts may have asked for fewer decisions. Correction reasons reflect current validation. Only actual recorded retries count as replies.',
    '',
    '| Measure | Value |',
    '|---|---|',
    `| ended scenes / missing first call | ${rows.length} / ${rows.length - items.length} |`,
    ...coverageRows(items),
    '',
    '| Session | Scene | First | World | Correction needed | Recorded retry | Required | Omitted | Initially open | Still open |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      ({ session, sceneId, coverage: c }) =>
        `| ${session} | ${sceneId} | ${c ? [c.first, c.world ?? '—', c.correction ?? '—', c.retry ?? '—', ids(c.required), ids(c.omitted), ids(c.open), ids(c.remaining)].join(' | ') : 'missing | — | — | — | — | — | — | —'} |`
    ),
    ''
  ].join('\n')
}

/** One audit on `state`, as the close would apply it. */
async function sample(content: Pack, state: GameState, call: Summarize, logged?: Prompt, world?: Prompt): Promise<AuditSample> {
  const started = Date.now()
  try {
    let outcome: AuditOutcome | undefined
    let coverage: AuditCoverage | undefined
    let calls = 1
    if (logged) {
      // The logged prompt names its marks and history as play numbered them: read it on the same scene, no correction.
      const heard = readAudit(content, state, replyText(await call(logged, 'knowledge')), [], undefined, world ? 'hearing' : 'both')
      if (world) calls++
      const read = world
        ? combineAuditReads(heard, readAudit(content, state, replyText(await call(world, 'knowledge')), [], heard, 'world'))
        : heard
      outcome = read.outcome ? { ...read.outcome, problems: read.problems } : undefined
      if (!outcome) return { ms: Date.now() - started, calls, refused: [], error: read.problems.join('; ') }
    } else {
      const trace = await auditKnowledge(content, state, call)
      outcome = trace.outcome
      coverage = trace.coverage
      calls = trace.calls.length
    }
    const applied = applyAudit(content, state, outcome)
    const after = closeKnowledge(content, { ...state, knowledge: applied.knowledge }).knowledge
    return {
      outcome,
      ...(coverage && { coverage }),
      ms: Date.now() - started,
      calls,
      refused: applied.refused,
      change: poolChange(content, state.knowledge, after)
    }
  } catch (error) {
    return { ms: Date.now() - started, calls: 1, refused: [], error: (error as Error).message }
  }
}

/** Replays the audit of each ended scene of a session, in order, `samples` times each. */
export async function replayAudits(
  content: Pack,
  log: SessionLog,
  call: Summarize,
  samples: number,
  asLogged = false
): Promise<AuditReplay[]> {
  const out: AuditReplay[] = []
  let running: GameState['knowledge'] | undefined
  for (const sceneId of endedScenes(log)) {
    const { played, state } = sceneAtEnd(content, log, sceneId, running)
    const logged = loggedAudit(log, sceneId)
    const call1 = log.calls.get(auditCallId(sceneId, 1))
    // A scene that ended before the audit existed has nothing to replay as logged; on the current prompt it still runs.
    if (!asLogged || call1) {
      const prompt = asLogged && call1 ? promptOf(log, call1) : undefined
      const world = asLogged && log.calls.get(auditWorldId(sceneId))
      out.push({
        session: log.session.id,
        sceneId,
        ...(asLogged && { asLogged }),
        ...(logged && { played: { outcome: logged.outcome, refused: logged.refused } }),
        samples: await Promise.all(
          Array.from({ length: samples }, () => sample(played, state, call, prompt, world ? promptOf(log, world) : undefined))
        )
      })
    }
    // The next scene starts from this one's pool as play left it.
    if (logged) running = closeKnowledge(played, { ...state, knowledge: applyAudit(played, state, logged.outcome).knowledge }).knowledge
    else running = state.knowledge
  }
  return out
}

const markLine = (m: AuditOutcome['marks'][number]) =>
  `- \`${m.entry}\` at ${[...(m.requires ?? []), m.passage].join(' + ')}, ${m.degree}${m.from === 'missed' ? ' (missed)' : ''}${m.words ? `: “${m.words}”` : ''}`

/** An outcome as lines: what it confirmed, settled, admitted, split and revised. */
function outcomeLines(o: AuditOutcome, refused: string[]): string[] {
  if (o.failed) return [`Failed: ${o.failed}`, '']
  const lines = [
    ...o.marks.map(markLine),
    ...o.settled.map(
      (s) => `- settled \`${s.entry}\` ${s.result === 'confirmed' ? 'true' : 'false'} at ${s.passage}${s.answer ? `: ${s.answer}` : ''}`
    ),
    ...(o.proofs ?? []).map(
      (x) => `- proof of \`${x.ref ?? x.entry}\` (${x.result === 'confirmed' ? 'true' : 'false'}) at ${x.passages.join(', ')}: ${x.answer}`
    ),
    ...(o.admissions ?? []).map((a) => `- new (${a.how}) at ${a.passage}: ${a.text}`),
    ...(o.history ?? []).map((h) => `- history at ${h.passage} (${[h.by, ...h.participants].join(', ')}): ${h.event}`),
    ...(o.splits ?? []).map((x) => `- split \`${x.entry}\` at ${x.passage}: out “${x.part}”, kept “${x.rest}”`),
    ...(o.changes ?? []).map((x) => `- revised \`${x.entry}\` at ${x.passage}: ${x.text}`),
    ...(o.deferred ?? []).map((d) => `- held back: ${d}`),
    ...refused.map((r) => `- refused (${refusalKind(r)}): ${r}`),
    ...o.problems.map((p) => `- reply problem: ${p}`)
  ]
  return [...(lines.length > 0 ? lines : ['- (nothing)']), '']
}

export function renderAuditReplays(replays: AuditReplay[], header: { label?: string; model: string }): string {
  const out = [
    `# Audit replay${header.label ? `: ${header.label}` : ''}`,
    '',
    `Knowledge audit calls: ${header.model}. Each sample is the scene's audit sent again${replays.some((r) => r.asLogged) ? ' with the logged prompt (no correction attempt)' : ' on the current prompt'}, applied as the close would apply it to the pool as play left it before the scene; nothing is kept.`,
    ''
  ]
  const measured = replays.flatMap((r) => r.samples.flatMap((s) => (s.coverage ? [s.coverage] : [])))
  if (measured.length) out.push('| Measure | Value |', '|---|---|', ...coverageRows(measured), '')
  for (const r of replays) {
    out.push(`## ${r.session}, ${r.sceneId}`, '', '### As played', '')
    out.push(...(r.played ? outcomeLines(r.played.outcome, r.played.refused) : ['No audit was logged for this scene.', '']))
    r.samples.forEach((s, k) => {
      out.push(`### Sample ${k + 1} (${(s.ms / 1000).toFixed(1)} s, ${s.calls} call${s.calls === 1 ? '' : 's'})`, '')
      if (s.error || !s.outcome) out.push(`The call failed: ${s.error ?? 'no reply'}`, '')
      else {
        out.push(...outcomeLines(s.outcome, s.refused))
        if (s.change)
          out.push(
            `Would make ${s.change.learned} account${s.change.learned === 1 ? '' : 's'}; add ${
              s.change.added.map((e) => `${e.id}@${e.version} (${e.kind})`).join(', ') || 'nothing'
            }${s.change.expired.length > 0 ? `; expire ${s.change.expired.join(', ')}` : ''}.`,
            ''
          )
      }
    })
  }
  return out.join('\n')
}
