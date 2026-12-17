import { firstName } from '@engine/core'
import type { Character } from '@engine/characters'
import { personalKnowledge, secretsOf, type GameState } from '@engine/state'
import { characterById, type Pack } from '@engine/pack'
import { recall } from '@engine/memory'
import { tokensOf } from '@engine/codex'
import { presentCast } from './sceneText'
import { turnLore, type TurnLore } from './lore'
import { cueSecretLine, fullSecretLine, type SecretShown } from './secrets'
import { wouldDisclose } from './resolve'
import { recurringLines, selectDetails, type BriefDetail, type Briefs } from './brief'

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

/**
 * A character as the director sees them (director writer §7): the always-on brief, each held secret as its cue or in
 * full (lore injection.md §7.1), and this turn's optional detail. Knowledge and secrets carry the fact ids moves
 * refer to. The four layers appear as plain words, never as the writer's material.
 */
export function sheet(content: Pack, state: GameState, c: Character, secrets: SecretShown[], details: BriefDetail[]): string {
  return [
    ...recurringLines(content, state, c, TIER_WORDS[c.tier]),
    ...secretsOf(content, state, c).flatMap((s) => {
      const id = `${c.id}.${s.id}`
      const shown = secrets.find((x) => x.id === id)
      // Dormant, or known to everyone here: off the sheet (milestone 4b).
      if (shown?.form === 'off') return []
      const base = shown?.form === 'cue' ? cueSecretLine(c, s, id) : fullSecretLine(c, s, id)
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
    playerKnows(content, state, c),
    details.length > 0 && `Relevant now:\n${details.map((d) => `- ${d.text}`).join('\n')}`
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * What the player already knows of the secrets this character keeps: the player's own view of the pool (knowledge
 * pool design §10.1), all of one or the part that reached them, in place of the separate record of learned secrets.
 */
function playerKnows(content: Pack, state: GameState, c: Character): string {
  const kept = new Set(secretsOf(content, state, c).map((s) => s.entry.id))
  const known = personalKnowledge(content, state, 'player')
    .filter((k) => kept.has(k.entry.id) && k.account.degree !== 'mention')
    .map((k) => k.account.meaning)
  return known.length > 0
    ? `The player already knows: ${known.map((t) => (/[.!?]["'’”)]?$/.test(t.trim()) ? t.trim() : `${t.trim()}.`)).join(' ')}`
    : ''
}

/** The memories a character recalls for the scene, as the sheet shows them (memory §6). */
function rememberedLine(content: Pack, state: GameState, c: Character): string {
  const memories = recall(content.ruleset, state, c)
  return memories.length > 0 ? `Remembers: ${memories.map((m) => `(${m.level}) ${m.text}`).join(' ')}` : ''
}
