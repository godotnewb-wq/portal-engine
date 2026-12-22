import { existsSync, readFileSync } from 'node:fs'
import { LLM_PROFILE_IDS, REASONING_LEVELS, SettingsSchema, isConfigured, profileFor, type Settings } from '@llm'
import { cleanLoreBudgets, type LoreBudgetOverrides } from '@engine/rules'

/**
 * Model settings for the bench. The app's own settings can't be used: their keys are encrypted with Electron's
 * safeStorage, which only the app can read. So the bench reads a `bench.config.json` (the same shape as the app's
 * settings, keys in plain text; git-ignored), or environment variables for a single endpoint:
 *   BENCH_BASE_URL, BENCH_API_KEY, BENCH_MODEL (the writer), and optionally BENCH_DIRECTOR_MODEL, BENCH_SUMMARY_MODEL,
 *   BENCH_SCORER_MODEL, BENCH_NSFW_MODEL on the same endpoint.
 * The file wins where both are given.
 */
export function benchSettings(configPath: string | undefined, env: Record<string, string | undefined>): Settings {
  const settings = configuredSettings(configPath, env)
  // A one-run comparison can change the effort without editing any saved profile.
  const requested = env['BENCH_REASONING']
  if (requested) {
    const level = REASONING_LEVELS.find((x) => x === requested)
    if (!level) throw new Error('BENCH_REASONING must be one of ' + REASONING_LEVELS.join(', '))
    for (const id of LLM_PROFILE_IDS) settings[id].reasoning = level
  }
  return settings
}

function configuredSettings(configPath: string | undefined, env: Record<string, string | undefined>): Settings {
  if (configPath && existsSync(configPath)) return SettingsSchema.parse(JSON.parse(readFileSync(configPath, 'utf8')))
  const endpoint = { baseUrl: env['BENCH_BASE_URL'] ?? '', apiKey: env['BENCH_API_KEY'] ?? '' }
  const model = (name: string | undefined) => (name ? { ...endpoint, model: name } : {})
  return SettingsSchema.parse({
    writer: model(env['BENCH_MODEL']),
    director: model(env['BENCH_DIRECTOR_MODEL']),
    summary: model(env['BENCH_SUMMARY_MODEL']),
    scorer: model(env['BENCH_SCORER_MODEL']),
    nsfw: model(env['BENCH_NSFW_MODEL'])
  })
}

/**
 * Lore budgets for the run, from `bench.config.json`'s `loreBudgets` (the same field the app's settings keep): a field
 * left out uses the pack's. Values out of bounds are clamped, with a warning, as the app does.
 */
export function benchLoreBudgets(configPath: string | undefined): { budgets: LoreBudgetOverrides; warnings: string[] } {
  if (!configPath || !existsSync(configPath)) return { budgets: {}, warnings: [] }
  const { overrides, warnings } = cleanLoreBudgets((JSON.parse(readFileSync(configPath, 'utf8')) as { loreBudgets?: unknown }).loreBudgets)
  return { budgets: overrides, warnings }
}

/** Which model each role will really use, for the report: unset roles borrow the writer's. */
export function modelsOf(settings: Settings): Record<string, string> {
  const roles = ['director', 'writer', 'bookkeeper', 'summary'] as const
  const models: Record<string, string> = Object.fromEntries(
    roles.map((role) => [role, settings[profileFor(settings, role)].model || '(none)'])
  )
  if (isConfigured(settings.nsfw)) models['nsfw fallback'] = settings.nsfw.model
  return models
}

/** The bench's own options, as npm would name them. */
const BENCH_OPTIONS = ['mock', 'no-summaries', 'score', 'compare', 'config', 'fill', 'label', 'pack', 'pipeline', 'repeat', 'set']

/**
 * The bench options npm kept for itself: `npm run bench --score` without the `--` before the options hands them to npm,
 * which sets `npm_config_score` and passes the bench only their values. The bench then plays the defaults and the run
 * looks like the one asked for; better to stop and say so.
 */
export function npmSwallowed(env: Record<string, string | undefined>): string[] {
  return BENCH_OPTIONS.filter((name) => env[`npm_config_${name.replace(/-/g, '_')}`] !== undefined).map((name) => `--${name}`)
}
