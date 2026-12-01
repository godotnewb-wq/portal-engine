import { z } from 'zod'
import { IdSchema } from '@engine/core'
import { PERIOD_IDS, periodAt, type Period } from '@engine/time'
import { HeldSchema, RouteSchema } from './route'

/** A walk-on: one line of each, voiced by the narrator, never given a speaking slot (npc design §2). */
export const SceneCardSchema = z.object({
  id: IdSchema,
  label: z.string(),
  name: z.string().optional(),
  species: z.string(),
  look: z.string(),
  manner: z.string(),
  role: z.string()
})
export type SceneCard = z.infer<typeof SceneCardSchema>

/**
 * Specific details the director picks 2–3 of per beat, so description is rooted in the pack's world and not generic
 * fantasy (director writer §8).
 */
const PeriodDetailsSchema = z
  .object({ sights: z.array(z.string()).default([]), sounds: z.array(z.string()).default([]), smells: z.array(z.string()).default([]) })
  .strict()

export const TextureCardSchema = z.object({
  sights: z.array(z.string()).min(1),
  sounds: z.array(z.string()).min(1),
  smells: z.array(z.string()).min(1),
  slang: z.array(z.string()).default([]),
  /** What's going on here lately; the world turn will write these later. */
  current: z.array(z.string()).default([]),
  /**
   * Details that hold only in some periods of the day (time and travel §5, Milestone 6 task 3): "night", the band two
   * stairs down; "morning", chairs up on the tables. The lists above hold at every hour; `textureAt` adds the period's.
   */
  byPeriod: z.partialRecord(z.enum(PERIOD_IDS as [Period, ...Period[]]), PeriodDetailsSchema).default({})
})
export type TextureCard = z.infer<typeof TextureCardSchema>

/** A place's details at a time: the ones that always hold, then the period's (Milestone 6 task 3). */
export function textureAt(texture: TextureCard, time: number): { sights: string[]; sounds: string[]; smells: string[] } {
  const now = texture.byPeriod[periodAt(time)]
  return {
    sights: [...texture.sights, ...(now?.sights ?? [])],
    sounds: [...texture.sounds, ...(now?.sounds ?? [])],
    smells: [...texture.smells, ...(now?.smells ?? [])]
  }
}

/**
 * A scene's setup (time and travel §6, decided 2026-11-29): a premise in words and aims for named characters, given to
 * the opening, the director and the writer. The pack's opening scene has one (`pack.json` `start.setup`), and so can a
 * bench scenario: that's where a staged scene's situation lives (a car stalled between stops, a job to offer), so the
 * cards fit any day. A scene in play outside the opening has none.
 */
export const SceneSetupSchema = z
  .object({
    premise: z.string().min(1).optional(),
    /** By character id: what they want in this scene, in place of their card's current aim. */
    aims: z.record(IdSchema, z.string().min(1)).default({}),
    /** A place that moves, held where it is for the scene (Milestone 6 task 5b): a tram stalled between stops. */
    held: HeldSchema.optional()
  })
  .strict()
export type SceneSetup = z.infer<typeof SceneSetupSchema>

export const LocationSchema = z.object({
  id: IdSchema,
  name: z.string(),
  /** One of the setting's tiers (or regions). */
  tier: IdSchema,
  /**
   * The codex region the place sits in (`location.<tier>.<region>`), so it knows its whole map chain. Checked against
   * the codex: it exists, is one layer up, and is under the place's tier.
   */
  parent: z.string().optional(),
  district: z.string(),
  description: z.string(),
  texture: TextureCardSchema,
  walkOns: z.array(SceneCardSchema).default([]),
  /** Extras: the crowd, as one phrase each. */
  extras: z.array(z.string()).default([]),
  background: z.string().optional(),
  /** The place's picture, a path inside the pack, for the place view (Milestone 6 task 8); runtime art is Milestone 14. */
  picture: z.string().optional(),
  /** A place that moves on a timetable (Milestone 6 task 5b): its stops and service hours. */
  route: RouteSchema.optional()
})
export type Location = z.infer<typeof LocationSchema>
