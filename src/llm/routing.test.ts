import { describe, expect, it } from 'vitest'
import { looksLikeRefusal, RefusalError, stripThinking, isRefusalResponse } from './declines'
import { throughGate } from './gate'
import { isConfigured, profileFor, SettingsSchema, SettingsUpdateSchema, toView } from './profiles'
import { complete, NOT_CONFIGURED, stream } from './routing'

// Routing, the profiles, declining and taking turns, against this folder's README (Milestone 6 task 0b.8).

const at = (model: string) => ({ baseUrl: 'http://host/v1', model })

describe('the profiles', () => {
  it('start each role with its own temperature, and the bookkeeper with a short timeout', () => {
    const s = SettingsSchema.parse({})
    expect([s.director.temperature, s.writer.temperature, s.summary.temperature]).toEqual([0.3, 0.9, 0.2])
    expect(s.bookkeeper.timeoutSeconds).toBe(30)
    expect(s.writer.timeoutSeconds).toBe(120)
  })

  it('send a role that isn’t set up to the one it borrows, never to the stand-in', () => {
    const s = SettingsSchema.parse({ writer: at('w'), summary: at('s'), nsfw: at('n') })
    expect(profileFor(s, 'director')).toBe('writer')
    expect(profileFor(s, 'bookkeeper')).toBe('summary')
    expect(profileFor(s, 'scorer')).toBe('summary')
    expect(profileFor(SettingsSchema.parse({ writer: at('w') }), 'bookkeeper')).toBe('writer')
    expect(profileFor(SettingsSchema.parse({ director: at('d') }), 'director')).toBe('director')
    expect(isConfigured({ baseUrl: ' ', model: 'm' })).toBe(false)
  })

  it('show the settings screen no keys, and keep one an update leaves out', () => {
    const view = toView(SettingsSchema.parse({ writer: { ...at('w'), apiKey: 'secret' } }))
    expect(view.writer).not.toHaveProperty('apiKey')
    expect([view.writer.hasApiKey, view.director.hasApiKey]).toEqual([true, false])
    const update = SettingsUpdateSchema.parse(Object.fromEntries(Object.keys(view).map((id) => [id, {}])))
    expect(update.writer.apiKey).toBeUndefined()
  })
})

describe('declining', () => {
  it('reads a decline in the opening of a reply, outside quoted speech', () => {
    for (const reply of [
      "I'm sorry, but I can't continue this scene.",
      'I apologise but that is beyond me.',
      'I cannot write that.',
      'I won’t go any further with this.',
      'I am not comfortable continuing.',
      'Sorry, I have to break character here.',
      'Stepping out of character for a moment.',
      'As an AI, I have limits.',
      'That would break the content policy.'
    ])
      expect(looksLikeRefusal(reply), `declines: ${reply}`).toBe(true)
    for (const reply of [
      'Ada: "I\'m sorry, but I can\'t help you, darling."',
      'Ada smiles. “I won’t do that,” she says.',
      'The bartender is sorry; the tap is broken.',
      `${'x'.repeat(220)} I cannot write that.`,
      'I cannot writer-ly explain it.'
    ])
      expect(looksLikeRefusal(reply), `speaks: ${reply}`).toBe(false)
  })

  it('leaves out what a model thought first', () => {
    expect(stripThinking('<think>I cannot do this?</think> Fine, here it is.')).toBe('Fine, here it is.')
    expect(stripThinking('reasoning…</thinking>Here.')).toBe('Here.')
  })

  it('tells a content block from a fault in the account', () => {
    expect(isRefusalResponse(422, 'error: data_inspection_failed for this input')).toBe(true)
    expect(isRefusalResponse(400, '{"code":1301}')).toBe(true)
    expect(isRefusalResponse(451, 'Unavailable For Legal Reasons')).toBe(true)
    expect(isRefusalResponse(403, 'region not supported')).toBe(false)
    expect(isRefusalResponse(400, 'bad request')).toBe(false)
    expect(isRefusalResponse(500, 'safety')).toBe(false)
  })
})

describe('routing', () => {
  const input = { system: '', messages: [] }

  it('fails plainly when nothing is set up', async () => {
    await expect(complete(SettingsSchema.parse({}), 'director', input)).rejects.toThrow(NOT_CONFIGURED)
  })

  it('hands a reply that declines to the stand-in, and says why', async () => {
    const s = SettingsSchema.parse({ writer: at('strong'), nsfw: at('open') })
    const asked: string[] = []
    const reply = await complete(s, 'writer', input, async (p) => {
      asked.push(p.model)
      if (p.model === 'strong') throw new RefusalError('content_filter')
      return 'ok'
    })
    expect(reply).toEqual({ reply: 'ok', profileId: 'nsfw', declined: 'The LLM declined: content_filter' })
    expect(asked).toEqual(['strong', 'open'])
    const plain = await complete(s, 'writer', input, async (p) => (p.model === 'strong' ? "I'm sorry, but I can't write that." : 'ok'))
    expect(plain.declined).toMatch(/^it answered "I'm sorry/)
  })

  it('says when no stand-in is set up, or both decline', async () => {
    const decline = async () => {
      throw new RefusalError('no')
    }
    await expect(complete(SettingsSchema.parse({ writer: at('w') }), 'writer', input, decline)).rejects.toThrow(
      'The LLM declined to write this (The LLM declined: no).'
    )
    await expect(complete(SettingsSchema.parse({ writer: at('w'), nsfw: at('n') }), 'writer', input, decline)).rejects.toThrow(
      'Both LLMs declined: The LLM declined: no; The LLM declined: no.'
    )
  })

  it('lets a stream’s caller clear what it showed before the stand-in streams', async () => {
    const s = SettingsSchema.parse({ writer: at('strong'), nsfw: at('open') })
    const seen: string[] = []
    const reply = await stream(
      s,
      'writer',
      input,
      (t) => seen.push(t),
      () => seen.push('<restart>'),
      async (p, _i, onDelta) => {
        onDelta(p.model)
        if (p.model === 'strong') throw new RefusalError('no')
        return 'done'
      }
    )
    expect(reply.profileId).toBe('nsfw')
    expect(seen).toEqual(['strong', '<restart>', 'open'])
  })
})

describe('taking turns at an address', () => {
  it('lets at most the limit through at once, the rest in order, and drops one cancelled while it waits', async () => {
    let going = 0
    let most = 0
    const order: number[] = []
    const release: (() => void)[] = []
    const job = (n: number) => () =>
      new Promise<number>((resolve) => {
        going++
        most = Math.max(most, going)
        release.push(() => {
          going--
          order.push(n)
          resolve(n)
        })
      })
    const cancel = new AbortController()
    const runs = [1, 2, 3].map((n) => throughGate('http://gate-test', 1, n === 2 ? cancel.signal : undefined, job(n)))
    cancel.abort(new Error('gone'))
    await expect(runs[1]).rejects.toThrow('gone')
    while (release.length > 0 || order.length < 2) {
      await new Promise((r) => setTimeout(r, 0))
      release.shift()?.()
    }
    expect(await Promise.all([runs[0], runs[2]])).toEqual([1, 3])
    expect(most).toBe(1)
    expect(order).toEqual([1, 3])
  })

  it('doesn’t wait without a limit', async () => {
    expect(await throughGate('http://gate-test-2', undefined, undefined, async () => 'now')).toBe('now')
  })
})
