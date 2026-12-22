/** Quote location is separate from interpretation. Preserve contractions, signs and decimals. */
export const passageText = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .match(/[+-]?\d+(?:[.,]\d+)*|[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? []
  ).join(' ')

/** An ellipsis may skip a parenthetic aside, never arbitrary intervening terms or a second speaker. */
export function quotedIn(words: string, passage: string): boolean {
  const parts = words
    .split(/\.{3}|…/)
    .map(passageText)
    .filter(Boolean)
  const text = ' ' + passageText(passage) + ' '
  let offset = 0
  for (const part of parts) {
    const start = text.indexOf(' ' + part + ' ', offset)
    if (start < 0) return false
    const gap = text.slice(offset, start).trim()
    if (offset && gap && !/^(?:all right|okay|well|um|uh)$/.test(gap)) return false
    offset = start + part.length + 1
  }
  return parts.length > 0
}

export const negated = (text: string) => /\b(?:not|never|no|neither|nothing|nobody|cannot|without|[a-z]+n't)\b/.test(passageText(text))

// Compare amounts as stated. A different numeral, unit or date needs evidence in the new passage.
const amount =
  /^(?:[+-]?\d+(?:[.,]\d+)*|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|half|quarter)$/

/** Keep an amount attached to its unit. A prior price, or a different unit, cannot establish the new value. */
export function amountsSupported(statement: string, source: string): boolean {
  const words = passageText(statement).split(' ')
  return words.every((word, index) => {
    if (!amount.test(word)) return true
    const unit = words[index + 1]
    if (!unit || /^(?:and|or|to|if|for|at|by|of|on|in|from)$/.test(unit)) return quotedIn(word, source)
    return quotedIn(word + ' ' + unit, source)
  })
}

/** Use the full sentence around a quote, even if the proposal omitted its qualifiers. Ambiguous
 * fragments cannot choose between two different readings in the same passage. */
export function citedSentence(words: string, passage: string): string | undefined {
  const matches = passage.split(/(?<=[.!?])\s+/).filter((s) => quotedIn(words, s))
  return matches.length === 1 ? matches[0]!.trim() : undefined
}

/** Resolve a direct address only when the caller recognizes the name among those present. */
export function addressedTo(sentence: string, resolve: (word: string) => string | undefined): string | undefined {
  const first = /^([\p{L}'-]+),\s+/u.exec(sentence)?.[1]
  const last = /,\s+([\p{L}'-]+)(?=[.!?]|$)/u.exec(sentence)?.[1]
  return (first && resolve(first)) || (last && resolve(last))
}
