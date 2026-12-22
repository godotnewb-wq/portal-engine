import { contentWords } from './brief'
import { isSuccess } from '@engine/rules'
import {
  addressedTo,
  amountsSupported,
  citedSentence,
  passageText,
  firstName,
  namesCharacter,
  negated,
  quotedIn as quoted,
  traced,
  type CallTrace,
  type LlmReply,
  type Prompt
} from '@engine/core'
import { readFeeling, shadeList } from '@engine/characters'
import { characterById, placeNamed, placeOfLocation, type Pack } from '@engine/pack'
import { holdsSecret, knownSecrets, secretById as keptById, secretKnowers, secretsOf } from '@engine/state'
import type { Beat, Bookkeeping, GameState, Term, TermChange } from '@engine/state'
import { NEW_FACT_WORDS } from './plan'
import { canSay, sceneFacts } from './facts'
import { statesFact } from './phrases'
import { DAYS, PERIODS, daysOf, minutesOf, timeOfDay, windowsOverlap, type Window } from '@engine/time'
import { termLines } from './terms'
import { nowText } from './when'
import { presentCast, speakerName, turnText } from './sceneText'
import { type TurnWritten } from './planShape'

/**
 * The bookkeeper (milestone 4c; milestone-4 plan Part 4c, decisions J–L, 2026-11-18, user): one call after each turn
 * is shown, while the player reads, that records what the turn did on screen. The director plans; this reads what
 * the writer actually wrote. The model judges language only (was a secret said as known, guessed at, or shown?); the
 * game decides authority: who could say it, whether that teaches anyone, and whether it was a leak.
 *
 * - **A secret comes out** only when it is confirmed by someone who could say it (its holder, not keeping it that
 *   turn; someone who knew it; the player, who knew it) or when the prose shows the fact itself. Then everyone present
 *   learns it (the shared-scene rule since 4b).
 * - **Part of a secret** said as true (Milestone 5 plan, Q11) is kept and shown and teaches no one; only all of it does.
 * - **A guess reveals nothing**, even a right one (J), and is only someone putting forward what the hidden part
 *   might be. A question, a dodge, a denial or a hint is talk **around** it, kept and teaching no one; a guess by
 *   someone who knows the secret is turned down. **A leak**, said as known by someone who couldn't know it, is
 *   recorded as their claim and teaches no one (K). The player saying, as known, a secret they don't know is a guess:
 *   they are bluffing or guessing, and a leak is the writer's fault, not theirs. A holder saying a secret they were keeping that turn is left for
 *   review, not taken as a confirmation (the proposal's §5.2).
 * - **The fallback** (decision L, change 1): when the call fails, times out or can't be read, the only secret record
 *   the plan can give is a holder's planned reveal or concede that they voiced while not keeping the secret; the turn
 *   is marked unaudited for anything else.
 */

/** Whether what a check would bring about happens in the prose, in the bookkeeper's words; the game compares it with the roll. */
export const CHECK_SHOWN = ['happens', 'at a cost', "doesn't happen", 'unclear'] as const

/** How a secret came up, in the bookkeeper's words. */
export const SECRET_HOW = ['stated', 'partial', 'guess', 'around', 'evidence', 'unclear'] as const
export type SecretHow = (typeof SECRET_HOW)[number]

/** A secret the bookkeeper is told to watch for: one kept or known by someone present, or one the player knows. */
export interface Candidate {
  id: string
  holder: string
  text: string
  /**
   * What is hidden, in a few words: the entry's short form. Only this coming out counts (bench run of 2026-11-19: with
   * the full text alone, the bookkeeper took talk about the job around a secret for the secret).
   */
  hidden: string
}

/** One secret observation as the bookkeeper wrote it, before the game checks it. */
export interface WrittenSecret {
  id: string
  at: unknown
  how: string
  words: string
  answers?: unknown
}

/** The bookkeeper's reply as written, before the game checks it. */
export interface WrittenBookkeeping {
  secrets: WrittenSecret[]
  theories?: { at: unknown; words: string }[]
  /**
   * Facts from the writer's pool that a line stated (the `scene` pipeline only). `how` (Milestone 6.5 revision 3B):
   * `said`, `part` or `mention`; empty reads as `said`.
   */
  facts: { id: string; at: unknown; words: string; how?: string }[]
  /** Changes to the terms on the table (Milestone 6.5 task 6). */
  terms: {
    kind: string
    to?: string
    scope?: string
    pending?: boolean
    term: string
    answers: string
    what: string
    at: unknown
    words: string
  }[]
  changed: string
  moods: Record<string, unknown>[]
  checks: Record<string, unknown>[]
  /** Places a line told the player of, and where and when someone can be found, by name (Milestone 6 task 4). */
  places: { name: string; at: unknown; words: string }[]
  haunts: { who: string; when?: string; place: string; at: unknown; words: string }[]
  /** Passages only some of those present took in (Milestone 6.6 task 4b): who could, besides whoever said it. */
  aloud?: { at: unknown; cue: string }[]
  private: { at: unknown; to: string[]; words: string }[]
  /** Past events told as the teller's own experience (Milestone 6.6 task 4c): the line, who else was there, what happened. */
  history: { at: unknown; with: string[]; event: string; words: string }[]
}

/** The bookkeeper's call for one turn, for the logs: the call, the records the game kept, and why it fell back if it did. */
export interface BookkeeperTrace {
  turnId: string
  at: string
  calls: CallTrace[]
  records: Bookkeeping
  /** Why the plan-based records were used: the call failed, or its reply couldn't be read. */
  error?: string
}

type Turned = Pick<TurnWritten, 'input' | 'beats' | 'plan'>

/**
 * Other facts the people speaking this turn know (Milestone 6.5 task 6): their own knowledge, and the place's news,
 * that the writer wasn't offered. A speaker may say what they know unasked; recorded, the player has heard it and it
 * isn't introduced again (bookkeeper replay of 2026-12-09: a speaker's own fact, said unoffered, was lost). Only the
 * speakers' facts. The pack may cap this supplementary list. Never secrets.
 */
export function speakersKnow(content: Pack, before: GameState, written: Turned): { id: string; text: string }[] {
  const speakers = new Set(written.beats.flatMap((b) => (b.kind === 'dialogue' ? [b.speaker] : [])))
  const pool = offered(written)
  const facts = sceneFacts(content, before)
    .filter((f) => !pool.has(f.id) && ((f.kind === 'knows' && speakers.has(f.owner)) || f.kind === 'place'))
    .map((f) => ({ id: f.id, text: f.text }))
  const limit = content.ruleset.bookkeeper.otherFacts
  if (!limit || facts.length <= limit) return facts
  // Only the supplementary list is bounded. Never remove writer-selected
  // facts or use a text match to create a record.
  const cues = contentWords(written.beats.map((b) => b.text).join(' '))
  return facts
    .map((f) => ({ f, hits: [...contentWords(f.text)].filter((word) => cues.has(word)).length }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit)
    .map((x) => x.f)
}

/** The facts the scene writer was offered this turn, by id, with who was offered each. */
function offered(written: Turned): Map<string, { text: string; to: string[] }> {
  const out = new Map<string, { text: string; to: string[] }>()
  for (const [who, pool] of Object.entries(written.plan.pools))
    for (const f of pool) out.set(f.id, { text: f.text, to: [...(out.get(f.id)?.to ?? []), who] })
  return out
}

/**
 * A pool fact the prose said: the player has heard it, and `unowned` marks a speaker who couldn't have known it. A
 * director's detail (`detail.*`) is recorded the same way; with no sheet behind it, its text is what the writer is shown
 * as told (since Milestone 6.5 task 6, which stopped recording ordinary details as facts).
 */
function heard(records: Bookkeeping, id: string, text: string, by: string, words: string, unowned = false, at?: number): void {
  if (!records.said.some((x) => x.fact === id))
    records.said.push({ fact: id, text, by, words, ...(unowned && { unowned }), ...(at && { at }) })
}

/** A kept secret by its id (`<keeper>.<record>`), as the bookkeeper is shown it. */
function secretById(content: Pack, state: GameState, id: string): Candidate | undefined {
  const s = keptById(content, state, id)
  if (!s) return undefined
  // A short form keeps its case, since it may start with a name.
  const trim = (t: string) => t.replace(/[.\s]+$/, '')
  return { id, holder: s.keeper, text: s.text, hidden: trim(s.entry.short || (s.entry.text.split(/(?<=[.!?])\s/)[0] ?? s.entry.text)) }
}

/**
 * The secrets the bookkeeper watches for, every turn whatever was said (so a paraphrase or a bare "yes" can be
 * recognized): those kept by anyone present, those anyone present knows (keeper here or not), and those the player
 * knows: in the pool from before, or said on screen this scene.
 */
export function secretCandidates(content: Pack, state: GameState): Candidate[] {
  const scene = state.scene!
  const ids: string[] = []
  for (const who of presentCast(scene)) {
    const c = characterById(content, who)
    for (const s of c ? secretsOf(content, state, c) : []) ids.push(`${who}.${s.id}`)
    for (const s of knownSecrets(content, state, who)) ids.push(`${s.keeper}.${s.id}`)
  }
  for (const c of content.characters)
    for (const s of secretsOf(content, state, c)) if (holdsSecret(content, state, 'player', s)) ids.push(`${c.id}.${s.id}`)
  ids.push(...scene.told)
  return [...new Set(ids)].flatMap((id) => secretById(content, state, id) ?? [])
}

const numbered = (content: Pack, beats: Beat[]): string =>
  beats
    .map((b, i) =>
      b.kind === 'dialogue' ? `${i + 1}. ${speakerName(content, b.speaker)}: "${b.text}"` : `${i + 1}. (narration) ${b.text}`
    )
    .join('\n')

function task(content: Pack, limit: number): string {
  const r = content.ruleset
  return `You keep the records for one turn of a visual-novel RPG scene. You read what was written and report what it did on screen. You don't judge whether anything was allowed; the game does that.

Return compact JSON. Always include "changed" (empty string when unchanged). Omit empty lists. First cover private passages, decisions, disclosures and checks. Use only the fields needed for each row. For example:
{"changed":"","private":[{"at":1,"to":["player"],"words":"..."}],"facts":[{"id":"...","at":1,"how":"part","words":"..."}]}
Every evidence row needs "at" ("player" or the line number) and "words" copied from that line. Never fill in evidence from the plan.
For terms use {"kind":"offer","at":1,"to":"player","words":"...","what":"..."} or {"kind":"accept","term":"term.1","at":2,"scope":"whole","pending":false,"words":"...","what":"..."}. For a counter add "answers". Always give the line for each term, even when repeating the same words in what.

- theories: at and words. Cite each sentence putting forward, retelling, revising or abandoning a suspicion, even a mistaken one. Copy one entire sentence per row, including its source and uncertainty. Exclude offers, quoted prices, refusals, banter and simple attribution of a listed report without a new inference. A conclusion about who caused an effect is a theory even when stated confidently, unless the speaker witnessed the act or cites reliable proof. Include a claimed observation added to support a theory if it lacks a basis in the earlier scene. Never count speculation as facts, firsthand history or evidence.
- secrets: each secret from the list whose hidden part this turn's lines or narration touched, in the order it happened. Each is listed by what is hidden, then in full. Only the hidden part counts: the background around it (a job, a place, a price, who is involved, what people there already know) is not the secret, and talk about it is none of these. id: from the list. at: "player" for the player's words, or the number of the line. words: the words that did it, copied exactly from that line. how is one of:
  - "stated": the whole hidden part said as true and known, outright or by confirming it ("Yes, that's what's in it", answering a question about it). Then answers: what it confirms, "player", an earlier line's number, or "earlier" for the turn before. A denial, or a line that says or implies the opposite, is never "stated", and neither is saying one doesn't know or won't say.
  - "partial": part of the hidden part said as true and known, but not all of it (what happened, but not who was behind it).
  - "guess": someone who doesn't know it puts forward what the hidden part might be ("I bet it's a weapon"), not as known, even when the guess is right.
  - "around": talk that touches the hidden part without saying it is true: asking about it, dodging, refusing to say, denying it ("It wasn't the courier"), hinting, wondering whether something is hidden.
  - "evidence": the prose shows the hidden part itself, so anyone looking would know (a box opened and its contents seen, a letter read out).
  - "unclear": you can't tell which.
- facts: each fact under "Facts the writer could use" that a line said as true, or that the narration showed, and each fact under "Other things the speakers know" that the one who knows it said: id from the list, at the line's number, words copied exactly from that line. how is "said" (someone who had never heard it would learn the whole of it from the line), "part" (some of it, the rest left out) or "mention" (a name for it, or a reference only someone who already knew could follow: "the Harbor job", "her story didn't hold"). Asking about it, denying it, hinting at it or saying its opposite is none of these: leave it out.
- terms: each change this turn to the terms on the table, in the order it happened. kind is "offer" (an offer or a demand: what someone will give or wants, on what terms), "counter" (a counteroffer to an earlier term: answers is its id), "accept", "decline" or "withdraw" (term: the id from "Terms on the table", or "new" for one made earlier this turn). what: the exact terms as the line gives them (amount, price, schedule, conditions), only as exact as the line: "it's not far" gives no distance; for "accept", "decline" or "withdraw", what is accepted, refused or withdrawn. For offers give to (intended recipient id, player or empty if unclear). For an offer or counter copy the same complete sentence verbatim in what and words (at most ${NEW_FACT_WORDS} words). Include every qualification, using the entire line if needed. Omit unrelated reactions or questions. Give separate independent offers their own rows. For accept, decline and withdraw read the speaker's entire turn. Is any point still being negotiated or the decision left open? Give pending (true or false). Leaving the price open or agreeing to the date alone is no decision, including no refusal. Give scope: whole only for the speaker's own unconditional decision about that exact term, else partial. An offer, a demand or a counteroffer is not an agreement: "accept" only when the one it was made to says yes on screen, and for the player only in the player's own words. Saying an open offer again is no change. Keep a quoted price even when the recipient expressly withholds agreement. A condition counts as an offer as soon as someone states it, before any price and before the whole offer is made ("Bring it back sealed and you're paid" is an offer: what: paid if it comes back sealed); leave out what the line doesn't state. A changed price or condition from the original maker is a new offer to the same recipient. Use counter only when the recipient proposes terms back to the maker. Agreeing to one point is not accepting the rest. At most ${limit} offers and counteroffers.
- changed: one sentence on what is actually different after this turn; "" if nothing is. Anything that changed in private words says who heard them. An offer, a demand or a proposal is made, not accepted: it is agreed only when the one agreeing says so on screen, and the player only in the player's own words.
- moods: id, shade, family and intensity for each character present whose feeling the prose shows: where it seemed to land, as a shade from the list below (family only when the shade is listed under more than one) and intensity 1 to 5. Leave out anyone it doesn't show.
- checks: id and shown for each check below, whether what "If it works" describes happens in the lines: shown is "happens", "at a cost" (it happens, at a price the lines show), "doesn't happen" (the person misses it, fails, or is turned down) or "unclear" (the lines don't show either way). Judge that person's attempt only: someone else's dodge landing is the attempt failing. A check to notice or read someone happens only when that person shows they noticed, in what they say or do; the other one's dodge or tell on screen is not anyone noticing it. Someone other than the player who succeeds may keep it to themselves: when nothing shows either way, that is "unclear". at and words: the line that shows it, copied exactly, from that person's own line or what they do; for "unclear", none.
- places: each place a line names as somewhere real the player could go, other than where the scene is: a single place someone could walk into, never a district, a region or a city's tier. name as the line gives it, at the line's number, words copied exactly from that line.
- haunts: each time a line tells the player where someone can usually be found, and when ("she's at the clinic most nights"): who by name, the place as named, at, words copying the complete sentence including the days. In when copy just the exact period or HH:MM from the sentence. Keep separated days in words, never splice them into when. Exclude single visits.
- private: each line said so that only some of those present could hear it (low, aside, behind a hand, to one person across the room), the player's words when they are, and narration of something only the player, or someone it names, notices ("you spot the papers under the slate", "Ben's eyes go to the papers"). at: "player" or the line's number. to: the ids of who could hear or see it besides whoever said it ("player" for the player); [] when it is clearly private but not clear to whom. words: copied exactly from that line. A line said to the whole table, or narration anyone there could see, is none. Each line under "Planned as private", if written, is one.
- history: each time someone tells something from before this scene that they lived through themselves (how two people met, what happened the night the pumps failed), not something they only heard about. at: "player" or the line's number. with: everyone else the teller says was there, by name ("player" for the player); [] if no one. event: what anyone there would have seen happen, in one sentence, without how anyone felt or why. words: copied exactly from that line. A passing mention of a habit or a job is none.
- Shades by family (usual intensity): ${shadeList(r)}.`
}

/** The bookkeeper's prompt for one written turn, read against the state before it (who knew what going in). */
export function buildBookkeeperPrompt(content: Pack, before: GameState, written: Turned): Prompt {
  const scene = before.scene!
  const player = before.player.name
  const present = presentCast(scene).map((id) => `${speakerName(content, id)} [${id}]`)
  const candidates = secretCandidates(content, before)
  const checks = written.plan.checks.filter((c) => c.line)
  const earlier = scene.turns.at(-1)
  const pool = offered(written)
  const others = speakersKnow(content, before, written)
  const terms = termLines(content, before)
  return {
    system: task(content, content.ruleset.bookkeeper.terms),
    user: [
      `Present: ${[...present, `and the player, ${player} (${before.player.pronouns})`].join(', ')}.`,
      // The time (Milestone 6 task 2), so time words in the prose ("this late", "at this hour") read against it.
      `Now: ${nowText(content, before)}`,
      `Secrets to watch:\n${candidates.length > 0 ? candidates.map((c) => `- [${c.id}] ${firstName(characterById(content, c.holder)!.name)}'s secret: ${c.hidden}. In full: ${c.text}`).join('\n') : '(none)'}`,
      `Facts the writer could use:\n${pool.size > 0 ? [...pool].map(([id, f]) => `- [${id}] ${f.text}`).join('\n') : '(none)'}`,
      // What a speaker may say unasked (task 6): their own knowledge and the place's news, not offered this turn.
      others.length > 0 && `Other things the speakers know:\n${others.map((f) => `- [${f.id}] ${f.text}`).join('\n')}`,
      `Terms on the table:\n${terms.length > 0 ? terms.join('\n') : '(none)'}`,
      // The attempt, never its result: asked whether the prose kept a result it was told, the bookkeeper said yes to
      // every check (13 of 13 in Milestone 5's third scene run, where the AI scorer found two played the wrong way).
      `Checks this turn:\n${checks.length > 0 ? checks.map((c) => `- [${c.id}] ${speakerName(content, c.who)} tries ${c.skill}${c.target ? ` on ${speakerName(content, c.target)}` : ''}. If it works: ${c.stakes}`).join('\n') : '(none)'}`,
      // Private words the plan asked for (Milestone 6.6 task 4b), so the line that carries them is found and marked.
      (written.plan.private ?? []).length > 0 &&
        `Planned as private:\n${written.plan
          .private!.map(
            (p) =>
              `- ${p.who === 'player' ? player : speakerName(content, p.who)} to ${p.to.map((x) => (x === 'player' ? player : `${speakerName(content, x)} [${x}]`)).join(', ')}: ${p.what}`
          )
          .join('\n')}`,
      written.plan.private?.some((p) => p.who === 'player') &&
        'Mark each spoken reply to a private question private too, including follow-up lines. A gesture alone does not cover the speech. Only if the narration immediately before a line clearly shows the speaker deliberately addressing everyone, add "aloud": [{"at": 2, "cue": "exact preceding narration"}] for that public line.',
      // Past events the plan offered (task 4c), so a telling of one is found; told or not, the prose decides.
      (written.plan.history ?? []).length > 0 &&
        `Past events someone might tell:\n${written.plan
          .history!.map(
            (h) =>
              `- ${speakerName(content, h.who)}${h.with.length > 0 ? `, with ${h.with.map((x) => speakerName(content, x)).join(', ')}` : ''}: ${h.event}`
          )
          .join('\n')}`,
      earlier && `Earlier:\n${turnText(content, player, earlier)}`,
      `This turn:\n${player} (player): ${written.input}\n${numbered(content, written.beats)}`
    ]
      .filter(Boolean)
      .join('\n\n')
  }
}

const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : '')
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const objects = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter(isObject) : [])

/** Reads the bookkeeper's reply; an empty object supplies no record. Explicit empty lists are valid. Nothing in it is trusted yet (`checkBookkeeping`). */
export function parseBookkeeping(reply: string): WrittenBookkeeping | undefined {
  const body = reply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  let raw: unknown
  try {
    raw = start < 0 || end < start ? undefined : JSON.parse(body.slice(start, end + 1))
  } catch {
    raw = undefined
  }
  if (!isObject(raw) || Object.keys(raw).length === 0) return undefined
  return {
    theories: objects(raw['theories']).map((o) => ({ at: o['at'], words: str(o['words']) })),
    secrets: objects(raw['secrets']).map((o) => ({
      id: str(o['id']),
      at: o['at'],
      how: str(o['how']).toLowerCase(),
      words: str(o['words']),
      ...(o['answers'] !== undefined && o['answers'] !== null && o['answers'] !== '' && { answers: o['answers'] })
    })),
    facts: objects(raw['facts']).map((o) => ({ id: str(o['id']), at: o['at'], words: str(o['words']), how: str(o['how']).toLowerCase() })),
    terms: objects(raw['terms']).map((o) => ({
      kind: str(o['kind']).toLowerCase(),
      to: str(o['to']),
      scope: str(o['scope']).toLowerCase(),
      ...(typeof o['pending'] === 'boolean' && { pending: o['pending'] }),
      term: str(o['term']).replace(/^\[|\]$/g, ''),
      answers: str(o['answers']).replace(/^\[|\]$/g, ''),
      what: str(o['what']),
      at: o['at'],
      words: str(o['words'])
    })),
    changed: str(raw['changed']),
    moods: objects(raw['moods']),
    checks: objects(raw['checks']),
    places: objects(raw['places']).map((o) => ({ name: str(o['name']), at: o['at'], words: str(o['words']) })),
    haunts: objects(raw['haunts']).map((o) => ({
      who: str(o['who']),
      ...(str(o['when']) && { when: str(o['when']) }),
      place: str(o['place']),
      at: o['at'],
      words: str(o['words'])
    })),
    ...(Array.isArray(raw['aloud']) && { aloud: objects(raw['aloud']).map((o) => ({ at: o['at'], cue: str(o['cue']) })) }),
    private: objects(raw['private']).map((o) => ({
      at: o['at'],
      to: (Array.isArray(o['to']) ? o['to'] : o['to'] === undefined || o['to'] === null ? [] : [o['to']]).map(str).filter(Boolean),
      words: str(o['words'])
    })),
    history: objects(raw['history']).map((o) => ({
      at: o['at'],
      with: (Array.isArray(o['with']) ? o['with'] : o['with'] === undefined || o['with'] === null ? [] : [o['with']])
        .map(str)
        .filter(Boolean),
      event: str(o['event']),
      words: str(o['words'])
    }))
  }
}

/** Letters, digits and apostrophes, any case, one space between words: quotes and punctuation don't decide a match. */
const norm = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .trim()
const SMALL_WORDS = new Set(['the', 'and', 'for', 'but', 'with', 'from', 'that', 'this', 'are', 'was', 'will', 'has', 'have', 'its', 'not'])
const keyWords = (t: string) =>
  new Set(
    norm(t)
      .split(' ')
      .filter((w) => w.length > 2 && !SMALL_WORDS.has(w))
  )
/**
 * Whether a detail says again, in other words, what a record this turn already holds (task 6): at least three of its
 * words, and most of the shorter one's (bookkeeper replay of 2026-12-09: "the pay: forty cinders a head, half on the
 * case, half on delivery" and "The job pays forty cinders a head, half on pickup, half on delivery" in one reply).
 */
export function repeats(a: string, b: string): boolean {
  const [x, y] = [keyWords(a), keyWords(b)]
  const shared = [...x].filter((w) => y.has(w)).length
  return shared >= 3 && shared / Math.min(x.size, y.size) >= 0.6
}

// A paraphrase is the bookkeeper's judgment. Compare the actual qualifications too, so
// reusing a summary cannot erase a changed price, recipient, date or condition.
const offerText = (text: string) => passageText(text).replace(/^(?:as i said |i repeat |i offer )| as (?:i said|before)$/g, '')

function answerFits(kind: string, sentence: string): boolean {
  // Quoting a reply, asking about it and agreeing conditionally are not decisions.
  const line = sentence.trim().replace(/^“([^”]+)”$|^"([^"]+)"$/, '$1$2')
  if (/[?“”"]|\b(?:if|unless|would|might|could|provided|assuming|only|except)\b/i.test(line)) return false
  const answer = passageText(line)
  if (/\b(?:said|says|asked|asks|thinks?|suppose|maybe|perhaps|reconsider)\b/.test(answer)) return false
  if (kind === 'withdraw') return !negated(line)
  if (kind === 'decline') return !/^(?:yes|deal|agreed|i accept)\b/.test(answer)
  // The bookkeeper classifies the decision. Veto contradictory, indirect or partial answers.
  return !negated(line) && !/\b(?:but|refuse|reject|decline)\b/.test(answer)
}

/** Where a record came from: the player's words or a beat's number, read leniently ("3", 3, "line 3", "player"). */
function readAt(at: unknown, beats: Beat[]): 'player' | number | undefined {
  const s = str(at).toLowerCase()
  if (s === 'player' || s === 'p') return 'player'
  const n = Number(s.replace(/^(?:line|beat)\s*/, ''))
  return Number.isInteger(n) && n >= 1 && n <= beats.length ? n : undefined
}
const order = (at: 'player' | number) => (at === 'player' ? 0 : at)

/** The bookkeeper's term changes, checked (Milestone 6.5 task 6): each kept change carries the id it concerns or opens. */
function checkTerms(
  raw: WrittenBookkeeping['terms'],
  content: Pack,
  state: GameState,
  written: Turned,
  refused: string[],
  hearers: (at: 'player' | number) => string[]
): TermChange[] {
  const before = state.scene!.terms
  const limit = content.ruleset.bookkeeper.terms
  const out: TermChange[] = []
  const open = new Map<string, Pick<Term, 'by' | 'to' | 'what' | 'heard'>>(before.filter((t) => t.status === 'open').map((t) => [t.id, t]))
  const opened = new Set<string>()
  let next = before.length + 1
  const inOrder = [...raw].sort((a, b) => order(readAt(a.at, written.beats) ?? 0) - order(readAt(b.at, written.beats) ?? 0))
  for (const c of inOrder) {
    const what = `term ${c.kind || '(no kind)'}${c.what ? ` "${c.what}"` : ''}`
    const at = readAt(c.at, written.beats)
    const beat = typeof at === 'number' ? written.beats[at - 1] : undefined
    const by = at === 'player' ? 'player' : beat?.kind === 'dialogue' ? beat.speaker : undefined
    const line = at === 'player' ? written.input : (beat?.text ?? '')
    const evidence = citedSentence(c.words, line) ?? (c.words && passageText(c.words) === passageText(line) ? line : undefined)
    if (!['offer', 'counter', 'accept', 'decline', 'withdraw'].includes(c.kind)) refused.push(what + ': not a kind of change')
    else if (at === undefined) refused.push(what + ': no such line')
    else if (!by) refused.push(what + ': terms are made in speech, not narration')
    else if (!evidence) refused.push(what + ': cite the exact words on one line')
    else if (c.kind === 'offer' || c.kind === 'counter') {
      const answers = c.kind === 'counter' ? c.answers : undefined
      const prior = answers ? open.get(answers) : undefined
      const heard = hearers(at)
      const to = c.to ? personHere(content, state, c.to) : prior?.by
      const addressed = addressedTo(evidence, (word) => personHere(content, state, word))
      // Preserve all qualifications in the retained sentence when the summary leaves anything out.
      const terms = passageText(c.what) === passageText(evidence) ? c.what : evidence.trim().replace(/[.!]$/, '')
      const same = [...open].find(([, t]) => t.by === by && t.to === to && offerText(t.what) === offerText(terms))
      if (!c.what) refused.push(what + ': no terms given')
      else if ((addressed && addressed !== to) || (c.to && !to) || (to && (to === by || !heard.includes(to))))
        refused.push(what + ': invalid recipient')
      else if (!amountsSupported(c.what, evidence) || negated(c.what) !== negated(evidence))
        refused.push(what + ': the terms contradict the cited line')
      else if (terms.split(/\s+/).length > NEW_FACT_WORDS) refused.push(what + ': too long')
      else if (answers !== undefined && (!prior || prior.to !== by || prior.by !== to || (prior.heard && !prior.heard.includes(by))))
        refused.push(what + ': not a counter between the parties to an open term')
      else if (same) refused.push(what + ': says ' + same[0] + ' again; no change')
      else if (opened.size >= limit) refused.push(what + ': over the limit of ' + limit)
      else {
        const id = 'term.' + next++
        if (answers !== undefined) open.delete(answers)
        opened.add(id)
        open.set(id, { by, ...(to && { to }), what: terms, heard })
        out.push({ kind: c.kind, term: id, ...(answers && { answers }), what: terms, by, ...(to && { to }), at, words: c.words })
      }
    } else {
      const mine = c.kind === 'withdraw'
      const eligible = [...opened].filter((id) => (mine ? open.get(id)?.by : open.get(id)?.to) === by)
      const id = c.term && c.term !== 'new' ? c.term : eligible.length === 1 ? eligible[0] : undefined
      const term = id ? open.get(id) : undefined
      if (!id || !term) refused.push(what + ': "' + (c.term || 'none given') + '" isn\'t an open term')
      else if (mine && term.by !== by) refused.push(what + ': only ' + term.by + ' can withdraw ' + id)
      else if (!mine && term.by === by) refused.push(what + ': ' + by + " can't " + c.kind + ' their own ' + id)
      else if (
        mine
          ? term.to && !hearers(at).includes(term.to)
          : term.to !== by || (term.heard && !term.heard.includes(by)) || !hearers(at).includes(term.by)
      )
        refused.push(what + ': the parties did not exchange these words')
      else if (c.scope !== 'whole' || c.pending !== false || !answerFits(c.kind, evidence) || !amountsSupported(evidence, term.what))
        refused.push(what + ': the line does not establish this decision')
      else {
        open.delete(id)
        out.push({ kind: c.kind as TermChange['kind'], term: id, what: term.what, by, at, words: c.words })
      }
    }
  }
  return out
}

// The bookkeeper identifies a routine and cites its timing. Resolve only one matching
// authored window. Never give the model a character's full timetable to choose from.
function reportedWindow(when: string, sentence: string): Window | undefined {
  if (
    /\b(?:visited|saw|sighted|was|went|met|stopped by)\b/i.test(sentence) &&
    !/\b(?:every|most|usually|regularly|always)\b/i.test(sentence)
  )
    return
  if (
    !when ||
    !quoted(when, sentence) ||
    negated(sentence) ||
    /\?|\b(?:once|today|yesterday|tomorrow|tonight|visiting|used to|last|if|might)\b/i.test(sentence)
  )
    return
  const words = passageText(sentence).split(' ')
  if (/\bweekends?\b/i.test(sentence) && /\bweekdays?\b/i.test(sentence)) return
  const named = DAYS.filter((d) => words.includes(d) || words.includes(d + 's'))
  const days = /\bweekends?\b/i.test(sentence)
    ? 'weekends'
    : /\bweekdays?\b/i.test(sentence)
      ? 'weekdays'
      : /\b(?:daily|every day|every (?:morning|afternoon|evening|night))\b/i.test(sentence)
        ? [...DAYS]
        : named.length
          ? named
          : undefined
  const times = when.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g)
  if (times && times.length > 1) return
  const time = times?.[0]
  if (time) return { from: time, to: timeOfDay(minutesOf(time) + 1), days }
  const periods = PERIODS.filter((p) => quoted(p.id, when) || quoted(p.id + 's', when))
  const exact = periods.filter((p) => !periods.some((q) => q !== p && q.id.endsWith(p.id)))
  if (exact.length !== 1) return
  const p = exact[0]!
  return { from: p.from, to: PERIODS[(PERIODS.indexOf(p) + 1) % PERIODS.length]!.from, days }
}

/** Everyone present for this turn as the bookkeeper reads it: the cast here, the walk-ons, and the player. */
function presentNow(before: GameState): string[] {
  const scene = before.scene!
  return ['player', ...presentCast(scene), ...scene.walkOns]
}

/** Whom a name in the reply means among those present: an id, a name, or the player. */
function personHere(content: Pack, before: GameState, written: string): string | undefined {
  const w = written
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
  if (!w) return undefined
  if (w === 'player' || w === 'you' || w === before.player.name.toLowerCase()) return 'player'
  return presentNow(before).find((id) => {
    if (id === w) return true
    const c = characterById(content, id)
    if (c) return namesCharacter(written, c)
    return speakerName(content, id).toLowerCase() === w
  })
}

/**
 * The turn's private passages (knowledge pool design §7, Milestone 6.6 task 4b), checked: a real passage, its words
 * in it, and those named limited to people present this turn (code's candidates; the reply can only narrow them). One
 * the plan asked for that the reply didn't mark is kept to the plan's listeners on every line of its speaker, and one the
 * reply marked wider than the plan is narrowed to it: a missed or loose reading never lets more people in.
 */
function checkPrivate(
  content: Pack,
  before: GameState,
  written: Turned,
  raw: WrittenBookkeeping['private'],
  refused: string[],
  aloud: WrittenBookkeeping['aloud'] = []
): Bookkeeping['private'] {
  const out: Bookkeeping['private'] = []
  const lineOf = (at: 'player' | number) => (at === 'player' ? written.input : written.beats[at - 1]!.text)
  const speaker = (at: 'player' | number) => {
    if (at === 'player') return 'player'
    const b = written.beats[at - 1]!
    return b.kind === 'dialogue' ? b.speaker : 'narration'
  }
  const planned = written.plan.private ?? []
  const plannedTo = (who: string) => {
    const mine = planned.filter((p) => p.who === who)
    return mine.length > 0 ? new Set(mine.flatMap((p) => p.to)) : undefined
  }
  for (const p of raw) {
    const at = readAt(p.at, written.beats)
    const what = `private ${str(p.at) || '(no line)'}`
    if (at === undefined) {
      refused.push(`${what}: no such line`)
      continue
    }
    if (p.words && !quoted(p.words, lineOf(at))) {
      refused.push(`${what}: "${p.words}" isn't in ${at === 'player' ? "the player's words" : `line ${at}`}`)
      continue
    }
    if (out.some((x) => x.at === at)) continue
    const by = speaker(at)
    const to = [
      ...new Set(
        p.to.flatMap((x) => {
          const id = personHere(content, before, x)
          if (!id) refused.push(`${what}: "${x}" isn't present; left out`)
          return id && id !== by ? [id] : []
        })
      )
    ]
    const limit = plannedTo(by)
    const kept = limit
      ? to.filter((id) => limit.has(id) || (refused.push(`${what}: ${id} wasn't one the plan meant it for; left out`), false))
      : to
    out.push({ at, to: kept, words: p.words })
  }
  // A planned aside the reply didn't find: every line of its speaker stays with those it was meant for.
  for (const p of planned) {
    const lines: ('player' | number)[] =
      p.who === 'player' ? ['player'] : written.beats.flatMap((b, i) => (b.kind === 'dialogue' && b.speaker === p.who ? [i + 1] : []))
    if (lines.length === 0 || lines.some((at) => out.some((x) => x.at === at))) continue
    refused.push(
      `planned private words by ${p.who} not marked; ${lines.length === 1 ? 'their line kept' : 'all their lines kept'} to ${p.to.join(', ')}`
    )
    for (const at of lines) out.push({ at, to: p.to, words: '' })
  }
  // A model can mark just the gesture, or miss the second half of a whispered reply.
  // Default the recipient's speech to the private exchange on both record paths.
  // An explicit plan for that speaker has its own audience. A public switch needs
  // a separate judgment grounded in the immediately preceding narration.
  const recipients = new Set([...(plannedTo('player') ?? []), ...(out.find((p) => p.at === 'player')?.to ?? [])])
  written.beats.forEach((beat, i) => {
    if (beat.kind !== 'dialogue' || !recipients.has(beat.speaker) || plannedTo(beat.speaker)) return
    const at = i + 1
    const marked = out.find((p) => p.at === at)
    if (marked) {
      marked.to = marked.to.filter((id) => id === 'player' || recipients.has(id))
      return
    }
    const cue = written.beats[i - 1]
    if (
      cue?.kind === 'narration' &&
      aloud.some((p) => readAt(p.at, written.beats) === at && p.cue.trim() && p.cue.trim() === cue.text.trim())
    )
      return
    out.push({ at, to: ['player'], words: '' })
  })
  return out.sort((a, b) => order(a.at) - order(b.at))
}

/**
 * Past events told on screen as the teller's own experience (knowledge pool design §7, shared history; Milestone 6.6
 * task 4c), checked: a real line said by someone (narration is nobody's past), its words found there, and each person
 * the teller says was there resolved to someone in the pack. Only the player tells the player's past: another's account
 * that puts the player there leaves them out. Recorded only, for the scene-end audit (task 6); it teaches no one.
 */
function checkHistory(
  content: Pack,
  before: GameState,
  written: Turned,
  raw: WrittenBookkeeping['history'],
  refused: string[]
): Bookkeeping['history'] {
  const out: Bookkeeping['history'] = []
  for (const h of raw) {
    const at = readAt(h.at, written.beats)
    const what = `history ${str(h.at) || '(no line)'}`
    const beat = typeof at === 'number' ? written.beats[at - 1] : undefined
    const by = at === 'player' ? 'player' : beat?.kind === 'dialogue' ? beat.speaker : undefined
    const line = at === 'player' ? written.input : beat?.text
    if (at === undefined || line === undefined) refused.push(`${what}: no such line`)
    else if (!by) refused.push(`${what}: narration is nobody's past`)
    else if (!h.event) refused.push(`${what}: no event given`)
    else if (!quoted(h.words, line)) refused.push(`${what}: "${h.words}" isn't in ${at === 'player' ? "the player's words" : `line ${at}`}`)
    else if (out.some((x) => x.at === at)) continue
    else {
      const others = h.with.flatMap((w) => {
        const t = w
          .trim()
          .replace(/^\[|\]$/g, '')
          .toLowerCase()
        if (t === 'player' || t === 'you' || t === before.player.name.toLowerCase()) {
          if (by === 'player') return []
          refused.push(`${what}: only the player tells the player's past; left them out`)
          return []
        }
        const c = content.characters.find((x) => x.id === t || namesCharacter(w, x))
        if (!c) refused.push(`${what}: "${w}" is no one known; left out`)
        return c && c.id !== by ? [c.id] : []
      })
      out.push({ at, by, with: [...new Set(others)], event: h.event, words: h.words })
    }
  }
  return out
}

/** Who took in a passage this turn: everyone present, or for a private one its speaker, the player and those named. */
function hearersIn(before: GameState, written: Turned, priv: Bookkeeping['private'], at: 'player' | number): string[] {
  const p = priv.find((x) => x.at === at)
  if (!p) return presentNow(before)
  const by =
    at === 'player'
      ? 'player'
      : written.beats[at - 1]?.kind === 'dialogue'
        ? (written.beats[at - 1] as { speaker: string }).speaker
        : 'narration'
  return [...new Set(['player', ...(by === 'narration' ? [] : [by]), ...p.to])]
}

/**
 * Checks the bookkeeper's reply against the turn and the state before it, and turns it into the turn's records.
 * Every secret observation needs a secret from the list, a real source and its words found there; who said it comes
 * from the beat, never from the reply. Observations are taken in the order they happened, from what each person knew
 * going in: a confirmation teaches everyone present, so someone may say it after it in the same turn; a leak
 * authorizes no one, its speaker included. New details are limited by the ruleset and can't carry a secret back in.
 * Moods and checks are checked against the ruleset and the turn's checks, and kept for the logs only.
 */
export function checkBookkeeping(content: Pack, before: GameState, written: Turned, raw: WrittenBookkeeping): Bookkeeping {
  const scene = before.scene!
  const present = presentCast(scene)
  const refused: string[] = []
  const records: Bookkeeping = {
    source: 'bookkeeper',
    out: [],
    leaks: [],
    guesses: [],
    around: [],
    unresolved: [],
    partial: [],
    said: [],
    terms: [],
    moods: [],
    checks: [],
    places: [],
    haunts: [],
    private: checkPrivate(content, before, written, raw.private, refused, raw.aloud),
    history: checkHistory(content, before, written, raw.history, refused),
    refused
  }
  // Who took in each passage (task 4b): a secret comes out to them, and a fact is heard by them, and no one else.
  const hearers = (at: 'player' | number) => hearersIn(before, written, records.private, at)
  const candidates = new Map(secretCandidates(content, before).map((c) => [c.id, c]))
  const knows = new Map(
    [...candidates.values()].map((c) => {
      const s = keptById(content, before, c.id)
      return [c.id, new Set([c.holder, ...(s ? secretKnowers(content, before, s) : [])])]
    })
  )
  const kept = new Set(written.plan.speakers.flatMap((s) => s.kept ?? []))
  const lineOf = (at: 'player' | number) => (at === 'player' ? written.input : written.beats[at - 1]!.text)
  const byOf = (at: 'player' | number) => {
    if (at === 'player') return 'player'
    const b = written.beats[at - 1]!
    return b.kind === 'dialogue' ? b.speaker : 'narration'
  }
  const where = (at: 'player' | number) => (at === 'player' ? "the player's words" : `line ${at}`)

  const refuse = (why: string): [] => {
    refused.push(why)
    return []
  }
  for (const theory of raw.theories ?? []) {
    const at = readAt(theory.at, written.beats)
    const words = at !== undefined && citedSentence(theory.words, lineOf(at))
    if (at === undefined || !words || byOf(at) === 'narration') {
      refused.push('theory: cite a sentence spoken in this turn')
      continue
    }
    const theories = (records.theories ??= [])
    if (!theories.some((t) => t.at === at && t.words === words)) theories.push({ at, by: byOf(at), words })
  }
  const speculation = (at: 'player' | number, words: string) =>
    [...(records.theories ?? []), ...records.guesses].some(
      (t) =>
        t.at === at &&
        (quoted(words, t.words) ||
          quoted(t.words, words) ||
          (citedSentence(words, lineOf(at)) !== undefined && citedSentence(words, lineOf(at)) === citedSentence(t.words, lineOf(at))))
    )
  const observed = raw.secrets.flatMap((o) => {
    const at = readAt(o.at, written.beats)
    const what = `secret ${o.id || '(no id)'}`
    if (!candidates.has(o.id)) return refuse(`${what}: not on the list`)
    if (at === undefined) return refuse(`${what}: no such line (${str(o.at) || 'none given'})`)
    if (!(SECRET_HOW as readonly string[]).includes(o.how)) return refuse(`${what}: "${o.how}" isn't a way it came up`)
    // Words that aren't in the line given but are in exactly one other line moved there: who said them comes from
    // where they are, never from the reply (bench run of 2026-11-19: the player's words given as line 1).
    let found: 'player' | number = at
    if (!quoted(o.words, lineOf(at))) {
      const elsewhere = (['player', ...written.beats.map((_, i) => i + 1)] as ('player' | number)[]).filter((x) =>
        quoted(o.words, lineOf(x))
      )
      if (elsewhere.length !== 1) return refuse(`${what}: "${o.words}" isn't in ${where(at)}`)
      found = elsewhere[0]!
      refused.push(`${what}: "${o.words}" is in ${where(found)}, not ${where(at)}; taken from there`)
    }
    // What it answers only says what a "yes" confirms; one that isn't before it is dropped, not the observation.
    if (o.answers !== undefined) {
      const answers = str(o.answers).toLowerCase() === 'earlier' ? 'earlier' : readAt(o.answers, written.beats)
      const fits = answers === 'earlier' ? scene.turns.length > 0 : answers !== undefined && order(answers) < order(found)
      if (!fits) refused.push(`${what}: what it answers (${str(o.answers)}) isn't before it; left out`)
    }
    return [{ ...o, at: found, how: o.how as SecretHow }]
  })
  const done = new Set<string>()
  for (const o of observed.sort((a, b) => order(a.at) - order(b.at))) {
    const secret = candidates.get(o.id)!
    const by = byOf(o.at)
    const note = { secret: o.id, by, at: o.at, words: o.words }
    // Nobody guesses what they know: a holder's dodge or a knower's coyness read as a guess (manual runs of
    // 2026-11-19, where a holder's own dodge was logged as a guess at her secret) is turned down, not counted.
    // Talk around a secret teaches no one and is only kept (manual runs and bench run of 2026-11-19: with no kind for a
    // denial, a holder's "it wasn't them" was read as stating that it was).
    // Part of a secret said as true (Q11, decided 2026-11-19): kept and shown, teaching no one; only all of it does.
    if (o.how === 'around') records.around.push(note)
    else if (o.how === 'partial') records.partial.push(note)
    else if (o.how === 'guess' && (by === secret.holder || knows.get(o.id)!.has(by)))
      refused.push(`${o.id} at ${where(o.at)}: a guess by ${by}, who knows it`)
    else if (o.how === 'guess') records.guesses.push(note)
    else if (o.how === 'unclear') records.unresolved.push({ ...note, why: "the bookkeeper couldn't tell" })
    else if (o.how === 'evidence' && by !== 'narration')
      records.unresolved.push({ ...note, why: 'speech alone cannot show physical evidence' })
    else if (
      speculation(o.at, o.words) ||
      observed.some(
        (other) =>
          other.at === o.at &&
          other.id === o.id &&
          other.how === 'guess' &&
          quoted(other.words, lineOf(o.at)) &&
          citedSentence(other.words, lineOf(o.at)) === citedSentence(o.words, lineOf(o.at))
      )
    )
      records.unresolved.push({ ...note, why: 'the same sentence was identified as speculation' })
    else if (done.has(o.id)) continue
    else if (o.how === 'stated' && by === secret.holder && kept.has(o.id))
      records.unresolved.push({ ...note, why: `${by} said it while keeping it` })
    else if (o.how === 'evidence' || knows.get(o.id)!.has(by)) {
      const heardIt = hearers(o.at)
      records.out.push({
        ...note,
        how: o.how === 'evidence' ? 'discovered' : 'confirmed',
        to: present.filter((x) => x !== secret.holder && heardIt.includes(x))
      })
      done.add(o.id)
      for (const who of heardIt) knows.get(o.id)!.add(who)
    } else if (by === 'player') records.guesses.push({ ...note, why: "the player didn't know it" })
    else
      records.leaks.push({
        ...note,
        why: by === 'narration' ? 'the narration said it as fact without showing it' : `${by} couldn't know it`
      })
  }

  // Facts the prose stated: on the list, the words in that line, and said by someone who could say it, or shown by
  // the narration. A line by someone who couldn't know it is the writer's leak (`ownedProblems`): it teaches no one.
  const pool = offered(written)
  const facts = new Map(sceneFacts(content, before).map((f) => [f.id, f]))
  const others = new Set(speakersKnow(content, before, written).map((f) => f.id))
  for (const f of raw.facts) {
    const at = readAt(f.at, written.beats)
    const what = `fact ${f.id || '(no id)'}`
    const sheet = facts.get(f.id)
    // A fact not offered this turn, said by the one who knows it (or the place's news, by anyone), was said all the same
    // (task 6): refused, the turn recorded nothing and the fact stayed "new to the player" (bookkeeper replay of 2026-12-09).
    const unoffered =
      !pool.has(f.id) && sheet && others.has(f.id) && at !== undefined && at !== 'player'
        ? byOf(at) === 'narration'
          ? sheet.kind === 'place'
          : canSay(scene, sheet, byOf(at))
        : false
    const fact = pool.get(f.id) ?? (unoffered ? { text: sheet!.text, to: [] as string[] } : undefined)
    // Only the whole of a fact, as a newcomer would learn it, is heard (facts design §8, decided 2026-12-11; 2026-12-11
    // replays: an opaque name for a job marked the whole fact said in 3 of 3, with "part of it doesn't count" in the
    // prompt). A part or a mention stays in the transcript for follow-up and marks nothing.
    if (f.how === 'part' || f.how === 'mention')
      refused.push(`${what}: ${f.how === 'part' ? 'said only in part' : 'only mentioned'}; not marked heard`)
    else if (!fact) refused.push(`${what}: ${others.has(f.id) ? 'not said by the one who knows it' : 'not on the list'}`)
    else if (at === undefined) refused.push(`${what}: no such line (${str(f.at) || 'none given'})`)
    else if (at === 'player') refused.push(`${what}: the player's words`)
    else if (speculation(at, f.words)) refused.push(what + ': the statement was speculation')
    else if (!quoted(f.words, lineOf(at))) refused.push(`${what}: "${f.words}" isn't in line ${at}`)
    else {
      // Said aloud, it was heard, whoever said it: refused, it stayed "new to the player" and came back (m5-task4, 32
      // refusals). Whether the speaker could know it is the writer's check; the record only marks that they couldn't.
      const by = byOf(at)
      const could = by === 'narration' || fact.to.includes(by) || (sheet !== undefined && canSay(scene, sheet, by))
      heard(records, f.id, fact.text, by, f.words, !could, at)
    }
  }

  records.history = records.history.filter((h) => {
    if (!speculation(h.at, h.words)) return true
    refused.push('history: speculation is not a witnessed event')
    return false
  })

  // Terms (task 6; facts design §8): who did it comes from the line, never the reply; a term is made in speech; an
  // offer, demand or counteroffer is no agreement; only the one it was made to accepts or refuses it, and only its
  // maker withdraws it; saying an open term again changes nothing.
  records.terms = checkTerms(raw.terms, content, before, written, refused, hearers)
  if (raw.changed) records.changed = raw.changed

  for (const m of raw.moods) {
    const id = str(m['id'])
    if (!present.includes(id)) {
      refused.push(`mood for ${id || '(no id)'}: not present`)
      continue
    }
    const read = readFeeling(content.ruleset, { shade: m['shade'], family: m['family'], intensity: m['intensity'] })
    if ('problem' in read) refused.push(`mood for ${id}: ${read.problem}`)
    else records.moods.push({ id, feeling: read.feeling })
  }
  // What the prose showed, against the roll: the game decides whether the result was kept (decided in task 4).
  const rolled = new Map(written.plan.checks.filter((c) => c.line && c.result).map((c) => [c.id, c.result!.degree]))
  for (const c of raw.checks) {
    const id = str(c['id'])
    const shown = str(c['shown']).toLowerCase()
    const degree = rolled.get(id)
    if (!degree) refused.push(`check ${id || '(no id)'}: not one of this turn's`)
    else if (!(CHECK_SHOWN as readonly string[]).includes(shown))
      refused.push(`check ${id}: "${shown || 'nothing'}" isn't what a line can show`)
    else if (records.checks.some((x) => x.id === id)) continue
    else if (shown === 'unclear') records.checks.push({ id, shown })
    else {
      const at = readAt(c['at'], written.beats)
      const words = str(c['words'])
      if (at === undefined || at === 'player' || !quoted(words, lineOf(at))) {
        refused.push(`check ${id}: "${words}" isn't in ${at === undefined ? 'any line given' : where(at)}`)
        continue
      }
      const honored = shown === "doesn't happen" ? !isSuccess(degree) : isSuccess(degree)
      records.checks.push({
        id,
        honored,
        shown,
        at,
        words,
        ...(!honored && {
          note: `rolled ${degree}; in the prose it ${shown === "doesn't happen" ? "doesn't happen" : shown === 'at a cost' ? 'happens at a cost' : 'happens'}`
        })
      })
    }
  }
  // Places and haunts (Milestone 6 task 4): a name in the bookkeeper's words, found in the line it gives, matched by
  // code to the pack. The player's own words tell them nothing they don't know.
  const sceneAt = placeOfLocation(content, scene.locationId)?.id
  const heardIn = (what: string, at: unknown, words: string): number | undefined => {
    const line = readAt(at, written.beats)
    if (line === undefined || line === 'player')
      refused.push(`${what}: ${line === 'player' ? "the player's words" : `no such line (${str(at) || 'none given'})`}`)
    else if (!quoted(words, lineOf(line))) refused.push(`${what}: "${words}" isn't in line ${line}`)
    else return line
    return undefined
  }
  const namesPlace = (place: NonNullable<ReturnType<typeof placeNamed>>, words: string) =>
    [place.entry.title, place.entry.label, ...place.entry.aliases, place.location?.name].some(
      (name) => name && placeNamed(content, name)?.id === place.id && quoted(name.replace(/^the /i, ''), words)
    )
  for (const p of raw.places) {
    const what = `place "${p.name}"`
    const at = heardIn(what, p.at, p.words)
    if (at === undefined) continue
    const place = placeNamed(content, p.name)
    if (!place) refused.push(`${what}: not one of the pack's places`)
    else if (!namesPlace(place, p.words)) refused.push(`${what}: the cited words do not identify the place`)
    else if (place.id !== sceneAt && !records.places.some((x) => x.place === place.id))
      records.places.push({ place: place.id, at, words: p.words })
  }
  for (const h of raw.haunts) {
    const what = `haunt of ${h.who || '(no one)'} at "${h.place}"`
    const at = heardIn(what, h.at, h.words)
    if (at === undefined) continue
    const who = content.characters.filter((c) => namesCharacter(h.who, c))
    const place = placeNamed(content, h.place)
    if (who.length !== 1) refused.push(`${what}: ${who.length === 0 ? 'no one by that name' : 'more than one person by that name'}`)
    else if (!place) refused.push(`${what}: not one of the pack's places`)
    else {
      const person = who[0]!
      const sentence = citedSentence(h.words, lineOf(at))
      const window = sentence && reportedWindow(h.when ?? '', sentence)
      const haunts = person.haunts.flatMap((x, i) => {
        if (x.location !== place.id || !window || !windowsOverlap(x, window)) return []
        if (window.days && !daysOf(window.days).every((day) => windowsOverlap(x, { ...window, days: [day] }))) return []
        return [i]
      })
      if (!person.haunts.some((x) => x.location === place.id)) refused.push(`${what}: ${who[0]!.id} has no haunt there`)
      else if (
        haunts.length !== 1 ||
        !namesPlace(place, h.words) ||
        !quoted(h.when ?? '', h.words) ||
        ![firstName(person.name), person.name, h.who].some((n) => quoted(n, h.words))
      )
        refused.push(`${what}: the cited words do not establish this routine`)
      else if (!records.haunts.some((x) => x.who === person.id && x.haunts[0] === haunts[0]))
        records.haunts.push({ who: who[0]!.id, place: place.id, haunts, at, words: h.words })
    }
  }
  return records
}

/**
 * On fallback the phrase match is a candidate for the closing audit only. It must not put anything on the
 * scene's told list or authorize retelling. Planned privacy still restricts the candidate's audience.
 */
export function planBookkeeping(_content: Pack, _before: GameState, written: Turned): Bookkeeping {
  const privacy = checkPrivate(_content, _before, written, [], [])
  // With no record, the director may have marked just the answer in a
  // one-to-one exchange. Don't send the question to the rest of the room.
  const addressed = written.plan.addressed ?? []
  if (
    addressed.length === 1 &&
    !privacy.some((p) => p.at === 'player') &&
    written.plan.private?.some((p) => p.who === addressed[0] && p.to.length === 1 && p.to[0] === 'player')
  ) {
    privacy.unshift({ at: 'player', to: [...addressed], words: '' })
  }
  const records: Bookkeeping = {
    source: 'plan',
    out: [],
    leaks: [],
    guesses: [],
    around: [],
    unresolved: [],
    partial: [],
    said: [],
    terms: [],
    moods: [],
    checks: [],
    places: [],
    haunts: [],
    // Planned private words (task 4b): with no reading of the prose, every line of their speaker stays private.
    private: privacy,
    // A past event is recorded only from a reading of the prose (task 4c): the plan's is what might be told, not what was.
    history: [],
    refused: [],
    unaudited: true
  }
  for (const [id, f] of offered(written)) {
    const i = written.beats.findIndex((b) => b.kind === 'dialogue' && f.to.includes(b.speaker) && statesFact(f.text, b.text))
    const line = written.beats[i]
    if (line && line.kind === 'dialogue') heard(records, id, f.text, line.speaker, '', false, i + 1)
  }
  return records
}

/**
 * Runs the bookkeeper for one turn and returns its records: the call's, checked, or the plan's when the call fails or
 * its reply can't be read. Waiting for it (and giving up past the role's timeout) is the caller's: the turn is shown
 * before this runs.
 */
export async function bookkeep(
  content: Pack,
  before: GameState,
  written: Turned & { id: string },
  call: (prompt: Prompt) => Promise<LlmReply>,
  now: () => number = Date.now
): Promise<{ records: Bookkeeping; trace: BookkeeperTrace }> {
  const calls: CallTrace[] = []
  const prompt = buildBookkeeperPrompt(content, before, written)
  const trace = (records: Bookkeeping, error?: string): BookkeeperTrace => ({
    turnId: written.id,
    at: new Date(now()).toISOString(),
    calls,
    records,
    ...(error && { error })
  })
  let error: string
  try {
    const reply = await traced(
      calls,
      { id: `${written.id}:bookkeeper`, role: 'bookkeeper', turnId: written.id, sceneId: before.scene!.id },
      prompt,
      now,
      () => call(prompt)
    )
    const raw = parseBookkeeping(reply)
    if (raw) {
      const records = checkBookkeeping(content, before, written, raw)
      return { records, trace: trace(records) }
    }
    error = 'the reply was not a nonempty JSON object'
  } catch (e) {
    error = (e as Error).message
  }
  const records = planBookkeeping(content, before, written)
  return { records, trace: trace(records, error) }
}
