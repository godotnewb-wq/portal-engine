import { mentions } from '@engine/codex'
import { firstName, traced, type CallTrace, type LlmReply, type Prompt } from '@engine/core'
import {
  applySettlements,
  EntrySchema,
  learned,
  pool,
  unsafeTopic,
  type Account,
  type Entry,
  type Knowledge,
  type Settled,
  sceneRecordId
} from '@engine/knowledge'
import { characterById, locationById, placeIdOf, type Pack } from '@engine/pack'
import { factionChain } from '@engine/world'
import { contentWords, sharedWords } from '@engine/scene'
import {
  hearersOf,
  personalKnowledge,
  presentOn,
  sceneSettlements,
  secretById,
  speakerAt,
  type GameState,
  keepWhatTheyHeld
} from '@engine/state'
import { repeatsAtPlace, secretOverlap } from './placeContext'

/**
 * The scene-end knowledge audit (knowledge pool design §§5.3, 7, 8; scene end calls §3, the 6.6 close sequence; Milestone
 * 6.6 task 6). One call in the scene-end wave, beside the witness calls, checks what the scene's passages taught:
 * the bookkeeper's heard marks are proposals, which it confirms by meaning (all of an entry, part, a mention, or none)
 * and may add a mark it missed; it also reports a rumor the narration settled in passing. The model judges meaning only.
 * Code decides who took each passage in (`hearersOf`, task 4b), whether the speaker could know it, who already knew it,
 * and what each listener learns: a report from the speaker, or firsthand from what was shown. A mark alone never grants
 * lasting knowledge, a part of a secret teaches nothing until splits exist (task 6c), and a failed audit grants nothing
 * but the director's settlements.
 *
 * Task 6a: confirmation, first knowers of what the pool already holds, settlements, recovery. Admitting new entries and
 * participants of shared history (6b), revisions, retirements and secret splits (6c) come next.
 */

type Degree = 'said' | 'part' | 'mention'

/** One passage of the closing scene: the opening's narration, the player's words, or a beat, with who took it in. */
export interface AuditPassage {
  /** `o.<n>` for the opening, `t<turn>.p` for the player's words, `t<turn>.<beat>` for a beat, all from 1. */
  id: string
  /** The turn's index, or -1 for the opening. */
  turn: number
  speaker: string
  text: string
  /** Everyone who took it in, the speaker included (task 4b's hearers; the player always). */
  hearers: string[]
}

/** A heard mark the bookkeeper recorded, put to the audit to confirm. */
export interface ProposedMark {
  id: string
  entry: string
  passage: string
}

/** A mark the audit confirmed or found: which entry, where, and how much came through (for a part, the words). */
export interface AuditMark {
  entry: string
  passage: string
  degree: Degree
  words?: string
  from: 'proposed' | 'missed'
}

/**
 * A rumor the narration settled in passing, and what that passage shows (§5.3; task 9a): one plain observation and a
 * short form, the wording those who saw it hold. Absent in logs from before task 9a.
 */
export interface InPassing {
  entry: string
  passage: string
  result: 'confirmed' | 'disproved'
  answer?: string
  short?: string
}

/**
 * Proof on screen of an answer already decided (§5.3; task 9a): the narration passages that together show it, and what
 * they show. `ref` names a director's decision this scene (`Turn.settled`); `entry` a rumor settled before this scene,
 * seen proved now. Those who took in every passage learn the answer; nobody learns it from a decision alone.
 */
export interface Proof {
  ref?: string
  entry?: string
  result: 'confirmed' | 'disproved'
  passages: string[]
  answer: string
  short: string
}

/**
 * A new entry the audit proposes (§§5.2, 8; task 6b): what a passage established that later play needs, in a sentence,
 * how it came up (shown by the narration, said firsthand with support, or passed on), the entries the speaker's
 * knowledge rests on, its ties and keywords, and the entries it was compared against. Code sets the kind.
 */
export interface Admission {
  passage: string
  text: string
  short: string
  how: 'shown' | 'firsthand' | 'hearsay'
  support: string[]
  ties: { people: string[]; places: string[]; groups: string[] }
  keywords: string[]
  compared: string[]
  /** Entries it contradicts: then it is never admitted (a contrary assertion stays the speaker's claim). */
  conflicts: string[]
}

/** A past event the bookkeeper recorded told on screen (4c), put to the audit to confirm. */
export interface ProposedHistory {
  id: string
  passage: string
  by: string
  with: string[]
  words: string
}

/** A secret that came out in part (§10.2; task 6c): the part that stands alone, what is still kept, a safe topic for each. */
export interface Split {
  entry: string
  passage: string
  part: string
  partTopic: string
  rest: string
  restTopic: string
}

/** A fact the scene showed changed (§8; task 6c): the fact as it now stands, and how the change came up. */
export interface Change {
  entry: string
  passage: string
  how: 'shown' | 'firsthand'
  text: string
  short: string
}

/** A shared event the audit kept (§7, shared history): the observable event, and who took part in it. */
export interface HistoryCheck {
  passage: string
  by: string
  participants: string[]
  event: string
}

/** What the audit concluded; `failed` when its reply couldn't be used, even after the correction attempt. */
export interface AuditOutcome {
  marks: AuditMark[]
  settled: InPassing[]
  /** Proof of answers already decided (task 9a); absent before it or without an audit. */
  proofs?: Proof[]
  /** New entries to admit (6b); absent before 6b's reading or without an audit. */
  admissions?: Admission[]
  /** Shared events to keep (6b). */
  history?: HistoryCheck[]
  /** New entries held back because a relevant entry was never compared, even after the correction attempt. */
  deferred?: string[]
  /** Secrets that came out in part, to split (6c). */
  splits?: Split[]
  /** Facts the scene showed changed, to revise (6c). */
  changes?: Change[]
  /** What the audit's reply got wrong, read by code, including what the correction attempt was told. */
  problems: string[]
  failed?: string
}

/**
 * The audit for the logs: its calls, what it concluded, and what code turned down when applying it. Since task 8 also
 * the entries put to it and how many the cap left out, and the relevant entries the first reply's new entries weren't
 * compared with (the correction attempt is shown them); older logs have neither.
 */
export interface AuditTrace {
  sceneId: string
  at: string
  calls: CallTrace[]
  outcome: AuditOutcome
  /** Proposed marks the audit left unconfirmed. */
  unconfirmed: string[]
  candidates?: { shown: string[]; over: number }
  missing?: string[]
}

/**
 * What kind of refusal a message from `applyAudit` is (task 8), for the bench: the per-scene or per-secret limit
 * (`limit`), someone said what they couldn't know (`unauthorized`), a claim or contradiction that stays the speaker's
 * (`claim`), something that would say a secret or the director's details (`secret`), something already in the pool or
 * already settled (`duplicate`), held back as an ambiguous overlap with a secret (`held`), or anything else. Read from the messages this file writes, so they stay together.
 */
export function refusalKind(message: string): 'limit' | 'unauthorized' | 'claim' | 'secret' | 'held' | 'duplicate' | 'other' {
  if (/over the limit of \d+ new entries|at the limit of \d+ pieces/.test(message)) return 'limit'
  if (/couldn't know it/.test(message)) return 'unauthorized'
  if (/a claim|contradicts|contrary assertion/.test(message)) return 'claim'
  if (/says a secret|only the director holds|doesn't stand alone/.test(message)) return 'secret'
  if (/held back: /.test(message)) return 'held'
  if (/already in the pool|already settled/.test(message)) return 'duplicate'
  return 'other'
}

/** Every passage of the closing scene, in order, with who took each in. */
export function auditPassages(_content: Pack, state: GameState): AuditPassage[] {
  const scene = state.scene!
  const opening = (scene.opening ?? []).map((b, i): AuditPassage => ({
    id: `o.${i + 1}`,
    turn: -1,
    speaker: 'narration',
    text: b.text,
    hearers: presentOn(scene, 0)
  }))
  return [
    ...opening,
    ...scene.turns.flatMap((t, i) => [
      { id: `t${i + 1}.p`, turn: i, speaker: 'player', text: t.player, hearers: hearersOf(scene, i, 'player') },
      ...t.beats.map((_, b) => ({
        id: `t${i + 1}.${b + 1}`,
        turn: i,
        speaker: speakerAt(t, b + 1),
        text: t.beats[b]!.text,
        hearers: hearersOf(scene, i, b + 1)
      }))
    ])
  ]
}

const POOL_ID = /^knowledge\.(.+)\.(\d+)$/

/**
 * The bookkeeper's heard marks as proposals (§7, item 2): each pool fact a line said (`said`, by its line) and each
 * secret that came out (`out`), by entry. A said fact recorded without its line can't be put to the audit and teaches no
 * one.
 */
export function proposedMarks(content: Pack, state: GameState): ProposedMark[] {
  const scene = state.scene!
  const out: ProposedMark[] = []
  scene.turns.forEach((t, i) => {
    for (const f of t.records?.said ?? []) {
      const m = POOL_ID.exec(f.fact)
      if (m && f.at) out.push({ id: '', entry: m[1]!, passage: `t${i + 1}.${f.at}` })
    }
    for (const o of t.records?.out ?? []) {
      const s = secretById(content, state, o.secret)
      if (s) out.push({ id: '', entry: s.entry.id, passage: `t${i + 1}.${o.at === 'player' ? 'p' : o.at}` })
    }
  })
  const unique = out.filter((p, i) => out.findIndex((x) => x.entry === p.entry && x.passage === p.passage) === i)
  return unique.map((p, i) => ({ ...p, id: `m${i + 1}` }))
}

/** The past events the bookkeeper recorded told on screen this scene (task 4c), as proposals. */
export function proposedHistory(state: GameState): ProposedHistory[] {
  return state
    .scene!.turns.flatMap((t, i) =>
      (t.records?.history ?? []).map((h) => ({
        passage: `t${i + 1}.${h.at === 'player' ? 'p' : h.at}`,
        by: h.by,
        with: h.with,
        words: h.words
      }))
    )
    .map((h, i) => ({ ...h, id: `h${i + 1}` }))
}

/**
 * What the audit's new entries may be tied to (§8): the people of the pack who were in the scene or in a told event and
 * the player, the places the scene was at (its scene files and their codex places), and the groups of the people there.
 */
export function tieOptions(content: Pack, state: GameState): { people: string[]; places: string[]; groups: string[] } {
  const scene = state.scene!
  const people = [...new Set([...Object.keys(scene.presence), ...proposedHistory(state).flatMap((h) => [h.by, ...h.with])])].filter(
    (id) => !!characterById(content, id)
  )
  const files = [...new Set([scene.locationId, ...scene.moves.flatMap((m) => [m.from, m.to])])]
  const places = [
    ...new Set(
      files.flatMap((id) => {
        const l = locationById(content, id)
        const codex = l ? placeIdOf(l) : undefined
        return codex ? [id, codex] : [id]
      })
    )
  ]
  const groups = [
    ...new Set(
      people.flatMap((id) => {
        const f = characterById(content, id)?.faction
        return f ? factionChain(content.setting, f).map((x) => x.id) : []
      })
    )
  ]
  return { people: ['player', ...people], places, groups }
}

/**
 * The entries a proposed new entry must be compared against (§8, the second lookup in code): every current entry that
 * shares a tie with it and says something about the same thing (one of its keywords in the new text, or two content words
 * in common). A missed one holds the new entry back.
 */
export function relevantTo(content: Pack, state: GameState, a: Pick<Admission, 'text' | 'ties'>, extra: readonly Entry[] = []): Entry[] {
  const view = pool(content.knowledge ?? [], state.knowledge)
  const words = contentWords(a.text)
  return [...view.current.values(), ...extra].filter((e) => {
    const tied =
      e.ties.people.some((p) => a.ties.people.includes(p)) ||
      e.ties.places.some((p) => a.ties.places.includes(p)) ||
      e.ties.groups.some((g) => a.ties.groups.includes(g))
    if (!tied) return false
    const shared = [...contentWords(`${e.short} ${e.text}`)].filter((w) => words.has(w)).length
    return e.keywords.some((k) => mentions(a.text, k)) || shared >= 2
  })
}

/** The audit's candidates: the proposed entries, the rumors settled this scene, and entries whose keywords a passage says. */
export const auditCandidates = (...args: Parameters<typeof relevantEntries>): Entry[] => relevantEntries(...args).slice(0, AUDIT_CANDIDATES)

/** Every entry relevant to the audit, before the cap: `auditCandidates` keeps the first `AUDIT_CANDIDATES`. */
export function relevantEntries(
  content: Pack,
  state: GameState,
  passages: AuditPassage[],
  proposed: ProposedMark[],
  extra: readonly string[] = []
): Entry[] {
  const view = pool(content.knowledge ?? [], state.knowledge)
  const first = new Set([
    ...proposed.map((p) => p.entry),
    ...sceneSettlements(state.scene!).flatMap((s) => (s.entry ? [s.entry] : [])),
    ...extra
  ])
  const all = [...view.current.values()]
  const said = all.filter((e) => !first.has(e.id) && e.keywords.some((k) => passages.some((p) => mentions(p.text, k))))
  return [...all.filter((e) => first.has(e.id)), ...said]
}

/** At most this many entries go to the audit (*tune*): the proposed ones and settlements come first in the pack's order. */
export const AUDIT_CANDIDATES = 24

const name = (content: Pack, state: GameState, id: string) =>
  id === 'player' ? state.player.name : id === 'narration' ? 'Narration' : firstName(characterById(content, id)?.name ?? id)

const AUDIT_TASK = `You check what one scene of a visual-novel RPG taught the people in it. You judge meaning only: the game decides who heard each passage, who could know it and who learns it.

Reply with only a JSON object:
{"marks": [{"id": "m1", "degree": "said", "words": ""}], "missed": [{"entry": "...", "at": "t2.3", "degree": "said", "words": ""}], "settled": [{"entry": "...", "at": "t3.1", "true": true, "answer": "...", "short": "..."}], "proof": [{"id": "s1", "at": ["t3.1"], "answer": "...", "short": "..."}], "new": [{"at": "t2.3", "text": "...", "short": "...", "how": "shown", "support": [], "ties": {"people": [], "places": [], "groups": []}, "keywords": [], "compared": [], "conflicts": []}], "history": [{"id": "h1", "keep": false, "participants": [], "event": "..."}], "split": [{"entry": "...", "at": "t2.3", "part": "...", "part_topic": "...", "rest": "...", "rest_topic": "..."}], "changed": [{"entry": "...", "at": "t2.3", "how": "shown", "text": "...", "short": "..."}]}

- marks: one for each proposed mark, by its id. degree is "said" when someone who had never heard the entry would learn all of it from that passage (with what was said before it in the scene), in any words; "part" when only some of it came through, with words: the part that came through, copied exactly from the passage; "mention" when the passage only names it or refers to it; "none" when it doesn't say the entry, or says its opposite, denies it, asks about it, guesses at it or hints.
- missed: a passage that said an entry from the list as true, or the narration showed it, with no proposed mark: entry, at (the passage's id), degree and words as above. Most scenes have none: [].
- settled: a rumor from the list that the narration showed true or false in passing: entry, at (the narration passage), true or false; answer: one plain sentence of only what that passage shows, as something seen ("The board came up and there was nothing under it."), never why, never who said the rumor; short: a few words of it. A rumor already settled counts only when the passage shows the same answer. Most scenes have none: [].
- proof: one for each decision under "Settled by the director", by its id: at: the narration passages that together show the answer to someone watching (the cache seen under the board; the hiding place seen empty), or [] when none does. A failed attempt, a check that worked, a denial or someone's word is not proof. answer and short as for settled.
- new: something a passage established that later play will need and no entry on the list holds: a place, person or group with a continuing role, a change to the world, or history with consequences. A passing remark, a habit, a mood or small talk is none; something an entry already says is a mark, not new. at: the passage; text: one plain sentence of what it established, only as much as the passage says; short: a few words; how: "shown" (the narration shows it), "firsthand" (the speaker says it from their own knowledge or experience) or "hearsay" (passed on: "word is", "they say", or beyond what the speaker could know); support: for "firsthand", the ids of the entries the speaker's knowledge rests on, or "experience" when they lived through it; ties: people, places and groups from the lists below that it is about; keywords: a few words from the text it would come up by; compared: the ids of every entry on the list about the same people, places or groups and the same subject, which you checked it against; conflicts: those of them it contradicts. Never a secret, a guess, a lie, a dodge, someone describing themselves, or a step-by-step procedure nobody wrote down (an order of valves, a code) made up in talk. A line that says the opposite of an entry is none: it stays that speaker's claim. Most scenes have none: [].
- history: one for each told event below, by its id: keep is true only when it answers a direct question about the past, explains a relationship that goes on, or gives a concrete lead; participants: the ids of those the passage shows took part in it (the teller among them; naming someone is not their taking part); event: what anyone there would have seen happen, in one sentence, from the words said, without why or how anyone felt.
- split: when a mark on a secret is "part" and the part that came out stands alone as a whole statement later play needs: entry; at; part: that statement, only as much as came out; rest: what the secret still keeps, as a whole statement; part_topic and rest_topic: a harmless description of each, sharing no word with it ("something about her money"). Anything less than a part that stands alone is none: it teaches nothing. Most scenes have none: [].
- changed: when a passage showed that a fact on the list no longer holds as written because the world changed (the tithe moved, the stall was torn down): entry; at; how: "shown" (the narration shows it) or "firsthand" (someone who knew the fact says how it changed); text: the fact as it now stands, one sentence; short: a few words. Someone saying it was never so, or saying otherwise, is none: that stays their claim. Never a secret or a rumor. Most scenes have none: [].`

/**
 * The director's decisions this scene (`Turn.settled`), in order, each with an id for the audit (`s1`…), the turn it was
 * made on (a proof comes from that turn or later) and, for a rumor first heard here, its record's id (task 9a).
 */
export function decisionsOf(state: GameState) {
  const scene = state.scene!
  return scene.turns
    .flatMap((t, turn) => (t.settled ?? []).map((s) => ({ ...s, turn })))
    .map((s, i) => ({ ...s, id: `s${i + 1}`, target: s.entry ?? sceneRecordId(scene.id, s.ref) }))
}

/** The audit's prompt: the entries, the proposed marks, and the scene's passages with who took each in. */
export function buildAuditPrompt(content: Pack, state: GameState, extra: readonly string[] = []): Prompt {
  const scene = state.scene!
  const passages = auditPassages(content, state)
  const proposed = proposedMarks(content, state)
  const candidates = auditCandidates(content, state, passages, proposed, extra)
  const told = proposedHistory(state)
  const ties = tieOptions(content, state)
  const settled = sceneSettlements(scene)
  const decisions = decisionsOf(state)
  const entryLine = (e: Entry) => {
    const s = settled.find((x) => x.entry === e.id)
    const state_ =
      e.kind === 'rumor'
        ? s
          ? ` (settled: ${s.result === 'confirmed' ? 'true' : 'false'})`
          : e.settlement
            ? ` (settled: ${e.settlement.result === 'confirmed' ? 'true' : 'false'})`
            : ' (unsettled)'
        : ''
    const kept = content.characters.some((c) => c.keeping.some((k) => e.id === k.entry || e.id.startsWith(k.entry + '~')))
    return `- [${e.id}] ${kept ? 'secret' : e.kind}${state_}: ${e.text}`
  }
  const who = (ids: string[]) => ids.map((id) => name(content, state, id)).join(', ')
  return {
    system: AUDIT_TASK,
    user: [
      `Place: ${locationById(content, scene.locationId)?.name ?? scene.locationId}.`,
      `Entries:\n${candidates.length > 0 ? candidates.map(entryLine).join('\n') : '(none)'}`,
      `Proposed marks:\n${proposed.length > 0 ? proposed.map((p) => `- [${p.id}] ${p.passage}: ${p.entry}`).join('\n') : '(none)'}`,
      `Settled by the director (decided privately; say whether the narration showed the answer):\n${
        decisions.length > 0
          ? decisions
              .map(
                (d) => `- [${d.id}] t${d.turn + 1}: ${d.entry ?? `words said: "${d.text}"`}: ${d.result === 'confirmed' ? 'true' : 'false'}`
              )
              .join('\n')
          : '(none)'
      }`,
      `Told events:\n${told.length > 0 ? told.map((h) => `- [${h.id}] ${h.passage}: ${name(content, state, h.by)}${h.with.length > 0 ? `, saying ${h.with.map((x) => name(content, state, x)).join(', ')} took part` : ''}: "${h.words}"`).join('\n') : '(none)'}`,
      `For ties: people ${ties.people.map((id) => `${id} (${name(content, state, id)})`).join(', ')}; places ${ties.places.join(', ')}; groups ${ties.groups.length > 0 ? ties.groups.join(', ') : '(none)'}.`,
      `The scene (each passage: who said it, and who heard it):\n${passages
        .map((p) => `[${p.id}] ${name(content, state, p.speaker)} (heard by ${who(p.hearers)}): ${p.text}`)
        .join('\n')}`
    ].join('\n\n')
  }
}

const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : '')
const objects = (x: unknown): Record<string, unknown>[] =>
  Array.isArray(x) ? x.filter((o): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o)) : []
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .trim()
const inPassage = (words: string, text: string) => !!norm(words) && ` ${norm(text)} `.includes(` ${norm(words)} `)

/**
 * Reads the audit's reply against the scene: every proposed mark answered with a degree, a part's words found in its
 * passage, a missed mark's entry on the list and its passage real, a settlement in passing for an unsettled rumor at a
 * narration passage. Undefined outcome when the reply isn't a JSON object; problems say what to correct.
 */
export function readAudit(
  content: Pack,
  state: GameState,
  reply: string,
  extra: readonly string[] = []
): { outcome?: AuditOutcome; problems: string[]; missing: string[]; uncovered: string[] } {
  const body = reply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  let raw: unknown
  try {
    raw = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1))
  } catch {
    raw = undefined
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { problems: ['the reply was not a JSON object'], missing: [], uncovered: [] }
  const r = raw as Record<string, unknown>
  const passages = auditPassages(content, state)
  const proposed = proposedMarks(content, state)
  const candidates = auditCandidates(content, state, passages, proposed, extra)
  const problems: string[] = []
  const marks: AuditMark[] = []
  const degreeOf = (x: unknown, what: string): Degree | 'none' | undefined => {
    const d = str(x).toLowerCase()
    if (d === 'said' || d === 'part' || d === 'mention' || d === 'none') return d
    problems.push(`${what}: "${d}" isn't a degree`)
    return undefined
  }
  const answered = new Set<string>()
  for (const o of objects(r['marks'])) {
    const id = str(o['id'])
    const p = proposed.find((x) => x.id === id)
    if (!p) {
      problems.push(`mark ${id || '(no id)'}: not a proposed mark`)
      continue
    }
    const degree = degreeOf(o['degree'], `mark ${id}`)
    if (!degree) continue
    answered.add(id)
    if (degree === 'none') continue
    const words = str(o['words'])
    const text = passages.find((x) => x.id === p.passage)?.text ?? ''
    if (degree === 'part' && !inPassage(words, text)) problems.push(`mark ${id}: "${words}" isn't in passage ${p.passage}`)
    else marks.push({ entry: p.entry, passage: p.passage, degree, ...(degree === 'part' && { words }), from: 'proposed' })
  }
  for (const p of proposed) if (!answered.has(p.id)) problems.push(`mark ${p.id}: no answer`)
  for (const o of objects(r['missed'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const what = `missed ${entry || '(no entry)'} at ${at || '(nowhere)'}`
    const p = passages.find((x) => x.id === at)
    const degree = degreeOf(o['degree'], what)
    const words = str(o['words'])
    if (!candidates.some((e) => e.id === entry)) problems.push(`${what}: not on the list`)
    else if (!p) problems.push(`${what}: no such passage`)
    else if (!degree || degree === 'none') continue
    else if (degree === 'part' && !inPassage(words, p.text)) problems.push(`${what}: "${words}" isn't in the passage`)
    else if (!marks.some((m) => m.entry === entry && m.passage === at))
      marks.push({ entry, passage: at, degree, ...(degree === 'part' && { words }), from: 'missed' })
  }
  const settled: InPassing[] = []
  const proofs: Proof[] = []
  // What a passage shows of an answer (task 9a): a sentence whose words the passages carry, and a short form within it.
  const answerOf = (o: Record<string, unknown>, shownIn: AuditPassage[], what: string) => {
    const answer = str(o['answer'])
    const short = str(o['short'])
    if (!answer || !short) problems.push(`${what}: needs answer and short`)
    else if (!delivered(answer, shownIn.map((p) => p.text).join(' '))) problems.push(`${what}: the answer isn't what the narration shows`)
    else if (covers(answer, short) < 1) problems.push(`${what}: the short form says more than the answer`)
    else return { answer, short }
    return undefined
  }
  const decisions = decisionsOf(state)
  for (const o of objects(r['settled'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const what = `settled ${entry || '(no entry)'}`
    const e = candidates.find((x) => x.id === entry)
    const p = passages.find((x) => x.id === at)
    const truth = typeof o['true'] === 'boolean' ? o['true'] : undefined
    if (!e || (e.kind === 'fact' && !e.settlement)) problems.push(`${what}: not a rumor on the list`)
    else if (!p || p.speaker !== 'narration') problems.push(`${what}: ${at} isn't a narration passage`)
    else if (truth === undefined) problems.push(`${what}: no true or false`)
    else {
      const shown = answerOf(o, [p], what)
      if (!shown) continue
      const result = truth ? ('confirmed' as const) : ('disproved' as const)
      // Already decided (before this scene, or by the director here): proof of that answer, never a second settlement.
      const decided = decisions.find((d) => d.entry === entry)
      if (e.settlement || decided) {
        if (!proofs.some((x) => (x.entry ?? x.ref) === entry && x.passages.includes(at)))
          proofs.push({ ...(decided ? { ref: decided.ref } : { entry }), result, passages: [at], ...shown })
      } else if (!settled.some((s) => s.entry === entry)) settled.push({ entry, passage: at, result, ...shown })
    }
  }
  // Proof of each director's decision: the narration passages that show it, from its turn on, or none (task 9a).
  const proved = new Set<string>()
  for (const o of objects(r['proof'])) {
    const id = str(o['id']).replace(/^\[|\]$/g, '')
    const d = decisions.find((x) => x.id === id)
    if (!d) {
      problems.push(`proof ${id || '(no id)'}: not a decision`)
      continue
    }
    proved.add(id)
    const at = (Array.isArray(o['at']) ? o['at'] : o['at'] ? [o['at']] : []).map((x) => str(x).replace(/^\[|\]$/g, '')).filter(Boolean)
    if (at.length === 0) continue
    const shownIn = at.map((x) => passages.find((p) => p.id === x))
    const bad = at.filter((_, i) => {
      const p = shownIn[i]
      return !p || p.speaker !== 'narration' || p.turn < d.turn
    })
    if (bad.length > 0) {
      problems.push(`proof ${id}: ${bad.join(', ')} isn't narration from turn ${d.turn + 1} on`)
      continue
    }
    const shown = answerOf(o, shownIn as AuditPassage[], `proof ${id}`)
    if (shown && !proofs.some((x) => x.ref === d.ref)) proofs.push({ ref: d.ref, result: d.result, passages: at, ...shown })
  }
  for (const d of decisions) if (!proved.has(d.id)) problems.push(`proof ${d.id}: no answer`)
  // New entries (6b): a real passage, a sentence and how it came up, ties from the lists, and every relevant entry
  // compared. A relevant entry the audit was never shown is missing: it goes into the correction attempt.
  const ties = tieOptions(content, state)
  const shownIds = new Set(candidates.map((e) => e.id))
  const missing = new Set<string>()
  const uncovered: string[] = []
  const admissions: Admission[] = []
  const list = (x: unknown) => (Array.isArray(x) ? x : x === undefined || x === null || x === '' ? [] : [x]).map(str).filter(Boolean)
  for (const o of objects(r['new'])) {
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const text = str(o['text'])
    const how = str(o['how']).toLowerCase()
    const what = `new "${text.slice(0, 40) || '(no text)'}"`
    const p = passages.find((x) => x.id === at)
    const t = (typeof o['ties'] === 'object' && o['ties'] !== null ? o['ties'] : {}) as Record<string, unknown>
    const pick = (raw: unknown, allowed: string[], kind: string) =>
      list(raw).filter((x) => allowed.includes(x) || (problems.push(`${what}: ${kind} "${x}" isn't on the list; left out`), false))
    if (!p) problems.push(`${what}: no such passage (${at || 'none given'})`)
    else if (!text) problems.push(`${what}: no text`)
    else if (how !== 'shown' && how !== 'firsthand' && how !== 'hearsay') problems.push(`${what}: "${how}" isn't how it came up`)
    else {
      const a: Admission = {
        passage: at,
        text,
        short: str(o['short']) || text.split(/\s+/).slice(0, 8).join(' '),
        how,
        support: list(o['support']),
        ties: {
          people: pick(t['people'], ties.people, 'person'),
          places: pick(t['places'], ties.places, 'place'),
          groups: pick(t['groups'], ties.groups, 'group')
        },
        keywords: list(o['keywords']).map((k) => k.toLowerCase()),
        compared: [...list(o['compared']), ...list(o['conflicts'])],
        conflicts: list(o['conflicts'])
      }
      const relevant = relevantTo(content, state, a)
      const unshown = relevant.filter((e) => !shownIds.has(e.id))
      const unchecked = relevant.filter((e) => shownIds.has(e.id) && !a.compared.includes(e.id))
      for (const e of unshown) missing.add(e.id)
      if (unshown.length > 0) problems.push(`${what}: compare it with ${unshown.map((e) => e.id).join(', ')}, added to the list`)
      if (unchecked.length > 0) problems.push(`${what}: not compared with ${unchecked.map((e) => e.id).join(', ')}`)
      if (unshown.length + unchecked.length > 0) uncovered.push(at + ': ' + text)
      admissions.push(a)
    }
  }
  // Told events (6b): each answered; participants among those the teller named, the teller among them.
  const told = proposedHistory(state)
  const history: HistoryCheck[] = []
  for (const o of objects(r['history'])) {
    const id = str(o['id'])
    const h = told.find((x) => x.id === id)
    if (!h) {
      problems.push(`history ${id || '(no id)'}: not a told event`)
      continue
    }
    if (o['keep'] !== true) continue
    const event = str(o['event'])
    const named = new Set([h.by, ...h.with])
    const participants = list(o['participants']).filter(
      (x) => named.has(x) || (problems.push(`history ${id}: ${x} wasn't named as taking part; left out`), false)
    )
    if (!event) problems.push(`history ${id}: no event`)
    else if (!participants.includes(h.by)) problems.push(`history ${id}: the teller must have taken part`)
    else history.push({ passage: h.passage, by: h.by, participants: [...new Set(participants)], event })
  }
  // Splits and changes (6c): a real passage, an entry on the list, every field there. Code decides whether they apply.
  const splits: Split[] = []
  for (const o of objects(r['split'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const what = `split ${entry || '(no entry)'}`
    const fields = { part: str(o['part']), partTopic: str(o['part_topic']), rest: str(o['rest']), restTopic: str(o['rest_topic']) }
    if (!candidates.some((e) => e.id === entry)) problems.push(`${what}: not on the list`)
    else if (!passages.some((p) => p.id === at)) problems.push(`${what}: no such passage (${at || 'none given'})`)
    else if (Object.values(fields).some((v) => !v)) problems.push(`${what}: needs part, part_topic, rest and rest_topic`)
    else if (!splits.some((x) => x.entry === entry)) splits.push({ entry, passage: at, ...fields })
  }
  const changes: Change[] = []
  for (const o of objects(r['changed'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const how = str(o['how']).toLowerCase()
    const text = str(o['text'])
    const what = `changed ${entry || '(no entry)'}`
    if (!candidates.some((e) => e.id === entry)) problems.push(`${what}: not on the list`)
    else if (!passages.some((p) => p.id === at)) problems.push(`${what}: no such passage (${at || 'none given'})`)
    else if (how !== 'shown' && how !== 'firsthand') problems.push(`${what}: "${how}" isn't how it came up`)
    else if (!text) problems.push(`${what}: no text`)
    else if (!changes.some((x) => x.entry === entry))
      changes.push({ entry, passage: at, how, text, short: str(o['short']) || text.split(/\s+/).slice(0, 8).join(' ') })
  }
  return {
    outcome: { marks, settled, proofs, problems, admissions, history, splits, changes },
    problems,
    missing: [...missing],
    uncovered
  }
}

/**
 * The bookkeeper's proposals taken as confirmed, for a scene closed without the audit call (tests and tools, and the
 * summary screen's preview, which shows nothing the close won't): every proposed mark as all of its entry.
 */
export function confirmedAsProposed(content: Pack, state: GameState): AuditOutcome {
  return {
    marks: proposedMarks(content, state).map((p) => ({ entry: p.entry, passage: p.passage, degree: 'said', from: 'proposed' })),
    settled: [],
    problems: []
  }
}

/** An audit that couldn't run (its job failed): it grants nothing but the director's settlements. */
export function failedAudit(sceneId: string, error: string, now: () => number = Date.now): AuditTrace {
  return {
    sceneId,
    at: new Date(now()).toISOString(),
    calls: [],
    outcome: { marks: [], settled: [], problems: [error], failed: error },
    unconfirmed: []
  }
}

/** The audit's call id, for the logs. */
export const auditCallId = (sceneId: string, attempt = 1) => `${sceneId}:knowledge${attempt > 1 ? `:${attempt}` : ''}`

/**
 * Runs the audit for the closing scene (role `knowledge`, on the scene-end calls' model): one call, and one correction
 * attempt told what was wrong when the reply can't be read or has problems. A reply that still has problems is used for
 * what it got right; one that still can't be read fails the audit, which then grants nothing.
 */
export async function auditKnowledge(
  content: Pack,
  state: GameState,
  summarize: (prompt: Prompt) => Promise<LlmReply>,
  calls: CallTrace[] = [],
  now: () => number = Date.now
): Promise<AuditTrace> {
  const scene = state.scene!
  const prompt = buildAuditPrompt(content, state)
  const mine: CallTrace[] = []
  const ask = async (p: Prompt, attempt: number, extra: readonly string[] = []): Promise<ReturnType<typeof readAudit>> => {
    try {
      const reply = await traced(mine, { id: auditCallId(scene.id, attempt), role: 'knowledge', sceneId: scene.id }, p, now, () =>
        summarize(p)
      )
      return readAudit(content, state, reply, extra)
    } catch (error) {
      return { problems: [`the call failed: ${(error as Error).message}`], missing: [], uncovered: [] }
    }
  }
  const relevant = relevantEntries(content, state, auditPassages(content, state), proposedMarks(content, state))
  const candidates = {
    shown: relevant.slice(0, AUDIT_CANDIDATES).map((e) => e.id),
    over: Math.max(0, relevant.length - AUDIT_CANDIDATES)
  }
  let read = await ask(prompt, 1)
  const missing = read.missing
  if (read.problems.length > 0) {
    const first = read
    // The one correction attempt (§8): told what was wrong, and shown the entries a new one wasn't compared with.
    const shown = buildAuditPrompt(content, state, first.missing)
    const retry = await ask(
      {
        ...shown,
        user: `${shown.user}\n\nYour last reply had these problems:\n${first.problems.map((p) => `- ${p}`).join('\n')}\nReply again with the whole JSON object.`
      },
      2,
      first.missing
    )
    // The correction attempt is kept when it reads; otherwise whatever the first reply got right.
    read = retry.outcome ? { ...retry, problems: [...first.problems.map((p) => `first reply: ${p}`), ...retry.problems] } : first
  }
  calls.push(...mine)
  // A new entry still not compared with everything relevant is held back, never admitted on a blank comparison.
  const held = new Set(read.uncovered)
  const outcome: AuditOutcome = read.outcome
    ? {
        ...read.outcome,
        admissions: (read.outcome.admissions ?? []).filter((a) => !held.has(a.passage + ': ' + a.text)),
        deferred: read.uncovered,
        problems: read.problems
      }
    : { marks: [], settled: [], problems: read.problems, failed: read.problems.at(-1) ?? 'no reply' }
  const confirmed = new Set(outcome.marks.filter((m) => m.from === 'proposed').map((m) => `${m.entry}@${m.passage}`))
  return {
    sceneId: scene.id,
    at: new Date(now()).toISOString(),
    calls: mine,
    outcome,
    unconfirmed: proposedMarks(content, state)
      .filter((p) => !confirmed.has(`${p.entry}@${p.passage}`))
      .map((p) => p.id),
    candidates,
    missing
  }
}

/**
 * Applies the audit at the scene's close (§§5.3, 7), once per scene. First the settlements: the director's
 * (`Turn.settled`), then those the narration showed in passing, unless the director settled the same rumor. Then each
 * mark in passage order: a mention teaches nothing; part of a secret teaches nothing until splits (6c); otherwise
 * everyone who took the passage in, but its speaker and the entry's keepers, learns it, all of it or the part that came
 * through, as a report from the speaker or firsthand from what was shown. The speaker must have been able to say it:
 * they knew it going in, heard it earlier in the scene, or it is the narration. Someone who heard a rumor reported before
 * it was settled keeps it as reported. Recording the same account twice changes nothing.
 */
export function applyAudit(
  content: Pack,
  state: GameState,
  outcome: AuditOutcome
): { knowledge: Knowledge; refused: string[]; learned: Account[] } {
  const scene = state.scene!
  const authored = content.knowledge ?? []
  const refused: string[] = []
  const learnedNow: Account[] = []
  const director = sceneSettlements(scene)
  const preView = pool(authored, state.knowledge)
  const shown: Settled[] = outcome.failed
    ? []
    : outcome.settled.flatMap((s) => {
        const e = preView.current.get(s.entry)
        if (!e || director.some((d) => d.entry === s.entry)) return []
        return [
          {
            ref: `shown.${s.entry}`,
            entry: s.entry,
            version: e.version,
            text: e.text,
            result: s.result,
            reason: `shown on screen (${s.passage})`
          }
        ]
      })
  const settledHere = new Map([...director, ...shown].flatMap((s) => (s.entry && s.version ? [[s.entry, s.version] as const] : [])))
  // A rumor settled true becomes a fact nobody holds through its audience (task 7): those who held the rumor keep it.
  const settling = [...director, ...shown].filter(
    (s) => s.result === 'confirmed' && s.entry && !state.knowledge.applied.includes('settle:' + scene.id)
  )
  const kept = keepWhatTheyHeld(
    content,
    state,
    state.knowledge,
    settling.map((s) => s.entry!)
  )
  const settledResult = applySettlements(authored, kept, scene.id, scene.locationId, [...director, ...shown])
  refused.push(...settledResult.refused.map((r) => `settlement ${r}: already settled or changed`))
  let save = settledResult.save
  if (outcome.failed || save.applied.includes('audit:' + scene.id)) return { knowledge: save, refused, learned: learnedNow }
  save = { ...save, applied: [...save.applied, 'audit:' + scene.id] }
  const passages = auditPassages(content, state)
  const order = new Map(passages.map((p, i) => [p.id, i]))
  const people = new Set(['player', ...content.characters.map((c) => c.id)])
  // A piece split from a secret (`<entry>~<n>`, task 6c) is kept by the original's keepers.
  const keepers = (entry: string) =>
    content.characters.filter((c) => c.keeping.some((k) => k.entry === entry.split('~')[0])).map((c) => c.id)
  const knewGoingIn = (who: string, entry: string) =>
    keepers(entry).includes(who) || personalKnowledge(content, state, who).some((k) => k.entry.id === entry && k.account.degree === 'said')
  // Proof of an answer (§5.3; task 9a): those who took in every passage that shows it learn the answer, stored once on
  // the settled version. A decision with no proof, or proof of another answer, teaches nobody anything.
  const proofs = provenAnswers(state, outcome, shown, passages, refused)
  let view = pool(authored, save)
  const lessons = proofs.flatMap((x) => {
    const e = view.current.get(x.target)
    if (!e?.settlement || e.settlement.result !== x.result || (e.kind === 'fact') !== (x.result === 'confirmed')) {
      refused.push(`proof of ${x.target}: the world's answer is not what it shows; grants nothing`)
      return []
    }
    const answer = e.settlement.answer ?? { text: x.answer, short: x.short }
    if (!e.settlement.answer) {
      // Stored once on the settled version; a later proof reuses it.
      const withAnswer = { ...e, settlement: { ...e.settlement, answer } }
      const parsed = EntrySchema.safeParse(withAnswer)
      if (!parsed.success) {
        refused.push(`proof of ${x.target}: ${parsed.error.issues[0]?.message ?? 'not a valid answer'}`)
        return []
      }
      save = { ...save, changes: [...save.changes.filter((c) => !(c.id === e.id && c.version === e.version)), parsed.data] }
      view = pool(authored, save)
    }
    return [{ ...x, version: e.version, answer }]
  })
  // What each person holds as the scene is read in order: what they knew going in, then what they learned in it.
  const holding = new Map<string, Account>()
  const heldBy = (who: string, entry: string): Account | undefined =>
    holding.get(`${who}|${entry}`) ?? personalKnowledge(content, state, who).find((k) => k.entry.id === entry)?.account
  const teach = (account: Account) => {
    save = learned(save, account)
    learnedNow.push(account)
    const key = `${account.person}|${account.entry}`
    const now = save.accounts.find((a) => a.person === account.person && a.entry === account.entry)
    if (now) holding.set(key, now)
  }
  const heardSoFar = new Map<string, Set<string>>()
  type Step = { at: number; mark?: AuditOutcome['marks'][number]; lesson?: (typeof lessons)[number] }
  const steps = (
    [
      ...outcome.marks.map((m) => ({ at: order.get(m.passage) ?? 0, mark: m })),
      ...lessons.map((l) => ({ at: Math.max(...l.passages.map((p) => order.get(p) ?? 0)), lesson: l }))
    ] as Step[]
  ).sort((a, b) => a.at - b.at || Number(!!a.mark) - Number(!!b.mark))
  for (const step of steps) {
    if (step.lesson) {
      const l = step.lesson
      const heard = l.passages.map((id) => passages.find((p) => p.id === id)?.hearers ?? [])
      const learners = heard[0]!.filter((id) => people.has(id) && heard.every((h) => h.includes(id)))
      for (const person of learners)
        teach({
          entry: l.target,
          version: l.version,
          person,
          degree: 'said',
          meaning: l.answer.text,
          source: 'narration',
          basis: 'firsthand',
          holds: 'answer'
        })
      continue
    }
    const m = step.mark!
    const what = `${m.entry} at ${m.passage}`
    const p = passages.find((x) => x.id === m.passage)
    const e = view.current.get(m.entry)
    if (!p || !e) {
      refused.push(`${what}: no such ${p ? 'entry' : 'passage'}`)
      continue
    }
    if (m.degree === 'mention') continue
    // The narration that proves an answer teaches the answer, not the entry's words again.
    if (p.speaker === 'narration' && lessons.some((l) => l.target === e.id && l.passages.includes(p.id))) continue
    const secret = keepers(e.id).length > 0
    if (secret && m.degree === 'part') {
      // A part that stands alone is split off below (6c); anything less teaches nothing.
      if (!(outcome.splits ?? []).some((x) => x.entry === e.id && x.passage === m.passage))
        refused.push(`${what}: part of a secret that doesn't stand alone teaches nothing`)
      continue
    }
    const could = p.speaker === 'narration' || knewGoingIn(p.speaker, e.id) || !!heardSoFar.get(e.id)?.has(p.speaker)
    if (!could) {
      refused.push(`${what}: ${name(content, state, p.speaker)} couldn't know it; a claim`)
      continue
    }
    const firsthand = p.speaker === 'narration'
    // A speaker passes on what they hold at that point (§7; task 9a): the version and meaning they knew going in or
    // learned earlier in the scene, the report or the answer, attributed to them. Never the world's newer version.
    const theirs = firsthand ? undefined : heldBy(p.speaker, e.id)
    const before = settledHere.get(e.id)
    const version = theirs?.version ?? (before !== undefined && !firsthand ? before : e.version)
    const base = view.at(e.id, version) ?? e
    const meaning = m.degree === 'part' ? m.words! : (theirs?.meaning ?? base.text)
    const degree = m.degree === 'said' && theirs?.degree === 'part' ? 'part' : m.degree
    const learners = p.hearers.filter((id) => people.has(id) && id !== p.speaker && !keepers(e.id).includes(id))
    for (const person of learners)
      teach({
        entry: e.id,
        version,
        person,
        degree,
        meaning,
        source: firsthand ? 'narration' : p.speaker,
        basis: firsthand ? 'firsthand' : 'report',
        ...(theirs?.holds && m.degree !== 'part' && { holds: theirs.holds })
      })
    if (m.degree === 'said') heardSoFar.set(e.id, new Set([...(heardSoFar.get(e.id) ?? []), ...learners]))
  }
  const could = (speaker: string, entry: string) =>
    speaker === 'narration' || knewGoingIn(speaker, entry) || !!heardSoFar.get(entry)?.has(speaker)
  save = split(content, state, outcome, save, passages, could, keepers, refused, learnedNow)
  save = revise(content, state, outcome, save, passages, knewGoingIn, refused, learnedNow)
  const admitted = admit(content, state, outcome, save, passages, refused, learnedNow)
  return { knowledge: admitted, refused, learned: learnedNow }
}

/**
 * The answers proof on screen established this scene (§5.3; task 9a), checked in code: each director's decision the
 * audit found proved (from its turn on), each rumor the narration settled in passing, and proof now of a rumor settled
 * before. Every passage must be narration; a settlement in passing that the director's decision overrides counts as
 * proof of the director's answer when it shows the same one, and grants nothing when it shows another.
 */
function provenAnswers(
  state: GameState,
  outcome: AuditOutcome,
  shown: readonly Settled[],
  passages: AuditPassage[],
  refused: string[]
): { target: string; result: 'confirmed' | 'disproved'; passages: string[]; answer: string; short: string }[] {
  const decisions = decisionsOf(state)
  const narration = (ids: string[], from = -1) =>
    ids.length > 0 && ids.every((id) => passages.some((p) => p.id === id && p.speaker === 'narration' && p.turn >= from))
  const out: ReturnType<typeof provenAnswers> = []
  const add = (x: (typeof out)[number]) => {
    if (!out.some((y) => y.target === x.target)) out.push(x)
  }
  for (const x of outcome.proofs ?? []) {
    const d = x.ref !== undefined ? decisions.find((y) => y.ref === x.ref) : undefined
    if (x.ref !== undefined && !d) {
      refused.push(`proof of ${x.ref}: no such decision`)
      continue
    }
    if (!narration(x.passages, d?.turn ?? -1)) {
      refused.push(`proof of ${d?.target ?? x.entry}: not narration from the decision on`)
      continue
    }
    if (d && d.result !== x.result) {
      refused.push(`proof of ${d.target}: shows another answer than the director's; grants nothing`)
      continue
    }
    add({ target: d?.target ?? x.entry!, result: x.result, passages: x.passages, answer: x.answer, short: x.short })
  }
  for (const s of outcome.settled) {
    if (!s.answer || !s.short) continue
    const d = decisions.find((y) => y.entry === s.entry)
    if (d && d.result !== s.result) {
      refused.push(`proof of ${s.entry}: shows another answer than the director's; grants nothing`)
      continue
    }
    if (!d && !shown.some((y) => y.entry === s.entry)) continue
    if (!narration([s.passage], d?.turn ?? -1)) continue
    add({ target: s.entry, result: s.result, passages: [s.passage], answer: s.answer, short: s.short })
  }
  return out
}

/**
 * New entries and shared events (§§5.2, 7, 8; task 6b), in passage order, at most the ruleset's `scene.admit` a scene
 * (the rest logged as overflow). Code sets each new entry's kind from how it came up: shown by the narration is a fact;
 * said firsthand is a fact only when the speaker knew, going in, an entry it rests on that shares a tie or a word with it,
 * or lived through it (a told event of theirs in the same passage); anything else, the player's word included, is at most
 * a rumor. Never admitted: something an entry or an earlier new entry already says, something that says a secret, talk
 * about something an entry with director-only conditions reserves (only the narration showing it counts), a line
 * recorded as a leak, guess or talk around a secret, or one the audit found contradicts an entry. The speaker and everyone
 * who took the passage in become its first knowers, as accounts: the speaker firsthand (or as hearsay), the listeners as
 * the speaker's report, or firsthand from the narration. A shared event is one fact tied to its participants, who each
 * know it firsthand, present or not; the other listeners hold the teller's report. Nobody knows a new entry by audience.
 */
function admit(
  content: Pack,
  state: GameState,
  outcome: AuditOutcome,
  before: Knowledge,
  passages: AuditPassage[],
  refused: string[],
  learnedNow: Account[]
): Knowledge {
  const scene = state.scene!
  let save = before
  const authored = content.knowledge ?? []
  const order = new Map(passages.map((p, i) => [p.id, i]))
  const people = new Set(['player', ...content.characters.map((c) => c.id)])
  const isKept = (e: Entry) => content.characters.some((c) => c.keeping.some((k) => k.entry === e.id.split('~')[0]))
  const secrets = [...pool(authored, save).current.values()].filter(isKept)
  // What is known openly about a place, as it stood before this close: nothing this audit adds excuses an overlap.
  const publicFacts = [...pool(authored, state.knowledge).current.values()]
  const items = [
    ...(outcome.admissions ?? []).map((a) => ({ kind: 'new' as const, a, passage: a.passage })),
    ...(outcome.history ?? []).map((h) => ({ kind: 'history' as const, h, passage: h.passage }))
  ].sort((x, y) => (order.get(x.passage) ?? 0) - (order.get(y.passage) ?? 0))
  const limit = content.ruleset.scene.admit
  let n = 0
  const add = (raw: object, accounts: Omit<Account, 'entry' | 'version'>[], what: string) => {
    const parsed = EntrySchema.safeParse(raw)
    if (!parsed.success) {
      refused.push(`${what}: ${parsed.error.issues[0]?.message ?? 'not a valid entry'}`)
      return
    }
    const entry = parsed.data
    save = { ...save, changes: [...save.changes, entry] }
    for (const a of accounts) {
      const account = { ...a, entry: entry.id, version: 1 }
      save = learned(save, account)
      learnedNow.push(account)
    }
  }
  const recordAt = (passage: string) => {
    const m = /^t(\d+)\.(p|\d+)$/.exec(passage)
    if (!m) return undefined
    const t = scene.turns[Number(m[1]) - 1]
    const at = m[2] === 'p' ? 'player' : Number(m[2])
    return { t, at }
  }
  for (const item of items) {
    const p = passages.find((x) => x.id === item.passage)
    const text = item.kind === 'new' ? item.a.text : item.h.event
    const what = `${item.kind === 'new' ? 'new' : 'history'} "${text.slice(0, 40)}" at ${item.passage}`
    if (!p) {
      refused.push(`${what}: no such passage`)
      continue
    }
    // Against every kept secret and split piece, the text and the short form (§§8, 10; task 9a, issue 2).
    const forms = item.kind === 'new' ? [item.a.text, item.a.short] : [text]
    const overlaps = secrets.map((e) => secretOverlap(content, publicFacts, isKept, forms, e))
    if (overlaps.includes('secret')) {
      refused.push(`${what}: it says a secret`)
      continue
    }
    if (overlaps.includes('held')) {
      refused.push(`${what}: held back: it shares a word with a kept entry that nothing known about the place explains`)
      continue
    }
    const rec = recordAt(p.id)
    const claim =
      rec &&
      ['leaks', 'guesses', 'around', 'partial'].some((k) =>
        ((rec.t?.records?.[k as 'leaks'] ?? []) as { at: unknown }[]).some((x) => x.at === rec.at)
      )
    if (claim) {
      refused.push(`${what}: the line was a claim, a guess or talk around a secret`)
      continue
    }
    if (item.kind === 'new' && item.a.conflicts.length > 0) {
      refused.push(`${what}: contradicts ${item.a.conflicts.join(', ')}; it stays the speaker's claim`)
      continue
    }
    // A place both name, and what is known openly of it, don't make two facts one (§8; task 9a, issue 2).
    const known = [...pool(authored, save).current.values()].find((e) => repeatsAtPlace(content, publicFacts, isKept, text, e.text))
    // A rumor first heard here and settled at this close has its record already (§5.3; task 9a): the words heard go
    // into it, as the report they were, and nothing new is admitted.
    if (known && item.kind === 'new' && known.origin === 'scene:' + scene.id && known.settlement && known.version === 1) {
      const listeners = p.hearers.filter((id) => people.has(id) && id !== p.speaker)
      for (const person of [...(people.has(p.speaker) ? [p.speaker] : []), ...listeners]) {
        const account: Account = {
          entry: known.id,
          version: 1,
          person,
          degree: 'said',
          meaning: known.text,
          source: person === p.speaker ? 'hearsay' : p.speaker,
          basis: 'report'
        }
        save = learned(save, account)
        learnedNow.push(account)
      }
      continue
    }
    if (known) {
      refused.push(`${what}: already in the pool as ${known.id}`)
      continue
    }
    // What the author reserved (an entry with conditions only the director knows: a procedure's unwritten steps, a
    // job's terms) is settled by what the scene shows, never by talk (user, 2026-12-17: no improvised valve order).
    const reserved = item.kind === 'new' ? relevantTo(content, state, item.a).filter((e) => e.conditions) : []
    if (p.speaker !== 'narration' && reserved.length > 0) {
      refused.push(`${what}: it rests on ${reserved.map((e) => e.id).join(', ')}, whose details only the director holds`)
      continue
    }
    if (n >= limit) {
      refused.push(`${what}: over the limit of ${limit} new entries a scene`)
      continue
    }
    const listeners = p.hearers.filter((id) => people.has(id) && id !== p.speaker)
    if (item.kind === 'history') {
      const h = item.h
      add(
        {
          id: `${scene.id}-h${++n}`,
          version: 1,
          kind: 'fact',
          short: text.split(/\s+/).slice(0, 8).join(' '),
          text,
          ties: { people: h.participants },
          keywords: [],
          audience: {},
          origin: h.by
        },
        [
          ...h.participants.map((person) => ({
            person,
            degree: 'said' as const,
            meaning: text,
            source: person,
            basis: 'firsthand' as const
          })),
          ...listeners
            .filter((id) => !h.participants.includes(id))
            .map((person) => ({ person, degree: 'said' as const, meaning: text, source: h.by, basis: 'report' as const }))
        ],
        what
      )
      continue
    }
    const a = item.a
    const shown = p.speaker === 'narration'
    const supported =
      a.how === 'firsthand' &&
      p.speaker !== 'player' &&
      (a.support.some((id) => {
        const held = personalKnowledge(content, state, p.speaker).find((k) => k.entry.id === id && k.account.degree !== 'mention')
        if (!held) return false
        const e = held.entry
        return (
          e.ties.people.some((x) => a.ties.people.includes(x)) ||
          e.ties.places.some((x) => a.ties.places.includes(x)) ||
          e.ties.groups.some((x) => a.ties.groups.includes(x)) ||
          sharedWords(a.text, e.text) >= 2
        )
      }) ||
        (a.support.includes('experience') && (outcome.history ?? []).some((h) => h.passage === p.id && h.participants.includes(p.speaker))))
    const fact = shown || supported
    const keywords = a.keywords.filter((k) => mentions(a.text, k))
    add(
      {
        id: `${scene.id}-n${++n}`,
        version: 1,
        kind: fact ? 'fact' : 'rumor',
        short: a.short,
        text: a.text,
        ties: { people: a.ties.people, places: a.ties.places, groups: a.ties.groups },
        keywords,
        audience: {},
        origin: p.speaker
      },
      [
        ...(shown || !people.has(p.speaker)
          ? []
          : [
              {
                person: p.speaker,
                degree: 'said' as const,
                meaning: a.text,
                source: fact ? p.speaker : 'hearsay',
                basis: fact ? ('firsthand' as const) : ('report' as const)
              }
            ]),
        ...listeners.map((person) => ({
          person,
          degree: 'said' as const,
          meaning: a.text,
          source: shown ? 'narration' : p.speaker,
          basis: shown ? ('firsthand' as const) : ('report' as const)
        }))
      ],
      what
    )
  }
  return save
}

/** A secret is split into at most this many pieces, the remainder included, across scenes and reloads (§10.2; *tune*). */
export const MAX_PIECES = 3

/** How much of a statement's content another covers, from 0 to 1: the share of its content words the other has. */
const covers = (other: string, statement: string) => {
  const mine = [...contentWords(statement)]
  const there = contentWords(other)
  return mine.length === 0 ? 1 : mine.filter((w) => there.has(w)).length / mine.length
}

/** Whether at least half of a statement's content words were delivered in these words. */
const delivered = (statement: string, words: string) => {
  const mine = [...contentWords(statement)]
  const there = contentWords(words)
  return mine.length > 0 && mine.filter((w) => there.has(w)).length * 2 >= mine.length
}

/**
 * Secrets that came out in part (§10.2; task 6c). A split applies whole or not at all: the part must stand alone (the
 * audit's judgment), have come out in the passage (half its words there), be less than the whole and leave a remainder;
 * the speaker must have been able to say it; each piece needs a safe topic (`unsafeTopic`); and the original may not
 * pass `MAX_PIECES`, past which it stays whole and the block is logged. The remainder keeps the entry's id as a new
 * version; the part is a new entry `<root>~<n>`, kept by the original's keepers through their records. Everyone who
 * held the whole keeps both pieces; the other listeners learn only the part.
 */
function split(
  content: Pack,
  state: GameState,
  outcome: AuditOutcome,
  before: Knowledge,
  passages: AuditPassage[],
  could: (speaker: string, entry: string) => boolean,
  keepers: (entry: string) => string[],
  refused: string[],
  learnedNow: Account[]
): Knowledge {
  const scene = state.scene!
  const authored = content.knowledge ?? []
  let save = before
  const people = ['player', ...content.characters.map((c) => c.id)]
  for (const x of outcome.splits ?? []) {
    const what = `split ${x.entry} at ${x.passage}`
    const view = pool(authored, save)
    const e = view.current.get(x.entry)
    const p = passages.find((q) => q.id === x.passage)
    const root = x.entry.split('~')[0]!
    const pieces = [...view.current.values()].filter((q) => q.id.startsWith(root + '~'))
    const names = e ? e.ties.people.map((id) => characterById(content, id)?.name ?? '') : []
    const short = (t: string) => t.split(/\s+/).slice(0, 8).join(' ')
    const problem = !e
      ? 'no such entry'
      : keepers(e.id).length === 0
        ? 'not a secret'
        : !p
          ? 'no such passage'
          : !could(p.speaker, e.id)
            ? `${name(content, state, p.speaker)} couldn't know it`
            : 1 + pieces.length >= MAX_PIECES
              ? `at the limit of ${MAX_PIECES} pieces; it stays whole`
              : covers(x.part, e.text) >= 0.8
                ? 'the part is all of it'
                : !delivered(x.part, p.text)
                  ? "the part isn't what the passage said"
                  : covers(x.part, x.rest) >= 0.8
                    ? 'nothing is left to keep'
                    : (unsafeTopic({ topic: x.partTopic, short: short(x.part), text: x.part }, names) ??
                      unsafeTopic({ topic: x.restTopic, short: short(x.rest), text: x.rest }, names))
    if (problem) {
      refused.push(`${what}: ${problem}`)
      continue
    }
    const remainder = EntrySchema.safeParse({
      ...e!,
      version: e!.version + 1,
      text: x.rest,
      short: short(x.rest),
      topic: x.restTopic,
      origin: 'split:' + scene.id
    })
    const piece = EntrySchema.safeParse({
      id: `${root}~${pieces.length + 1}`,
      version: 1,
      kind: e!.kind,
      short: short(x.part),
      text: x.part,
      topic: x.partTopic,
      ties: e!.ties,
      keywords: e!.keywords.filter((k) => mentions(x.part, k)),
      audience: {},
      origin: 'split:' + e!.id
    })
    if (!remainder.success || !piece.success) {
      refused.push(`${what}: ${(remainder.error ?? piece.error)?.issues[0]?.message ?? 'not a valid entry'}`)
      continue
    }
    const atSplit = { ...state, knowledge: save }
    const holders = people.flatMap((id) => {
      const k = personalKnowledge(content, atSplit, id).find((q) => q.entry.id === e!.id)
      return k && k.account.degree === 'said' && k.account.version === e!.version ? [{ id, account: k.account }] : []
    })
    save = { ...save, changes: [...save.changes, remainder.data, piece.data] }
    const learn = (account: Account) => {
      save = learned(save, account)
      learnedNow.push(account)
    }
    for (const h of holders) {
      const { source, basis } = h.account
      learn({ entry: e!.id, version: remainder.data.version, person: h.id, degree: 'said', meaning: x.rest, source, basis })
      learn({ entry: piece.data.id, version: 1, person: h.id, degree: 'said', meaning: x.part, source, basis })
    }
    const firsthand = p!.speaker === 'narration'
    for (const person of p!.hearers.filter((id) => people.includes(id) && id !== p!.speaker && !holders.some((h) => h.id === id)))
      learn({
        entry: piece.data.id,
        version: 1,
        person,
        degree: 'said',
        meaning: x.part,
        source: firsthand ? 'narration' : p!.speaker,
        basis: firsthand ? 'firsthand' : 'report'
      })
  }
  return save
}

/**
 * Facts the scene showed changed (§8; task 6c). Only a demonstrated change revises a fact: the narration showing it, or
 * someone who knew the fact going in telling how it changed; anything else, and anything an entry with director-only
 * conditions reserves unless shown, stays a claim. Never a secret or a rumor (rumors are settled, not revised). The new
 * version is the world's; those who took the passage in, and the speaker, learn it; everyone else keeps the version
 * they last knew (their own account, or the audience's version from before the change).
 */
function revise(
  content: Pack,
  state: GameState,
  outcome: AuditOutcome,
  before: Knowledge,
  passages: AuditPassage[],
  knewGoingIn: (who: string, entry: string) => boolean,
  refused: string[],
  learnedNow: Account[]
): Knowledge {
  const scene = state.scene!
  const authored = content.knowledge ?? []
  let save = before
  const people = new Set(['player', ...content.characters.map((c) => c.id)])
  const kept = (id: string) => content.characters.some((c) => c.keeping.some((k) => k.entry === id.split('~')[0]))
  for (const x of outcome.changes ?? []) {
    const what = `changed ${x.entry} at ${x.passage}`
    const e = pool(authored, save).current.get(x.entry)
    const p = passages.find((q) => q.id === x.passage)
    const shown = p?.speaker === 'narration'
    const problem = !e
      ? 'no such entry'
      : !p
        ? 'no such passage'
        : kept(e.id) || e.kind !== 'fact'
          ? 'only a fact that is no secret is revised'
          : e.conditions && !shown
            ? 'its details only the director holds, so only the narration can show it changed'
            : !shown && (x.how !== 'firsthand' || !knewGoingIn(p.speaker, e.id))
              ? 'a contrary assertion; it stays a claim'
              : covers(x.text, e.text) === 1 && covers(e.text, x.text) === 1
                ? 'nothing changed'
                : !delivered(x.text, `${p.text} ${e.text}`)
                  ? "the change isn't what the passage said"
                  : undefined
    if (problem) {
      refused.push(`${what}: ${problem}`)
      continue
    }
    // The change is private to those who saw or heard it: the new version has no audience, and whoever held the old
    // one through its audience keeps it by their own account (task 7), never handed to a later joiner.
    const next = EntrySchema.safeParse({
      ...e!,
      version: e!.version + 1,
      text: x.text,
      short: x.short,
      origin: 'scene:' + scene.id,
      audience: {}
    })
    if (!next.success) {
      refused.push(`${what}: ${next.error.issues[0]?.message ?? 'not a valid entry'}`)
      continue
    }
    save = { ...keepWhatTheyHeld(content, state, save, [e!.id]), changes: [...save.changes, next.data] }
    const learners = [...new Set([...(shown ? [] : [p!.speaker]), ...p!.hearers])].filter((id) => people.has(id))
    for (const person of learners) {
      const own = person === p!.speaker || shown
      const account: Account = {
        entry: e!.id,
        version: next.data.version,
        person,
        degree: 'said',
        meaning: x.text,
        source: shown ? 'narration' : p!.speaker,
        basis: own ? 'firsthand' : 'report'
      }
      save = learned(save, account)
      learnedNow.push(account)
    }
  }
  return save
}
