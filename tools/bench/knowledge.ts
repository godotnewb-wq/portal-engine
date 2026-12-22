import type { TurnTrace } from '@engine/scene'
import type { Bookkeeping } from '@engine/state'

/**
 * The turn side of the knowledge measures (Milestone 6.6 task 8), over a bench run or play sessions: what each
 * person's list of facts to draw on held before its cap, by source, as task 0's baseline counted it (a person-turn
 * counts once even with an empty list); how often the cap cut a list and by how much; how often the director's
 * resolution left tied facts out; and how many passages only some of those present heard. Turns from logs older than
 * task 8 carry none of this and are left out.
 */
export interface TurnKnowledgeStats {
  turns: number
  personTurns: number
  /** Candidates by source, summed over person-turns. */
  candidates: Record<string, number>
  /** Entries offered to the director, summed over person-turns. */
  offered: number
  /** Person-turns whose list the cap cut, and the entries it left out. */
  cut: { lists: number; entries: number }
  /** Turns whose resolution the cap cut, and the facts it left out. */
  outcomesCut: { turns: number; facts: number }
  restricted: number
  /** Time to gather the director's material, over the turns that timed it. */
  gatherMs?: { mean: number; p95: number }
}

/**
 * `records`: the bookkeeper's records of the same turns, when there are any. The passages only some heard are counted
 * from them (its private passages), since that is where play records them; the turn's own trace keeps only what the
 * director was told before the bookkeeper ran (task 9b found it always empty in play).
 */
export function turnKnowledgeStats(turns: Pick<TurnTrace, 'knowledge'>[], records?: Pick<Bookkeeping, 'private'>[]): TurnKnowledgeStats {
  const traced = turns.flatMap((t) => (t.knowledge ? [t.knowledge] : []))
  const lists = traced.flatMap((k) => Object.values(k.pools))
  const candidates: Record<string, number> = {}
  for (const l of lists) for (const [source, n] of Object.entries(l.bySource)) candidates[source] = (candidates[source] ?? 0) + n
  return {
    turns: traced.length,
    personTurns: lists.length,
    candidates,
    offered: lists.reduce((n, l) => n + l.offered.length, 0),
    cut: { lists: lists.filter((l) => l.over > 0).length, entries: lists.reduce((n, l) => n + l.over, 0) },
    outcomesCut: { turns: traced.filter((k) => k.outcomesOver > 0).length, facts: traced.reduce((n, k) => n + k.outcomesOver, 0) },
    restricted: records
      ? records.reduce((n, r) => n + (r.private ?? []).length, 0)
      : // A passage stays restricted for the rest of the scene; count each once.
        new Set(traced.flatMap((k) => k.restricted.map((r) => r.passage))).size,
    ...((ms) =>
      ms.length > 0
        ? {
            gatherMs: {
              mean: ms.reduce((a, b) => a + b, 0) / ms.length,
              p95: ms[Math.min(ms.length - 1, Math.ceil(ms.length * 0.95) - 1)]!
            }
          }
        : {})(traced.flatMap((k) => (k.gatherMs === undefined ? [] : [k.gatherMs])).sort((a, b) => a - b))
  }
}

export function renderTurnKnowledge(s: TurnKnowledgeStats): string {
  if (s.turns === 0) return 'No turns with knowledge recorded (logs from before Milestone 6.6 task 8).'
  const per = (n: number) => (s.personTurns === 0 ? '0' : (n / s.personTurns).toFixed(1))
  return [
    '| measure | value |',
    '|---|---|',
    `| turns / person-turns | ${s.turns} / ${s.personTurns} |`,
    `| candidates a person-turn, by source | ${
      Object.entries(s.candidates)
        .map(([k, n]) => `${k} ${per(n)}`)
        .join(', ') || 'none'
    } |`,
    `| offered to the director a person-turn | ${per(s.offered)} |`,
    `| lists cut by the cap | ${s.cut.lists} of ${s.personTurns}, ${s.cut.entries} entries left out |`,
    `| resolutions cut by the cap | ${s.outcomesCut.turns} of ${s.turns} turns, ${s.outcomesCut.facts} facts left out |`,
    `| passages only some heard | ${s.restricted} |`,
    ...(s.gatherMs
      ? [`| gathering the director's material | mean ${s.gatherMs.mean.toFixed(1)} ms, 95th percentile ${s.gatherMs.p95.toFixed(1)} ms |`]
      : [])
  ].join('\n')
}
