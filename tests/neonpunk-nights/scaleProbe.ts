import { type Prompt } from '@engine/core'
import { EntrySchema, type Entry } from '@engine/knowledge'
import {
  applyTurn,
  buildSceneDirectorPrompt,
  buildSceneWriterPrompt,
  buildBookkeeperPrompt,
  gatherScene,
  speakersKnow,
  parseReply
} from '@engine/scene'
import {
  buildAuditPrompt,
  buildMemoryPrompt,
  buildRelationshipPrompt,
  auditPassages,
  proposedMarks,
  auditCandidates,
  relevantEntries
} from '@engine/relationships'
import { BookkeepingSchema, SaveFileSchema, SAVE_VERSION } from '@engine/state'
import { barScene, content } from './support'
import { turnPlan } from '../scenePlan'

const bytes = (p: Prompt) => Buffer.byteLength(p.system + p.user)
const input = 'Brask, what stops the freight hoist during an amberout?'
const exception = 'During an amberout the freight hoist locks until power returns.'
const rare = 'study-lock'
function entry(id: string, text: string, keywords: string[], history: boolean, single: boolean): Entry {
  return EntrySchema.parse({
    id,
    version: 1,
    kind: 'fact',
    short: text,
    text,
    keywords,
    origin: 'study',
    ties: { people: history ? ['dunmar'] : ['vex'] },
    audience: { people: single ? ['brask'] : [] }
  })
}
// Each pair adds a closely tied candidate and unrelated history. The answer
// comes last. Compare a save's explicit accounts with a sole-owner catalog.
export function scaleProbe(pairs: number, single = false) {
  const s = barScene(91)
  const put = (e: Entry) => {
    s.knowledge.changes.push(e)
    if (!single)
      s.knowledge.accounts.push({
        entry: e.id,
        version: 1,
        person: 'brask',
        source: 'brask',
        basis: 'firsthand',
        degree: 'said',
        meaning: e.text
      })
  }
  for (let i = 0; i < pairs; i++) {
    put(entry('freight-' + i, 'Vex took freight docket ' + i + ' to the dispatch office.', ['freight'], false, single))
    put(entry('past-' + i, 'Dunmar served customer ' + i + ' at the counter.', [], true, single))
  }
  put(entry(rare, exception, ['freight', 'hoist', 'amberout'], false, single))
  const json = JSON.stringify({ version: SAVE_VERSION, pack: content.manifest, savedAt: 'study', state: s })
  const state = SaveFileSchema.parse(JSON.parse(json)).state
  const full = { ...content, ruleset: { ...content.ruleset, scene: { ...content.ruleset.scene, factPool: 100000, outcomeFacts: 100000 } } }
  const all = gatherScene(full, state, input)
  const started = performance.now()
  const g = gatherScene(content, state, input)
  const gatherMs = performance.now() - started
  const plan = turnPlan({
    focus: ['brask'],
    speakers: [{ id: 'brask', intent: 'explain the lock' }],
    pools: { brask: g.pools.brask.filter((f) => f.id === 'knowledge.' + rare + '.1') }
  })
  const w = {
    id: 'probe',
    input,
    plan,
    beats: [{ kind: 'dialogue' as const, speaker: 'brask', text: exception }],
    tags: parseReply('', []).tags,
    dice: 1
  }
  // Silence the bookkeeper to test recovery independently of the speaker list.
  const end = applyTurn(content, state, { ...w, plan: { ...plan, pools: {} }, records: BookkeepingSchema.parse({ source: 'bookkeeper' }) })
  const passages = auditPassages(content, end)
  const proposed = proposedMarks(content, end)
  const t = performance.now()
  const candidates = auditCandidates(content, end, passages, proposed)
  const auditMs = performance.now() - t
  const listed = relevantEntries(content, end, passages, proposed)
  const check = (ids: string[], shown: string[], key: string) => ({
    rank: ids.indexOf(key) + 1,
    of: ids.length,
    shown: shown.length,
    hit: shown.includes(key),
    distractors: shown.filter((id) => id.includes('freight-')).length,
    unrelated: shown.filter((id) => id.includes('past-')).length
  })
  // Repeat without writer selection to check the actual supplementary list.
  const otherFacts = speakersKnow(content, state, { ...w, plan: { ...plan, pools: {} } })
  const director = buildSceneDirectorPrompt(content, state, input)
  const writer = buildSceneWriterPrompt(content, state, plan, input)
  return {
    pairs,
    single,
    save: Buffer.byteLength(json),
    supplementary: { count: otherFacts.length, hit: otherFacts.some((f) => f.id === 'knowledge.' + rare + '.1') },
    gatherMs,
    auditMs,
    speaker: check(
      all.pools.brask.map((f) => f.id),
      g.pools.brask.map((f) => f.id),
      'knowledge.' + rare + '.1'
    ),
    outcome: check(
      all.outcomes.map((o) => o.ref),
      g.outcomes.map((o) => o.ref),
      'fact.' + rare
    ),
    audit: check(
      listed.map((e) => e.id),
      candidates.map((e) => e.id),
      rare
    ),
    other: Object.entries(g.pools).some(([who, list]) => who !== 'brask' && list.some((f) => f.id.includes(rare))),
    prompt: {
      director: bytes(director),
      writer: bytes(writer),
      bookkeeper: bytes(buildBookkeeperPrompt(content, state, w)),
      relationship: bytes(buildRelationshipPrompt(content, end, 'brask')),
      memory: bytes(buildMemoryPrompt(content, end, 'brask')),
      hearing: bytes(buildAuditPrompt(content, end, [], 'hearing')),
      world: bytes(buildAuditPrompt(content, end, [], 'world'))
    }
  }
}

if (process.argv[1]?.endsWith('scaleProbe.ts')) {
  for (const single of [false, true])
    for (const n of [0, 32, 256, 1024]) {
      const rows = Array.from({ length: 3 }, () => scaleProbe(n, single))
      console.log(JSON.stringify({ ...rows[0], gatherMs: rows.map((r) => r.gatherMs), auditMs: rows.map((r) => r.auditMs) }))
    }
}
