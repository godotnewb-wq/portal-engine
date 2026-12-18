import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import { promptOf, readSession, type SessionLog } from '@platform/logs'
import { mockLlm, runBench, writeRun } from '../../tools/bench/run'
import { loadScenarios } from '../../tools/bench/scenario'
import { endedScenes, renderMemoryReplays, replayMemories } from '../../tools/logs/remember'
import { content, PACK_DIR } from './support'

// The memory replay (Milestone 6.5 revision 3C): a logged scene's end rebuilt, and each witness's memory call again.
let log: SessionLog

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), 'remember-'))
  const scenario = loadScenarios(join(PACK_DIR, 'bench')).find((s) => s.id === 'deception-caught')!
  writeRun(out, await runBench(content, [scenario], mockLlm(), 'scene', { all: 'mock' }, { out }))
  log = readSession(join(out, 'deception-caught-1'))
})

const remembering = (seen: Prompt[]) => async (prompt: Prompt) => {
  seen.push(prompt)
  return { text: '{"memories": [{"text": "Saw the deal go sour.", "level": "normal", "about": []}], "revisited": []}' }
}

describe('memory replay', () => {
  it('rebuilds the scene as it ended and sends each witness’s memory call on the current prompt', async () => {
    const [sceneId] = endedScenes(log)
    expect(sceneId).toBeDefined()
    const seen: Prompt[] = []
    const replays = await replayMemories(content, log, sceneId!, remembering(seen), 2)
    const witnesses = replays.map((r) => r.witness)
    expect(witnesses.length).toBeGreaterThan(0)
    expect(witnesses.every((id) => log.calls.has(`${sceneId}:memory:${id}`))).toBe(true)
    expect(seen).toHaveLength(witnesses.length * 2)
    expect(replays[0]!.samples[0]!.memories).toEqual(['(normal) Saw the deal go sour.'])
    // The current prompt, with every turn of the scene, the last one included.
    const lastInput = log.turns.filter((t) => t.sceneId === sceneId).at(-1)!.input
    expect(seen[0]!.system).toContain('took in: the scene below leaves out words said privately')
    expect(seen[0]!.user).toContain(lastInput)
    expect(renderMemoryReplays(content, replays, { model: 'mock' })).toContain('### Sample 2')
  })

  it('sends the logged prompt itself with --as-logged, and shows what play remembered', async () => {
    const [sceneId] = endedScenes(log)
    const seen: Prompt[] = []
    const [first] = await replayMemories(content, log, sceneId!, remembering(seen), 1, true)
    expect(seen[0]).toEqual(promptOf(log, log.calls.get(`${sceneId}:memory:${first!.witness}`)!))
    expect(first!.asLogged).toBe(true)
    expect(renderMemoryReplays(content, [first!], { model: 'mock' })).toContain('sent with the logged prompt')
  })
})
