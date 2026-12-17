import { describe, expect, it } from 'vitest'
import { unsafeTopic } from './topic'

// Knowledge pool design §10.2: a secret's safe topic is all the writer gets when its keeper deflects.
describe('a safe topic', () => {
  const entry = { short: 'Her client is the Mill.', text: 'Her private client is the Mill, and Ada owes them.' }

  it('passes when it shares no content word with what is kept', () => {
    expect(unsafeTopic({ ...entry, topic: 'something about her money' })).toBeUndefined()
  })

  it('is refused when it shares a content word with the short form or the text, or says nothing of its own', () => {
    expect(unsafeTopic({ ...entry, topic: 'her client' })).toBe('the topic shares "client" with what is kept')
    expect(unsafeTopic({ ...entry, topic: 'something about the Mill' })).toBe('the topic shares "mill" with what is kept')
    expect(unsafeTopic({ ...entry, topic: 'something about her' })).toBe('the topic says nothing')
    expect(unsafeTopic(entry)).toBe('no topic')
  })

  it('allows the names of what the entry is tied to', () => {
    expect(unsafeTopic({ ...entry, topic: "something of Ada's" })).toBe('the topic shares "ada" with what is kept')
    expect(unsafeTopic({ ...entry, topic: "something of Ada's" }, ['Ada Quill'])).toBeUndefined()
  })
})
