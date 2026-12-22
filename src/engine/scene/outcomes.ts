import { keywordHits, mentions, codexFactionId } from '@engine/codex'
import { outcome, type Entry } from '@engine/knowledge'
import { locationById, placeIdOf, type Pack } from '@engine/pack'
import { knowledgePool, sceneSettlements, type GameState } from '@engine/state'
import { openBusiness, placeChain, tieOf } from './retrieval'

/**
 * The director's outcome lookup (knowledge pool design §9 "for the director when resolving an action", §5.3; Milestone
 * 6.6 task 5): the pool's facts that govern what happens here, whether or not anyone present knows them, with their
 * conditions and exceptions, and the rumors tied to the moment, marked unsettled or settled. Director only: none of it
 * reaches a character's brief, the writer or the bookkeeper. A settlement the director makes is a note on its turn
 * (`Turn.settled`), which later turns keep to and the pool takes in at the scene's close.
 */

/** One thing the director can resolve an action by, or a rumor it may have to settle. */
export interface OutcomeItem {
  /** What the director calls it: `fact.<entry>`, `rumor.<entry>`, or a rumor first heard this scene by its reference. */
  ref: string
  kind: 'fact' | 'rumor'
  text: string
  /** The pool entry, by id and version (absent for a rumor first heard in the scene); kept small, since logs carry it. */
  entry?: { id: string; version: number }
  /** Director-only conditions and exceptions, which always come with the fact. */
  conditions?: string
  /** The author's private note on an unsettled rumor (§5.4). */
  hint?: string
  /** How a rumor was settled: in this scene (a note to keep to) or before (the pool's). */
  settled?: { result: 'confirmed' | 'disproved'; reason: string; when: 'scene' | 'before' }
}

const untied = (e: Entry) =>
  e.ties.people.length + e.ties.places.length + e.ties.groups.length + e.ties.business.length + (e.ties.things?.length ?? 0) === 0

/**
 * What governs outcomes here this turn: everything tied to this place (or open business), in the pack's order, then at
 * most the ruleset's `scene.outcomeFacts` more, best first, then the rumors first heard and settled in this scene. Beyond
 * this place's own, an entry comes in when the player's words ask about it and it is tied to the moment, somewhere near
 * or nothing at all, or when it is tied to a thing the conversation just brought up; asked and closely tied first. No secrets: what a keeper keeps reaches
 * the director through their sheet. A fact outside its window or past its time doesn't govern now.
 */
export const outcomeLookup = (content: Pack, state: GameState, input: string, brought: ReadonlySet<string>): OutcomeItem[] =>
  outcomeCandidates(content, state, input, brought).items

/** The outcome lookup, and how many tied facts `scene.outcomeFacts` left out (task 8, for the logs). */
export function outcomeCandidates(
  content: Pack,
  state: GameState,
  input: string,
  brought: ReadonlySet<string>
): { items: OutcomeItem[]; over: number } {
  const scene = state.scene!
  const notes = sceneSettlements(scene)
  const { here } = placeChain(content, state)
  const business = new Set(openBusiness(state))
  const recent = scene.turns.slice(-content.ruleset.scene.recentTurns).map((t) => t.player)
  const ranked = [...knowledgePool(content, state).current.values()].flatMap((e, order) => {
    if (e.topic || (e.expires?.at !== undefined && state.time >= e.expires.at)) return []
    const tie = tieOf(content, state, e)
    const close = tie === 'person' || tie === 'place' || tie === 'business'
    const hits = keywordHits(e.keywords, [input])
    const asked = hits > 0
    const lore =
      (e.ties.things ?? []).some((t) => brought.has(t)) ||
      e.ties.groups.some((g) => brought.has(codexFactionId(content.setting, g))) ||
      e.ties.places.some((p) => {
        if (brought.has(p)) return true
        // Scene ties often name a location file while triggered lore names its codex entry.
        const location = locationById(content, p)
        const codex = location && placeIdOf(location)
        // A conditional rule may still govern a follow-up about the place
        // the player just named. This lookup never grants speaker access.
        return (
          (!!codex && brought.has(codex)) || (!!location && !!e.conditions && asked && recent.some((text) => mentions(text, location.name)))
        )
      })
    // This place's own (or open business's) always come: actions here are resolved by them. Beyond them, only what the
    // action is about: the player's words, or a thing the conversation brought up. A tie to someone present ranks; alone
    // it brought in what they know, not what governs the action (whose friend a fixer took the mechanic to be, every turn).
    const own = e.ties.places.some((p) => here.has(p)) || e.ties.business.some((b) => business.has(b))
    if (!own && !lore && !(asked && (tie || untied(e)))) return []
    let item: OutcomeItem
    if (e.kind === 'fact') {
      const text = outcome(e, state.startDate, state.time)
      if (!text) return []
      item = {
        ref: 'fact.' + e.id,
        kind: 'fact',
        text,
        entry: { id: e.id, version: e.version },
        ...(e.conditions && { conditions: e.conditions })
      }
    } else {
      const note = notes.find((n) => n.entry === e.id && n.version === e.version)
      const settled = note
        ? { result: note.result, reason: note.reason, when: 'scene' as const }
        : e.settlement && { result: e.settlement.result, reason: e.settlement.reason, when: 'before' as const }
      item = {
        ref: 'rumor.' + e.id,
        kind: 'rumor',
        text: e.text,
        entry: { id: e.id, version: e.version },
        ...(e.conditions && { conditions: e.conditions }),
        ...(!settled && e.hint && { hint: e.hint }),
        ...(settled && { settled })
      }
    }
    // The rest rank, asked and tied first, and only `scene.outcomeFacts` of them come.
    const rank = asked && (close || lore) ? 0 : asked ? 1 : 2
    return [{ item, own, rank, hits, order }]
  })
  const byRank = (a: (typeof ranked)[number], b: (typeof ranked)[number]) =>
    a.rank - b.rank || Number(!!b.item.conditions) - Number(!!a.item.conditions) || b.hits - a.hits || a.order - b.order
  const others = ranked.filter((x) => !x.own)
  const fromPool = [
    ...ranked.filter((x) => x.own).sort((a, b) => a.order - b.order),
    ...others.sort(byRank).slice(0, content.ruleset.scene.outcomeFacts)
  ].map((x) => x.item)
  const heardHere = notes
    .filter((n) => n.entry === undefined)
    .map((n): OutcomeItem => ({ ref: n.ref, kind: 'rumor', text: n.text, settled: { result: n.result, reason: n.reason, when: 'scene' } }))
  return { items: [...fromPool, ...heardHere], over: Math.max(0, others.length - content.ruleset.scene.outcomeFacts) }
}

/** The lookup as the director reads it: what governs outcomes, then the rumors, each with its reference. */
export function outcomeLines(items: readonly OutcomeItem[]): { facts: string[]; rumors: string[] } {
  const facts = items
    .filter((i) => i.kind === 'fact')
    .map((i) => `- [${i.ref}] ${i.text}${i.conditions ? ` Conditions: ${i.conditions}` : ''}`)
  const rumors = items
    .filter((i) => i.kind === 'rumor')
    .map((i) => {
      const said = i.entry ? i.text : `"${i.text}" (said this scene)`
      const state = !i.settled
        ? `Unsettled.${i.hint ? ` Author's note: ${i.hint}` : ''}`
        : `Settled ${i.settled.when === 'scene' ? 'this scene' : 'before'}: ${i.settled.result === 'confirmed' ? 'true' : 'false'} (${i.settled.reason}). Keep to it.`
      return `- [${i.ref}] ${said}${i.conditions ? ` Conditions: ${i.conditions}` : ''} ${state}`
    })
  return { facts, rumors }
}
