import { theoriesOf, hearersOf, toldTo, type GameState, type Scene } from '@engine/state'
import { type Ruleset } from '@engine/rules'
import { characterById, locationById, type Pack } from '@engine/pack'
import { textureAt, tierById } from '@engine/world'
import { sceneFacts } from './facts'
import { termLines } from './terms'
import { type TurnLore } from './lore'
import { willingHelpers } from './resolve'
import { childGuard } from './guard'
import { type Briefs } from './brief'
import { listed, presentCast, RECENT_TURNS, silence, speakerName, turnText } from './sceneText'
import { arrivalText, nowText, premiseOf, whyHereLines } from './when'
import { outsideNow } from './travel'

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

/** What the director is shown about the world, the place and the people, after their rules (director writer §7). */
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
      `Details: ${Object.values(textureAt(location.texture, state.time)).flat().join('; ')}`,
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
 * What the director is told about where the scene stands, before its own sections and the player's words: the time and
 * why each person is here, earlier in the scene, the last turns, what has been said and claimed, who has spoken, the player's backing, lore come up.
 */
export function sceneSoFar(content: Pack, state: GameState, lore: TurnLore): { before: string[]; after: string[] } {
  const scene = state.scene!
  const present = presentCast(scene)
  const player = state.player
  const facts = sceneFacts(content, state)
  const quiet = silence(scene)
  const recent = scene.turns.slice(-RECENT_TURNS)
  const said = facts.filter((f) => scene.told.includes(f.id))
  const terms = termLines(content, state)
  const claims = claimLines(content, state)
  const told = historyLines(content, state)
  // The assist gate in words (core rules §1): which companions present would back the player up, never the numbers.
  const willing = willingHelpers(content, state, 'player')
  const backing = state.party
    .filter((id) => present.includes(id))
    .map((id) => `${speakerName(content, id)} ${willing.includes(id) ? 'would back the player up.' : "won't lift a finger."}`)
  const why = whyHereLines(content, state, 'the player')
  const before = [
    // The time and why each person is here (Milestone 6 task 2), in the user message: it changes every turn, and the
    // system prompt stays the same so a provider can cache it.
    `# Now\n${[nowText(content, state), arrivalText(content, state, 'the player')].filter(Boolean).join('\n')}`,
    premiseOf(state) && `# The situation\n${premiseOf(state)}`,
    // A place that moves (Milestone 6 task 5b): where it is now.
    outsideNow(content, state) && `# Outside\n${outsideNow(content, state)}`,
    why.length > 0 && `# Why each person is here\n${why.join('\n')}`,
    // Where everyone was when the scene opened (Milestone 5 task 8), so the plan keeps people where they are.
    scene.opening && scene.opening.length > 0 && `# How the scene opened\n${scene.opening.map((b) => b.text).join('\n')}`,
    scene.summary && `# Earlier in the scene\n${scene.summary}`,
    recent.length > 0
      ? `# Last turns\n${recent.map((t, i) => turnText(content, player.name, t, scene.turns.length - recent.length + i + 1)).join('\n\n')}`
      : '# The scene opens now.',
    cutIn(content, state) && `# Cut in\n${cutIn(content, state)}`,
    said.length > 0
      ? `# Already said on screen (anyone who heard it can use these)\n${said.map((f) => `- [${f.id}] ${f.text}${heardOnly(content, state, f.id)}`).join('\n')}`
      : '# Nothing has been said on screen yet.',
    // Terms on the table (Milestone 6.5 task 6): what was offered, by whom, and what became of it, in its exact terms.
    terms.length > 0 &&
      `# Terms on the table this scene (an offer stands until someone accepts, refuses or withdraws it on screen)\n${terms.join('\n')}`,
    claims.length > 0 && `# Claimed but never confirmed (claims, not facts: anyone may doubt or deny them)\n${claims.join('\n')}`,
    // Past events told this scene (task 4c): what happened stays as told, for anyone who was there too.
    told.length > 0 &&
      `# Past events told this scene (what happened stays as told; anyone else who was there may remember it differently, never as a different event)\n${told.join('\n')}`,
    `# Turns since each last spoke\n${present.map((id) => `${id}: ${quiet[id]}`).join(', ')}`,
    backing.length > 0 && `# Help with the player's checks (for an assist: who would back the player up)\n${backing.join(' ')}`
  ].filter((x): x is string => !!x)
  const after = [
    lore.layers.triggered.text && `# Lore that has come up (background, not things to recite)\n${lore.layers.triggered.text}`,
    lore.layers.stances.length > 0 &&
      `# Official stances between the factions here (individuals feel as their sheets say)\n${lore.layers.stances.join('\n')}`
  ].filter((x): x is string => !!x)
  return { before, after }
}

/**
 * Who heard something said on screen, when not everyone here did (Milestone 6.6 task 4b): said privately, or before
 * someone came. Empty when everyone present heard it.
 */
export function heardOnly(content: Pack, state: GameState, id: string): string {
  const scene = state.scene!
  const heard = toldTo(scene, id)
  const missed = presentCast(scene).filter((x) => !heard.includes(x))
  if (missed.length === 0) return ''
  const by = heard.filter((x) => x !== 'player' && presentCast(scene).includes(x)).map((x) => speakerName(content, x))
  return ` (heard by ${by.length > 0 ? `${by.join(', ')} and ` : ''}${state.player.name} only)`
}

/**
 * Past events told this scene as the teller's own experience (knowledge pool design §7, shared history; Milestone 6.6
 * task 4c): who told it, who they said was there, and the words delivered, which alone hold for later lines (never the
 * bookkeeper's summary of them), with who heard it when not everyone here did.
 */
export function historyLines(content: Pack, state: GameState): string[] {
  const scene = state.scene!
  const present = presentCast(scene)
  const name = (id: string) => (id === 'player' ? state.player.name : speakerName(content, id))
  return scene.turns.flatMap((t, i) =>
    (t.records?.history ?? []).map((h) => {
      const heard = hearersOf(scene, i, h.at)
      const only = present.some((x) => !heard.includes(x))
        ? ` (heard by ${listed([...heard.filter((x) => present.includes(x)).map(name), state.player.name])} only)`
        : ''
      return `- ${name(h.by)}${h.with.length > 0 ? `, who was there with ${listed(h.with.map(name))}` : ''}: "${h.words}"${only}`
    })
  )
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

/**
 * What someone said this scene as if they knew it, about a secret they couldn't know, and nobody has confirmed since
 * (milestone 4c, decision L): their claim, never a fact. Later prompts carry it as a claim so others can doubt or deny
 * it, rather than treating the line as unsaid or as true. Narration and the player don't make claims.
 */
export function claimLines(content: Pack, state: GameState): string[] {
  const scene = state.scene!
  const name = (id: string) => (id === 'player' ? state.player.name : speakerName(content, id))
  const audience = (heard: string[]) =>
    presentCast(scene).every((id) => heard.includes(id)) ? '' : ' (heard only by ' + listed(heard.map(name)) + ')'
  const theories = theoriesOf(scene).map((t) => '- ' + name(t.by) + ' speculated: "' + t.text + '"' + audience(t.heard))
  return theories.concat(
    scene.turns.flatMap((t, i) =>
      (t.records?.leaks ?? [])
        .filter((l) => l.by !== 'narration' && l.by !== 'player' && !scene.told.includes(l.secret))
        .map(
          (l) =>
            `- ${speakerName(content, l.by)} said, as if they knew it, "${l.words}" (turn ${i + 1}). Nobody has confirmed it.${audience(hearersOf(scene, i, l.at))}`
        )
    )
  )
}
