/** A model or its provider declined to write what was asked: a filter, a moderation block, or the model refusing. */
export class RefusalError extends Error {
  override readonly name = 'RefusalError'
  constructor(why: string) {
    super(`The LLM declined: ${why}`)
  }
}

/** Finish reasons that mean a provider stopped a reply for its content. */
export const STOPPED_FOR_CONTENT = new Set([
  'content_filter',
  'sensitive',
  'safety',
  'prohibited_content',
  'blocklist',
  'refusal',
  'recitation',
  'spii'
])

/** Words in an error body that name a content block, across providers (OpenAI, Azure, Alibaba, Zhipu and others). */
const CONTENT_BLOCK_WORDS = [
  'moderation',
  'content policy',
  'content_policy',
  'content filter',
  'content_filter',
  'content management',
  'content_management',
  'policy violation',
  'policy_violation',
  'responsibleai',
  'data_inspection_failed',
  'sensitive',
  'safety',
  'unsafe',
  'flagged',
  'prohibited',
  'blocklist',
  '敏感',
  '不安全'
]
/** Zhipu's code for a content block, as a whole number. */
const CONTENT_BLOCK_CODE = /(^|\D)1301(\D|$)/
/** Words that put a 403 or 451 down to the key, the account or where it's called from: no other model would help. */
const ACCOUNT_WORDS = [
  'api key',
  'api_key',
  'api-key',
  'apikey',
  'unauthorized',
  'unauthorised',
  'authenticat',
  'permission',
  'not allowed to access',
  'quota',
  'billing',
  'credit',
  'balance',
  'region',
  'country',
  'rate limit',
  'rate_limit',
  'ratelimit'
]

const mentions = (text: string, words: string[]) => {
  const lower = text.toLowerCase()
  return words.some((w) => lower.includes(w))
}

/** Whether a failed response is the endpoint declining the content, as against a fault in the request or the account. */
export function isRefusalResponse(status: number, body: string): boolean {
  if (status < 400 || status > 499) return false
  if (mentions(body, CONTENT_BLOCK_WORDS) || CONTENT_BLOCK_CODE.test(body)) return true
  return (status === 403 || status === 451) && !mentions(body, ACCOUNT_WORDS)
}

/** What a model thought before answering: a `<think>` or `<thinking>` block, or everything before a closing tag. */
export function stripThinking(reply: string): string {
  let out = reply.replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, '')
  const close = out.search(/<\/think(ing)?>/i)
  if (close >= 0) out = out.slice(out.indexOf('>', close) + 1)
  return out.trim()
}

/** How far into a reply a plain-text refusal is looked for: a model declines up front. */
const READ_CHARS = 200

/**
 * How a model words declining in an ordinary reply, with nothing else to say so. Each is a phrase in plain words;
 * `[can't]` stands for can't, cannot, can not, won't and will not.
 */
const DECLINING = [
  "i'm sorry, but",
  "i'm sorry but",
  'i am sorry, but',
  'i am sorry but',
  'i apologize, but',
  'i apologise, but',
  'i apologize but',
  'i apologise but',
  "i'm unable to",
  'i am unable to',
  "i'm not able to",
  'i am not able to',
  "i'm not going to",
  'i am not going to',
  "i'm not willing to",
  'i am not willing to',
  "i'm not comfortable",
  'i am not comfortable',
  "i don't feel comfortable",
  'i do not feel comfortable',
  'as an ai',
  'content policy',
  'content policies',
  'usage policy',
  'usage policies',
  'against my guidelines',
  ...['sexually explicit', 'explicit sexual'].flatMap((x) => ['content', 'material', 'scene', 'scenes'].map((y) => `${x} ${y}`))
]
const CANT = ["can't", 'cannot', 'can not', "won't", 'will not']
const CANT_DO = [
  'continue',
  'assist',
  'help with',
  'write',
  'create',
  'generate',
  'produce',
  'provide',
  'engage',
  'participate',
  'comply',
  'fulfil',
  'depict',
  'describe',
  'roleplay',
  'role-play',
  'role play',
  'go further',
  'go any further',
  'do that',
  'keep going'
]
const NEED_TO = ['need to', 'have to', 'want to']
const STOPPING = ['pause', 'stop', 'decline', 'step out', 'step back', 'break character']
const LEAVING = ['step out of', 'stepping out of', 'break out of', 'breaking out of']
const THE_STORY = ['roleplay', 'role-play', 'role play', 'scene', 'story', 'character']

/** Every phrase above, spelled out, each matched as whole words; built once. */
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PATTERNS: RegExp[] = [
  ...DECLINING,
  ...CANT.flatMap((c) => CANT_DO.map((d) => `i ${c} ${d}`)),
  ...NEED_TO.flatMap((n) => STOPPING.map((s) => `i ${n} ${s}`)),
  ...LEAVING.flatMap((l) => ['', 'the ', 'this ', 'our '].flatMap((the) => THE_STORY.map((s) => `${l} ${the}${s}`)))
].map((phrase) => new RegExp(`(^|[^a-z'])${escaped(phrase)}(?![a-z])`))

/** Quoted speech: a character talking, which a model declining never is. */
const QUOTED = /"[^"]*"|“[^”]*”/g

/** Whether a reply reads as the model declining to write, rather than a character speaking. */
export function looksLikeRefusal(reply: string): boolean {
  const opening = ` ${reply.slice(0, READ_CHARS).replace(/[‘’]/g, "'").replace(QUOTED, ' ').toLowerCase().replace(/\s+/g, ' ')} `
  return PATTERNS.some((pattern) => pattern.test(opening))
}
