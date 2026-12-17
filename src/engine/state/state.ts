import { emptyKnowledge, emptyNotes } from '@engine/knowledge'
import { knowledgeProblems } from './knowledge'
import type { GameState, Relation } from './schema'
import type { Scene } from './scene'
import { characterById, locationById, placeById, placeOfLocation, type Pack } from '@engine/pack'
import type { SceneSetup } from '@engine/world'
import { defaultFeeling, type Feeling } from '@engine/characters'
import { openingMood } from './days'
import { minutesOf, MINUTES_PER_DAY } from '@engine/time'
import { discover, seenThere } from './discovery'
import { hauntNow } from './schedule'

/** A new game: the test player, everyone's starting feelings, the dice seeded, the clock at the pack's start. */
export function createInitialState(content: Pack, seed: number): GameState {
  const relations: Relation[] = content.characters.flatMap((c) =>
    c.relations.map((r) => ({ from: c.id, to: r.to, tags: r.tags, note: r.note, meters: r.meters }))
  )
  const state: GameState = {
    knowledge: emptyKnowledge(),
    player: content.player,
    // The first day, at the hour the pack opens on (time and travel §2).
    time: minutesOf(content.manifest.start.time),
    startDate: content.manifest.start.date,
    dice: seed >>> 0,
    meters: Object.fromEntries(content.characters.map((c) => [c.id, c.meters])),
    relations,
    playerTies: Object.fromEntries(
      content.characters.flatMap((c) => (c.playerTie ? [[c.id, { tags: c.playerTie.tags, note: c.playerTie.note }]] : []))
    ),
    party: [...content.manifest.start.party],
    memories: [],
    aftermath: [],
    endedFeelings: [],
    secretActivity: {},
    lastSeen: {},
    facts: {},
    // What the player knows of the map at the start (time and travel §3), with their home's place.
    discovered: [],
    knownHaunts: {},
    // Where the opening scene is (time and travel §3).
    at: placeOfLocation(content, content.manifest.start.location)?.id ?? '',
    accompanying: [],
    // The player woke on the first day's morning, or the morning before when the game opens earlier (task 8).
    awake: wokeBefore(content, minutesOf(content.manifest.start.time)),
    upkept: wokeBefore(content, minutesOf(content.manifest.start.time)),
    named: [],
    locationLog: [],
    scene: null
  }
  const home = content.player.home ? placeOfLocation(content, content.player.home)?.id : undefined
  return discover(state, [...content.manifest.start.known, ...(home ? [home] : [])])
}

/** Whether someone's haunt puts them at a scene file's place now (Milestone 6 task 7). */
function hauntAtPlace(content: Pack, state: GameState, id: string, locationId: string): boolean {
  const place = placeOfLocation(content, locationId)?.id
  return !!place && hauntNow(content, state, id)?.location === place
}

/** The last morning at or before a time: when someone who slept the night before woke. */
const wokeBefore = (content: Pack, time: number): number => {
  const morning = Math.floor(time / MINUTES_PER_DAY) * MINUTES_PER_DAY + content.ruleset.clock.morning
  return morning <= time ? morning : morning - MINUTES_PER_DAY
}

/** What a character brings into a scene: the mood they arrive in, comfort afresh, a neutral face and their meters. */
function arrival(content: Pack, state: GameState, id: string, company: string[]) {
  const c = characterById(content, id)
  if (!c) throw new Error(`Unknown character "${id}"`)
  return { id, mood: openingMood(content, state, id, company) ?? defaultFeeling(content.ruleset, c), meters: state.meters[id]! }
}

/**
 * Opens a scene at a location with the given cast. Each mood is the strongest active aftermath or feeling toward someone
 * here (`openingMood`), else the card's default; comfort starts afresh, since it is about the place and the company
 * (milestone 4b). `id` names the
 * scene in logs; the app passes a unique one, and the default (from the game clock) is enough for tests and the bench.
 * `inRoom`: those the schedules put here over the cast cap (Milestone 6 task 6), who aren't in the cast. `scheduled`:
 * the schedules run during the scene (task 7), for scenes in play; a bench scenario's fixed cast leaves it off.
 */
export function startScene(
  content: Pack,
  state: GameState,
  locationId: string,
  cast: string[],
  id = `scene-${state.time}`,
  setup?: SceneSetup,
  inRoom: string[] = [],
  scheduled = false
): GameState {
  const location = locationById(content, locationId)
  if (!location) throw new Error(`Unknown location "${locationId}"`)
  const arriving = cast.map((who) => arrival(content, state, who, cast))
  const scene: Scene = {
    evidence: emptyNotes(),
    id,
    locationId,
    cast,
    walkOns: location.walkOns.map((w) => w.id),
    turns: [],
    summary: '',
    moods: Object.fromEntries(arriving.flatMap((a): [string, Feeling][] => (a.mood ? [[a.id, a.mood]] : []))),
    comfort: Object.fromEntries(arriving.map((a) => [a.id, 3])),
    expressions: Object.fromEntries(arriving.map((a) => [a.id, 'neutral'])),
    inRoom: inRoom.filter((id) => !cast.includes(id)),
    departed: [],
    presence: Object.fromEntries(cast.map((who) => [who, [{ joined: 0 }]])),
    moves: [],
    ended: false,
    offered: false,
    baseline: Object.fromEntries(arriving.map((a) => [a.id, a.meters])),
    told: [],
    terms: [],
    tells: [],
    pendingTies: [],
    answered: [],
    peaks: Object.fromEntries(arriving.flatMap((a): [string, number][] => (a.mood ? [[a.id, a.mood.intensity]] : []))),
    tieEvents: [],
    scheduled,
    hauntsHere: cast.filter((id) => hauntAtPlace(content, state, id, locationId)),
    staying: {},
    arrivals: [],
    ...(setup && { setup })
  }
  // Being here discovers the place, and meeting someone at their haunt makes it known (Milestone 6 task 4). The player
  // is where the scene is (task 5).
  const place = placeOfLocation(content, locationId)?.id
  return seenThere(content, discover({ ...state, ...(place && { at: place }), scene }, place ? [place] : []), cast, locationId)
}

/**
 * Someone joins the scene in progress (Milestone 6 task 0b.9, for task 7's arrivals and task 5's moves): set up as
 * `startScene` sets up its cast, with a mood from their feelings toward whoever is here now, and their stay begun at
 * the turns played so far. Someone who left and comes back starts a new stay; their meters at the scene's start stand.
 * Someone already here is left as they are.
 */
export function joinScene(content: Pack, state: GameState, id: string): GameState {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const here = scene.cast.filter((x) => !scene.departed.includes(x))
  if (here.includes(id)) return state
  const a = arrival(content, state, id, [...here, id])
  const joined: GameState = {
    ...state,
    scene: {
      ...scene,
      cast: scene.cast.includes(id) ? scene.cast : [...scene.cast, id],
      inRoom: scene.inRoom.filter((x) => x !== id),
      hauntsHere:
        hauntAtPlace(content, state, id, scene.locationId) && !scene.hauntsHere.includes(id) ? [...scene.hauntsHere, id] : scene.hauntsHere,
      departed: scene.departed.filter((x) => x !== id),
      moods: a.mood ? { ...scene.moods, [id]: a.mood } : scene.moods,
      comfort: { ...scene.comfort, [id]: 3 },
      expressions: { ...scene.expressions, [id]: 'neutral' },
      baseline: { [id]: a.meters, ...scene.baseline },
      peaks: a.mood ? { ...scene.peaks, [id]: Math.max(scene.peaks[id] ?? 0, a.mood.intensity) } : scene.peaks,
      presence: { ...scene.presence, [id]: [...(scene.presence[id] ?? []), { joined: scene.turns.length }] }
    }
  }
  return seenThere(content, joined, [id], scene.locationId)
}

/** Whether a character was here for a turn, by its index in the scene: always, for someone with no record of stays. */
export function sawTurn(scene: Scene, id: string, index: number): boolean {
  const stays = scene.presence[id]
  return !stays || stays.some((s) => s.joined <= index && (s.left === undefined || index < s.left))
}

/**
 * Whether a saved game still fits the content it is loaded with: every character, place and walk-on it names must
 * exist. Empty when it does. A save that doesn't fit is refused rather than patched (no backwards compatibility).
 */
export function stateProblems(content: Pack, state: GameState): string[] {
  const known = new Set(content.characters.map((c) => c.id))
  const problems: string[] = knowledgeProblems(content, state)
  const unknown = (what: string, id: string) => {
    if (!known.has(id)) problems.push(`${what} names unknown character "${id}"`)
  }
  for (const id of Object.keys(state.meters)) unknown('meters', id)
  // Meters must be the ruleset's: a save from a pack version with other meters doesn't fit.
  const meterIds = content.ruleset.meters.list
    .map((m) => m.id)
    .sort()
    .join(',')
  const fits = (m: Record<string, number>) => Object.keys(m).sort().join(',') === meterIds
  if (!Object.values(state.meters).every(fits) || !state.relations.every((r) => fits(r.meters))) {
    problems.push(`its relationship meters aren't this pack's (${meterIds.replaceAll(',', ', ')})`)
  }
  for (const [skill] of Object.entries(state.player.stats.skills)) {
    if (!content.ruleset.skills.some((s) => s.id === skill)) problems.push(`the player has unknown skill "${skill}"`)
  }
  for (const id of state.party) {
    unknown('the party', id)
    const c = characterById(content, id)
    if (c && c.tier !== 'major') problems.push(`the party has "${id}", who isn't a Major Character`)
  }
  const tags = content.ruleset.ties.tags.map((t) => t.id)
  for (const id of Object.keys(state.playerTies)) unknown('a tie to the player', id)
  for (const t of [...state.relations.flatMap((r) => r.tags), ...Object.values(state.playerTies).flatMap((p) => p.tags)]) {
    if (!tags.includes(t.tag)) problems.push(`a relationship uses unknown tag "${t.tag}"`)
  }
  // The same limit the pack check holds authored ties to (relationships §3), so a save can't carry more.
  for (const r of state.relations)
    if (r.tags.length > content.ruleset.ties.max)
      problems.push(`${r.from} holds ${r.tags.length} tags toward ${r.to}; the most is ${content.ruleset.ties.max}`)
  for (const r of state.relations) {
    unknown('a relation', r.from)
    unknown('a relation', r.to)
  }
  for (const m of state.memories) unknown('a memory', m.owner)
  for (const a of state.aftermath) {
    unknown('a feeling', a.owner)
    if (a.toward && a.toward !== 'player') unknown('a feeling', a.toward)
  }
  for (const id of Object.keys(state.lastSeen)) unknown('last seen', id)
  for (const id of state.named) unknown('named', id)
  for (const id of Object.keys(state.facts)) unknown('facts', id)
  const locations = new Set(content.codex.filter((e) => e.kind === 'location').map((e) => e.id))
  for (const id of state.discovered) if (!locations.has(id)) problems.push(`it has discovered unknown location "${id}"`)
  for (const [id, indices] of Object.entries(state.knownHaunts)) {
    unknown('a known haunt', id)
    const count = characterById(content, id)?.haunts.length ?? 0
    if (indices.some((i) => i >= count)) problems.push(`it knows a haunt of "${id}" their card doesn't have`)
  }
  for (const e of state.locationLog) if (!placeById(content, e.place)) problems.push(`the location log names unknown place "${e.place}"`)
  const at = placeById(content, state.at)
  if (!at?.location) problems.push(`the player is at "${state.at}", which isn't a place with a scene file`)
  for (const a of state.accompanying) {
    unknown('accompanying', a.id)
    if (state.party.includes(a.id)) problems.push(`"${a.id}" is both in the party and accompanying`)
  }
  const scene = state.scene
  if (scene) {
    const location = locationById(content, scene.locationId)
    if (!location) problems.push(`the scene is at unknown location "${scene.locationId}"`)
    for (const id of [...scene.cast, ...scene.departed, ...scene.inRoom]) unknown('the scene', id)
    for (const id of scene.walkOns) if (!location?.walkOns.some((w) => w.id === id)) problems.push(`the scene has unknown walk-on "${id}"`)
  }
  return [...new Set(problems)]
}
