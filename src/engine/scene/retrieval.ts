import { codexFactionId, locationChain, keywordHits, mentions } from '@engine/codex'
import type { Entry, Account } from '@engine/knowledge'
import { characterById, locationById, placeIdOf, type Pack } from '@engine/pack'
import { knowledgePool, personalKnowledge, type GameState } from '@engine/state'
import { factionChain } from '@engine/world'
import { presentCast } from './sceneText'
import { contentWords, pointsBack, topicWords } from './brief'
import { hasOwnTopic } from './addressed'

/**
 * Retrieval for character dialogue (knowledge pool design §9, Milestone 6.6 task 4). Access, version and degree come
 * first: only what the person holds is a candidate, in the form they hold it (an old version, a report, a part). Then the
 * ranking: what is tied to the moment (the people present, this place, open business), what the player's words ask
 * about, then what the last turn said. Retrieval stays ties first, then keywords: no model, no embeddings. The region
 * and the groups of the people present are wider ties, which rank but don't bring anything in on their own. The knower
 * being present is no tie, and the place brings in only what is theirs about it, not what everyone here knows (§9,
 * decided 2026-12-18 after Task 8's measures showed every list full of the speaker's own entries).
 */

/** How a pool entry is tied to the moment; `place` and `person` are the closest, `region` and `group` wider. */
export type KnowledgeTie = 'person' | 'place' | 'business' | 'region' | 'group'

/** One piece of someone's knowledge in play this turn, ranked. */
export interface Retrieved {
  /** `knowledge.<entry>.<version they hold>`: what the brief, the pools and the bookkeeper call it. */
  id: string
  entry: Entry
  account: Account
  /** What they would say: their own account of it, attributed when it was a report. */
  say: string
  /** They hold an older version than the pool's current one: theirs to say, the director's to know (§8). */
  stale: boolean
  tie?: KnowledgeTie
  /** The player's words ask about it (a keyword, or the brief's answer rank). */
  asked: boolean
  /** The last turn said one of its keywords. */
  recent: boolean
  /** Tied to a thing the conversation just brought up (lore injection: the thing's description and its tied knowledge). */
  lore: boolean
  /** 0 best: asked and closely tied, asked, closely tied and recent, closely tied or brought up, recent only. */
  rank: number
  hits: number
}

/**
 * Business in progress that pool entries can be tied to. None is recorded yet: jobs, debts and errands are game state
 * that Milestones 10 and 11 own; the pool ties to their ids when they exist.
 */
export const openBusiness = (_state: GameState): string[] => []

/** The codex ids of where the scene is: the place's own and the region and tier above it. */
export function placeChain(content: Pack, state: GameState): { here: Set<string>; around: Set<string> } {
  const location = locationById(content, state.scene!.locationId)
  const codexId = location ? placeIdOf(location) : undefined
  const chain = codexId ? locationChain(content.codex, codexId).map((e) => e.id) : []
  return {
    here: new Set([state.scene!.locationId, ...(codexId ? [codexId] : [])]),
    around: new Set(chain.filter((id) => id !== codexId))
  }
}

/** The groups of the people present, each with the groups above it. */
function groupsHere(content: Pack, state: GameState): Set<string> {
  return new Set(
    presentCast(state.scene!).flatMap((id) => {
      const c = characterById(content, id)
      return c?.faction ? factionChain(content.setting, c.faction).map((f) => f.id) : []
    })
  )
}

/** Whether an entry is someone's own: named to them, or learned by them, rather than common knowledge they share. */
const ownTo = (e: Entry, who?: string) => !!who && (e.audience.people.includes(who) || !!e.learned?.some((l) => l.person === who))

/**
 * Whether an entry is what everyone here knows rather than theirs: common knowledge, or what anyone at a place or its
 * regulars know, unless it is also named to them or they learned it.
 */
const widelyKnown = (e: Entry, who?: string) =>
  !ownTo(e, who) && (e.audience.common || e.audience.present.length > 0 || e.audience.regulars.length > 0)

/**
 * How closely an entry is tied to the moment for `who`, or undefined when it isn't. A tie to someone present counts for
 * what few people know (a bartender's slate for a regular's drinks) and for what is the knower's own, not for common knowledge
 * they merely share: tied to the fixers at the bar, the station's tide came into every pool there, about anything, but
 * it stays in the pool of the mechanic who works the station. The knower being there is no tie (§9, decided 2026-12-18):
 * someone present, for `who`, is anyone else present.
 */
export function tieOf(content: Pack, state: GameState, e: Entry, who?: string): KnowledgeTie | undefined {
  const present = new Set(['player', ...presentCast(state.scene!)].filter((p) => p !== who))
  const { here, around } = placeChain(content, state)
  if ((!e.audience.common || ownTo(e, who)) && e.ties.people.some((p) => present.has(p))) return 'person'
  if (e.ties.places.some((p) => here.has(p))) return 'place'
  const business = new Set(openBusiness(state))
  if (e.ties.business.some((b) => business.has(b))) return 'business'
  if (e.ties.places.some((p) => around.has(p))) return 'region'
  const groups = groupsHere(content, state)
  if (e.ties.groups.some((g) => groups.has(g))) return 'group'
  return undefined
}

const CLOSE: Record<KnowledgeTie, number> = { person: 0, place: 0, business: 0, region: 1, group: 1 }

/**
 * What someone knows that is in play this turn, best first. A secret is never here: it reaches the writer only as its
 * keeper's pressure (§10). Something neither tied to the moment nor asked about nor just said stays out, however
 * personal: knowing it doesn't make it relevant.
 *
 * The ranking keeps the design's order (ties, then the player's words, then the last turn) inside one rule that it
 * leaves unsaid: what the player asks about is never pushed out by something tied to the moment that nobody asked about.
 */
export function retrieve(
  content: Pack,
  state: GameState,
  who: string,
  input: string,
  options: { answers?: ReadonlySet<string>; brought?: ReadonlySet<string> } = {}
): Retrieved[] {
  const last = state.scene!.turns.at(-1)
  const lastWords = [last?.player ?? '', ...(last?.beats.map((b) => b.text) ?? [])].filter(Boolean)
  const brought = options.brought ?? new Set<string>()
  const out = personalKnowledge(content, state, who).flatMap(({ entry: e, account, say }): Retrieved[] => {
    if (!say || e.topic) return []
    const id = 'knowledge.' + account.entry + '.' + account.version
    const tie = tieOf(content, state, e, who)
    const hits = keywordHits(e.keywords, [input])
    const asked = !!options.answers?.has(id) || hits > 0
    const recent = e.keywords.some((k) => lastWords.some((t) => mentions(t, k)))
    const lore =
      (e.ties.things ?? []).some((t) => brought.has(t)) ||
      e.ties.groups.some((g) => brought.has(codexFactionId(content.setting, g))) ||
      e.ties.places.some((p) => brought.has(p))
    // A close tie (someone else present, this place, open business) brings an entry in by itself. A wide one (the
    // region, a group of someone present) only ranks what was asked about or said: alone, one member at the table would
    // bring in everything known about their faction. Nor does this place bring in what everyone here knows (§9, decided
    // 2026-12-18): the director has it for outcomes, and a speaker gets it when the conversation reaches it.
    const close = !!tie && CLOSE[tie] === 0 && !(tie === 'place' && widelyKnown(e, who))
    if (!close && !asked && !recent && !lore) return []
    const tied = close || lore
    const rank = asked && tied ? 0 : asked ? 1 : tied && recent ? 2 : tied ? 3 : 4
    return [{ id, entry: e, account, say, stale: account.version !== e.version, ...(tie && { tie }), asked, recent, lore, rank, hits }]
  })
  // Within a rank: proximity, distinct keyword hits, then ties to present people and this place, then their own (named to
  // them, learned in play, or a version that has since changed) before what everyone has, then the pack's order, which is
  // the author's. Never the id: alphabetical order cut a bartender's slate for his best customer from the bar's pool.
  const present = new Set(['player', ...presentCast(state.scene!)].filter((p) => p !== who))
  const { here } = placeChain(content, state)
  const strength = (r: Retrieved) =>
    (r.entry.audience.common && !ownTo(r.entry, who) ? 0 : Math.min(r.entry.ties.people.filter((p) => present.has(p)).length, 2)) +
    (r.entry.ties.places.some((p) => here.has(p)) ? 1 : 0)
  const personal = (r: Retrieved) => ownTo(r.entry, who) || r.stale
  return out
    .map((r, order) => ({ r, order }))
    .sort(
      (a, b) =>
        a.r.rank - b.r.rank ||
        (a.r.tie ? CLOSE[a.r.tie] : 2) - (b.r.tie ? CLOSE[b.r.tie] : 2) ||
        b.r.hits - a.r.hits ||
        strength(b.r) - strength(a.r) ||
        Number(personal(b.r)) - Number(personal(a.r)) ||
        a.order - b.order
    )
    .map(({ r }) => r)
}

/**
 * The one bounded lookup on a miss (knowledge pool design §9): the director drew on something of someone's that wasn't
 * in their pool this turn (an entry the cap left out, or one an earlier turn listed). It counts only when the person
 * still holds it and it is no secret; when its subject was said on screen in the last turns, the holder's own words
 * included, or is in the player's words now; when nothing else they know fits that subject as well; and when the player's
 * words name it, point back at it, or carry no topic of their own. A pronoun alone supplies no subject. Undefined when
 * the reading has no support; the caller still needs a free slot in the person's pool.
 */
export function recovered(content: Pack, state: GameState, who: string, id: string, input: string): Retrieved | undefined {
  const held = personalKnowledge(content, state, who).flatMap(({ entry: e, account, say }) =>
    say && !e.topic ? [{ id: 'knowledge.' + account.entry + '.' + account.version, entry: e, account, say }] : []
  )
  const hit = held.find((x) => x.id === id)
  if (!hit) return undefined
  const names = new Set([...content.characters.map((c) => c.name), state.player.name].flatMap((n) => [...contentWords(n)]))
  const subjectOf = (e: Entry) => contentWords([e.short, ...e.keywords].join(' '), names)
  const recent = state.scene!.turns.slice(-content.ruleset.scene.recentTurns)
  const onScreen = contentWords([input, ...recent.flatMap((t) => [t.player, ...t.beats.map((b) => b.text)])].join('\n'), names)
  const support = [...subjectOf(hit.entry)].filter((w) => w.length >= 4 && onScreen.has(w))
  if (support.length === 0) return undefined
  // Competing referents: another thing they know that the same words fit as well.
  if (held.some((x) => x.id !== id && support.every((w) => subjectOf(x.entry).has(w)))) return undefined
  const theirs = topicWords(input, names)
  if (!support.some((w) => theirs.has(w)) && !pointsBack(input) && hasOwnTopic(content, state, input)) return undefined
  const tie = tieOf(content, state, hit.entry, who)
  return {
    ...hit,
    stale: hit.account.version !== hit.entry.version,
    ...(tie && { tie }),
    asked: true,
    recent: false,
    lore: false,
    rank: 1,
    hits: 0
  }
}

/** Common access can outrank a personal report. Preserve its source for dialogue without
 * changing the winning account, ranking, or which facts reach either prompt. */
export function reportNotes(content: Pack, state: GameState) {
  type Report = { account: Account; name: string }
  const sources = new Map<string, Map<string, Report>>()
  let current: ReturnType<typeof knowledgePool>['current'] | undefined
  for (const a of state.knowledge.accounts) {
    if (a.basis !== 'report' || a.degree === 'mention' || a.holds || a.source === a.person) continue
    const name = a.source === 'player' ? state.player.name : characterById(content, a.source)?.name
    if (!name) continue
    const heard = sources.get(a.person) ?? new Map<string, Report>()
    heard.set(`knowledge.${a.entry}.${a.version}`, { account: a, name })
    sources.set(a.person, heard)
  }
  return (who: string, fact: { id: string; text: string; source: string }) => {
    const source = fact.source === 'knowledge' && sources.get(who)?.get(fact.id)
    if (!source) return ''
    const { account } = source
    if (account.degree === 'part') {
      // The whole fact must already be independently present. Only attribute the received part.
      current ??= knowledgePool(content, state).current
      const entry = current.get(account.entry)
      if (!entry || entry.version !== account.version || entry.kind !== 'fact' || entry.topic || entry.text !== fact.text)
        return ''
      return ` [${characterById(content, who)?.name ?? who} heard only this part from ${source.name}: ${account.meaning} Treat this as the gist. Correct conflicting recollections without inventing quotes.]`
    }
    if (account.meaning !== fact.text) return ''
    return ` [${characterById(content, who)?.name ?? who} heard this from ${source.name}. Meaning only. Correct a conflicting recollection without inventing a quote.]`
  }
}
