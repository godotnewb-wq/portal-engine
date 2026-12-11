import type { Pack } from '@engine/pack'
import { buildBookkeeperPrompt, checkBookkeeping, parseBookkeeping, turnPlanOf } from '@engine/scene'
import { nameFrom, type Bookkeeping } from '@engine/state'
import { replyText, type LlmReply, type Prompt } from '@engine/core'
import type { SessionLog } from '@platform/logs'
import { scenarioContent, scenarioState } from '../bench/scenario'
import { namer } from './load'
import { toScenario } from './scenario'

/**
 * Bookkeeper replay (Milestone 6.5 task 6, decided 2026-12-09, user): a logged scene turn's bookkeeper again, on the
 * current prompt and checks, over the turn as it was written (the logged plan, input and beats). A change to what the
 * bookkeeper is told or what the game keeps of its reply is read on turns from play or the bench, a few calls each,
 * instead of a scored run: what it recorded as said and by whom, what it found conflicting, and what changed.
 */

/** The bookkeeper's call, through its own profile. */
export type Bookkeep = (prompt: Prompt) => Promise<LlmReply>

export interface BookkeeperSample {
  records?: Bookkeeping
  ms: number
  error?: string
}

export interface BookkeeperReplay {
  session: string
  turn: number
  input: string
  /** Why the turn wasn't replayed, when it wasn't. */
  skipped?: string
  beats: string[]
  /** The records the turn kept in play, if its bookkeeper ran. */
  logged?: Bookkeeping
  /** What the details were checked against, by id. */
  known: Map<string, string>
  samples: BookkeeperSample[]
}

export async function replayBookkeeper(
  content: Pack,
  log: SessionLog,
  n: number,
  call: Bookkeep,
  samples: number
): Promise<BookkeeperReplay> {
  const turn = log.turns[n - 1]
  if (!turn) throw new Error(`${log.session.id} has ${log.turns.length} turns; there is no turn ${n}.`)
  const nameOf = namer(content)
  const base: BookkeeperReplay = {
    session: log.session.id,
    turn: n,
    input: turn.input,
    beats: turn.beats.map((b) => (b.beat.kind === 'dialogue' ? `${nameOf(b.beat.speaker)}: "${b.beat.text}"` : `*${b.beat.text}*`)),
    known: new Map(),
    samples: []
  }
  const plan = turnPlanOf(turn.director.plan)
  if (!plan)
    return { ...base, skipped: `played on the ${turn.director.pipeline ?? 'situation'} pipeline; only scene turns can be replayed` }
  const scenario = toScenario(log, n, log.flags)
  const played = scenarioContent(content, scenario)
  const before = nameFrom(played, scenarioState(played, scenario), [turn.input])
  const written = { input: turn.input, beats: turn.beats.map((b) => b.beat), plan }
  const prompt = buildBookkeeperPrompt(played, before, written)
  const logged = log.bookkeeping.filter((b) => b.turnId === turn.turnId).at(-1)?.records
  const known = new Map((before.scene?.terms ?? []).map((t) => [t.id, t.what]))
  const one = async (): Promise<BookkeeperSample> => {
    const started = Date.now()
    try {
      const raw = parseBookkeeping(replyText(await call(prompt)))
      if (!raw) return { ms: Date.now() - started, error: 'the reply was not a JSON object' }
      return { records: checkBookkeeping(played, before, written, raw), ms: Date.now() - started }
    } catch (error) {
      return { ms: Date.now() - started, error: (error as Error).message }
    }
  }
  return { ...base, ...(logged && { logged }), known, samples: await Promise.all(Array.from({ length: samples }, one)) }
}

/** The replays as a report: each turn's lines, the records as played, then each sample's facts said, terms and change. */
export function renderBookkeeperReplays(content: Pack, replays: BookkeeperReplay[], header: { label?: string; model: string }): string {
  const named = namer(content)
  const nameOf = (id: string) => (id === 'narration' ? 'narration' : id === 'player' ? 'the player' : named(id))
  const out = [
    `# Bookkeeper replay${header.label ? `: ${header.label}` : ''}`,
    '',
    `Bookkeeper: ${header.model}. Each sample is the bookkeeper's records for the turn as written, checked by the current code.`,
    ''
  ]
  const records = (r: Bookkeeping, known: Map<string, string>): string[] => {
    const lines: string[] = []
    for (const t of r.terms ?? [])
      lines.push(
        `- Term ${t.kind} [${t.term ?? '?'}] by ${nameOf(t.by)}: ${t.what}${t.answers ? ` (answers [${t.answers}] ${known.get(t.answers) ?? 'made this turn'})` : ''}`
      )
    for (const f of r.said) lines.push(`- Fact said: [${f.fact}] by ${nameOf(f.by)}${f.unowned ? ' (not theirs to know)' : ''}`)
    lines.push(`- Changed: ${r.changed?.trim() ? r.changed : '(nothing)'}`)
    for (const c of r.checks) lines.push(`- Check [${c.id}]: ${c.shown ?? 'unclear'}${c.honored === false ? ', **not honored**' : ''}`)
    for (const x of r.refused ?? []) lines.push(`- Refused: ${x}`)
    return lines
  }
  for (const r of replays) {
    out.push(`## ${r.session}, turn ${r.turn}`, '', `> ${r.input}`, '')
    if (r.skipped) {
      out.push(`Not replayed: ${r.skipped}.`, '')
      continue
    }
    r.beats.forEach((b, i) => out.push(`${i + 1}. ${b}`))
    out.push('', '### As played', '', ...(r.logged ? records(r.logged, r.known) : ['(no bookkeeper records)']), '')
    r.samples.forEach((s, k) => {
      out.push(`### Sample ${k + 1} (${(s.ms / 1000).toFixed(1)} s)`, '')
      out.push(...(s.error || !s.records ? [`The call failed: ${s.error ?? 'no records'}`] : records(s.records, r.known)), '')
    })
  }
  return out.join('\n')
}
