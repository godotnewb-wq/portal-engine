import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import { auditCallId } from '@engine/relationships'
import { promptOf, readSession, type SessionLog } from '@platform/logs'
import { mockLlm, runBench, writeRun } from '../../tools/bench/run'
import { loadScenarios } from '../../tools/bench/scenario'
import { renderAuditReplays, replayAudits } from '../../tools/logs/audit'
import { endedScenes } from '../../tools/logs/remember'
import { content, PACK_DIR } from './support'

// The audit replay (Milestone 6.6 task 8): a logged scene's end rebuilt, and its knowledge audit again, applied and kept.
let log: SessionLog

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), 'audit-'))
  const scenario = loadScenarios(join(PACK_DIR, 'bench')).find((s) => s.id === 'deception-caught')!
  writeRun(out, await runBench(content, [scenario], mockLlm(), 'scene', { all: 'mock' }, { out }))
  log = readSession(join(out, 'deception-caught-1'))
})

describe('the logs of a scene with an audit', () => {
  it('record what the turns offered and what the close did to the pool', () => {
    const [sceneId] = endedScenes(log)
    const end = log.scenes.find((s) => s.type === 'end' && s.sceneId === sceneId)
    expect(end?.type === 'end' && end.knowledge?.pool.size.entries).toBeGreaterThan(0)
    expect(end?.type === 'end' && end.knowledge?.candidates?.shown.length).toBeGreaterThan(0)
    expect(log.turns.every((t) => t.knowledge && Object.keys(t.knowledge.pools).length > 0)).toBe(true)
  })
})

describe('audit replay', () => {
  it('sends the scene’s audit on the current prompt and, given play’s reply, reaches play’s conclusion', async () => {
    const [sceneId] = endedScenes(log)
    const logged = log.calls.get(auditCallId(sceneId!, 1))!
    const seen: Prompt[] = []
    const replays = await replayAudits(
      content,
      log,
      async (prompt) => {
        seen.push(prompt)
        return { text: logged.reply }
      },
      2
    )
    expect(replays.map((r) => r.sceneId)).toEqual(endedScenes(log))
    const [first] = replays
    expect(seen).toHaveLength(2 * replays.length)
    // The rebuilt scene is the one play closed: the same prompt, so the same marks.
    expect(seen[0]).toEqual(promptOf(log, logged))
    expect(first!.samples[0]!.outcome?.marks).toEqual(first!.played?.outcome.marks)
    expect(first!.samples[0]!.refused).toEqual(first!.played?.refused)
    expect(first!.samples[0]!.change).toBeDefined()
    expect(renderAuditReplays(replays, { model: 'mock' })).toContain('### Sample 2')
  })

  it('sends the logged prompt itself with --as-logged', async () => {
    const [sceneId] = endedScenes(log)
    const logged = log.calls.get(auditCallId(sceneId!, 1))!
    const seen: Prompt[] = []
    const [first] = await replayAudits(
      content,
      log,
      async (prompt) => {
        seen.push(prompt)
        return { text: logged.reply }
      },
      1,
      true
    )
    expect(seen[0]).toEqual(promptOf(log, logged))
    expect(first!.asLogged).toBe(true)
    expect(renderAuditReplays([first!], { model: 'mock' })).toContain('with the logged prompt')
  })
})
