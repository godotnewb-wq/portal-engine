import { z } from 'zod'
import { candidates, mentions } from '@engine/codex'
import type { Feeling } from '@engine/characters'
import { firstName, namesCharacter, negated, passageText, quotedIn } from '@engine/core'
import { settlementResult } from '@engine/knowledge'
import { characterById, type Pack } from '@engine/pack'
import { personalKnowledge, secretById, type GameState } from '@engine/state'
import type { Ruleset } from '@engine/rules'
import { justSaid, referencedSecret, type Gathered, type LiveRecord, type TieOption } from './gather'
import { feltNow, NEW_FACT_WORDS, playerChecks, RawFeelsSchema, validateChecks, validateLeaves, validateWalkOns } from './plan'
import { sceneFacts } from './facts'
import { recovered } from './retrieval'
import { validateAccompanying, validateMove, validateUnaccompanying } from './travel'
import { timeUp, validateDrawIn, validateStays } from './room'
import { sharedBeyond, sharedWords } from './phrases'
import { addressedIn, askedAbout, toEveryone } from './addressed'
import {
  list,
  MAX_CHECKS,
  MAX_SPEAKERS,
  oneOrList,
  PlannedCheckSchema,
  presentId,
  QUOTED_WORDS,
  text,
  APPROACHES,
  type LivePressure,
  type Moment,
  type PoolFact,
  type ScenePlan,
  type History,
  type Settlement,
  type Private,
  type TurnPlan,
  type TurnTime
} from './planShape'

/**
 * The `scene` pipeline's plan (scene system redesign §4 "The director: a game master, not a playwright"; Milestone 5
 * plan, task 1). The director sets the situation and what is at stake and plans no lines: no moves, no order, no
 * wording. It says who the moment is about, how what just happened lands on each of them and what they want right now,
 * at most one pressure each (from what the game found could be live), the facts each may draw on (from the pool the
 * game built), and the checks. The game checks all of it before the writer runs.
 */

export const RawScenePlanSchema = z.object({
  player_action: z
    .object({ doing: text, uncertain: z.boolean().catch(false), reading: z.string().optional().catch(undefined) })
    .catch({ doing: '', uncertain: false }),
  // The dependency is private to planning. It never goes into a rolled check or the writer's brief.
  checks: list(
    PlannedCheckSchema.extend({
      depends_on: z
        .object({
          rumor: z.string(),
          scope: z.enum(['claim', 'effect', 'other']),
          same_observation_possible: z.boolean()
        })
        .optional()
        .catch(undefined)
    })
  ),
  focus: oneOrList(z.string()),
  moments: list(z.object({ who: z.string(), feels: RawFeelsSchema.optional().catch(undefined), lands: text, wants: text })),
  pressures: list(z.object({ who: z.string(), kind: text, secret: text, with: text, touched: text, approach: text })),
  // Each fact with what it is for (task 5); a bare id, as older replies give it, is read with none.
  draws_on: list(
    z.object({
      who: z.string(),
      facts: oneOrList(z.union([z.string(), z.object({ id: z.string(), for: text, answers: text.optional() })]))
    })
  ),
  details: list(z.object({ who: z.string(), text })),
  stakes: text,
  walk_ons: list(z.object({ id: z.string(), line: z.string() })),
  leaves: oneOrList(z.string()),
  end_scene: z.boolean().catch(false),
  avoid: oneOrList(z.string()),
  /** How long the turn took in the story, as one of the ruleset's duration words (Milestone 6 task 2). */
  time: text,
  /** Where the player sets off for, in words, and who comes along (Milestone 6 task 5). */
  move: z
    .object({ to: text, with: oneOrList(z.string()) })
    .optional()
    .catch(undefined),
  /** Who starts going along with the player, and who stops (npc design §2). */
  set_accompanying: list(z.object({ who: z.string(), reason: text, until: text })),
  /** People whose time here is over, kept on by a reason in the scene (Milestone 6 task 7). */
  stays: list(z.object({ who: z.string(), reason: text })),
  /** People In the room brought into the scene (Milestone 6 task 6). */
  draw_in: oneOrList(z.string()),
  end_accompanying: list(z.object({ who: z.string(), reason: text })),
  /** Words meant for some of those present and not the rest (Milestone 6.6 task 4b): who says them, to whom, what. */
  private: list(z.object({ who: z.string(), to: oneOrList(z.string()), what: text })),
  /** A past event someone in focus may tell, with who else was there (Milestone 6.6 task 4c). */
  history: list(z.object({ who: z.string(), with: oneOrList(z.string()), event: text })),
  /** The director judges what happened. Only a decisive finding can settle a claim. */
  settle: list(
    z.object({
      rumor: z.string(),
      finding: text,
      action: text,
      at: text,
      reason: text,
      check: text,
      says: text
    })
  )
})
export type RawScenePlan = z.infer<typeof RawScenePlanSchema>

/** A director's detail sharing this many content words with a secret is about the secret, and dropped (*tune*). */
export const DETAIL_SECRET_WORDS = 3
/** …of which this many aren't in what the person knows openly (*tune*): a fixer may describe the job on her own card. */
export const DETAIL_SECRET_BEYOND = 2

/** Words for a moment's line or the stakes before the rest is cut (*tune*): a situation, not a script. */
export const MOMENT_WORDS = 30
export const STAKES_WORDS = 40

/** Reads the scene plan out of a reply; null when there's no JSON object with a focus or moments in it. */
export function parseScenePlan(reply: string): RawScenePlan | null {
  // Reasoning models may think aloud first; the plan is what follows.
  const stripped = reply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  const start = stripped.indexOf('{')
  const end = stripped.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const plan = RawScenePlanSchema.parse(JSON.parse(stripped.slice(start, end + 1)) as unknown)
    return plan.focus.length > 0 || plan.moments.length > 0 ? plan : null
  } catch {
    return null
  }
}

const KINDS = ['secret', 'tie'] as const

/** A line of situation in words: trimmed, no dialogue, cut at `limit` words. */
function situationLine(raw: string, what: string, limit: number, fix: (why: string) => void): string {
  const t = raw.trim()
  if (QUOTED_WORDS.test(t)) fix(`${what} quotes dialogue`)
  const w = t.split(/\s+/).filter(Boolean)
  if (w.length <= limit) return t
  fix(`${what} was ${w.length} words; cut to ${limit}`)
  return w.slice(0, limit).join(' ')
}

/** Who a tie names: the player, someone by id or name, as the game listed them. */
function tieFor(content: Pack, state: GameState, options: TieOption[], written: string): TieOption | undefined {
  const w = written.trim().toLowerCase()
  if (!w) return undefined
  if (w === 'player' || w === state.player.name.toLowerCase()) return options.find((t) => t.with === 'player')
  return options.find((t) => {
    const c = characterById(content, t.with)
    return t.with === w || (c && (c.name.toLowerCase() === w || firstName(c.name).toLowerCase() === w))
  })
}

/**
 * Checks the scene plan against the scene and what the game gathered, and fixes what it can; every change is a
 * correction, counted for the bench and the logs.
 * - **Focus:** people present, at most `MAX_SPEAKERS`; when the director gives none, the moments' people. Whoever the
 *   player addressed is always in focus, first (task 4).
 * - **Moments:** for people in focus; a feeling checked and eased (`feltNow`); the lines in plain words.
 *   Someone in focus without one is moved out of focus (still present), unless no one has one.
 * - **Pressures:** at most one each, for people in focus, and only from the gathered options: a secret something just
 *   said touched, or a tie in play (aims were removed in Milestone 6.5 task 3).
 * - **Facts:** use only eligible accounts. A secondary speaker cites the request their answer serves.
 * - **Checks, walk-ons, departures:** `validateChecks`, `playerChecks`, `validateWalkOns`, `validateLeaves`.
 * - **Time:** one of the ruleset's duration words (`turnTime`); anything else counts as the shortest.
 * - **Travel:** a destination the player knows or one nearby, and who comes along (`validateMove`); who starts or stops
 *   going along (`validateAccompanying`, `validateUnaccompanying`).
 */
export function validateScenePlan(
  content: Pack,
  state: GameState,
  raw: RawScenePlan,
  gathered: Gathered,
  input = ''
): { plan: ScenePlan; corrections: string[] } {
  const scene = state.scene!
  const r = content.ruleset
  const corrections: string[] = []
  const fix = (why: string) => corrections.push(why)
  const who = (written: string) => presentId(content, scene, written)

  const focus: string[] = []
  const wanted = raw.focus.length > 0 ? raw.focus : raw.moments.map((m) => m.who)
  for (const f of wanted) {
    const id = who(f)
    if (!id) fix(`dropped "${f}" from focus: not present`)
    else if (focus.includes(id)) continue
    else if (focus.length >= MAX_SPEAKERS) fix(`dropped "${id}" from focus: at most ${MAX_SPEAKERS}`)
    else focus.push(id)
  }

  const moments: Moment[] = []
  for (const m of raw.moments) {
    const id = who(m.who)
    if (!id || !focus.includes(id)) {
      fix(`dropped the moment for "${m.who}": not in focus`)
      continue
    }
    if (moments.some((x) => x.who === id)) {
      fix(`dropped a second moment for ${id}`)
      continue
    }
    const felt = feltNow(content, state, id, m.feels, fix)
    moments.push({
      who: id,
      ...felt,
      lands: situationLine(m.lands, `${id}'s moment`, MOMENT_WORDS, fix),
      wants: situationLine(m.wants, `what ${id} wants`, MOMENT_WORDS, fix)
    })
  }
  // Someone in focus with no moment would be written as wanting "to answer what was asked", pulling in a speaker
  // with nothing to say (34 times in m5-core-scene): they stay present, out of focus. With no moments at all, focus
  // stands and the writer answers what was asked.
  if (moments.length > 0)
    for (const id of [...focus])
      if (!moments.some((m) => m.who === id)) {
        focus.splice(focus.indexOf(id), 1)
        fix(`${id} is in focus with no moment: here, out of focus`)
      }

  // Whoever the player addressed answers them first, so they are always in focus (task 4; W15: the person addressed was
  // turned toward someone else). Without a moment of the director's, the writer has them answer what was asked.
  const addressed = addressedIn(content, state, input)
  for (const id of addressed) {
    if (!focus.includes(id)) {
      if (focus.length >= MAX_SPEAKERS) {
        const out = [...focus].reverse().find((x) => !addressed.includes(x))
        if (!out) continue
        focus.splice(focus.indexOf(out), 1)
        const at = moments.findIndex((m) => m.who === out)
        if (at >= 0) moments.splice(at, 1)
        fix(`${out} left focus for ${id}, whom the player addressed`)
      }
      focus.unshift(id)
      fix(`added ${id} to focus: the player addressed them`)
    }
    if (moments.length > 0 && !moments.some((m) => m.who === id)) moments.unshift({ who: id, lands: '', wants: '' })
  }

  const pressures: LivePressure[] = []
  const { texts, written } = justSaid(state, input)
  const said = [...texts, ...written].join(' ').toLowerCase()
  for (const p of raw.pressures) {
    const id = who(p.who)
    const kind = KINDS.find((k) => k === p.kind.trim().toLowerCase())
    const options = id ? gathered.options[id] : undefined
    if (!id || !focus.includes(id) || !options) {
      fix(`dropped a pressure for "${p.who}": not in focus`)
      continue
    }
    if (pressures.some((x) => x.who === id)) {
      fix(`dropped a second pressure for ${id}: at most one`)
      continue
    }
    if (!kind) {
      fix(`dropped ${id}'s pressure: no kind "${p.kind.trim()}"`)
      continue
    }
    if (kind === 'secret') {
      // Not among what the game found: the director's reading of a reference back to the secret's subject, if the
      // conversation supports it (revision phase 2).
      const option =
        options.secrets.find((s) => s.id === p.secret.trim()) ?? referencedSecret(content, state, input, id, p.secret.trim(), p.touched)
      if (!option) {
        fix(`dropped ${id}'s secret "${p.secret.trim()}": nothing just said touches it`)
        continue
      }
      // The game found what touched it; a quote the director invented doesn't replace that.
      if (option.how !== 'follow-up' && option.how !== 'reference' && p.touched.trim() && !said.includes(p.touched.trim().toLowerCase()))
        fix(`${id}'s secret: "${p.touched.trim()}" isn't in what was just said; "${option.by}" touched it`)
      const approach = APPROACHES.find((a) => a === p.approach.trim().toLowerCase()) ?? 'deflect'
      if (p.approach.trim() && approach !== p.approach.trim().toLowerCase())
        fix(`${id}'s secret: no approach "${p.approach.trim()}"; deflect`)
      pressures.push({ who: id, kind, ref: option.id, text: option.text, how: option.how, touched: option.by, approach })
    } else {
      const tie = tieFor(content, state, options.ties, p.with)
      if (!tie) {
        fix(`dropped ${id}'s tie to "${p.with.trim()}": not in play`)
        continue
      }
      pressures.push({ who: id, kind, ref: tie.with, text: [tie.words, tie.note].filter(Boolean).join('; '), how: tie.how })
    }
  }

  // A rejected pressure can still be present in the director's description of the same person's moment.
  for (const p of raw.pressures) {
    const id = who(p.who)
    const moment = moments.find((m) => m.who === id)
    if (!id || !moment) continue
    const kind = p.kind.trim().toLowerCase()
    const ref = p.secret.trim()
    if (pressures.some((live) => live.kind === kind && live.who === id && live.ref === ref)) continue
    const kept = kind === 'secret' ? secretById(content, state, ref) : undefined
    const material = kept?.keeper === id ? kept.text : undefined
    if (!material) continue
    // Backstory can name someone with no character card. The codex already identifies names in prose.
    const names = candidates(material)
      .filter((candidate) => !candidate.sentenceStart || content.characters.some((c) => firstName(c.name) === candidate.name))
      .map((candidate) => candidate.name)
      .filter((name) => !who(name) && !mentions(input, name))
    for (const field of ['lands', 'wants'] as const) {
      const clauses = moment[field].split(/;\s*|(?=\s+without\b)/i)
      const kept = clauses.filter(
        (clause) => sharedBeyond(clause, material, input) < DETAIL_SECRET_BEYOND && !names.some((name) => mentions(clause, name))
      )
      if (kept.length < clauses.length) {
        moment[field] = kept
          .map((clause) => clause.trim())
          .filter(Boolean)
          .join('; ')
        fix(`removed wording from ${id}'s ${field} about the dropped ${kind}`)
      }
    }
  }

  const pools: Record<string, PoolFact[]> = {}
  // Concrete details the director wants on hand (task 4; a move's `new` before): short facts in one person's pool,
  // never wording for a line. Not a secret, and within the ruleset's count. Said on screen, they become common ground.
  // A detail is a secret's when it shares its words beyond what the person knows openly: a fixer's job, on her own
  // card, was dropped for sharing words with her secret about it (2026-11-25 play), and she offered pay for no job.
  const secretTexts = sceneFacts(content, state)
    .filter((f) => f.kind === 'secret')
    .map((f) => f.text)
  const saysSecret = (text: string, id: string) =>
    secretTexts.some(
      (t) =>
        sharedWords(text, t) >= DETAIL_SECRET_WORDS &&
        sharedBeyond(
          text,
          t,
          [...(characterById(content, id)?.knowledge ?? []), ...personalKnowledge(content, state, id).map((x) => x.say ?? '')].join(' ')
        ) >= DETAIL_SECRET_BEYOND
    )
  for (const d of raw.details) {
    const id = who(d.who)
    const text = d.text.trim()
    const n = Object.values(pools)
      .flat()
      .filter((f) => f.source === 'plan').length
    if (!text) continue
    if (!id || !focus.includes(id)) fix(`dropped the detail for "${d.who}": not in focus`)
    else if (text.split(/\s+/).length > NEW_FACT_WORDS) fix(`dropped ${id}'s detail "${text}": over ${NEW_FACT_WORDS} words`)
    else if (saysSecret(text, id)) fix(`dropped ${id}'s detail "${text}": it says a secret`)
    else if (n >= r.scene.details) fix(`dropped ${id}'s detail "${text}": over the limit of ${r.scene.details}`)
    else (pools[id] ??= []).push({ id: `detail.${scene.turns.length + 1}.${n + 1}`, text, source: 'plan', unheard: true })
  }
  // Past events someone in focus may tell (Milestone 6.6 task 4c; director writer, bounded improvisation): one each, by
  // someone in focus, with the others there named as people of the pack, never the player (their past is theirs to
  // tell), and never a secret. One account, for everyone who was there.
  const history: History[] = []
  for (const h of raw.history) {
    const id = who(h.who)
    const event = h.event.trim()
    if (!event) continue
    if (!id || !focus.includes(id)) {
      fix(`dropped the past event for "${h.who}": not in focus`)
      continue
    }
    if (history.some((x) => x.who === id)) {
      fix(`dropped ${id}'s second past event: one each`)
      continue
    }
    if (saysSecret(event, id)) {
      fix(`dropped ${id}'s past event "${event}": it says a secret`)
      continue
    }
    const others = [
      ...new Set(
        h.with.flatMap((w) => {
          const t = w.trim().toLowerCase()
          if (t === 'player' || t === 'you' || t === state.player.name.toLowerCase())
            return (fix(`${id}'s past event: the player's past is theirs to tell; left them out`), [])
          const c = content.characters.find((x) => x.id === t || namesCharacter(w, x))
          return c ? [c.id] : (fix(`${id}'s past event: "${w}" is no one known; left out`), [])
        })
      )
    ].filter((x) => x !== id)
    history.push({ who: id, with: others, event: situationLine(event, `${id}'s past event`, MOMENT_WORDS, fix) })
  }
  const asked = askedAbout(content, state, input, addressed)
  /** What a fact is for, as the clause after "If" the writer gets (task 5): no leading "if", no closing stop. */
  const forClause = (t: string) =>
    t
      .trim()
      .replace(/^if\s+/i, '')
      .replace(/[.\s]+$/, '')
  // The person the player asked needs what they know to answer (decided 2026-12-06: 23 of the 39 facts the check
  // dropped in m65-task4-scored were the addressed person's own), and a question to the group asks everyone.
  const askedOf = (id: string) => addressed.includes(id) || toEveryone(input, addressed) || (!addressed.length && focus[0] === id)
  for (const d of raw.draws_on) {
    const id = who(d.who)
    if (!id || !focus.includes(id)) {
      fix(`dropped the facts for "${d.who}": not in focus`)
      continue
    }
    const offered = gathered.pools[id] ?? []
    for (const given of d.facts) {
      const f = (typeof given === 'string' ? given : given.id).trim().replace(/^\[|\]$/g, '')
      const why = forClause(typeof given === 'string' ? '' : given.for)
      // A miss gets the one bounded lookup (knowledge pool design §9): something they hold, referred to on screen, with a
      // free slot among what they draw on this turn. Otherwise it stays off.
      const found = offered.find((x) => x.id === f)
      const lookup = found ? undefined : recovered(content, state, id, f, input)
      const room = (pools[id] ?? []).filter((x) => x.source !== 'plan').length < r.scene.factPool
      const fact: PoolFact | undefined =
        found ??
        (lookup && room
          ? {
              id: lookup.id,
              text: lookup.say,
              source: 'knowledge',
              unheard: !scene.told.includes(lookup.id),
              ...(lookup.stale && { stale: true })
            }
          : undefined)
      if (!fact) fix(`${id} can't draw on "${f}": ${lookup ? 'no room left in what they draw on' : 'not in their pool'}`)
      // A secondary speaker can answer in entirely different words. Validate the
      // director's citation against this input, never against the hidden answer.
      else if (
        !askedOf(id) &&
        (typeof given === 'string' ||
          !why ||
          !given.answers ||
          !input.split(/(?<=[.!?])\s+/).some((line) => passageText(line) === passageText(given.answers!)))
      )
        fix(`${id} can't draw on "${f}": nothing in it answers what was asked`)
      else if (!(pools[id] ?? []).some((x) => x.id === fact.id)) (pools[id] ??= []).push(why ? { ...fact, for: why } : fact)
    }
  }

  const felt: Record<string, Feeling> = {
    ...scene.moods,
    ...Object.fromEntries(moments.flatMap((m) => (m.feels ? [[m.who, m.feels]] : [])))
  }
  const walk_ons = validateWalkOns(content, state, raw.walk_ons, fix)
  const reading = raw.player_action.reading ? who(raw.player_action.reading) : undefined
  const checks = playerChecks(
    content,
    state,
    validateChecks(content, state, raw.checks, felt, fix),
    { uncertain: raw.player_action.uncertain, ...(reading && { reading }) },
    felt,
    { walk_ons },
    fix
  )

  // Seeing through someone takes a roll (redesign §5.2; criterion 5). A live secret is always dodged or lied about, never
  // simply told, so when someone here could see through the holder and no one is reading them, the plan missed the read
  // (Milestone 5 plan, task 2: no companion read in any run before this milestone). Since 2026-11-27 (user) the game adds
  // the read for the first who could see through them: the closing run had a companion read the liar in 1 of 6 deception
  // plays, though the director's own moment had her watching the liar's face. Rolled like any read, so a lie is caught
  // only on a successful roll (criterion 8). Only when there is room under `MAX_CHECKS`.
  for (const p of pressures.filter((x) => x.kind === 'secret')) {
    const readers = (gathered.readers[p.who] ?? []).filter((x) => x.who !== 'player')
    if (readers.length === 0 || checks.some((c) => c.target === p.who && c.skill === r.people.reading.skill)) continue
    const reader = readers[0]!.who
    const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
    const [read] =
      checks.length < MAX_CHECKS
        ? validateChecks(
            content,
            state,
            [
              {
                id: `${reader}-reads-${p.who}`,
                who: reader,
                skill: r.people.reading.skill,
                difficulty: '',
                target: p.who,
                stakes: `${name(reader)} notices ${name(p.who)} dodging the question.`,
                cost: `${name(p.who)} notices ${name(reader)} watching.`
              }
            ],
            felt,
            fix
          )
        : []
    if (read) {
      checks.push(read)
      fix(`added a read: ${p.who} plays ${p.ref} live, and ${reader} could see through it`)
    } else fix(`${p.who} plays ${p.ref} live with ${readers.map((x) => x.who).join(' or ')} here to see through it, and no one reads them`)
  }

  const leaving = validateLeaves(content, state, raw.leaves, fix)
  // Someone the plan both sends out and keeps goes: the writer writes them leaving (m6-set-3).
  const stays = validateStays(content, state, raw.stays, fix).filter(
    (s) => !leaving.includes(s.who) || (fix(`${s.who} leaves, so doesn't stay`), false)
  )
  const leaves = timeUp(content, state, leaving, stays, fix)
  const draw_in = validateDrawIn(content, state, raw.draw_in, leaves, fix)
  // Going along before moving, so someone who agrees to come along this turn crosses a tier with the player.
  const accompany = validateAccompanying(content, state, raw.set_accompanying, fix)
  // Someone going along who walks out stops going along, or they would turn up at the player's next stop.
  const unaccompany = [
    ...validateUnaccompanying(content, state, raw.end_accompanying, fix),
    ...leaves.filter((id) => state.accompanying.some((a) => a.id === id)).map((who) => ({ who, reason: '' }))
  ].filter((a, i, all) => all.findIndex((b) => b.who === a.who) === i)
  const move = validateMove(
    content,
    state,
    raw.move,
    accompany.map((a) => a.who),
    fix
  )
  const asides = validatePrivate(content, state, raw.private, fix)
  const settle = validateSettle(
    content,
    state,
    raw.settle,
    gathered,
    checks.map((c) => {
      const sources = raw.checks.filter((r) => r.id === c.id)
      const source = sources.length === 1 && sources[0]?.stakes === c.stakes ? sources[0] : undefined
      const test = source?.depends_on
      const decisive = source?.stakes.trim() && test?.scope === 'claim' && !test.same_observation_possible
      return { id: c.id, dependency: decisive ? test.rumor.trim().replace(/^\[|\]$/g, '') : '' }
    }),
    input,
    fix
  )

  return {
    plan: {
      pipeline: 'scene',
      player_action: { doing: raw.player_action.doing.trim(), uncertain: raw.player_action.uncertain, ...(reading && { reading }) },
      checks,
      focus,
      ...(addressed.length > 0 && { addressed }),
      ...(toEveryone(input, addressed) && { toEveryone: true }),
      ...(asked.size > 0 && { asked: [...asked] }),
      moments,
      pressures,
      pools,
      stakes: situationLine(raw.stakes, 'the stakes', STAKES_WORDS, fix),
      walk_ons,
      leaves,
      end_scene: raw.end_scene,
      avoid: raw.avoid.map((a) => a.trim()).filter(Boolean),
      time: turnTime(r, raw.time, fix),
      ...(move && { move }),
      ...(draw_in.length > 0 && { draw_in }),
      ...(stays.length > 0 && { stays }),
      ...(accompany.length > 0 && { accompany }),
      ...(unaccompany.length > 0 && { unaccompany }),
      ...(asides.length > 0 && { private: asides }),
      ...(history.length > 0 && { history }),
      ...(settle.length > 0 && { settle })
    },
    corrections
  }
}

/** How many rumors one turn may settle (*tune*): an outcome rests on one, rarely two. */
export const MAX_SETTLE = 2

/**
 * The rumors this turn's outcome rests on, settled (knowledge pool design §5.3, Milestone 6.6 task 5). A pool rumor
 * must be one the outcome lookup gave this turn, unsettled; one first heard in the scene ("new") needs the words said,
 * on screen in this scene or in the player's words, and is no secret. Each is true or false with a reason; a check it
 * names must be one of this turn's. A rumor already settled stays as it was settled.
 */
export function validateSettle(
  content: Pack,
  state: GameState,
  raw: RawScenePlan['settle'],
  gathered: Gathered,
  checks: { id: string; dependency: string }[],
  input: string,
  fix: (why: string) => void
): Settlement[] {
  const scene = state.scene!
  const out: Settlement[] = []
  const passages = new Map([['input', input]])
  scene.turns.forEach((turn, i) => {
    passages.set(`t${i + 1}.p`, turn.player)
    turn.beats.forEach((beat, j) => passages.set(`t${i + 1}.${j + 1}`, beat.text))
  })
  const secrets = sceneFacts(content, state)
    .filter((f) => f.kind === 'secret')
    .map((f) => f.text)
  for (const r of raw) {
    const name = r.rumor.trim().replace(/^\[|\]$/g, '')
    const what = `settling "${name || '(none)'}"`
    const result = settlementResult(r.finding.trim())
    if (result === null) continue
    const reason = r.reason.trim()
    if (out.length >= MAX_SETTLE) {
      fix(`${what}: over the limit of ${MAX_SETTLE}`)
      continue
    }
    if (result === undefined) {
      fix(`${what}: no valid finding`)
      continue
    }
    if (!reason) {
      fix(`${what}: no reason given`)
      continue
    }
    const check = r.check.trim()
    const current = check ? checks.find((c) => c.id === check) : undefined
    if (check && !current) fix(`${what}: "${check}" isn't one of this turn's checks; not linked`)
    // The finding answers a claim. Separately require the action that needed that answer now.
    // A conversation can still lead to visible proof in passing, judged from the finished narration at close.
    const action = passageText(r.action)
    const cited =
      action &&
      input
        .split(/“[^”]*”|"[^"]*"/)
        .some((part) => part.split(/(?<=[.!?])\s+|\n/).some((sentence) => !sentence.includes('?') && passageText(sentence) === action))
    // Testing an effect can succeed without resolving its cause. The director must identify
    // the actual dependency when setting the stakes, before proposing a private finding.
    if (current && (!current.dependency || current.dependency !== name)) {
      fix(`${what}: check "${check}" did not identify this claim as necessary to its stakes`)
      continue
    }
    if (!current && !cited) {
      fix(`${what}: no current check or unquoted action cited`)
      continue
    }
    const base = {
      result,
      reason: situationLine(reason, `${what}'s reason`, MOMENT_WORDS, fix),
      ...(current && { check })
    }
    if (name === 'new' || name === 'said') {
      const says = r.says.trim()
      const passage = passages.get(r.at.trim().replace(/^\[|\]$/g, ''))
      if (!says) fix(`${what}: no words given for it`)
      else if (says.split(/\s+/).length > NEW_FACT_WORDS) fix(`${what}: over ${NEW_FACT_WORDS} words`)
      else if (
        !passage
          ?.split(/(?<=[.!?])\s+/)
          .some(
            (clause) => quotedIn(says, clause) && negated(clause) === negated(says) && !/\b(if|unless)\b/i.test(clause.replace(says, ''))
          )
      )
        fix(`${what}: "${says}" wasn't said in the cited passage`)
      else if ([...gathered.outcomes, ...out].some((x) => passageText(x.text) === passageText(says)))
        fix(`${what}: that claim already has a reference`)
      else if (secrets.some((t) => sharedWords(says, t) >= DETAIL_SECRET_WORDS)) fix(`${what}: it says a secret`)
      else out.push({ ref: `said.${scene.turns.length + 1}.${out.length + 1}`, text: says, ...base })
      continue
    }
    const item = gathered.outcomes.find((o) => o.ref === name || o.ref === `rumor.${name}` || o.entry?.id === name)
    if (!item) fix(`${what}: not one of the rumors tied to this turn`)
    else if (item.kind !== 'rumor') fix(`${what}: a fact, not a rumor`)
    else if (item.settled) fix(`${what}: settled already; it stays as it was`)
    else if (out.some((x) => x.ref === item.ref)) continue
    else
      out.push({
        ref: item.ref,
        text: item.text,
        ...(item.entry && { entry: item.entry.id, version: item.entry.version }),
        ...base
      })
  }
  return out
}

/**
 * Words planned for some of those present and not the rest (knowledge pool design §7, Milestone 6.6 task 4b): the
 * player whispering to one person, or someone taking another aside. Who says them is the player or someone present;
 * those it is for are people present or the player, never the one saying it. One for no one is dropped.
 */
export function validatePrivate(content: Pack, state: GameState, raw: RawScenePlan['private'], fix: (why: string) => void): Private[] {
  const scene = state.scene!
  const person = (w: string) => {
    const t = w.trim().toLowerCase()
    return t === 'player' || t === 'you' || t === state.player.name.toLowerCase() ? 'player' : presentId(content, scene, w)
  }
  return raw.flatMap((p) => {
    const who = person(p.who)
    if (!who) return (fix(`dropped private words by "${p.who}": not present`), [])
    const to = [...new Set(p.to.flatMap((x) => person(x) ?? (fix(`private words by ${who}: dropped "${x}", not present`), [])))].filter(
      (x) => x !== who
    )
    if (to.length === 0) return (fix(`dropped private words by ${who}: meant for no one present`), [])
    return [{ who, to, what: situationLine(p.what, `${who}'s private words`, MOMENT_WORDS, fix) }]
  })
}

/**
 * How long a turn took (time and travel §2, Milestone 6 task 2): the director's word, matched to the ruleset's
 * durations without regard to case or a final full stop. A missing word is the shortest without comment; an unknown
 * one is the shortest too, and corrected, since the LLM judges in words and the game owns the minutes.
 */
export function turnTime(r: Pick<Ruleset, 'clock'>, written: string, fix: (why: string) => void = () => {}): TurnTime {
  const shortest = r.clock.durations[0]!
  const said = written
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '')
  if (!said) return { word: shortest.word, minutes: shortest.minutes }
  const found = r.clock.durations.find((d) => d.word.toLowerCase() === said)
  if (!found) fix(`time "${written.trim()}" isn't a duration word; took ${shortest.word}`)
  const d = found ?? shortest
  return { word: d.word, minutes: d.minutes }
}

/** The pressures played live, as the turn keeps them (`Turn.live`), so the next turns' gathering sees them. */
export const liveRecords = (plan: Pick<ScenePlan, 'pressures'>): LiveRecord[] =>
  plan.pressures.map((p) => ({ who: p.who, kind: p.kind, ref: p.ref }))

/**
 * The checked scene plan as the turn's plan: the people in focus as its speakers, what they want as their intent, a
 * live secret as what they keep. Applying the turn, settling the checks, the bookkeeper and the trace read them.
 */
export function sceneView(plan: ScenePlan): TurnPlan {
  const moments = new Map(plan.moments.map((m) => [m.who, m]))
  return {
    ...plan,
    speakers: plan.focus.map((id) => {
      const m = moments.get(id)
      const secret = plan.pressures.find((p) => p.who === id && p.kind === 'secret')
      return {
        id,
        intent: m?.wants ?? '',
        ...(m?.feels && { feels: m.feels }),
        ...(secret && { hiding: secret.text, approach: secret.approach ?? 'deflect', kept: [secret.ref] })
      }
    })
  }
}

/**
 * The plan when the director's reply can't be read: the game's own, at no extra call. Whoever spoke last turn, else everyone present up to the cap, is in focus, wanting to answer what
 * was asked; nothing is live and nothing is drawn on.
 */
export function sceneFallback(content: Pack, state: GameState, gathered: Gathered): ScenePlan {
  const scene = state.scene!
  const last = scene.turns.at(-1)?.speakers ?? []
  const present = Object.keys(gathered.options)
  const focus = (last.filter((id) => present.includes(id)).length > 0 ? last.filter((id) => present.includes(id)) : present).slice(
    0,
    MAX_SPEAKERS
  )
  return {
    pipeline: 'scene',
    player_action: { doing: '', uncertain: false },
    checks: [],
    focus,
    moments: focus.map((who) => ({ who, lands: '', wants: 'to answer what was asked' })),
    pressures: [],
    pools: {},
    stakes: '',
    walk_ons: [],
    leaves: [],
    end_scene: false,
    avoid: [],
    time: turnTime(content.ruleset, '')
  }
}

/**
 * A scene plan in read-out lines, for the logs, the bench report and Turn details (task 4): the moment for each person
 * in focus, what pressed live, the facts and details they could draw on, the stakes, and who leaves.
 */
export function scenePlanLines(plan: ScenePlan, nameOf: (id: string) => string): string[] {
  const named = (id: string) => (id === 'player' ? 'the player' : nameOf(id))
  const pressure = (p: LivePressure) =>
    p.kind === 'secret'
      ? `secret \`${p.ref}\`${p.approach ? ` (${p.approach})` : ''}${p.touched ? `, touched by “${p.touched}”` : ''}`
      : `tie with ${named(p.ref)}`
  return [
    ...plan.moments.map(
      (m) =>
        `${nameOf(m.who)}${plan.addressed?.includes(m.who) ? ' (addressed)' : ''}: ${m.lands || '(answers the player)'}${m.wants ? `; wants ${m.wants}` : ''}${m.feels ? ` (feels ${m.feels.shade} ${m.feels.intensity})` : ''}`
    ),
    ...plan.pressures.map((p) => `Underneath, ${nameOf(p.who)}: ${pressure(p)}`),
    ...Object.entries(plan.pools).map(
      ([who, pool]) =>
        `${nameOf(who)} may draw on: ${pool.map((f) => (f.source === 'plan' ? `“${f.text}” (detail)` : `\`${f.id}\``)).join(', ')}`
    ),
    plan.stakes && `Stakes: ${plan.stakes}`,
    plan.leaves.length > 0 && `Leaving: ${plan.leaves.map(nameOf).join(', ')}`,
    plan.end_scene && 'Ends the scene'
  ].filter((x): x is string => !!x)
}
