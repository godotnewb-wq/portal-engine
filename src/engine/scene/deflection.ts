import { candidates, type CodexEntry } from '@engine/codex'
import { firstName } from '@engine/core'
import { characterById, type Kept, type Pack } from '@engine/pack'
import { secretById, type GameState } from '@engine/state'
import { type ParsedReply } from './beats'
import { type Problem } from './checks'
import { type LivePressure, type TurnPlan } from './planShape'
import { FUNCTION_WORDS, OWNED_PHRASE_WORDS, plainWords, runs } from './phrases'
import { presentCast } from './sceneText'

/**
 * Deflection (knowledge pool design §10.2, Milestone 6.6 task 3). A keeper who deflects steers away from a secret
 * without saying it, so the writer is given only the entry's safe `topic`. That isn't enough on its own: the rest of the
 * writer's brief can still carry what is kept (a want the director wrote, a fact on hand, a note between two people, a
 * place's news), and so can the prose. Before writing, a sentence of the brief that gives it away is taken out; after
 * writing, a line that gives it away goes back through the one rewrite. Only what is kept this turn is checked, and only
 * against details absent from the scene. A deflecting keeper or narration still cannot repeat a complete answer
 * supplied as a guess.
 */

/**
 * Words too common to give anything away, past `FUNCTION_WORDS` (2026-12-17 writer replay: "that's why", from a
 * conductor's secret, took out the line saying why she wouldn't open the doors). Words under four letters and
 * contractions never count either.
 */
const COMMON = new Set(
  'once ever never still again also even much more most such only very just like want wants know knows said says tell told make made take took come came goes went gone back would could should will been being have here there then than that this them they their what when where which while with into onto from over your yours hers because about after before other another every both either neither nothing something someone anyone everyone thing things time times last first next same well good long little many none keep kept knew'.split(
    ' '
  )
)

/** Clips text for a prompt line. */
const clip = (t: string, n = 160) => (t.length <= n ? t.trim() : `${t.slice(0, n).trimEnd()}…`)

/**
 * What a deflected secret is about, for the writer: its entry's safe `topic` ("something about her money"), never what
 * the entry says (Milestone 6.5 revision, phase 2, decided with the user 2026-12-11; knowledge pool design §10.2, every
 * secret since Milestone 6.6 task 3). Given the whole entry while told to deflect, a fixer asked what was in the case
 * named its contents in 1 of 3 drafts; someone who only steers away needs to know what they're steering away from,
 * not what it holds. The keeper's part and angle can name another secret of theirs ("fetching it for her creditor"),
 * so they stay out too. A lie or a partial truth is built around the content and keeps it. Undefined then, or for an
 * entry with no topic (the pack check requires one for every kept entry).
 */
export function keptAbout(content: Pack, state: GameState, p: LivePressure): string | undefined {
  if (p.kind !== 'secret' || (p.approach ?? 'deflect') !== 'deflect') return undefined
  const topic = secretById(content, state, p.ref)?.entry.topic?.trim()
  return topic ? clip(topic) : undefined
}

/** A secret kept by deflecting this turn, with what would give it away. */
export interface Deflected {
  /** `<keeper>.<record>`. */
  id: string
  keeper: string
  topic: string
  /** Content words of the entry that aren't in its topic, aren't the names of people here and haven't been said on screen. */
  words: Set<string>
  /**
   * The entry's own names nobody has said (a group, a place, someone absent), each whole and with the codex's other
   * names for the same thing ("the Mill" for "Ada Mill Holdings"), as plain words: one alone gives it away. A single word of
   * a longer name is an ordinary word (2026-12-17 replay: the first word of a corporation's name was also the name of the
   * world's magic, and took out place details).
   */
  names: string[]
  /** Runs of the entry's words in a row, as the ownership check reads them, each with at least one of `words`. */
  runs: string[]
  /** Whole protected statements, including those a player may have guessed. */
  answers: string[]
}

/** Everything said or shown on screen in this scene so far, the player's words this turn included. */
function onScreen(state: GameState, input: string): Set<string> {
  const scene = state.scene!
  return new Set(
    plainWords(
      [
        ...(scene.opening ?? []).map((b) => b.text),
        scene.summary,
        ...scene.turns.flatMap((t) => [t.player, ...t.beats.map((b) => b.text)]),
        input
      ].join(' \n ')
    )
  )
}

/** The secrets deflected this turn and what would give each away (none when no one in the plan deflects). */
export function deflections(content: Pack, state: GameState, plan: Pick<TurnPlan, 'pressures'>, input: string): Deflected[] {
  const kept = plan.pressures.flatMap((p) => {
    const topic = keptAbout(content, state, p)
    const s = topic ? secretById(content, state, p.ref) : undefined
    return s && topic && s.keeper === p.who ? [{ s, topic }] : []
  })
  if (kept.length === 0) return []
  const said = onScreen(state, input)
  // People here are named all the time; naming them gives nothing away.
  const here = new Set(
    ['player', ...presentCast(state.scene!)].flatMap((id) =>
      plainWords(id === 'player' ? state.player.name : (characterById(content, id)?.name ?? id))
    )
  )
  // A name the scene has said, every word of it, gives nothing away said again.
  const spoken = (phrase: string) => phrase.split(' ').every((w) => said.has(w))
  return kept.map(({ s, topic }: { s: Kept; topic: string }) => {
    const own = new Set(plainWords(topic))
    const open = (w: string) =>
      FUNCTION_WORDS.has(w) || COMMON.has(w) || w.length < 4 || w.includes("'") || own.has(w) || said.has(w) || here.has(w)
    const text = `${s.entry.short} ${s.entry.text}`
    const words = new Set(plainWords(text).filter((w) => !open(w)))
    const named = candidates(s.entry.text)
      .filter((c) => !c.sentenceStart)
      .map((c) => c.name)
      .filter((n) => !plainWords(n).every((w) => here.has(w)))
    const names = [
      ...new Set(
        [...named, ...named.flatMap((n) => othersOf(content.codex, n))]
          .map((n) => plainWords(n.replace(/^the\s+/i, '')).join(' '))
          .filter((n) => n && !spoken(n))
      )
    ]
    return {
      id: `${s.keeper}.${s.id}`,
      keeper: s.keeper,
      topic,
      words,
      names,
      answers: [s.entry.short, ...s.entry.text.split(/(?<=[.!?])\s+/)]
        .map(plainWords)
        .filter((a) => a.length >= OWNED_PHRASE_WORDS)
        .map((a) => a.join(' ')),
      // A run counts only with a word of its own: "that's why she won't open" is how anyone talks.
      runs: runs(s.entry.text, OWNED_PHRASE_WORDS).filter((r) => r.split(' ').some((w) => words.has(w)))
    }
  })
}

/** The codex's other names for whatever a name names: its label and aliases. */
function othersOf(codex: readonly CodexEntry[], name: string): string[] {
  const key = (n: string) => plainWords(n.replace(/^the\s+/i, '')).join(' ')
  const k = key(name)
  return codex.flatMap((e) => {
    const all = [...(e.label ? [e.label] : []), ...e.aliases]
    return all.some((n) => key(n) === k) ? all : []
  })
}

/**
 * What in a piece of text gives a deflected secret away, or undefined: a run of the entry's own words, one of its names
 * nobody has said, or two of its other words nobody has said. A pronoun, an everyday word or a word the scene already
 * used gives nothing.
 */
export function givesAway(d: Deflected, text: string): string | undefined {
  const plain = plainWords(text)
  const line = ` ${plain.join(' ')} `
  const run = d.runs.find((r) => line.includes(` ${r} `))
  if (run) return run
  const name = d.names.find((n) => line.includes(` ${n} `))
  if (name) return name
  const hits = [...new Set(plain.filter((w) => d.words.has(w)))]
  return hits.length >= 2 ? hits.join(', ') : undefined
}

/**
 * The writer's brief with every sentence or clause that gives a deflected secret away taken out, and what was taken
 * (for the trace). Clauses split at a semicolon too, so one item of a list goes alone (2026-12-17 replay: "naming the
 * corporation; naming the sealed case" lost both). A bullet keeps its label ("- Ada:") when only some of it goes, and
 * goes whole when nothing is left of it.
 */
export function scrubbed(text: string, deflected: Deflected[]): { text: string; removed: string[] } {
  if (deflected.length === 0) return { text, removed: [] }
  const removed: string[] = []
  const lines = text.split('\n').flatMap((line) => {
    const label = line.match(/^(\s*-\s*[^:]{1,40}:\s*)/)?.[1] ?? line.match(/^\s*-\s*/)?.[0] ?? ''
    const body = line.slice(label.length)
    const sentences = body.split(/(?<=[.!?;]["'’”)]?)\s+/)
    const kept = sentences.filter((s) => {
      const hit = deflected.some((d) => givesAway(d, s))
      if (hit) removed.push(s.trim())
      return !hit
    })
    if (kept.length === sentences.length) return [line]
    return kept.join(' ').trim() ? [`${label}${kept.join(' ')}`] : []
  })
  return { text: lines.join('\n'), removed }
}

/**
 * A line of the prose that gives a deflected secret away (Milestone 6.6 task 3): said by its keeper, who is steering
 * away from it, or stated by the narration, which shows only what can be seen. Someone else who knows it may still tell
 * it; that is the bookkeeper's to record. Each goes back through the existing rewrite.
 */
export function deflectionProblems(content: Pack, state: GameState, plan: TurnPlan, input: string, parsed: ParsedReply): Problem[] {
  const deflected = deflections(content, state, plan, input)
  if (deflected.length === 0) return []
  const name = (id: string) => firstName(characterById(content, id)?.name ?? id)
  const problems: Problem[] = []
  parsed.beats.forEach((b, i) => {
    for (const d of deflected) {
      if (b.kind === 'dialogue' && b.speaker !== d.keeper) continue
      const line = ' ' + plainWords(b.text).join(' ') + ' '
      const hit = d.answers.find((a) => line.includes(' ' + a + ' ')) ?? givesAway(d, b.text)
      if (!hit) continue
      problems.push({
        kind: 'kept-secret',
        beat: i + 1,
        text: hit,
        fix: `Beat ${i + 1} gives away what ${name(d.keeper)} is keeping ("${hit}"). ${name(d.keeper)} steers away from ${d.topic} without saying what it is, and the narration shows only what can be seen.`
      })
      return
    }
  })
  return problems
}
