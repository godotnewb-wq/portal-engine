import { z } from 'zod'
import { parseSelector } from '@engine/codex'

const key = z.string().trim().min(1)
const ids = z.array(key)
const selector = key.refine((s) => typeof parseSelector(s) !== 'string', 'Unknown knowledge selector')
export const AudienceSchema = z
  .object({
    common: z.boolean().default(false),
    people: ids.default([]),
    groups: z.array(selector).default([]),
    present: ids.default([]),
    regulars: ids.default([])
  })
  .strict()
const ties = z
  .object({
    people: ids.default([]),
    places: ids.default([]),
    groups: ids.default([]),
    things: ids.optional(),
    business: ids.default([])
  })
  .strict()
const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const version = z.number().int().positive()
export const EntrySchema = z
  .object({
    id: key,
    version,
    kind: z.enum(['fact', 'rumor']),
    short: key,
    text: key,
    ties,
    keywords: ids,
    audience: AudienceSchema,
    origin: key,
    topic: key.optional(),
    conditions: key.optional(),
    related: ids.optional(),
    eligible: z.array(selector).optional(),
    cap: z.number().int().positive().optional(),
    learned: z
      .array(
        z
          .object({
            person: key,
            source: key,
            basis: z.enum(['report', 'firsthand', 'training']),
            degree: z.enum(['said', 'part', 'mention']),
            meaning: key
          })
          .strict()
      )
      .optional(),
    hint: key.optional(),
    /**
     * How a rumor was settled (§5.3): the result, where, and the director's or the audit's private reason. `answer` is what
     * proof on screen established, stored once on the settled version (Milestone 6.6 task 9a): a scoped observation and a
     * short form, the only wording anyone who saw the proof (or heard of it) holds. Never the reason.
     */
    settlement: z
      .object({
        result: z.enum(['confirmed', 'disproved']),
        scope: key,
        reason: key,
        answer: z.object({ text: key, short: key }).strict().optional()
      })
      .optional(),
    expires: z.object({ at: z.number().int().nonnegative().optional(), business: key.optional() }).optional(),
    // An optional daily condition, using the same clock as schedules.
    window: z.object({ from: hour, to: hour }).optional()
  })
  .strict()
export type Entry = z.infer<typeof EntrySchema>

const degree = z.enum(['mention', 'part', 'said'])
const receipt = z.object({
  person: key,
  degree,
  meaning: key,
  source: key,
  basis: z.enum(['firsthand', 'report', 'training'])
})
/**
 * Someone's account of a version. `holds: 'answer'` binds it to the settled version's answer (what proof showed) rather
 * than the entry's own text, which for a settled rumor is the original report (§5.3; Milestone 6.6 task 9a).
 */
const account = receipt.extend({
  entry: key,
  version,
  holds: z.literal('answer').optional(),
  // An audited part can be a paraphrase. Keep only the words conveyed, never the whole line.
  excerpt: z.object({ scene: key, passage: key, entry: key, version, words: key }).optional()
})
export type Account = z.infer<typeof account>
export const KnowledgeSchema = z.object({
  changes: z.array(EntrySchema),
  retired: ids,
  accounts: z.array(account),
  applied: ids
})
export type Knowledge = z.infer<typeof KnowledgeSchema>
export const emptyKnowledge = (): Knowledge => ({ changes: [], retired: [], accounts: [], applied: [] })

// The engine supplies the location, time, delivered words and eligible recipients.
// No audit proposal gets to supply its own audience.
export const PassageSchema = z
  .object({
    id: key,
    scene: key,
    turn: key,
    beat: z.number().int().nonnegative(),
    speaker: key,
    words: key,
    time: z.number().int().nonnegative(),
    place: key,
    present: ids,
    audience: ids,
    provisional: z.boolean(),
    entry: key,
    version,
    receipts: z.array(receipt)
  })
  .strict()
  .refine(
    (p) =>
      p.audience.every((w) => p.present.includes(w)) &&
      p.receipts.every(
        (r) =>
          p.audience.includes(r.person) &&
          p.words.includes(r.meaning) &&
          (p.speaker === 'narration' || (r.basis === 'report' && r.source === p.speaker))
      ) &&
      new Set(p.receipts.map((r) => r.person)).size === p.receipts.length,
    'Invalid passage audience'
  )
export type Passage = z.infer<typeof PassageSchema>
export const NotesSchema = z.object({
  passages: z.array(PassageSchema),
  settlements: z.array(
    z.object({ evidence: key, entry: key, version, result: z.enum(['confirmed', 'disproved']), scope: key, reason: key })
  )
})
export type Notes = z.infer<typeof NotesSchema>
export const emptyNotes = (): Notes => ({ passages: [], settlements: [] })
