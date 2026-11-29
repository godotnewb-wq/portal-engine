import { describe, expect, it } from 'vitest'
import { chatCompletion } from './chat'
import { RefusalError } from './declines'
import { LlmProfileSchema } from './profiles'
import { reportedTokens, requestFields, reasoningStyleOf, type CallInfo } from './request'
import { streamCompletion } from './stream'
import { listModels } from './models'

// The LLM client against the behavior spec in this folder's README (Milestone 6 task 0b.8).

const profile = (over: object = {}) => LlmProfileSchema.parse({ baseUrl: 'http://host/v1/', model: 'm', apiKey: 'k', ...over })
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const said = (content: string, finish = 'stop') => json({ choices: [{ message: { content }, finish_reason: finish }] })

/** A fetch that answers from a script, one response a call, and keeps what it was sent. */
function scripted(...answers: (Response | Error | (() => Response))[]) {
  const sent: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: init.body ? JSON.parse(init.body as string) : {}, headers: (init.headers ?? {}) as Record<string, string> })
    const next = answers.shift()
    if (!next) throw new Error('no more answers')
    if (next instanceof Error) throw next
    return typeof next === 'function' ? next() : next
  }) as unknown as typeof fetch
  return { fetchImpl, sent }
}

describe('a chat request', () => {
  it('posts to the address with the key, the system prompt and the profile’s instructions, and returns the text trimmed', async () => {
    const { fetchImpl, sent } = scripted(said('  Hello.  '))
    const p = profile({ instructions: 'Be brief.', temperature: 0.4, maxTokens: 50 })
    expect(await chatCompletion(p, { system: 'You are a bartender.', messages: [{ role: 'user', content: 'Evening.' }] }, fetchImpl)).toBe(
      'Hello.'
    )
    expect(sent[0]!.url).toBe('http://host/v1/chat/completions')
    expect(sent[0]!.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer k' })
    expect(sent[0]!.body).toEqual({
      model: 'm',
      messages: [
        { role: 'system', content: 'You are a bartender.\n\nBe brief.' },
        { role: 'user', content: 'Evening.' }
      ],
      temperature: 0.4,
      max_tokens: 50
    })
  })

  it('sends no key when there is none, and the call’s own temperature, reply tokens and JSON mode', async () => {
    const { fetchImpl, sent } = scripted(said('{}'))
    await chatCompletion(profile({ apiKey: '' }), { system: 's', messages: [], temperature: 0.1, maxTokens: 9, json: true }, fetchImpl)
    expect(sent[0]!.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(sent[0]!.body).toMatchObject({ temperature: 0.1, max_tokens: 9, response_format: { type: 'json_object' } })
  })

  it('asks again without JSON mode when the endpoint turns it down, and says so', async () => {
    const { fetchImpl, sent } = scripted(json({ error: 'response_format is not supported' }, 400), said('{"a":1}'))
    const info: CallInfo[] = []
    expect(await chatCompletion(profile(), { system: '', messages: [], json: true, onInfo: (i) => info.push(i) }, fetchImpl)).toBe(
      '{"a":1}'
    )
    expect(sent.map((s) => 'response_format' in s.body)).toEqual([true, false])
    expect(info).toContainEqual({ jsonRetried: true })
  })

  it('reports tokens, cached ones included, in either provider’s way', async () => {
    expect(reportedTokens({ prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 8 } })).toEqual({
      input: 10,
      output: 2,
      cached: 8
    })
    expect(reportedTokens({ prompt_tokens: 10, prompt_cache_hit_tokens: 6 })).toEqual({ input: 10, cached: 6 })
    expect(reportedTokens({})).toBeUndefined()
    expect(reportedTokens(undefined)).toBeUndefined()
  })

  it('takes a content block, a refusal or an empty reply for the model declining', async () => {
    const declines = [
      json({ error: { code: 'content_filter' } }, 400),
      json({ error: 'Forbidden' }, 403),
      json({ choices: [{ message: { content: 'x' }, finish_reason: 'content_filter' }] }),
      json({ choices: [{ message: { content: '' }, native_finish_reason: 'SAFETY' }] }),
      json({ choices: [{ message: { content: null, refusal: 'No.' } }] }),
      said('   ')
    ]
    for (const answer of declines)
      await expect(chatCompletion(profile(), { system: '', messages: [] }, scripted(answer).fetchImpl)).rejects.toBeInstanceOf(RefusalError)
  })

  it('doesn’t take a fault in the key, the account or the request for the model declining', async () => {
    for (const answer of [
      json({ error: 'invalid api key' }, 403),
      json({ error: 'quota exceeded' }, 403),
      json({ error: 'bad model' }, 400)
    ]) {
      const failed = chatCompletion(profile(), { system: '', messages: [] }, scripted(answer).fetchImpl)
      await expect(failed).rejects.toThrow(/^The LLM request failed: 4\d\d/)
      await expect(failed).rejects.not.toBeInstanceOf(RefusalError)
    }
    await expect(chatCompletion(profile(), { system: '', messages: [] }, scripted(said('', 'length')).fetchImpl)).rejects.toThrow(
      'The LLM returned an empty reply.'
    )
  })

  it('retries a passing failure twice at most, waiting as the server asks, and says so', async () => {
    const { fetchImpl, sent } = scripted(json({}, 429, { 'retry-after': '0' }), new TypeError('fetch failed'), said('ok'))
    const info: CallInfo[] = []
    expect(await chatCompletion(profile(), { system: '', messages: [], onInfo: (i) => info.push(i) }, fetchImpl)).toBe('ok')
    expect(sent).toHaveLength(3)
    expect(info.flatMap((i) => (i.retry ? [i.retry.why] : []))).toEqual(['status 429', 'unreachable'])
    const always = scripted(...[0, 1, 2].map(() => json({}, 503, { 'retry-after': '0' })))
    await expect(chatCompletion(profile(), { system: '', messages: [] }, always.fetchImpl)).rejects.toThrow('503')
    expect(always.sent).toHaveLength(3)
  })

  it('doesn’t retry a refusal, a bad request or a timeout', async () => {
    for (const answer of [
      json({ error: 'moderation' }, 400),
      json({ error: 'bad' }, 400),
      Object.assign(new Error('t'), { name: 'TimeoutError' })
    ]) {
      const once = scripted(answer, said('never'))
      await expect(chatCompletion(profile(), { system: '', messages: [] }, once.fetchImpl)).rejects.toThrow()
      expect(once.sent).toHaveLength(1)
    }
    await expect(
      chatCompletion(profile(), { system: '', messages: [] }, scripted(Object.assign(new Error('t'), { name: 'TimeoutError' })).fetchImpl)
    ).rejects.toThrow('The LLM took too long to answer.')
  })

  it('fails with the caller’s reason when cancelled, also while waiting to retry', async () => {
    const leaving = new AbortController()
    const fetchImpl = (async () => {
      setTimeout(() => leaving.abort(new Error('the player left')), 5)
      return json({}, 503, { 'retry-after': '10' })
    }) as unknown as typeof fetch
    await expect(chatCompletion(profile(), { system: '', messages: [], signal: leaving.signal }, fetchImpl)).rejects.toThrow(
      'the player left'
    )
  })
})

describe('the profile’s own fields', () => {
  it('sends only the samplers that are set, and routing only when asked for', () => {
    expect(requestFields(profile())).toEqual({})
    expect(requestFields(profile({ topP: 0.9, topK: 40, providerOrder: ' a, ,b ', allowFallbacks: false }))).toEqual({
      top_p: 0.9,
      top_k: 40,
      provider: { order: ['a', 'b'], allow_fallbacks: false }
    })
  })

  it('asks for a reasoning level in the address’s way', () => {
    expect(reasoningStyleOf(profile({ baseUrl: 'https://openrouter.ai/api/v1' }))).toBe('openrouter')
    for (const local of [
      'http://localhost:1234/v1',
      'http://192.168.1.5/v1',
      'http://172.20.0.2/v1',
      'http://box.local/v1',
      'http://[::1]:8080/v1'
    ])
      expect(reasoningStyleOf(profile({ baseUrl: local }))).toBe('template')
    expect(reasoningStyleOf(profile({ baseUrl: 'https://api.example.com/v1' }))).toBe('effort')
    expect(reasoningStyleOf(profile({ baseUrl: 'not an address' }))).toBe('effort')
    expect(requestFields(profile({ baseUrl: 'https://openrouter.ai/api/v1', reasoning: 'off' }))).toEqual({ reasoning: { enabled: false } })
    expect(requestFields(profile({ baseUrl: 'https://openrouter.ai/api/v1', reasoning: 'low' }))).toEqual({ reasoning: { effort: 'low' } })
    expect(requestFields(profile({ baseUrl: 'http://localhost/v1', reasoning: 'high' }))).toEqual({
      chat_template_kwargs: { enable_thinking: true }
    })
    expect(requestFields(profile({ reasoning: 'off' }))).toEqual({ reasoning_effort: 'none' })
    expect(requestFields(profile({ reasoning: 'medium', reasoningStyle: 'template' }))).toEqual({
      chat_template_kwargs: { enable_thinking: true }
    })
  })
})

/** A streamed response from server-sent event lines, delivered in awkward pieces. */
function sse(lines: string[], cut = 7): Response {
  const text = lines.map((l) => `${l}\n`).join('')
  const bytes = new TextEncoder().encode(text)
  return new Response(
    new ReadableStream({
      start(c) {
        for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.slice(i, i + cut))
        c.close()
      }
    }),
    { status: 200 }
  )
}
const piece = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`

describe('a streamed reply', () => {
  it('passes each piece on as it comes and returns the whole, skipping what isn’t a chunk', async () => {
    const { fetchImpl, sent } = scripted(
      sse([
        piece('Hel'),
        ': keep-alive',
        '',
        'data: not json',
        piece('lo. '),
        `data: ${JSON.stringify({ usage: { prompt_tokens: 3 } })}`,
        'data: [DONE]'
      ])
    )
    const pieces: string[] = []
    const info: CallInfo[] = []
    expect(
      await streamCompletion(profile(), { system: '', messages: [], onInfo: (i) => info.push(i) }, (t) => pieces.push(t), fetchImpl)
    ).toBe('Hello.')
    expect(pieces).toEqual(['Hel', 'lo. '])
    expect(sent[0]!.body).toMatchObject({ stream: true })
    expect(info).toContainEqual({ usage: { input: 3 } })
  })

  it('stops on a refusal, and takes a stream with no text for one', async () => {
    const stopped = sse([piece('Sure'), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'content_filter' }] })}`])
    await expect(streamCompletion(profile(), { system: '', messages: [] }, () => {}, scripted(stopped).fetchImpl)).rejects.toBeInstanceOf(
      RefusalError
    )
    await expect(
      streamCompletion(profile(), { system: '', messages: [] }, () => {}, scripted(sse([piece('  ')])).fetchImpl)
    ).rejects.toBeInstanceOf(RefusalError)
  })

  it('retries before the first text, never after it', async () => {
    const before = scripted(json({}, 502, { 'retry-after': '0' }), sse([piece('ok')]))
    expect(await streamCompletion(profile(), { system: '', messages: [] }, () => {}, before.fetchImpl)).toBe('ok')
    expect(before.sent).toHaveLength(2)
    const broken = () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(`${piece('Half')}\n`))
            setTimeout(() => c.error(new TypeError('connection reset')), 20)
          }
        })
      )
    const after = scripted(broken, sse([piece('never')]))
    await expect(streamCompletion(profile(), { system: '', messages: [] }, () => {}, after.fetchImpl)).rejects.toThrow(/Could not reach/)
    expect(after.sent).toHaveLength(1)
  })
})

describe('listing models', () => {
  it('reads every shape of answer, without repeats, sorted', async () => {
    for (const answer of [{ data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }] }, { models: [{ name: 'b' }, 'a'] }, ['b', 'a', '']])
      expect(await listModels(profile(), scripted(json(answer)).fetchImpl)).toEqual(['a', 'b'])
  })

  it('says what went wrong', async () => {
    await expect(listModels(profile(), scripted(json({ error: 'no' }, 401)).fetchImpl)).rejects.toThrow(/^Listing models failed: 401/)
    await expect(listModels(profile(), scripted(json({ data: 'x' })).fetchImpl)).rejects.toThrow(
      'The endpoint did not return a list of models.'
    )
    await expect(listModels(profile(), scripted(new TypeError('fetch failed')).fetchImpl)).rejects.toThrow(
      'Could not reach http://host/v1/models'
    )
  })
})
