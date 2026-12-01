import { z } from 'zod'
import { SaveNameSchema, SlotIdSchema, type WaitFor } from '@engine/state'
import { PERIOD_IDS, type Period } from '@engine/time'
import type { SaveRequest, SceneTurnRequest } from '../ipc'

// What the renderer may ask for, checked in main before anything acts on it (Milestone 6 task 0b.7). The game state
// never comes from the renderer: the session in main holds it, and the renderer gets copies.

export const SceneTurnRequestSchema = z.object({
  input: z.string().trim().min(1, 'Say or do something first.'),
  /**
   * The player cut in on the last turn (Milestone 5 task 8c): after how many of its beats. The turn is applied again,
   * to the state before it, with only those beats, before this one runs. Ignored unless it names the turn just played.
   */
  cut: z.object({ turnId: z.string(), after: z.number().int().min(1) }).optional()
}) satisfies z.ZodType<SceneTurnRequest>

export const SaveRequestSchema = z.object({
  slotId: SlotIdSchema,
  /** Left out, a save written over another keeps the other's name. */
  name: SaveNameSchema.optional()
}) satisfies z.ZodType<SaveRequest>

export const TurnIdSchema = z.string().min(1)
/** A place on the World Map to go to, by codex id (Milestone 6 task 5); the session checks it is one. */
export const PlaceIdSchema = z.string().min(1)
/** What to wait for at the player's place (Milestone 6 task 8); the session checks it can be waited for. */
export const WaitForSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('minutes'),
    minutes: z
      .number()
      .int()
      .min(1)
      .max(7 * 24 * 60)
  }),
  z.object({ kind: z.literal('period'), period: z.enum(PERIOD_IDS as [Period, ...Period[]]) }),
  z.object({ kind: z.literal('person'), id: z.string().min(1) }),
  z.object({ kind: z.literal('vehicle'), id: z.string().min(1) }),
  z.object({ kind: z.literal('stop') })
]) satisfies z.ZodType<WaitFor>
export const AnswerSchema = z.boolean()
export const LogSourceSchema = z.string().transform((s) => s.slice(0, 80))
export const LoggedTurnsSchema = z.array(z.object({ session: z.string(), turnId: z.string() })).catch([])
export const FolderListSchema = z.array(z.string()).catch([])
