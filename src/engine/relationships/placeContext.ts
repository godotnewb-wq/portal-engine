import type { Entry } from '@engine/knowledge'
import { placeIdOf, type Pack } from '@engine/pack'
import { FUNCTION_WORDS, repeats } from '@engine/scene'

/**
 * Public place descriptions in admission (knowledge pool design §§8, 10, approved 2026-12-18; Milestone 6.6 task 9a,
 * issue 2). A new entry or shared event sharing three content words with a kept secret says the secret, unless the
 * words it shares are only a place both name and what one common fact about that place says openly. Words found apart
 * in unrelated entries never excuse a match.
 */

/** The content words of a text, in order: lower case, possessives and apostrophes dropped, function words left out. */
export function placeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'s\b/g, '')
    .replace(/'/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !FUNCTION_WORDS.has(w))
}

/** Whether `words` holds `run` as consecutive words. */
const holdsRun = (words: readonly string[], run: readonly string[]) =>
  run.length > 0 && words.some((_, i) => run.every((w, k) => words[i + k] === w))

/** A pack location’s name as words, without a leading article ("The Old Mill" is "old mill"). */
const nameWords = (name: string) => placeWords(name.replace(/^the\s+/i, ''))

/**
 * What both texts may share about a place without saying anything else: each pack location both name exactly, its name's
 * words, and the words of every run of two or more adjacent content words in `text` that also stand together in one
 * current common fact that names that location and is tied to it (no keeper, no rumor, never its director-only
 * conditions); and every word such a fact says, for a single word left over. Undefined when no location qualifies.
 */
export function placeContext(
  content: Pack,
  facts: readonly Entry[],
  isKept: (e: Entry) => boolean,
  text: string,
  other: string
): { places: string[]; discounted: Set<string>; open: Set<string> } | undefined {
  const mine = placeWords(text)
  const theirs = placeWords(other)
  const places: string[] = []
  const discounted = new Set<string>()
  const open = new Set<string>()
  for (const location of content.locations) {
    const name = nameWords(location.name)
    if (name.length === 0 || !holdsRun(mine, name) || !holdsRun(theirs, name)) continue
    const ids = new Set([location.id, placeIdOf(location)].filter(Boolean))
    const publicFacts = facts.filter(
      (e) =>
        e.kind === 'fact' &&
        e.audience.common &&
        !e.topic &&
        !isKept(e) &&
        e.ties.places.some((p) => ids.has(p)) &&
        holdsRun(placeWords(e.text), name)
    )
    if (publicFacts.length === 0) continue
    places.push(location.id)
    for (const w of name) discounted.add(w)
    // Each fact separately: a run of the text's words that stands together in that one fact.
    for (const e of publicFacts) {
      const said = placeWords(e.text)
      for (const w of said) open.add(w)
      for (let i = 0; i + 1 < mine.length; i++) if (holdsRun(said, [mine[i]!, mine[i + 1]!])) discounted.add(mine[i]!).add(mine[i + 1]!)
    }
  }
  return places.length > 0 ? { places, discounted, open } : undefined
}

/** How a proposal stands against one kept secret: clear of it, saying it, or sharing more than its place explains. */
export type SecretOverlap = 'clear' | 'secret' | 'held'

/** Three distinct shared content words make a text about a secret, before any place is taken into account (*tune*). */
export const SECRET_WORDS = 3

/**
 * Whether a proposal (its text and short form) says a kept secret (its text and short form). A direct restatement
 * always does, however short. Three or more shared content words do, unless a place both name explains them (see
 * `placeContext`): then two or more words still unexplained say the secret; one must stand in a common fact about that
 * place, or the proposal is held back as ambiguous (a new flood where the secret is about the first one); none is clear.
 */
export function secretOverlap(
  content: Pack,
  facts: readonly Entry[],
  isKept: (e: Entry) => boolean,
  proposal: readonly string[],
  secret: Entry
): SecretOverlap {
  let worst: SecretOverlap = 'clear'
  for (const text of proposal.filter(Boolean))
    for (const kept of [secret.text, secret.short]) {
      const said = placeWords(kept)
      const mine = new Set(placeWords(text))
      // A restatement, however short: every content word of the secret, or the bookkeeper's test for saying it again
      // once a place both name is set aside (a short form that is only the place's name repeats nothing).
      if ((said.length > 0 && said.every((w) => mine.has(w))) || repeatsAtPlace(content, facts, isKept, text, kept)) return 'secret'
      const shared = [...new Set(said)].filter((w) => mine.has(w))
      if (shared.length < SECRET_WORDS) continue
      const context = placeContext(content, facts, isKept, text, kept)
      if (!context) return 'secret'
      const left = shared.filter((w) => !context.discounted.has(w))
      if (left.length >= 2) return 'secret'
      if (left.length === 1 && !context.open.has(left[0]!)) worst = 'held'
    }
  return worst
}

/**
 * Whether a proposal says again what an entry says (`repeats`), once a place both name is set aside: when only that place
 * and its public description made them alike, they are different facts about one place. Identical texts always repeat.
 */
export function repeatsAtPlace(
  content: Pack,
  facts: readonly Entry[],
  isKept: (e: Entry) => boolean,
  text: string,
  other: string
): boolean {
  if (text.trim().toLowerCase() === other.trim().toLowerCase()) return true
  if (!repeats(text, other)) return false
  const context = placeContext(content, facts, isKept, text, other)
  if (!context) return true
  const rest = (t: string) =>
    placeWords(t)
      .filter((w) => !context.discounted.has(w))
      .join(' ')
  return repeats(rest(text), rest(other))
}
