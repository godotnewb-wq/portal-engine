import { appendFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs'
import { type Prompt } from '@engine/core'
import { createInitialState, startScene, SaveFileSchema, SAVE_VERSION, type GameState } from '@engine/state'
import { applyTurn, parseReply, buildSceneWriterPrompt, buildSceneDirectorPrompt, buildBookkeeperPrompt } from '@engine/scene'
import { endScene, judgeScene, quietWitnesses } from '@engine/relationships'
import { summaryLlm } from '@platform/roles'
import { benchSettings } from '../../tools/bench/config'
import { content } from './support'
import { scenePlan } from '../scenePlan'

// Fixed dialogue isolates discretionary admissions at close. No proposed marks,
// prior history, substantive offers or world changes are seeded by the fixture.
const chatter = [
  ['How is your drink?', 'Still too hot.'],
  ['Mind if I sit here?', 'Go ahead.'],
  ['Quite a crowd tonight.', 'I can barely hear you.'],
  ['Pass me a napkin?', 'Here.'],
  ['Is that seat taken?', 'Looks empty to me.'],
  ['I like the music.', 'Good beat.'],
  ['Do you want the last bite?', 'All yours.'],
  ['My feet are tired.', 'Mine too.'],
  ['Some evening, huh?', 'Quite an evening.'],
  ['Good night.', 'Get some sleep.']
]
const bytes = (p: Prompt) => Buffer.byteLength(p.system + p.user)
const save = (state: GameState) => JSON.stringify({ version: SAVE_VERSION, pack: content.manifest, savedAt: 'study', state })
const reload = (s: string) => SaveFileSchema.parse(JSON.parse(s)).state
export function smallTalk(previous: GameState, n: number) {
  let state = startScene(content, previous, 'sump-lantern', ['brask'], 'chatter-' + n)
  const sizes = []
  for (const [i, [input, text]] of chatter.entries()) {
    const { plan } = scenePlan(content, state, input, {
      focus: ['brask'],
      moments: [{ who: 'brask', lands: 'small talk', wants: 'answer briefly' }]
    })
    const w = {
      id: 's' + n + 't' + i,
      input,
      beats: [{ kind: 'dialogue' as const, speaker: 'brask', text }],
      plan,
      tags: parseReply('', []).tags,
      dice: 1
    }
    sizes.push({
      director: bytes(buildSceneDirectorPrompt(content, state, input)),
      writer: bytes(buildSceneWriterPrompt(content, state, plan, input)),
      bookkeeper: bytes(buildBookkeeperPrompt(content, state, w))
    })
    state = applyTurn(content, state, w)
  }
  return { state, sizes }
}

async function study() {
  const summarize = summaryLlm(benchSettings('bench.config.json', process.env))
  mkdirSync('bench-output', { recursive: true })
  const label = process.argv[3] ?? 'chatter'
  if (!/^[a-z0-9-]+$/.test(label)) throw Error('Use a short lowercase run label')
  const path = 'bench-output/m66-9c-' + label + '.jsonl'
  const previous = existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean) : []
  let saved = previous.length ? JSON.parse(previous.at(-1)!).saved : save(createInitialState(content, 91))
  for (let n = previous.length + 1; n <= 10; n++) {
    const { state, sizes } = smallTalk(reload(saved), n)
    const quiet = quietWitnesses(content, state)
    const start = Date.now()
    const judged = await judgeScene(content, state, summarize)
    const closed = await endScene(content, judged.state, summarize)
    const ms = Date.now() - start
    const calls = [...judged.trace.calls, ...closed.trace.calls].map((c) => ({
      role: c.role,
      bytes: bytes(c.prompt),
      ms: c.ms,
      usage: c.meta?.usage,
      empty: !c.reply.trim() || c.reply.trim() === '{}',
      reply: c.reply
    }))
    const before = Buffer.byteLength(saved)
    saved = save(closed.state)
    const after = Buffer.byteLength(saved)
    const checked = reload(saved)
    const row = { n, sizes, quiet, ms, before, after, calls, memories: checked.memories.length, knowledge: closed.trace.knowledge, saved }
    appendFileSync(path, JSON.stringify(row) + '\n')
    console.log(n, ms, calls.length, checked.memories.length, checked.knowledge.changes.length, checked.knowledge.accounts.length)
  }
}
// Executing tests or importing fixtures must never start paid calls.
if (process.argv[1]?.endsWith('scaleChatter.ts') && process.argv[2] === '--live') void study()
