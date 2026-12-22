import type { Beat, Bookkeeping, GameState, RolledCheck, Scene, Turn } from '@engine/state'
import {
  discover,
  drawIn,
  knowHaunts,
  logWalkOns,
  moveScene,
  nameFrom,
  scheduleArrivals,
  startAccompanying,
  travellingWith,
  stopAccompanying
} from '@engine/state'
import { type Tags } from './beats'
import { characterById, type Pack } from '@engine/pack'
import { firstName } from '@engine/core'
import { planBookkeeping } from './bookkeeper'
import { termsOf } from './terms'
import { type TurnPlan, type TurnWritten } from './planShape'
import { RECENT_TURNS, presentCast, turnText } from './sceneText'

/** Closes the stays of those leaving, after `played` turns (the turn they left in counts as seen). */
function leftAfter(presence: Scene['presence'], leaving: string[], played: number): Scene['presence'] {
  if (leaving.length === 0) return presence
  const next = { ...presence }
  for (const id of leaving) {
    const stays = next[id]
    if (stays?.length) next[id] = [...stays.slice(0, -1), { ...stays.at(-1)!, left: played }]
  }
  return next
}

/** The running summary keeps its most recent part; older detail lives in end-of-scene memories. */
export const SUMMARY_CHARS = 2000
/** The part of `SUMMARY_CHARS` kept from the scene's start when the summary runs over (*tune*). */
export const SUMMARY_START = 0.3
const GAP = '\n\n[…]\n\n'

/**
 * A summary within `max` characters that keeps how the scene began as well as its latest part, cutting the middle
 * (2026-11-25, user: continuity through the whole scene). Cutting from the start lost what was settled early first.
 * Applied again each turn, the start stays and the cut moves on.
 */
export function keepEnds(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max * SUMMARY_START)
  const gapAt = text.indexOf(GAP)
  const start = (gapAt >= 0 && gapAt <= head ? text.slice(0, gapAt) : text.slice(0, head)).trimEnd()
  return `${start}${GAP}${text.slice(-(max - start.length - GAP.length)).trimStart()}`
}

/** What the bookkeeper may say a check's result did in the kept beats of a cut turn for the check to stand (task 8c). */
export const SHOWN_WHEN_CUT = ['happens', 'at a cost'] as const

export function rolledChecks(plan: TurnPlan): RolledCheck[] {
  return plan.checks.flatMap((c) =>
    c.result && c.line
      ? [
          {
            id: c.id,
            who: c.who,
            skill: c.skill,
            difficulty: c.difficulty,
            stakes: c.stakes,
            natural: c.result.natural,
            total: c.result.total,
            dc: c.result.dc,
            degree: c.result.degree,
            line: c.line
          }
        ]
      : []
  )
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The cast who appear in these beats: a line of their own, or narration that names them. */
export function appearing(content: Pack, beats: Beat[]): Set<string> {
  const ids = new Set<string>()
  for (const b of beats) if (b.kind === 'dialogue') ids.add(b.speaker)
  const narration = beats.flatMap((b) => (b.kind === 'narration' ? [b.text] : [])).join('\n')
  for (const c of content.characters) {
    if (new RegExp(`\\b(?:${[c.name, firstName(c.name)].map(escape).join('|')})\\b`, 'i').test(narration)) ids.add(c.id)
  }
  return ids
}

/**
 * Which of the writer's tags count (milestone 3.6, task 6; decided 2026-11-12). Departures come only from the plan:
 * a `[LEAVES: Name]` tag moves no one, and one for someone the plan didn't send away is reported. When salvage cut
 * every beat a character appeared in, their `EXPRESSION` and `COMFORT` tags are dropped too: they describe
 * prose the player never sees. Tags about someone who was never in the prose apply as on any turn. `[END SCENE]` has
 * no effect either way: only the plan ends a scene. Returns the tags to apply and each one set aside, with why.
 */
export function acceptTags(content: Pack, plan: TurnPlan, tags: Tags, written: Beat[], kept: Beat[]): { tags: Tags; rejected: string[] } {
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const rejected: string[] = []
  for (const id of tags.leaves) if (!plan.leaves.includes(id)) rejected.push(`[LEAVES: ${name(id)}] (not in the plan)`)
  const shown = appearing(content, kept)
  const cut = new Set([...appearing(content, written)].filter((id) => !shown.has(id)))
  const keep = <T>(kind: string, record: Record<string, T>, text: (value: T) => string) =>
    Object.fromEntries(
      Object.entries(record).filter(([id, value]) => {
        if (!cut.has(id)) return true
        rejected.push(`[${name(id)}: ${kind} ${text(value)}] (salvage cut their lines)`)
        return false
      })
    )
  return {
    tags: {
      expressions: keep('EXPRESSION', tags.expressions, (v) => v),
      comfort: keep('COMFORT', tags.comfort, (v) => `${v.level} ${v.reason}`.trim()),
      leaves: tags.leaves.filter((id) => plan.leaves.includes(id)),
      ended: tags.ended
    },
    rejected
  }
}

/**
 * A planned departure the kept prose doesn't show gets one narration beat in the pack's words (the ruleset's
 * `narration.departure`), so a character never vanishes without a word on screen (milestone 3.6, task 6a). "Shows"
 * can only mean the character is in the kept beats, with a line or named in narration: code can't tell whether the
 * prose has them walk out, which is why the writer is told who leaves.
 */
export function showDepartures(content: Pack, plan: TurnPlan, beats: Beat[]): { beats: Beat[]; added: { id: string; beat: Beat }[] } {
  const shown = appearing(content, beats)
  const added = plan.leaves
    .filter((id) => !shown.has(id))
    .map((id) => ({
      id,
      beat: {
        kind: 'narration' as const,
        text: content.ruleset.narration.departure.replaceAll('{name}', firstName(characterById(content, id)?.name ?? id))
      }
    }))
  return { beats: [...beats, ...added.map((a) => a.beat)], added }
}

/**
 * A turn the player cut in on after `after` beats (Milestone 5 task 8c; decided 2026-11-24, user: what the player never
 * saw never happened). Only the beats shown are kept. Someone who appears only in the cut beats drops out of the turn:
 * no speaking slot, felt mood, pressure, kept secret or live pressure, and their tags are set aside (`acceptTags`). A
 * departure stands only if the kept beats reach the leaver's last appearance (the game's departure beat comes last, so a
 * cut before it keeps them), and neither the scene's end nor a move stands. Checks stay rolled, since the dice are spent; whether
 * each still counts is decided when the turn is applied, from what the bookkeeper finds in the kept beats
 * (`applyTurn`). A cut at or past the last beat is no cut.
 */
export function cutTurn(content: Pack, written: TurnWritten, after: number): TurnWritten {
  const of = written.beats.length
  const keep = Math.max(1, Math.floor(after))
  if (keep >= of) return written
  const beats = written.beats.slice(0, keep)
  const shown = appearing(content, beats)
  const gone = new Set([...appearing(content, written.beats)].filter((id) => !shown.has(id)))
  const lastSeen = (id: string) => written.beats.reduce((n, b, i) => (appearing(content, [b]).has(id) ? i + 1 : n), 0)
  const plan: TurnPlan = {
    ...written.plan,
    speakers: written.plan.speakers.filter((s) => !gone.has(s.id)),
    leaves: written.plan.leaves.filter((id) => lastSeen(id) > 0 && lastSeen(id) <= keep),
    end_scene: false
  }
  // Setting off comes at the end of the turn, so a cut before it means the player never left (Milestone 6 task 5).
  delete plan.move
  const tags = acceptTags(content, plan, written.tags, written.beats, beats).tags
  return {
    ...written,
    plan,
    beats,
    tags: { ...tags, ended: false },
    ...(written.live && { live: written.live.filter((l) => !gone.has(l.who)) }),
    cut: { after: keep, of }
  }
}

/**
 * Puts a turn's records into the state (milestone 4c): the bookkeeper's, or the plan's until it answers and when it
 * fails. Always the scene's last turn, since the next turn waits for its bookkeeper. Replaces whatever records the turn
 * had: the secrets and said facts it added to `told`, who they came out in front of (`exposed`), the secrets among its topics, and
 * the terms on the table (`terms`, folded from every turn's records), so applying the same records twice changes nothing. A secret comes out only
 * through `records.out`; leaks, guesses and unresolved cases are kept on the turn and teach no one (decided
 * 2026-11-18, user, J–L).
 */
export function applyRecords(state: GameState, records: Bookkeeping): GameState {
  const scene = state.scene
  const turn = scene?.turns.at(-1)
  if (!scene || !turn) throw new Error('No turn to record')
  const unique = <T>(xs: T[]) => [...new Set(xs)]
  const before = scene.told.filter((id) => !(turn.toldSecrets ?? []).includes(id) && !(turn.toldFacts ?? []).includes(id))
  const out = unique(records.out.map((o) => o.secret))
  const toldSecrets = out.filter((id) => !before.includes(id))
  const toldFacts = unique((records.unaudited ? [] : records.said).map((f) => f.fact)).filter(
    (id) => !before.includes(id) && !toldSecrets.includes(id)
  )
  const exposed = out.flatMap((secret) => {
    const to = unique(records.out.filter((o) => o.secret === secret).flatMap((o) => o.to))
    return to.length > 0 ? [{ secret, to }] : []
  })
  const wereOut = (turn.records?.out ?? []).map((o) => o.secret)
  const topics = unique([...(turn.topics ?? []).filter((t) => !wereOut.includes(t)), ...out])
  const { exposed: _e, topics: _t, toldSecrets: _s, toldFacts: _f, ...rest } = turn
  const recorded = {
    ...rest,
    records,
    ...(exposed.length > 0 && { exposed }),
    ...(topics.length > 0 && { topics }),
    ...(toldSecrets.length > 0 && { toldSecrets }),
    ...(toldFacts.length > 0 && { toldFacts })
  }
  // What the player was told of the map (Milestone 6 task 4): discovering and knowing only add, so applying the same
  // records again, or the bookkeeper's after the plan's, changes nothing twice.
  const told = records.haunts.reduce(
    (s, h) => knowHaunts(s, h.who, h.haunts),
    discover(state, [...records.places.map((p) => p.place), ...records.haunts.map((h) => h.place)])
  )
  return {
    ...told,
    // The terms on the table, folded again from every turn's records, so applying the same records twice changes nothing.
    scene: {
      ...scene,
      turns: [...scene.turns.slice(0, -1), recorded],
      told: [...before, ...toldSecrets, ...toldFacts],
      terms: termsOf([...scene.turns.slice(0, -1), recorded])
    }
  }
}

/**
 * Applies a finished turn to the state. Felt moods come from the plan's `feels`; tags only touch characters who are
 * present; departures and the scene's end come from the plan alone (see `acceptTags` for which tags count). Secrets
 * that came out and the terms on the table come from the turn's records (`applyRecords`), the plan's until the bookkeeper answers.
 * On a cut turn (`cutTurn`) a check counts only if its records say the kept beats show its result
 * (`SHOWN_WHEN_CUT`); any other is void, as is a read it gave: neither is kept on the turn. Going along and moving
 * come last (`travelAfter`).
 */
export function applyTurn(content: Pack, state: GameState, written: TurnWritten): GameState {
  const scene = state.scene
  if (!scene) throw new Error('No scene in progress')
  const present = new Set(presentCast(scene))
  const only = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => present.has(id)))

  // Secrets and new details come from the turn's records: the plan's stand in until the bookkeeper answers (milestone 4c).
  const records = written.records ?? planBookkeeping(content, state, written)
  const rolled = rolledChecks(written.plan)
  const stands = (id: string) => records.checks.some((c) => c.id === id && (SHOWN_WHEN_CUT as readonly string[]).includes(c.shown ?? ''))
  const voided = new Set(written.cut ? rolled.filter((c) => !stands(c.id)).map((c) => c.id) : [])
  const reads = (written.plan.reads ?? []).filter(
    (r) => !written.plan.checks.some((c) => voided.has(c.id) && c.who === r.by && c.target === r.target)
  )
  const turn: Turn = {
    id: written.id,
    ...(written.log && { log: written.log }),
    player: written.input,
    beats: written.beats,
    checks: rolled.filter((c) => !voided.has(c.id)),
    speakers: written.plan.speakers.map((s) => s.id),
    time: written.plan.time
  }
  const kept = written.plan.speakers.flatMap((s) => s.kept ?? [])
  if (kept.length > 0) turn.kept = kept
  // Retain only IDs from speaking roles that survived interruption. A selection need not be spoken.
  const spoken = new Set(written.beats.flatMap((b) => (b.kind === 'dialogue' ? [b.speaker] : [])))
  const review = [...spoken].flatMap((id) =>
    (written.plan.pools[id] ?? []).filter((f) => f.source === 'knowledge' && !f.stale).map((f) => f.id)
  )
  if (review.length) turn.reviewFacts = [...new Set(review)]
  if (written.live && written.live.length > 0) turn.live = written.live
  if (reads.length > 0) turn.reads = reads
  if (written.cut) turn.interrupted = written.cut
  // Rumors the director settled (Milestone 6.6 task 5): the scene's notes. On a cut turn only a settlement resting on a
  // check that still stands is kept: what the player never saw never happened, so nothing rested on it.
  const settled = (written.plan.settle ?? []).filter((x) => !written.cut || (x.check !== undefined && !voided.has(x.check)))
  if (settled.length > 0) turn.settled = settled
  if (written.memories && written.memories.length > 0) turn.memories = written.memories
  if (written.topics && written.topics.length > 0) turn.topics = [...new Set(written.topics)]
  // What the director says they feel becomes their mood (milestone 4b); anyone it says nothing about keeps theirs.
  const felt = Object.fromEntries(written.plan.speakers.flatMap((s) => (s.feels ? [[s.id, s.feels]] : [])))
  // The strongest each felt, for the memory over-grading guard at the scene's end.
  const peaks = { ...scene.peaks }
  for (const [id, f] of Object.entries(felt)) if (present.has(id)) peaks[id] = Math.max(peaks[id] ?? 0, f.intensity)
  const comfort = Object.fromEntries(Object.entries(only(written.tags.comfort)).map(([id, c]) => [id, c.level]))
  const leaving = [...new Set(written.plan.leaves)].filter((id) => present.has(id))

  // The turn that drops out of the prompts' verbatim window goes into the running summary.
  const turns = [...scene.turns, turn]
  const dropped = turns.length > RECENT_TURNS ? turns[turns.length - RECENT_TURNS - 1] : undefined
  const summary = dropped
    ? keepEnds(`${scene.summary}\n\n${turnText(content, state.player.name, dropped)}`.trim(), SUMMARY_CHARS)
    : scene.summary

  // What the player has heard comes from the turn's records (`applyRecords`): the facts a line stated, the secrets that
  // came out and the new details. The situation plan's moves added the facts they drew on here, until Milestone 5 task 9.
  const told = scene.told

  // Which secrets' tells have shown.
  const tells = [...new Set([...scene.tells, ...written.plan.speakers.flatMap((s) => (s.tell && s.kept ? s.kept : []))])]

  // When each held secret was last active (milestone 4b: dormancy); a keep counts over being shown or brought up.
  const secretActivity = { ...state.secretActivity }
  const ORDER = ['kept', 'full', 'keyword', 'context'] as const
  for (const s of [...(written.secrets ?? []), ...kept.map((id) => ({ id, how: 'kept' as const }))].sort(
    (a, b) => ORDER.indexOf(b.how) - ORDER.indexOf(a.how)
  ))
    secretActivity[s.id] = { at: state.time, how: s.how }

  const applied = applyRecords(
    {
      ...state,
      secretActivity,
      // The director's word for how long the turn took, in the ruleset's minutes (Milestone 6 task 2).
      time: state.time + written.plan.time.minutes,
      dice: written.dice,
      scene: {
        ...scene,
        peaks,
        turns,
        summary,
        moods: { ...scene.moods, ...only(felt) },
        comfort: { ...scene.comfort, ...comfort },
        expressions: { ...scene.expressions, ...only(written.tags.expressions) },
        departed: [...scene.departed, ...leaving],
        presence: leftAfter(scene.presence, leaving, turns.length),
        // A natural close is offered, never forced (task 9): the next turn clears it.
        offered: written.plan.end_scene,
        told,
        tells
      }
    },
    records
  )
  // Whoever a line or the narration named, spoke (their name is on the line on screen), or the records told the player
  // where to find, is known by name (task 8).
  const named = nameFrom(
    content,
    applied,
    written.beats.map((b) => b.text),
    [...records.haunts.map((h) => h.who), ...written.beats.flatMap((b) => (b.kind === 'dialogue' ? [b.speaker] : []))]
  )
  return travelAfter(content, named, written.plan)
}

/**
 * Who goes along with the player and where the scene goes, at the end of the turn that planned it (time and travel
 * §3; Milestone 6 task 5). Going along starts and stops first, so someone who agreed to come comes. A move within the
 * tier carries the scene to the new place (`moveScene`); one to another tier ends the scene, and the way is travelled
 * once it has closed (the session's `endScene`).
 */
function travelAfter(content: Pack, state: GameState, plan: TurnPlan): GameState {
  // What the walk-ons did here goes in the location log, and anyone drawn in from the room joins (task 6).
  let next = logWalkOns(content, state, plan.walk_ons)
  for (const id of plan.draw_in ?? []) next = drawIn(content, next, id)
  for (const a of plan.unaccompany ?? []) next = stopAccompanying(next, a.who)
  for (const a of plan.accompany ?? []) next = startAccompanying(next, { id: a.who, reason: a.reason, ...(a.until && { until: a.until }) })
  // Kept on past their time, with the scene's reason (task 7).
  if (plan.stays?.length)
    next = {
      ...next,
      scene: { ...next.scene!, staying: { ...next.scene!.staying, ...Object.fromEntries(plan.stays.map((s) => [s.who, s.reason])) } }
    }
  const move = plan.move
  if (move?.crossesTier)
    return { ...next, scene: { ...next.scene!, ended: true, endedBy: 'travel', departure: { to: move.place, minutes: move.minutes } } }
  if (move) next = moveScene(content, next, move)
  // The turn's time has passed: whoever's haunt here has begun arrives (task 7).
  return emptyRoom(scheduleArrivals(content, next))
}

/**
 * No one but the party is left (time and travel §6, task 9): once the last cast member who isn't a party member or going
 * along with the player has gone, the scene ends. People In the room don't count. A scene begun with the party alone
 * ends only by the other routes.
 */
function emptyRoom(state: GameState): GameState {
  const scene = state.scene!
  const coming = travellingWith(state)
  const others = scene.cast.filter((id) => !coming.includes(id))
  if (others.length === 0 || others.some((id) => !scene.departed.includes(id))) return state
  return { ...state, scene: { ...scene, ended: true, endedBy: 'empty', offered: false } }
}
