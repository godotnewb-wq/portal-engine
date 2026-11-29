import { chatCompletion } from './chat'
import { looksLikeRefusal, RefusalError, stripThinking } from './declines'
import { isConfigured, profileFor, type LlmProfileId, type LlmRole, type Settings } from './profiles'
import type { CompletionInput } from './request'
import { streamCompletion } from './stream'

export const NOT_CONFIGURED = 'No LLM is set up yet. Add an endpoint and model in Settings.'

/** A routed reply: the text, the profile that wrote it, and, when the stand-in did, why the first one declined. */
export interface RoutedReply {
  reply: string
  profileId: LlmProfileId
  declined?: string
}

/** A reply, or why the profile declined: by an error, or in so many words (after any thinking). */
async function ask(call: () => Promise<string>): Promise<{ reply: string } | { declined: string }> {
  let reply: string
  try {
    reply = await call()
  } catch (error) {
    if (error instanceof RefusalError) return { declined: error.message }
    throw error
  }
  const answer = stripThinking(reply)
  return looksLikeRefusal(answer) ? { declined: `it answered "${answer.slice(0, 120)}"` } : { reply }
}

/** The role's profile first; if it declines, the NSFW profile, when one is set up and wasn't the first. */
async function route(settings: Settings, role: LlmRole, call: (profile: LlmProfileId) => Promise<string>): Promise<RoutedReply> {
  const first = profileFor(settings, role)
  if (!isConfigured(settings[first])) throw new Error(NOT_CONFIGURED)
  const one = await ask(() => call(first))
  if ('reply' in one) return { reply: one.reply, profileId: first }
  const standIn = first !== 'nsfw' && isConfigured(settings.nsfw)
  if (!standIn) throw new Error(`The LLM declined to write this (${one.declined}).`)
  const two = await ask(() => call('nsfw'))
  if ('declined' in two) throw new Error(`Both LLMs declined: ${one.declined}; ${two.declined}.`)
  return { reply: two.reply, profileId: 'nsfw', declined: one.declined }
}

/** One reply for a role. */
export const complete = (
  settings: Settings,
  role: LlmRole,
  input: CompletionInput,
  call: typeof chatCompletion = chatCompletion
): Promise<RoutedReply> => route(settings, role, (id) => call(settings[id], input))

/** A streamed reply for a role; `onRestart` comes before the stand-in streams, so what was shown can be cleared. */
export function stream(
  settings: Settings,
  role: LlmRole,
  input: CompletionInput,
  onDelta: (text: string) => void,
  onRestart: () => void,
  call: typeof streamCompletion = streamCompletion
): Promise<RoutedReply> {
  let tries = 0
  return route(settings, role, (id) => {
    if (tries++ > 0) onRestart()
    return call(settings[id], input, onDelta)
  })
}
