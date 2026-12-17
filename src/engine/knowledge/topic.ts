import type { Entry } from './schema'

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** Words that say nothing about what is kept. */
const STOP = new Set('a an the of to in for her his their its on about something some at and from he she it is was with by'.split(' '))

/**
 * Why a secret's safe topic gives it away, or undefined (knowledge pool design §10.2): it has no word of its own, or it
 * shares a content word with the entry's short form or full text, apart from the names of what the entry is tied to.
 * The topic is all the writer gets when a keeper deflects. Pack checks read it for authored entries; the scene-end
 * audit reads it for the pieces of a split secret. Passing this is not enough on its own: an allowed name can still
 * point at what is kept, so the writer's whole brief and the prose are checked too (`@engine/scene`, deflection).
 */
export function unsafeTopic(e: Pick<Entry, 'topic' | 'short' | 'text'>, names: readonly string[] = []): string | undefined {
  if (!e.topic) return 'no topic'
  const content = new Set(words(e.text + ' ' + e.short))
  const allowed = new Set(names.flatMap(words))
  const own = words(e.topic).filter((w) => !STOP.has(w))
  if (own.length === 0) return 'the topic says nothing'
  const shared = own.filter((w) => content.has(w) && !allowed.has(w))
  return shared.length > 0 ? `the topic shares "${shared.join('", "')}" with what is kept` : undefined
}
