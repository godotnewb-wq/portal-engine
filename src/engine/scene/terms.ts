import type { Pack } from '@engine/pack'
import type { GameState, Term, Turn } from '@engine/state'
import { speakerName } from './sceneText'

/**
 * The terms on the table, folded from the turns' records in order (Milestone 6.5 task 6; facts design §8). An offer or
 * a counteroffer opens a term under the id its change carries; a counteroffer marks the term it answers as countered;
 * an acceptance, refusal or withdrawal closes an open term. Repeating a term changes nothing: the bookkeeper's check
 * turns a repeat into no change. Built from the records alone, so applying a turn's records again gives the same terms.
 */
export function termsOf(turns: Pick<Turn, 'id' | 'records'>[]): Term[] {
  const terms: Term[] = []
  for (const t of turns)
    for (const c of t.records?.terms ?? []) {
      const found = terms.find((x) => x.id === c.term)
      if (c.kind === 'offer' || c.kind === 'counter') {
        if (!c.term || found) continue
        if (c.kind === 'counter' && c.answers) {
          const answered = terms.find((x) => x.id === c.answers)
          if (answered?.status === 'open') Object.assign(answered, { status: 'countered', closedBy: c.by, closedTurn: t.id })
        }
        // Made in private words (Milestone 6.6 task 4b), it stands between those who heard it.
        const aside = t.records?.private.find((p) => p.at === c.at)
        const heard = aside && [...new Set(['player', c.by, ...aside.to])]
        terms.push({
          id: c.term,
          by: c.by,
          ...(c.to && { to: c.to }),
          what: c.what,
          turn: t.id,
          ...(c.answers && { answers: c.answers }),
          ...(heard && { heard }),
          status: 'open'
        })
      } else if (found?.status === 'open') {
        const status = c.kind === 'accept' ? 'accepted' : c.kind === 'decline' ? 'declined' : 'withdrawn'
        Object.assign(found, { status, closedBy: c.by, closedTurn: t.id })
      }
    }
  return terms
}

/** The terms on the table as the director and writer read them: whose, the exact terms, and what became of each. */
export function termLines(content: Pack, state: GameState): string[] {
  const terms = state.scene?.terms ?? []
  const who = (id: string) => (id === 'player' ? state.player.name : speakerName(content, id))
  return terms.map((t) => {
    const answered = t.answers ? terms.find((x) => x.id === t.answers) : undefined
    const kind = answered ? `${who(t.by)}'s counteroffer to ${who(answered.by)}` : `${who(t.by)}'s offer${t.to ? ' to ' + who(t.to) : ''}`
    const now =
      t.status === 'open'
        ? 'Open: not agreed.'
        : t.status === 'accepted'
          ? `Accepted by ${who(t.closedBy ?? '')}.`
          : t.status === 'declined'
            ? `Refused by ${who(t.closedBy ?? '')}.`
            : t.status === 'withdrawn'
              ? 'Withdrawn.'
              : // A counteroffer changes the points it names (facts design §8, decided 2026-12-11); the rest still stands.
                `Countered by ${who(t.closedBy ?? '')} on the points the counteroffer changes; the rest stands.`
    const only = t.heard ? ` Made privately: only ${t.heard.map(who).join(', ')} heard it.` : ''
    return `- [${t.id}] ${kind}: ${t.what}. ${now}${only}`
  })
}
