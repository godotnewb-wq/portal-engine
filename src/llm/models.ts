import type { LlmProfile } from './profiles'
import { headersOf, sendError, urlOf } from './request'

const LISTING_TIMEOUT_MS = 15_000

/** The model ids in a `/models` answer, which comes in several shapes (see the README). */
function idsIn(answer: unknown): string[] {
  const record = answer && typeof answer === 'object' && !Array.isArray(answer) ? (answer as Record<string, unknown>) : undefined
  const list = Array.isArray(answer) ? answer : (record?.['data'] ?? record?.['models'])
  if (!Array.isArray(list)) throw new Error('The endpoint did not return a list of models.')
  const ids = new Set<string>()
  for (const entry of list) {
    const id =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? ((entry as { id?: unknown }).id ?? (entry as { name?: unknown }).name)
          : undefined
    if (typeof id === 'string' && id !== '') ids.add(id)
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

/** The models an address offers (`GET /models`), sorted. */
export async function listModels(connection: Pick<LlmProfile, 'baseUrl' | 'apiKey'>, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const url = urlOf(connection.baseUrl, '/models')
  let response: Response
  try {
    const { Authorization } = headersOf(connection.apiKey)
    response = await fetchImpl(url, { headers: Authorization ? { Authorization } : {}, signal: AbortSignal.timeout(LISTING_TIMEOUT_MS) })
  } catch (error) {
    throw sendError(url, error, undefined)
  }
  if (!response.ok) {
    const body = (await response.text()).slice(0, 200)
    throw new Error(`Listing models failed: ${response.status} ${response.statusText} ${body}`.trim())
  }
  return idsIn(await response.json())
}
