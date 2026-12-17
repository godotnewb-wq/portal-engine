import { fits, parseSelector, SUMMARY_WORDS, type Knower } from '@engine/codex'
import { factionById, speciesById } from '@engine/world'
import type { Entry } from '@engine/knowledge'
import type { Character } from '@engine/characters'
import type { Setting, Location } from '@engine/world'
import type { CodexEntry } from '@engine/codex'

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const stop = new Set('a an the of to in for her his their its on about something some at and from he she it is was with by'.split(' '))

/** Cross-file checks for authored knowledge. An eligibility selector never grants knowledge. */
export function factProblems(pack: {
  knowledge?: readonly Entry[]
  characters: Character[]
  locations: Location[]
  setting: Setting
  ruleset: { codex: { fullWords: number } }
  codex: CodexEntry[]
}): string[] {
  const problems: string[] = []
  const facts = pack.knowledge ?? []
  const copies = new Set(
    [
      ...pack.codex.flatMap((c) => [c.summary, c.full]),
      ...pack.characters.flatMap((c) => c.knowledge),
      ...pack.locations.flatMap((l) => l.texture.current)
    ].map((t) => words(t).join(' '))
  )
  const index = new Map(facts.map((e) => [e.id, e]))
  const people = new Set(['player', ...pack.characters.map((c) => c.id)])
  const sites = new Set(pack.locations.map((l) => l.id))
  const places = new Set([...pack.locations.map((l) => l.id), ...pack.codex.filter((e) => e.kind === 'location').map((e) => e.id)])
  const seen = new Set<string>(),
    texts = new Set<string>()
  const selectors = (raw: string, where: string) => {
    const s = parseSelector(raw)
    if (typeof s === 'string') {
      problems.push(where + ' ' + s)
      return
    }
    if (
      (s.by === 'faction' && !factionById(pack.setting, s.faction)) ||
      (s.by === 'species' && !speciesById(pack.setting, s.species)) ||
      (s.by === 'character' && !people.has(s.character)) ||
      (s.by === 'tier' && !pack.setting.tiers.some((t) => t.id === s.tier)) ||
      (s.by === 'occupation' && !pack.characters.some((c) => c.occupation?.toLowerCase() === s.occupation))
    )
      problems.push(where + ' unknown selector ' + raw)
    return s
  }
  for (const e of facts) {
    const at = (s: string) => problems.push('facts/' + e.id + ': ' + s)
    const text = words(e.text).join(' ')
    if (seen.has(e.id)) at('duplicate fact id')
    if (copies.has(text)) at('statement repeated in card, codex or place news')
    if (texts.has(text)) at('duplicate statement')
    seen.add(e.id)
    texts.add(text)
    if (!/^[a-z0-9-]+$/.test(e.id) || e.version !== 1 || e.origin !== 'authored') at('expected a stable authored id at version 1')
    if (!text || !words(e.short).length || words(e.short).length > SUMMARY_WORDS || words(e.text).length > pack.ruleset.codex.fullWords)
      at('invalid short or full text')
    const a = e.audience
    for (const list of [
      a.people,
      a.groups,
      a.present,
      a.regulars,
      e.ties.people,
      e.ties.places,
      e.ties.groups,
      e.ties.things ?? [],
      e.eligible ?? [],
      e.learned?.map((x) => x.person) ?? [],
      e.related ?? []
    ])
      if (new Set(list).size !== list.length) at('duplicate reference')
    for (const id of [...a.people, ...e.ties.people, ...(e.learned ?? []).map((r) => r.person)])
      if (!people.has(id)) at('unknown person ' + id)
    for (const id of [...a.present, ...a.regulars]) if (!sites.has(id)) at('unknown scene location ' + id)
    for (const id of e.ties.places) if (!places.has(id)) at('unknown place ' + id)
    for (const id of e.ties.groups) if (!factionById(pack.setting, id)) at('unknown faction ' + id)
    for (const id of e.ties.things ?? []) if (!pack.codex.some((c) => c.id === id)) at('unknown thing ' + id)
    for (const id of e.related ?? []) if (id === e.id || !index.has(id)) at('bad related entry ' + id)
    for (const raw of [...a.groups, ...(e.eligible ?? [])]) selectors(raw, e.id)
    for (const r of e.learned ?? []) {
      if (!people.has(r.source)) at('unknown source ' + r.source)
      if ((r.degree === 'said') !== (r.meaning === e.text) || a.people.includes(r.person)) at('invalid personal account for ' + r.person)
    }
    if (e.hint && e.kind !== 'rumor') at('only rumors may have hints')
    const keepers = pack.characters.filter((c) => c.keeping?.some((k) => k.entry === e.id))
    if (
      (keepers.length ||
        e.eligible?.length ||
        e.cap !== undefined ||
        (!a.common && !a.people.length && !a.present.length && !a.regulars.length && !a.groups.length)) &&
      !e.topic
    )
      at('missing safe topic')
    if (e.cap !== undefined && keepers.length > e.cap) at('keeper cap exceeded')
    if (e.topic) {
      if (a.common || a.groups.length || a.present.length || a.regulars.length) at('secret must have an explicit private audience')
      const content = new Set(words(e.text + ' ' + e.short))
      const names = new Set(e.ties.people.flatMap((id) => words(pack.characters.find((c) => c.id === id)?.name ?? '')))
      const tokens = words(e.topic).filter((w) => !stop.has(w))
      if (!tokens.length || tokens.some((w) => content.has(w) && !names.has(w))) at('unsafe topic')
    }
    for (const c of keepers) {
      const reader: Knower = { ...c, holds: [] }
      if (!a.people.includes(c.id)) at('keeper lacks access: ' + c.id)
      if (
        e.eligible?.length &&
        !e.eligible.some((raw) => {
          const s = parseSelector(raw)
          return typeof s !== 'string' && fits(pack.setting, s, reader)
        })
      )
        at('ineligible keeper ' + c.id)
    }
  }
  for (const c of pack.characters) {
    const refs = new Set<string>()
    if (new Set(c.secrets.map((s) => s.id)).size !== c.secrets.length) problems.push(c.id + ' duplicate secret id')
    for (const k of c.keeping ?? []) {
      if (!index.has(k.entry) || refs.has(k.entry)) problems.push(c.id + ' unknown or duplicate keeping reference ' + k.entry)
      refs.add(k.entry)
    }
  }
  return problems
}
