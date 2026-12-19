import { execFileSync } from 'node:child_process'
import type { Pack } from '@engine/pack'
import { isConfigured, profileFor, type LlmProfile, type LlmProfileId, type Settings } from '@llm'
import { promptVersion } from '@platform/logs'
import type { ScenarioRun } from './run'
import { scenesOf, type Scenario } from './scenario'
import { nameIn } from './names'

/**
 * What a bench run was given (milestone 3.6, task 7; code review P2), so two runs can be compared only where their
 * inputs match. Runs from before this have none, and are compared on scenario, repeat and seed alone.
 */
export interface RunInputs {
  /** The code: its git commit, and whether the checkout had uncommitted changes. Absent outside a git checkout. */
  source?: { commit: string; dirty: boolean }
  /** A fingerprint of the pack's content as loaded: everything the engine reads from it. */
  pack: string
  /** A fingerprint of each scenario as played, by id. */
  scenarios: Record<string, string>
  /** Each role's model settings, with no key and only the endpoint's host. */
  roles: Record<string, RoleSettings>
  /** The display names of the cast and walk-ons, as the pack had them, so a report reads the same after the pack changes. */
  names: Record<string, string>
}

export type RoleSettings = Omit<LlmProfile, 'apiKey' | 'baseUrl'> & { profile: LlmProfileId; host: string }

/** A short, stable fingerprint of anything JSON can hold. Line ends are evened out, so a pack read on Windows matches. */
export const fingerprint = (value: unknown): string => promptVersion([JSON.stringify(value).replaceAll('\\r\\n', '\\n')])

/**
 * A scenario's fingerprint covers what is played, not what the result is checked against: `expectedTies` is left out
 * (Milestone 5, task 5's bench run: the field's default made every scenario look changed, and nothing compared). A
 * scenario without it fingerprints as it did before the field existed; so do `sets` and an empty `reloadAfter` (task 7),
 * and an empty `interrupts` (task 8c).
 */
export const scenarioFingerprint = (scenario: Scenario): string => {
  // `sets` only groups scenarios for choosing them (task 7); an empty `reloadAfter` plays as it did before the field.
  // Keys keep their order, which the fingerprint depends on.
  const keep = ([key, value]: [string, unknown]) =>
    key !== 'expectedTies' &&
    key !== 'expectKnowledge' &&
    key !== 'sets' &&
    !((key === 'reloadAfter' || key === 'interrupts') && (value as unknown[]).length === 0)
  const played = Object.fromEntries(
    Object.entries(scenario)
      .filter(keep)
      .map(([key, value]) => [
        key,
        key === 'later' ? (value as object[]).map((s) => Object.fromEntries(Object.entries(s).filter(keep))) : value
      ])
  )
  return fingerprint(played)
}

/** The commit checked out at `root`, and whether tracked or untracked files differ from it; undefined without git. */
export function sourceRevision(root: string): RunInputs['source'] {
  try {
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').length > 0 }
  } catch {
    return undefined
  }
}

/** The settings each role really ran with (an unset role borrows the writer's profile), minus the key. */
export function roleSettings(
  settings: Settings,
  roles: readonly ('director' | 'writer' | 'bookkeeper' | 'summary' | 'scorer')[]
): Record<string, RoleSettings> {
  const out: Record<string, RoleSettings> = {}
  for (const role of roles) {
    const profile = profileFor(settings, role)
    const { apiKey: _key, baseUrl, ...rest } = settings[profile]
    if (!isConfigured(settings[profile])) continue
    let host = ''
    try {
      host = new URL(baseUrl).host
    } catch {
      host = '(unreadable address)'
    }
    out[role] = { profile, host, ...rest }
  }
  return out
}

/** The inputs the run itself can see: the pack, the scenarios as played and the names in them. */
export function runInputs(content: Pack, scenarios: Scenario[], extra: Pick<RunInputs, 'source' | 'roles'>): RunInputs {
  const names: Record<string, string> = {}
  for (const s of scenarios.flatMap(scenesOf)) {
    for (const id of s.cast) names[id] = nameIn(content, s.location, id)
    for (const w of content.locations.find((l) => l.id === s.location)?.walkOns ?? []) names[w.id] = nameIn(content, s.location, w.id)
  }
  return {
    ...(extra.source && { source: extra.source }),
    pack: fingerprint(content),
    scenarios: Object.fromEntries(scenarios.map((s) => [s.id, scenarioFingerprint(s)])),
    roles: extra.roles,
    names
  }
}

/** Two runs' inputs set side by side: what differs, and which scenario plays can be compared. */
export interface Comparability {
  /** Inputs that differ between the runs, in words. */
  differences: string[]
  /**
   * Pairs of plays with the same scenario, repeat and seed, and, when both runs recorded them, the same scenario content.
   * A play that stopped on either side is left out (Milestone 5 plan, task 0b): its partial turns would weigh against a
   * whole play. `--fill` re-plays stopped plays first.
   */
  matched: [ScenarioRun, ScenarioRun][]
  /** Plays left out of the shared numbers, and why. */
  left: string[]
  /** Scenarios whose content changed between the runs and were compared anyway (`--include-changed`). */
  changedIncluded: string[]
  /** A run recorded no inputs (it predates them), so matches rest on scenario, repeat and seed alone. */
  unknown: ('A' | 'B')[]
}

interface Side {
  pack: string
  packVersion: string
  prompts: string
  engine: string
  models: Record<string, string>
  options: { repeat: number; summaries: boolean; pipeline?: string }
  /** Runs from before Milestone 5 task 9 also recorded `loreLines`, which comparisons leave out. */
  loreBudgets?: { sceneTokens: number; triggeredTokens: number }
  inputs?: RunInputs
  scenarios: ScenarioRun[]
}

/**
 * `includeChanged` (Milestone 6.5 task 4, decided 2026-12-06): compare plays whose scenario changed between the runs
 * too, listed as such, for a change that touched every scenario on purpose (task 3 removed the setups' aims).
 */
export function comparability(a: Side, b: Side, { includeChanged = false }: { includeChanged?: boolean } = {}): Comparability {
  const differences: string[] = []
  const differ = (what: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x) !== JSON.stringify(y)) differences.push(`${what}: A ${show(x)}, B ${show(y)}`)
  }
  differ('pack', `${a.pack} ${a.packVersion}`, `${b.pack} ${b.packVersion}`)
  // A run from before the choice was made with `situation` (the only pipeline since Milestone 3.6).
  differ('pipeline', a.options.pipeline ?? 'situation', b.options.pipeline ?? 'situation')
  differ('prompt version', a.prompts, b.prompts)
  differ('engine', a.engine, b.engine)
  differ('models', a.models, b.models)
  differ('repeats', a.options.repeat, b.options.repeat)
  differ('summaries', a.options.summaries, b.options.summaries)
  const budgets = (s: Side) =>
    s.loreBudgets ? { scene: s.loreBudgets.sceneTokens, triggered: s.loreBudgets.triggeredTokens } : 'not recorded'
  differ('lore budgets', budgets(a), budgets(b))
  const unknown: Comparability['unknown'] = [...(a.inputs ? [] : (['A'] as const)), ...(b.inputs ? [] : (['B'] as const))]
  if (a.inputs && b.inputs) {
    const source = (s?: RunInputs['source']) => (s ? `${s.commit.slice(0, 7)}${s.dirty ? ' with uncommitted changes' : ''}` : 'unknown')
    differ('source', source(a.inputs.source), source(b.inputs.source))
    differ('pack content', a.inputs.pack, b.inputs.pack)
    for (const role of new Set([...Object.keys(a.inputs.roles), ...Object.keys(b.inputs.roles)]))
      differ(`${role} settings`, a.inputs.roles[role] ?? 'not set', b.inputs.roles[role] ?? 'not set')
  }

  const matched: Comparability['matched'] = []
  const left: string[] = []
  const changedIncluded: string[] = []
  const play = (r: ScenarioRun) => `${r.id} #${r.repeat} (seed ${r.seed})`
  for (const ra of a.scenarios) {
    const rb = b.scenarios.find((r) => r.id === ra.id && r.repeat === ra.repeat && r.seed === ra.seed)
    if (!rb) {
      left.push(`${play(ra)}: only in A`)
      continue
    }
    const fa = a.inputs?.scenarios[ra.id]
    const fb = b.inputs?.scenarios[rb.id]
    const changedHere = !!fa && !!fb && fa !== fb
    if (changedHere && !includeChanged) left.push(`${play(ra)}: the scenario changed between the runs`)
    else if (ra.error || rb.error)
      left.push(`${play(ra)}: stopped in ${ra.error && rb.error ? 'both runs' : ra.error ? 'A' : 'B'} (${ra.error ?? rb.error})`)
    else {
      matched.push([ra, rb])
      if (changedHere && !changedIncluded.includes(ra.id)) changedIncluded.push(ra.id)
    }
  }
  for (const rb of b.scenarios)
    if (!a.scenarios.some((r) => r.id === rb.id && r.repeat === rb.repeat && r.seed === rb.seed)) left.push(`${play(rb)}: only in B`)
  const changed = new Set(left.filter((l) => l.endsWith('changed between the runs')).map((l) => l.split(' #')[0]!))
  for (const id of changed) differences.push(`scenario ${id}: its content differs`)
  for (const id of changedIncluded) differences.push(`scenario ${id}: its content differs (compared anyway, --include-changed)`)
  return { differences, matched, left, unknown, changedIncluded }
}

const show = (x: unknown): string =>
  typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean' ? `\`${x}\`` : `\`${JSON.stringify(x)}\``
