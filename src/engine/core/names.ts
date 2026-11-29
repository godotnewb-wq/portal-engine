/**
 * Names as the game compares them. The LLM writes "Ada" for "Ada Lark" and drops accents as often as not, and a name
 * that isn't recognized is a line that isn't acted on.
 */

/** A name folded for comparing: accents off, trimmed, lower case. */
export const plainName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .trim()
    .toLowerCase()

/** The first word of a name. */
export const firstName = (name: string): string => name.split(' ')[0]!

/** Whether what was written means this character: their id, their full name or their first name, folded. */
export function namesCharacter(written: string, character: { id: string; name: string }): boolean {
  const asked = plainName(written)
  return [character.id, character.name, firstName(character.name)].map(plainName).includes(asked)
}
