import { readFileSync } from 'node:fs'
import { sessionsAt, packFor } from '../../tools/logs/load'
import { toScenario, toSceneEnd } from '../../tools/logs/scenario'
import { scenarioState, scenarioContent } from '../../tools/bench/scenario'
import { gatherScene, buildSceneDirectorPrompt } from '@engine/scene'
import { closeKnowledge, type GameState } from '@engine/state'
import * as R from '@engine/relationships'

// Offline comparison against the same 21 completed plays and the SAME prior
// judgments. A prior proposal is a retrieval probe, not evidence that it is true.
const logs = sessionsAt(['bench-output/2026-12-19T00-40-51-m66-9b']).filter((l) => !l.errors.length)
const pack = packFor(logs[0])
const replay: { name: string; ids: string[]; scenes: { outcome: R.AuditOutcome }[] }[] = readFileSync(
  'bench-output/m66-matched-9b5-final.jsonl',
  'utf8'
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
if (logs.length !== 21 || logs.flatMap((l) => l.turns).length !== 78) throw Error('Expected the 21 complete 9b sessions')
// First item is the speaker. Others are eligible entries to look for in that
// speaker's list. Deflection and suspicion are checked separately at close.
const targets: Record<string, Record<number, string[]>> = {
  deflection: { 1: ['oria-senn', 'sealed-job'], 4: ['brask', 'filter'] },
  'delayed-crossing': { 1: ['oria-senn', 'tide'], 3: ['vex', 'tide'], 4: ['vex', 'tide'] },
  disclosure: { 1: ['vex', 'sef-stop', 'sef-tip', 'sef-aftermath'], 3: ['oria-senn', 'network-trade'] },
  'private-cache': { 1: ['vex', 'gin'] },
  valves: { 1: ['brask', 'drain', 'sequence'] },
  whisper: { 3: ['oria-senn', 'job-pay'] }
}
const focus: Record<string, string[][]> = {
  deflection: [['sealed-job', 'filter', 'the-case']],
  'delayed-crossing': [['tide'], ['tide']],
  disclosure: [['sef-stop', 'sef-tip', 'sef-aftermath', 'network-trade', 'partner-sold-out']],
  'private-cache': [['gin'], ['gin']],
  valves: [['drain', 'sequence']],
  whisper: [['offer', 'job-pay']],
  'shared-history': [[], []]
}
const rows = [],
  as = [],
  lists: string[][] = [],
  outcomes = [],
  sizes = []
for (const l of logs) {
  let k: GameState['knowledge'] | undefined
  const prior = new Map<string, GameState['knowledge']>()
  const name = l.session.bench!.scenario.slice(10)
  for (const [i, end] of l.scenes.filter((x) => x.type === 'end').entries()) {
    if (!end.knowledge) throw Error('Missing audit in ' + l.session.id)
    const spec = toSceneEnd(l, end.sceneId),
      c = scenarioContent(pack, spec),
      s = scenarioState(c, spec)
    const state = { ...s, scene: { ...s.scene!, id: end.sceneId }, knowledge: k ?? s.knowledge }
    prior.set(end.sceneId, state.knowledge)
    k = closeKnowledge(c, { ...state, knowledge: R.applyAudit(c, state, end.knowledge.outcome).knowledge }).knowledge
    const passages = R.auditPassages(c, state),
      proposed = R.proposedMarks(c, state)
    const all = R.relevantEntries(c, state, passages, proposed),
      shown = R.auditCandidates(c, state, passages, proposed)
    const played = replay.find((x) => x.name === l.session.id)
    if (!played || played.ids[i] !== end.sceneId) throw Error('Unmatched scene ' + end.sceneId)
    const a = played.scenes[i]
    const more = new Set(a.outcome.problems.flatMap((x) => x.match(/compare it with (.*), added to the list/)?.[1].split(', ') ?? []))
    const needs = [...new Set([...focus[name][i], ...proposed.map((p) => p.entry), ...a.outcome.marks.map((m) => m.entry)])]
    const measure = (list: { id: string; text: string }[]) => {
      const ids = list.map((e) => e.id)
      return {
        ranks: needs.map((id) => [id, ids.indexOf(id) + 1]),
        more: [...more].filter((id) => ids.includes(id)).length,
        bytes: Buffer.byteLength(list.map((e) => e.text).join('\n'))
      }
    }
    const size = R.buildAuditPrompt(c, state, [], 'world')
    as.push({
      name,
      i,
      shown: shown.length,
      all: all.length,
      more: more.size,
      current: measure(shown),
      uncapped: measure(all),
      larger: measure(all.slice(0, 48)),
      bytes: Buffer.byteLength(size.system + size.user)
    })
  }
  for (const [i, t] of l.turns.entries()) {
    const spec = toScenario(l, i + 1),
      c = scenarioContent(pack, spec),
      s = scenarioState(c, spec),
      state = { ...s, knowledge: prior.get(t.sceneId)! }
    const full = { ...c, ruleset: { ...c.ruleset, scene: { ...c.ruleset.scene, factPool: 10000, outcomeFacts: 10000 } } }
    const g = gatherScene(full, state, t.input),
      normal = gatherScene(c, state, t.input),
      p = buildSceneDirectorPrompt(c, state, t.input)
    sizes.push(Buffer.byteLength(p.user + p.system))
    const [who, ...needs] = targets[name]?.[i + 1] ?? []
    if (who && !g.pools[who]) throw Error('Missing speaker ' + who)
    for (const [person, items] of Object.entries(g.pools)) {
      lists.push(items.map((f) => f.source))
      if (person === who)
        for (const id of needs)
          rows.push({
            name,
            i: i + 1,
            id,
            rank: items.findIndex((f) => f.id === 'knowledge.' + id + '.1') + 1,
            source: 'knowledge',
            told: state.scene!.told.includes('knowledge.' + id + '.1')
          })
    }
    const o = g.outcomes.map((x) => x.entry?.id)
    const need = name === 'delayed-crossing' ? 'tide' : name === 'valves' ? 'drain' : undefined
    outcomes.push({ name, i: i + 1, total: o.length, shown: normal.outcomes.length, need, rank: need ? o.indexOf(need) + 1 : undefined })
  }
}

console.log(
  JSON.stringify(
    {
      speakers: rows,
      offeredSources: lists.flatMap((l) => l.slice(0, pack.ruleset.scene.factPool)),
      cutSources: lists.flatMap((l) => l.slice(pack.ruleset.scene.factPool)),
      outcomes,
      audits: as,
      directorBytes: sizes
    },
    null,
    2
  )
)
