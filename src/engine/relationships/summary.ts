import {
  closeKnowledge,
  theoriesOf,
  heardBy,
  holdsSecret,
  privateAt,
  secretById,
  secretsOf,
  toldTo,
  visibleTurns,
  type Turn
} from '@engine/state'
import { caresAbout, feelingWords, tagWord, type Character, type Meters } from '@engine/characters'
import { meterWords, type Ruleset } from '@engine/rules'
import {
  absenceWords,
  carrying,
  type GameState,
  type Memory,
  type Relation,
  placesOfScene,
  sawTurn,
  tagsToward,
  tieWords,
  towardName
} from '@engine/state'
import { applyAudit, confirmedAsProposed, type AuditOutcome } from './audit'
import { applyCarried, fade, whoIs, type CarriedReport, type WrittenFeeling } from './aftermath'
import { characterById, locationById, type Pack } from '@engine/pack'
import { entryById } from '@engine/codex'
import type { Prompt } from '@engine/core'
import { memoryId, recall, recallContext } from '@engine/memory'
import { firstName } from '@engine/core'
import { agoWords, daysSince, dateOf, timeOfDay } from '@engine/time'

/**
 * How much each of the ruleset's meters moves. The LLM judges changes in the ruleset's scale words; the ruleset maps
 * each word to a number.
 */
export type MeterDelta = Record<string, number>
export const noChange = (r: Ruleset): MeterDelta => Object.fromEntries(r.meters.list.map((m) => [m.id, 0]))

/**
 * What a witness saw through to this scene (npc design §7, milestone 4b): the reading checks they won, latest per
 * person, so their memory can hold what someone really felt rather than what showed.
 */
function reads(
  state: GameState,
  id: string
): { target: string; feeling: NonNullable<GameState['scene']>['moods'][string]; hiding?: boolean }[] {
  const all = state.scene!.turns.flatMap((t) => t.reads ?? []).filter((x) => x.by === id)
  return [...new Map(all.map((x) => [x.target, x])).values()]
}

/**
 * What someone said in front of this witness as if they knew it, about a secret they couldn't know, that nobody
 * confirmed afterward (milestone 4c, decision L): a claim, which the end-of-scene calls are told about so a memory can
 * hold it as a claim, never as a fact, and no one learns the secret from it.
 */
function claims(content: Pack, state: GameState, id: string): string[] {
  const scene = state.scene!
  const name = (who: string) => firstName(characterById(content, who)?.name ?? who)
  // Only claims made where the witness heard them (Milestone 6.6 task 4b).
  return scene.turns.flatMap((t, i) =>
    (t.records?.leaks ?? [])
      .filter(
        (l) =>
          l.by !== id &&
          l.by !== 'narration' &&
          l.by !== 'player' &&
          !scene.told.includes(l.secret) &&
          sawTurn(scene, id, i) &&
          heardBy(scene, i, l.at, id)
      )
      .map((l) => `${name(l.by)} said, as if they knew it, "${l.words}"`)
  )
}

/** Everyone who saw the scene: those still here and those who left part-way. */
export function witnesses(state: GameState): string[] {
  const scene = state.scene!
  return [...new Set([...scene.cast, ...scene.departed])]
}

/**
 * What a witness took in, for the witness calls (memory §3, decided 2026-12-11; Milestone 6.5 revision 3C). The 2026-12-11
 * play: a fixer in a booth at the back remembered hearing a story told at the bar, and remembered the player coming to her
 * booth, which never happened: her portrait ("gracious with strangers") written as an event. Since Milestone 6.6 task
 * 4b the transcript leaves out private words the witness didn't hear; beyond that it carries where people were, and the
 * call judges from it.
 */
export function perceptionRules(me: string): string {
  return `- What ${me} took in: the scene below leaves out words said privately that ${me} didn't hear, but is otherwise everything said and done, not what ${me} saw and heard. Judge it from where people were (how the scene opened, and who moved where): from across a room ${me} sees who went where and what people did, and hears what is said loudly or to ${me}, never a quiet conversation elsewhere. What ${me} didn't see or hear isn't ${me}'s to remember, unless someone told ${me} about it in the scene: then it is remembered as told, and by whom.
- Who ${me} is shapes how ${me} took the scene, never what happened: the lines about ${me} (how ${me} tends to be, what ${me} wants and values, what ${me} remembers) are not events. A visit, a greeting or a conversation counts only if the scene shows it.`
}

/**
 * The scene as the summaries read it: how it opened (where everyone was; since Milestone 6.5 revision 3C), what the player
 * said, the beats, and the rolls. With a witness, only the turns they were there for (Milestone 6 task 0b.9): someone who
 * arrived late or left early is told what they saw, and gets the opening only if they were there for it.
 */
export function transcript(content: Pack, state: GameState, witness?: string, labelDialogue = false): string {
  const scene = state.scene!
  const name = (id: string) => {
    const c = characterById(content, id)
    if (c) return firstName(c.name)
    // A walk-on of any place the scene was at (Milestone 6 task 5: a scene can move).
    const w = placesOfScene(scene)
      .flatMap((l) => locationById(content, l)?.walkOns ?? [])
      .find((x) => x.id === id)
    return w?.name ?? w?.label ?? id
  }
  // Where the scene went, after the turn that set off.
  const moved = (i: number) =>
    scene.moves.filter((m) => m.after === i + 1).map((m) => `(Then to ${locationById(content, m.to)?.name ?? m.to}.)`)
  const opened =
    scene.opening && scene.opening.length > 0 && (witness === undefined || sawTurn(scene, witness, 0))
      ? [`(How the scene opened.)\n${scene.opening.map((b) => b.text).join('\n')}`]
      : []
  // Words said privately that the witness didn't hear (Milestone 6.6 task 4b): only what anyone could see, that
  // something was said to someone; narration only someone else noticed is left out.
  const heard = (i: number, at: 'player' | number) => witness === undefined || heardBy(scene, i, at, witness)
  const listed = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
  const unheard = (t: Turn, at: 'player' | number, by: string) => {
    const to = (privateAt(t, at)?.to ?? []).filter((x) => x !== witness).map((x) => (x === 'player' ? state.player.name : name(x)))
    return `(${by} says something to ${to.length > 0 ? listed(to) : 'someone'} that ${name(witness!)} doesn't hear.)`
  }
  const visible = witness === undefined ? scene.turns : visibleTurns(scene, [witness])
  const turns = scene.turns
    .flatMap((t, i) => (witness === undefined || sawTurn(scene, witness, i) ? [{ t, i }] : []))
    .map(({ t, i }) =>
      [
        heard(i, 'player') ? `${state.player.name}: ${t.player}` : unheard(t, 'player', state.player.name),
        ...t.checks.map((c) => `(${c.line})`),
        // Passage permissions use the original beat index even when an earlier beat is hidden.
        ...t.beats.flatMap((b, j) => {
          if (!visible[i]!.beats.includes(b)) return []
          if (!heard(i, j + 1)) return b.kind === 'narration' ? [] : [unheard(t, j + 1, name(b.speaker))]
          if (b.kind === 'narration') return [b.text]
          const label = labelDialogue ? `[t${i + 1}.${j + 1}] ` : ''
          return [label + name(b.speaker) + ': ' + b.text]
        }),
        ...moved(i)
      ].join('\n')
    )
  // An opening with no turns after it is no scene to remember.
  return turns.length > 0 ? [...opened, ...turns].join('\n\n') : ''
}

/**
 * The place line of the end-of-scene prompts: where the scene was, and each place it moved to (Milestone 6 task 5).
 */
export function scenePlaceLine(content: Pack, state: GameState): string {
  const at = placesOfScene(state.scene!).map((id) => {
    const l = locationById(content, id)
    return l ? `${l.name}, ${l.district}` : id
  })
  return at.length === 1 ? `Place: ${at[0]}.` : `Places: ${at.join('; then ')}.`
}

/**
 * The scale words and what each meter means, for the calls that judge how feelings moved (the relationship call, and
 * the summary's meter fields before milestone 4c).
 */
export function meterTask(r: Ruleset): { fields: string; names: string; meaning: string; words: string } {
  return {
    fields: r.meters.list.map((m) => `"${m.id}": "..."`).join(', '),
    names: r.meters.list.map((m) => m.id).join(', '),
    meaning: r.meters.list.map((m) => `${m.id} is ${m.description}`).join('; '),
    words: r.wordScale.map((w) => `"${w.word}"`).join(', ')
  }
}

/**
 * The memory call's task (memory §3; milestone 4c: the end-of-scene summary split in two, and this half writes what the
 * witness remembers). What changed between people and which secrets came out are the game's records, given as facts;
 * how the witness's feelings moved is their own relationship call's answer, given so the memory fits it.
 */
function task(content: Pack, state: GameState, c: Character, others: Character[]): string {
  const r = content.ruleset
  const heard = exposedTo(content, state, c).length > 0
  const speculation = theoriesOf(state.scene!, c.id).length > 0
  const topics = sceneTopics(content, state, c.id).length > 0
  const perScene = r.memory.perScene[c.tier]
  const core = r.memory.core[c.tier]
  const player = state.player.name
  const me = firstName(c.name)
  return `You write what one character remembers of a scene in a visual-novel RPG. Write ${me}'s memories of the scene. ${player} is the player (${state.player.pronouns}).

Reply with only a JSON object:
{"memories": [{"text": "...", "level": "core|normal|fleeting", "why": "...", "about": []${speculation ? ', "theories": [], "quotes": []' : ''}${topics ? ', "topics": []' : ''}}], "revisited": []${heard ? ', "heard": [{"id": "...", "memory": "..."}]' : ''}}

- memories: what stays with ${me} from this scene, one for each distinct moment, most important first. Keep at most ${perScene}. Return "memories": [] when nothing new matters. Ordinary small talk, routine and atmosphere alone leave no memory. A small moment can matter if it changes how ${me} feels or would act. Give the concrete change or incident in why. If nothing changed and nothing distinctive happened, omit it. Keep the development, never a fresh copy of a familiar scene. Do not invent a pattern, feeling or elapsed days from repeated lines or scene count. Use only the supplied dates and what this witness experienced. text: one or two sentences, past tense, third person, from ${me}'s point of view: what ${me} said, did, noticed and felt, and how ${player} treated ${me}. End on what stayed with ${me} most.
- level: "core" for a moment that changed something lasting for ${me}, one ${me} would still bring up in a year (a first betrayal or first real job, a loss, a secret of theirs coming out, a promise made or broken, real danger to their life; rare; at most ${core}, each with why: what it changed for ${me}); "normal" for something that matters for weeks (a deal, an argument, a favor, learning something useful); "fleeting" for a distinctive passing moment worth recalling briefly.
${speculation ? '- theories: for each memory about a guess, including a revision or a competing explanation, list ALL relevant IDs under Speculation heard here. For a mixed memory also cite the separate dialogue IDs in quotes for exact offers, conditions or replies worth retaining. Only the cited words survive in a theory memory. Use [] for unrelated memories. Keep observations separate.\n' : ''}- about: for each memory, who it is really about: ${[...others.map((o) => `"${o.id}"`), `"player" for ${player}`].join(', ')}. Not everyone who was there: a memory of small talk or a card game is about no one; one of a night out with ${player}, or of telling ${player} something, is about "player". [] if it's about no one in particular.
${topics ? `- topics: for each memory, the ids of the topics that came up this scene that it is about; [] if none.\n` : ''}- revisited: the ids of memories under "Remembers" deliberately revisited (a debt raised again, a promise kept). Repeating a routine alone is never a revisit. Use [] if none.${heard ? `\n- heard: every one of the other people's secrets listed as coming out in front of ${me} (${me} took each in), each with memory: one sentence, past tense, from ${me}'s point of view, of learning it.` : ''}
- What is listed about ${me} as having changed between people, come out or been felt in this scene is settled: the memories fit it, and never say that something listed didn't happen or that something else did.
- Keep events in order. One person's ignorance says nothing about what others know. Preserve who made each claim, including a mistaken recollection.
- A guess, a suspicion or a claim nobody confirmed stays one in the memory ("Ben claimed…", "${me} wondered whether…"), never a fact ${me} learned.
${perceptionRules(me)}
- Keep apart what happened, what ${me} already knew, how ${me} felt about it and what ${me} made of it: a conclusion is ${me}'s own and can be wrong, and says so ("${me} took it to mean…").`
}

/**
 * What a witness carries into the summary (npc design §7, milestone 4b): their aftermath and feelings toward people,
 * the feelings toward people here that ended within the history window (so a repeat is seen as one), and how long it
 * had been since they saw the player when that is something they would notice.
 */
export function carriedLines(content: Pack, state: GameState, c: Character, others: Character[]): string[] {
  const me = firstName(c.name)
  const { general, toward } = carrying(content, state, c.id)
  const people = [...others.map((o) => o.id), 'player']
  const ended = new Map<string, { count: number; last: number }>()
  for (const e of state.endedFeelings.filter((x) => x.owner === c.id && people.includes(x.toward))) {
    const key = `${e.family} toward ${towardName(content, state, e.toward)}`
    const was = ended.get(key)
    ended.set(key, { count: (was?.count ?? 0) + 1, last: was ? Math.max(was.last, e.at) : e.at })
  }
  const absence = absenceWords(content, state, c.id)
  return [
    general.length > 0 && `- Carrying from before: ${general.join('; ')}.`,
    toward.length > 0 && `- Feelings toward people, from before: ${toward.join('; ')}.`,
    ended.size > 0 &&
      `- Earlier feelings toward people here that have passed: ${[...ended].map(([k, v]) => `${k}, ${v.count === 1 ? 'once' : `${v.count} times`} (last ${agoWords(daysSince(v.last, state.time))})`).join('; ')}.`,
    absence && `- Before this scene, ${me} ${absence}.`
  ].filter((x): x is string => !!x)
}

/** Tie changes this scene that involve them (relationships §3): each is a Core memory, which the summary is told. */
function tieLines(content: Pack, state: GameState, c: Character): string[] {
  const events = tieEventsFor(state, c.id)
  return events.length > 0
    ? [
        `- What changed between people this scene (a Core memory for ${firstName(c.name)}): ${events.map((e) => `${tieWords(content, state, { from: e.from, to: e.to, ...(e.added[0] && { add: e.added[0] }), ...(e.word && { word: e.word }), ...(e.ended[0] && { end: e.ended[0] }), reason: e.reason })}${e.reason ? ` (${e.reason})` : e.line ? ` (“${e.line}”)` : ''}`).join('; ')}.`
      ]
    : []
}

/** Their own secrets said on screen this scene (memory §4: one of their secrets revealed forces a Core memory). */
const revealedSecrets = (content: Pack, state: GameState, c: Character) =>
  secretsOf(content, state, c).filter((s) => toldTo(state.scene!, `${c.id}.${s.id}`).includes(c.id))

/**
 * The memories a witness brings to their summary, with ids so it can name what the scene revisited: what they recalled
 * for the scene's people and place, and any memory the director's brief brought in during the scene.
 */
function remembered(content: Pack, state: GameState, c: Character): Memory[] {
  const recalled = recall(content.ruleset, state, c, recallContext(state))
  const surfaced = new Set(state.scene!.turns.flatMap((t) => t.memories ?? []))
  return [...recalled, ...state.memories.filter((m) => m.owner === c.id && surfaced.has(m.id) && !recalled.includes(m))]
}

/**
 * Other people's secrets that came out in front of a witness this scene (milestone 4b; decided 2026-11-13): what they
 * learn, and only once; one they already knew before the scene isn't news. A keeper's own don't count. What they learn
 * is the entry's text, never the keeper's part or feelings (knowledge pool design §10.1).
 */
function exposedTo(content: Pack, state: GameState, c: Character): { id: string; holder: Character; text: string }[] {
  const ids = [...new Set(state.scene!.turns.flatMap((t) => (t.exposed ?? []).filter((e) => e.to.includes(c.id)).map((e) => e.secret)))]
  return ids.flatMap((id) => {
    const s = secretById(content, state, id)
    const holder = s && characterById(content, s.keeper)
    return holder && s && holder.id !== c.id && !holdsSecret(content, state, c.id, s) ? [{ id, holder, text: s.entry.text }] : []
  })
}

/**
 * What the scene's memories can be tagged with (memory §7; decided 2026-11-13): the codex entries the conversation
 * brought up and the secrets that came out, by id, with a title for each. The summary picks from these only. For a
 * witness (Milestone 6.6 task 4b), only the turns they were there for, and a secret only when it came out where they
 * heard it or is their own.
 */
export function sceneTopics(content: Pack, state: GameState, witness?: string): { id: string; title: string }[] {
  const scene = state.scene!
  const ids = [
    ...new Set(
      scene.turns.flatMap((t, i) =>
        witness === undefined
          ? (t.topics ?? [])
          : sawTurn(scene, witness, i)
            ? (t.topics ?? []).filter(
                (id) =>
                  !secretById(content, state, id) ||
                  id.startsWith(`${witness}.`) ||
                  (t.exposed ?? []).some((e) => e.secret === id && e.to.includes(witness))
              )
            : []
      )
    )
  ]
  return ids.flatMap((id) => {
    const entry = entryById(content.codex, id)
    if (entry) return [{ id, title: entry.title }]
    const holder = secretById(content, state, id) && characterById(content, id.slice(0, id.indexOf('.')))
    return holder ? [{ id, title: `${firstName(holder.name)}'s secret` }] : []
  })
}

/** The scene's tie changes a character is part of, either side. */
const tieEventsFor = (state: GameState, id: string) => state.scene!.tieEvents.filter((e) => e.from === id || e.to === id)

/** What each person in the scene is to a witness now, in the tags' words, for their relationship call (relationships §3). */
function tiesNow(content: Pack, state: GameState, c: Character, others: Character[]): string {
  const held = (to: string) => tagsToward(state, c.id, to).map((t) => tagWord(content.ruleset, t))
  const people = [
    ...others.map((o) => ({ label: `${firstName(o.name)} [${o.id}]`, words: held(o.id) })),
    { label: `${state.player.name} [player]`, words: held('player') }
  ]
  return `- What each person here is to ${firstName(c.name)} now: ${people.map((p) => `${p.label}: ${p.words.length > 0 ? p.words.join(', ') : 'no tie'}`).join('; ')}.`
}

/**
 * A witness as their end-of-scene calls see them. Both calls get who they are, how things stood and how the scene left
 * them. The relationship call also gets what each person here is to them now; the memory call gets the game's records
 * of the scene (tie changes, secrets that came out, topics) and what the relationship call said.
 */
export function about(content: Pack, state: GameState, c: Character, others: Character[], part: 'relationship' | 'memory'): string {
  const r = content.ruleset
  const me = firstName(c.name)
  const meters = state.meters[c.id]!
  const memories = remembered(content, state, c)
  const recorded = (at: number) => {
    const same = dateOf(state.startDate, at) === dateOf(state.startDate, state.time)
    const minutes = state.time - at
    return dateOf(state.startDate, at) + ' ' + timeOfDay(at) + (same ? `, TODAY, ${minutes} minute${minutes === 1 ? '' : 's'} ago` : '')
  }
  const relations = others.flatMap((o) => {
    const rel = state.relations.find((x) => x.from === c.id && x.to === o.id)
    return rel ? [`- Toward ${firstName(o.name)}: ${meterWords(r, rel.meters)}${rel.note ? ` (${rel.note})` : ''}`] : []
  })
  const scene = state.scene!
  const memory = part === 'memory'
  return [
    `About ${me} (${c.species}, ${c.pronouns}):`,
    `- ${c.portrait}`,
    `- Wants: ${c.agenda.longTerm.join('; ')}`,
    caresAbout(r, c) && `- Values: ${caresAbout(r, c)}`,
    ...secretsOf(content, state, c).map((s) => `- Secret [${s.id}]: ${s.text}`),
    `- Before this scene, toward ${state.player.name}: ${meterWords(r, meters)}`,
    ...relations,
    !memory && tiesNow(content, state, c, others),
    memories.length > 0 &&
      `- Remembers:\n${memories.map((m) => `  - [${m.id}] (${m.level}${memory ? ', ' + recorded(m.at) : ''}) ${m.text}`).join('\n')}`,
    ...carriedLines(content, state, c, others),
    ...(memory ? tieLines(content, state, c) : []),
    ...revealedSecrets(content, state, c).map(
      (s) => `- ${me}'s secret [${s.id}] came out on screen this scene${memory ? ` (a Core memory for ${me})` : ''}.`
    ),
    ...(() => {
      const topics = memory ? sceneTopics(content, state, c.id) : []
      return topics.length > 0 ? [`- Topics that came up this scene: ${topics.map((t) => `[${t.id}] ${t.title}`).join('; ')}.`] : []
    })(),
    ...(() => {
      const heard = memory ? exposedTo(content, state, c) : []
      return heard.length > 0
        ? [
            `- Other people's secrets that came out in front of ${me} this scene:\n${heard.map((h) => `  - [${h.id}] ${firstName(h.holder.name)}: ${h.text}`).join('\n')}`
          ]
        : []
    })(),
    `- Mood at the end: ${feelingWords(r, scene.moods[c.id])}; comfort ${scene.comfort[c.id] ?? 3}/5.`,
    ...(() => {
      const said = claims(content, state, c.id)
      return said.length > 0
        ? [`- Claimed in front of ${me} this scene and never confirmed (claims, not facts):\n${said.map((x) => `  - ${x}`).join('\n')}`]
        : []
    })(),
    ...reads(state, c.id).map(
      (x) =>
        `- ${me} saw through to what ${firstName(others.find((o) => o.id === x.target)?.name ?? x.target)} really felt: ${feelingWords(r, x.feeling)}${x.hiding ? `, and saw that ${firstName(others.find((o) => o.id === x.target)?.name ?? x.target)} was hiding something, though not what` : ''}.`
    ),
    scene.departed.includes(c.id) && `- ${me} left before the scene was over${memory ? '; the memory ends with leaving' : ''}.`
  ]
    .filter(Boolean)
    .join('\n')
}

/** The prompt for one witness's memory call (outside the turn budget; one per witness, in parallel, after the player's answers). */
export function buildMemoryPrompt(content: Pack, state: GameState, id: string): Prompt {
  const c = characterById(content, id)!
  const others = witnesses(state)
    .filter((x) => x !== id)
    .map((x) => characterById(content, x)!)
  const seen = state.scene!.turns.filter((_, i) => sawTurn(state.scene!, id, i))
  const timed = seen.length > 0 && seen.every((t) => t.time !== undefined)
  return {
    system: task(content, state, c, others),
    user: [
      about(content, state, c, others, 'memory'),
      `Now: ${dateOf(state.startDate, state.time)} ${timeOfDay(state.time)}. Dates are recording times. Describe this event without guessing when another happened. Leave elapsed time to the game clock. TODAY means the same calendar date, even if someone left and returned.`,
      ...(timed
        ? [
            `Total minutes in the witnessed turns: ${seen.reduce((minutes, t) => minutes + t.time!.minutes, 0)}. Do not extend this scene beyond that duration.`
          ]
        : []),
      ...(() => {
        const theories = theoriesOf(state.scene!, id)
        if (!theories.length) return []
        return [
          'Speculation heard here, including your own. A memory about it must cite its IDs in "theories". Keep the source and any revision. Never remember it as witnessed or confirmed.',
          ...theories.map((t) => '[' + t.id + '] ' + speakerLabel(content, state, t.by) + ': ' + t.text)
        ]
      })(),
      scenePlaceLine(content, state),
      `The scene:\n${transcript(content, state, id, theoriesOf(state.scene!, id).length > 0) || '(Nothing much was said.)'}`
    ].join('\n\n')
  }
}

const normalize = (s: string) => s.trim().toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ')

/** What a written scale word moves a meter by; a word not on the scale moves nothing. */
const word = (r: Ruleset, value: unknown): number => {
  if (typeof value !== 'string') return 0
  return r.wordScale.find((w) => normalize(w.word) === normalize(value))?.value ?? 0
}

export const deltaOf = (r: Ruleset, given: Record<string, unknown>): MeterDelta =>
  Object.fromEntries(r.meters.list.map((m) => [m.id, word(r, given[m.id])]))

const speakerLabel = (content: Pack, state: GameState, id: string) =>
  id === 'player' ? state.player.name : firstName(characterById(content, id)?.name ?? id)

/** A memory as the summary writes it: its text, a level, and why, for Core. */
export interface WrittenMemory {
  theories?: string[]
  quotes?: string[]
  text: string
  level: Memory['level']
  why: string
  /** Ids from the scene's topics (milestone 4b); others are dropped. */
  topics?: string[]
  /** Who it is really about, as the summary names them: ids, names or "player" (milestone 4b). */
  about?: string[]
}

export interface Summary {
  /** The scene's memories, most important first (memory §3; several since milestone 4b). */
  memories: WrittenMemory[]
  /** Explicit empty list, distinct from a missing field or an unusable reply. */
  intentionalEmpty?: boolean
  /** Ids of earlier memories this scene came back to (memory §4). */
  revisited: string[]
  /** What moved their meters. */
  reason: string
  delta: MeterDelta
  others: { with: string; delta: MeterDelta; reason: string }[]
  /** How they feel as the scene ends, when it isn't about one person (milestone 4b). */
  feels?: WrittenFeeling
  /** Feelings toward a person this scene left them with (milestone 4b). */
  toward: WrittenFeeling[]
  /** Who a feeling they carry was settled with in this scene (milestone 4b). */
  resolved: string[]
  /** Other people's secrets they took in, with their memory of learning each (milestone 4b). */
  heard?: { id: string; memory: string }[]
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const LEVELS: Memory['level'][] = ['core', 'normal', 'fleeting']

/** Reads a witness's summary. A word not on the scale changes nothing; a reply that isn't JSON is taken as the memory alone. */
export function parseSummary(r: Ruleset, reply: string): Summary {
  const body = reply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  let raw: unknown
  try {
    raw = start < 0 || end < start ? undefined : JSON.parse(body.slice(start, end + 1))
  } catch {
    raw = undefined
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    // A reply cut off mid-JSON (a thinking model out of tokens, session 2026-11-07_1955_cdd1) is not a memory: keep its
    // memory field if it got that far, otherwise leave it empty so the plain memory is used. Plain prose is kept.
    const cut = body.trim().startsWith('{')
    const field = cut ? body.match(/"memory"\s*:\s*"((?:[^"\\]|\\.)*)"/) : null
    let memory = cut ? '' : body.trim()
    if (field) {
      try {
        memory = JSON.parse(`"${field[1]}"`) as string
      } catch {
        memory = ''
      }
    }
    return {
      memories: memory ? [{ text: memory, level: 'normal', why: '' }] : [],
      revisited: [],
      reason: '',
      delta: noChange(r),
      others: [],
      toward: [],
      resolved: []
    }
  }
  const given = raw as Record<string, unknown>
  const level = (x: unknown) => LEVELS.find((l) => l === text(x).toLowerCase()) ?? 'normal'
  // One memory in the shape before milestone 4b ("memory", "level") is read as a list of one; its reason stands in as why.
  const written: WrittenMemory[] = Array.isArray(given['memories'])
    ? given['memories'].filter(isObject).flatMap((m) =>
        text(m['text'])
          ? [
              {
                text: text(m['text']),
                ...(Array.isArray(m['quotes']) && { quotes: m['quotes'].map(text) }),
                ...(Array.isArray(m['theories']) && { theories: m['theories'].map(text) }),
                level: level(m['level']),
                why: text(m['why']),
                ...(Array.isArray(m['topics']) && {
                  topics: m['topics'].filter((x): x is string => typeof x === 'string').map((x) => x.trim())
                }),
                ...(Array.isArray(m['about']) && { about: m['about'].filter((x): x is string => typeof x === 'string') })
              }
            ]
          : []
      )
    : text(given['memory'])
      ? [{ text: text(given['memory']), level: level(given['level']), why: level(given['level']) === 'core' ? text(given['reason']) : '' }]
      : []
  return {
    memories: written,
    ...(Array.isArray(given['memories']) && given['memories'].length === 0 && { intentionalEmpty: true }),
    revisited: Array.isArray(given['revisited'])
      ? given['revisited'].filter((x): x is string => typeof x === 'string').map((x) => x.trim())
      : [],
    reason: text(given['reason']),
    delta: deltaOf(r, given),
    others: Array.isArray(given['others'])
      ? given['others'].flatMap((o) => {
          if (typeof o !== 'object' || o === null || typeof (o as { with?: unknown }).with !== 'string') return []
          const entry = o as Record<string, unknown>
          return [{ with: text(entry['with']), delta: deltaOf(r, entry), reason: text(entry['reason']) }]
        })
      : [],
    ...(isObject(given['feels']) && { feels: given['feels'] as WrittenFeeling }),
    toward: Array.isArray(given['toward']) ? given['toward'].filter(isObject).map((x) => x as WrittenFeeling) : [],
    resolved: Array.isArray(given['resolved']) ? given['resolved'].filter((x): x is string => typeof x === 'string') : [],
    ...(Array.isArray(given['heard']) && {
      heard: given['heard'].filter(isObject).flatMap((h) => (text(h['id']) ? [{ id: text(h['id']), memory: text(h['memory']) }] : []))
    })
  }
}

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** When a witness's summary can't be had, the game writes a plain memory and changes nothing. */
export function plainSummary(content: Pack, state: GameState, id: string): Summary {
  const c = characterById(content, id)!
  const location = locationById(content, state.scene!.locationId)!
  return {
    memories: [{ text: `${firstName(c.name)} spent time with ${state.player.name} at ${location.name}.`, level: 'fleeting', why: '' }],
    revisited: [],
    reason: '',
    delta: noChange(content.ruleset),
    others: [],
    toward: [],
    resolved: []
  }
}

/** Moves each meter by its change, kept within the ruleset's range. */
export function addMeters(r: Ruleset, m: Meters, d: MeterDelta): Meters {
  const clamp = (n: number) => Math.max(r.meters.min, Math.min(r.meters.max, n))
  return Object.fromEntries(r.meters.list.map((x) => [x.id, clamp((m[x.id] ?? r.meters.neutral) + (d[x.id] ?? 0))]))
}

/** What one witness took from the scene, as the summary screen shows it. */
export interface WitnessReport {
  id: string
  /** The scene's first memory and its level, as the summary screen shows it; `memories` holds them all. */
  memory: string
  level: Memory['level']
  memories: { id: string; text: string; level: Memory['level'] }[]
  /** Earlier memories the scene revisited, and their level now. */
  revisited: { id: string; level: Memory['level'] }[]
  /** What the game changed in the summary's memories and why: limits, the guard, forced Core (memory §4). */
  memoryNotes: string[]
  /** Other people's secrets they learned this scene, by fact id (milestone 4b). */
  heard: string[]
  reason: string
  before: Meters
  after: Meters
  /** Secrets the player learned, as text. */
  learned: string[]
  others: { with: string; before: Meters; after: Meters; reason: string }[]
  /** What they carry out of the scene: aftermath, feelings toward people, what was resolved (milestone 4b). Not shown to the player. */
  carried?: CarriedReport
  /** Set when one of their calls failed: the memory call (the game wrote a plain memory) or the relationship call (nothing moved). */
  error?: string
  /**
   * The memories aren't in yet (Milestone 6 task 9): the summary screen shows the meters, ties and what the player
   * learned once the relationship calls are in, and the memories fill in when the memory calls finish.
   */
  pending?: boolean
}

/**
 * One witness's memories from their summary (memory §3–4; milestone 4b):
 * - at most the tier's `memory.perScene`, most important first;
 * - **forced Core**: when the game recorded an event that forces one (a tie change they are part of, one of their
 *   secrets said on screen or found out by the player), the first memory is Core with that reason, outside the limits;
 * - Core the summary chose needs a why, at most the tier's `memory.core` of them, and the over-grading guard: nothing
 *   they felt in the scene reached `memory.guard`. Otherwise it is Normal, and the reason is noted;
 * - **upgrades**: an earlier memory of theirs the scene revisited has its fading clock restarted and comes back into
 *   recall if it had faded; Fleeting becomes Normal. A revisit counts toward Core only when `memory.upgrade.apartDays`
 *   have passed since the last that counted; on the `memory.upgrade.revisits`-th, Normal becomes Core if the scene's
 *   Core limit has room, shared with the summary's own Core choices (tuned 2026-11-15, user). Promoted memories can
 *   still be consolidated.
 */
function makeMemories(
  content: Pack,
  state: GameState,
  c: Character,
  summary: Summary,
  all: Memory[],
  learned: string[]
): { memories: Memory[]; mine: Memory[]; revisited: WitnessReport['revisited']; notes: string[]; heard: string[] } {
  const r = content.ruleset
  const scene = state.scene!
  const notes: string[] = []
  const short = (t: string) => `"${t.split(/\s+/).slice(0, 6).join(' ')}…"`
  const forced = [
    ...tieEventsFor(state, c.id).map(() => 'a relationship tag began or ended'),
    ...new Set(learned.map(() => 'a secret of theirs came out'))
  ][0]
  const peak = Math.max(
    scene.peaks[c.id] ?? 0,
    scene.moods[c.id]?.intensity ?? 0,
    Number(summary.feels?.intensity) || 0,
    ...summary.toward.map((t) => Number(t.intensity) || 0)
  )
  const theories = theoriesOf(scene, c.id)
  const visible = visibleTurns(scene, [c.id])
  let written = summary.memories.flatMap((m) => {
    if (!m.theories?.length) return [m]
    const ids = new Set(m.theories)
    const cited = theories.filter((t) => ids.has(t.id))
    if (cited.length !== ids.size) {
      notes.push('unheard or unknown theory in ' + m.theories.join(', '))
      return []
    }
    // Rebuild a mixed episode only from delivered dialogue and the original attributed theories.
    const quotes = new Set(m.quotes)
    const lines = cited.map(({ passage, by, text }) => ({ passage, by, text, verb: 'speculated' }))
    if (quotes.size) {
      for (const [i, turn] of scene.turns.entries()) {
        if (!sawTurn(scene, c.id, i)) continue
        for (const [j, beat] of turn.beats.entries()) {
          const passage = `t${i + 1}.${j + 1}`
          if (!quotes.has(passage) || beat.kind !== 'dialogue' || theories.some((t) => t.passage === passage)) continue
          if (!visible[i]!.beats.includes(beat) || !heardBy(scene, i, j + 1, c.id)) continue
          lines.push({ passage, by: beat.speaker, text: beat.text, verb: 'said' })
        }
      }
      // A player's input comes before beat one. Preserve the order of theories in the same line.
      const order = (id: string) => id.replace(/\.p$/, '.0')
      lines.sort((a, b) => order(a.passage).localeCompare(order(b.passage), 'en', { numeric: true }))
    }
    return [
      {
        ...m,
        text: lines.map((t) => speakerLabel(content, state, t.by) + ' ' + t.verb + ', “' + t.text + '”').join(' '),
        about: [...(m.about ?? []), ...lines.map((t) => t.by)]
      }
    ]
  })
  // Even an intentional silence or a rejected theory cannot cancel a required Core event.
  if (forced && !written.length) {
    const changes = tieEventsFor(state, c.id).map((e) =>
      tieWords(content, state, { from: e.from, to: e.to, add: e.added[0], end: e.ended[0], reason: e.reason })
    )
    if (learned.length) changes.push(`One of ${firstName(c.name)}'s secrets came out.`)
    written = [{ text: changes.join(' '), level: 'core', why: forced }]
  }
  if (written.length > r.memory.perScene[c.tier]) {
    notes.push(`kept the first ${r.memory.perScene[c.tier]} of ${written.length} memories`)
    written = written.slice(0, r.memory.perScene[c.tier])
  }
  let chosen = 0
  const graded = written.map((m, i): WrittenMemory => {
    if (forced && i === 0) return { ...m, level: 'core', why: m.why || forced }
    if (m.level !== 'core') return m
    const down = !m.why
      ? 'no reason given'
      : peak < r.memory.guard
        ? 'nothing felt in the scene was strong enough'
        : chosen >= r.memory.core[c.tier]
          ? `over the limit of ${r.memory.core[c.tier]}`
          : ''
    if (down) {
      notes.push(`${short(m.text)}: Normal, not Core (${down})`)
      return { ...m, level: 'normal' }
    }
    chosen++
    return m
  })
  let memories = [...all]
  const place = scene.locationId
  const allowed = new Set(sceneTopics(content, state, c.id).map((t) => t.id))
  const dropped = [...new Set(graded.flatMap((m) => (m.topics ?? []).filter((t) => !allowed.has(t))))]
  if (dropped.length > 0) notes.push(`dropped topics that didn't come up: ${dropped.join(', ')}`)
  const about = ['player', ...witnesses(state).filter((x) => x !== c.id)]
  // Who a memory is about (5c follow-up): the people the summary names, plus anyone the scene changed something with,
  // from what the engine recorded: a tie change, a feeling toward them, meters toward the player that moved, the player
  // finding out one of their secrets, or the player reading them. Being there isn't enough.
  const changed = new Set<string>([
    ...tieEventsFor(state, c.id).map((e) => (e.from === c.id ? e.to : e.from)),
    ...summary.toward
      .flatMap((t) => (typeof t.who === 'string' ? [whoIs(content, state, c.id, t.who)] : []))
      .filter((x): x is string => !!x),
    ...(Object.values(summary.delta).some((d) => d !== 0) ||
    learned.length > 0 ||
    scene.turns.some((t) => (t.reads ?? []).some((x) => x.by === 'player' && x.target === c.id))
      ? ['player']
      : [])
  ])
  const focusOf = (m: WrittenMemory) => [
    ...new Set([
      ...(m.about ?? []).map((w) => whoIs(content, state, c.id, w)).filter((x): x is string => !!x && about.includes(x)),
      ...[...changed].filter((x) => about.includes(x))
    ])
  ]
  const mine: Memory[] = []
  for (const m of graded) {
    const made: Memory = {
      id: memoryId(memories, c.id),
      owner: c.id,
      text: m.text,
      level: m.level,
      ...(m.level === 'core' && m.why && { reason: m.why }),
      scene: scene.id,
      place,
      at: state.time,
      revisits: 0,
      fadeFrom: state.time,
      about,
      focus: focusOf(m),
      inRecall: true,
      topics: [...new Set((m.topics ?? []).filter((t) => allowed.has(t)))]
    }
    memories = [...memories, made]
    mine.push(made)
  }
  const revisited: WitnessReport['revisited'] = []
  for (const id of new Set(summary.revisited)) {
    const was = memories.find((m) => m.id === id && m.owner === c.id && m.at < state.time)
    if (!was) {
      notes.push(`revisited "${id}": not one of their earlier memories`)
      continue
    }
    const U = r.memory.upgrade
    const counts = daysSince(was.counted ?? was.at, state.time) >= U.apartDays
    const revisits = was.revisits + (counts ? 1 : 0)
    let level: Memory['level'] = was.level === 'fleeting' ? 'normal' : was.level
    if (was.level === 'normal' && counts && revisits >= U.revisits) {
      if (chosen < r.memory.core[c.tier]) {
        level = 'core'
        chosen++
        notes.push(`${short(was.text)}: Core after ${revisits} revisits`)
      } else notes.push(`${short(was.text)}: stays Normal after ${revisits} revisits (over the limit of ${r.memory.core[c.tier]})`)
    }
    const next: Memory = {
      ...was,
      level,
      revisited: state.time,
      revisits,
      ...(counts && { counted: state.time }),
      ...(level === 'core' && was.level === 'normal' && { promoted: true }),
      fadeFrom: state.time,
      inRecall: true
    }
    memories = memories.map((m) => (m === was ? next : m))
    revisited.push({ id, level })
  }
  // Secrets they learned (milestone 4b): accepted only from what came out in front of them; each a memory of at least
  // Normal outside the limits. The memory recounts learning it; the knowledge itself is the pool's (`applyAudit`).
  const heard: string[] = []
  const exposed = exposedTo(content, state, c)
  for (const h of summary.heard ?? []) {
    const e = exposed.find((x) => x.id === h.id)
    if (!e || heard.includes(e.id)) {
      notes.push(`heard "${h.id}": it didn't come out in front of them this scene`)
      continue
    }
    const text = h.memory || `${firstName(c.name)} learned ${firstName(e.holder.name)}'s secret: ${e.text}`
    const made: Memory = {
      id: memoryId(memories, c.id),
      owner: c.id,
      text,
      level: 'normal',
      scene: scene.id,
      place,
      at: state.time,
      revisits: 0,
      fadeFrom: state.time,
      about: [e.holder.id],
      focus: [e.holder.id],
      inRecall: true,
      topics: [e.id]
    }
    memories = [...memories, made]
    mine.push(made)
    heard.push(e.id)
  }
  // Everyone present takes in a secret that came out in front of them (decided 2026-11-16, user, after the
  // end-of-Milestone-4 bench run 2: a summary left one out of `heard` though its memory was about it). One the summary
  // left out is learned all the same: a memory of theirs from this scene tagged with it recounts it (at least Normal),
  // or the game writes a plain one.
  for (const e of exposed.filter((x) => !heard.includes(x.id))) {
    const tagged = mine.find((m) => (m.topics ?? []).includes(e.id))
    if (tagged) {
      const made: Memory = { ...tagged, level: tagged.level === 'fleeting' ? 'normal' : tagged.level }
      memories = memories.map((m) => (m === tagged ? made : m))
      mine[mine.indexOf(tagged)] = made
    } else {
      const made: Memory = {
        id: memoryId(memories, c.id),
        owner: c.id,
        text: `${firstName(c.name)} learned ${firstName(e.holder.name)}'s secret: ${e.text}`,
        level: 'normal',
        scene: scene.id,
        place,
        at: state.time,
        revisits: 0,
        fadeFrom: state.time,
        about: [e.holder.id],
        focus: [e.holder.id],
        inRecall: true,
        topics: [e.id]
      }
      memories = [...memories, made]
      mine.push(made)
    }
    notes.push(`heard "${e.id}": left out of the summary, learned all the same`)
    heard.push(e.id)
  }
  return { memories, mine, revisited, notes, heard }
}

/**
 * Closes the scene: each witness's memory is stored, their meters toward the player and toward the other witnesses
 * move by the words they chose (kept within the ruleset's range), whoever a secret truly came out in front of, the player
 * included, what the scene taught goes into the pool as the knowledge audit confirmed it, with the rumors settled (`applyAudit`, Milestone 6.6 tasks 5 and 6; without an audit, the bookkeeper's marks as proposed), and the scene is cleared. Only secrets the character actually has and only witnesses who were there are accepted. What each
 * witness carries out of the scene (aftermath, feelings toward a person) is applied after the meters (`applyCarried`),
 * and everyone who was there has now seen the player (`lastSeen`).
 */
export function applySummaries(
  content: Pack,
  state: GameState,
  summaries: { id: string; summary: Summary; error?: string }[],
  audit: AuditOutcome = confirmedAsProposed(content, state)
): { state: GameState; reports: WitnessReport[] } {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const present = witnesses(state)
  let meters = { ...state.meters }
  let relations: Relation[] = [...state.relations]
  // What the scene taught, as the knowledge audit confirmed it, and the rumors settled (Milestone 6.6 tasks 5 and 6).
  // Then the pool's upkeep on the closing snapshot (task 7): expiry, and versions nobody holds.
  const { knowledge } = closeKnowledge(content, { ...state, knowledge: applyAudit(content, state, audit).knowledge })
  const memories: Memory[] = [...state.memories]
  const reports: WitnessReport[] = []
  const r = content.ruleset
  // Whatever faded since the last upkeep ends first, so a repeat is counted against the history as it stands.
  let { aftermath, endedFeelings } = fade(r, state)

  for (const { id, summary, error } of summaries) {
    const c = characterById(content, id)
    if (!c || !present.includes(id)) continue
    const before = scene.baseline[id] ?? meters[id]!
    const after = addMeters(r, meters[id]!, summary.delta)
    meters = { ...meters, [id]: after }

    // What the player found out is the game's record of what came out on screen, not the witness's say (milestone 4c;
    // decided 2026-11-16, user): each of their secrets given away this scene, as the pool now records it.
    const learnedSecrets = revealedSecrets(content, state, c)

    const made = makeMemories(
      content,
      state,
      c,
      summary,
      memories,
      learnedSecrets.map((s) => s.id)
    )
    memories.splice(0, memories.length, ...made.memories)
    const level: Memory['level'] = made.mine[0]?.level ?? 'fleeting'

    const others: WitnessReport['others'] = []
    for (const o of summary.others) {
      const other = present.find(
        (x) => x !== id && (x === o.with.toLowerCase() || characterById(content, x)?.name.toLowerCase().startsWith(o.with.toLowerCase()))
      )
      if (!other) continue
      const existing = relations.find((r) => r.from === id && r.to === other)
      // Relations are created where there's a reason; sharing a scene is one.
      const fresh = { ...r.relations.start }
      const start: Relation = existing ?? { from: id, to: other, tags: [], meters: fresh }
      const moved = addMeters(r, start.meters, o.delta)
      const next = { ...start, meters: moved }
      relations = existing ? relations.map((r) => (r === existing ? next : r)) : [...relations, next]
      others.push({ with: other, before: start.meters, after: moved, reason: o.reason })
    }

    const applied = applyCarried(
      content,
      state,
      { aftermath, endedFeelings, meters, relations },
      id,
      { ...summary, level: made.mine.some((m) => m.level === 'core') ? 'core' : level },
      scene.id
    )
    ;({ aftermath, endedFeelings, meters, relations } = applied.world)
    // A repeat moved a meter after the summary's words did: the report shows where things ended up.
    const othersAfter = others.map((o) => ({ ...o, after: relations.find((x) => x.from === id && x.to === o.with)?.meters ?? o.after }))
    reports.push({
      id,
      memory: made.mine[0]?.text ?? '',
      level,
      memories: made.mine.map((m) => ({ id: m.id, text: m.text, level: m.level })),
      revisited: made.revisited,
      memoryNotes: made.notes,
      heard: made.heard,
      reason: summary.reason,
      before,
      after: meters[id]!,
      learned: learnedSecrets.map((s) => s.entry.text),
      others: othersAfter,
      carried: applied.report,
      ...(error && { error })
    })
  }

  const lastSeen = { ...state.lastSeen, ...Object.fromEntries(present.map((id) => [id, state.time])) }
  return { state: { ...state, meters, relations, knowledge, memories, aftermath, endedFeelings, lastSeen, scene: null }, reports }
}
