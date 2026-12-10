import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { characterById, locationById, type Pack } from '@engine/pack'
import { firstName } from '@engine/core'
import type { FlagRecord } from '@engine/review'
import { findSessions, readSession, type SessionLog } from '@platform/logs'
import { loadPack } from '@platform/packs'
import type { MetricInput } from './metrics'
import { loadScenarios, sceneIdOf, scenesOf, type Scenario } from '../bench/scenario'

const ROOT = resolve(__dirname, '../..')

/** A session's pack folder: `--pack` (an id in packs/ or a folder), else the bundled pack the session names. */
export const packDirFor = (log: SessionLog, given?: string): string =>
  given ? (existsSync(join(given, 'pack.json')) ? resolve(given) : join(ROOT, 'packs', given)) : join(ROOT, 'packs', log.session.pack.id)

/** A session's pack: `--pack` (an id in packs/ or a folder), else the bundled pack the session names. */
export function packFor(log: SessionLog, given?: string): Pack {
  const dir = packDirFor(log, given)
  if (!existsSync(join(dir, 'pack.json'))) throw new Error(`No pack "${log.session.pack.id}" in packs/. Pass --pack <folder>.`)
  return loadPack(dir)
}

/** Every session under the paths given, read. */
export function sessionsAt(paths: string[]): SessionLog[] {
  const dirs = [...new Set(paths.flatMap((p) => findSessions(resolve(p))))]
  if (dirs.length === 0) throw new Error(`No log sessions found in ${paths.join(', ')}`)
  return dirs.map(readSession)
}

/**
 * Flags on a session's turns can be made in a later session (after loading a save), so they are looked for in every
 * session beside it too.
 */
export function flagsFor(log: SessionLog, siblings?: SessionLog[]): FlagRecord[] {
  const others =
    siblings ??
    findSessions(dirname(log.dir), 1)
      .filter((d) => d !== log.dir)
      .map(readSession)
  return [...log.flags, ...others.flatMap((s) => s.flags)].filter((f) => f.turnSession === log.session.id)
}

export function metricInput(log: SessionLog, siblings?: SessionLog[]): MetricInput {
  return {
    session: log.session.id,
    turns: log.turns,
    calls: [...log.calls.values()],
    flags: flagsFor(log, siblings),
    scores: log.scores,
    errors: log.errors,
    said: log.bookkeeping.map((b) => ({ turnId: b.turnId, said: b.records.said })),
    checks: log.bookkeeping.map((b) => ({ turnId: b.turnId, checks: b.records.checks }))
  }
}

/** Where a scene happened: from its start record, or the bench scenario's location. */
export function sceneLocation(log: SessionLog, sceneId: string): string | undefined {
  const start = log.scenes.find((s) => s.type === 'start' && s.sceneId === sceneId)
  return start?.type === 'start' ? start.location : log.session.bench?.location
}

/**
 * A scene's setup, for a replay (Milestone 6.5): the premise and a place held still, from the scene's start record,
 * logged since Milestone 6.5. A bench play logged before that falls back to its scenario's setup for that scene in the
 * pack as it is now (`"start"`: the pack's opening setup); a play session logged before that has none.
 */
export function sceneSetup(log: SessionLog, sceneId: string, given?: string): Scenario['setup'] {
  const start = log.scenes.find((s) => s.type === 'start' && s.sceneId === sceneId)
  if (start?.type === 'start' && start.setup) return start.setup
  const bench = log.session.bench
  if (!bench) return undefined
  const scenario = loadScenarios(join(packDirFor(log, given), 'bench')).find((s) => s.id === bench.scenario)
  return scenario && scenesOf(scenario).find((s) => sceneIdOf(scenario, s.n) === sceneId)?.setup
}

/** A display name for an id: a character's first name, a walk-on's name, or the id. */
export function namer(content: Pack, location?: string): (id: string) => string {
  return (id) => {
    if (id === 'player') return content.player.name
    const c = characterById(content, id)
    if (c) return firstName(c.name)
    const walkOn = (location ? [locationById(content, location)] : content.locations)
      .flatMap((l) => l?.walkOns ?? [])
      .find((w) => w.id === id)
    return walkOn?.name ?? walkOn?.label ?? id
  }
}
