import type { Pack } from '@engine/pack'
import { currentFlags, type FlagRecord } from '@engine/review'
import {
  buildBriefs,
  buildRewritePrompt,
  buildSceneWriterPrompt,
  gatherScene,
  parseReply,
  parseScenePlan,
  sceneSpeakers,
  sceneView,
  settlePlan,
  settleRewrite,
  turnLore,
  type TurnLlm,
  type TurnPlan,
  turnPlanOf,
  usageOf,
  validateScenePlan,
  writerChecks
} from '@engine/scene'
import type { GameState } from '@engine/state'
import { nameFrom, type Beat } from '@engine/state'
import type { TurnRecord } from '@platform/logs'
import { replyText, type Prompt } from '@engine/core'
import { promptOf, sections, type SessionLog } from '@platform/logs'
import { scenarioContent, scenarioState } from '../bench/scenario'
import { namer, sceneLocation } from './load'
import { toScenario } from './scenario'

/**
 * Writer replay (Milestone 5 task 8, decided 2026-11-24, user): a logged scene turn's writer prompt rebuilt from the
 * current code and pack, over the director's plan as it was played, and only the writer called again. A writing change
 * is read on the same moment several times, for a few writer calls, instead of a scored bench run; the bench stays for
 * checkpoints. The plan is held fixed, so what changes is the writer's doing.
 */

/** The writer call the replay makes: the turn's own, without streaming to anyone. */
export type Write = TurnLlm['write']

export interface Echo {
  /** 1-based beat in the sample. */
  beat: number
  /** The heading of the prompt section the words are shared with ("## Vex", "# The place's details"). */
  section: string
  /** The words both share, as the prompt has them. */
  shared: string[]
}

/** What the player would have seen of one draft under one set of checks: the draft, or its rewrite as salvaged. */
export interface Branch {
  /** What the checks sent back; empty when the draft was shown as written. */
  problems: string[]
  /** The beats shown: the draft's, or the rewrite's that the remaining problems left standing. */
  beats: Beat[]
  /** Problems still in the rewrite, salvaged around. */
  remaining: string[]
  rewritten: boolean
  error?: string
}

export interface Sample {
  beats: Beat[]
  /** What the turn's code checks found: in play, these would have spent the turn's rewrite. */
  problems: string[]
  echoes: Echo[]
  gestures: number
  ms: number
  error?: string
  /**
   * Milestone 6.5 revision 1C: the same draft taken through play's rewrite path twice, with every check and with the
   * recitation check left out, so what changes is only what that check sends back.
   */
  recitation?: { with: Branch; without: Branch }
}

/** What a replay compares on each draft, beyond reading it (Milestone 6.5 revision 1C). */
export interface Compare {
  /** Run each draft through the rewrite path with and without the recitation check. */
  recitation?: boolean
}

export interface Replay {
  session: string
  turn: number
  input: string
  /** Why the turn wasn't replayed (it was played on another pipeline), when it wasn't. */
  skipped?: string
  /** Prompt sections that differ from the logged prompt, by heading: what the current code and pack changed. */
  drift: { changed: string[]; gone: string[] }
  /** The logged prompt was sent as it was, not rebuilt: the "before" of a change, on any checkout. */
  asLogged?: boolean
  /** How many facts on hand had what they're for. */
  factsFor?: number
  /** The plan was validated again from the director's logged reply, with what the current code corrected. */
  replanned?: { corrections: string[] }
  played: Beat[]
  /** Flags on the played turn: by beat, and `0` for the turn as a whole. */
  flags: Map<number, string[]>
  samples: Sample[]
}

const heading = (section: string): string => {
  const first = section.split('\n', 1)[0]!.trim()
  return first.startsWith('#') ? first : '(no heading)'
}

/** Which sections of the rebuilt prompt aren't in the logged one, and which logged ones are gone. */
export function promptDrift(rebuilt: Prompt, logged: Prompt): Replay['drift'] {
  const parts = (p: Prompt) => [...sections(p.system), ...sections(p.user)]
  const now = parts(rebuilt)
  const was = parts(logged)
  const before = new Set(was)
  const after = new Set(now)
  return { changed: now.filter((s) => !before.has(s)).map(heading), gone: was.filter((s) => !after.has(s)).map(heading) }
}

const STOP = new Set(
  'that this with from they them their there then than have been were what when where which while your yours into onto over just only some more most very much also even back down still about after before again other each such like will would could should does done here know says said tell told make made take took look looks away round around without'.split(
    ' '
  )
)
/** Content words, roughly stemmed, so "walking" meets "walks" and "knuckles" meets "knuckle". */
const stems = (text: string): Map<string, string> => {
  const out = new Map<string, string>()
  for (const raw of text.toLowerCase().match(/[\p{L}']+/gu) ?? []) {
    const word = raw.replace(/'s$|'/g, '')
    if (word.length < 4 || STOP.has(word)) continue
    out.set(word.replace(/(?:ing|ed|es|s)$/, ''), raw)
  }
  return out
}

/**
 * Beats that share three or more content words with one line of the prompt: a habit, a sample line or a note carried
 * into the prose. A reading aid, not a check: a fact used as asked shares words too. Lines holding the player's words
 * or an earlier beat of the scene are left out, since answering them is the point.
 */
export function echoesOf(beats: Beat[], prompt: Prompt, leaveOut: string[]): Echo[] {
  const lines: Array<{ section: string; words: Map<string, string> }> = []
  for (const part of [...sections(prompt.system), ...sections(prompt.user)]) {
    const section = heading(part)
    if (/the player says or does/i.test(section)) continue
    for (const line of part.split('\n')) {
      if (leaveOut.some((t) => t.length > 0 && line.includes(t))) continue
      lines.push({ section, words: stems(line) })
    }
  }
  const echoes: Echo[] = []
  beats.forEach((beat, i) => {
    const own = stems(beat.text)
    let best: Echo | undefined
    for (const line of lines) {
      const shared = [...own.keys()].filter((w) => line.words.has(w)).map((w) => line.words.get(w)!)
      if (shared.length >= 3 && shared.length > (best?.shared.length ?? 0)) best = { beat: i + 1, section: line.section, shared }
    }
    if (best) echoes.push(best)
  })
  return echoes
}

/**
 * The director's logged reply validated again by the current code (2026-12-07): what the game gathers and what
 * validation keeps or drops, so a change there is tried on the plan it would make, without a new director call. The
 * rolls stay as played: the logged checks, with their results, replace the new plan's.
 */
export function replanned(
  content: Pack,
  state: GameState,
  log: SessionLog,
  turn: TurnRecord,
  logged: TurnPlan
): { plan: TurnPlan; corrections: string[] } {
  const call = log.calls.get(turn.director.callId)
  if (!call) throw new Error(`${log.session.id} turn ${turn.turn}: the logged director call is missing, so it can't be replanned.`)
  const raw = parseScenePlan(replyText(call.reply))
  if (!raw) throw new Error(`${log.session.id} turn ${turn.turn}: the logged director reply isn't a scene plan.`)
  const lore = turnLore(content, state, turn.input)
  const gathered = gatherScene(content, state, turn.input, lore, buildBriefs(content, state, turn.input, lore))
  const checked = validateScenePlan(content, state, raw, gathered, turn.input)
  const plan = { ...sceneView(checked.plan), checks: logged.checks, ...(logged.reads && { reads: logged.reads }) }
  return { plan: settlePlan(content, state, plan, turn.input), corrections: checked.corrections }
}

/**
 * What each fact on hand is for, from a file (`--facts-for`), for logs whose director didn't give it (before Milestone
 * 6.5 task 5): `{ "<session>#<turn>#<fact id>": "someone asks what she does" }`. It was task 5's wording test.
 */
export interface FactsWording {
  factsFor?: Record<string, string>
}

/** The plan with what each fact is for, from `--facts-for`, where the file gives it for this turn. */
export function withFactsFor(plan: TurnPlan, session: string, turn: number, given: Record<string, string>): TurnPlan {
  const pools = Object.fromEntries(
    Object.entries(plan.pools).map(([who, facts]) => [
      who,
      facts.map((f) => {
        const why = given[`${session}#${turn}#${f.id}`]
        return why ? { ...f, for: why } : f
      })
    ])
  )
  return { ...plan, pools }
}

/**
 * Replays one logged turn's writer `samples` times: on the prompt rebuilt from the current code and pack, or with
 * `asLogged` on the logged prompt itself, so a change's "before" needs no older checkout.
 */
export async function replayTurn(
  content: Pack,
  log: SessionLog,
  n: number,
  write: Write,
  samples: number,
  flags: FlagRecord[] = log.flags,
  asLogged = false,
  replan = false,
  wording: FactsWording = {},
  compare: Compare = {}
): Promise<Replay> {
  const turn = log.turns[n - 1]
  if (!turn) throw new Error(`${log.session.id} has ${log.turns.length} turns; there is no turn ${n}.`)
  const own = [...currentFlags(flags.filter((f) => f.turnSession === log.session.id && f.turnId === turn.turnId)).values()]
  const byBeat = new Map<number, string[]>()
  for (const f of own)
    byBeat.set(f.beat ?? 0, [...(byBeat.get(f.beat ?? 0) ?? []), `${f.flag.rating}${f.flag.note ? `: ${f.flag.note}` : ''}`])
  const base: Replay = {
    session: log.session.id,
    turn: n,
    input: turn.input,
    drift: { changed: [], gone: [] },
    played: turn.beats.map((b) => b.beat),
    flags: byBeat,
    samples: []
  }
  const loggedPlan = turnPlanOf(turn.director.plan)
  if (!loggedPlan)
    return { ...base, skipped: `played on the ${turn.director.pipeline ?? 'situation'} pipeline; only scene turns can be replayed` }

  const scenario = toScenario(log, n, flags)
  const played = scenarioContent(content, scenario)
  // As the turn did: whoever the player's words name is known by name from this turn's prompts on.
  const state = nameFrom(played, scenarioState(played, scenario), [turn.input])
  if (asLogged && replan) throw new Error("--as-logged sends the logged prompt; it can't also be replanned.")
  const again = replan ? replanned(played, state, log, turn, loggedPlan) : undefined
  const planned = again?.plan ?? loggedPlan
  const plan = wording.factsFor ? withFactsFor(planned, log.session.id, n, wording.factsFor) : planned
  const call = log.calls.get(turn.writer.callId)
  if (asLogged && !call) throw new Error(`${log.session.id} turn ${n}: the logged writer call is missing, so it can't be sent as logged.`)
  const rebuilt = buildSceneWriterPrompt(played, state, plan, turn.input)
  const prompt = asLogged ? promptOf(log, call!) : rebuilt
  const drift = call ? promptDrift(rebuilt, promptOf(log, call)) : { changed: ['(the logged writer call is missing)'], gone: [] }
  const speakers = sceneSpeakers(played, state)
  const check = writerChecks(played, state, plan, turn.input)
  const unrecited = writerChecks(played, state, plan, turn.input, { recitation: false })
  const earlier = (state.scene?.turns ?? []).flatMap((t) => t.beats.map((b) => b.text))

  const one = async (): Promise<Sample> => {
    const started = Date.now()
    try {
      const reply = await write(
        prompt,
        () => {},
        () => {}
      )
      const draft = replyText(reply)
      const parsed = parseReply(draft, speakers)
      const problems = check(parsed)
      // As a turn does (`runTurn`): one rewrite told what to fix, checked again, and salvaged around what's still wrong.
      const branch = async (checks: typeof check, found: ReturnType<typeof check>): Promise<Branch> => {
        if (found.length === 0) return { problems: [], beats: parsed.beats, remaining: [], rewritten: false }
        const fixes = found.map((p) => p.fix)
        try {
          const rewrite = parseReply(
            replyText(
              await write(
                buildRewritePrompt(prompt, draft, fixes),
                () => {},
                () => {}
              )
            ),
            speakers
          )
          const remaining = checks(rewrite)
          const settled = settleRewrite(rewrite, remaining)
          return {
            problems: fixes,
            beats: settled.kept.map((i) => settled.parsed.beats[i]!),
            remaining: remaining.map((p) => p.fix),
            rewritten: true
          }
        } catch (error) {
          return { problems: fixes, beats: [], remaining: [], rewritten: true, error: (error as Error).message }
        }
      }
      let recitation: Sample['recitation']
      if (compare.recitation) {
        const without = unrecited(parsed)
        const withBranch = await branch(check, problems)
        // The same problems send back the same rewrite: one call stands for both, as play would make only one.
        const same = JSON.stringify(without.map((p) => p.fix)) === JSON.stringify(problems.map((p) => p.fix))
        recitation = { with: withBranch, without: same ? withBranch : await branch(unrecited, without) }
      }
      return {
        beats: parsed.beats,
        problems: problems.map((p) => p.fix),
        echoes: echoesOf(parsed.beats, prompt, earlier),
        gestures: usageOf(played, parsed.beats).gestures.length,
        ms: Date.now() - started,
        ...(recitation && { recitation })
      }
    } catch (error) {
      return { beats: [], problems: [], echoes: [], gestures: 0, ms: Date.now() - started, error: (error as Error).message }
    }
  }
  return {
    ...base,
    drift,
    ...(asLogged && { asLogged }),
    factsFor: Object.values(plan.pools)
      .flat()
      .filter((f) => f.for).length,
    ...(again && { replanned: { corrections: again.corrections } }),
    samples: await Promise.all(Array.from({ length: samples }, one))
  }
}

/**
 * A spread of scene turns from many sessions, flagged or not, for checking that a writing change holds beyond the turns
 * it was tuned on (decided 2026-11-24, user: prompts must work for any character, place and situation). In a seeded
 * order, places take turns first, then sessions within a place, so a run set mostly in one place still yields the
 * others early; a session gives a second turn only once every session has given one.
 */
export function sampleTurns(logs: SessionLog[], count: number, seed = 1): Array<{ log: SessionLog; turn: number }> {
  let state = seed >>> 0 || 1
  const next = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32
  const shuffle = <T>(xs: T[]): T[] => {
    const out = [...xs]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      ;[out[i], out[j]] = [out[j]!, out[i]!]
    }
    return out
  }
  const shuffled = shuffle(
    logs
      .map((log) => ({ log, turns: shuffle(log.turns.filter((t) => turnPlanOf(t.director.plan)).map((t) => t.turn)) }))
      .filter((p) => p.turns.length > 0)
  )
  const placeOf = (p: (typeof shuffled)[number]) => sceneLocation(p.log, p.log.turns.find((t) => t.turn === p.turns[0])!.sceneId) ?? ''
  const byPlace = new Map<string, typeof shuffled>()
  for (const p of shuffled) byPlace.set(placeOf(p), [...(byPlace.get(placeOf(p)) ?? []), p])
  const groups = [...byPlace.values()]
  const pools: typeof shuffled = []
  for (let i = 0; pools.length < shuffled.length; i++) for (const g of groups) if (g[i]) pools.push(g[i]!)
  const picked: Array<{ log: SessionLog; turn: number }> = []
  for (let round = 0; picked.length < count && pools.some((p) => p.turns.length > round); round++) {
    for (const p of pools) if (picked.length < count && p.turns[round] !== undefined) picked.push({ log: p.log, turn: p.turns[round]! })
  }
  return picked
}

/** The turns a replay takes from a session when none is named: its scene turns that carry a flag. */
export function flaggedTurns(log: SessionLog, flags: FlagRecord[] = log.flags): number[] {
  const flagged = new Set([...currentFlags(flags.filter((f) => f.turnSession === log.session.id)).values()].map((f) => f.turnId))
  return log.turns.filter((t) => flagged.has(t.turnId)).map((t) => t.turn)
}

export function renderReplays(
  content: Pack,
  replays: Replay[],
  header: { label?: string; model: string; blind?: boolean; seed?: number }
): string {
  const nameOf = namer(content)
  const line = (b: Beat) => (b.kind === 'dialogue' ? `${nameOf(b.speaker)}: "${b.text}"` : `*${b.text}*`)
  // Blind reading (revision plan, "Decision on removal"): the two versions of a draft in a seeded order, the key last.
  // The seed is scrambled first: small seeds start this generator on a run of the same side.
  let coin = Math.imul((header.seed ?? 1) >>> 0 || 1, 2654435761) >>> 0 || 1
  const flip = () => (coin = (coin * 1664525 + 1013904223) >>> 0) / 2 ** 32 < 0.5
  const key: string[] = []
  const out = [
    `# Writer replay${header.label ? `: ${header.label}` : ''}`,
    '',
    `Writer: ${header.model}. Each sample is the writer's draft for the logged plan, before any rewrite.`,
    ''
  ]
  const done = replays.filter((r) => !r.skipped)
  if (done.length > 0) {
    out.push('| Turn | Sample | Beats | Narration | Gestures | Echoes | Would rewrite | Time |', '|---|---|---|---|---|---|---|---|')
    for (const r of done) {
      const narr = r.played.filter((b) => b.kind === 'narration').length
      out.push(`| ${r.session} t${r.turn} | as played | ${r.played.length} | ${narr} | | | | |`)
      r.samples.forEach((s, i) =>
        out.push(
          s.error
            ? `| | ${i + 1} | failed | | | | | ${(s.ms / 1000).toFixed(1)} s |`
            : `| | ${i + 1} | ${s.beats.length} | ${s.beats.filter((b) => b.kind === 'narration').length} | ${s.gestures} | ${s.echoes.length} | ${s.problems.length} | ${(s.ms / 1000).toFixed(1)} s |`
        )
      )
    }
    out.push('')
  }
  const compared = done.flatMap((r) => r.samples.flatMap((s) => (s.recitation ? [s.recitation] : [])))
  if (compared.length > 0) {
    const fired = compared.filter((c) => c.with.problems.length !== c.without.problems.length).length
    const shownText = (b: Branch) => b.beats.map(line).join('\n')
    out.push(
      '## Recitation check, with and without',
      '',
      "Each draft went through play's rewrite path twice: with every check, and with only the recitation check left out.",
      '',
      '| Drafts | Recitation sent one back | Rewrites with | Rewrites without | Shown text differs |',
      '|---|---|---|---|---|',
      `| ${compared.length} | ${fired} | ${compared.filter((c) => c.with.rewritten).length} | ${compared.filter((c) => c.without.rewritten).length} | ${compared.filter((c) => shownText(c.with) !== shownText(c.without)).length} |`,
      ''
    )
  }
  for (const r of replays) {
    out.push(`## ${r.session}, turn ${r.turn}`, '', `> ${r.input}`, '')
    if (r.skipped) {
      out.push(`Not replayed: ${r.skipped}.`, '')
      continue
    }
    const { changed, gone } = r.drift
    if (r.asLogged)
      out.push(
        `Prompt: sent as logged.${changed.length + gone.length > 0 ? ` The current code and pack would change: ${[...new Set([...changed, ...gone])].join(', ')}.` : ''}`,
        ''
      )
    else
      out.push(
        changed.length + gone.length === 0
          ? 'Prompt: the same as the one logged.'
          : `Prompt: rebuilt from the current code and pack; ${[changed.length > 0 && `changed or new: ${changed.join(', ')}`, gone.length > 0 && `gone: ${gone.join(', ')}`].filter(Boolean).join('; ')}.`,
        ''
      )
    if (r.factsFor) out.push(`Facts: ${r.factsFor} with what they're for.`, '')
    if (r.replanned)
      out.push(
        `Plan: validated again from the logged director reply.${r.replanned.corrections.length > 0 ? ` Corrections: ${r.replanned.corrections.join('; ')}.` : ''}`,
        ''
      )
    out.push('### As played', '')
    for (const note of r.flags.get(0) ?? []) out.push(`⚑ the turn: ${note}`)
    r.played.forEach((b, i) => out.push(`${i + 1}. ${line(b)}${(r.flags.get(i + 1) ?? []).map((n) => `  ⚑ ${n}`).join('')}`))
    out.push('')
    r.samples.forEach((s, k) => {
      out.push(`### Sample ${k + 1} (${(s.ms / 1000).toFixed(1)} s)`, '')
      if (s.error) {
        out.push(`The call failed: ${s.error}`, '')
        return
      }
      // Blind, a draft that differs between the versions is left out: unrewritten, it is one of them word for word.
      const differs = (c?: Sample['recitation']) => !!c && c.with.beats.map(line).join('\n') !== c.without.beats.map(line).join('\n')
      if (header.blind && differs(s.recitation)) out.push('The draft is left out while reading blind; it is one of the versions below.')
      else s.beats.forEach((b, i) => out.push(`${i + 1}. ${line(b)}`))
      out.push('')
      if (!(header.blind && differs(s.recitation)))
        for (const e of s.echoes) out.push(`- Beat ${e.beat} shares ${e.shared.map((w) => `"${w}"`).join(', ')} with ${e.section}`)
      const sentBack = header.blind && s.recitation ? [] : s.problems
      for (const p of sentBack) out.push(`- Would be sent back: ${p}`)
      if (s.echoes.length + sentBack.length > 0) out.push('')
      const c = s.recitation
      if (!c) return
      const shown = (b: Branch) => (b.error ? `The rewrite failed: ${b.error}` : b.beats.map((x, i) => `${i + 1}. ${line(x)}`).join('\n'))
      if (shown(c.with) === shown(c.without)) {
        out.push(`Shown either way: ${c.with.rewritten ? 'the same rewrite' : 'the draft'}.`, '')
        return
      }
      const versions: Array<[string, Branch]> = [
        ['with the recitation check', c.with],
        ['without the recitation check', c.without]
      ]
      if (header.blind && flip()) versions.reverse()
      versions.forEach(([which, b], v) => {
        const name = header.blind ? `Version ${v === 0 ? 'X' : 'Y'}` : `Shown ${which}`
        // Blind, nothing beside the text gives the version away: whether it was rewritten, or what was sent back.
        if (header.blind) {
          key.push(`- ${r.session} t${r.turn}, sample ${k + 1}, ${name}: ${which}${b.rewritten ? ', rewritten' : ', the draft'}`)
          out.push(`#### ${name}`, '', shown(b), '')
          return
        }
        out.push(`#### ${name}${b.rewritten ? ' (rewritten)' : ' (the draft)'}`, '', shown(b), '')
        for (const p of b.problems) out.push(`- Sent back: ${p}`)
        for (const p of b.remaining) out.push(`- Still there, salvaged: ${p}`)
        if (b.problems.length + b.remaining.length > 0) out.push('')
      })
    })
  }
  if (key.length > 0) out.push('## Key', '', ...key, '')
  return out.join('\n')
}
