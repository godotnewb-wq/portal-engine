import { fits, parseSelector, type Knower } from '@engine/codex'
import type { Setting } from '@engine/world'
import { inWindow } from '@engine/time'
import { EntrySchema, type Entry, type Knowledge, type Account, type Passage, type Notes } from './schema'

export interface Reader extends Knower {
  here?: string
  haunts: string[]
}

export function pool(authored: readonly Entry[], save: Knowledge) {
  const current = new Map<string, Entry>()
  const versions = new Map<string, Map<number, Entry>>()
  for (const e of [...authored, ...save.changes]) {
    const history = versions.get(e.id) ?? new Map<number, Entry>()
    // Versions rise; one nobody holds any more may have been removed (`prune`, Milestone 6.6 task 7).
    if (e.version <= Math.max(0, ...history.keys())) throw new Error('Duplicate or out-of-order knowledge version: ' + e.id)
    history.set(e.version, e)
    versions.set(e.id, history)
    if (!save.retired.includes(e.id)) current.set(e.id, e)
  }
  const at = (id: string, v: number) => versions.get(id)?.get(v)
  return { current, at }
}

function authorized(setting: Setting, who: Reader, e: Entry) {
  const a = e.audience
  return (
    a.common ||
    a.people.includes(who.id) ||
    (who.here !== undefined && a.present.includes(who.here)) ||
    a.regulars.some((p) => who.haunts.includes(p)) ||
    a.groups.some((raw) => {
      const s = parseSelector(raw)
      return typeof s !== 'string' && fits(setting, s, who)
    })
  )
}

export function outcome(e: Entry, startDate: string, time: number) {
  if (e.kind !== 'fact' || (e.expires?.at !== undefined && time >= e.expires.at) || (e.window && !inWindow(e.window, startDate, time)))
    return undefined
  return e.text
}

function initial(e: Entry, person: string): Account {
  return {
    entry: e.id,
    version: e.version,
    person,
    degree: 'said',
    meaning: e.text,
    source: e.origin,
    basis: e.kind === 'rumor' ? 'report' : 'firsthand'
  }
}

const strength = { mention: 0, part: 1, said: 2 }
/**
 * Keeps the stronger of two accounts of an entry: a newer version; at the same version, the answer to a settled rumor
 * over its report (later hearsay never displaces proof, §5.3), then more of it, then firsthand over a report.
 */
function remember(accounts: Account[], next: Account, original = false) {
  const i = accounts.findIndex((a) => a.entry === next.entry && a.person === next.person)
  if (i < 0) accounts.push(next)
  else {
    const old = accounts[i]
    // Repetition adds no evidence. When reading a holder's original report, it predates later deliveries.
    if (
      !original &&
      old.version === next.version &&
      old.holds === next.holds &&
      old.degree === next.degree &&
      old.basis === 'report' &&
      next.basis === 'report' &&
      old.meaning === next.meaning
    )
      return
    const answer = (a: Account) => (a.holds === 'answer' ? 1 : 0)
    if (
      old.version > next.version ||
      (old.version === next.version &&
        (answer(old) > answer(next) ||
          (answer(old) === answer(next) &&
            (strength[old.degree] > strength[next.degree] ||
              (old.degree === next.degree && old.basis !== 'report' && next.basis === 'report')))))
    )
      return
    accounts[i] = next
  }
}

/**
 * Records that someone learned a version of an entry, keeping whichever account is stronger: a newer version, more of
 * it, or firsthand over a report. Recording the same account twice changes nothing.
 */
export function learned(save: Knowledge, next: Account): Knowledge {
  const accounts = [...save.accounts]
  remember(accounts, next)
  return { ...save, accounts }
}

/**
 * A speaker never receives the private outcome or the full text behind a partial account. Access through the audience
 * is evaluated now (knowledge pool design §6): leaving a group, a place or its regulars ends it, while what someone
 * learned stays theirs by their own account. A version changed in play (a settlement or a revision, Milestone 6.6 tasks
 * 5, 6c and 7) has an audience of its own, usually none, so those who held the one before keep it by the account made
 * for them at the change, and a later joiner gets neither.
 */
export function accountFor(setting: Setting, who: Reader, e: Entry, save: Knowledge, notes?: Notes): Account | undefined {
  const accounts = save.accounts.filter((a) => a.person === who.id && a.entry === e.id)
  const personal = e.learned?.find((r) => r.person === who.id)
  if (personal && !accounts.some((a) => a.version >= e.version)) remember(accounts, { ...personal, entry: e.id, version: e.version })
  if (authorized(setting, who, e) && !accounts.some((a) => a.version === e.version && a.degree === 'said' && a.basis !== 'report'))
    remember(accounts, initial(e, who.id), true)
  for (const p of notes?.passages ?? []) {
    if (p.entry !== e.id || p.version !== e.version || p.provisional || !p.audience.includes(who.id)) continue
    const r = p.receipts.find((r) => r.person === who.id)
    if (r && supported(e, p, r.meaning, r.degree)) remember(accounts, { ...r, entry: e.id, version: p.version })
  }
  return accounts[0]
}

/**
 * What someone may repeat of their account, attributed when it was a report: "Ada reported: …" by the name `nameOf`
 * gives the source, never an id. A source `nameOf` gives no name (a pack's own rumor, whose text already says who
 * reports it) adds nothing: a pack rumor came out as "authored reported: …".
 */
export function disclosure(
  account: Account | undefined,
  keeping: readonly { entry: string }[] = [],
  nameOf: (source: string) => string | undefined = () => undefined
) {
  // A keeper keeps every piece split from what they keep (`<entry>~<n>`, task 6c).
  if (!account || account.degree === 'mention' || keeping.some((k) => k.entry === account.entry.split('~')[0])) return undefined
  const source = account.basis === 'report' ? nameOf(account.source) : undefined
  // Display only. Keep the intermediary when another person relays an already attributed report.
  if (source && account.meaning.startsWith(source + ' says ')) return account.meaning
  return source ? source + ' reported: ' + account.meaning : account.meaning
}

// The initial slice only accepts literal delivery. Paraphrases need the later semantic audit.
function supported(e: Entry, p: Passage, meaning: string, degree: Account['degree']) {
  return p.words === meaning && (degree === 'said' ? meaning === e.text : meaning !== e.text && e.text.includes(meaning))
}

/**
 * A settlement the director made in a scene (knowledge pool design §5.3, Milestone 6.6 task 5): a rumor an outcome
 * rested on, true or false, and why. `entry` and `version` name a pool rumor; without them it is a rumor first heard in
 * the scene, by its scene reference, with the words said.
 */
export interface Settled {
  ref: string
  entry?: string
  version?: number
  text: string
  result: 'confirmed' | 'disproved'
  reason: string
}

/** Same interpretation for a director's private finding and an independent observation at close.
 * null is an explicit inconclusive reading. undefined means the model supplied no usable judgment. */
export function settlementResult(finding: string): Settled['result'] | null | undefined {
  switch (finding) {
    case 'as_claimed':
      return 'confirmed'
    case 'ruled_out':
    case 'other_cause':
      return 'disproved'
    case 'effect_only':
    case 'unknown':
      return null
    default:
      return undefined
  }
}

/**
 * Applies a closing scene's settlements to the pool, once (`settle:<scene>` in `applied`). A pool rumor settled true
 * becomes a fact in a new version with no audience: a private resolution teaches no one by itself, so those who held the
 * rumor keep their report by the accounts made for them at the change (`@engine/relationships`, the audit) and a later
 * joiner learns nothing. Settled false, it stays a rumor that no longer decides anything and keeps its audience: people
 * still repeat it. Either way the new version has the settlement's scope (where it was settled) and reason. A rumor first heard in the scene and settled true is added as a fact tied to that
 * place that no one knows by audience. Settled false, it remains a disproved rumor. Who saw enough to learn the answer is
 * the knowledge audit's (task 6). A settlement of a rumor already settled, changed or gone is refused, by its reference.
 */
/** The stable id of the record a rumor first heard in a scene gets when it is settled (`said.<turn>.<n>`). */
export const sceneRecordId = (scene: string, ref: string) => scene + '-' + ref.replace(/[^\w-]+/g, '-')

export function applySettlements(
  authored: readonly Entry[],
  before: Knowledge,
  scene: string,
  place: string,
  settled: readonly Settled[]
): { save: Knowledge; refused: string[] } {
  const key = 'settle:' + scene
  const refused: string[] = []
  if (before.applied.includes(key) || settled.length === 0) return { save: before, refused }
  const save: Knowledge = { ...before, changes: [...before.changes], applied: [...before.applied, key] }
  for (const s of settled) {
    const settlement = { result: s.result, scope: place, reason: s.reason }
    if (s.entry === undefined) {
      // A rumor first heard in the scene keeps a stable record either way (§5.3, task 9a): settled true it is a fact of
      // this place; settled false, a rumor marked disproved, so the claim can't reopen and those who saw the proof have
      // something to hold. Nobody knows it by audience.
      const id = sceneRecordId(scene, s.ref)
      const parsed = EntrySchema.safeParse({
        id,
        version: 1,
        kind: s.result === 'confirmed' ? 'fact' : 'rumor',
        short: s.text.split(/\s+/).slice(0, 8).join(' '),
        text: s.text,
        ties: { places: [place] },
        keywords: [],
        audience: {},
        origin: 'scene:' + scene,
        settlement
      })
      if (!parsed.success || pool(authored, save).at(id, 1)) refused.push(s.ref)
      else save.changes.push(parsed.data)
      continue
    }
    const old = pool(authored, save).current.get(s.entry)
    if (!old || old.version !== s.version || old.kind !== 'rumor' || old.settlement || save.retired.includes(old.id)) {
      refused.push(s.ref)
      continue
    }
    save.changes.push({
      ...old,
      version: old.version + 1,
      kind: s.result === 'confirmed' ? 'fact' : 'rumor',
      // The origin stays the rumor's: those who still repeat it name the same source. The settlement says where and why.
      settlement,
      ...(s.result === 'confirmed' && { audience: EntrySchema.shape.audience.parse({}) })
    })
  }
  return { save, refused }
}

/** What has gone from the world, for expiry: people, places and groups no longer there, and business settled. */
export interface Gone {
  people: ReadonlySet<string>
  places: ReadonlySet<string>
  groups: ReadonlySet<string>
  business: ReadonlySet<string>
}

/**
 * Ordinary expiry at a scene's close (knowledge pool design §8; Milestone 6.6 task 7), judged on the closing snapshot:
 * an entry goes when its time is up (`expires.at`), when the business it served is settled (`expires.business`), or when
 * everything it is tied to is gone. An entry tied to nothing never goes by its ties, and nothing goes by disuse. An
 * expired entry is retired by id, so a pack entry never returns on reload, and leaves nothing stale: its versions made
 * in play and everyone's accounts of it are removed.
 */
export function expire(authored: readonly Entry[], save: Knowledge, time: number, gone: Gone): { save: Knowledge; expired: string[] } {
  const expired = [...pool(authored, save).current.values()]
    .filter((e) => {
      if (e.expires?.at !== undefined && time >= e.expires.at) return true
      if (e.expires?.business !== undefined && gone.business.has(e.expires.business)) return true
      const ties = [
        ...e.ties.people.map((x) => gone.people.has(x)),
        ...e.ties.places.map((x) => gone.places.has(x)),
        ...e.ties.groups.map((x) => gone.groups.has(x)),
        ...e.ties.business.map((x) => gone.business.has(x))
      ]
      return ties.length > 0 && ties.every(Boolean)
    })
    .map((e) => e.id)
  if (expired.length === 0) return { save, expired }
  const out = new Set(expired)
  return {
    save: {
      ...save,
      changes: save.changes.filter((e) => !out.has(e.id)),
      accounts: save.accounts.filter((a) => !out.has(a.entry)),
      retired: [...save.retired, ...expired.filter((id) => !save.retired.includes(id))]
    },
    expired
  }
}

/**
 * Removes the versions made in play that nobody holds any more (§8, task 7): an earlier version no account refers to.
 * The current version always stays, and so does a pack's own (it lives in the pack); versions then skip a number, which
 * the pool allows.
 */
export function prune(authored: readonly Entry[], save: Knowledge): Knowledge {
  const current = pool(authored, save).current
  const held = new Set(save.accounts.map((a) => `${a.entry}@${a.version}`))
  const changes = save.changes.filter((e) => current.get(e.id)?.version === e.version || held.has(`${e.id}@${e.version}`))
  return changes.length === save.changes.length ? save : { ...save, changes }
}

export type Proposal =
  | { kind: 'learn'; evidence: string; person: string }
  | { kind: 'revise' | 'add'; evidence: string; value: Entry }
  | { kind: 'settle'; evidence: string; scope: string; value: Entry }

/** Apply one closing snapshot atomically. The retained observation, never advice, supports a world change. */
export function audit(authored: readonly Entry[], before: Knowledge, scene: string, notes: Notes, proposals: Proposal[]) {
  const refused: string[] = []
  if (before.applied.includes(scene)) return { save: before, refused }
  const save: Knowledge = { ...before, changes: [...before.changes], accounts: [...before.accounts], applied: [...before.applied, scene] }
  for (const op of proposals) {
    const p = notes.passages.find((x) => x.id === op.evidence && x.scene === scene && !x.provisional)
    const reject = () => refused.push(op.evidence)
    if (!p) {
      reject()
      continue
    }
    const view = pool(authored, save)
    const old = view.current.get(p.entry)
    if (op.kind === 'learn') {
      const r = p.receipts.find((x) => x.person === op.person)
      const e = view.at(p.entry, p.version)
      if (!old || !e || !r || !p.audience.includes(r.person) || !supported(e, p, r.meaning, r.degree)) {
        reject()
        continue
      }
      remember(save.accounts, { ...r, entry: e.id, version: e.version })
      continue
    }
    const parsed = EntrySchema.safeParse(op.value)
    if (!parsed.success) {
      reject()
      continue
    }
    const e = parsed.data
    const settlement =
      op.kind === 'settle' &&
      old?.kind === 'rumor' &&
      notes.settlements.find((s) => s.evidence === p.id && s.entry === p.entry && s.version === old.version && s.scope === op.scope)
    // A resolution is kept with its scope even when nobody present heard the old report.
    if (
      e.eligible ||
      e.learned ||
      e.conditions ||
      e.related ||
      e.cap ||
      e.settlement ||
      (settlement && (settlement.result === 'confirmed') !== (old?.text === e.text))
    ) {
      reject()
      continue
    }
    if (settlement) e.settlement = { result: settlement.result, scope: settlement.scope, reason: settlement.reason }
    const valid =
      op.kind === 'add'
        ? !view.at(e.id, 1) && e.version === 1
        : old &&
          p.version === old.version &&
          e.version === old.version + 1 &&
          (op.kind === 'settle' ? settlement && e.kind === 'fact' : old.kind === e.kind)
    if (
      !valid ||
      e.id !== p.entry ||
      save.retired.includes(e.id) ||
      e.origin !== p.id ||
      e.text !== p.words ||
      (e.kind === 'fact' && p.speaker !== 'narration') ||
      e.audience.common ||
      e.audience.groups.length ||
      e.audience.present.length ||
      e.audience.regulars.length ||
      (old && old.kind === 'fact' && old.ties.places.length > 0 && !old.ties.places.includes(p.place)) ||
      e.audience.people.some(
        (id) =>
          !p.audience.includes(id) ||
          !p.receipts.some(
            (r) => r.person === id && r.meaning === e.text && r.degree === 'said' && (e.kind === 'rumor' || r.basis === 'firsthand')
          )
      )
    ) {
      reject()
      continue
    }
    // Only individually assigned knowledge persists when a revision changes the audience.
    if (old)
      for (const id of old.audience.people) {
        if (!save.accounts.some((a) => a.person === id && a.entry === old.id && a.version === old.version))
          remember(save.accounts, initial(old, id))
      }
    for (const r of old?.learned ?? [])
      if (!save.accounts.some((a) => a.entry === e.id && a.person === r.person))
        remember(save.accounts, { ...r, entry: e.id, version: old!.version })
    save.changes.push(e)
    for (const id of e.audience.people) remember(save.accounts, initial(e, id))
  }
  return { save, refused }
}
