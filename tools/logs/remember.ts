import type { Pack } from '@engine/pack'
import { characterById } from '@engine/pack'
import { firstName, replyText, type Prompt } from '@engine/core'
import { buildMemoryPrompt, parseSummary, witnesses, type Summarize } from '@engine/relationships'
import { promptOf, type SessionLog } from '@platform/logs'
import { scenarioContent, scenarioState } from '../bench/scenario'
import { toSceneEnd } from './scenario'

/**
 * Memory replay (Milestone 6.5 revision 3C): a logged scene's end rebuilt from its logs, and each witness's memory call
 * sent again on the current prompt (or, with `asLogged`, on the logged one), so a change to what a witness may remember
 * is read on the same scene several times. Only the memory calls: the relationship calls and the ties are not replayed.
 */

export interface MemorySample {
  memories: string[]
  ms: number
  error?: string
}

export interface MemoryReplay {
  session: string
  sceneId: string
  witness: string
  asLogged?: boolean
  /** The memories play wrote, from the logged call; none when it is missing. */
  played: string[]
  samples: MemorySample[]
}

/** The scenes of a session that ended with witness calls, in order. */
export function endedScenes(log: SessionLog): string[] {
  return log.scenes.flatMap((s) => (s.type === 'end' ? [s.sceneId] : []))
}

const memoriesOf = (content: Pack, reply: string): string[] =>
  parseSummary(content.ruleset, reply).memories.map((m) => `(${m.level}) ${m.text}`)

/** Replays one scene's memory calls, `samples` times for each witness the logs have a memory call for. */
export async function replayMemories(
  content: Pack,
  log: SessionLog,
  sceneId: string,
  call: Summarize,
  samples: number,
  asLogged = false
): Promise<MemoryReplay[]> {
  const scenario = toSceneEnd(log, sceneId)
  const played = scenarioContent(content, scenario)
  const state = scenarioState(played, scenario)
  const out: MemoryReplay[] = []
  for (const id of witnesses(state)) {
    const logged = log.calls.get(`${sceneId}:memory:${id}`)
    // A witness play gave no memory call (a walk-on, a tier without memories) gets none here either.
    if (!logged) continue
    const prompt: Prompt = asLogged ? promptOf(log, logged) : buildMemoryPrompt(played, state, id)
    const one = async (): Promise<MemorySample> => {
      const started = Date.now()
      try {
        return { memories: memoriesOf(played, replyText(await call(prompt))), ms: Date.now() - started }
      } catch (error) {
        return { memories: [], ms: Date.now() - started, error: (error as Error).message }
      }
    }
    out.push({
      session: log.session.id,
      sceneId,
      witness: id,
      ...(asLogged && { asLogged }),
      played: memoriesOf(played, logged.reply ?? ''),
      samples: await Promise.all(Array.from({ length: samples }, one))
    })
  }
  return out
}

export function renderMemoryReplays(content: Pack, replays: MemoryReplay[], header: { label?: string; model: string }): string {
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const out = [
    `# Memory replay${header.label ? `: ${header.label}` : ''}`,
    '',
    `Memory calls: ${header.model}. Each sample is one witness's memory call for the scene as it ended${replays.some((r) => r.asLogged) ? ', sent with the logged prompt' : ', on the current prompt'}.`,
    ''
  ]
  for (const r of replays) {
    out.push(`## ${r.session}, ${r.sceneId}: ${name(r.witness)}`, '', '### As played', '')
    out.push(...(r.played.length > 0 ? r.played.map((m) => `- ${m}`) : ['- (none)']), '')
    r.samples.forEach((s, k) => {
      out.push(`### Sample ${k + 1} (${(s.ms / 1000).toFixed(1)} s)`, '')
      if (s.error) out.push(`The call failed: ${s.error}`, '')
      else out.push(...(s.memories.length > 0 ? s.memories.map((m) => `- ${m}`) : ['- (none)']), '')
    })
  }
  return out.join('\n')
}
