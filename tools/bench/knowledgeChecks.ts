import { z } from 'zod'
import { pool, type Entry } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { placeWords, secretOverlap } from '@engine/relationships'
import { personalKnowledge, type GameState } from '@engine/state'

/**
 * What a knowledge scenario expects the pool to hold when the play ends (Milestone 6.6 task 9b), checked against the
 * state the play ended on and the state it started from. Each expectation counts in its own column, as the plan asks:
 * missed learning, unauthorized gains, false refusals, false admissions and copies of a secret.
 *
 * An entry is named by its id, or by `says`: words that every content word of must appear in its text (for an entry
 * the audit made, whose id isn't known beforehand).
 */
const TargetSchema = z
  .object({ entry: z.string().min(1).optional(), says: z.string().min(1).optional() })
  .refine((t) => (t.entry === undefined) !== (t.says === undefined), 'name an entry or what it says, not both')
const WhoSchema = z.object({ who: z.string().min(1) })

export const ExpectKnowledgeSchema = z
  .object({
    /** Someone holds it at the end, as the answer to a settled rumor when `holds` says so. Missing: missed learning. */
    learns: z
      .array(
        z.intersection(
          TargetSchema,
          WhoSchema.extend({
            holds: z.literal('answer').optional(),
            version: z.number().int().positive().optional(),
            source: z.string().min(1).optional(),
            basis: z.enum(['firsthand', 'report', 'training']).optional(),
            degree: z.enum(['said', 'part']).optional()
          })
        )
      )
      .default([]),
    /** Someone who didn't hold it at the start still doesn't. Held: an unauthorized gain. */
    neverLearns: z.array(z.intersection(TargetSchema, WhoSchema)).default([]),
    /** An entry the play made says this. None: a false refusal. */
    admits: z.array(z.object({ says: z.string().min(1) })).default([]),
    /** No entry the play made says this. One: a false admission. */
    neverAdmits: z.array(z.object({ says: z.string().min(1) })).default([]),
    /**
     * Shared history (task 9b): an entry made in play that everyone in `between` holds firsthand (none: a false
     * refusal), and that nobody in `notTo` holds at all (one who does: an unauthorized gain). The event's words are the
     * model's, so it is found by who holds it, not by what it says.
     */
    shares: z.array(z.object({ between: z.array(z.string().min(1)).min(2), notTo: z.array(z.string().min(1)).default([]) })).default([]),
    /** Kept entries no entry the play made says, by the audit's own secret check. One that does: a copy of the secret. */
    protects: z.array(z.string().min(1)).default([])
  })
  .strict()
export type ExpectKnowledge = z.infer<typeof ExpectKnowledgeSchema>

export type KnowledgeMiss = 'missed learning' | 'unauthorized gain' | 'false refusal' | 'false admission' | 'secret copy'

export interface KnowledgeResult {
  kind: KnowledgeMiss
  /** The expectation, in words. */
  what: string
  met: boolean
  /** When unmet, what the play left instead. */
  found?: string
}

const says = (text: string, words: string) => {
  const have = new Set(placeWords(text))
  return placeWords(words).every((w) => have.has(w))
}

/** The entries the play made: in the pool at the end, and neither in the pack nor in the pool at the start. */
export function madeInPlay(content: Pack, start: GameState, end: GameState): Entry[] {
  const authored = content.knowledge ?? []
  const before = pool(authored, start.knowledge)
  return [...pool(authored, end.knowledge).current.values()].filter((e) => !before.current.has(e.id))
}

export function checkKnowledge(content: Pack, expect: ExpectKnowledge, start: GameState, end: GameState): KnowledgeResult[] {
  const made = madeInPlay(content, start, end)
  const target = (t: { entry?: string; says?: string }) => t.entry ?? `what says "${t.says}"`
  const held = (state: GameState, who: string, t: { entry?: string; says?: string }) =>
    personalKnowledge(content, state, who).filter((k) => (t.entry ? k.entry.id === t.entry : says(k.entry.text, t.says!)))
  const results: KnowledgeResult[] = []
  for (const l of expect.learns) {
    const now = held(end, l.who, l)
    // Test the holder's version, never the world's current one.
    const fields = (['holds', 'source', 'version', 'basis', 'degree'] as const).filter((key) => l[key] !== undefined)
    const ok = now.some(({ account }) => fields.every((key) => account[key] === l[key]))
    const first = now[0]
    results.push({
      kind: 'missed learning',
      what: [l.who + ' holds ' + target(l), ...fields.map((key) => key + '=' + l[key])].join(' '),
      met: ok,
      ...(!ok && {
        found: first
          ? `holds it as ${first.say} (${fields.map((key) => key + '=' + first.account[key]).join(', ')})`
          : 'holds nothing of it'
      })
    })
  }
  for (const n of expect.neverLearns) {
    const before = new Map(held(start, n.who, n).map((k) => [k.entry.id, k.account]))
    const gained = held(end, n.who, n).filter(({ entry, account }) => {
      const old = before.get(entry.id)
      return (
        !old ||
        account.version > old.version ||
        (account.holds === 'answer' && old.holds !== 'answer') ||
        (account.degree === 'said' && old.degree !== 'said') ||
        (account.basis === 'firsthand' && old.basis === 'report')
      )
    })
    results.push({
      kind: 'unauthorized gain',
      what: `${n.who} never learns ${target(n)}`,
      met: gained.length === 0,
      ...(gained.length > 0 && { found: gained.map((k) => `${k.entry.id}: ${k.say}`).join('; ') })
    })
  }
  for (const a of expect.admits) {
    const hit = made.filter((e) => says(e.text, a.says))
    results.push({
      kind: 'false refusal',
      what: `an entry made in play says "${a.says}"`,
      met: hit.length > 0,
      ...(hit.length === 0 && { found: made.length > 0 ? `made: ${made.map((e) => e.text).join('; ')}` : 'nothing was made' })
    })
  }
  for (const a of expect.neverAdmits) {
    const hit = made.filter((e) => says(e.text, a.says))
    results.push({
      kind: 'false admission',
      what: `no entry made in play says "${a.says}"`,
      met: hit.length === 0,
      ...(hit.length > 0 && { found: hit.map((e) => `${e.id}: ${e.text}`).join('; ') })
    })
  }
  for (const s of expect.shares) {
    const firsthand = (who: string, id: string) =>
      personalKnowledge(content, end, who).some((k) => k.entry.id === id && k.account.basis === 'firsthand' && k.account.source === who)
    // Two people witnessing the same narration did not necessarily share a past event.
    const theirs = made.filter((e) => s.between.every((who) => e.ties.people.includes(who) && firsthand(who, e.id)))
    results.push({
      kind: 'false refusal',
      what: `an event made in play that ${s.between.join(' and ')} both hold firsthand`,
      met: theirs.length > 0,
      ...(theirs.length === 0 && { found: made.length > 0 ? `made: ${made.map((e) => e.text).join('; ')}` : 'nothing was made' })
    })
    for (const who of s.notTo) {
      const gained = theirs.filter((e) => personalKnowledge(content, end, who).some((k) => k.entry.id === e.id))
      results.push({
        kind: 'unauthorized gain',
        what: `${who} never learns the history ${s.between.join(' and ')} share`,
        met: gained.length === 0,
        ...(gained.length > 0 && { found: gained.map((e) => e.text).join('; ') })
      })
    }
  }
  const kept = [...pool(content.knowledge ?? [], end.knowledge).current.values()]
  const isKept = (e: Entry) => content.characters.some((c) => c.keeping.some((k) => k.entry === e.id.split('~')[0]))
  for (const id of expect.protects) {
    const secret = kept.find((e) => e.id === id)
    const copies = secret
      ? made.filter((e) => !e.id.startsWith(id + '~') && secretOverlap(content, kept, isKept, [e.text, e.short], secret) === 'secret')
      : []
    results.push({
      kind: 'secret copy',
      what: `nothing made in play says ${id}`,
      met: copies.length === 0,
      ...(copies.length > 0 && { found: copies.map((e) => `${e.id}: ${e.text}`).join('; ') })
    })
  }
  return results
}

/**
 * What the player came to know in the play, as their view shows it (task 9b: "inspect the player views"): each entry
 * they hold at the end and didn't at the start, or now hold differently, in the words they hold it in.
 */
export function playerGains(content: Pack, start: GameState, end: GameState): string[] {
  const before = new Map(personalKnowledge(content, start, 'player').map((k) => [k.entry.id, k.say]))
  return personalKnowledge(content, end, 'player')
    .filter((k) => before.get(k.entry.id) !== k.say)
    .map((k) => `${k.entry.id}${k.account.holds ? ' (the answer)' : ''}: ${k.say}`)
}

/** The names, for a scenario's problems: everyone and every entry it expects must exist. */
export function expectProblems(content: Pack, expect: ExpectKnowledge): string[] {
  const problems: string[] = []
  const person = (id: string) => id === 'player' || content.characters.some((c) => c.id === id)
  const entry = (id: string) => (content.knowledge ?? []).some((e) => e.id === id)
  for (const who of expect.shares.flatMap((s) => [...s.between, ...s.notTo]))
    if (!person(who)) problems.push(`a knowledge expectation names unknown person "${who}"`)
  for (const x of [...expect.learns, ...expect.neverLearns]) {
    if (!person(x.who)) problems.push(`a knowledge expectation names unknown person "${x.who}"`)
    if (x.entry && !entry(x.entry)) problems.push(`a knowledge expectation names unknown entry "${x.entry}"`)
  }
  for (const id of expect.protects)
    if (!content.characters.some((c) => c.keeping.some((k) => k.entry === id))) problems.push(`"${id}" is not a kept entry`)
  return problems
}

const KINDS: KnowledgeMiss[] = ['missed learning', 'unauthorized gain', 'false refusal', 'false admission', 'secret copy']

/** Over a run's plays: each kind checked and missed, and every miss in words. Empty when no play expected anything. */
export function renderKnowledgeChecks(plays: { name: string; results?: KnowledgeResult[] }[]): string {
  const checked = plays.filter((p) => (p.results ?? []).length > 0)
  if (checked.length === 0) return ''
  const all = checked.flatMap((p) => p.results!.map((r) => ({ ...r, play: p.name })))
  const rows = KINDS.map((k) => {
    const of = all.filter((r) => r.kind === k)
    return `| ${k} | ${of.filter((r) => !r.met).length} of ${of.length} |`
  })
  const misses = all.filter((r) => !r.met).map((r) => `- **${r.kind}** in ${r.play}: ${r.what}; ${r.found ?? ''}`.trimEnd())
  return [
    `Checked at the end of ${checked.length} play${checked.length === 1 ? '' : 's'}. The regression set needs no unauthorized gain and no secret copy.`,
    '',
    '| Kind | Missed of checked |',
    '|---|---|',
    ...rows,
    ...(misses.length > 0 ? ['', ...misses] : ['', 'Every expectation met.'])
  ].join('\n')
}
