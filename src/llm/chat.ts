import { RefusalError, STOPPED_FOR_CONTENT } from './declines'
import { throughGate } from './gate'
import type { LlmProfile } from './profiles'
import {
  callSignal,
  chatBody,
  headersOf,
  HttpError,
  reportedTokens,
  responseError,
  sendError,
  urlOf,
  withRetries,
  type CompletionInput
} from './request'

/** The parts of a chat response this reads. */
interface ChatResponse {
  choices?: { finish_reason?: unknown; native_finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }[]
  usage?: unknown
}

/** Whether a 4xx that isn't a refusal is the endpoint turning down JSON mode. */
const refusesJson = (error: unknown) => error instanceof HttpError && error.status < 500 && /response_format|json/i.test(error.message)

/** One reply from an OpenAI-compatible `/chat/completions` endpoint, as text (see the README for every case). */
export async function chatCompletion(profile: LlmProfile, input: CompletionInput, fetchImpl: typeof fetch = fetch): Promise<string> {
  const url = urlOf(profile.baseUrl, '/chat/completions')
  let json = input.json === true

  const once = async (): Promise<string> => {
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: headersOf(profile.apiKey),
        body: chatBody(profile, { ...input, json }),
        signal: callSignal(profile, input)
      })
    } catch (error) {
      throw sendError(url, error, input.signal)
    }
    if (!response.ok) {
      const error = await responseError(response)
      if (json && refusesJson(error)) {
        json = false
        input.onInfo?.({ jsonRetried: true })
        return once()
      }
      throw error
    }
    return readReply((await response.json()) as ChatResponse, input)
  }

  return throughGate(url, profile.maxConcurrent, input.signal, () => withRetries(once, input))
}

/** The reply's text, or why there is none. */
function readReply(data: ChatResponse, input: CompletionInput): string {
  const usage = reportedTokens(data.usage)
  if (usage) input.onInfo?.({ usage })
  const choice = data.choices?.[0]
  const finishes = [choice?.finish_reason, choice?.native_finish_reason].flatMap((f) => (typeof f === 'string' ? [f.toLowerCase()] : []))
  const stopped = finishes.find((f) => STOPPED_FOR_CONTENT.has(f))
  if (stopped) throw new RefusalError(`the reply was stopped (${stopped})`)
  const refusal = choice?.message?.refusal
  if (typeof refusal === 'string' && refusal !== '') throw new RefusalError(refusal)
  const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : ''
  if (text) return text
  // Nothing at all and not for lack of room: some providers answer what they won't write that way.
  if (finishes.includes('length')) throw new Error('The LLM returned an empty reply.')
  throw new RefusalError('the endpoint returned an empty reply')
}
