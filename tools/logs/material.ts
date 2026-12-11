import type { Pack } from '@engine/pack'
import { buildBriefs, gatherScene, movedOn, turnLore, turnPlanOf, type BriefDetail, type SecretOption } from '@engine/scene'
import { nameFrom, type GameState } from '@engine/state'
import type { SessionLog } from '@platform/logs'
import { scenarioContent, scenarioState } from '../bench/scenario'
import { namer } from './load'
import { toScenario } from './scenario'

/**
 * Material trace (Milestone 6.5 task 7): what the current code would bring into a logged scene turn, rebuilt from the
 * log with no model call: each present person's optional brief details with their rank and trigger, and the secrets
 * something just said touched. The measures count the stray matches task 7 is about: a detail ranked an answer only
 * because someone else was named, a last-turn match after the player moved on, and a secret touched only by the last
 * turn's lines after the player moved on.
 */
export interface MaterialTurn {
  session: string
  turn: number
  input: string
  /** The player's words have moved on from the last turn (`movedOn`). */
  movedOn: boolean
  details: BriefDetail[]
  secrets: Record<string, SecretOption[]>
}

export interface MaterialMeasures {
  turns: number
  details: number
  answers: number
  /** Ranked an answer only by a name, for a person other than the one named. */
  otherNamed: number
  /** Last-turn matches on turns where the player moved on. */
  staleLastTurn: number
  /** Secret options on turns where the player moved on, touched by nothing the player said. */
  staleSecrets: number
}

export function materialOf(content: Pack, log: SessionLog, n: number): MaterialTurn | undefined {
  const turn = log.turns[n - 1]
  if (!turn || !turnPlanOf(turn.director.plan)) return undefined
  const scenario = toScenario(log, n, log.flags)
  const played = scenarioContent(content, scenario)
  const before: GameState = nameFrom(played, scenarioState(played, scenario), [turn.input])
  const lore = turnLore(played, before, turn.input)
  const briefs = buildBriefs(played, before, turn.input, lore)
  const gathered = gatherScene(played, before, turn.input, lore, briefs)
  return {
    session: log.session.id,
    turn: n,
    input: turn.input,
    movedOn: movedOn(played, before, turn.input),
    details: briefs.details,
    secrets: Object.fromEntries(Object.entries(gathered.options).flatMap(([id, o]) => (o.secrets.length > 0 ? [[id, o.secrets]] : [])))
  }
}

export function measure(content: Pack, turns: MaterialTurn[]): MaterialMeasures {
  const nameOf = namer(content)
  let otherNamed = 0
  let staleLastTurn = 0
  let staleSecrets = 0
  for (const t of turns) {
    for (const d of t.details) {
      const parts = d.trigger.split('; ')
      if (
        d.rank === 'answer' &&
        parts.every((p) => p.startsWith('named: ')) &&
        !parts.some((p) => p.slice(7) === nameOf(d.owner).split(' ')[0])
      )
        otherNamed++
      if (t.movedOn && d.trigger.startsWith('last turn')) staleLastTurn++
    }
    if (t.movedOn)
      for (const options of Object.values(t.secrets))
        for (const o of options) if (o.how !== 'follow-up' && !t.input.toLowerCase().includes(o.by.toLowerCase())) staleSecrets++
  }
  return {
    turns: turns.length,
    details: turns.reduce((n, t) => n + t.details.length, 0),
    answers: turns.reduce((n, t) => n + t.details.filter((d) => d.rank === 'answer').length, 0),
    otherNamed,
    staleLastTurn,
    staleSecrets
  }
}

export function renderMaterial(content: Pack, turns: MaterialTurn[], label?: string): string {
  const nameOf = namer(content)
  const m = measure(content, turns)
  const out = [
    `# Material trace${label ? `: ${label}` : ''}`,
    '',
    `${m.turns} turns. Details ${m.details}, of them answers ${m.answers}. Answers only because someone else was named: ${m.otherNamed}. Last-turn matches after the player moved on: ${m.staleLastTurn}. Secrets touched only by the last turn after the player moved on: ${m.staleSecrets}.`,
    ''
  ]
  for (const t of turns) {
    out.push(`## ${t.session}, turn ${t.turn}${t.movedOn ? ' (moved on)' : ''}`, '', `> ${t.input}`, '')
    for (const d of t.details) out.push(`- ${nameOf(d.owner)} · ${d.rank} · ${d.trigger} · ${d.text.slice(0, 90)}`)
    for (const [holder, options] of Object.entries(t.secrets))
      for (const o of options) out.push(`- secret ${o.id} (${nameOf(holder)}): ${o.how}, by "${o.by}"`)
    out.push('')
  }
  return out.join('\n')
}
