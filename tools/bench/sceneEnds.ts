import { refusalKind, type AuditCoverage, type SceneEndTrace } from '@engine/relationships'
import type { CallTrace } from '@engine/core'

/** A scene end as the measures read it: its calls need only their ids and roles, so a play log's records will do. */
export type MeasuredEnd = Omit<SceneEndTrace, 'calls'> & { calls: Pick<CallTrace, 'id' | 'role'>[] }

/**
 * The scene-end measures (scene end calls, Measures; Milestone 6 task 11), over a bench run or play sessions: the wait
 * before the summary screen; how often and how long "Settling…" showed (from play: the bench never waits on a screen);
 * the memory re-run rate; how often a witness's memories and meter changes disagree (the check on the one wave);
 * witnesses per scene; and the share of witnesses who would count as quiet under Milestone 7's rule (counted only).
 */
export interface SceneEndStats {
  scenes: number
  witnesses: number
  perScene: number
  quietShare: number
  rerunRate: number
  disagreeRate: number
  waitMs?: { mean: number; max: number }
  settling?: { shown: number; meanMs: number; maxMs: number }
  endedBy: Record<string, number>
  /** Calls per scene end, by role (Milestone 7 weighs these against quiet witnesses). */
  calls: Record<string, number>
  /** The game state's size after a close, over the ends that measured it. */
  saveBytes?: { mean: number; max: number }
  knowledge?: KnowledgeStats
}

/**
 * The knowledge audit over the scene ends that ran one (Milestone 6.6 task 8): how often it failed or needed its
 * correction attempt, marks confirmed against those the bookkeeper proposed and those it found, what it admitted by how
 * it came up, what was settled and revised, what code refused (and how much of that was the per-scene limit), accounts
 * made, and the pool's size after each close.
 */
export interface KnowledgeStats {
  audits: number
  failed: number
  corrected: number
  coverage: AuditCoverage[]
  proposed: number
  confirmed: number
  found: number
  admitted: Record<string, number>
  /** Entries and versions added to the pool, by kind (admissions, splits' pieces, revisions, settled rumors). */
  added: Record<string, number>
  history: number
  settled: { director: number; passing: number }
  /** Answers proved on screen and taught (task 9a), and the director's decisions nothing on screen showed. */
  proved: number
  unproved: number
  splits: number
  changes: number
  /** Refusals by `refusalKind`: `limit` is the cap overflow, `unauthorized` a gain nobody could have had. */
  refused: Record<string, number>
  deferred: number
  /** Entries put to the audit, and those its cap left out; relevant entries a first reply's new entries skipped. */
  candidates: { shown: number; over: number }
  missing: number
  learned: number
  expired: number
  pool: { first: number; last: number; max: number; accounts: number }
}

function knowledgeStats(ends: MeasuredEnd[]): KnowledgeStats | undefined {
  const audited = ends.filter((e) => e.knowledge)
  if (audited.length === 0) return undefined
  const ks = audited.map((e) => e.knowledge!)
  const sum = (f: (k: (typeof ks)[number]) => number) => ks.reduce((n, k) => n + f(k), 0)
  const tally = (xs: string[]) => xs.reduce<Record<string, number>>((t, x) => ({ ...t, [x]: (t[x] ?? 0) + 1 }), {})
  const sizes = ks.flatMap((k) => (k.pool ? [k.pool.size] : []))
  return {
    audits: audited.length,
    coverage: ks.flatMap((k) => k.coverage ?? []),
    failed: ks.filter((k) => k.outcome.failed).length,
    corrected: audited.filter((e) => e.calls.some((c) => c.role === 'knowledge' && c.id.endsWith(':2'))).length,
    proposed: sum((k) => k.outcome.marks.filter((m) => m.from === 'proposed').length + k.unconfirmed.length),
    confirmed: sum((k) => k.outcome.marks.filter((m) => m.from === 'proposed').length),
    found: sum((k) => k.outcome.marks.filter((m) => m.from === 'missed').length),
    admitted: tally(ks.flatMap((k) => (k.outcome.admissions ?? []).map((a) => a.how))),
    added: tally(ks.flatMap((k) => (k.pool?.added ?? []).map((a) => a.kind))),
    history: sum((k) => (k.outcome.history ?? []).length),
    settled: { director: sum((k) => k.director?.length ?? 0), passing: sum((k) => k.outcome.settled.length) },
    proved: sum((k) => (k.outcome.proofs ?? []).length + k.outcome.settled.filter((s) => s.answer).length),
    unproved: sum((k) => Math.max(0, (k.director?.length ?? 0) - (k.outcome.proofs ?? []).filter((x) => x.ref).length)),
    splits: sum((k) => (k.outcome.splits ?? []).length),
    changes: sum((k) => (k.outcome.changes ?? []).length),
    refused: tally(ks.flatMap((k) => k.refused.map(refusalKind))),
    deferred: sum((k) => (k.outcome.deferred ?? []).length),
    candidates: { shown: sum((k) => k.candidates?.shown.length ?? 0), over: sum((k) => k.candidates?.over ?? 0) },
    missing: sum((k) => k.missing?.length ?? 0),
    learned: sum((k) => k.pool?.learned ?? 0),
    expired: sum((k) => k.pool?.expired.length ?? 0),
    pool: {
      first: sizes[0]?.entries ?? 0,
      last: sizes.at(-1)?.entries ?? 0,
      max: Math.max(0, ...sizes.map((s) => s.entries)),
      accounts: sizes.at(-1)?.accounts ?? 0
    }
  }
}

/**
 * Disagreement past this share of witnesses suggests #4's fallback, one merged call per witness *(tune)*; the report
 * says so, and nothing changes by itself.
 */
export const DISAGREE_THRESHOLD = 0.2

const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)

export function sceneEndStats(ends: MeasuredEnd[], settlingMs: number[] = []): SceneEndStats {
  const measured = ends.filter((e) => e.measures)
  const witnesses = measured.reduce((n, e) => n + e.measures!.witnesses.length, 0)
  const quiet = measured.reduce((n, e) => n + e.measures!.quiet.length, 0)
  const disagree = measured.reduce((n, e) => n + new Set(e.measures!.disagree.map((d) => d.id)).size, 0)
  const timed = ends.filter((e) => e.timing)
  const reruns = timed.reduce((n, e) => n + e.timing!.reruns.length, 0)
  const timedWitnesses = timed.reduce((n, e) => n + (e.measures?.witnesses.length ?? e.witnesses.length), 0)
  const waits = timed.map((e) => e.timing!.waitedMs)
  const endedBy: Record<string, number> = {}
  for (const e of ends) endedBy[e.endedBy ?? 'unrecorded'] = (endedBy[e.endedBy ?? 'unrecorded'] ?? 0) + 1
  return {
    scenes: ends.length,
    witnesses,
    perScene: measured.length === 0 ? 0 : witnesses / measured.length,
    quietShare: witnesses === 0 ? 0 : quiet / witnesses,
    rerunRate: timedWitnesses === 0 ? 0 : reruns / timedWitnesses,
    disagreeRate: witnesses === 0 ? 0 : disagree / witnesses,
    ...(waits.length > 0 && { waitMs: { mean: mean(waits), max: Math.max(...waits) } }),
    ...(settlingMs.length > 0 && { settling: { shown: settlingMs.length, meanMs: mean(settlingMs), maxMs: Math.max(...settlingMs) } }),
    endedBy,
    calls: perRole(ends),
    ...((sizes) => (sizes.length > 0 ? { saveBytes: { mean: mean(sizes), max: Math.max(...sizes) } } : {}))(
      measured.flatMap((e) => (e.measures!.saveBytes === undefined ? [] : [e.measures!.saveBytes]))
    ),
    ...((k) => (k ? { knowledge: k } : {}))(knowledgeStats(ends))
  }
}

/** Mean calls per scene end, by role. */
function perRole(ends: MeasuredEnd[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const c of ends.flatMap((e) => e.calls)) counts[c.role] = (counts[c.role] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).map(([r, n]) => [r, n / ends.length]))
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`

export function renderSceneEnds(s: SceneEndStats): string {
  if (s.scenes === 0) return 'No scene ends.'
  return [
    '| measure | value |',
    '|---|---|',
    `| scene ends | ${s.scenes} (${Object.entries(s.endedBy)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}) |`,
    `| witnesses per scene | ${s.perScene.toFixed(1)} |`,
    `| would be quiet (Milestone 7 rule, counted only) | ${pct(s.quietShare)} |`,
    `| memory re-run rate | ${pct(s.rerunRate)} |`,
    `| memories and meters disagree (moves past the smallest step) | ${pct(s.disagreeRate)}${s.disagreeRate > DISAGREE_THRESHOLD ? ` (over ${pct(DISAGREE_THRESHOLD)}: the merged-call fallback applies)` : ''} |`,
    ...(s.waitMs ? [`| wait before the summary | mean ${sec(s.waitMs.mean)}, longest ${sec(s.waitMs.max)} |`] : []),
    s.settling
      ? `| "Settling…" shown | ${s.settling.shown} times, mean ${sec(s.settling.meanMs)}, longest ${sec(s.settling.maxMs)} |`
      : '| "Settling…" shown | never (or not measured: the bench never waits on a screen) |',
    `| calls per scene end | ${
      Object.entries(s.calls)
        .map(([r, n]) => `${r} ${n.toFixed(1)}`)
        .join(', ') || 'none'
    } |`,
    ...(s.saveBytes ? [`| game state after a close | mean ${Math.round(s.saveBytes.mean)} bytes, largest ${s.saveBytes.max} |`] : []),
    ...(s.knowledge ? knowledgeRows(s.knowledge) : ['| knowledge audit | never ran |'])
  ].join('\n')
}

const tallied = (t: Record<string, number>) =>
  Object.entries(t)
    .map(([k, n]) => `${k} ${n}`)
    .join(', ') || 'none'

/** Keep old sessions out of the denominator when they predate per-decision logging. */
export function coverageRows(items: AuditCoverage[]): string[] {
  if (!items.length) return []
  const count = (test: (c: AuditCoverage) => boolean) => items.filter(test).length
  const by = (key: 'first' | 'world' | 'retry' | 'correction') => {
    const counts = new Map<string, number>()
    for (const item of items) {
      const label = item[key]
      if (label) counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    return [...counts].map(([label, n]) => label + ' ' + n).join(', ') || 'none'
  }
  const rows = [
    `| audits with decision coverage | ${items.length} |`,
    `| first replies / correction replies | ${by('first')} / ${by('retry')} |`,
    ...(items.some((c) => c.world) ? [`| world replies | ${by('world')} |`] : []),
    `| correction reasons | ${by('correction')} |`,
    `| output problems including mixed causes | ${count((c) => c.correction === 'output' || c.correction === 'both')} of ${items.length} |`,
    `| scenes with unresolved decisions | ${count((c) => c.remaining.length > 0)} of ${items.length} |`
  ]
  for (const [label, prefix] of [
    ['marks', 'm'],
    ['linked entries', 'linked:'],
    ['proof', 's'],
    ['history', 'h']
  ] as const) {
    const n = (key: 'required' | 'omitted' | 'open' | 'remaining') =>
      items.reduce((sum, c) => sum + c[key].filter((id) => id.startsWith(prefix)).length, 0)
    const required = n('required')
    const open = n('open')
    const omitted = n('omitted')
    const remaining = n('remaining')
    if (required)
      rows.push(
        `| mandatory ${label} | ${required} required, ${omitted} omitted, ${open - omitted} submitted but unresolved, ${open - remaining} recovered, ${remaining} still open |`
      )
  }
  return rows
}

function knowledgeRows(k: KnowledgeStats): string[] {
  const per = (n: number) => (n / k.audits).toFixed(1)
  return [
    `| knowledge audits | ${k.audits}: failed ${k.failed}, needed the correction ${k.corrected} |`,
    ...coverageRows(k.coverage),
    `| heard marks | ${k.confirmed} of ${k.proposed} proposed confirmed, ${k.found} found missed |`,
    `| admitted a scene | ${per(Object.values(k.admitted).reduce((a, b) => a + b, 0))} (${tallied(k.admitted)}) |`,
    `| added to the pool | ${tallied(k.added)} |`,
    `| shared history kept a scene | ${per(k.history)} |`,
    `| rumors settled by the director / in passing | ${k.settled.director} / ${k.settled.passing} |`,
    `| proofs accepted / listed decisions without accepted proof | ${k.proved} / ${k.unproved} |`,
    `| secrets split / facts revised | ${k.splits} / ${k.changes} |`,
    `| put to the audit a scene | ${per(k.candidates.shown)} entries; ${k.candidates.over} left out by the cap in all |`,
    `| comparisons missing from a first reply | ${k.missing} |`,
    `| refused | ${tallied(k.refused)}; held back ${k.deferred} |`,
    `| accounts made a scene | ${per(k.learned)} |`,
    `| expired | ${k.expired} |`,
    `| pool in force after a close | first ${k.pool.first}, last ${k.pool.last}, largest ${k.pool.max}; ${k.pool.accounts} accounts at the last |`
  ]
}
