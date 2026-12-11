import { firstName, keyWords, stemWord } from '@engine/core'
import { characterById, type Pack } from '@engine/pack'
import type { GameState } from '@engine/state'
import { presentCast } from './sceneText'

/**
 * Who the player's input is addressed to, and what it asks about (Milestone 6.5 task 4; turn walkthrough W5, W15).
 * The turn starts from what the player did: whoever they spoke to answers them first, and a fact handed to the writer
 * should answer something the player asked about.
 */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The people present the player addresses: by name at the start of a sentence or a quote and followed by a comma, colon
 * or question ("Ada, open the doors"), by name after a comma at the end of one ("Fine, Ada."), or after a word that
 * turns to someone ("I turn to Ben", "I look at Cass", "I ask Ada"). A name said as the subject ("Ben says you have a
 * job") or a possessive ("Cass's booth") isn't an address.
 */
export function addressedIn(content: Pack, state: GameState, input: string): string[] {
  if (!state.scene || !input.trim()) return []
  return presentCast(state.scene).filter((id) => {
    const c = characterById(content, id)
    if (!c) return false
    const n = `(?:${[...new Set([c.name, firstName(c.name)])].map(escape).join('|')})`
    const vocative = new RegExp(`(?:^|[.!?:;"“”(]\\s*|\\b(?:and|so|well|hey|oh|look|listen)\\s+)${n}\\s*[,:!?]|,\\s*${n}\\s*[.!?:"”]`)
    const turned = new RegExp(`\\b(?:[Tt]o|[Aa]t|[Tt]owards?|[Aa]sks?|[Tt]ells?|[Aa]nswers?|[Tt]hanks?)\\s+${n}\\b(?!['’]s)`)
    return vocative.test(input) || turned.test(input)
  })
}

const GROUP = /\b(we|us|our|everyone|everybody|anyone|anybody|y'all|you all|all of you|both of you|you two|you three)\b/i

/**
 * Whether the player puts a question to everyone present rather than to one person ("Anything else we should know before
 * we go down there?"): a question, a word for the group, and no one addressed by name (task 4, decided 2026-12-06).
 */
export const toEveryone = (input: string, addressed: string[]): boolean =>
  addressed.length === 0 && input.includes('?') && GROUP.test(input)

/**
 * Words that carry no topic (*tune*): looks and gestures, and the verbs of asking and thinking. Matched on them, a raised
 * eyebrow brought in a tithe that was raised (W14).
 */
export const TOPICLESS = new Set(
  (
    'look glance stare watch eye eyebrow brow nod shrug smile grin frown sigh lean sit stand turn raise raised lift lifted ' +
    'ask say said tell think thought know knew want need mean see hear feel guess wonder right sure fine good okay thing something anything ' +
    'nothing everything someone anyone really maybe still take accept agree deal alright yes yeah sure fine done least ' +
    // Follow-ups that ask for more of the same (task 7): "Go on" stays on the last turn's subject.
    'go on continue then more else again try'
  )
    .split(' ')
    .map(stemWord)
)

/**
 * Whether the player's words carry a topic of their own: a key word that isn't topicless or the name of someone present.
 * "Fine. Then at least tell me why you won't." carries none: it follows up on what is open.
 */
export function hasOwnTopic(content: Pack, state: GameState, input: string): boolean {
  const names = new Set(
    presentCast(state.scene!).flatMap((id) => {
      const c = characterById(content, id)
      return c ? keyWords(c.name) : []
    })
  )
  return keyWords(input).some((w) => !names.has(w) && !TOPICLESS.has(w))
}

const PRONOUN = /\b(he|she|they|him|her|them|his|their)\b/i

/** A question about time asks for these (*tune*): "When do we go?" is answered by a fact about midnight or the tide. */
const WHEN = /\b(when|how long|what time)\b/i
const TIME_WORDS = 'time hour minute midnight noon morning evening night tonight tomorrow today tide clock late early soon'
  .split(' ')
  .map(stemWord)

/**
 * What the player's turn asks about, as key words: the player's own words (less the names of whoever they addressed and
 * words with no topic), any question asked on screen last turn, and, when the player refers to someone as "she" or
 * "they", the first names of the people the last turn named. When the player's words carry no topic of their own ("We'll
 * take it", "Do you think so?"), they answer what is open, so what the last turn changed counts too. A fact drawn on
 * should share one of them (*tune*); with none at all, nothing is filtered.
 */
export function askedAbout(content: Pack, state: GameState, input: string, addressed: string[]): Set<string> {
  const vocatives = new Set(
    addressed.flatMap((id) => {
      const c = characterById(content, id)
      return c ? keyWords(c.name) : []
    })
  )
  const words = new Set(keyWords(input).filter((w) => !vocatives.has(w) && !TOPICLESS.has(w)))
  if (WHEN.test(input)) for (const w of TIME_WORDS) words.add(w)
  const last = state.scene?.turns.at(-1)
  if (words.size === 0) for (const w of keyWords(last?.records?.changed ?? '')) if (!TOPICLESS.has(w)) words.add(w)
  for (const b of last?.beats ?? [])
    if (b.kind === 'dialogue' && b.text.trim().endsWith('?')) for (const w of keyWords(b.text)) if (!TOPICLESS.has(w)) words.add(w)
  if (PRONOUN.test(input))
    for (const c of content.characters) {
      const first = firstName(c.name)
      if (last?.beats.some((b) => new RegExp(`\\b${escape(first)}\\b`).test(b.text))) for (const w of keyWords(first)) words.add(w)
    }
  return words
}

/** Whether a fact shares a key word with what the turn asks about. */
export const answersAsked = (text: string, asked: ReadonlySet<string>): boolean => keyWords(text).some((w) => asked.has(w))
