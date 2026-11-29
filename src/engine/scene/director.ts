import { firstName } from '@engine/core'
import type { Character } from '@engine/characters'
import type { GameState, Scene, Turn } from '@engine/state'
import { type Ruleset } from '@engine/rules'
import { characterById, locationById, type Pack } from '@engine/pack'
import { recall } from '@engine/memory'
import { tokensOf } from '@engine/codex'
import { tierById } from '@engine/world'
import { sceneFacts } from './facts'
import { presentCast, silence } from './planShape'
import { turnLore, type TurnLore } from './lore'
import { cueSecretLine, fullSecretLine, type SecretShown } from './secrets'
import { willingHelpers, wouldDisclose } from './resolve'
import { childGuard } from './guard'
import { recurringLines, selectDetails, type BriefDetail, type Briefs } from './brief'
import { claimLines } from './writer'

/**
 * The shades by family for the director, words only (milestone 4c trim): the usual intensities are left to the game,
 * which marks one outside them, so the list costs less on every turn.
 */
export const shadeNames = (r: Ruleset): string =>
  r.people.emotions.families
    .map(
      (f) =>
        `${f.name.toLowerCase()}${f.moodOnly ? ' (in the moment only)' : ''}: ${r.people.emotions.shades
          .filter((x) => x.families.includes(f.id))
          .map((x) => x.word)
          .join(', ')}`
    )
    .join('; ')

/** How many past turns go into prompts verbatim; older ones live in the running summary. */
export const RECENT_TURNS = 3

/** How the director's sheet names a tier. */
const TIER_WORDS: Record<Character['tier'], string> = { recurring: 'recurring character', major: 'major character' }

/**
 * Every present character's brief for this turn (director writer §7): the always-on part, the 3.5 secret display, and
 * the optional detail chosen for this turn under the shared budget, with the trace of what was chosen and why.
 */
export function buildBriefs(content: Pack, state: GameState, input: string, lore: TurnLore = turnLore(content, state, input)): Briefs {
  const present = presentCast(state.scene!)
  const { details, trace } = selectDetails(content, state, input)
  const sheets: Record<string, string> = {}
  const recurring: Record<string, number> = {}
  const memories: Record<string, number> = {}
  const recalled: Record<string, string[]> = {}
  for (const id of present) {
    const c = characterById(content, id)
    if (!c) continue
    const own = details.filter((d) => d.owner === id)
    sheets[id] = sheet(content, state, c, lore.secrets, own)
    recurring[id] = tokensOf(sheet(content, state, c, lore.secrets, []))
    const line = rememberedLine(content, state, c)
    if (line) memories[id] = tokensOf(line)
    const ids = recall(content.ruleset, state, c).map((m) => m.id)
    if (ids.length > 0) recalled[id] = ids
  }
  // Always set, even empty, so a log without it is known to be older than milestone 4d.
  return { sheets, details, trace: { ...trace, recurring, memories, recalled } }
}

/** What both directors are shown about the world, the place and the people, after their rules (director writer §7). */
export function directorContext(content: Pack, state: GameState, lore: TurnLore, briefs: Briefs): string[] {
  const scene = state.scene!
  const location = locationById(content, scene.locationId)!
  const cast = presentCast(scene).map((id) => characterById(content, id)!)
  const walkOns = location.walkOns.filter((w) => scene.walkOns.includes(w.id))
  const player = state.player
  const facts = sceneFacts(content, state)
  return [
    `# World: ${content.setting.name}\n${lore.stage.text}`,
    content.tone && `# Tone\n${content.tone}`,
    [
      `# Location: ${location.name} (${tierById(content.setting, location.tier)?.name ?? location.tier}, ${location.district})`,
      location.description,
      `Details: ${[...location.texture.sights, ...location.texture.sounds, ...location.texture.smells].join('; ')}`,
      ...facts.filter((f) => f.kind === 'place').map((f) => `- [${f.id}] ${f.text}`)
    ].join('\n'),
    lore.layers.scene.text && `# Lore of this place and the people here (background, not things to recite)\n${lore.layers.scene.text}`,
    walkOns.length > 0 &&
      `# Walk-ons\n${walkOns.map((w) => `- ${w.label}${w.name ? ` (${w.name})` : ''} [id: ${w.id}]: ${w.species}; ${w.look}; ${w.manner}; ${w.role}`).join('\n')}`,
    `# The player: ${player.name} (${player.species}, ${player.pronouns})\n${player.appearance}. ${player.background}`,
    `# Characters present\n${cast.map((c) => briefs.sheets[c.id]).join('\n\n')}`,
    childGuard(content, state)
  ].filter((x): x is string => !!x)
}

/**
 * What both directors are told about where the scene stands, before their own sections and the player's words: earlier
 * in the scene, the last turns, what has been said and claimed, who has spoken, the player's backing, lore come up.
 */
export function sceneSoFar(content: Pack, state: GameState, lore: TurnLore): { before: string[]; after: string[] } {
  const scene = state.scene!
  const present = presentCast(scene)
  const player = state.player
  const facts = sceneFacts(content, state)
  const quiet = silence(scene)
  const recent = scene.turns.slice(-RECENT_TURNS)
  const said = facts.filter((f) => f.kind === 'said' || scene.told.includes(f.id))
  const claims = claimLines(content, state)
  // The assist gate in words (core rules §1): which companions present would back the player up, never the numbers.
  const willing = willingHelpers(content, state, 'player')
  const backing = state.party
    .filter((id) => present.includes(id))
    .map((id) => `${speakerName(content, id)} ${willing.includes(id) ? 'would back the player up.' : "won't lift a finger."}`)
  const before = [
    // Where everyone was when the scene opened (Milestone 5 task 8), so the plan keeps people where they are.
    scene.opening && scene.opening.length > 0 && `# How the scene opened\n${scene.opening.map((b) => b.text).join('\n')}`,
    scene.summary && `# Earlier in the scene\n${scene.summary}`,
    recent.length > 0 ? `# Last turns\n${recent.map((t) => turnText(content, player.name, t)).join('\n\n')}` : '# The scene opens now.',
    cutIn(content, state) && `# Cut in\n${cutIn(content, state)}`,
    said.length > 0
      ? `# Already said on screen (anyone present can use these)\n${said.map((f) => `- [${f.id}] ${f.text}`).join('\n')}`
      : '# Nothing has been said on screen yet.',
    claims.length > 0 && `# Claimed but never confirmed (claims, not facts: anyone may doubt or deny them)\n${claims.join('\n')}`,
    `# Turns since each last spoke\n${present.map((id) => `${id}: ${quiet[id]}`).join(', ')}`,
    backing.length > 0 && `# Help with the player's checks\n${backing.join(' ')}`
  ].filter((x): x is string => !!x)
  const after = [
    lore.layers.triggered.text && `# Lore that has come up (background, not things to recite)\n${lore.layers.triggered.text}`,
    lore.layers.stances.length > 0 &&
      `# Official stances between the factions here (individuals feel as their sheets say)\n${lore.layers.stances.join('\n')}`
  ].filter((x): x is string => !!x)
  return { before, after }
}

/**
 * A character as the director sees them (director writer §7): the always-on brief, each held secret as its cue or in
 * full (lore injection.md §7.1), and this turn's optional detail. Knowledge and secrets carry the fact ids moves
 * refer to. The four layers appear as plain words, never as the writer's material.
 */
export function sheet(content: Pack, state: GameState, c: Character, secrets: SecretShown[], details: BriefDetail[]): string {
  return [
    ...recurringLines(content, state, c, TIER_WORDS[c.tier]),
    ...c.secrets.flatMap((s) => {
      const id = `${c.id}.${s.id}`
      const shown = secrets.find((x) => x.id === id)
      // Dormant, or known to everyone here: off the sheet (milestone 4b).
      if (shown?.form === 'off') return []
      const base = shown?.form === 'cue' ? cueSecretLine(content, c, s, id) : fullSecretLine(c, s, id)
      // Kept only from those here who don't know it.
      const line = shown?.knownBy
        ? `${base} Already known to ${shown.knownBy.map((k) => (k === 'player' ? 'the player' : firstName(characterById(content, k)?.name ?? k))).join(' and ')}.`
        : base
      // Its disclosure minimums in words (npc design §6), so the director doesn't plan a telling the game will refuse.
      if (!s.disclose) return [line]
      return [
        `${line} ${wouldDisclose(content, state, c.id, s.id, 'player') ? 'Would tell the player now, if it fits.' : "Won't tell the player yet."}`
      ]
    }),
    `Lying tell: ${c.voice.shifts.lying}`,
    rememberedLine(content, state, c),
    (state.facts[c.id] ?? []).length > 0 && `The player already knows: ${state.facts[c.id]!.join(' ')}`,
    details.length > 0 && `Relevant now:\n${details.map((d) => `- ${d.text}`).join('\n')}`
  ]
    .filter(Boolean)
    .join('\n')
}

/** The memories a character recalls for the scene, as the sheet shows them (memory §6). */
function rememberedLine(content: Pack, state: GameState, c: Character): string {
  const memories = recall(content.ruleset, state, c)
  return memories.length > 0 ? `Remembers: ${memories.map((m) => `(${m.level}) ${m.text}`).join(' ')}` : ''
}

/** Who said a line, by the name the scene knows them by: a character's first name, a walk-on's name or label. */
export function speakerName(content: Pack, id: string): string {
  const c = characterById(content, id)
  if (c) return c.name.split(/\s+/)[0]!
  const w = content.locations.flatMap((l) => l.walkOns).find((x) => x.id === id)
  return w?.name ?? w?.label ?? id
}

/**
 * A past turn as the prompts show it: what the player said and the beats written. Speech keeps its quotes and the
 * name the writer uses, so it can't be read as narration (session 2026-11-06_1757_9630: walk-ons by id, full names where the writer uses first names).
 * A turn the player cut in on (Milestone 5 task 8c) ends where they cut in, and says so.
 */
export function turnText(content: Pack, playerName: string, turn: Turn): string {
  const beats = turn.beats.map((b) => (b.kind === 'narration' ? b.text : `${speakerName(content, b.speaker)}: "${b.text}"`))
  return [`${playerName}: ${turn.player}`, ...beats, ...(turn.interrupted ? [`(${playerName} cuts in here.)`] : [])].join('\n')
}

/**
 * Where the scene stands (2026-11-25, user: continuity through the whole scene): what the bookkeeper recorded each turn
 * changed, in order from the first turn, so what was settled early isn't lost when its turn leaves the last turns and
 * the summary's middle. Both directors and the scene writer read it. A turn whose records say nothing changed adds
 * nothing; on a cut turn the records are the beats the player saw.
 */
export function whereSceneStands(scene: Scene): string[] {
  return scene.turns.flatMap((t, i) => {
    const changed = t.records?.changed?.trim()
    return changed ? [`- Turn ${i + 1}: ${changed.replace(/\s+/g, ' ')}`] : []
  })
}

/**
 * When the player cut in on the last turn (Milestone 5 task 8c): for the next director and writer, whose line they cut
 * in after, that nothing after it was said, and that whoever was cut off reacts to it rather than carrying on.
 */
export function cutIn(content: Pack, state: GameState): string | undefined {
  const last = state.scene?.turns.at(-1)
  if (!last?.interrupted) return undefined
  const beat = last.beats.at(-1)
  const after = beat?.kind === 'dialogue' ? `after ${speakerName(content, beat.speaker)}'s line` : 'partway through the last turn'
  return `${state.player.name} cut in ${after}, before anyone could go on: nothing after it was said. Anyone who had more to say was cut off and reacts to that; nobody carries on as if the rest had been said.`
}
