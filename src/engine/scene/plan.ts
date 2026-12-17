import { z } from 'zod'
import { tellApplies } from './gather'
import { secretsOf, type GameState } from '@engine/state'
import { characterById, locationById, type Pack } from '@engine/pack'
import { readFeeling, type Feeling } from '@engine/characters'
import type { Ruleset } from '@engine/rules'
import { feelingsNow, isReading, readingDifficulty, shown } from './feelings'
import {
  MAX_CHECKS,
  PlannedCheckSchema,
  difficultyNamed,
  presentId,
  skillNamed,
  text,
  type TurnPlan,
  type PlannedCheck,
  type Read
} from './planShape'

/**
 * The checks every plan goes through (Milestone 5 task 9: what the situation plan's validator shared with the scene
 * plan's, kept when the situation pipeline went): felt feelings eased, the player's checks, checks against the ruleset,
 * walk-ons, departures, and the plan settled once its checks are rolled.
 */

/** Something new a move brings in, at most this many words: a price, a time, a plan; never a line of dialogue. */
export const NEW_FACT_WORDS = 25

/** A feeling as the director writes it (npc design §7): a shade, its family when the shade has several, an intensity, and why. */
export const RawFeelsSchema = z.object({
  shade: text,
  family: text.optional(),
  intensity: z.union([z.number(), z.string()]).catch(0),
  reason: text.optional()
})

/** How far a felt feeling may ease in one turn, within its family. */
const EASE_PER_TURN = 1

/**
 * A feeling the director gave someone, checked (`readFeels`) and eased: it eases at most one step a turn (decided
 * 2026-11-16, user, after the end-of-Milestone-4 bench run 2: the director took a heavy masker's composure for calm
 * and dropped her panic from 5 to 3 in one turn, so her mask could never break). Within the same family only: a
 * feeling of another family is something new.
 */
export function feltNow(
  content: Pack,
  state: GameState,
  who: string,
  raw: z.infer<typeof RawFeelsSchema> | undefined,
  fix: (why: string) => void
): { feels?: Feeling } {
  const read = readFeels(content.ruleset, who, raw)
  if (read.problem) fix(read.problem)
  if (!read.feels) return {}
  const before = state.scene!.moods[who]
  const floor = before && before.family === read.feels.family ? before.intensity - EASE_PER_TURN : 0
  if (read.feels.intensity < floor) {
    fix(`${who}'s ${read.feels.family} eases at most ${EASE_PER_TURN} a turn: ${floor}, not ${read.feels.intensity}`)
    return { feels: { ...read.feels, intensity: floor } }
  }
  return { feels: read.feels }
}

/**
 * A feeling from the plan, checked against the ruleset (npc design §7): an unknown shade, a family the shade isn't
 * listed under, or no intensity is refused with a correction, and the character's feeling from before carries.
 *
 * Two slips are read rather than refused (Milestone 6.5 task 4, 2026-12-06: 69 refusals in m65-task4-fixes, twice the
 * baseline, nearly all a family's name where a shade belongs, so the director's change of feeling was lost):
 * - a family's name ("fear") takes that family's shade whose typical range holds the intensity, else the nearest;
 * - a shade under one family only, named with the wrong family, takes its own family.
 * Each is a correction, counted as before.
 */
function readFeels(r: Ruleset, who: string, raw: z.infer<typeof RawFeelsSchema> | undefined): { feels?: Feeling; problem?: string } {
  if (!raw || (!raw.shade.trim() && !raw.intensity)) return {}
  const read = readFeeling(r, raw)
  if ('feeling' in read) return { feels: read.feeling }
  const fixed = familyAsShade(r, raw) ?? wrongFamily(r, raw)
  if (fixed) {
    const again = readFeeling(r, fixed.raw)
    if ('feeling' in again) return { feels: again.feeling, problem: `${who}'s feeling: ${fixed.why}` }
  }
  return { problem: `${who}'s feeling: ${read.problem}; their feeling from before carries` }
}

type RawFeels = z.infer<typeof RawFeelsSchema>

const intensityOf = (raw: RawFeels): number =>
  typeof raw.intensity === 'number' ? raw.intensity : Number(String(raw.intensity ?? '').trim())

/** A family's name written as the shade: the family's shade whose typical range holds the intensity, else the nearest. */
function familyAsShade(r: Ruleset, raw: RawFeels): { raw: RawFeels; why: string } | undefined {
  const pool = r.people.emotions
  const written = normalize(raw.shade)
  const family = pool.families.find((f) => normalize(f.id) === written || normalize(f.name) === written)
  if (!family) return undefined
  const intensity = intensityOf(raw)
  if (!Number.isInteger(intensity)) return undefined
  const shades = pool.shades.filter((s) => s.families.includes(family.id))
  const distance = (s: (typeof shades)[number]) =>
    intensity < s.intensity[0] ? s.intensity[0] - intensity : intensity > s.intensity[1] ? intensity - s.intensity[1] : 0
  const shade = [...shades].sort((a, b) => distance(a) - distance(b))[0]
  if (!shade) return undefined
  return {
    raw: { ...raw, shade: shade.word, family: family.id },
    why: `"${raw.shade.trim()}" is a family, not a shade; read as ${shade.word} at ${intensity}`
  }
}

/** A shade under one family only, named with another family: its own family. */
function wrongFamily(r: Ruleset, raw: RawFeels): { raw: RawFeels; why: string } | undefined {
  const shade = r.people.emotions.shades.find((s) => normalize(s.word) === normalize(raw.shade))
  if (!shade || shade.families.length !== 1 || !raw.family?.trim()) return undefined
  return {
    raw: { ...raw, family: shade.families[0]! },
    why: `"${shade.word}" isn't listed under "${raw.family.trim()}"; read under ${shade.families[0]}`
  }
}

const normalize = (s: string) => s.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')

/**
 * The player's checks: the player reads only the person they are trying to read
 * (`action.reading`), and otherwise rolls only for an uncertain attempt. `felt` and `plan` (its walk-ons) say how much
 * each feeling shows, since reading through a mask is in doubt whatever the player is doing.
 */
export function playerChecks(
  content: Pack,
  state: GameState,
  given: PlannedCheck[],
  action: { uncertain: boolean; reading?: string },
  felt: Record<string, Feeling>,
  plan: Pick<TurnPlan, 'walk_ons'>,
  fix: (why: string) => void
): PlannedCheck[] {
  let checks = given
  const reading = action.reading
  // The player reads only the person they are trying to read (manual run of 2026-11-19: a plain question got a read
  // of the one who answered it, at odds only a natural 20 could beat, and the dice line told the player she was hiding
  // something). Noticing without trying is a companion's read.
  const unasked = checks.filter((c) => c.who === 'player' && c.target && isReading(content.ruleset, c) && c.target !== reading)
  if (unasked.length > 0) {
    fix(`dropped ${unasked.map((c) => c.id).join(', ')}: the player isn't trying to read ${unasked.map((c) => c.target).join(', ')}`)
    checks = checks.filter((c) => !unasked.includes(c))
  }
  // Talking and asking aren't in doubt; a roll for the player belongs to an attempt (round 0, F4). Reading someone
  // through their mask is the exception: whatever the player is doing, whether they see what the mask hides is in doubt
  // (milestone 4b; found by the end-of-Milestone-4 bench, where 9 reading checks were dropped). Only while the mask
  // hides something: a feeling that shows less than it is felt.
  const throughMask = (c: PlannedCheck) => {
    if (!c.target || !isReading(content.ruleset, c)) return false
    const f = felt[c.target]
    const s = f && shown(content, state, c.target, f, plan)
    return !!f && !!s && s.visibility < f.intensity
  }
  if (!action.uncertain && checks.some((c) => c.who === 'player' && !throughMask(c))) {
    fix('dropped the player check: the player action is not an uncertain attempt')
    checks = checks.filter((c) => c.who !== 'player' || throughMask(c))
  }
  return checks
}

/**
 * The plan's checks against the scene and the ruleset: who rolls (the player or someone
 * present), a skill and a difficulty that exist, at most `MAX_CHECKS`, and a reading check's difficulty set by the
 * target's masking (npc design §7). `felt`: what each person feels this turn, for that difficulty.
 */
export function validateChecks(
  content: Pack,
  state: GameState,
  raw: z.infer<typeof PlannedCheckSchema>[],
  felt: Record<string, Feeling>,
  fix: (why: string) => void
): PlannedCheck[] {
  const scene = state.scene!
  const checks: PlannedCheck[] = []
  const r = content.ruleset
  for (const c of raw) {
    const who =
      normalize(c.who) === 'player' || normalize(c.who) === normalize(state.player.name) ? 'player' : presentId(content, scene, c.who)
    const skill = skillNamed(r, c.skill)
    let difficulty = difficultyNamed(r, c.difficulty)
    // A reading check reads someone present (npc design §7): the game sets its difficulty from their masking.
    const named = c.target?.trim()
    let target = named ? presentId(content, scene, named) : undefined
    if (named && !target) fix(`check "${c.id}": "${named}" can't be read here; it has no target`)
    if (target && target === who) {
      fix(`check "${c.id}": ${who} can't read themselves; it has no target`)
      target = undefined
    }
    // Since milestone 4c the director is asked to leave it out; one it gives anyway is corrected when it differs.
    if (target && skill === r.people.reading.skill) {
      const set = readingDifficulty(r, characterById(content, target)!, felt[target])
      if (difficulty && set !== difficulty) fix(`check "${c.id}": reading ${target} is ${set}, not ${difficulty}, by their masking`)
      difficulty = difficultyNamed(r, set)
    }
    if (!who) fix(`dropped check "${c.id}": "${c.who}" is not present`)
    else if (!skill) fix(`dropped check "${c.id}": no skill "${c.skill}"`)
    else if (!difficulty) fix(`dropped check "${c.id}": no difficulty "${c.difficulty}"`)
    else if (checks.length >= MAX_CHECKS) fix(`dropped check "${c.id}": at most ${MAX_CHECKS}`)
    else if (checks.some((x) => x.id === c.id)) fix(`dropped duplicate check "${c.id}"`)
    else {
      checks.push({
        id: c.id,
        who,
        skill,
        difficulty,
        ...(target && { target }),
        stakes: c.stakes,
        ...(c.cost?.trim() && { cost: c.cost.trim() }),
        ...(c.edge && { edge: c.edge })
      })
    }
  }
  return checks
}

/** The plan's walk-ons: only those at the place now. */
export function validateWalkOns(
  content: Pack,
  state: GameState,
  raw: { id: string; line: string }[],
  fix: (why: string) => void
): TurnPlan['walk_ons'] {
  const scene = state.scene!
  const location = locationById(content, scene.locationId)!
  return raw.flatMap((w) => {
    const card = location.walkOns.find(
      (x) => scene.walkOns.includes(x.id) && [x.id, x.label, x.name ?? ''].some((n) => normalize(n) === normalize(w.id))
    )
    if (!card) {
      fix(`dropped walk-on "${w.id}": not here`)
      return []
    }
    return [{ id: card.id, line: w.line }]
  })
}

/**
 * The plan's departures: only people present, and never a party member. Anyone else may walk out for any reason the
 * director gives (Milestone 6.5); a party member leaving is a bigger change, with stricter rules, in Milestone 7.
 */
export function validateLeaves(content: Pack, state: GameState, raw: string[], fix: (why: string) => void): string[] {
  const scene = state.scene!
  return raw.flatMap((l) => {
    const id = presentId(content, scene, l)
    if (!id) fix(`ignored departure of "${l}": not present`)
    else if (state.party.includes(id)) fix(`ignored departure of "${l}": in the player's party`)
    return id && !state.party.includes(id) ? [id] : []
  })
}

/** A character's lie that failed (the ruleset's `people.lying` skill): code says what it looks like (Milestone 6.5 task 4). */
export const failedLie = (r: Ruleset, check: PlannedCheck): boolean =>
  check.who !== 'player' && !!r.people.lying && check.skill === r.people.lying.skill && check.result?.degree === 'failure'

/**
 * The plan once its checks are rolled. A kept secret's tell is given to the writer the first time in a scene, or again
 * when someone else's check this turn succeeded (they were looking closely); otherwise the secret is kept without
 * showing. A failed lie always shows its tell: the secret's, or the card's way of lying when the secret has none. A
 * reading check that succeeded sees through to what its target feels.
 */
export function settlePlan(content: Pack, state: GameState, plan: TurnPlan, input = ''): TurnPlan {
  const scene = state.scene!
  const passed = new Set(plan.checks.filter((c) => c.result && c.result.degree !== 'failure').map((c) => c.id))
  const speakers = plan.speakers.map((s) => {
    if (!s.kept?.length) return s
    const pressure = plan.pressures.find((p) => p.who === s.id && p.kind === 'secret')
    const lied = plan.checks.some((c) => c.who === s.id && failedLie(content.ruleset, c))
    if (!pressure || (!lied && !tellApplies(content, state, pressure, input))) return s
    const secrets = s.kept
    const watched = plan.checks.some((c) => c.who !== s.id && passed.has(c.id))
    const first = secrets.some((id) => !scene.tells.includes(id))
    const card = characterById(content, s.id)
    // A keeping record's tell; someone keeping a secret they learned has no record, so a failed lie shows their lying voice.
    const tells = (card ? secretsOf(content, state, card) : []).filter((x) => secrets.includes(`${s.id}.${x.id}`)).map((x) => x.tell)
    if (lied) return { ...s, tell: tells.length > 0 ? tells.join('; ') : card!.voice.shifts.lying }
    return (first || watched) && tells.length > 0 ? { ...s, tell: tells.join('; ') } : s
  })
  // A reading check that succeeded sees through to what the target feels (npc design §7): the writer may show the
  // reader noticing it, and the reader's end-of-scene memory may hold it.
  const felt = feelingsNow(state, plan)
  // Since milestone 4c the reader also sees that something is hidden when the one read is keeping a secret, never what.
  const reads: Read[] = plan.checks.flatMap((c) => {
    const hiding = !!plan.speakers.find((s) => s.id === c.target)?.kept?.length
    return c.target && c.skill === content.ruleset.people.reading.skill && passed.has(c.id) && felt[c.target]
      ? [{ by: c.who, target: c.target, feeling: felt[c.target]!, ...(hiding && { hiding }) }]
      : []
  })
  return { ...plan, speakers, ...(reads.length > 0 && { reads }) }
}
