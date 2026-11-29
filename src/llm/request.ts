import { isRefusalResponse, RefusalError } from './declines'
import type { LlmProfile, ReasoningStyle } from './profiles'

/** One turn of the conversation sent with the system prompt. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/** A call to make: the prompt and anything that differs from the profile for this call. */
export interface CompletionInput {
  system: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  /** Gives up after this long instead of the profile's timeout. */
  timeoutMs?: number
  /** Asks for a JSON object (`response_format`), where the endpoint takes it. */
  json?: boolean
  /** Cancels the call: it then fails with the signal's reason, wherever it is. */
  signal?: AbortSignal
  /** Hears what the reply itself doesn't show: tokens, a resend without JSON mode, retries. */
  onInfo?: (info: CallInfo) => void
}

/** What a call reports besides its text, for the logs. */
export interface CallInfo {
  usage?: { input?: number; output?: number; cached?: number }
  /** JSON mode was turned down, and the call went again without it. */
  jsonRetried?: boolean
  /** A retry after a passing failure (Milestone 6 task 0b.8): why, and how long the call waited before it. */
  retry?: { why: string; waitedMs: number }
}

/** An address's path, with the trailing slashes of the address the user typed dropped. */
export const urlOf = (baseUrl: string, path: string): string => baseUrl.trim().replace(/\/+$/, '') + path

export const headersOf = (key: string): Record<string, string> =>
  key ? { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` } : { 'Content-Type': 'application/json' }

/** The way an address takes a reasoning level, when the profile leaves it to the address. */
export function reasoningStyleOf(profile: Pick<LlmProfile, 'baseUrl' | 'reasoningStyle'>): Exclude<ReasoningStyle, 'auto'> {
  const chosen = profile.reasoningStyle
  if (chosen !== 'auto') return chosen
  const host = URL.canParse(profile.baseUrl.trim()) ? new URL(profile.baseUrl.trim()).hostname : ''
  if (host === '') return 'effort'
  if (`.${host}`.endsWith('.openrouter.ai')) return 'openrouter'
  const local =
    host === 'localhost' ||
    host.endsWith('.local') ||
    host === '[::1]' ||
    host === '::1' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  return local ? 'template' : 'effort'
}

/** A comma-separated list as names, blanks left out. */
const names = (text: string): string[] => text.split(',').flatMap((x) => (x.trim() ? [x.trim()] : []))

/** The profile's own fields of a request: samplers that are set, the reasoning level in the address's way, routing. */
export function requestFields(profile: LlmProfile): Record<string, unknown> {
  const fields: Record<string, unknown> = {}
  const samplers: [string, number | undefined][] = [
    ['top_p', profile.topP],
    ['min_p', profile.minP],
    ['top_k', profile.topK],
    ['repetition_penalty', profile.repetitionPenalty],
    ['frequency_penalty', profile.frequencyPenalty],
    ['presence_penalty', profile.presencePenalty]
  ]
  for (const [field, value] of samplers) if (value !== undefined) fields[field] = value
  const level = profile.reasoning
  if (level !== 'default') {
    switch (reasoningStyleOf(profile)) {
      case 'openrouter':
        fields['reasoning'] = level === 'off' ? { enabled: false } : { effort: level }
        break
      case 'template':
        fields['chat_template_kwargs'] = { enable_thinking: level !== 'off' }
        break
      default:
        fields['reasoning_effort'] = level === 'off' ? 'none' : level
    }
  }
  const order = names(profile.providerOrder)
  const ignore = names(profile.providerIgnore)
  const provider: Record<string, unknown> = {}
  if (order.length) provider['order'] = order
  if (ignore.length) provider['ignore'] = ignore
  if (!profile.allowFallbacks) provider['allow_fallbacks'] = false
  if (Object.keys(provider).length) fields['provider'] = provider
  return fields
}

/** The whole request body for the chat endpoint. */
export function chatBody(profile: LlmProfile, input: CompletionInput, more: Record<string, unknown> = {}): string {
  const system = profile.instructions ? (input.system ? `${input.system}\n\n${profile.instructions}` : profile.instructions) : input.system
  return JSON.stringify({
    ...requestFields(profile),
    model: profile.model,
    messages: [{ role: 'system', content: system }, ...input.messages],
    // The call's own, else the profile's.
    ...{ temperature: profile.temperature, max_tokens: profile.maxTokens },
    ...(input.temperature !== undefined && { temperature: input.temperature }),
    ...(input.maxTokens !== undefined && { max_tokens: input.maxTokens }),
    ...(input.json ? { response_format: { type: 'json_object' } } : {}),
    ...more
  })
}

/** Tokens as a provider reports them; nothing when it reports none, so a silent provider isn't counted as missing. */
export function reportedTokens(usage: unknown): CallInfo['usage'] | undefined {
  if (!usage || typeof usage !== 'object') return undefined
  const u = usage as Record<string, unknown>
  const num = (x: unknown) => (typeof x === 'number' ? x : undefined)
  const details = u['prompt_tokens_details']
  const out: NonNullable<CallInfo['usage']> = {}
  const input = num(u['prompt_tokens'])
  const output = num(u['completion_tokens'])
  const cached =
    num(details && typeof details === 'object' ? (details as Record<string, unknown>)['cached_tokens'] : undefined) ??
    num(u['prompt_cache_hit_tokens'])
  if (input !== undefined) out.input = input
  if (output !== undefined) out.output = output
  if (cached !== undefined) out.cached = cached
  return Object.keys(out).length ? out : undefined
}

/** A failed response as an error: a `RefusalError` when it declined the content, else what went wrong. */
export async function responseError(response: Response): Promise<Error> {
  const body = (await response.text()).substring(0, 300)
  const status = `${response.status} ${response.statusText}`
  return isRefusalResponse(response.status, body)
    ? new RefusalError(`${status}: ${body}`.trim())
    : new HttpError(response.status, `The LLM request failed: ${status} ${body}`.trim(), response.headers.get('retry-after'))
}

/** A response that failed for a reason other than the content, with its status (and when to try again, if it says). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter: string | null = null
  ) {
    super(message)
  }
}

/** Why a request never got a response: cancelled, out of time, or the address couldn't be reached. */
export function sendError(url: string, error: unknown, signal: AbortSignal | undefined): unknown {
  if (signal?.aborted) return signal.reason
  if (error instanceof Error && error.name === 'TimeoutError') return new Error('The LLM took too long to answer.')
  const why = (error as { cause?: Error }).cause?.message ?? (error as Error).message
  return new Unreachable(`Could not reach ${url}: ${why}`)
}

/** The address couldn't be reached, or the connection dropped. */
export class Unreachable extends Error {}

/** The signal a request runs under: the call's own cancelling, and the timeout. */
export const callSignal = (profile: LlmProfile, input: Pick<CompletionInput, 'timeoutMs' | 'signal'>): AbortSignal => {
  const timeout = AbortSignal.timeout(input.timeoutMs ?? profile.timeoutSeconds * 1000)
  return input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
}

// ---- Retries (Milestone 6 task 0b.8; audit F1) ----------------------------------------------------------------------

/** Statuses worth another try: the request timed out at the server, too many at once, or the server's passing trouble. */
const PASSING = new Set([408, 425, 429, 500, 502, 503, 504])
export const MAX_RETRIES = 2
const LONGEST_WAIT_MS = 30_000

/** Whether an error is worth another try, and why in a few words. */
export function passing(error: unknown): string | undefined {
  if (error instanceof HttpError && PASSING.has(error.status)) return `status ${error.status}`
  if (error instanceof Unreachable) return 'unreachable'
  return undefined
}

/** How long to wait before retry `n` (from 0): what the server asked, else 1 s then 2 s, give or take a quarter. */
export function waitBefore(n: number, error: unknown, now = Date.now(), random = Math.random): number {
  const asked = error instanceof HttpError ? error.retryAfter : null
  if (asked) {
    const seconds = Number(asked)
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(asked) - now
    if (Number.isFinite(ms)) return Math.min(LONGEST_WAIT_MS, Math.max(0, ms))
  }
  return Math.round(1000 * 2 ** n * (0.75 + random() / 2))
}

/** Waits, or fails at once with the signal's reason if the call is cancelled meanwhile. */
export const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const done = () => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    const timer = setTimeout(done, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    signal?.addEventListener('abort', stop, { once: true })
  })

/**
 * Makes an attempt, and tries again on a passing failure, at most `MAX_RETRIES` times. `again` decides whether a
 * failure may be retried at all (a stream that has shown text may not).
 */
export async function withRetries<T>(
  attempt: () => Promise<T>,
  input: Pick<CompletionInput, 'signal' | 'onInfo'>,
  again: () => boolean = () => true
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt()
    } catch (error) {
      const why = passing(error)
      if (!why || n >= MAX_RETRIES || !again() || input.signal?.aborted) throw error
      const ms = waitBefore(n, error)
      input.onInfo?.({ retry: { why, waitedMs: ms } })
      await pause(ms, input.signal)
    }
  }
}
