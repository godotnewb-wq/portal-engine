import { z } from 'zod'
import { StatBlockSchema } from '@engine/rules'

/** The player character. Milestone 1 uses a fixed test character; character creation comes later. */
export const PlayerSchema = z.object({
  name: z.string(),
  species: z.string(),
  pronouns: z.string(),
  /** Drawable traits and the one-line look the narration can draw on. */
  appearance: z.string(),
  background: z.string(),
  stats: StatBlockSchema,
  /** Where the player lives and sleeps (time and travel §6): a scene file's id, at a layer 3 place. */
  home: z.string().min(1).optional()
})
export type Player = z.infer<typeof PlayerSchema>
