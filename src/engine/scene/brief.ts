import { ownedDetails } from './facts'
import { mentions, tokensOf } from '@engine/codex'
import { firstName } from '@engine/core'
import { caresAbout, feelingWords, nature, tagWord, type Character, type TieTag } from '@engine/characters'
import { shown } from './feelings'
import { characterById, locationById, placeIdOf, type Pack } from '@engine/pack'
import { meterWords, type Ruleset } from '@engine/rules'
import { absenceWords, carrying, knownByName, knownSecrets, seenAs, type GameState, type Relation } from '@engine/state'
import { recall } from '@engine/memory'
import { presentCast } from './sceneText'
import { hasOwnTopic } from './addressed'

/**
 * The director's briefs (director writer §7, milestone 4a). Every character present gets a compact, always-on brief:
 * who they are, a portrayal cue, their nature and what they care about in a line each, what they want now, mood, held
 * secrets (milestone 3.5's display, unchanged), feelings and ties toward the player and the others here, and, for a
 * Major Character, a close-ties line. Everything else on the card is optional detail, chosen by rule for this turn:
 * knowledge, long-term goals, contradictions, history notes, ties to people who aren't here and motives. Candidates
 * are ranked across the whole scene and share one token budget (the ruleset's `briefs.detailTokens`). No model call.
 */

/** What an optional detail is. Knowledge keeps its fact id (`<character>.k<n>`), which moves cite in `uses`. */
export type DetailKind = 'knows' | 'goal' | 'contradiction' | 'note' | 'absent' | 'motive' | 'memory'

/**
 * Why a detail made the brief, strongest first: it helps answer or understand the player's action; it could change
 * someone's immediate choice; it is relevant texture.
 */
export const DETAIL_RANKS = ['answer', 'choice', 'texture'] as const
export type DetailRank = (typeof DETAIL_RANKS)[number]

export interface BriefDetail {
  id: string
  /** The character whose brief it goes in. */
  owner: string
  kind: DetailKind
  /** The line as the brief shows it. */
  text: string
  rank: DetailRank
  /** What brought it in, in a few words, for the trace ("player's words: route", "named: Ada", "carried"). */
  trigger: string
  /** Estimated tokens of its line. */
  tokens: number
}

/** What the briefs carried this turn, for the trace and the bench (milestone 4a acceptance 9). */
export interface BriefTrace {
  /** The shared budget for optional detail, and what the selected detail cost. */
  budget: number
  used: number
  /** Estimated tokens of each character's always-on brief, apart from optional detail. */
  recurring: Record<string, number>
  selected: Omit<BriefDetail, 'text'>[]
  /** Details that qualified but didn't fit the budget, or were over a cap on people who aren't here. */
  cut: (Omit<BriefDetail, 'text'> & { why: 'budget' | 'absent cap' })[]
  /**
   * Older logs only: details carried from last turn that a clear change of topic let go. Carrying went with the
   * `situation` pipeline's moves (Milestone 5 task 9; retired by the user, 2026-11-28).
   */
  dropped?: string[]
  /** Estimated tokens of each character's recalled memories, reported apart (memory §6; milestone 4b). */
  memories?: Record<string, number>
  /** The memories recalled into each character's brief, by id (milestone 4d: Turn details' People tab); always set since then, so an older log is the one without it. */
  recalled?: Record<string, string[]>
}

export interface Briefs {
  /** Each present character's brief as the director reads it. */
  sheets: Record<string, string>
  details: BriefDetail[]
  trace: BriefTrace
}

/** Words that say nothing about what a line is about. */
const STOP = new Set(
  'about above across after again against also always another anyone anything around because been before being better between both cannot could does doing down during each either else enough even ever every from going gone have having here hers herself himself into just know knows like little long make many maybe might mine more most much must myself need never next nobody none nothing often once only other others ours over own quite rather really right said same says should since some someone something still such sure take tell than that thats their theirs them then there these they thing things think this those though through tonight under until upon very want wants were what when where whether which while whom whose will with without would your yours yourself yeah okay well tell asks asked onto into upon toward towards keep kept gets got make made'.split(
    ' '
  )
)

/**
 * Three-letter words that say nothing about a topic. Three-letter words came in on 2026-11-25: "what's the job?" matched
 * nothing, since only words of four letters counted, so a fixer's job never reached the brief once her example line
 * stopped carrying it, and the writer made a job up (bench `2026-11-26T00-02-46-run`, three different jobs in three plays).
 */
const SHORT_STOP = new Set(
  "the and you are was for not but his her its our who why how can did had has may now off one out own say see she too two use way yes yet any all get got let lot put saw set sit try ask big bit few new old far ago per via hey him nor nah huh aye i'm i'd i'll we'd he's yep".split(
    ' '
  )
)

const stem = (w: string) => w.replace(/'s$/, '').replace(/(?<=.{4})(?:ing|ed|es|s)$/, '')

/**
 * The words of a text that could say what it's about: three letters or more, lower case, roughly stemmed. Names are
 * left out (`skip`): a named person is matched as a name, so a name never counts twice.
 */
export function contentWords(text: string, skip: Set<string> = new Set()): Set<string> {
  const words =
    text
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .match(/[a-z][a-z'-]{2,}/g) ?? []
  return new Set(
    words.map((w) => stem(w.replace(/['-]+$/, ''))).filter((w) => w.length >= 3 && !STOP.has(w) && !SHORT_STOP.has(w) && !skip.has(w))
  )
}

/**
 * Words of gesture, posture and the body, which say what someone does, not what they are talking about (Milestone 6.5
 * task 7, W14: "raised" in "a raised eyebrow" ranked a guild raising its dues as an answer to the player).
 */
const INCIDENTAL = new Set(
  (
    'look looks looked glance stare watch eye eyes eyebrow brow nod shrug smile grin frown sigh lean sit sits stand stands ' +
    'turn turns turned raise raised lift lifted step steps wave point shake hand hands head face arm arms shoulder finger ' +
    'fingers back voice slide slides come came didn'
  )
    .split(' ')
    .map((w) => stem(w))
)

/**
 * What the player's words are about (task 7): their speech when the input quotes any, since the rest describes what
 * they do ("I slide into Ada's booth. \"What's the job?\"" is about the job, not the booth: "booth" and "bar" brought
 * in eight details), less words of gesture and the body.
 */
export function topicWords(input: string, skip: Set<string> = new Set()): Set<string> {
  const quoted = [...input.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1]).join(' ')
  return new Set([...contentWords(quoted.trim() ? quoted : input, skip)].filter((w) => !INCIDENTAL.has(w)))
}

/**
 * Whether the player has moved on from the last turn (task 7, W1 and W6): their words have a topic of their own and
 * share none with the last turn. Then the last turn's words bring nothing in: not a detail, not a secret.
 */
export function movedOn(content: Pack, state: GameState, input: string): boolean {
  const last = state.scene!.turns.at(-1)
  if (!last || !hasOwnTopic(content, state, input) || BACK.test(input)) return false
  const recent = contentWords([last.player, ...last.beats.map((b) => b.text)].join('\n'))
  return ![...topicWords(input)].some((w) => recent.has(w))
}

/**
 * Words that point back at what was just said ("What do you make of this?", "Do you buy that?", "Who left it?"): the
 * player is still on the last turn's subject, whatever else they say (task 7: 8 of 23 turns read as moved on did this).
 */
const BACK = /\b(this|that|these|those|it|he|she|they|him|her|them)\b/i

/** Whether the player's words point back at what was just said (`BACK`). */
export const pointsBack = (input: string): boolean => BACK.test(input)

/** Every name word in the pack's cast and the player's, lower case, for `contentWords` to skip. */
const nameWords = (content: Pack, state: GameState) =>
  new Set([...content.characters.map((c) => c.name), state.player.name].flatMap((n) => n.toLowerCase().split(/\s+/)).map(stem))

/**
 * The words two texts share, when they say the texts are about the same thing. Against the player's few words one
 * longer word is enough; against a whole turn of dialogue, which shares a common word with almost anything, it takes
 * two, one of them longer.
 */
function shared(a: Set<string>, b: Set<string>, strict = false): string[] {
  const both = [...a].filter((w) => b.has(w))
  return (strict ? both.length >= 2 && both.some((w) => w.length >= 5) : both.length >= 1) ? both : []
}

/** What the turn's selection reads: the player's words, the last turn, the running summary, and who was addressed. */
interface Signals {
  input: string
  inputWords: Set<string>
  recent: string
  recentWords: Set<string>
  summaryWords: Set<string>
  /** Present characters the player named. */
  addressed: Set<string>
  /** Who had a line last turn. */
  spokeLast: Set<string>
  /** The player's words have moved on from the last turn's (`movedOn`). */
  movedOn: boolean
}

const namesOf = (c: Character) => [c.name, firstName(c.name)]

function signals(content: Pack, state: GameState, input: string): Signals {
  const scene = state.scene!
  const last = scene.turns.at(-1)
  const recent = last ? [last.player, ...last.beats.map((b) => b.text)].join('\n') : ''
  const skip = nameWords(content, state)
  const inputWords = topicWords(input, skip)
  const recentWords = contentWords(recent, skip)
  const addressed = new Set(presentCast(scene).filter((id) => namesOf(characterById(content, id)!).some((n) => mentions(input, n))))
  return {
    input,
    inputWords,
    recent,
    recentWords,
    summaryWords: contentWords(scene.summary, skip),
    addressed,
    spokeLast: new Set(last?.speakers ?? []),
    movedOn: movedOn(content, state, input)
  }
}

/** Tags in words, for the director: a private one says so. */
const tagsForDirector = (r: Ruleset, tags: TieTag[]) => tags.map((t) => `${tagWord(r, t)}${t.private ? ' (private)' : ''}`).join(', ')

const firstSentence = (t: string) => t.trim().match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? t.trim()

/** Every optional detail a present character's brief could carry, with what it is about (for matching). */
interface Candidate {
  id: string
  owner: string
  kind: DetailKind
  text: string
  /** Words it is about, and the first names of the people it names. */
  words: Set<string>
  names: string[]
  /** Another character it concerns (a note or a tie). */
  other?: string
}

function candidates(content: Pack, state: GameState): Candidate[] {
  const r = content.ruleset
  const present = presentCast(state.scene!)
  const skip = nameWords(content, state)
  const words = (text: string) => contentWords(text, skip)
  const named = (text: string) => content.characters.filter((c) => namesOf(c).some((n) => mentions(text, n))).map((c) => firstName(c.name))
  // Matched on the line's own words, never its fact id: "[ada.k2]" would name Ada.
  const of = (owner: string, id: string, kind: DetailKind, text: string, about = text): Candidate => ({
    id,
    owner,
    kind,
    text,
    words: words(about),
    names: named(about)
  })
  return present.flatMap((who) => {
    const c = characterById(content, who)
    if (!c) return []
    const ties = state.relations.filter((x) => x.from === c.id)
    const tie = (x: Relation) => {
      const o = characterById(content, x.to)
      if (!o) return undefined
      const tags = x.tags.filter((t) => !t.private)
      return { o, tags }
    }
    return [
      ...ownedDetails(content, state, c.id).map(({ id, text }) => of(c.id, id, 'knows', '[' + id + '] ' + text, text)),
      ...c.knowledge.map((k, i) => of(c.id, `${c.id}.k${i + 1}`, 'knows', `[${c.id}.k${i + 1}] ${k}`, k)),
      ...c.agenda.longTerm.map((g, i) => of(c.id, `${c.id}.goal${i + 1}`, 'goal', `Wants: ${g}`)),
      ...c.contradictions.map((x, i) => of(c.id, `${c.id}.torn${i + 1}`, 'contradiction', `Torn: ${x}`)),
      ...c.motives.map((m, i) =>
        of(c.id, `${c.id}.motive${i + 1}`, 'motive', `Bound to the player (${m.type}, ${m.strength}): ${m.reason}`)
      ),
      // Other people's secrets they know, learned in play (milestone 4b) or from the start: by the secret's id, so a
      // move can use it when it comes up. The entry's text only: the keeper's part and feelings are the keeper's.
      ...knownSecrets(content, state, c.id).flatMap((s) => {
        const holder = characterById(content, s.keeper)
        const secret = `${s.keeper}.${s.id}`
        return holder
          ? [
              of(
                c.id,
                `${c.id}:${secret}`,
                'knows',
                `[${secret}] Knows ${firstName(holder.name)}'s secret: ${s.entry.text}`,
                `${s.entry.text} ${s.entry.keywords.join(' ')}`
              )
            ]
          : []
      }),
      // Memories not recalled for the scene, faded ones included, come in when the conversation reaches them (memory §6).
      // One merged by consolidation doesn't: the memory it was merged into stands for it (found by task 6's long run).
      ...(() => {
        const recalled = new Set(recall(r, state, c).map((m) => m.id))
        return state.memories
          .filter((m) => m.owner === c.id && !recalled.has(m.id) && !m.mergedInto)
          .map((m) => of(c.id, m.id, 'memory', `Remembers (${m.level}): ${m.text}`, m.text))
      })(),
      ...ties.flatMap((x) => {
        const t = tie(x)
        if (!t || !x.note) return []
        // Matched on the person's name and the history, not the tag word: "the client" isn't about any one client.
        if (present.includes(x.to)) {
          return [
            {
              ...of(c.id, `note.${c.id}.${x.to}`, 'note', `With ${firstName(t.o.name)}: ${x.note}`),
              names: [firstName(t.o.name)],
              other: x.to,
              words: words(x.note)
            }
          ]
        }
        const tags = tagsForDirector(r, x.tags)
        return [
          {
            ...of(c.id, `tie.${c.id}.${x.to}`, 'absent', `Not here: ${t.o.name}${tags ? ` (${tags})` : ''}: ${x.note}`),
            names: [firstName(t.o.name)],
            other: x.to,
            words: words(x.note)
          }
        ]
      })
    ]
  })
}

/** Ranks one candidate for this turn, or leaves it out. */
function rankOf(
  content: Pack,
  state: GameState,
  s: Signals,
  x: Candidate
): { rank: DetailRank; trigger: string; score: number } | undefined {
  const inInput = shared(x.words, s.inputWords)
  // A name brings in what the person spoken to knows or feels about them, not what everyone here does (task 7, W14:
  // naming one person ranked every fact and note about her, from all four people, as an answer). Asking the room, with no one
  // here addressed, a name still reaches everyone.
  // A long-term goal comes in only on what the player asks about or puts to its holder, never on a name it shares (task 2,
  // question 1; task 7): asking which exit someone used isn't asking about a plan to bring them down.
  const namedNow =
    x.kind !== 'goal' && (s.addressed.size === 0 || s.addressed.has(x.owner)) ? x.names.filter((n) => mentions(s.input, n)) : []
  const roleWord = x.kind === 'absent' || x.kind === 'note' ? tieWordsSaid(content, state, x, s.input) : []
  if (inInput.length > 0 || namedNow.length > 0 || roleWord.length > 0) {
    const why = [
      ...namedNow.map((n) => `named: ${n}`),
      ...roleWord.map((w) => `said: ${w}`),
      ...(inInput.length > 0 ? [`player's words: ${inInput.join(', ')}`] : [])
    ]
    return { rank: 'answer', trigger: why.join('; '), score: inInput.length + 2 * namedNow.length + 2 * roleWord.length }
  }
  // A pair speaking to each other, or both in last turn's exchange: their history shapes what they say next.
  if (x.kind === 'note' && x.other && s.spokeLast.has(x.owner) && s.spokeLast.has(x.other))
    return { rank: 'choice', trigger: 'the pair spoke last turn', score: 1 }
  if (x.kind === 'motive' && s.addressed.has(x.owner)) return { rank: 'choice', trigger: 'addressed', score: 1 }
  // Once the player has moved on, the last turn's words bring nothing in (task 7, W1).
  if (s.movedOn) {
    if (x.kind === 'memory') return undefined
    if (x.kind === 'absent' && x.other && hauntsHere(content, state, x.other))
      return { rank: 'texture', trigger: 'a haunt of theirs', score: 0 }
    return summaryRank(x, s)
  }
  // A memory comes back on the player's words or last turn's, not on the summary or a haunt.
  if (x.kind === 'memory') {
    const inRecent = shared(x.words, s.recentWords, true)
    return inRecent.length > 0 ? { rank: 'choice', trigger: `last turn: ${inRecent.join(', ')}`, score: inRecent.length } : undefined
  }
  const inRecent = shared(x.words, s.recentWords, true)
  const namedRecent = x.names.filter((n) => mentions(s.recent, n))
  if (x.kind !== 'note' && (inRecent.length > 0 || (x.kind === 'absent' && namedRecent.length > 0))) {
    return {
      rank: 'choice',
      trigger: inRecent.length > 0 ? `last turn: ${inRecent.join(', ')}` : `named last turn: ${namedRecent.join(', ')}`,
      score: inRecent.length + namedRecent.length
    }
  }
  if (x.kind === 'absent' && x.other && hauntsHere(content, state, x.other))
    return { rank: 'texture', trigger: 'a haunt of theirs', score: 0 }
  return summaryRank(x, s)
}

/** Texture from earlier in the scene: words the running summary shares with it. */
function summaryRank(x: Candidate, s: Signals): { rank: DetailRank; trigger: string; score: number } | undefined {
  const inSummary = shared(x.words, s.summaryWords, true)
  return inSummary.length > 0 && x.kind !== 'note'
    ? { rank: 'texture', trigger: `earlier in the scene: ${inSummary.join(', ')}`, score: inSummary.length }
    : undefined
}

/**
 * Tag words for the other person said about the owner (relationships §3: "your sister" matches a sibling tag). The word
 * has to belong to someone, "your", "his", "their" or a name's "'s", so a passing "the client" doesn't count.
 */
function tieWordsSaid(content: Pack, state: GameState, x: Candidate, text: string): string[] {
  const rel = state.relations.find((y) => y.from === x.owner && y.to === x.other)
  const owner = characterById(content, x.owner)
  const whose = ['your', 'his', 'her', 'their', ...(owner ? namesOf(owner).map((n) => `${n}'s`) : [])]
  return (rel?.tags ?? [])
    .filter((t) => !t.private)
    .map((t) => tagWord(content.ruleset, t))
    .filter((w) => whose.some((p) => mentions(text, `${p} ${w}`)))
}

/** Whether the scene's place is one of a character's haunts. */
function hauntsHere(content: Pack, state: GameState, id: string): boolean {
  const location = locationById(content, state.scene!.locationId)
  const codexId = (location && placeIdOf(location)) ?? location?.id
  return !!characterById(content, id)?.haunts.some((h) => h.location === codexId)
}

const RANK = { answer: 0, choice: 1, texture: 2 } as const

/** Chooses this turn's optional detail for everyone present, within the shared budget. */
export function selectDetails(
  content: Pack,
  state: GameState,
  input: string
): { details: BriefDetail[]; trace: Omit<BriefTrace, 'recurring'> } {
  const r = content.ruleset
  const s = signals(content, state, input)
  const ranked = candidates(content, state).flatMap((x) => {
    const how = rankOf(content, state, s, x)
    return how ? [{ ...x, ...how }] : []
  })
  ranked.sort(
    (a, b) =>
      RANK[a.rank] - RANK[b.rank] ||
      Number(s.addressed.has(b.owner)) - Number(s.addressed.has(a.owner)) ||
      b.score - a.score ||
      a.id.localeCompare(b.id)
  )
  const budget = r.briefs.detailTokens
  let left = budget
  const absentBy = new Map<string, number>()
  let absentAll = 0
  const details: BriefDetail[] = []
  const cut: BriefTrace['cut'] = []
  for (const x of ranked) {
    const detail: BriefDetail = {
      id: x.id,
      owner: x.owner,
      kind: x.kind,
      text: x.text,
      rank: x.rank,
      trigger: x.trigger,
      tokens: tokensOf(x.text)
    }
    const { text: _text, ...traced } = detail
    if (x.kind === 'absent' && ((absentBy.get(x.owner) ?? 0) >= r.briefs.absentPerCharacter || absentAll >= r.briefs.absentPerScene)) {
      cut.push({ ...traced, why: 'absent cap' })
      continue
    }
    if (detail.tokens > left) {
      cut.push({ ...traced, why: 'budget' })
      continue
    }
    left -= detail.tokens
    if (x.kind === 'absent') {
      absentBy.set(x.owner, (absentBy.get(x.owner) ?? 0) + 1)
      absentAll++
    }
    details.push(detail)
  }
  return {
    details,
    trace: {
      budget,
      used: budget - left,
      selected: details.map(({ text: _text, ...d }) => d),
      cut
    }
  }
}

/**
 * Every optional detail as a full card would carry it, for comparing full cards with selected briefs on the same
 * scene (milestone 4a acceptance 9) and for the bench. Not used in play.
 */
export function fullDetails(content: Pack, state: GameState): BriefDetail[] {
  return candidates(content, state).map((x) => ({
    id: x.id,
    owner: x.owner,
    kind: x.kind,
    text: x.text,
    rank: 'texture',
    trigger: 'full card',
    tokens: tokensOf(x.text)
  }))
}

/** The close-ties line (relationships §3, Major Characters only): up to the ruleset's count of people not here, family first. */
export function closeTies(content: Pack, state: GameState, c: Character): string {
  const r = content.ruleset
  if (c.tier !== 'major') return ''
  const present = new Set(presentCast(state.scene!))
  const family = new Set(r.ties.tags.filter((t) => t.family).map((t) => t.id))
  return state.relations
    .filter((x) => x.from === c.id && !present.has(x.to) && x.tags.some((t) => !t.private))
    .map((x, i) => ({ x, i, family: x.tags.some((t) => family.has(t.tag)) }))
    .sort((a, b) => Number(b.family) - Number(a.family) || a.i - b.i)
    .slice(0, r.briefs.closeTies)
    .map(
      ({ x }) =>
        `${x.tags
          .filter((t) => !t.private)
          .map((t) => tagWord(r, t))
          .join(', ')}: ${firstName(characterById(content, x.to)?.name ?? x.to)}`
    )
    .join(' · ')
}

/** The always-on part of a brief, before any optional detail. */
/**
 * What they feel now and how much of it shows (npc design §7, milestone 4b), with their comfort: the director plays the
 * scene through the feeling and sees what others can see of it.
 */
function moodLine(content: Pack, state: GameState, id: string): string {
  const scene = state.scene!
  const f = scene.moods[id]
  const s = f ? shown(content, state, id, f) : undefined
  return `Mood now: ${feelingWords(content.ruleset, f)}${s ? `; it shows as: ${s.band}` : ''}. Comfort ${scene.comfort[id] ?? 3}/5.`
}

/**
 * What they carry into the scene (npc design §7, milestone 4b): aftermath, feelings toward the people here and the
 * player, and how long since they saw the player when they would notice. Feelings toward people not here stay out.
 */
function carriedLines(content: Pack, state: GameState, id: string, present: string[]): string[] {
  const { general, toward } = carrying(content, state, id, [...present, 'player'])
  const absence = absenceWords(content, state, id)
  return [
    general.length > 0 ? `Carrying: ${general.join('; ')}.` : '',
    toward.length > 0 ? `Feelings toward people here: ${toward.join('; ')}.` : '',
    absence ? `${absence[0]!.toUpperCase()}${absence.slice(1)} before this scene.` : ''
  ].filter(Boolean)
}

export function recurringLines(content: Pack, state: GameState, c: Character, tierWords: string): string[] {
  const r = content.ruleset
  const scene = state.scene!
  const present = presentCast(scene)
  const meters = state.meters[c.id]
  const playerTie = state.playerTies[c.id]
  const others = state.relations
    .filter((x) => x.from === c.id && present.includes(x.to))
    .map(
      (x) =>
        `${firstName(characterById(content, x.to)?.name ?? x.to)}: ${[x.tags.length > 0 && tagsForDirector(r, x.tags), meterWords(r, x.meters)].filter(Boolean).join(' · ')}`
    )
  const ties = closeTies(content, state, c)
  const natureLine = nature(r, c)
  const cares = caresAbout(r, c)
  return [
    `## ${c.name} [id: ${c.id}] — ${tierWords}${state.party.includes(c.id) ? ", in the player's party" : ''}${c.age && r.people.ages.minors.includes(c.age) ? `, ${c.age}` : ''}, ${c.species}, ${c.pronouns}`,
    // A stranger to the player (m6-set-3: drawn in as "the woman by the door", then taken for someone else).
    !knownByName(content, state, c.id) &&
      `The player doesn't know their name yet: to the player they are "${seenAs(content, state, c.id)}".`,
    `Who: ${c.role}`,
    `Cue: ${firstSentence(c.portrait)}`,
    natureLine && `Nature: ${natureLine}`,
    cares && `Cares about: ${cares}`,
    moodLine(content, state, c.id),
    ...carriedLines(content, state, c.id, present),
    meters &&
      `Toward the player: ${meterWords(r, meters)}${playerTie ? ` · ${[tagsForDirector(r, playerTie.tags), playerTie.note].filter(Boolean).join(': ')}` : ''}`,
    others.length > 0 && `Toward others here: ${others.join('; ')}`,
    ties && `Close ties, not here: ${ties}`
  ].filter((x): x is string => !!x)
}
