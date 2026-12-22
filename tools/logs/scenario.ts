import { BookkeepingSchema, type Turn } from '@engine/state'
import { TimeOfDaySchema } from '@engine/time'
import { currentFlags } from '@engine/review'
import { asLogged, liveRecords, SHOWN_WHEN_CUT, turnPlanOf } from '@engine/scene'
import type { SessionLog, TurnRecord } from '@platform/logs'
import { StartSchema, type Scenario } from '../bench/scenario'
import { sceneLocation, sceneSetup } from './load'

/**
 * A logged turn as the state keeps it, for a scenario's history, with the bookkeeper's last records for it, if any. A
 * turn the player cut in on (Milestone 5 task 8c) comes as it was shown, without the checks its cut made void.
 */
const asTurn = (t: TurnRecord, log?: SessionLog): Turn => {
  const records = withRecords(t, log)
  const plan = turnPlanOf(t.director.plan)
  const stands = (id: string) =>
    (records.records?.checks ?? []).some((c) => c.id === id && (SHOWN_WHEN_CUT as readonly string[]).includes(c.shown ?? ''))
  return {
    id: t.turnId,
    player: t.input,
    ...(t.world && { time: { word: plan?.time?.word ?? '', minutes: t.world.minutes } }),
    beats: t.beats.map((b) => b.beat),
    checks: t.checks
      .filter((c) => !t.interrupted || stands(c.id))
      .map((c) => ({
        id: c.id,
        who: c.who,
        skill: c.skill,
        difficulty: c.difficulty,
        stakes: c.stakes,
        natural: c.natural,
        total: c.total,
        dc: c.dc,
        degree: c.degree,
        line: c.line
      })),
    speakers: asLogged(t.director.plan).speakers.map((s) => s.id),
    // The codex entries its conversation brought up, as play kept them (`Turn.topics`): the scene-end calls list them.
    ...(t.lore?.triggered?.length && { topics: t.lore.triggered.map((e) => e.id) }),
    // What was live, as play kept it: without it, a secret live last turn read as fresh in a replay (2026-12-07).
    ...(plan && { live: liveRecords(plan) }),
    // The rumors the director settled, as play kept them (Milestone 6.6 tasks 5 and 8): the audit and the close read them.
    ...((settled) => (settled.length > 0 ? { settled } : {}))(
      (plan?.settle ?? []).filter((x) => !t.interrupted || (x.check !== undefined && stands(x.check)))
    ),
    ...records,
    ...(t.interrupted && { interrupted: t.interrupted })
  }
}

/** The scene's opening as logged (Milestone 5 task 8), so a replayed turn reads it as it was played. */
const openingOf = (log: SessionLog, sceneId: string): Pick<Scenario, 'opening'> => {
  const record = log.scenes.find((s) => s.type === 'opening' && s.sceneId === sceneId)
  return record?.type === 'opening' && record.beats.length > 0 ? { opening: record.beats } : {}
}

const withRecords = (t: TurnRecord, log?: SessionLog): Pick<Turn, 'records'> => {
  const record = log?.bookkeeping.filter((b) => b.turnId === t.turnId).at(-1)
  return record ? { records: BookkeepingSchema.parse(record.records) } : {}
}

/**
 * Meters toward the player, moods and comfort of the cast as a turn logged them (before or after it), for a scenario.
 */
function castState(present: TurnRecord['cast']['before']): Pick<Scenario, 'meters' | 'moods' | 'comfort'> {
  return {
    meters: Object.fromEntries(present.flatMap((c) => (c.meters ? [[c.id, c.meters]] : []))),
    // A turn logged before milestone 4b has only the mood's words, which a scenario can't take; the card's default stands in.
    moods: Object.fromEntries(
      present.flatMap((c) =>
        c.feeling
          ? [
              [
                c.id,
                {
                  shade: c.feeling.shade,
                  family: c.feeling.family,
                  intensity: c.feeling.intensity,
                  ...(c.feeling.text && { text: c.feeling.text }),
                  ...(c.feeling.reason && { reason: c.feeling.reason })
                }
              ]
            ]
          : []
      )
    ),
    comfort: Object.fromEntries(present.map((c) => [c.id, c.comfort]))
  }
}

/**
 * A logged turn as a bench scenario (milestone 2, A4): the scene as it stood (cast, moods, comfort, meters toward
 * the player, the turns before it and the dice), and the player's input, so a bad turn from play can be replayed
 * against changed prompts. `watchFor` is filled from the turn's flags and notes. Not carried over: memories from
 * earlier scenes and relations between characters, which the logs don't hold; the scenario uses the pack's.
 */
export function toScenario(log: SessionLog, n: number, flags = log.flags, pack?: string): Scenario {
  const turn = log.turns[n - 1]
  if (!turn) throw new Error(`${log.session.id} has ${log.turns.length} turns; there is no turn ${n}.`)
  const location = sceneLocation(log, turn.sceneId)
  if (!location) throw new Error(`Turn ${n}'s scene has no recorded location.`)
  const setup = sceneSetup(log, turn.sceneId, pack)
  const before = log.turns.filter((t) => t.sceneId === turn.sceneId && t.turn < turn.turn)
  // scenarioState advances through history, so start at the first turn of this scene.
  const clock = TimeOfDaySchema.safeParse((before[0] ?? turn).world?.clock.before.slice(-5))
  const present = turn.cast.before.filter((c) => !c.departed)
  const notes = [...currentFlags(flags.filter((f) => f.turnSession === log.session.id && f.turnId === turn.turnId)).values()].map(
    (f) =>
      `${f.beat !== undefined ? `Beat ${f.beat}` : 'The turn'} was flagged ${f.flag.rating}${f.flag.reasons.length ? ` (${f.flag.reasons.join(', ')})` : ''}${f.flag.note ? `: ${f.flag.note}` : ''}.`
  )
  return {
    id: `${log.session.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-t${n}`.replace(/^-+|-+$/g, ''),
    title: `From play: ${log.session.id}, turn ${n}`,
    watchFor: [`Replays turn ${n} of ${log.session.id}: "${turn.input}".`, ...notes].join(' '),
    location,
    cast: present.map((c) => c.id),
    // The scene's premise and a place held still, so the replay's prompts carry "The situation" as play's did.
    ...(setup && { setup }),
    // The logged turn's cast as it was: the schedules don't add or take anyone (Milestone 6 task 11).
    scheduled: false,
    inRoom: [],
    // The dice as they stood, so the turn's checks roll as they did in play (if the plan asks for the same ones).
    seed: turn.dice.before,
    ...(clock.success && { time: clock.data }),
    ...castState(present),
    history: before.map((t) => asTurn(t, log)),
    ...openingOf(log, turn.sceneId),
    turns: [turn.input],
    summaries: false,
    start: StartSchema.parse({}),
    later: [],
    reloadAfter: [],
    interrupts: [],
    sets: [],
    expectedTies: [],
    answerTies: 'yes'
  }
}

/**
 * A logged scene as it stood when it ended (Milestone 6.5 revision 3C), for replaying its witness calls: every turn in
 * the history, the cast's meters, moods and comfort after the last turn, and the opening. The schedules and the dice
 * are as at the last turn; nothing is left to play.
 */
export function toSceneEnd(log: SessionLog, sceneId: string, pack?: string): Scenario {
  // Bench turn numbers restart each scene. toScenario expects a one-based position in the whole session.
  const index = log.turns.findLastIndex((t) => t.sceneId === sceneId)
  const last = log.turns[index]
  if (!last) throw new Error(`${log.session.id} has no turns in scene ${sceneId}.`)
  const before = toScenario(log, index + 1, [], pack)
  const present = last.cast.after.filter((c) => !c.departed)
  return {
    ...before,
    id: `${before.id.replace(/-t\d+$/, '')}-end`,
    title: `From play: ${log.session.id}, the end of scene ${sceneId}`,
    watchFor: `The end of scene ${sceneId} of ${log.session.id}.`,
    cast: present.map((c) => c.id),
    ...castState(present),
    history: [...before.history, asTurn(last, log)],
    turns: []
  }
}
