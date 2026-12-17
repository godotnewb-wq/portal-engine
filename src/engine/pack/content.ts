import { EntrySchema, type Entry } from '@engine/knowledge'
import { factProblems } from './facts'
import { z } from 'zod'
import {
  cardShapeProblems,
  CharacterSchema,
  PlayerSchema,
  type Character,
  type CharacterFile,
  type Meters,
  type Player
} from '@engine/characters'
import { rankCap, RulesetSchema, rulesetProblems, type Ruleset, type StatBlock } from '@engine/rules'
import {
  MAX_LOCATION_LAYER,
  buildCodex,
  canonNames,
  codexProblems,
  codexWarnings,
  entryById,
  mayHold,
  type CodexEntry,
  type CodexFile,
  type Knower
} from '@engine/codex'
import {
  LocationSchema,
  routeProblems,
  SettingSchema,
  settingProblems,
  speciesById,
  factionById,
  tierById,
  STANCE_LEVEL_COUNT,
  type Location,
  type Setting
} from '@engine/world'
import { firstName } from '@engine/core'
import { ENGINE_VERSION, PackManifestSchema, satisfies, type PackManifest } from './manifest'
import { cardProblems, cardFormProblems, tieProblems } from './cards'

/**
 * The pack's own words for things the engine says to the LLM or the player (`setting/phrases.json`): phrases its prose
 * over-uses, the words for the five stance levels, words that suggest prose is stating a stance, and the generic words
 * the name check ignores when comparing names.
 */
export const PhrasesSchema = z
  .object({
    overused: z.array(z.string().min(1)).default([]),
    /** Warmest first, exactly five when the setting has stances. */
    stanceWords: z.array(z.string().min(1)).default([]),
    stanceWarnings: z.array(z.string().min(1)).default([]),
    genericWords: z.array(z.string().min(1)).default([])
  })
  .strict()
  .default({ overused: [], stanceWords: [], stanceWarnings: [], genericWords: [] })
export type Vocabulary = Omit<z.infer<typeof PhrasesSchema>, 'overused'>

/** Everything one game is played with: a loaded, validated pack. */
export interface Pack {
  knowledge?: readonly Entry[]
  manifest: PackManifest
  ruleset: Ruleset
  setting: Setting
  /** The always-on world primer every scene prompt opens with. */
  primer: string
  /** Tone and style notes for the writer, in the pack's own words. */
  tone: string
  /** Phrases this world's prose over-uses, on top of the engine's own list. */
  phrases: string[]
  /** Stance words, stance warnings and generic words, from the same file. */
  vocabulary: Vocabulary
  /** Lore entries, from `codex/` (lore injection.md). */
  codex: CodexEntry[]
  characters: Character[]
  locations: Location[]
  player: Player
}

/** A pack's files as read from disk, before anything is checked. Each named so problems can say where they are. */
export interface PackFiles {
  facts?: { file: string; data: unknown }[]
  manifest: unknown
  ruleset: unknown
  setting: unknown
  primer: string
  tone: string
  phrases?: unknown
  player: unknown
  characters: { file: string; data: unknown }[]
  locations: { file: string; data: unknown }[]
  /** Every `.md` file under `codex/`, by path relative to it. */
  codex: CodexFile[]
}

export type BuiltPack =
  /** `warnings`: what doesn't stop the pack but should be fixed, e.g. a card whose trade fills it (`cardShapeProblems`). */
  | { ok: true; pack: Pack; warnings: string[] }
  /** The manifest is kept when it reads, so a pack picker can still show which pack is broken. */
  | { ok: false; problems: string[]; manifest?: PackManifest }

function parse<S extends z.ZodType>(schema: S, file: string, data: unknown, problems: string[]): z.infer<S> | undefined {
  const parsed = schema.safeParse(data)
  if (parsed.success) return parsed.data
  for (const i of parsed.error.issues) problems.push(`${file}: ${i.path.join('.') || '(root)'}: ${i.message}`)
  return undefined
}

/**
 * The one step that turns a pack's files into a pack (architecture §12: overlays will slot in before it): every file
 * against its schema, then the ruleset and setting against themselves, then the content against both.
 */
export function buildPack(files: PackFiles): BuiltPack {
  const problems: string[] = []
  const manifest = parse(PackManifestSchema, 'pack.json', files.manifest, problems)
  const ruleset = parse(RulesetSchema, 'ruleset/ruleset.json', files.ruleset, problems)
  const setting = parse(SettingSchema, 'setting/setting.json', files.setting, problems)
  const words = parse(PhrasesSchema, 'setting/phrases.json', files.phrases, problems)
  const player = parse(PlayerSchema, 'player.json', files.player, problems)
  const characters = files.characters.flatMap((f) => parse(CharacterSchema, `characters/${f.file}`, f.data, problems) ?? [])
  const locations = files.locations.flatMap((f) => parse(LocationSchema, `locations/${f.file}`, f.data, problems) ?? [])
  const knowledge = (files.facts ?? []).flatMap((f) => parse(z.array(EntrySchema).min(1), 'facts/' + f.file, f.data, problems) ?? [])
  const codex = buildCodex(files.codex)
  problems.push(...codex.problems)
  if (manifest && !satisfies(ENGINE_VERSION, manifest.engine))
    problems.push(`pack.json: needs engine ${manifest.engine}; this is ${ENGINE_VERSION}`)
  if (ruleset) problems.push(...rulesetProblems(ruleset).map((p) => `ruleset/ruleset.json: ${p}`))
  if (setting) problems.push(...settingProblems(setting).map((p) => `setting/setting.json: ${p}`))
  if (!files.primer.trim()) problems.push('setting/primer.md: missing or empty')
  if (problems.length > 0 || !manifest || !ruleset || !setting || !player || !words)
    return { ok: false, problems, ...(manifest && { manifest }) }

  const { overused, ...vocabulary } = words
  const pack: Pack = {
    manifest,
    ruleset,
    setting,
    primer: files.primer.trim(),
    tone: files.tone.trim(),
    phrases: overused,
    vocabulary,
    codex: codex.entries,
    knowledge,
    characters: characters.map((c) => withSecretTexts(c, codex.entries, knowledge)),
    locations,
    player
  }
  const cross = packProblems(pack)
  return cross.length > 0
    ? { ok: false, problems: cross, manifest }
    : {
        ok: true,
        pack,
        warnings: pack.characters.flatMap((c) =>
          cardShapeProblems(
            c,
            worldNames(pack),
            knowledge.filter((e) => !e.topic && e.audience.people.includes(c.id))
          ).map((p) => `characters: ${p}`)
        )
      }
}

/**
 * A linked secret's text, resolved from the codex so every system that reads secrets sees the fact with the holder's
 * part and feelings: one fact, one home (lore injection.md §7.1). A broken pointer is reported by `packProblems`.
 */
/** Ends a piece of text as a sentence, so pieces joined into one prompt line stay readable. */
const sentence = (t: string) => {
  const s = t.trim()
  return /[.!?]["'’”)]?$/.test(s) ? s : `${s}.`
}

export function withSecretTexts(c: CharacterFile, codex: CodexEntry[], knowledge: readonly Entry[] = []): Character {
  // Keep the existing secret consumers on a derived view until the full keeper integration.
  const held = (c.keeping ?? []).map((k) => {
    const e = knowledge.find((x) => x.id === k.entry)
    const who = firstName(c.name)
    const text =
      e && k.role && k.angle
        ? `${who}'s part: ${sentence(k.role)} ${sentence(e.text)} How ${who} feels about it: ${sentence(k.angle)}`
        : (e?.text ?? '')
    return { ...k, id: k.id ?? k.entry, text, summary: e?.short, keywords: e?.keywords, topic: e?.topic }
  })
  return {
    ...c,
    secrets: [
      ...held,
      ...c.secrets.map((s) => {
        if (!s.codex) return { ...s, text: s.text! }
        const fact = entryById(codex, s.codex)?.full ?? `(missing codex secret "${s.codex}")`
        const who = firstName(c.name)
        return { ...s, text: `${who}'s part: ${sentence(s.role!)} ${sentence(fact)} How ${who} feels about it: ${sentence(s.angle!)}` }
      })
    ]
  }
}

/** A character as the knowledge filter sees them. */
export const knowerOf = (c: Character): Knower => ({
  id: c.id,
  name: c.name,
  species: c.species,
  ...(c.faction && { faction: c.faction }),
  ...(c.level && { level: c.level }),
  ...(c.occupation && { occupation: c.occupation }),
  holds: c.secrets.flatMap((s) => (s.codex ? [s.codex] : []))
})

function meterProblems(r: Ruleset, what: string, meters: Meters): string[] {
  const ids = r.meters.list.map((m) => m.id)
  return [
    ...ids.filter((m) => !(m in meters)).map((m) => `${what} has no "${m}" meter`),
    ...Object.keys(meters)
      .filter((m) => !ids.includes(m))
      .map((m) => `${what} has unknown meter "${m}"`),
    ...Object.entries(meters)
      .filter(([, v]) => v < r.meters.min || v > r.meters.max)
      .map(([m, v]) => `${what}'s ${m} ${v} is outside ${r.meters.min}–${r.meters.max}`)
  ]
}

function statProblems(r: Ruleset, who: string, stats: StatBlock): string[] {
  const problems: string[] = []
  const attributes = r.attributes.list.map((a) => a.id)
  for (const a of attributes) if (!(a in stats.attributes)) problems.push(`${who} has no "${a}" attribute`)
  for (const [a, v] of Object.entries(stats.attributes)) {
    if (!attributes.includes(a)) problems.push(`${who} has unknown attribute "${a}"`)
    else if (v < r.attributes.min || v > r.attributes.max)
      problems.push(`${who}'s ${a} ${v} is outside ${r.attributes.min}–${r.attributes.max}`)
  }
  if (stats.level < r.levels.min || stats.level > r.levels.max)
    problems.push(`${who}'s level ${stats.level} is outside ${r.levels.min}–${r.levels.max}`)
  for (const [skill, rank] of Object.entries(stats.skills)) {
    if (!r.skills.some((s) => s.id === skill)) problems.push(`${who} has unknown skill "${skill}"`)
    else if (rank > rankCap(r, stats.level)) problems.push(`${who}'s ${skill} rank ${rank} is above the cap for level ${stats.level}`)
  }
  return problems
}

/**
 * Things worth an author's look that don't stop a pack loading: stance words in codex text, and an authored character
 * starting with more secrets than the ruleset's `codex.startingSecrets`, since each one adds to the director's sheet
 * (lore injection.md §7.1).
 */
export function packWarnings(pack: Pack): string[] {
  const most = pack.ruleset.codex.startingSecrets
  return [
    ...codexWarnings(pack.codex, pack.vocabulary),
    ...pack.characters
      .filter((c) => c.secrets.length > most)
      .map((c) => `${c.id} starts with ${c.secrets.length} secrets; more than ${most} crowds the director's sheet`)
  ]
}

/**
 * Problems that span files: duplicate ids, references to people, places, tiers, species, factions, skills or meters
 * the pack doesn't define, ranks above what a level allows, and an opening scene that can't start. Empty when sound.
 */
export function packProblems(pack: Pack): string[] {
  const { ruleset: r, setting: s } = pack
  const problems: string[] = factProblems(pack)
  const ids = new Set<string>()
  const seen = (kind: string, id: string) => {
    if (ids.has(id)) problems.push(`${kind} id "${id}" is used twice`)
    ids.add(id)
  }
  for (const c of pack.characters) seen('character', c.id)
  for (const l of pack.locations) {
    seen('location', l.id)
    for (const w of l.walkOns) seen(`walk-on in ${l.id}`, w.id)
  }
  const characters = new Set(pack.characters.map((c) => c.id))
  const species = (who: string, id: string) => {
    if (!speciesById(s, id)) problems.push(`${who} is of unknown species "${id}"`)
  }

  for (const c of pack.characters) {
    species(c.id, c.species)
    if (c.faction && !factionById(s, c.faction)) problems.push(`${c.id} belongs to unknown faction "${c.faction}"`)
    if (c.level && !c.faction) problems.push(`${c.id} has a faction level but no faction`)
    if (c.rank && !c.level) problems.push(`${c.id} has a rank title but no faction level`)
    for (const sec of c.secrets) {
      if (!sec.codex) continue
      const e = entryById(pack.codex, sec.codex)
      if (!e) problems.push(`${c.id}'s secret "${sec.id}" points to unknown codex entry "${sec.codex}"`)
      else if (e.knowledge !== 'secret') problems.push(`${c.id}'s secret "${sec.id}" points to "${sec.codex}", which isn't a secret entry`)
      else if (!mayHold(s, e, knowerOf(c))) problems.push(`${c.id} can't hold "${sec.codex}": not among who may know it`)
    }
    problems.push(...meterProblems(r, c.id, c.meters))
    problems.push(...cardProblems(r, pack.codex, c))
    problems.push(...cardFormProblems(r, c))
    if (c.stats) problems.push(...statProblems(r, c.id, c.stats))
    for (const rel of c.relations) {
      if (!characters.has(rel.to)) problems.push(`${c.id} has a relation to unknown character "${rel.to}"`)
      if (rel.to === c.id) problems.push(`${c.id} has a relation to themself`)
      problems.push(...meterProblems(r, `${c.id}'s relation to ${rel.to}`, rel.meters))
    }
  }
  problems.push(...tieProblems(r, pack.characters))
  for (const l of pack.locations) {
    if (!tierById(s, l.tier)) problems.push(`${l.id} is in unknown tier "${l.tier}"`)
    for (const w of l.walkOns) species(`walk-on ${w.id} in ${l.id}`, w.species)
  }
  species('the player', pack.player.species)

  const stanceWords = pack.vocabulary.stanceWords
  if (s.stances.length > 0 && stanceWords.length !== STANCE_LEVEL_COUNT)
    problems.push(`setting/phrases.json: stanceWords needs exactly ${STANCE_LEVEL_COUNT} words, warmest first, for the setting's stances`)
  for (const st of s.stances)
    if (!stanceWords.includes(st.stance))
      problems.push(`setting/setting.json: the stance from "${st.from}" toward "${st.toward}" is "${st.stance}", which isn't a stance word`)
  for (const e of pack.codex.filter((e) => e.cap !== undefined)) {
    const holders = pack.characters.filter((c) => c.secrets.some((x) => x.codex === e.id))
    if (holders.length > e.cap!)
      problems.push(`codex/${e.file}: ${holders.length} characters hold it (${holders.map((c) => c.id).join(', ')}); the cap is ${e.cap}`)
  }
  problems.push(
    ...codexProblems(pack.codex, {
      setting: s,
      characterIds: [...characters],
      locations: pack.locations,
      fullWords: r.codex.fullWords,
      stanceWarnings: pack.vocabulary.stanceWarnings
    })
  )
  problems.push(...statProblems(r, 'the player', pack.player.stats))

  const start = pack.manifest.start
  if (!pack.locations.some((l) => l.id === start.location))
    problems.push(`pack.json: the opening scene is at unknown location "${start.location}"`)
  for (const id of start.cast) if (!characters.has(id)) problems.push(`pack.json: the opening cast names unknown character "${id}"`)
  const codexLocations = new Set(pack.codex.filter((e) => e.kind === 'location').map((e) => e.id))
  for (const id of start.known)
    if (!codexLocations.has(id)) problems.push(`pack.json: the player starts knowing "${id}", which isn't a codex location`)
  // Every place can host a scene (Milestone 6 task 3; time and travel §5): each layer 3 codex location has a scene file.
  // A scene file's place is its region and its own id (`placeIdOf`, which lives with the places and imports this file).
  const placeOf = (l: Location) => (l.parent ? `${l.parent}.${l.id}` : undefined)
  const withScene = new Set(pack.locations.map(placeOf))
  for (const e of pack.codex)
    if (e.kind === 'location' && e.layer === MAX_LOCATION_LAYER && !withScene.has(e.id))
      problems.push(`codex: the place "${e.id}" has no scene file in locations/`)
  const home = pack.player.home
  if (home !== undefined) {
    const at = pack.locations.find((l) => l.id === home)
    if (!at) problems.push(`player.json: home "${home}" isn't a scene file`)
    else if (!codexLocations.has(placeOf(at) ?? '')) problems.push(`player.json: home "${home}" isn't at a codex place`)
  }
  // Places that move (Milestone 6 task 5b): every stop is a scene file at a codex place, and a held setup names stops.
  const sceneIds = new Set(pack.locations.map((l) => l.id))
  for (const l of pack.locations) {
    if (!l.route) continue
    for (const p of routeProblems(l.route, sceneIds)) problems.push(`locations/${l.id}.json: route: ${p}`)
    for (const st of l.route.stops) {
      const at = pack.locations.find((x) => x.id === st.place)
      if (at && !codexLocations.has(placeOf(at) ?? ''))
        problems.push(`locations/${l.id}.json: route stop "${st.place}" isn't at a codex place`)
      if (at?.route) problems.push(`locations/${l.id}.json: route stop "${st.place}" is a place that moves`)
    }
  }
  const held = start.setup?.held
  if (held) {
    const route = pack.locations.find((l) => l.id === start.location)?.route
    const stops = 'at' in held ? [held.at] : held.between
    if (!route) problems.push(`pack.json: the opening setup holds "${start.location}" still, which isn't a place that moves`)
    else
      for (const id of stops)
        if (!route.stops.some((x) => x.place === id))
          problems.push(`pack.json: the opening setup holds it at "${id}", which isn't one of its stops`)
  }
  // The travel table names tiers (Milestone 6 task 5): each must be a tier on the map.
  for (const { tiers } of pack.ruleset.travel.between)
    for (const t of tiers)
      if (!codexLocations.has(`location.${t}`)) problems.push(`ruleset: travel.between names "${t}", which isn't a tier in the codex`)
  const max = pack.ruleset.party.max
  if (start.party.length > max) problems.push(`pack.json: the starting party has ${start.party.length} members; the ruleset allows ${max}`)
  for (const id of start.party) {
    const c = pack.characters.find((x) => x.id === id)
    if (!c) problems.push(`pack.json: the starting party names unknown character "${id}"`)
    else {
      if (c.tier !== 'major') problems.push(`pack.json: party member "${id}" must be a Major Character`)
      if (!c.stats) problems.push(`pack.json: party member "${id}" needs a stat block`)
      if (!start.cast.includes(id)) problems.push(`pack.json: party member "${id}" must be in the opening cast`)
    }
  }
  return problems
}

/**
 * The pack's characters and scene files by id, built the first time a pack is looked into. A pack is read-only once
 * loaded, so the index never goes stale; held weakly, it goes when the pack does.
 */
const indexes = new WeakMap<Pack, { characters: Map<string, Character>; locations: Map<string, Location> }>()
function indexOf(pack: Pack) {
  let index = indexes.get(pack)
  if (!index) {
    index = { characters: new Map(pack.characters.map((c) => [c.id, c])), locations: new Map(pack.locations.map((l) => [l.id, l])) }
    indexes.set(pack, index)
  }
  return index
}

export const characterById = (pack: Pack, id: string): Character | undefined => indexOf(pack).characters.get(id)
export const locationById = (pack: Pack, id: string): Location | undefined => indexOf(pack).locations.get(id)

/**
 * The world's names, as a card or a line might use them: the codex's names and aliases, places, factions, the cast and the
 * player, each full name and first name. A name in a line is a fact of this world (writing issue 2, 2026-11-25).
 */
export function worldNames(pack: Pick<Pack, 'codex' | 'locations' | 'characters' | 'player' | 'setting'>): string[] {
  const people = [...pack.characters.map((c) => c.name), pack.player.name]
  return [
    ...new Set([
      ...canonNames(pack.codex),
      ...pack.locations.map((l) => l.name),
      ...pack.setting.factions.map((f) => f.name),
      ...people,
      ...people.map(firstName)
    ])
  ]
}
