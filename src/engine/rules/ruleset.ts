import { z } from 'zod'
import { PeopleRulesSchema, TiesRulesSchema, peopleProblems } from './people'

/**
 * A pack's rules as data (architecture §5): the engine supplies the mechanics, the ruleset their parameters and
 * vocabulary. Packs never contain formulas or scripts; a different core mechanic is a new `resolution` strategy in
 * the engine.
 */

const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'ids are lower-case words joined by hyphens')

export const RESOLUTION_STRATEGIES = ['d20-vs-dc'] as const

export const RulesetSchema = z.object({
  /** How a check is resolved. The engine ships one strategy for now. */
  resolution: z.enum(RESOLUTION_STRATEGIES),
  attributes: z.object({
    list: z.array(z.object({ id, name: z.string() })).min(1),
    min: z.number().int(),
    max: z.number().int(),
    /** The score of an average adult, used for anyone without a stat block yet. */
    average: z.number().int(),
    /** Modifier = floor((score − base) / divisor). */
    modifier: z.object({ base: z.number().int(), divisor: z.number().int().positive() })
  }),
  skills: z
    .array(
      z.object({
        id,
        name: z.string(),
        /** The attribute the skill usually rolls with. */
        attribute: id,
        /** One line for the director: what the skill is for. */
        description: z.string().default('')
      })
    )
    .min(1),
  ranks: z.object({
    max: z.number().int().positive(),
    /** The highest rank allowed up to each level, in rising order; the last entry covers every level above it. */
    capByLevel: z.array(z.object({ upTo: z.number().int().positive(), cap: z.number().int().nonnegative() })).min(1)
  }),
  levels: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
  /** The words the director may use for a check's difficulty, easiest first, and what each means. */
  difficulties: z.array(z.object({ word: z.string().min(1), dc: z.number().int() })).min(1),
  degrees: z.object({
    /** Beat the target by this much or more: a strong success. */
    strongMargin: z.number().int().positive(),
    /** Miss by up to this much: success at a cost. Miss by more: failure. */
    costMargin: z.number().int().nonnegative()
  }),
  criticals: z.object({
    /** A die showing this moves the result one step up… */
    hit: z.number().int(),
    /** …and this, one step down. */
    miss: z.number().int()
  }),
  /**
   * Assists (core rules §1): only companions present help, each when their assist gate (people.gates.assist, shifted
   * by their layers and motives) is met toward whoever rolls and they have at least `minRank` in the skill. The bonus
   * goes by how many help: `bonus[n]` for n helpers, the last entry for more. Never advantage.
   */
  assists: z.object({
    minRank: z.number().int().nonnegative(),
    bonus: z.array(z.number().int().min(0)).min(2)
  }),
  meters: z.object({
    /**
     * The relationship meters every character keeps toward the player and toward each other (relationships §1). Each
     * has word bands, lowest first: prompts and the summary screen show the band a value falls in, never the number.
     */
    list: z
      .array(
        z.object({
          id,
          name: z.string(),
          /** What the meter means, in a few words; prompts use it so the LLM keeps the meters apart. */
          description: z.string(),
          /** From each `from` up to the next band's: lowest first, the first starting at `min`. */
          bands: z.array(z.object({ from: z.number(), word: z.string().min(1) })).min(1)
        })
      )
      .min(1),
    /** Signed: below `neutral` is a real feeling the other way (distrust, disapproval, aversion), not "not much yet". */
    min: z.number(),
    max: z.number(),
    /** No settled feeling either way: where a meter with no value reads. */
    neutral: z.number()
  }),
  /** The words a summary judges each meter's change in, worst to best, and what each moves a meter by. */
  wordScale: z.array(z.object({ word: z.string().min(1), value: z.number() })).min(2),
  relations: z.object({
    /** Where a relation starts when two characters first share a scene: a true stranger. */
    start: z.record(id, z.number())
  }),
  /** How a pack describes people: layers, emotions, gates, motives, growth words, haunt limits (npc design §11). */
  people: PeopleRulesSchema,
  /** Relationship tags (relationships §3). */
  ties: TiesRulesSchema,
  /**
   * The clock (time and travel §2). `morning`: the minute of the day the player wakes after sleep (08:00 is 480,
   * *tune*). `durations`: the words the director says a turn took in, shortest first, each with its minutes (Milestone 6
   * task 2): the LLM says the word, the game moves the clock. A missing or unknown word counts as the shortest.
   */
  clock: z.object({
    morning: z.number().int().min(0).max(1439),
    /**
     * The stay-awake limit (time and travel §2, Milestone 6 task 8; *tune*): minutes awake since the last sleep after
     * which the daily upkeep runs at the next scene end or on the place view, never mid-scene.
     */
    awake: z
      .number()
      .int()
      .min(1)
      .default(20 * 60),
    durations: z.array(z.object({ word: z.string().min(1), minutes: z.number().int().min(1) })).min(1)
  }),
  /**
   * How long getting somewhere takes (time and travel §3, Milestone 6 task 5), in minutes: to another place in the same
   * region (`region`), to a place in another region of the same tier (`tier`), and between tiers from the pack's table
   * of neighbouring tiers (`between`, by the setting's tier ids). Tiers that aren't neighbours add up their hops; a tier
   * with no hop to it can't be reached.
   */
  travel: z.object({
    region: z.number().int().min(0),
    tier: z.number().int().min(0),
    between: z.array(z.object({ tiers: z.tuple([id, id]), minutes: z.number().int().min(1) })).default([])
  }),
  /** The party (party §4): how many companions the player can have at once. */
  party: z.object({ max: z.number().int().min(0) }).default({ max: 3 }),
  /** Accompanying characters (npc design §2, Milestone 6 task 5): how many can go along with the player at once. */
  accompany: z.object({ max: z.number().int().min(0) }).default({ max: 2 }),
  /**
   * Who is in a scene (time and travel §7, Milestone 6 task 6): `cap`, the most people in a scene's cast, the party
   * included (the rest the schedules put there are In the room); `logDays`, how many in-game days a place remembers
   * its walk-ons for (the location log); `endsSoon`, how many minutes before someone's time at a place ends the
   * director is told it ends soon (task 7).
   */
  cast: z
    .object({ cap: z.number().int().min(1), logDays: z.number().int().min(0), endsSoon: z.number().int().min(0).default(15) })
    .default({ cap: 5, logDays: 7, endsSoon: 15 }),
  /**
   * Memory tuning (memory §3, §11): how many memories a character brings to a scene, by tier. A Major Character keeps
   * the same budget in the party or out of it.
   */
  memory: z
    .object({
      recall: z.object({ recurring: z.number().int().min(0), major: z.number().int().min(0) }),
      /** Memories one scene can add, and how many of them the summary may grade Core, by tier (memory §3; milestone 4b). Forced Core memories count toward neither. */
      perScene: z.object({ recurring: z.number().int().min(1), major: z.number().int().min(1) }).default({ recurring: 2, major: 3 }),
      core: z.object({ recurring: z.number().int().min(0), major: z.number().int().min(0) }).default({ recurring: 1, major: 2 }),
      /** The most of the recall slots Core memories take (memory §6), as a share: about half. */
      coreShare: z.number().min(0).max(1).default(0.5),
      /** In-game days unrevisited before a Fleeting memory leaves recall, and before a Normal one steps down to Fleeting (memory §6). */
      fade: z.object({ fleeting: z.number().int().min(1), normal: z.number().int().min(1) }).default({ fleeting: 7, normal: 30 }),
      /**
       * The over-grading guard (memory §4): a Core memory the summary chose is downgraded to Normal when nothing the
       * witness felt in the scene reached this intensity.
       */
      guard: z.number().int().min(1).max(5).default(3),
      /**
       * Consolidation (memory §7; decided 2026-11-13): when a character has at least `min` Normal and Fleeting memories
       * on one subject, older than `days` in-game days, one background call merges them into one memory of at most
       * `words` words.
       */
      consolidate: z
        .object({ min: z.number().int().min(2), days: z.number().int().min(0), words: z.number().int().min(5) })
        .default({ min: 5, days: 14, words: 60 }),
      /**
       * Upgrades (memory §4; tuned 2026-11-15, user, after the bench's long run raised seven of one character's
       * ordinary memories to Core): a revisit counts only when at least `apartDays` in-game days have passed since the last one that counted
       * (or since the memory was made), and a Normal memory becomes Core on its `revisits`-th counted revisit, within the
       * scene's Core limit. Every revisit still restarts the fading clock, and a Fleeting one still becomes Normal.
       */
      upgrade: z.object({ revisits: z.number().int().min(1), apartDays: z.number().int().min(0) }).default({ revisits: 3, apartDays: 7 })
    })
    .default({
      recall: { recurring: 4, major: 8 },
      perScene: { recurring: 2, major: 3 },
      core: { recurring: 1, major: 2 },
      coreShare: 0.5,
      fade: { fleeting: 7, normal: 30 },
      guard: 3,
      consolidate: { min: 5, days: 14, words: 60 },
      upgrade: { revisits: 3, apartDays: 7 }
    }),
  /**
   * Lines the game narrates itself, in the pack's words, with `{name}` for a character's first name. `departure`: a
   * planned departure the turn's kept prose doesn't show (milestone 3.6, task 6a), so nobody vanishes without a word.
   */
  narration: z.object({ departure: z.string().min(1) }),
  /**
   * Codex tuning (lore injection.md §4–5): the most words an entry's full text may have, and the rough token
   * budgets for the scene-scoped and triggered layers (generous starting points, tuned from the bench). `loreLines`,
   * the situation director's lore lines a turn, went with it (Milestone 5 task 9); a ruleset that still sets it loads. The player can override the budgets in Settings
   * (`loreBudgets`); these are the pack's defaults.
   */
  codex: z
    .object({
      fullWords: z.number().int().positive().default(120),
      sceneTokens: z.number().int().min(0).default(1200),
      triggeredTokens: z.number().int().min(0).default(800),
      /**
       * Per character, the extra estimated tokens the director's sheet may spend showing secrets in full rather than as
       * short cues (lore injection.md §7.1). One budget since secrets became one kind (Milestone 6.6 task 3): the sum
       * of the old linked (200) and personal (100) budgets, so no character has less room than before.
       */
      secretTokens: z.number().int().min(0).default(300),
      /** An authored character starting with more secrets than this gets an authoring warning. */
      startingSecrets: z.number().int().min(0).default(3),
      /**
       * How many of a character's held secrets the director's sheet shows: the most recently active, pinned ones
       * counting toward it; the rest are dormant until their keywords or subject come up (milestone 4b, *tune*).
       */
      activeSecrets: z.number().int().min(0).default(3)
    })
    .default({
      fullWords: 120,
      sceneTokens: 1200,
      triggeredTokens: 800,
      secretTokens: 300,
      startingSecrets: 3,
      activeSecrets: 3
    }),
  /**
   * Director briefs (director writer §7, milestone 4a; *tune*): the rough token budget the whole scene's optional
   * detail shares (knowledge, goals, contradictions, history notes, ties to people who aren't here), how many absent
   * people one character and the scene may bring in (relationships §3), and how many names a Major Character's
   * close-ties line holds.
   */
  briefs: z
    .object({
      detailTokens: z.number().int().min(0).default(500),
      absentPerCharacter: z.number().int().min(0).default(3),
      absentPerScene: z.number().int().min(0).default(6),
      closeTies: z.number().int().min(0).default(3)
    })
    .default({ detailTokens: 500, absentPerCharacter: 3, absentPerScene: 6, closeTies: 3 }),
  /**
   * The bookkeeper's records after each turn (milestone 4c; *tune*): the most new details (a price, a time, a place, a
   * name, a promise) it may record from one turn's prose.
   */
  /** The most offers and counteroffers the bookkeeper records in one turn (Milestone 6.5 task 6). */
  bookkeeper: z
    .object({ terms: z.number().int().min(0).default(3), otherFacts: z.number().int().positive().optional() })
    .default({ terms: 3 }),
  /**
   * The `scene` pipeline's gathering (Milestone 5 plan, task 1; *tune*): how many facts one character's pool offers
   * the director in a turn, how many turns back a pressure still counts as recently live, and how many concrete details
   * (a price, a time) the director may add to the pools in a turn (task 4), and how many of the pool's facts and rumors
   * the director's outcome lookup gives in a turn beyond this place's own, which always come (Milestone 6.6 task 5;
   * conditions always come whole with a fact).
   */
  scene: z
    .object({
      factPool: z.number().int().min(1).default(6),
      recentTurns: z.number().int().min(1).default(2),
      details: z.number().int().min(0).default(2),
      outcomeFacts: z.number().int().min(0).default(6),
      /** How many new entries one scene's knowledge audit may add to the pool (Milestone 6.6 task 6b; *tune*). */
      admit: z.number().int().min(0).default(3),
      /**
       * How many lore entries one person's pool offers in a turn, ranked with their knowledge (knowledge pool design §9,
       * decided 2026-12-18; *tune*): naming a faction brings in its ranks and titles too.
       */
      lorePool: z.number().int().min(0).default(2)
    })
    .default({ factPool: 6, recentTurns: 2, details: 2, outcomeFacts: 6, admit: 3, lorePool: 2 })
})
export type Ruleset = z.infer<typeof RulesetSchema>

/** Problems inside a ruleset that its schema can't see: references between its own lists. */
export function rulesetProblems(r: Ruleset): string[] {
  const problems: string[] = []
  const unique = (what: string, ids: string[]) => {
    for (const x of ids.filter((x, i) => ids.indexOf(x) !== i)) problems.push(`${what} "${x}" is defined twice`)
  }
  const attributes = r.attributes.list.map((a) => a.id)
  const meters = r.meters.list.map((m) => m.id)
  unique('attribute', attributes)
  unique(
    'skill',
    r.skills.map((s) => s.id)
  )
  unique(
    'difficulty',
    r.difficulties.map((d) => d.word)
  )
  unique('meter', meters)
  unique(
    'scale word',
    r.wordScale.map((w) => w.word)
  )
  unique(
    'duration word',
    r.clock.durations.map((d) => d.word)
  )
  r.clock.durations.forEach((d, i) => {
    const before = r.clock.durations[i - 1]
    if (before && d.minutes <= before.minutes)
      problems.push(
        `clock.durations: "${d.word}" (${d.minutes} min) isn't longer than "${before.word}" (${before.minutes} min); list them shortest first`
      )
  })
  const hops = new Set<string>()
  for (const { tiers } of r.travel.between) {
    const key = [...tiers].sort().join(' and ')
    if (tiers[0] === tiers[1]) problems.push(`travel.between lists "${tiers[0]}" with itself`)
    else if (hops.has(key)) problems.push(`travel.between lists ${key} twice`)
    hops.add(key)
  }
  for (const s of r.skills) if (!attributes.includes(s.attribute)) problems.push(`skill "${s.id}" uses unknown attribute "${s.attribute}"`)
  if (r.assists.bonus[0] !== 0) problems.push('assists.bonus[0] is for no helpers and must be 0')
  for (const m of meters) if (!(m in r.relations.start)) problems.push(`relations.start has no value for meter "${m}"`)
  for (const m of Object.keys(r.relations.start)) if (!meters.includes(m)) problems.push(`relations.start names unknown meter "${m}"`)
  const inRange = (v: number) => v >= r.meters.min && v <= r.meters.max
  if (r.meters.min >= r.meters.max) problems.push('meters.min is not below meters.max')
  if (!inRange(r.meters.neutral)) problems.push(`meters.neutral ${r.meters.neutral} is outside ${r.meters.min}–${r.meters.max}`)
  for (const [m, v] of Object.entries(r.relations.start))
    if (!inRange(v)) problems.push(`relations.start for "${m}" is outside ${r.meters.min}–${r.meters.max}`)
  for (const m of r.meters.list) {
    if (m.bands[0]!.from !== r.meters.min) problems.push(`meter "${m.id}"'s first band must start at ${r.meters.min}`)
    m.bands.forEach((b, i) => {
      if (!inRange(b.from)) problems.push(`meter "${m.id}"'s band "${b.word}" starts outside ${r.meters.min}–${r.meters.max}`)
      if (i > 0 && b.from <= m.bands[i - 1]!.from)
        problems.push(`meter "${m.id}"'s bands must rise: "${b.word}" starts at or below the one before`)
    })
  }
  if (!r.wordScale.some((w) => w.value === 0)) problems.push('the word scale needs a word worth 0 (no change)')
  if (r.attributes.min > r.attributes.max) problems.push('attributes.min is above attributes.max')
  problems.push(...peopleProblems(r.people, r.ties, meters))
  if (!r.skills.some((s) => s.id === r.people.reading.skill))
    problems.push(`people.reading.skill names unknown skill "${r.people.reading.skill}"`)
  if (r.people.lying && !r.skills.some((s) => s.id === r.people.lying!.skill))
    problems.push(`people.lying.skill names unknown skill "${r.people.lying.skill}"`)
  for (const [level, w] of Object.entries(r.people.reading.difficulty))
    if (!r.difficulties.some((d) => d.word === w)) problems.push(`people.reading.difficulty gives "${level}" the unknown difficulty "${w}"`)
  const upTo = r.people.reading.harderUpTo
  if (upTo && !r.difficulties.some((d) => d.word === upTo)) problems.push(`people.reading.harderUpTo is the unknown difficulty "${upTo}"`)
  for (const [tier, f] of Object.entries(r.people.forms)) {
    if (!['recurring', 'major'].includes(tier)) problems.push(`people.forms names unknown tier "${tier}"`)
    for (const [k, [lo, hi]] of Object.entries({ haunts: f.haunts, axes: f.axes, values: f.values, tells: f.tells }))
      if (lo > hi) problems.push(`people.forms.${tier}.${k} must be low first`)
  }
  if (!r.narration.departure.includes('{name}')) problems.push('narration.departure needs {name}, for who leaves')
  return problems
}

export const meterIds = (r: Ruleset): string[] => r.meters.list.map((m) => m.id)

/** The word band a meter's value falls in (relationships §1); a value outside the range reads as the nearest end. */
export function bandWord(r: Ruleset, meter: string, value: number): string {
  const m = r.meters.list.find((x) => x.id === meter)
  if (!m) return String(value)
  return [...m.bands].reverse().find((b) => value >= b.from)?.word ?? m.bands[0]!.word
}

/** A character's feelings as prompts show them, in bands: "approval: approves; trust: undecided; interest: intrigued". */
export const meterWords = (r: Ruleset, m: Record<string, number>): string =>
  r.meters.list.map((x) => `${x.id}: ${bandWord(r, x.id, m[x.id] ?? r.meters.neutral)}`).join('; ')
export const skillById = (r: Ruleset, id: string) => r.skills.find((s) => s.id === id)
export const difficultyDc = (r: Ruleset, word: string): number | undefined => r.difficulties.find((d) => d.word === word)?.dc

/** The scale word worth nothing: what a summary means when it leaves a meter out. */
export const neutralWord = (r: Ruleset): string => r.wordScale.find((w) => w.value === 0)!.word
