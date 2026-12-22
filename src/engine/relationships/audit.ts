import { keywordHits, mentions } from '@engine/codex'
import {
  amountsSupported,
  firstName,
  negated,
  passageText,
  quotedIn,
  traced,
  type CallTrace,
  type LlmReply,
  type Prompt
} from '@engine/core'
import {
  applySettlements,
  settlementResult,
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
import { contentWords } from '@engine/scene'
import {
  hearersOf,
  theoriesOf,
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
 * 6.6 task 6). One job beside the witness calls checks what each passage conveyed, then reviews world changes:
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
  /** Earlier parts of one explanation. Everyone learning the whole must have received each of them. */
  requires?: string[]
  /** Earlier player questions needed to understand an answer. They narrow its audience only. */
  context?: string[]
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
  followUp?: boolean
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
  review?: Review
}

/** A past event the bookkeeper recorded told on screen (4c), put to the audit to confirm. */
export interface ProposedHistory {
  /** Bookkeeper label for comparison retrieval only. */
  cue?: string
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
  followUp?: boolean
  review?: Review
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

/** Mandatory decisions at close. A negative is an answer. An invalid row was submitted but stays open.
 * IDs use the audit's own numbering, with entry IDs namespaced for linked facts. These fields never enter a save. */
export interface AuditCoverage {
  required: string[]
  omitted: string[]
  open: string[]
  remaining: string[]
  first: ReplyForm
  /** Present on two-stage audits. First is the hearing call. */
  world?: ReplyForm
  retry?: ReplyForm
  /** Why we retried. A missing comparison against an entry already shown is an output problem. */
  correction?: 'output' | 'unshown' | 'both' | 'call failure'
}

type ReplyForm = 'object' | 'empty object' | 'unreadable' | 'failed'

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
  coverage?: AuditCoverage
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
        cue: h.event,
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

/** Related entries get an independent decision, never automatic learning. Stop at one hop. */
function linkedTo(entries: Entry[], proposed: ProposedMark[]): string[] {
  const ids = new Set(proposed.map((m) => m.entry))
  const related = new Set(entries.filter((e) => ids.has(e.id)).flatMap((e) => e.related ?? []))
  return entries.filter((e) => !ids.has(e.id) && (related.has(e.id) || e.related?.some((id) => ids.has(id)))).map((e) => e.id)
}

function selectedForReview(state: GameState, entries: Entry[]) {
  const ids = new Set(state.scene!.turns.flatMap((t) => t.reviewFacts ?? []))
  return entries.filter((e) => ids.has('knowledge.' + e.id + '.' + e.version))
}

/** Request an explicit verdict on a likely answer, even when bookkeeping was silent.
 * Search the original shortlist only. A comparison added during correction cannot open another obligation.
 * Author cues locate the exchange. Only the hearing review can judge what the speaker actually conveyed. */
function hearingReviews(content: Pack, state: GameState, entries: Entry[], proposed: ProposedMark[], passages: AuditPassage[]) {
  const required = new Set(linkedTo(entries, proposed))
  const marked = new Set(proposed.map((m) => m.entry))
  for (const e of selectedForReview(state, entries)) if (!marked.has(e.id)) required.add(e.id)
  const accounts = new Map<string, Set<string>>()
  for (const a of state.knowledge.accounts) {
    const key = a.entry + '.' + a.version
    if (!accounts.has(key)) accounts.set(key, new Set())
    accounts.get(key)!.add(a.person)
  }
  const prompts = new Map(passages.filter((p) => p.speaker === 'player').map((p) => [p.turn, p]))
  for (const e of entries) {
    if (marked.has(e.id) || required.has(e.id)) continue
    const holders = new Set([...e.audience.people, ...(accounts.get(e.id + '.' + e.version) ?? [])])
    for (const p of passages) {
      const q = prompts.get(p.turn)
      if (!q || !holders.has(p.speaker) || p.speaker === 'player' || !q.hearers.includes(p.speaker)) continue
      const cues = e.keywords.filter((word) => !mentions(name(content, state, p.speaker), word))
      const asked = keywordHits(cues, [q.text])
      const addressed = state.scene!.turns[p.turn]?.records?.private.some((line) => line.at === 'player' && line.to.includes(p.speaker))
      if ((asked && addressed) || keywordHits(cues, [q.text, p.text]) > 1) {
        required.add(e.id)
        break
      }
    }
  }
  return [...required]
}

/** A memory can be about another place. Start with the people and words of the recorded event.
 * Mentioning the current location or pointing to it can supply a place tie. Simply being there cannot. */
function historyTargets(content: Pack, state: GameState, all: Entry[], h: ProposedHistory, text: string): string[] {
  // The paraphrase can name a subject that was only implied by the passage.
  // Compare it too, without putting the label in the transcript as evidence.
  if (h.cue) text += ' ' + h.cue
  const actors = new Set([h.by, ...h.with])
  const kept = new Set(content.characters.flatMap((c) => c.keeping.map((k) => k.entry)))
  const isSecret = (e: Entry) => kept.has(e.id.split('~')[0]!)
  const location = locationById(content, state.scene!.locationId)
  const here = location && (mentions(text, location.name) || /\bhere\b/i.test(text))
  // A speaker can retell a report they heard under a completely different description. Compare it
  // before granting anyone firsthand history, even when the passage shares none of the report's words.
  const reports = new Set(state.knowledge.accounts.filter((a) => actors.has(a.person) && a.basis === 'report').map((a) => a.entry))
  for (const m of proposedMarks(content, state)) reports.add(m.entry)
  // Shared history has no keywords. Retrieve previous events from the participants'
  // firsthand accounts before deciding whether a new telling changes the story.
  const experienced = new Set(
    state.knowledge.accounts.filter((a) => actors.has(a.person) && a.source === a.person && a.basis === 'firsthand').map((a) => a.entry)
  )
  return all
    .filter(
      (e) =>
        (experienced.has(e.id) && e.ties.people.includes(h.by) && (!h.with.length || h.with.some((id) => e.ties.people.includes(id)))) ||
        ((e.kind === 'rumor' || e.settlement) &&
          (reports.has(e.id) || e.ties.people.some((id) => actors.has(id)) || e.keywords.some((k) => mentions(text, k)))) ||
        (isSecret(e) &&
          (e.ties.people.some((id) => actors.has(id) || mentions(text, name(content, state, id))) ||
            e.keywords.some((k) => mentions(text, k)) ||
            (here && (e.ties.places.includes(location.id) || mentions(e.text, location.name))) ||
            secretOverlap(content, all, isSecret, [text], e) !== 'clear'))
    )
    .map((e) => e.id)
}

/** Required evidence is never truncated. Optional candidates fill the remaining slots. */
function auditLists(content: Pack, state: GameState, passages: AuditPassage[], proposed: ProposedMark[], extra: readonly string[] = []) {
  const view = pool(content.knowledge ?? [], state.knowledge)
  const first = new Set([...proposed.map((p) => p.entry), ...sceneSettlements(state.scene!).flatMap((s) => (s.entry ? [s.entry] : []))])
  const all = [...view.current.values()]
  // An empty bookkeeper reply can omit even the scene's central allegation. Keep local reports
  // held by actual speakers available for the missed-passage review. This grants no mark.
  const local = new Set(all.filter((e) => e.kind === 'rumor' && e.ties.places.includes(state.scene!.locationId)).map((e) => e.id))
  if (local.size) {
    for (const speaker of new Set(passages.map((p) => p.speaker))) {
      if (speaker === 'narration') continue
      for (const { entry, account } of personalKnowledge(content, state, speaker)) {
        if (local.has(entry.id) && account.basis === 'report') first.add(entry.id)
      }
    }
  }
  for (const id of linkedTo(all, proposed)) first.add(id)
  for (const e of selectedForReview(state, all)) first.add(e.id)
  // Gather these before the first reply. A correction may already be needed for an unrelated item.
  for (const h of proposedHistory(state)) {
    const source = passages.find((p) => p.id === h.passage)?.text ?? h.words
    for (const id of historyTargets(content, state, all, h, source)) first.add(id)
  }
  // Optional comparisons compete on subject and ties. A repeated name
  // counts once and cannot become evidence of a disclosure.
  const texts = passages.map((p) => p.text)
  const speakers = new Set(passages.map((p) => p.speaker))
  const said = all
    .flatMap((e) => {
      if (first.has(e.id)) return []
      const hits = keywordHits(e.keywords, texts)
      if (!hits) return []
      const ties = Number(e.ties.people.some((id) => speakers.has(id))) + Number(e.ties.places.includes(state.scene!.locationId))
      return [{ e, hits, ties }]
    })
    .sort((a, b) => b.hits - a.hits || b.ties - a.ties)
    .map((x) => x.e)
  const mandatory = all.filter((e) => first.has(e.id))
  const requested = new Set(extra)
  const relevant = [...mandatory, ...said]
  // A newly requested comparison must not displace an entry used in the first reply.
  const shown = relevant.slice(0, Math.max(mandatory.length, AUDIT_CANDIDATES))
  for (const entry of all) {
    if (!requested.has(entry.id)) continue
    if (!shown.includes(entry)) shown.push(entry)
    if (!relevant.includes(entry)) relevant.push(entry)
  }
  return { relevant, shown }
}

export const relevantEntries = (...args: Parameters<typeof auditLists>): Entry[] => auditLists(...args).relevant
export const auditCandidates = (...args: Parameters<typeof auditLists>): Entry[] => auditLists(...args).shown

/** Optional candidates fill the remaining slots. Never truncate a mandatory decision or a requested comparison. */
export const AUDIT_CANDIDATES = 24

const name = (content: Pack, state: GameState, id: string) =>
  id === 'player' ? state.player.name : id === 'narration' ? 'Narration' : firstName(characterById(content, id)?.name ?? id)

type AuditStage = 'hearing' | 'world' | 'both'

const hearingTask = `For marks and missed, judge which listed entries came through. Treat the given audience of each passage as the limit. Never infer an unheard detail or grant access from a theory.
- marks: one for each proposed mark, by its id. degree is "said" when someone who had never heard the entry would learn all of it from that passage in any words. If this speaker delivers the whole entry across several lines, including the proposed passage, use degree "said" with "at":["t1.2","t1.4"] listing ALL necessary passage IDs in order. For example, an offer followed by the same speaker's response to it can together convey the full entry. Do not split one complete delivery into separate parts. Use earlier lines for context only unless cited. Never supply an accusation this speaker did not make. If the entry alleges who caused something, describing only the effect is not "said". A listener's theory stays their own. Use "part" when only some of it came through, with words: the part that came through, copied exactly from the passage; "mention" when the passage only names it or refers to it; "none" when it doesn't say the entry, or says its opposite, denies it, asks about it, guesses at it or hints.
- Read a short answer with its question. A clear confirmation can affirm a proposition asked about. Stated intent to accept can establish that an offer is still open. Non-acceptance alone cannot establish non-refusal. Discussing potential benefits, terms or costs may leave the existence of a concrete offer unclear. If an answer needs its question, include "context":["t1.p"] with the necessary player passage IDs. Never use the question itself as a source. Cite the actual replies in at.
- For each "said" check every material detail against the cited delivery. A missing date, actor, condition or decision means part or less. An explicit statement that the source is unknown can convey an allegation without identifying the source. Never infer a date or culprit from the entry.
- When recovering an unmarked secret in missed, consider whether the cited replies could still be true if a material part of the secret were false. For "said" explicitly set "alternative_possible": false only if the speaker settles every part through their own words or direct confirmations. Otherwise use part, mention or none. A question, a plausible inference or the speaker's silence cannot fill a gap.
- missed: answer EACH required entry, otherwise [] unless there is an unmarked delivery. Only for an entry from the list that was actually conveyed but lacks a proposed mark, or a required related entry. In entry copy just the ID between brackets, never the text, a person's name or a new claim. Use at for the passage ID. For several lines, cite only necessary passages from ONE speaker in increasing order, without questions or reactions from others. For "part", copy only a self-contained fragment from the last cited passage into words. If no such evidence exists for a required entry, answer with its ID and degree "none".`

function auditTask(hasDecisions: boolean, stage: AuditStage): string {
  const intro =
    'You check what one scene of a visual-novel RPG taught the people in it. Answer required decisions first. Omit unused arrays and optional empty fields. You judge meaning only: the game decides who heard each passage, who could know it and who learns it.'
  const hearingFields =
    '"marks": [{"id": "m1", "degree": "said", "words": ""}], "missed": [{"entry": "entry-id", "at": "t2.3", "degree": "said", "words": ""}]'
  if (stage === 'hearing')
    return `${intro}

Reply with only a JSON object:
{${hearingFields}}

${hearingTask}`
  const proof = hasDecisions
    ? '[{"id":"s1","at":["t3.1"],"scope":"claim","same_observation_possible":false,"finding":"ruled_out","answer":"..."}]'
    : '[]'
  const proofRule = hasDecisions
    ? 'One item for EACH director decision by id. Judge only what a witness can see from that turn onward. Give at (necessary narration ids in order) and finding for the claim those passages prove or disprove. Use {"id":"s1","at":[]} for no proof.'
    : 'No director decisions this scene. Return an empty array. Use settled for an answer shown in passing.'
  const fields = `"settled": [{"entry": "...", "at": "t3.1", "scope": "claim", "same_observation_possible": false, "finding": "as_claimed", "answer": "..."}], "proof": ${proof}, "new": [{"at": "t2.3", "follow_up": false, "text": "...", "short": "...", "how": "shown", "support": [], "ties": {"people": [], "places": [], "groups": []}, "keywords": [], "compared": [], "conflicts": [], "review": [{"entry":"entry-id","meaning":"distinct"}]}], "history": [{"id": "h1", "follow_up": false, "keep": false, "participants": [], "event": "..."}], "split": [{"entry": "...", "at": "t2.3", "part": "...", "part_topic": "...", "rest": "...", "rest_topic": "..."}], "changed": [{"entry": "...", "at": "t2.3", "how": "shown", "text": "...", "short": "..."}]`
  return `${intro}

Reply with only a JSON object:
{${stage === 'both' ? hearingFields + ', ' : ''}${fields}}

${stage === 'both' ? hearingTask : 'Review world changes and proof only. Read the checked marks as evidence of delivery, never as proof of truth. Do not return marks or missed.'}
- For every new item check all listed secrets in review and check entries sharing a tie in compared. For each new item and kept history, compare its full AND short meaning with related entries including secrets. Include "review": [{"entry":"id","meaning":"distinct"}] for these comparisons. Use distinct for unrelated facts or a shared topic only, duplicate for the same assertion, theory for speculation (even an accurate guess), partial or full for a disclosure, unsure if unresolved. Judge who did what, negation, amounts, timing and conditions, even in paraphrase. Never turn speculation into knowledge. A safe topic may not imply the hidden act even in different words. For split include "topics_safe": true only after checking both topics in context.
- settled: only for listed rumors WITHOUT a director decision this scene. Give entry, at (a narration passage) and finding when the passage proves or disproves the precise claim in passing. Omit unresolved claims. Most scenes have none.
- proof: ${proofRule} Talk, checks and failed attempts alone prove nothing.
- For both, first test the entire allegation including the actor, act and conditions. Could the identical observation occur with a different explanation? Seeing damage alone cannot show who caused it. Never narrow a claim about an actor to its effect. If the scope is just the effect or another explanation remains possible, omit the settled item or use proof with at: []. Only give an answer for scope "claim" with same_observation_possible false. Use finding "as_claimed" for direct proof, "ruled_out" for disproof, "other_cause" if another cause alone explains it. "effect_only" and "unknown" prove neither side. If only the effect is visible and responsibility is unknown, return at: [] even if the effect is certain. For both settled and proof with evidence, give answer: one brief, self-contained observation, short enough to display directly. Preserve actor, scope and negation. Never infer private reasons or who started the report.
- For new and history set follow_up true only when the passage gives a concrete next action or lead. This orders otherwise valid entries when space runs out.
- new: omit offers, terms, plans, subjective judgments and repeated information already represented elsewhere. Only include something a passage established that later play will need and no entry on the list holds: a place, person or group with a continuing role, a change to the world, or history with consequences. A passing remark, a habit, a mood or small talk is none; something an entry already says is a mark, not new. at: the passage; text: one plain sentence of what it established, only as much as the passage says; short: a few words; how: "shown" (the narration shows it), "firsthand" (the speaker says it from their own knowledge or experience) or "hearsay" (passed on: "word is", "they say", or beyond what the speaker could know); support: for "firsthand", the ids of the entries the speaker's knowledge rests on, or "experience" when they lived through it; ties: people, places and groups from the lists below that it is about; keywords: a few words from the text it would come up by; compared: the ids of every entry on the list about the same people, places or groups that you actually checked for conflicts or duplication; conflicts: those of them it contradicts. Never a secret, a guess, a lie, a dodge, someone describing themselves, or a step-by-step procedure nobody wrote down (an order of valves, a code) made up in talk. A line that says the opposite of an entry is none: it stays that speaker's claim. Most scenes have none: [].
- history: one for each told event below, by its id. Participants are ONLY the allowed IDs on that event, never an audience list. If kept, include the teller's ID and review every requested ID separately. If the story needs other participants, use keep:false. A retelling, denial or confession about a listed rumor cannot establish the alleged act as shared history. Return keep:false for that story. Check the whole account against earlier events involving these participants, even in different words. For a retelling or a conflicting version of the same event, use keep:false. Preserve a distinct event on the same subject separately. Use only listed participants. Keep is true only when it answers a direct question about the past, explains a relationship that goes on, or gives a concrete lead; participants: the ids of those the passage shows took part in it (the teller among them; naming someone is not their taking part); event: what anyone there would have seen happen, in one sentence, from the words said, without why or how anyone felt.
- split: when a mark on a secret is "part" and the part that came out stands alone as a whole statement later play needs: entry; at; part: that statement, only as much as came out; rest: what the secret still keeps, as a whole statement; part_topic and rest_topic: a harmless description of each, sharing no word with it ("something about her money"). Anything less than a part that stands alone is none: it teaches nothing. Most scenes have none: [].
- changed: when a passage showed that a fact on the list no longer holds as written because the world changed (the tithe moved, the stall was torn down): entry; at; how: "shown" (the narration shows it) or "firsthand" (someone who knew the fact says how it changed); text: the fact as it now stands, one sentence; short: a few words. Someone saying it was never so, or saying otherwise, is none: that stays their claim. Never a secret or a rumor. Most scenes have none: [].`
}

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
export function buildAuditPrompt(
  content: Pack,
  state: GameState,
  extra: readonly string[] = [],
  stage: AuditStage = 'both',
  confirmed: AuditMark[] = [],
  retryEmptyHearing = false,
  historyReviews?: Map<string, string[]>
): Prompt {
  const scene = state.scene!
  const passages = auditPassages(content, state)
  const proposed = proposedMarks(content, state)
  const candidates = auditCandidates(content, state, passages, proposed, extra)
  const linked = hearingReviews(
    content,
    state,
    extra.length ? auditCandidates(content, state, passages, proposed) : candidates,
    proposed,
    passages
  )
  // When the hearing call exhausted its allowance, retry only required hearing decisions.
  // Retain the full list for mixed corrections so no world comparison loses its evidence.
  const required = new Set([...proposed.map((m) => m.entry), ...linked])
  const listed = retryEmptyHearing && stage === 'hearing' ? candidates.filter((e) => required.has(e.id)) : candidates
  const allowedMisses = retryEmptyHearing ? linked : candidates.map((e) => e.id)
  const told = proposedHistory(state)
  const ties = tieOptions(content, state)
  const settled = sceneSettlements(scene)
  const decisions = decisionsOf(state)
  const eventLine = (h: ProposedHistory) => {
    const source = passages.find((p) => p.id === h.passage)?.text ?? h.words
    const targets = [...new Set([
      ...historyTargets(content, state, candidates, h, source),
      ...(historyReviews?.get(h.id) ?? [])
    ])]
    const others = h.with.length ? ', saying ' + h.with.map((x) => name(content, state, x)).join(', ') + ' took part' : ''
    const review = targets.length ? ' If kept, include review for: ' + targets.join(', ') + '.' : ''
    const rumors = targets.filter((id) => candidates.some((e) => e.id === id && (e.kind === 'rumor' || e.settlement)))
    const reminder = rumors.length ? ' If this retells or answers ' + rumors.join(', ') + ', use keep:false.' : ''
    return `- [${h.id}] ${h.passage}: ${name(content, state, h.by)}${others}: "${h.words}" Allowed participant IDs: ${[...new Set([h.by, ...h.with])].join(', ')} (teller ${h.by}).${review}${reminder}`
  }
  const decisionLine = (d: ReturnType<typeof decisionsOf>[number]) => {
    const allowed = passages.filter((p) => p.turn >= d.turn && p.speaker === 'narration').map((p) => p.id)
    return `- [${d.id}] t${d.turn + 1}: ${d.entry ? `[${d.entry}] ` : ''}${d.text} Eligible narration IDs: ${allowed.join(', ') || 'none'}. If none establish this precise claim or its opposite, use at: [].`
  }
  const entryLine = (e: Entry) => {
    const state_ = settled.some((x) => x.entry === e.id)
      ? ' (use proof)'
      : e.settlement
        ? ' (decided previously)'
        : e.kind === 'rumor'
          ? ' (unsettled)'
          : ''
    const keepers = content.characters.filter((c) => c.keeping.some((k) => e.id === k.entry || e.id.startsWith(k.entry + '~')))
    const context = keepers.length ? ' (short: ' + e.short + ', kept by ' + keepers.map((c) => c.name).join(', ') + ')' : ''
    return `- [${e.id}] ${keepers.length ? 'secret' : e.kind}${state_}: ${e.text}${context}`
  }
  const who = (ids: string[]) => ids.map((id) => name(content, state, id)).join(', ')
  const markLine = (p: ProposedMark) => {
    const e = candidates.find((x) => x.id === p.entry)
    const note = e?.kind === 'rumor' ? ' (Did this speaker convey the allegation? Effect alone: none.)' : ''
    return `- [${p.id}] ${p.passage}: ${p.entry}${note}`
  }
  const deliveries = confirmed.map((m) => {
    const ids = [...(m.requires ?? []), m.passage]
    const source = passages.find((p) => p.id === m.passage)
    const evidence = [...(m.context ?? []), ...ids]
    const audience =
      source?.hearers.filter(
        (id) => id !== source.speaker && evidence.every((at) => passages.find((p) => p.id === at)?.hearers.includes(id))
      ) ?? []
    return `- [${m.entry}] ${ids.join(', ')}: ${m.degree}${m.words ? ' ' + JSON.stringify(m.words) : ''} (heard by ${who(audience) || 'nobody else'})`
  })
  return {
    system: auditTask(decisions.length > 0, stage),
    user: [
      `Place: ${locationById(content, scene.locationId)?.name ?? scene.locationId}.`,
      `Entries:\n${listed.length > 0 ? listed.map(entryLine).join('\n') : '(none)'}`,
      ...(stage === 'world'
        ? []
        : [
            `Use these IDs only for missed.entry: ${allowedMisses.join(', ') || '(none)'}.`,
            `Proposed marks:\n${proposed.length > 0 ? proposed.map(markLine).join('\n') : '(none)'}`,
            ...(linked.length
              ? [
                  `Related entries requiring separate answers: ${linked.join(', ')}. For EACH include a missed item, even for degree "none". Read the whole scene. For an explanation spread across lines by the same speaker give at as an ordered array of the necessary passage ids. Use "said" only if they convey the full entry including its conditions and limits. Never infer one entry from another.`
                ]
              : [])
          ]),
      ...(stage === 'hearing'
        ? []
        : [
            `Checked marks (subject to speaker access):\n${deliveries.join('\n') || '(none)'}`,
            `Settled by the director (decided privately; say whether the narration showed the answer):\n${
              decisions.length > 0 ? decisions.map(decisionLine).join('\n') : '(none)'
            }`,
            `Told events:\n${told.length > 0 ? told.map(eventLine).join('\n') : '(none)'}`,
            `For ties: people ${ties.people.map((id) => `${id} (${name(content, state, id)})`).join(', ')}; places ${ties.places.join(', ')}; groups ${ties.groups.length > 0 ? ties.groups.join(', ') : '(none)'}.`
          ]),
      `The scene (each passage: who said it, and who heard it):\n${passages
        .map((p) => `[${p.id}] ${name(content, state, p.speaker)} (heard by ${who(p.hearers)}): ${p.text}`)
        .join('\n')}`
    ].join('\n\n')
  }
}

const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : '')
const objects = (x: unknown): Record<string, unknown>[] =>
  Array.isArray(x) ? x.filter((o): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o)) : []
interface Review {
  distinct: string[]
  duplicate?: string
  protected?: string
}

interface AuditRead {
  form: ReplyForm
  world?: ReplyForm
  repair?: AuditStage
  submitted?: Set<string>
  unshownProblems?: number
  outcome?: AuditOutcome
  problems: string[]
  missing: string[]
  uncovered: string[]
  // Include explicit negatives. They have no state change, but are still final answers.
  answered?: Set<string>
  proved?: Set<string>
  histories?: Set<string>
  historyReviews?: Map<string, string[]>
  linkedAnswers?: Set<string>
}

/** Pending proposals keep their original passage, wording, source and ties. Only the comparison is incomplete. */
function pendingAdmissions(read?: AuditRead) {
  const held = new Set(read?.uncovered)
  return (read?.outcome?.admissions ?? [])
    .filter((a) => held.has(a.passage + ': ' + a.text))
    .map((claim, i) => ({ id: `a${i + 1}`, claim }))
}

function validSequence(passages: AuditPassage[], ids: string[], speaker: string): boolean {
  let last = -1
  for (const id of ids) {
    const i = passages.findIndex((p) => p.id === id)
    if (i <= last || passages[i]!.speaker !== speaker) return false
    last = i
  }
  return true
}

function validContext(passages: AuditPassage[], ids: string[], answers: string[]): boolean {
  return ids.every((id) => {
    const q = passages.find((p) => p.id === id)
    return (
      q?.speaker === 'player' &&
      answers.some((answer) => {
        const p = passages.find((a) => a.id === answer)
        return p && p.turn >= q.turn && p.speaker !== 'player' && p.speaker !== 'narration' && q.hearers.includes(p.speaker)
      })
    )
  })
}

const inPassage = (words: string, text: string) => !/…|\.{3}/.test(words) && quotedIn(words, text)

/**
 * Reads the audit's reply against the scene: every proposed mark answered with a degree, a part's words found in its
 * passage, a missed mark's entry on the list and its passage real, a settlement in passing for an unsettled rumor at a
 * narration passage. Undefined outcome when the reply isn't a JSON object; problems say what to correct.
 */
export function readAudit(
  content: Pack,
  state: GameState,
  reply: string,
  extra: readonly string[] = [],
  prior?: AuditRead,
  stage: AuditStage = 'both'
): AuditRead {
  const body = reply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  let raw: unknown
  try {
    raw = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1))
  } catch {
    raw = undefined
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { form: 'unreadable', problems: ['the reply was not a JSON object'], missing: [], uncovered: [] }
  // Only the hearing call can confirm a delivery. Only the world call can propose changes.
  // A shared correction may address both when both have outstanding problems.
  const allowed = prior?.repair ?? stage
  const r = Object.fromEntries(
    Object.entries(raw).filter(([key]) => {
      const isMark = key === 'marks' || key === 'missed'
      return allowed === 'both' || (allowed === 'hearing') === isMark
    })
  )
  const passages = auditPassages(content, state)
  const proposed = proposedMarks(content, state)
  const candidates = auditCandidates(content, state, passages, proposed, extra)
  const problems: string[] = []
  const previous = prior?.outcome
  const marks = [...(previous?.marks ?? [])]
  const degreeOf = (x: unknown, what: string): Degree | 'none' | undefined => {
    const d = str(x).toLowerCase()
    if (d === 'said' || d === 'part' || d === 'mention' || d === 'none') return d
    problems.push(`${what}: "${d}" isn't a degree`)
    return undefined
  }
  const contextIds = (raw: unknown) =>
    (raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]).map((id) => str(id).replace(/^\[|\]$/g, ''))
  const answered = new Set(prior?.answered)
  for (const o of objects(r['marks'])) {
    const id = str(o['id'])
    const p = proposed.find((x) => x.id === id)
    if (!p) {
      problems.push(`mark ${id || '(no id)'}: not a proposed mark`)
      continue
    }
    if (answered.has(id)) continue
    const degree = degreeOf(o['degree'], `mark ${id}`)
    if (!degree) continue
    if (degree === 'none') {
      answered.add(id)
      continue
    }
    const words = str(o['words'])
    const source = passages.find((x) => x.id === p.passage)
    if (!source || !candidates.some((e) => e.id === p.entry)) {
      problems.push(`mark ${id}: missing passage or entry`)
      continue
    }
    // A proposal can point at the first of several lines. Grant a complete account
    // only at the last line and only to people who heard the entire delivery.
    const at = o['at']
    const ids = at === undefined ? [p.passage] : (Array.isArray(at) ? at : [at]).map((x) => str(x).replace(/^\[|\]$/g, ''))
    const context = contextIds(o['context'])
    if (!validContext(passages, context, ids)) {
      problems.push(`mark ${id}: invalid question context`)
      continue
    }
    if (!ids.includes(p.passage) || (ids.length > 1 && degree !== 'said') || !validSequence(passages, ids, source.speaker)) {
      problems.push(`mark ${id}: cite ${p.passage} alone or the same speaker's ordered passages including it for a full delivery`)
      continue
    }
    if (degree === 'part' && !inPassage(words, source.text)) problems.push(`mark ${id}: "${words}" isn't in passage ${p.passage}`)
    else {
      answered.add(id)
      marks.push({
        entry: p.entry,
        passage: ids.at(-1)!,
        degree,
        ...(degree === 'part' && { words }),
        from: 'proposed',
        ...(context.length && { context }),
        ...(ids.length > 1 && { requires: ids.slice(0, -1) })
      })
    }
  }
  for (const p of proposed) if (stage !== 'world' && !answered.has(p.id)) problems.push(`mark ${p.id}: no answer`)
  const linked = hearingReviews(
    content,
    state,
    extra.length ? auditCandidates(content, state, passages, proposed) : candidates,
    proposed,
    passages
  )
  const linkedAnswers = new Set(prior?.linkedAnswers)
  for (const o of objects(r['missed'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    if (prior?.linkedAnswers?.has(entry)) continue
    if (prior?.form === 'empty object' && prior.repair && !linked.includes(entry)) {
      problems.push(`missed ${entry}: outside the requested hearing correction`)
      continue
    }
    const rawAt = o['at']
    const ids = (Array.isArray(rawAt) ? rawAt : [rawAt]).map((x) => str(x).replace(/^\[|\]$/g, ''))
    const at = ids.at(-1) ?? ''
    // A misplaced missed row cannot bypass an unanswered or invalid mark for the same citation.
    if (proposed.some((m) => m.entry === entry && (m.passage === at || (!answered.has(m.id) && ids.includes(m.passage))))) continue
    const context = contextIds(o['context'])
    const what = `missed ${entry || '(no entry)'} at ${at || '(nowhere)'}`
    const p = passages.find((x) => x.id === at)
    const degree = degreeOf(o['degree'], what)
    const words = str(o['words'])
    if (!candidates.some((e) => e.id === entry)) problems.push(`${what}: not on the list`)
    else if (!degree) continue
    else if (degree === 'none') linkedAnswers.add(entry)
    else if (!p) problems.push(`${what}: no such passage`)
    else if (degree === 'said' && candidates.some((e) => e.id === entry && e.topic) && o['alternative_possible'] !== false)
      problems.push(
        `${what}: check each part of the secret. Use part or less if another reading is possible, otherwise include alternative_possible: false`
      )
    else if (!validContext(passages, context, ids)) problems.push(`${what}: invalid question context`)
    else if (ids.length > 1 && !validSequence(passages, ids, p.speaker)) problems.push(
        `${what}: replace the invalid at list. Cite one speaker's passages in order. Narration is separate. If ${at} alone conveys a part, cite only ${at} and its exact words. Otherwise use only supported evidence or none.`
      )
    else if (degree === 'part' && !inPassage(words, p.text)) problems.push(`${what}: "${words}" isn't in the passage`)
    else if (!marks.some((m) => m.entry === entry && m.passage === at)) {
      linkedAnswers.add(entry)
      marks.push({
        entry,
        passage: at,
        degree,
        ...(degree === 'part' && { words }),
        from: 'missed',
        ...(context.length && { context }),
        ...(ids.length > 1 && { requires: ids.slice(0, -1) })
      })
    }
  }
  for (const id of linked) if (stage !== 'world' && !linkedAnswers.has(id)) problems.push(`related entry ${id}: no answer in missed`)
  const form = Object.keys(raw).length ? 'object' : 'empty object'
  const markIds = [
    ...objects(r['marks'])
      .map((o) => str(o['id']))
      .filter((id) => proposed.some((p) => p.id === id)),
    ...objects(r['missed']).map((o) => 'linked:' + str(o['entry']).replace(/^\[|\]$/g, ''))
  ]
  if (stage === 'hearing')
    return {
      form,
      submitted: new Set(markIds),
      answered,
      linkedAnswers,
      problems,
      missing: [],
      uncovered: [],
      outcome: { marks, settled: [], problems }
    }
  const settled = [...(previous?.settled ?? [])]
  const proofs = [...(previous?.proofs ?? [])]
  // Use one concise observation in both views. A separately generated caption could reverse the finding
  // or lose the actor or scope. Older replies may include a caption, but it has no independent authority.
  const answerOf = (o: Record<string, unknown>, shownIn: AuditPassage[], what: string) => {
    const answer = str(o['answer'])
    const evidence = shownIn.map((p) => p.text).join(' ')
    if (!answer) problems.push(`${what}: needs an answer`)
    else if (o['scope'] !== 'claim' || o['same_observation_possible'] !== false)
      problems.push(
        `${what}: needs decisive evidence of the whole claim including responsibility. Omit unresolved settlements or use proof with at: []`
      )
    else if (!consistentDetails(answer, evidence) || !delivered(answer, evidence))
      problems.push(`${what}: the answer isn't what the narration shows`)
    else return { answer, short: answer }
    return undefined
  }
  const decisions = decisionsOf(state)
  for (const o of objects(r['settled'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const what = `settled ${entry || '(no entry)'}`
    // One route for decisions made this scene. A duplicate in settled must never bypass missing or negative proof.
    if (decisions.some((d) => d.entry === entry)) continue
    const e = candidates.find((x) => x.id === entry)
    const p = passages.find((x) => x.id === at)
    const result = settlementResult(str(o['finding']))
    if (!e || (e.kind === 'fact' && !e.settlement)) problems.push(`${what}: not a rumor on the list`)
    else if (!p || p.speaker !== 'narration') problems.push(`${what}: ${at} isn't a narration passage`)
    else if (result === undefined) problems.push(`${what}: no valid finding`)
    else if (result) {
      const shown = answerOf(o, [p], what)
      if (!shown) continue
      if (e.settlement) {
        if (e.settlement.result !== result) problems.push(`${what}: the observation conflicts with the established result`)
        else if (!proofs.some((x) => x.entry === entry && x.passages.includes(at))) proofs.push({ entry, result, passages: [at], ...shown })
      } else if (!settled.some((s) => s.entry === entry)) settled.push({ entry, passage: at, result, ...shown })
    }
  }
  // Proof of each director's decision: the narration passages that show it, from its turn on, or none (task 9a).
  const proved = new Set(prior?.proved)
  const submitted = new Set<string>()
  for (const o of objects(r['proof'])) {
    const id = str(o['id']).replace(/^\[|\]$/g, '')
    const d = decisions.find((x) => x.id === id)
    if (!d) {
      problems.push(`proof ${id || '(no id)'}: not a decision`)
      continue
    }
    if (proved.has(id)) continue
    submitted.add(id)
    const locations = o['at']
    if (!Array.isArray(locations) || locations.some((x) => typeof x !== 'string' || !x.trim())) {
      problems.push(`proof ${id}: needs a list of passages or []`)
      continue
    }
    const at = locations.map((x) => str(x).replace(/^\[|\]$/g, ''))
    if (at.length === 0) {
      proved.add(id)
      continue
    }
    const shownIn = at.map((x) => passages.find((p) => p.id === x))
    const bad = at.filter((_, i) => {
      const p = shownIn[i]
      return !p || p.speaker !== 'narration' || p.turn < d.turn || (i > 0 && passages.indexOf(p) <= passages.indexOf(shownIn[i - 1]!))
    })
    if (bad.length > 0) {
      problems.push(`proof ${id}: ${bad.join(', ')} isn't narration from turn ${d.turn + 1} on`)
      continue
    }
    // The auditor does not see the director's verdict. Require its independent reading before teaching anyone.
    const result = settlementResult(str(o['finding']))
    if (result === undefined) {
      problems.push(`proof ${id}: give a finding for the claim shown, or at: [] for no proof`)
      continue
    }
    if (result === null) {
      proved.add(id)
      continue
    }
    if (result !== d.result) {
      problems.push(`proof ${id}: recheck what the cited passages establish about the precise claim`)
      continue
    }
    const shown = answerOf(o, shownIn as AuditPassage[], `proof ${id}`)
    if (shown) proved.add(id)
    if (shown && !proofs.some((x) => x.ref === d.ref)) proofs.push({ ref: d.ref, result: d.result, passages: at, ...shown })
  }
  for (const d of decisions) if (!proved.has(d.id) && !submitted.has(d.id)) problems.push(`proof ${d.id}: no answer`)
  // New entries (6b): a real passage, a sentence and how it came up, ties from the lists, and every relevant entry
  // compared. A relevant entry the audit was never shown is missing: it goes into the correction attempt.
  const ties = tieOptions(content, state)
  const shownIds = new Set(candidates.map((e) => e.id))
  const missing = new Set<string>()
  let unshownProblems = 0
  const uncovered: string[] = []
  const held = new Set(prior?.uncovered)
  const sceneLocation = state.scene!.locationId
  const location = locationById(content, sceneLocation)
  const all = [...pool(content.knowledge ?? [], state.knowledge).current.values()]
  const keepers = new Set(content.characters.flatMap((c) => c.keeping.map((k) => k.entry)))
  const secrets = all.filter((e) => keepers.has(e.id.split('~')[0]!))
  const secretIds = new Set(secrets.map((e) => e.id))
  const historyReviews = new Map<string, string[]>()
  const reviewOf = (
    raw: unknown,
    p: AuditPassage,
    text: string,
    short: string,
    what: string,
    event?: ProposedHistory,
    proposed?: Admission
  ) => {
    const rows = objects(raw)
    const review: Review = { distinct: [] }
    const context = [p.text, text, short].join(' ')
    const targets = new Set(event ? historyTargets(content, state, all, event, context) : [])
    if (event) historyReviews.set(event.id, [...targets])
    if (!event)
      for (const e of secrets) {
        const overlap = secretOverlap(content, all, (x) => secretIds.has(x.id), [text, short], e)
        if (
          shownIds.has(e.id) ||
          overlap !== 'clear' ||
          e.ties.people.some((id) => proposed?.ties.people.includes(id) || mentions(context, name(content, state, id))) ||
          e.ties.places.some((id) => proposed?.ties.places.includes(id)) ||
          e.ties.places.includes(sceneLocation) ||
          (location && mentions(e.text, location.name)) ||
          e.keywords.some((k) => mentions(context, k))
        )
          targets.add(e.id)
      }
    for (const row of rows) {
      const id = str(row['entry'])
      if (!shownIds.has(id)) {
        problems.push(`${what}: review of unknown or unshown entry ${id}`)
        continue
      }
      if (rows.filter((r) => str(r['entry']) === id).length !== 1) {
        targets.add(id)
        continue
      }
      const verdict = str(row['meaning'])
      if (!['distinct', 'duplicate', 'theory', 'partial', 'full'].includes(verdict)) {
        targets.add(id)
        continue
      }
      targets.delete(id)
      if (verdict === 'distinct') review.distinct.push(id)
      else if (verdict === 'duplicate' && !secretIds.has(id)) review.duplicate = id
      else review.protected = id
    }
    if (targets.size) {
      if ([...targets].every((id) => !shownIds.has(id))) unshownProblems++
      for (const id of targets) if (!shownIds.has(id)) missing.add(id)
      problems.push(`${what}: review the meaning against ${[...targets].join(', ')}`)
    }
    // The correction asks only for missing decisions. Keep partial work on the fixed
    // proposal, which remains deferred until every required comparison is present.
    return { review, complete: targets.size === 0 }
  }
  const admissions = (previous?.admissions ?? []).filter((a) => !held.has(a.passage + ': ' + a.text))
  const list = (x: unknown) => (Array.isArray(x) ? x : x === undefined || x === null || x === '' ? [] : [x]).map(str).filter(Boolean)
  const repairs = objects(r['comparisons'])
  const completed: Record<string, unknown>[] = []
  for (const { id, claim } of pendingAdmissions(prior)) {
    // Earlier prompts asked for a full row again. Accept its comparison fields only
    // when it unambiguously identifies this same proposal. Never substitute a paraphrase.
    const rows = repairs.length
      ? repairs.filter((row) => str(row['id']) === id)
      : objects(r['new']).filter((row) => str(row['at']) === claim.passage && str(row['text']) === claim.text)
    if (rows.length !== 1) continue
    const row = rows[0]!
    // Recheck the exact proposal, even if the reply also tries to change it or upgrade its source.
    const priorReview = claim.review
    const reviews = objects(row['review'])
    const reviewed = new Set(reviews.map((item) => str(item['entry'])))
    for (const entry of priorReview?.distinct ?? []) if (!reviewed.has(entry)) reviews.push({ entry, meaning: 'distinct' })
    if (priorReview?.protected && !reviewed.has(priorReview.protected)) reviews.push({ entry: priorReview.protected, meaning: 'full' })
    if (priorReview?.duplicate && !reviewed.has(priorReview.duplicate)) reviews.push({ entry: priorReview.duplicate, meaning: 'duplicate' })
    completed.push({
      ...claim,
      at: claim.passage,
      review: reviews,
      compared: [...claim.compared, ...list(row['compared'])],
      conflicts: [...claim.conflicts, ...list(row['conflicts'])]
    })
  }
  // Old combined recordings repeated the original claim in new. Current comparison repairs
  // cannot replace a source, change the passage or inject a new proposal under cover of a retry.
  const fresh = held.size ? [] : objects(r['new'])
  for (const o of [...completed, ...fresh]) {
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const text = str(o['text'])
    const how = str(o['how']).toLowerCase()
    const what = `new "${text.slice(0, 40) || '(no text)'}"`
    const p = passages.find((x) => x.id === at)
    const rawTies = o['ties']
    let t: Record<string, unknown> = {}
    if (Array.isArray(rawTies)) {
      // Some replies flatten the three lists. Losing a valid place here would also
      // bypass its comparison checks. Resolve only unique IDs offered in this scene.
      const grouped = { people: [] as string[], places: [] as string[], groups: [] as string[] }
      for (const id of new Set(list(rawTies))) {
        const kinds = (['people', 'places', 'groups'] as const).filter((kind) => ties[kind].includes(id))
        if (kinds.length === 1) grouped[kinds[0]!].push(id)
        else problems.push(`${what}: unknown or ambiguous tie "${id}" left out`)
      }
      t = grouped
    } else if (rawTies && typeof rawTies === 'object') t = rawTies as Record<string, unknown>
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
        ...(o['follow_up'] === true && { followUp: true }),
        ties: {
          people: pick(t['people'], ties.people, 'person'),
          places: pick(t['places'], ties.places, 'place'),
          groups: pick(t['groups'], ties.groups, 'group')
        },
        keywords: list(o['keywords']).map((k) => k.toLowerCase()),
        compared: [...list(o['compared']), ...list(o['conflicts'])],
        conflicts: list(o['conflicts'])
      }
      if (admissions.some((before) => before.passage === at && before.text === text)) continue
      if (previous?.admissions?.some((before) => before.passage === at) && !held.has(at + ': ' + text)) {
        problems.push(`${what}: correction did not identify an unresolved claim at ${at}`)
        continue
      }
      const { review, complete } = reviewOf(o['review'], p, a.text, a.short, what, undefined, a)
      const original = previous?.admissions?.find((item) => item.passage === at && item.text === text)?.review
      if (original?.protected) review.protected = original.protected
      if (original?.duplicate) review.duplicate = original.duplicate
      a.review = review
      a.compared.push(...review.distinct)
      if (review.duplicate) a.compared.push(review.duplicate)
      if (review.protected) a.compared.push(review.protected)
      const relevant = relevantTo(content, state, a)
      const unshown = relevant.filter((e) => !shownIds.has(e.id))
      const unchecked = relevant.filter((e) => shownIds.has(e.id) && !a.compared.includes(e.id))
      for (const e of unshown) missing.add(e.id)
      if (unshown.length > 0) {
        unshownProblems++
        problems.push(`${what}: compare it with ${unshown.map((e) => e.id).join(', ')}, added to the list`)
      }
      if (unchecked.length > 0) problems.push(`${what}: not compared with ${unchecked.map((e) => e.id).join(', ')}`)
      if (!complete || unshown.length + unchecked.length > 0) uncovered.push(at + ': ' + text)
      admissions.push(a)
    }
  }
  // An empty correction cannot silently remove a deferred comparison from the close trace.
  for (const a of previous?.admissions ?? []) {
    const key = a.passage + ': ' + a.text
    if (held.has(key) && !admissions.some((next) => next.passage === a.passage && next.text === a.text)) uncovered.push(key)
  }
  // Told events (6b): each answered; participants among those the teller named, the teller among them.
  const told = proposedHistory(state)
  const history = [...(previous?.history ?? [])]
  const histories = new Set(prior?.histories)
  for (const o of objects(r['history'])) {
    const id = str(o['id'])
    const h = told.find((x) => x.id === id)
    if (!h) {
      problems.push(`history ${id || '(no id)'}: not a told event`)
      continue
    }
    if (histories.has(id)) continue
    if (o['keep'] === false) histories.add(id)
    if (o['keep'] !== true) continue
    const event = str(o['event'])
    const named = new Set([h.by, ...h.with])
    const supplied = list(o['participants'])
    const participants = supplied.filter(
      (x) => named.has(x) || (problems.push(`history ${id}: ${x} wasn't named as taking part; left out`), false)
    )
    if (!event) problems.push(`history ${id}: no event`)
    else if (!participants.includes(h.by)) problems.push(`history ${id}: the teller must have taken part`)
    else {
      const passage = passages.find((x) => x.id === h.passage && x.speaker === h.by)
      if (!passage) {
        problems.push(`history ${id}: missing speaker or passage`)
        continue
      }
      const { review, complete } = reviewOf(o['review'], passage, event, '', `history ${id}`, h)
      if (!complete) continue
      if (supplied.length !== participants.length) continue
      histories.add(id)
      // A decision about the same allegation cannot grant firsthand access via the history path.
      if (review.duplicate || review.protected) continue
      history.push({
        passage: h.passage,
        by: h.by,
        participants: [...new Set(participants)],
        event,
        review,
        ...(o['follow_up'] === true && { followUp: true })
      })
    }
  }
  for (const h of told) {
    if (!histories.has(h.id) && !problems.some((s) => s.startsWith('history ' + h.id + ':'))) problems.push(`history ${h.id}: no answer`)
  }
  // Splits and changes (6c): a real passage, an entry on the list, every field there. Code decides whether they apply.
  const splits = [...(previous?.splits ?? [])]
  for (const o of objects(r['split'])) {
    const entry = str(o['entry']).replace(/^\[|\]$/g, '')
    const at = str(o['at']).replace(/^\[|\]$/g, '')
    const what = `split ${entry || '(no entry)'}`
    const fields = { part: str(o['part']), partTopic: str(o['part_topic']), rest: str(o['rest']), restTopic: str(o['rest_topic']) }
    if (!candidates.some((e) => e.id === entry)) problems.push(`${what}: not on the list`)
    else if (!passages.some((p) => p.id === at)) problems.push(`${what}: no such passage (${at || 'none given'})`)
    else if (Object.values(fields).some((v) => !v)) problems.push(`${what}: needs part, part_topic, rest and rest_topic`)
    else if (o['topics_safe'] !== true) problems.push(`${what}: review both deflection topics for indirect disclosure`)
    else if (!splits.some((x) => x.entry === entry)) splits.push({ entry, passage: at, ...fields })
  }
  const changes = [...(previous?.changes ?? [])]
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
    form,
    submitted: new Set([
      ...markIds,
      ...submitted,
      ...objects(r['history'])
        .map((o) => str(o['id']))
        .filter((id) => told.some((h) => h.id === id))
    ]),
    unshownProblems,
    answered,
    linkedAnswers,
    proved,
    histories,
    historyReviews,
    outcome: { marks, settled, proofs, problems, admissions, history, splits, changes, ...(uncovered.length && { deferred: uncovered }) },
    problems,
    missing: [...missing],
    uncovered
  }
}

/**
 * The bookkeeper's proposals taken as confirmed, for a scene closed without the audit call (tests and tools, and the
 * summary screen's preview, which shows nothing the close won't): only audited turn records can supply full marks.
 */
export function confirmedAsProposed(content: Pack, state: GameState): AuditOutcome {
  return {
    marks: proposedMarks(content, state)
      .filter((p) => !state.scene!.turns[Number(p.passage.split('.')[0]!.slice(1)) - 1]?.records?.unaudited)
      .map((p) => ({ entry: p.entry, passage: p.passage, degree: 'said', from: 'proposed' })),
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

/** The second regular call has a distinct ID. The original :2 always denotes a correction. */
export const auditWorldId = (sceneId: string) => `${sceneId}:knowledge:world`

/** Both stages are read against the same scene. Keep independent answers even if one call failed. */
export function combineAuditReads(hearing: AuditRead, world: AuditRead): AuditRead {
  const problems = [...hearing.problems, ...world.problems]
  return {
    ...(world.outcome ? world : hearing),
    form: hearing.form,
    world: world.form,
    repair: hearing.problems.length ? (world.problems.length ? 'both' : 'hearing') : 'world',
    submitted: new Set([...(hearing.submitted ?? []), ...(world.submitted ?? [])]),
    problems
  }
}

/** The audit's call id, for the logs. */
export const auditCallId = (sceneId: string, attempt = 1) => `${sceneId}:knowledge${attempt > 1 ? `:${attempt}` : ''}`

/** Measure the same obligations for play and for offline validation of recorded responses.
 * No second response is assumed when the recorded prompt did not request one. */
export function auditCoverage(content: Pack, state: GameState, first: AuditRead, retry?: AuditRead): AuditCoverage {
  const proposed = proposedMarks(content, state)
  const passages = auditPassages(content, state)
  return decisionCoverage(content, state, proposed, auditCandidates(content, state, passages, proposed), passages, first, retry)
}

function decisionCoverage(
  content: Pack,
  state: GameState,
  proposed: ProposedMark[],
  initial: Entry[],
  passages: AuditPassage[],
  first: AuditRead,
  retry?: AuditRead
): AuditCoverage {
  const required = [
    ...proposed.map((p) => p.id),
    ...hearingReviews(content, state, initial, proposed, passages).map((entry) => 'linked:' + entry),
    ...decisionsOf(state).map((d) => d.id),
    ...proposedHistory(state).map((h) => h.id)
  ]
  const unanswered = (r: AuditRead) =>
    required.filter((id) =>
      id.startsWith('linked:') ? !r.linkedAnswers?.has(id.slice(7)) : !r.answered?.has(id) && !r.proved?.has(id) && !r.histories?.has(id)
    )
  const open = unanswered(first)
  const coverage: AuditCoverage = {
    required,
    first: first.form,
    ...(first.world && { world: first.world }),
    open,
    omitted: open.filter((id) => !first.submitted?.has(id)),
    remaining: retry?.outcome ? unanswered(retry) : open,
    ...(retry && { retry: retry.form })
  }
  if (first.problems.length) {
    coverage.correction =
      first.form === 'failed' || first.world === 'failed'
        ? 'call failure'
        : first.missing.length === 0
          ? 'output'
          : first.problems.length === first.unshownProblems
            ? 'unshown'
            : 'both'
  }
  return coverage
}

/**
 * Runs the audit for the closing scene (role `knowledge`): hearing, then world review, with one shared correction
 * attempt for unresolved evidence. A failed retry preserves independent validated items. Only when all
 * calls fail to parse do we have no audit outcome at all.
 */
export async function auditKnowledge(
  content: Pack,
  state: GameState,
  summarize: (prompt: Prompt, purpose: 'knowledge' | 'knowledge-recovery') => Promise<LlmReply>,
  calls: CallTrace[] = [],
  now: () => number = Date.now
): Promise<AuditTrace> {
  const scene = state.scene!
  const mine: CallTrace[] = []
  const ask = async (p: Prompt, id: string, stage: AuditStage, extra: readonly string[] = [], prior?: AuditRead): Promise<AuditRead> => {
    try {
      const recovering = stage === 'both' && prior?.form === 'empty object' && prior.repair !== 'world'
      const reply = await traced(mine, { id, role: 'knowledge', sceneId: scene.id }, p, now, () =>
        summarize(p, recovering ? 'knowledge-recovery' : 'knowledge')
      )
      return readAudit(content, state, reply, extra, prior, stage)
    } catch (error) {
      return { form: 'failed', problems: [`the call failed: ${(error as Error).message}`], missing: [], uncovered: [] }
    }
  }
  const proposed = proposedMarks(content, state)
  const { relevant, shown: initial } = auditLists(content, state, auditPassages(content, state), proposed)
  const candidates = { shown: initial.map((e) => e.id), over: relevant.length - initial.length }
  const hearing = await ask(buildAuditPrompt(content, state, [], 'hearing'), auditCallId(scene.id), 'hearing')
  const checked = hearing.outcome?.marks ?? []
  const world = await ask(buildAuditPrompt(content, state, [], 'world', checked), auditWorldId(scene.id), 'world', [], hearing)
  const first = combineAuditReads(hearing, world)
  const missing = first.missing
  let read = first
  let retry: AuditRead | undefined
  if (first.problems.length > 0) {
    // The one correction attempt (§8): told what was wrong, and shown the entries a new one wasn't compared with.
    const shown = buildAuditPrompt(content, state, first.missing, first.repair, checked, hearing.form === 'empty object', first.historyReviews)
    const pending = pendingAdmissions(first)
    // Adding an entry to review one proposal can also put a new secret in front
    // of the other proposals. List the complete outstanding set for each.
    const kept = new Set(content.characters.flatMap((c) => c.keeping.map((k) => k.entry)))
    const secretIds = [...new Set([...candidates.shown, ...first.missing])].filter((id) => kept.has(id.split('~')[0]!))
    const compare = pending.length
      ? [
          'These proposed claims are fixed. For each return only the missing comparisons by ID, never rewrite it in new.',
          'Use "comparisons": [{"id":"a1","compared":[],"conflicts":[],"review":[{"entry":"entry-id","meaning":"distinct"}]}].',
          'For EACH ID include one review row per entry in needs_review, including newly listed secrets. Check the hidden act even when attributed to someone else or paraphrased. Use compared for needs_comparison.',
          ...pending.map(({ id, claim }) => {
            const { text, short, ties, review } = claim
            const checked = new Set([...(review?.distinct ?? []), review?.protected, review?.duplicate])
            const needs_review = secretIds.filter((entry) => !checked.has(entry))
            const needs_comparison = relevantTo(content, state, claim)
              .map((e) => e.id)
              .filter((entry) => !claim.compared.includes(entry))
            return `[${id}] ${claim.passage} ${JSON.stringify({ text, short, ties, needs_review, needs_comparison })}`
          })
        ].join('\n')
      : ''
    // History text and participants may change on correction. Its entire meaning
    // must be checked again, even when the first reply missed only one comparison.
    const history = proposedHistory(state).filter((h) => !first.histories?.has(h.id))
    const reminder = history.length
      ? '\nFor unresolved history ' +
        history.map((h) => h.id).join(', ') +
        ' return the WHOLE item. If kept, repeat every required review on the told event, including previously correct comparisons. If rejected, give just id and keep:false.'
      : ''
    retry = await ask(
      {
        ...shown,
        user: `${shown.user}\n\nYour last reply had these problems:\n${first.problems.map((p) => `- ${p}`).join('\n')}\n${compare}\nReturn only missing or corrected items in the same JSON format. Keep proposal ids and their assigned passages fixed. In missed, replace invalid passage lists. Do not repeat valid answers.${reminder}`
      },
      auditCallId(scene.id, 2),
      'both',
      first.missing,
      first
    )
    // An unreadable retry has no new answers. A readable retry was validated against the first answers above.
    read = {
      ...(retry.outcome ? retry : first),
      problems: [...first.problems.map((p) => `first reply: ${p}`), ...retry.problems]
    }
  }
  const coverage = decisionCoverage(content, state, proposed, initial, auditPassages(content, state), first, retry)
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
    coverage,
    unconfirmed: proposed.filter((p) => !confirmed.has(`${p.entry}@${p.passage}`)).map((p) => p.id),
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
    const key = `${account.person}|${account.entry}`
    const now = save.accounts.find((a) => a.person === account.person && a.entry === account.entry)
    // Keep each valid delivery in the trace. The stored account can retain an earlier or stronger source.
    learnedNow.push(account)
    if (now) holding.set(key, now)
  }
  const theories = theoriesOf(scene)
  // A later hearing cannot authorize an earlier disclosure, including a split processed after the marks.
  const firstHeard = new Map<string, number>()
  const could = (speaker: string, entry: string, passage: string) =>
    speaker === 'narration' || knewGoingIn(speaker, entry) || (firstHeard.get(speaker + '|' + entry) ?? Infinity) < order.get(passage)!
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
    const disputed = (passage: AuditPassage) => {
      const records = scene.turns[passage.turn]?.records
      const at = passage.id.split('.')[1]
      const blocked =
        records &&
        [...records.guesses, ...records.around, ...records.leaks, ...records.unresolved].some(
          (note) => (note.at === 'player' ? 'p' : String(note.at)) === at && secretById(content, state, note.secret)?.entry.id === e.id
        )
      const speculation = theories.some((t) => t.passage === passage.id)
      const separate =
        records &&
        (records.out.some((o) => String(o.at) === at && secretById(content, state, o.secret)?.entry.id === e.id) ||
          records.said.some((f) => String(f.at) === at && f.fact === 'knowledge.' + e.id + '.' + e.version))
      return (blocked || speculation) && !separate
    }
    if (
      disputed(p) ||
      m.requires?.some((id) => {
        const earlier = passages.find((q) => q.id === id)
        return !earlier || disputed(earlier)
      })
    ) {
      refused.push(what + ': a claim or discussion cannot teach the entry')
      continue
    }
    if (secret && m.degree === 'part') {
      // A part that stands alone is split off below (6c); anything less teaches nothing.
      if (!(outcome.splits ?? []).some((x) => x.entry === e.id && x.passage === m.passage))
        refused.push(`${what}: part of a secret that doesn't stand alone teaches nothing`)
      continue
    }
    if (!could(p.speaker, e.id, p.id)) {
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
    if (m.degree === 'part' && (!meaning || !inPassage(meaning, p.text))) {
      refused.push(`${what}: partial words missing from the delivered passage`)
      continue
    }
    const answer = theirs?.holds === 'answer'
    const target = answer ? base.settlement?.answer?.text : base.text
    if (degree === 'part' && (!target || meaning === target || (answer && !target.includes(meaning)))) {
      refused.push(`${what}: unsupported part of the held account`)
      continue
    }
    const excerpt =
      degree === 'part' && !answer && !base.text.includes(meaning)
        ? m.degree === 'part'
          ? { scene: scene.id, passage: p.id, entry: e.id, version, words: meaning }
          : theirs?.excerpt
        : undefined
    const required = m.requires ?? []
    if (m.context && !validContext(passages, m.context, [...required, p.id])) {
      refused.push(`${what}: invalid question context`)
      continue
    }
    if (required.length && (!validSequence(passages, [...required, p.id], p.speaker) || (!firsthand && !knewGoingIn(p.speaker, e.id)))) {
      refused.push(`${what}: unsupported earlier passages`)
      continue
    }
    const learners = p.hearers.filter(
      (id) =>
        people.has(id) &&
        id !== p.speaker &&
        !keepers(e.id).includes(id) &&
        [...required, ...(m.context ?? [])].every((at) => passages.find((q) => q.id === at)?.hearers.includes(id))
    )
    for (const person of learners)
      teach({
        entry: e.id,
        version,
        person,
        degree,
        meaning,
        source: firsthand ? 'narration' : p.speaker,
        basis: firsthand ? 'firsthand' : 'report',
        ...(theirs?.holds && { holds: theirs.holds }),
        ...(excerpt && { excerpt })
      })
    if (m.degree === 'said')
      for (const who of learners) {
        const key = who + '|' + e.id
        if (!firstHeard.has(key)) firstHeard.set(key, order.get(p.id)!)
      }
  }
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
 * said firsthand needs support for the specific assertion from the speaker's own account,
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
  ].sort((x, y) => {
    const a = x.kind === 'new' ? x.a : x.h
    const b = y.kind === 'new' ? y.a : y.h
    return Number(!!b.followUp) - Number(!!a.followUp) || (order.get(x.passage) ?? 0) - (order.get(y.passage) ?? 0)
  })
  const limit = content.ruleset.scene.admit
  let n = 0
  const add = (raw: object, accounts: Omit<Account, 'entry' | 'version'>[], what: string) => {
    const parsed = EntrySchema.safeParse(raw)
    if (!parsed.success) {
      refused.push(`${what}: ${parsed.error.issues[0]?.message ?? 'not a valid entry'}`)
      return
    }
    const entry = parsed.data
    n++
    save = { ...save, changes: [...save.changes, entry] }
    for (const a of accounts) {
      const account = { ...a, entry: entry.id, version: 1 }
      save = learned(save, account)
      learnedNow.push(account)
    }
  }
  const theories = theoriesOf(scene)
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
    const review = item.kind === 'new' ? item.a.review : item.h.review
    if (outcome.deferred?.includes(item.passage + ': ' + text)) continue
    if (review?.protected && !secrets.some((e) => e.id === review.protected)) {
      refused.push(`${what}: claim or incomplete account of ${review.protected} cannot establish a new entry`)
      continue
    }
    if (review?.protected || secrets.some((e) => forms.some((f) => [e.text, e.short].some((t) => quotedIn(t, f))))) {
      refused.push(`${what}: it says a secret`)
      continue
    }
    const overlaps = secrets
      .filter((e) => !review?.distinct.includes(e.id))
      .map((e) => secretOverlap(content, publicFacts, isKept, forms, e))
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
    const disputed = theories.filter((t) => t.passage === p.id)
    if (claim || disputed.length) {
      // One beat can contain two independent statements. Require the complete other
      // sentence and an explicit semantic comparison, never just a gap between spans.
      const independent =
        item.kind === 'new' &&
        review &&
        p.text
          .split(/(?<=[.!?])\s+/)
          .some(
            (s) =>
              passageText(s) === passageText(text) &&
              quotedIn(item.a.short, s) &&
              !disputed.some((t) => t.text === s) &&
              ![
                ...(rec?.t?.records?.leaks ?? []),
                ...(rec?.t?.records?.around ?? []),
                ...(rec?.t?.records?.partial ?? []),
                ...(rec?.t?.records?.guesses ?? [])
              ].some((n) => n.at === rec?.at && quotedIn(n.words, s))
          )
      if (!independent) {
        refused.push(`${what}: the line was a claim, a guess or talk around a secret`)
        continue
      }
    }
    if (item.kind === 'new' && item.a.conflicts.length > 0) {
      refused.push(`${what}: contradicts ${item.a.conflicts.join(', ')}; it stays the speaker's claim`)
      continue
    }
    // A place both name, and what is known openly of it, don't make two facts one (§8; task 9a, issue 2).
    const known = [...pool(authored, save).current.values()].find(
      (e) =>
        passageText(text) === passageText(e.text) ||
        review?.duplicate === e.id ||
        (!review?.distinct.includes(e.id) && repeatsAtPlace(content, publicFacts, isKept, text, e.text))
    )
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
          id: `${scene.id}-h${n + 1}`,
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
        if (!held || held.entry.kind !== 'fact' || held.account.basis === 'report') return false
        // Use only the speaker's actual version and degree. A related person is not a source.
        return !/…|\.{3}/.test(a.text) && consistentDetails(a.text, held.account.meaning) && quotedIn(a.text, held.account.meaning)
      }) ||
        (a.support.includes('experience') && (outcome.history ?? []).some((h) => h.passage === p.id && h.participants.includes(p.speaker))))
    const fact = shown || supported
    const keywords = a.keywords.filter((k) => mentions(a.text, k))
    add(
      {
        id: `${scene.id}-n${n + 1}`,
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

/** A model may paraphrase. It cannot silently invert a claim or introduce an amount from another record. */
function consistentDetails(statement: string, passage: string): boolean {
  if (negated(statement) !== negated(passage)) return false
  return amountsSupported(statement, passage)
}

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
  could: (speaker: string, entry: string, passage: string) => boolean,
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
          : theoriesOf(scene).some((t) => t.passage === p.id)
            ? 'a claim cannot authorize a split'
            : !could(p.speaker, e.id, p.id)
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
    // A split may rely on a private question or on an earlier clause of the same explanation.
    const context = outcome.marks
      .filter((m) => m.entry === x.entry && m.passage === x.passage)
      .flatMap((m) => [...(m.requires ?? []), ...(m.context ?? [])])
    for (const person of p!.hearers.filter(
      (id) =>
        people.includes(id) &&
        id !== p!.speaker &&
        !holders.some((h) => h.id === id) &&
        context.every((at) => passages.find((q) => q.id === at)?.hearers.includes(id))
    ))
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
  const theories = theoriesOf(scene)
  for (const x of outcome.changes ?? []) {
    if (theories.some((t) => t.passage === x.passage)) {
      refused.push('changed ' + x.entry + ': a claim cannot revise a fact')
      continue
    }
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
              : passageText(x.text) === passageText(e.text)
                ? 'nothing changed'
                : !consistentDetails(x.text, p.text) || !delivered(x.text, p.text)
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
