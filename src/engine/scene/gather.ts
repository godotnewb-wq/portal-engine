import { secretById } from '@engine/state'
import { knows, mentions, triggeredEntries, type CodexEntry } from '@engine/codex'
import { firstName } from '@engine/core'
import { tagWord, type Character } from '@engine/characters'
import { recall } from '@engine/memory'
import { modifier, rankOf } from '@engine/rules'
import { characterById, locationById, type Pack } from '@engine/pack'
import { type GameState } from '@engine/state'
import { contentWords, movedOn, pointsBack, topicWords, type Briefs } from './brief'
import { canSay, sceneFacts, toldPlayer } from './facts'
import { knowerIn, turnLore, type TurnLore } from './lore'
import { statsOf } from './resolve'
import { secretDisplay, touchOf, type SecretScan } from './secrets'
import { hasOwnTopic } from './addressed'
import { retrieve } from './retrieval'
import { outcomeCandidates, type OutcomeItem } from './outcomes'
import { buildBriefs } from './sheets'
import { presentCast } from './sceneText'
import type { LivePressure, PoolFact, SecretTouch, TieReach } from './planShape'

/**
 * What the `scene` pipeline's game gathers before the director plans (scene system redesign §4 "The game", §5;
 * Milestone 5 plan, task 1). The game decides what could be live, so the director chooses among real options rather
 * than marking a secret in every slot (round 0: 96–100%), and it builds each character's short pool of facts, so the
 * director picks from what fits rather than scripting a fact per line.
 */

/** A secret that something just said touches, so its holder may play it live (Q5). */
export interface SecretOption {
  id: string
  text: string
  /** What touched it: one of its keywords, its subject, someone it names who isn't here, or the player following up. */
  how: SecretTouch
  /** The keyword, the subject's title or the person's name, as the game found it; for a follow-up, the player's words. */
  by: string
}

/** A relationship in play this turn: the other person is here, or was just named (Q5 default, confirmed 2026-11-20). */
export interface TieOption {
  /** A character id, or `player`. */
  with: string
  /** The tags in words ("sister, business partner"); empty for a tie that is only a note. */
  words: string
  note?: string
  how: TieReach
}

/** What could press on someone this turn: a secret something just touched, or a tie in play (aims removed in Milestone 6.5 task 3). */
export interface PressureOptions {
  secrets: SecretOption[]
  ties: TieOption[]
}

/** A pressure played live on a turn, as the state keeps it (`Turn.live`). */
export interface LiveRecord {
  who: string
  kind: 'secret' | 'tie'
  ref: string
}

/**
 * Someone present who could see through a holder's dodge or lie (Milestone 5 plan, task 2; criterion 8): they know the
 * holder (a tie or a history between them) and can roll the ruleset's reading skill. No run before Milestone 5 had a
 * companion read: the director was told to give the read to "someone present who could see through it" and never
 * told who that was, so it gave it to the player or to no one.
 */
export interface Reader {
  who: string
  /** Their reading bonus: the skill's attribute modifier plus their rank, as a roll would count it. */
  bonus: number
  /** What they are to the holder, in words: the tags, or the history note. */
  knows: string
}

/** Readers listed per holder, at most this many, best first. */
export const MAX_READERS = 2

export interface Gathered {
  /** What could be live for each character present, by id. */
  options: Record<string, PressureOptions>
  /** What was live for them in the ruleset's `scene.recentTurns` last turns, newest first. */
  recent: Record<string, LiveRecord[]>
  /** The facts each character present may draw on, best first, at most the ruleset's `scene.factPool`. */
  pools: Record<string, PoolFact[]>
  /** For each holder of a secret something just touched: who present could see through them, best first. */
  readers: Record<string, Reader[]>
  /** What governs outcomes here and the rumors tied to the moment, for the director only (Milestone 6.6 task 5). */
  outcomes: OutcomeItem[]
  /**
   * For the logs (Milestone 6.6 task 8): each pool's candidates by source before `scene.factPool` cut them, and how many
   * the cut left out; and how many outcome facts tied to the moment `scene.outcomeFacts` left out.
   */
  considered?: { pools: Record<string, { bySource: Record<string, number>; over: number }>; outcomesOver: number }
}

/** The player's words and the last turn: where something must be said to touch a secret or name a person (Q5). */
export function justSaid(state: GameState, input: string): { texts: string[]; written: string[] } {
  const last = state.scene!.turns.at(-1)
  return { texts: [input, last?.player ?? ''].filter(Boolean), written: last?.beats.map((b) => b.text) ?? [] }
}

/** Everyone's names, which the codex scan leaves out (a person is not a topic), as the lore layers do. */
function peopleNames(content: Pack, state: GameState): string[] {
  const location = locationById(content, state.scene!.locationId)
  const people = [
    ...content.characters.map((c) => c.name),
    state.player.name,
    ...(location?.walkOns.flatMap((w) => (w.name ? [w.name] : [])) ?? [])
  ]
  return [...new Set([...people, ...people.map(firstName)])]
}

/** A lie or the player's own words can call for a tell. Older logged plans use the same test on writer replay. */
export function tellApplies(content: Pack, state: GameState, pressure: LivePressure, input: string): boolean {
  if (pressure.kind !== 'secret') return false
  if (pressure.approach === 'lie') return true
  // A reading the game checked (`referencedSecret`): the player's words asked about the secret's subject by referring back.
  if (pressure.how === 'reference') return true
  const secret = secretById(content, state, pressure.ref)
  if (!input.trim() || !secret || secret.keeper !== pressure.who) return false
  if (pressure.touched && mentions(input, pressure.touched)) return true
  const entries = triggeredEntries(content.codex, [input], peopleNames(content, state), [])
  return !!touchOf(content, secret, { texts: [input], mentioned: new Set(entries.map((e) => e.id)) })
}

const named = (texts: string[], c: Character) => [c.name, firstName(c.name)].find((n) => texts.some((t) => mentions(t, n)))

/**
 * The secrets something just said touches, for each holder present. Only what is held from someone present counts
 * (one everyone here knows is off, as on the sheet); a dormant secret wakes when its keywords come up, as on the sheet.
 * A person a secret names counts only when they aren't here: someone present is named all the time, which would keep
 * their secret in play every turn (decided in code, task 1).
 */
function secretOptions(content: Pack, state: GameState, input: string): Record<string, SecretOption[]> {
  const { texts } = justSaid(state, input)
  const last = state.scene!.turns.at(-1)
  const ignore = peopleNames(content, state)
  const scanOf = (said: string[], written: string[]): SecretScan => ({
    texts: [...said, ...written],
    mentioned: new Set(triggeredEntries(content.codex, said, ignore, written).map((e) => e.id))
  })
  // Each holder's own lines don't touch their secret: a fixer saying "my client" kept her secret, keyed on "client",
  // live the turn after, every turn (half her turns in m5-full-scene). Someone else has to bring it up (task 8).
  const scanFor = (holder: string) =>
    scanOf(
      texts,
      (last?.beats ?? []).filter((b) => !(b.kind === 'dialogue' && b.speaker === holder)).map((b) => b.text)
    )
  // A secret live last turn comes back only when the player's own words touch it: with the subject still in the air,
  // the same secret pressed turn after turn (24 of 57 live secrets in m5-full-scene-2). Others carrying on don't. The
  // player following up in words with no topic of their own ("Then at least tell me why you won't") is pressing the same
  // thing, so it stays live (2026-12-07 replay: dropped there, the writer was never told to keep it, and gave it away).
  const wasLive = new Set((last?.live ?? []).filter((l) => l.kind === 'secret').map((l) => l.ref))
  const fromPlayer = scanOf([input], [])
  const followUp = wasLive.size > 0 && !hasOwnTopic(content, state, input)
  // Once the player has moved on, the last turn's words keep no secret in play (task 7, W6: "client" in someone else's
  // last line kept a fixer's secret live on a turn about a guarantee); only the player's own words touch one.
  const away = movedOn(content, state, input)
  const present = new Set(presentCast(state.scene!))
  const out: Record<string, SecretOption[]> = {}
  for (const holder of content.characters.filter((c) => present.has(c.id) && c.keeping.length > 0).map((c) => c.id)) {
    const scan = scanFor(holder)
    for (const shown of secretDisplay(content, state, scan)) {
      if (shown.holder !== holder || shown.form === 'off') continue
      const c = characterById(content, shown.holder)!
      const s = secretById(content, state, shown.id)!
      const again = wasLive.has(shown.id)
      const touch = touchOf(content, s, again || away ? fromPlayer : scan)
      const person = touch
        ? undefined
        : content.characters
            .filter((o) => o.id !== c.id && !present.has(o.id) && mentions(s.text, firstName(o.name)))
            .map((o) => named(again || away ? [input] : scan.texts, o))
            .find(Boolean)
      const option: SecretOption | undefined = touch
        ? { id: shown.id, text: s.text, how: touch.how === 'keyword' ? 'keyword' : 'subject', by: touch.words }
        : person
          ? { id: shown.id, text: s.text, how: 'person', by: person }
          : again && followUp
            ? { id: shown.id, text: s.text, how: 'follow-up', by: input.trim() }
            : undefined
      if (option) (out[c.id] ??= []).push(option)
    }
  }
  return out
}

/**
 * A secret the director reads as referred to, though nothing just said carries its keywords or subject (Milestone 6.5
 * revision, phase 2; director writer §4; findings §3.7: asked "What is in it?" just after a fixer named the sealed
 * case, the director read her secret about the case, and the game dropped it for want of a keyword). The director
 * interprets; this checks that the reading has support in the conversation: the holder keeps the secret from someone
 * here; the director's words for what was touched name the secret's own subject (the entry's short form, which says
 * what is hidden, and the keeper's part when they have one; never the full text's background); someone said that
 * subject on screen in the last turns,
 * the holder included, or the player says it now; and the player's words name it, point back at what was said, or carry
 * no topic of their own. A pronoun supplies no subject: the subject has to have been said. What the question asks of it
 * is the director's reading. Undefined when the reading has no support.
 */
export function referencedSecret(
  content: Pack,
  state: GameState,
  input: string,
  holder: string,
  id: string,
  touched: string
): SecretOption | undefined {
  const c = characterById(content, holder)
  const s = secretById(content, state, id)
  if (!c || !s || s.keeper !== holder || !touched.trim()) return undefined
  const { texts, written } = justSaid(state, input)
  const ignore = peopleNames(content, state)
  const scan: SecretScan = {
    texts: [...texts, ...written],
    mentioned: new Set(triggeredEntries(content.codex, texts, ignore, written).map((e) => e.id))
  }
  const shown = secretDisplay(content, state, scan).find((x) => x.id === id && x.holder === holder)
  if (!shown || shown.form === 'off') return undefined
  const names = contentWords(ignore.join(' '))
  const subject = contentWords([s.entry.short || s.entry.text, s.role ?? ''].join(' '), names)
  const recent = state.scene!.turns.slice(-content.ruleset.scene.recentTurns)
  const onScreen = contentWords([input, ...recent.flatMap((t) => [t.player, ...t.beats.map((b) => b.text)])].join('\n'), names)
  const supported = [...contentWords(touched, names)].filter((w) => w.length >= 4 && subject.has(w) && onScreen.has(w))
  if (supported.length === 0) return undefined
  const theirs = topicWords(input, names)
  const refers = supported.some((w) => theirs.has(w)) || pointsBack(input) || !hasOwnTopic(content, state, input)
  return refers ? { id, text: s.text, how: 'reference', by: touched.trim() } : undefined
}

/** Each relationship of `c` in play: toward the player, toward someone here, or toward someone just named. */
function tieOptions(content: Pack, state: GameState, c: Character, input: string): TieOption[] {
  const r = content.ruleset
  const { texts, written } = justSaid(state, input)
  const present = new Set(presentCast(state.scene!))
  const words = (tags: Parameters<typeof tagWord>[1][]) =>
    tags
      .filter((t) => !t.private)
      .map((t) => tagWord(r, t))
      .join(', ')
  const out: TieOption[] = []
  const toPlayer = state.playerTies[c.id]
  if (toPlayer && (toPlayer.tags.length > 0 || toPlayer.note))
    out.push({ with: 'player', words: words(toPlayer.tags), ...(toPlayer.note && { note: toPlayer.note }), how: 'present' })
  for (const x of state.relations.filter((x) => x.from === c.id)) {
    const o = characterById(content, x.to)
    if (!o || (x.tags.length === 0 && !x.note)) continue
    const how = present.has(o.id) ? 'present' : named([...texts, ...written], o) ? 'named' : undefined
    if (how) out.push({ with: o.id, words: words(x.tags), ...(x.note && { note: x.note }), how })
  }
  return out
}

/**
 * Who present could see through `holder`: anyone but the holder who knows them (a tie or a history note toward them),
 * best reader first, then the order they're present in. The player isn't listed: the player reads only when trying to
 * (milestone 4d), and the plan says so in `player_action.reading`.
 */
export function readersOf(content: Pack, state: GameState, holder: string): Reader[] {
  const r = content.ruleset
  const skill = r.skills.find((x) => x.id === r.people.reading.skill)
  if (!skill) return []
  const present = presentCast(state.scene!)
  return present
    .filter((id) => id !== holder)
    .flatMap((id): Reader[] => {
      const c = characterById(content, id)
      const tie = state.relations.find((x) => x.from === id && x.to === holder)
      if (!c || !tie || (tie.tags.length === 0 && !tie.note)) return []
      const stats = statsOf(r, c)
      const knows =
        tie.tags
          .filter((t) => !t.private)
          .map((t) => tagWord(r, t))
          .join(', ') || tie.note!
      return [{ who: id, bonus: modifier(r, stats.attributes[skill.attribute] ?? r.attributes.average) + rankOf(stats, skill.id), knows }]
    })
    .sort((a, b) => b.bonus - a.bonus || present.indexOf(a.who) - present.indexOf(b.who))
    .slice(0, MAX_READERS)
}

/** What was live for each character present in the last turns, from `Turn.live`, and from `kept` in turns `situation` made. */
export function recentlyLive(content: Pack, state: GameState): Record<string, LiveRecord[]> {
  const turns = state.scene!.turns.slice(-content.ruleset.scene.recentTurns).reverse()
  const out: Record<string, LiveRecord[]> = {}
  for (const who of presentCast(state.scene!)) {
    const records = turns.flatMap((t): LiveRecord[] => [
      ...(t.live ?? []).filter((x) => x.who === who),
      ...(t.live ? [] : (t.kept ?? []).filter((id) => id.startsWith(`${who}.`)).map((ref) => ({ who, kind: 'secret' as const, ref })))
    ])
    if (records.length > 0) out[who] = records
  }
  return out
}

/**
 * One character's pool, best first (Q6: the game builds the candidates by relevance and ownership; the director picks):
 * 1. what the director's brief brought in for them this turn by rule (milestone 4a): knowledge and memories the
 *    conversation reached, in the brief's order of relevance;
 * 2. lore that what was just said names (the player's words or the last turn, as for secrets) and that they know,
 *    whichever layer carries it: talk about a faction someone here belongs to still brings it in. Not the scene's
 *    background as such (the place's chain, the factions and peoples of those present): on a full-sized codex it
 *    filled half of every pool (task 1, checked on the bar scene), and the director has it as context. Since
 *    Milestone 6.6 (§9, decided 2026-12-18) it ranks with their knowledge: named in the player's words, after the
 *    knowledge the player asked about and before what is only tied; named only in the last turn, after the brief's
 *    details; at most `scene.lorePool` a person;
 * 3. their memories recalled for the scene;
 * 4. the place's current news.
 * A fact the player has already been told comes back only when the player's words or the last turn ask about it
 * (the brief's "answer" rank); lore and memories, which have no rank, don't come back. What was said is the bookkeeper's
 * record (`said`, task 4). Never a secret: a secret is a pressure, and the bookkeeper and the who-knows-what notes
 * guard it.
 */
function poolOf(
  content: Pack,
  state: GameState,
  c: Character,
  briefs: Briefs,
  brought: CodexEntry[],
  named: ReadonlySet<string>,
  input: string
): PoolFact[] {
  const scene = state.scene!
  const facts = new Map(sceneFacts(content, state).map((f) => [f.id, f]))
  const pool: PoolFact[] = []
  const included = new Set<string>()
  const add = (f: PoolFact) => {
    if (included.has(f.id)) return
    included.add(f.id)
    pool.push(f)
  }
  // A large public catalog must not displace every personal fact. Filter before the existing cap.
  const answers = new Set(briefs.details.filter((d) => d.owner === c.id && d.rank === 'answer').map((d) => d.id))
  // What they know from the pool, by the design's ranking (knowledge pool design §9; `retrieve`). Never a secret, even
  // for someone who knows it without keeping it: a secret reaches the writer only as a pressure (§10).
  const direct = new Set<string>()
  const relevant = retrieve(content, state, c.id, input, { answers, brought: new Set(brought.map((e) => e.id)) })
  const hits = new Map(relevant.map((r) => [r.id, r.hits]))
  const told = (id: string) => scene.told.includes(id)
  const knowledge = (from: number, to: number) => {
    for (const r of relevant.filter((x) => x.rank >= from && x.rank <= to)) {
      if (r.asked) direct.add(r.id)
      if (!told(r.id)) add({ id: r.id, text: r.say, source: 'knowledge', unheard: true, ...(r.stale && { stale: true }) })
    }
  }
  // Lore they know that the conversation brought up ranks with their knowledge (§9, decided 2026-12-18): named in the
  // player's words, with what the player asked about; named only in the last turn, with what the last turn said. At
  // most `scene.lorePool` of it, the player's first.
  const knowsLore = brought.filter((e) => knows(content.setting, e, knowerIn(state, c)) && !told(`lore.${e.id}`))
  const lore = [...knowsLore.filter((e) => named.has(e.id)), ...knowsLore.filter((e) => !named.has(e.id))]
    .slice(0, content.ruleset.scene.lorePool)
    .map((e): PoolFact => ({ id: `lore.${e.id}`, text: e.summary, source: 'lore', unheard: true }))
  knowledge(0, 1)
  for (const f of lore) if (named.has(f.id.slice('lore.'.length))) add(f)
  knowledge(2, 4)
  // What only the running summary brought in stays background in the director's brief, never something to say (task 9,
  // S2: a price named at the scene's start kept four facts about a tram car in a conductor's pool at turn 25).
  for (const d of briefs.details.filter((x) => x.owner === c.id && !x.trigger.startsWith('earlier in the scene'))) {
    if (d.kind === 'knows') {
      const f = facts.get(d.id)
      if (f && f.kind === 'knows' && canSay(scene, f, c.id) && (!told(f.id) || d.rank === 'answer'))
        add({ id: f.id, text: f.text, source: f.id.startsWith('knowledge.') ? 'knowledge' : 'card', unheard: !toldPlayer(scene, f) })
    } else if (d.kind === 'memory') {
      const m = state.memories.find((x) => x.id === d.id)
      if (m && !told(m.id)) add({ id: m.id, text: m.text, source: 'memory', unheard: true })
    }
  }
  for (const f of lore) add(f)
  for (const m of recall(content.ruleset, state, c)) if (!told(m.id)) add({ id: m.id, text: m.text, source: 'memory', unheard: true })
  for (const f of facts.values())
    if (f.kind === 'place' && !told(f.id)) add({ id: f.id, text: f.text, source: 'place', unheard: !toldPlayer(scene, f) })
  // Best first; the caller keeps `scene.factPool` of them and logs the rest.
  return pool.sort(
    (a, b) =>
      Number(direct.has(b.id)) - Number(direct.has(a.id)) ||
      (hits.get(b.id) ?? 0) - (hits.get(a.id) ?? 0) ||
      Number(answers.has(b.id)) - Number(answers.has(a.id))
  )
}

/** Everything the `scene` pipeline's director chooses from this turn, for everyone present. */
export function gatherScene(
  content: Pack,
  state: GameState,
  input: string,
  lore: TurnLore = turnLore(content, state, input),
  briefs: Briefs = buildBriefs(content, state, input, lore)
): Gathered {
  const secrets = secretOptions(content, state, input)
  const { texts, written } = justSaid(state, input)
  const brought = triggeredEntries(content.codex, texts, peopleNames(content, state), written)
  // What the player's words name, apart from the last turn's: lore named there ranks with what the player asked about.
  const named = new Set(triggeredEntries(content.codex, [input], peopleNames(content, state)).map((e) => e.id))
  const options: Gathered['options'] = {}
  const pools: Gathered['pools'] = {}
  const considered: Record<string, { bySource: Record<string, number>; over: number }> = {}
  for (const id of presentCast(state.scene!)) {
    const c = characterById(content, id)
    if (!c) continue
    options[id] = { secrets: secrets[id] ?? [], ties: tieOptions(content, state, c, input) }
    const all = poolOf(content, state, c, briefs, brought, named, input)
    pools[id] = all.slice(0, content.ruleset.scene.factPool)
    considered[id] = {
      bySource: all.reduce<Record<string, number>>((t, f) => ({ ...t, [f.source]: (t[f.source] ?? 0) + 1 }), {}),
      over: all.length - pools[id].length
    }
  }
  const readers = Object.fromEntries(
    Object.keys(secrets)
      .map((holder) => [holder, readersOf(content, state, holder)])
      .filter(([, r]) => r!.length > 0)
  )
  const lookup = outcomeCandidates(content, state, input, new Set(brought.map((e) => e.id)))
  return {
    options,
    recent: recentlyLive(content, state),
    pools,
    readers,
    outcomes: lookup.items,
    considered: { pools: considered, outcomesOver: lookup.over }
  }
}
