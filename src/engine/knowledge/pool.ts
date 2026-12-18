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
    if (e.version !== history.size + 1) throw new Error('Duplicate or missing knowledge version: ' + e.id)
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
function remember(accounts: Account[], next: Account) {
  const i = accounts.findIndex((a) => a.entry === next.entry && a.person === next.person)
  if (i < 0) accounts.push(next)
  else {
    const old = accounts[i]
    if (
      old.version > next.version ||
      (old.version === next.version &&
        (strength[old.degree] > strength[next.degree] || (old.degree === next.degree && old.basis !== 'report' && next.basis === 'report')))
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

/** A speaker never receives the private outcome or the full text behind a partial account. */
export function accountFor(setting: Setting, who: Reader, e: Entry, save: Knowledge, notes?: Notes): Account | undefined {
  const accounts = save.accounts.filter((a) => a.person === who.id && a.entry === e.id)
  const personal = e.learned?.find((r) => r.person === who.id)
  if (personal && !accounts.some((a) => a.version >= e.version)) remember(accounts, { ...personal, entry: e.id, version: e.version })
  if (authorized(setting, who, e) && !accounts.some((a) => a.version === e.version && a.degree === 'said' && a.basis !== 'report'))
    remember(accounts, initial(e, who.id))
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
  if (!account || account.degree === 'mention' || keeping.some((k) => k.entry === account.entry)) return undefined
  const source = account.basis === 'report' ? nameOf(account.source) : undefined
  return source ? source + ' reported: ' + account.meaning : account.meaning
}

// The initial slice only accepts literal delivery. Paraphrases need the later semantic audit.
function supported(e: Entry, p: Passage, meaning: string, degree: Account['degree']) {
  return p.words === meaning && (degree === 'said' ? meaning === e.text : meaning !== e.text && e.text.includes(meaning))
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
