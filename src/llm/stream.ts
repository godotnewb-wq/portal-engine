import { RefusalError, STOPPED_FOR_CONTENT } from './declines'
import { throughGate } from './gate'
import type { LlmProfile } from './profiles'
import {
  callSignal,
  chatBody,
  headersOf,
  reportedTokens,
  responseError,
  sendError,
  urlOf,
  withRetries,
  type CompletionInput
} from './request'

/** One server-sent chunk, the parts this reads. */
interface Chunk {
  choices?: { delta?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown }[]
  usage?: unknown
}

/**
 * A streamed reply from `/chat/completions` (server-sent events): each piece of text goes to `onDelta` as it comes,
 * and the whole reply, trimmed, is returned. A passing failure is retried only before the first text arrives, since
 * what was shown can't be taken back here (the router's `onRestart` is for a different profile's reply).
 */
export async function streamCompletion(
  profile: LlmProfile,
  input: CompletionInput,
  onDelta: (text: string) => void,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const url = urlOf(profile.baseUrl, '/chat/completions')
  let shown = false

  const once = async (): Promise<string> => {
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: headersOf(profile.apiKey),
        body: chatBody(profile, input, { stream: true }),
        signal: callSignal(profile, input)
      })
    } catch (error) {
      throw sendError(url, error, input.signal)
    }
    if (!response.ok) throw await responseError(response)
    if (!response.body) throw new Error('The endpoint did not stream a reply.')

    let text = ''
    const take = (data: string) => {
      let chunk: Chunk
      try {
        chunk = JSON.parse(data) as Chunk
      } catch {
        return
      }
      // A provider may send tokens in the last chunk unasked; asking for them (`stream_options`) breaks others.
      const usage = reportedTokens(chunk.usage)
      if (usage) input.onInfo?.({ usage })
      const choice = chunk.choices?.[0]
      const finish = typeof choice?.finish_reason === 'string' ? choice.finish_reason.toLowerCase() : ''
      if (STOPPED_FOR_CONTENT.has(finish)) throw new RefusalError(`the reply was stopped (${finish})`)
      const refusal = choice?.delta?.refusal
      if (typeof refusal === 'string' && refusal !== '') throw new RefusalError(refusal)
      const piece = choice?.delta?.content
      if (typeof piece === 'string' && piece !== '') {
        text += piece
        shown = true
        onDelta(piece)
      }
    }
    try {
      for await (const data of events(response.body)) take(data)
    } catch (error) {
      if (error instanceof RefusalError) throw error
      throw sendError(url, error, input.signal)
    }
    if (text.trim() === '') throw new RefusalError('the endpoint returned an empty reply')
    return text.trim()
  }

  return throughGate(url, profile.maxConcurrent, input.signal, () => withRetries(once, input, () => !shown))
}

/** The `data:` payloads of a server-sent event stream, as they arrive; blank ones and `[DONE]` left out. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let carried = ''
  const payload = (line: string): string | undefined => {
    if (!line.startsWith('data:')) return undefined
    const data = line.slice(5).trim()
    return data === '' || data === '[DONE]' ? undefined : data
  }
  for (;;) {
    const { done, value } = await reader.read()
    carried += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = carried.split(/\r?\n/)
    carried = done ? '' : lines.pop()!
    for (const line of lines) {
      const data = payload(line)
      if (data !== undefined) yield data
    }
    if (done) return
  }
}
