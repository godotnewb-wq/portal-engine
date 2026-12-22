// Tools for play logs and bench runs (milestone 2, A4). Every command takes a session folder, or a folder of them (a
// pack's logs folder, a bench run, bench-output/), and joins the session's files by id.
//
//   npm run logs -- transcript <session> [--out file.md]       readable transcript, flags and AI scores inline
//   npm run logs -- flags <paths…> [--rating bad] [--reason voice] [--speaker vex] [--ai]
//   npm run logs -- stats <paths…>                              the B2 metrics, per session and in total
//   npm run logs -- tokens <paths…>                             tokens and cache hits by role (task 8b), input bytes by role
//   npm run logs -- scene-ends <paths…>                         the scene-end measures, "Settling…" included (Milestone 6 task 11),
//                                                               the knowledge audit's and the turns' knowledge (Milestone 6.6 task 8)
//   npm run logs -- blind <session> [--count 10] [--seed 1] [--key key.md]
//   npm run logs -- to-scenario <session> --turn N [--out file.json]
//   npm run logs -- show <session> --turn N                     one turn in full, prompts and raw replies
//   npm run logs -- rewrite <paths…> [--turn N | --sample N [--seed S]] [--samples 3] [--as-logged | --replan] [--facts-for f.json] [--label x] [--out file.md] [--config …]
//                                                               a logged scene turn's writer again, on the current
//                                                               prompts and the logged plan; without --turn, every
//                                                               flagged scene turn under the paths; --sample N takes N
//                                                               scene turns spread across the sessions, flagged or not;
//                                                               --as-logged sends the logged prompt; --replan validates
//                                                               the logged director reply again with the current code;
//                                                               --facts-for: what each fact is for, for older logs
//   npm run logs -- remember <paths…> [--samples 3] [--as-logged] [--label x] [--out file.md]
//                                                               each ended scene's witness memory calls again, on the
//                                                               current prompt (Milestone 6.5 revision 3C)
//   npm run logs -- audit-coverage <paths…> [--out file.md]   recorded replies only, no model calls
//   npm run logs -- audit <paths…> [--samples 3] [--as-logged] [--label x] [--out file.md]
//                                                               each ended scene's knowledge audit again, applied to the
//                                                               pool as play left it, nothing kept (Milestone 6.6 task 8)
//   npm run logs -- bookkeep <paths…> [--turn N [--chain] | --sample N [--seed S]] [--samples 2] [--label x] [--out file.md]
//                                                               a logged scene turn's bookkeeper again, on the current
//                                                               prompt and checks (Milestone 6.5 task 6)
//   npm run logs -- material <paths…> [--turn N] [--label x] [--out file.md]   what the current code brings into logged turns (task 7)
//   npm run logs -- score <paths…> [--config bench.config.json] AI-score turns not yet scored by this scorer version
//   npm run logs -- flag <session> --turn N [--beat n] --rating bad [--reason voice,generic] [--note "…"]
//                                                               flag a beat or turn of a bench run (play is flagged in the app)
//
// Output goes to stdout unless --out names a file. --pack <id or folder> when a session's pack isn't in packs/.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isConfigured } from '@llm'
import { FlagSchema, RATINGS, type Rating } from '@engine/review'
import { LogSession, promptOf } from '@platform/logs'
import { bookkeeperLlm, scorerLlm, summaryLlm, turnLlm } from '@platform/roles'
import { benchSettings, modelsOf } from '../bench/config'
import { promptSizes, renderTokenRows, tokenRows } from '../bench/records'
import { renderTurnKnowledge, turnKnowledgeStats } from '../bench/knowledge'
import { recordedCoverage, renderRecordedCoverage, renderAuditReplays, replayAudits, type AuditReplay } from './audit'
import { flagsFor, metricInput, namer, packFor, sessionsAt } from './load'
import { metrics, renderMetrics } from './metrics'
import { materialOf, renderMaterial } from './material'
import { renderBookkeeperReplays, replayBookkeeper, type BookkeeperReplay } from './bookkeep'
import { endedScenes, renderMemoryReplays, replayMemories, type MemoryReplay } from './remember'
import { blindTest, renderFlags } from './review'
import { toScenario } from './scenario'
import { scoreSession } from './score'
import { flaggedTurns, renderReplays, replayTurn, sampleTurns, type Replay } from './rewrite'
import { renderTurn } from './show'
import { renderTranscript } from './transcript'
import { renderSceneEnds, sceneEndStats } from '../bench/sceneEnds'

const ROOT = resolve(__dirname, '../..')
const [command, ...args] = process.argv.slice(2)
const VALUED = new Set([
  '--out',
  '--rating',
  '--reason',
  '--speaker',
  '--count',
  '--seed',
  '--key',
  '--turn',
  '--pack',
  '--config',
  '--beat',
  '--note',
  '--samples',
  '--label',
  '--sample'
])
const option = (name: string) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}
const flag = (name: string) => args.includes(name)
const paths = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1] ?? ''))

function emit(text: string): void {
  const out = option('--out')
  if (out) {
    writeFileSync(out, text)
    console.log(`Written to ${resolve(out)}`)
  } else process.stdout.write(`${text}\n`)
}

function one() {
  const logs = sessionsAt(paths)
  if (logs.length !== 1) throw new Error(`Give one session folder; ${paths.join(', ')} holds ${logs.length}.`)
  return logs[0]!
}
const turnNumber = () => {
  const n = Number(option('--turn'))
  if (!Number.isInteger(n) || n < 1) throw new Error('--turn needs a turn number (1 is the first turn of the session)')
  return n
}

async function main(): Promise<void> {
  switch (command) {
    case 'transcript': {
      const log = one()
      emit(renderTranscript(packFor(log, option('--pack')), log, flagsFor(log)))
      return
    }
    case 'flags': {
      const logs = sessionsAt(paths)
      const rating = option('--rating')
      if (rating && !RATINGS.includes(rating as Rating)) throw new Error(`--rating is one of ${RATINGS.join(', ')}`)
      const content = packFor(logs[0]!, option('--pack'))
      emit(
        renderFlags(
          content,
          logs.map((log) => ({
            log,
            flags: flagsFor(
              log,
              logs.filter((l) => l !== log)
            )
          })),
          {
            ...(rating && { rating: rating as Rating }),
            ...(option('--reason') && { reason: option('--reason') }),
            ...(option('--speaker') && { speaker: option('--speaker') }),
            ai: flag('--ai')
          }
        )
      )
      return
    }
    case 'stats': {
      const logs = sessionsAt(paths)
      const nameOf = namer(packFor(logs[0]!, option('--pack')))
      const inputs = logs.map((log) => metricInput(log))
      const parts = [`# Stats (${logs.length} session${logs.length === 1 ? '' : 's'})`, '']
      if (logs.length > 1) parts.push('## All sessions', '', renderMetrics(metrics(inputs), nameOf), '')
      logs.forEach((log, i) => parts.push(`## \`${log.session.id}\``, '', renderMetrics(metrics([inputs[i]!]), nameOf), ''))
      emit(parts.join('\n'))
      return
    }
    case 'tokens': {
      const logs = sessionsAt(paths)
      const calls = logs.flatMap((log) => [...log.calls.values()])
      const turns = logs.reduce((n, log) => n + log.turns.length, 0)
      const ends = logs.reduce((n, log) => n + log.scenes.filter((s) => s.type === 'end').length, 0)
      emit(
        [
          '# Tokens by role',
          '',
          `${logs.length} session${logs.length === 1 ? '' : 's'}, ${turns} turns, ${ends} scene ends.`,
          '',
          renderTokenRows(tokenRows(calls, turns, ends)),
          '',
          '## Input size by role',
          '',
          promptSizes(
            logs.flatMap((log) =>
              [...log.calls.values()].map((c) => ({ role: c.role, prompt: promptOf(log, c), ...(c.meta && { meta: c.meta }) }))
            )
          )
        ].join('\n')
      )
      return
    }
    case 'scene-ends': {
      // The scene-end measures from play (Milestone 6 task 11), "Settling…" included, which only play shows.
      const logs = sessionsAt(paths)
      const ends = logs.flatMap((log) =>
        log.scenes.flatMap((s) => {
          if (s.type !== 'end') return []
          const { type: _type, calls, ...rest } = s
          return [{ ...rest, calls: calls.flatMap((id) => log.calls.get(id) ?? []) }]
        })
      )
      const settling = logs.flatMap((log) =>
        log.scenes.flatMap((s) => (s.type === 'place' && s.event.type === 'settling' ? [s.event.ms] : []))
      )
      emit(
        [
          '# Scene ends',
          '',
          renderSceneEnds(sceneEndStats(ends, settling)),
          '',
          '## Knowledge in turns',
          '',
          renderTurnKnowledge(
            turnKnowledgeStats(
              logs.flatMap((log) => log.turns),
              logs.flatMap((log) => log.bookkeeping.map((b) => b.records))
            )
          )
        ].join('\n')
      )
      return
    }
    case 'blind': {
      const log = one()
      const { test, key } = blindTest(packFor(log, option('--pack')), log, Number(option('--count') ?? 10), Number(option('--seed') ?? 1))
      // The key never goes where the test does.
      const keyPath = resolve(option('--key') ?? `blind-key-${log.session.id}.md`)
      writeFileSync(keyPath, key)
      emit(test)
      console.error(`Answer key: ${keyPath}`)
      return
    }
    case 'to-scenario': {
      const log = one()
      emit(JSON.stringify(toScenario(log, turnNumber(), flagsFor(log), option('--pack')), null, 2))
      if (option('--out')) console.log(`Replay it with: npm run bench -- --pack ${log.session.pack.id} --scenario ${option('--out')}`)
      return
    }
    case 'show': {
      const log = one()
      emit(renderTurn(packFor(log, option('--pack')), log, turnNumber()))
      return
    }
    case 'rewrite': {
      const logs = sessionsAt(paths)
      if (option('--turn') && logs.length !== 1)
        throw new Error(`--turn needs one session folder; ${paths.join(', ')} holds ${logs.length}.`)
      const samples = Number(option('--samples') ?? 3)
      if (!Number.isInteger(samples) || samples < 1 || samples > 10) throw new Error('--samples is a number from 1 to 10')
      const settings = benchSettings(option('--config') ?? join(ROOT, 'bench.config.json'), process.env)
      if (!isConfigured(settings.writer))
        throw new Error('No writer model. Set "writer" in bench.config.json, or BENCH_WRITER_MODEL with BENCH_BASE_URL.')
      const write = turnLlm(settings).write
      const content = packFor(logs[0]!, option('--pack'))
      const replays: Replay[] = []
      const forFile = option('--facts-for')
      const wording = forFile ? { factsFor: JSON.parse(readFileSync(resolve(forFile), 'utf8')) as Record<string, string> } : {}
      const sampled = option('--sample') ? Number(option('--sample')) : undefined
      if (sampled !== undefined && (!Number.isInteger(sampled) || sampled < 1)) throw new Error('--sample is a number of turns, 1 or more')
      const picks = sampled
        ? sampleTurns(logs, sampled, Number(option('--seed') ?? 1))
        : logs.flatMap((log) => (option('--turn') ? [turnNumber()] : flaggedTurns(log, flagsFor(log))).map((turn) => ({ log, turn })))
      for (const { log, turn: n } of picks) {
        console.error(`▸ ${log.session.id} turn ${n}: ${samples} sample${samples === 1 ? '' : 's'}`)
        replays.push(await replayTurn(content, log, n, write, samples, flagsFor(log), flag('--as-logged'), flag('--replan'), wording))
      }
      if (replays.length === 0) throw new Error('No turns to replay. Name one with --turn N, or take some with --sample N.')
      const label = option('--label')
      const text = renderReplays(content, replays, { ...(label && { label }), model: modelsOf(settings).writer ?? settings.writer.model })
      if (option('--out')) emit(text)
      else {
        // Written beside the bench's runs by default, since a replay is read later and compared with the next.
        const dir = join(ROOT, 'bench-output')
        mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const file = join(dir, `rewrite-${stamp}${label ? `-${label.replace(/[^\w-]+/g, '-')}` : ''}.md`)
        writeFileSync(file, text)
        console.log(`Written to ${file}`)
      }
      return
    }
    case 'bookkeep': {
      // The bookkeeper replay (Milestone 6.5 task 6): a logged turn's bookkeeper again, on the current prompt and checks.
      const logs = sessionsAt(paths)
      if (option('--turn') && logs.length !== 1)
        throw new Error(`--turn needs one session folder; ${paths.join(', ')} holds ${logs.length}.`)
      const samples = Number(option('--samples') ?? 2)
      if (!Number.isInteger(samples) || samples < 1 || samples > 10) throw new Error('--samples is a number from 1 to 10')
      const settings = benchSettings(option('--config') ?? join(ROOT, 'bench.config.json'), process.env)
      if (!isConfigured(settings.bookkeeper) && !isConfigured(settings.summary) && !isConfigured(settings.writer))
        throw new Error('No model for the bookkeeper. Set "bookkeeper" (or "summary", or "writer") in bench.config.json.')
      const call = bookkeeperLlm(settings)
      const content = packFor(logs[0]!, option('--pack'))
      const sampled = option('--sample') ? Number(option('--sample')) : undefined
      if (sampled !== undefined && (!Number.isInteger(sampled) || sampled < 1)) throw new Error('--sample is a number of turns, 1 or more')
      const picks = sampled
        ? sampleTurns(logs, sampled, Number(option('--seed') ?? 1))
        : option('--turn')
          ? [{ log: logs[0]!, turn: turnNumber() }]
          : []
      if (picks.length === 0) throw new Error('No turns to replay. Name one with --turn N, or take some with --sample N.')
      const replays: BookkeeperReplay[] = []
      if (flag('--chain')) {
        // --chain (task 6): turns 1 to N in order, each turn's scene rebuilt from the first sample's records of the turns
        // before it rather than the logged ones, so terms made in an earlier turn are on the table in a later one.
        if (!option('--turn') || logs.length !== 1) throw new Error('--chain needs one session folder and --turn N')
        let log = logs[0]!
        for (let n = 1; n <= turnNumber(); n++) {
          console.error(`▸ ${log.session.id} turn ${n} (chained): ${samples} sample${samples === 1 ? '' : 's'}`)
          const replay = await replayBookkeeper(content, log, n, call, samples)
          replays.push(replay)
          const first = replay.samples[0]?.records
          const turnId = log.turns[n - 1]?.turnId
          if (first && turnId)
            log = {
              ...log,
              bookkeeping: [...log.bookkeeping.filter((b) => b.turnId !== turnId), { turnId, at: '', records: first, calls: [] }]
            }
        }
      } else
        for (const { log, turn: n } of picks) {
          console.error(`▸ ${log.session.id} turn ${n}: ${samples} sample${samples === 1 ? '' : 's'}`)
          replays.push(await replayBookkeeper(content, log, n, call, samples))
        }
      const label = option('--label')
      const text = renderBookkeeperReplays(content, replays, {
        ...(label && { label }),
        model: modelsOf(settings).bookkeeper ?? settings.bookkeeper.model
      })
      if (option('--out')) emit(text)
      else {
        const dir = join(ROOT, 'bench-output')
        mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const file = join(dir, `bookkeep-${stamp}${label ? `-${label.replace(/[^\w-]+/g, '-')}` : ''}.md`)
        writeFileSync(file, text)
        console.log(`Written to ${file}`)
      }
      return
    }
    case 'remember': {
      // The memory replay (Milestone 6.5 revision 3C): each ended scene's memory calls again, on the scene as it ended.
      const logs = sessionsAt(paths)
      const samples = Number(option('--samples') ?? 3)
      if (!Number.isInteger(samples) || samples < 1 || samples > 10) throw new Error('--samples is a number from 1 to 10')
      const settings = benchSettings(option('--config') ?? join(ROOT, 'bench.config.json'), process.env)
      if (!isConfigured(settings.summary) && !isConfigured(settings.writer))
        throw new Error('No model for the memory calls. Set "summary" (or "writer") in bench.config.json.')
      const call = summaryLlm(settings)
      const content = packFor(logs[0]!, option('--pack'))
      const replays: MemoryReplay[] = []
      for (const log of logs)
        for (const sceneId of endedScenes(log)) {
          console.error(`▸ ${log.session.id} ${sceneId}: ${samples} sample${samples === 1 ? '' : 's'} a witness`)
          replays.push(...(await replayMemories(content, log, sceneId, call, samples, flag('--as-logged'))))
        }
      if (replays.length === 0) throw new Error('No ended scenes with memory calls under those paths.')
      const label = option('--label')
      const text = renderMemoryReplays(content, replays, {
        ...(label && { label }),
        model: modelsOf(settings).summary ?? settings.summary.model
      })
      if (option('--out')) emit(text)
      else {
        const dir = join(ROOT, 'bench-output')
        mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const file = join(dir, `remember-${stamp}${label ? `-${label.replace(/[^\w-]+/g, '-')}` : ''}.md`)
        writeFileSync(file, text)
        console.log(`Written to ${file}`)
      }
      return
    }
    case 'audit-coverage': {
      const rows = sessionsAt(paths).flatMap((log) => recordedCoverage(packFor(log, option('--pack')), log))
      if (!rows.length) throw new Error('No ended scenes under those paths.')
      emit(renderRecordedCoverage(rows))
      return
    }
    case 'audit': {
      // The audit replay (Milestone 6.6 task 8): each ended scene's knowledge audit again, on the scene as it ended.
      const logs = sessionsAt(paths)
      const samples = Number(option('--samples') ?? 3)
      if (!Number.isInteger(samples) || samples < 1 || samples > 10) throw new Error('--samples is a number from 1 to 10')
      const settings = benchSettings(option('--config') ?? join(ROOT, 'bench.config.json'), process.env)
      if (!isConfigured(settings.summary) && !isConfigured(settings.writer))
        throw new Error('No model for the audit. Set "summary" (or "writer") in bench.config.json.')
      const call = summaryLlm(settings)
      const content = packFor(logs[0]!, option('--pack'))
      const replays: AuditReplay[] = []
      for (const log of logs) {
        console.error(`▸ ${log.session.id}: ${samples} sample${samples === 1 ? '' : 's'} a scene`)
        replays.push(...(await replayAudits(content, log, call, samples, flag('--as-logged'))))
      }
      if (replays.length === 0) throw new Error('No ended scenes under those paths.')
      const label = option('--label')
      const text = renderAuditReplays(replays, {
        ...(label && { label }),
        model: modelsOf(settings).summary ?? settings.summary.model
      })
      if (option('--out')) emit(text)
      else {
        const dir = join(ROOT, 'bench-output')
        mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const file = join(dir, `audit-${stamp}${label ? `-${label.replace(/[^\w-]+/g, '-')}` : ''}.md`)
        writeFileSync(file, text)
        console.log(`Written to ${file}`)
      }
      return
    }
    case 'material': {
      // The material trace (Milestone 6.5 task 7): what the current code brings into logged scene turns, no model call.
      const logs = sessionsAt(paths)
      const content = packFor(logs[0]!, option('--pack'))
      const turns = logs.flatMap((log) =>
        (option('--turn') ? [turnNumber()] : log.turns.map((_, i) => i + 1)).flatMap((n) => materialOf(content, log, n) ?? [])
      )
      const label = option('--label')
      const text = renderMaterial(content, turns, label)
      if (option('--out')) emit(text)
      else {
        const dir = join(ROOT, 'bench-output')
        mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const file = join(dir, `material-${stamp}${label ? `-${label.replace(/[^\w-]+/g, '-')}` : ''}.md`)
        writeFileSync(file, text)
        console.log(`Written to ${file}`)
      }
      console.log(text.split('\n')[2])
      return
    }
    case 'score': {
      const logs = sessionsAt(paths)
      const settings = benchSettings(option('--config') ?? join(ROOT, 'bench.config.json'), process.env)
      if (!isConfigured(settings.scorer) && !isConfigured(settings.summary) && !isConfigured(settings.writer)) {
        throw new Error(
          'No model for the scorer. Set "scorer" (or "summary", or "writer") in bench.config.json, or BENCH_SCORER_MODEL with BENCH_BASE_URL.'
        )
      }
      const scorer = scorerLlm(settings)
      for (const log of logs) {
        console.log(`▸ ${log.session.id}`)
        const r = await scoreSession(packFor(log, option('--pack')), log.dir, scorer, { log: (l) => console.log(l) })
        console.log(`  scored ${r.scored}, already scored ${r.skipped}, failed ${r.failed}`)
      }
      return
    }
    case 'flag': {
      const log = one()
      const turn = log.turns[turnNumber() - 1]
      if (!turn) throw new Error(`No turn ${option('--turn')} in ${log.session.id}`)
      const beatN = option('--beat') ? Number(option('--beat')) : undefined
      const beat = beatN !== undefined ? turn.beats.find((b) => b.index === beatN) : undefined
      if (beatN !== undefined && !beat) throw new Error(`Turn ${turn.turn} has ${turn.beats.length} beats.`)
      const given = flag('--clear')
        ? null
        : FlagSchema.parse({
            rating: option('--rating'),
            reasons: (option('--reason') ?? '')
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean),
            note: option('--note') ?? ''
          })
      LogSession.resume(log.dir).flag({
        session: log.session.id,
        turnSession: log.session.id,
        turnId: turn.turnId,
        ...(beat && { beat: beat.index, text: beat.beat.text, ...(beat.beat.kind === 'dialogue' && { speaker: beat.beat.speaker }) }),
        flag: given,
        at: new Date().toISOString()
      })
      console.log(
        `${given ? `Flagged ${given.rating}` : 'Cleared'}: ${log.session.id} turn ${turn.turn}${beat ? ` beat ${beat.index}` : ''}`
      )
      return
    }
    default:
      throw new Error(
        `Unknown command "${command ?? ''}". Commands: transcript, flags, stats, blind, to-scenario, show, rewrite, score, flag. See tools/logs/README.md.`
      )
  }
}

main().catch((error) => {
  console.error((error as Error).message)
  process.exitCode = 1
})
