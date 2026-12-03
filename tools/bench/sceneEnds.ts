import type { SceneEndTrace } from '@engine/relationships'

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
}

/**
 * Disagreement past this share of witnesses suggests #4's fallback, one merged call per witness *(tune)*; the report
 * says so, and nothing changes by itself.
 */
export const DISAGREE_THRESHOLD = 0.2

const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)

export function sceneEndStats(ends: SceneEndTrace[], settlingMs: number[] = []): SceneEndStats {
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
    endedBy
  }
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
      : '| "Settling…" shown | never (or not measured: the bench never waits on a screen) |'
  ].join('\n')
}
