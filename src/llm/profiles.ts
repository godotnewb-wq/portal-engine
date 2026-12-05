import { z } from 'zod'

/** The LLM profiles: one per job the game gives a model, and one that stands in when another declines. */
export const LLM_PROFILE_IDS = ['director', 'writer', 'bookkeeper', 'summary', 'scorer', 'nsfw'] as const
export type LlmProfileId = (typeof LLM_PROFILE_IDS)[number] // one of them
/** A job: every profile but the stand-in. */
export type LlmRole = Exclude<LlmProfileId, 'nsfw'>

/** A profile's timeout, in seconds: at least 10, at most 1800, two minutes unless set. */
export const [LLM_MIN_TIMEOUT_SECONDS, LLM_DEFAULT_TIMEOUT_SECONDS, LLM_MAX_TIMEOUT_SECONDS] = [10, 120, 1800] as const

/** How much a model thinks before answering; `default` sends nothing and leaves it to the model. */
export const REASONING_LEVELS = ['default', 'off', 'minimal', 'low', 'medium', 'high'] as const
/** How the level is asked for (see the README): by the address (`auto`), or one way always. */
export const REASONING_STYLES = ['auto', 'effort', 'openrouter', 'template'] as const
export type ReasoningStyle = (typeof REASONING_STYLES)[number]

// The field kinds a profile is made of.
const text = () => z.string().default('')
const ranged = (low: number, high: number) => z.number().min(low).max(high)
const count = (least: number) => z.number().int().min(least)

/** One endpoint and how to ask it. Field names are those `settings.json` keeps. */
export const LlmProfileSchema = z.object({
  /** The address up to `/chat/completions`, e.g. `https://example.com/v1`. */
  baseUrl: text(),
  apiKey: text(),
  model: text(),
  temperature: ranged(0, 2).default(0.8),
  maxTokens: count(1).default(1024),
  timeoutSeconds: count(LLM_MIN_TIMEOUT_SECONDS).max(LLM_MAX_TIMEOUT_SECONDS).default(LLM_DEFAULT_TIMEOUT_SECONDS),
  /** Added after every system prompt this profile is sent. */
  instructions: text(),
  reasoning: z.enum(REASONING_LEVELS).default(REASONING_LEVELS[0]),
  reasoningStyle: z.enum(REASONING_STYLES).default(REASONING_STYLES[0]),
  // Samplers: one that isn't set isn't sent, since not every endpoint takes every one.
  topP: ranged(0, 1).optional(),
  minP: ranged(0, 1).optional(),
  topK: count(0).optional(),
  repetitionPenalty: ranged(0, 3).optional(),
  frequencyPenalty: ranged(-2, 2).optional(),
  presencePenalty: ranged(-2, 2).optional(),
  /** OpenRouter routing: providers to try first, and providers never to use, each comma-separated. */
  providerOrder: text(),
  providerIgnore: text(),
  /** OpenRouter routing: whether a provider not named may answer when those named can't. */
  allowFallbacks: z.boolean().default(true),
  /** At most this many requests to the profile's address at once; unset, no limit. */
  maxConcurrent: count(1).optional()
})
/** A profile, as read. */
export type LlmProfile = z.output<typeof LlmProfileSchema>

/** What each profile starts with: the judging roles cool and brief, the writing roles warmer. */
const STARTING: { [id in LlmProfileId]: Partial<LlmProfile> } = {
  director: { temperature: 0.3, maxTokens: 4000 },
  writer: { temperature: 0.8, maxTokens: 1200 },
  // The next turn may wait for the bookkeeper as long as its timeout allows, so its own starts short (milestone 4c).
  bookkeeper: { temperature: 0.2, maxTokens: 1500, timeoutSeconds: 30 },
  summary: { temperature: 0.2, maxTokens: 2000 },
  scorer: { temperature: 0.2, maxTokens: 1500 },
  nsfw: { temperature: 0.9, maxTokens: 1200 }
}

/** Builds an object schema with one field per profile id. */
const perProfile = <S extends z.ZodType>(field: (id: LlmProfileId) => S) =>
  z.object(Object.fromEntries(LLM_PROFILE_IDS.map((id) => [id, field(id)])) as { [id in LlmProfileId]: S })

export const SettingsSchema = perProfile((id) => LlmProfileSchema.prefault(STARTING[id]))
export type Settings = z.output<typeof SettingsSchema>

/** A profile as the settings screen sees it: everything but the key, and whether one is saved. */
export type LlmProfileView = { hasApiKey: boolean } & Omit<LlmProfile, 'apiKey'>
export type SettingsView = { [id in LlmProfileId]: LlmProfileView }

/** A profile from the settings screen: the key only when typed anew (left out keeps the saved one; empty clears it). */
export const LlmProfileUpdateSchema = LlmProfileSchema.extend({ apiKey: z.string().optional() })
export const SettingsUpdateSchema = perProfile(() => LlmProfileUpdateSchema)
export type SettingsUpdate = z.output<typeof SettingsUpdateSchema>

/** The settings screen asking an address which models it offers, with what the form holds now. */
export const ListModelsRequestSchema = z.object({
  /** Whose saved key to use when none is typed. */
  profileId: z.enum(LLM_PROFILE_IDS),
  baseUrl: z.string(),
  /** A key typed into the form; left out, the saved one is used. */
  apiKey: z.string().optional()
})
export type ListModelsRequest = z.output<typeof ListModelsRequestSchema>

/** The models offered, or why there are none. */
export type ListModelsResponse = { models: string[]; error?: string }

/** The settings without their keys, for the settings screen. */
export const toView = (settings: Settings): SettingsView =>
  Object.fromEntries(
    LLM_PROFILE_IDS.map((id) => {
      const { apiKey, ...rest } = settings[id]
      return [id, { ...rest, hasApiKey: apiKey !== '' }]
    })
  ) as SettingsView

/** Whether a profile can be called: it has an address and a model. Local servers need no key. */
export const isConfigured = (profile: { baseUrl: string; model: string }): boolean =>
  profile.baseUrl.trim() !== '' && profile.model.trim() !== ''

/**
 * The profile a job is sent to: its own when set up. Otherwise the bookkeeper and the scorer, which judge like the
 * summaries, take the summary's when that is set up, and anything else takes the writer's, so one endpoint is enough
 * to play. The NSFW profile is never chosen here: it only stands in when another declines (`routing.ts`).
 */
export function profileFor(settings: { [id in LlmProfileId]: { baseUrl: string; model: string } }, role: LlmRole): LlmProfileId {
  if (isConfigured(settings[role])) return role
  const judge = role === 'bookkeeper' || role === 'scorer'
  return judge && isConfigured(settings.summary) ? 'summary' : 'writer'
}
