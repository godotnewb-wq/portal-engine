import type { Prompt } from '@engine/core'
import { firstName } from '@engine/core'
import { tagWord, type VoiceCard } from '@engine/characters'
import { secretById, secretKnowers, toldTo, type GameState } from '@engine/state'
import { characterById, locationById, type Pack } from '@engine/pack'
import { type Speaker } from './beats'
import { secretCandidates } from './bookkeeper'
import { type TurnPlan } from './planShape'
import { listed, presentCast } from './sceneText'

/** Everyone a beat or tag may name in this scene: the cast present, the walk-ons, and the player. */
export function sceneSpeakers(content: Pack, state: GameState): Speaker[] {
  const scene = state.scene!
  const location = locationById(content, scene.locationId)!
  const cast = presentCast(scene).map((id): Speaker => {
    const c = characterById(content, id)!
    return { id, names: [c.id, c.name, firstName(c.name)], kind: 'cast', display: firstName(c.name) }
  })
  const walkOns = location.walkOns
    .filter((w) => scene.walkOns.includes(w.id))
    .map((w): Speaker => ({
      id: w.id,
      names: [w.id, w.label, w.label.replace(/^the\s+/i, ''), ...(w.name ? [w.name] : [])],
      kind: 'walk-on',
      display: w.name ?? w.label
    }))
  const player: Speaker = { id: 'player', names: [state.player.name, 'you', 'player'], kind: 'player' }
  return [...cast, ...walkOns, player]
}

/**
 * Who knows each secret in play this turn, for the writer (milestone 4c, decision L, 2026-11-18, user): one line per
 * secret a person in focus is keeping, naming who here knows it and who doesn't, so a guess stays a guess and a claim
 * isn't voiced by someone who can't know it. No line when everyone here already knows it, or it was said on screen.
 */
export function knowledgeLines(content: Pack, state: GameState, plan: TurnPlan): string[] {
  const scene = state.scene!
  const present = presentCast(scene)
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const given = new Map<string, string>()
  for (const s of plan.speakers) for (const id of s.kept ?? []) given.set(id, `which ${name(s.id)} is keeping`)
  return secretCandidates(content, state).flatMap((secret) => {
    if (!given.has(secret.id)) return []
    const kept = secretById(content, state, secret.id)
    // Said on screen, it is known to whoever heard it (Milestone 6.6 task 4b), not to everyone here.
    const knows = new Set([secret.holder, ...(kept ? secretKnowers(content, state, kept) : []), ...toldTo(scene, secret.id)])
    const unaware = present.filter((id) => !knows.has(id))
    if (unaware.length === 0) return []
    const knowing = present.filter((id) => knows.has(id))
    const them = unaware.length === 1 ? name(unaware[0]!) : 'they'
    const who = `${knowing.length === 0 ? 'Nobody here knows it.' : knowing.length === 1 ? `Only ${name(knowing[0]!)} knows it here.` : `${listed(knowing.map(name))} know it.`} ${listed(unaware.map(name))} ${unaware.length === 1 ? "doesn't" : "don't"}, so ${them} may ask about it, guess or deny it, but never say it as something known.`
    return [`- ${name(secret.holder)}'s secret, ${given.get(secret.id)}. ${who}`]
  })
}

/**
 * This turn's speakers toward the others present and toward the player (relationships §3, director writer §7): the
 * tags in the card's words and, between two speakers or toward the player, the line of history, so delivery fits who they are to each other. No meter bands (the
 * plan carries how they feel) and no private tags: the director has no way to keep one yet, so none reaches the writer.
 */
export function speakerTies(content: Pack, state: GameState, plan: TurnPlan): string[] {
  const r = content.ruleset
  const present = new Set(presentCast(state.scene!))
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const line = (from: string, to: string, tags: { tag: string; word?: string; private?: boolean }[], note?: string) => {
    const words = tags.filter((t) => !t.private).map((t) => tagWord(r, t))
    return words.length > 0 || note ? [`- ${from} → ${to}: ${[words.join(', '), note].filter(Boolean).join('; ')}`] : []
  }
  const speaking = new Set(plan.speakers.map((s) => s.id))
  return plan.speakers.flatMap((s) => {
    const toPlayer = state.playerTies[s.id]
    return [
      ...(toPlayer ? line(name(s.id), 'you', toPlayer.tags, toPlayer.note) : []),
      // The history line only between two people speaking this turn; toward a silent bystander, what they are is enough.
      ...state.relations
        .filter((x) => x.from === s.id && present.has(x.to))
        .flatMap((x) => line(name(s.id), name(x.to), x.tags, speaking.has(x.to) ? x.note : undefined))
    ]
  })
}

/** A speaker as the writer sees them: the person first, then how they talk. */
export function voiceCard(name: string, v: VoiceCard, portrait?: string): string {
  return [
    portrait ? `## ${name}\n${portrait}\n\n### ${name}'s voice` : `## ${name}'s voice`,
    `Rhythm: ${v.rhythm}`,
    `Vocabulary: ${v.vocabulary}`,
    v.slang.length > 0 && `Words they might use, rarely: ${v.slang.join(', ')}`,
    v.avoids.length > 0 && `Avoids: ${v.avoids.join('; ')}`,
    `How they change, only when they feel it now. Angry: ${v.shifts.angry}. Warm: ${v.shifts.warm}. Lying: ${v.shifts.lying}.${v.shifts.afraid ? ` Afraid: ${v.shifts.afraid}.` : ''}`
  ]
    .filter(Boolean)
    .join('\n')
}

/** The one targeted rewrite (call 3), told exactly what to fix. */
export function buildRewritePrompt(writer: Prompt, reply: string, problems: string[]): Prompt {
  return {
    system: writer.system,
    user: `${writer.user}\n\n# Your draft\n${reply}\n\n# Fix these, change nothing else, and return the whole turn in the same format\n${problems.map((p) => `- ${p}`).join('\n')}`
  }
}
