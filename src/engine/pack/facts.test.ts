import { describe, expect, it } from 'vitest'
import { fixture, FIXTURE_DIR, yardScene } from '@tests/fixture'
import { readPackFiles } from '@platform/packs'
import { buildPack, packProblems } from './content'
import { personalKnowledge, worldAnswers } from '@engine/state'
import { buildSceneDirectorPrompt } from '@engine/scene'
import type { Entry } from '@engine/knowledge'

const facts = fixture.knowledge!
const ledger = facts.find((e) => e.id === 'two-books')!
function errors(change: Partial<Entry>) {
  return packProblems({ ...fixture, knowledge: facts.map((e) => (e === ledger ? { ...e, ...change } : e)) }).join('\n')
}
describe('authored knowledge', () => {
  it('loads the on-disk fixture and catches missing forms at the source file', () => {
    const raw = readPackFiles(FIXTURE_DIR).files
    expect(facts).toHaveLength(17)
    expect(fixture.codex.every((e) => e.knowledge === 'common')).toBe(true)
    for (const field of ['short', 'text']) {
      const built = buildPack({ ...raw, facts: [{ file: 'broken.json', data: [{ ...ledger, [field]: '  ' }] }] })
      expect(built.ok ? [] : built.problems).toEqual(expect.arrayContaining([expect.stringContaining('facts/broken.json')]))
    }
  })
  it('checks IDs, references, selectors, speaker grants and copies', () => {
    expect(errors({ id: 'tallies' })).toContain('duplicate fact id')
    expect(errors({ text: facts.find((e) => e.id === 'cart')!.text })).toContain('duplicate statement')
    expect(errors({ text: fixture.codex[0]!.full })).toContain('statement repeated')
    expect(errors({ related: ['missing'] })).toContain('bad related')
    expect(errors({ ties: { ...ledger.ties, places: ['missing'] } })).toContain('unknown place')
    expect(errors({ eligible: ['occupation missing'] })).toContain('unknown selector')
    expect(errors({ eligible: ['character tobin'] })).toContain('ineligible keeper')
    expect(errors({ audience: { ...ledger.audience, people: ['missing'] } })).toContain('keeper lacks access')
    expect(errors({ audience: { ...ledger.audience, common: true } })).toContain('explicit private audience')
  })
  it('rejects absent or revealing topics and too many keepers', () => {
    expect(errors({ topic: undefined })).toContain('missing safe topic')
    for (const topic of ['the floor', 'a second set']) expect(errors({ topic })).toContain('unsafe topic')
    const mara = fixture.characters.find((c) => c.id === 'mara')!
    const characters = fixture.characters.map((c) => (c.id === 'tobin' ? { ...c, keeping: mara.keeping } : c))
    expect(
      packProblems({ ...fixture, characters, knowledge: facts.map((e) => (e === ledger ? { ...e, cap: 1 } : e)) }).join(' ')
    ).toContain('keeper cap exceeded')
  })
  it('keeps rumor guidance out of both the world answer and speaker text', () => {
    const hint = 'Look behind the wheel'
    const pack = { ...fixture, knowledge: facts.map((e) => (e.id === 'cart' ? { ...e, kind: 'rumor' as const, hint } : e)) }
    const state = yardScene()
    expect(buildSceneDirectorPrompt(pack, state, 'What is here?').user).toContain(hint)
    expect(worldAnswers(pack, state).join(' ')).not.toContain('broken wheel')
    const cart = personalKnowledge(pack, state, 'mara').find((x) => x.entry.id === 'cart')!
    expect(cart.account.basis).toBe('report')
    expect(cart.say).not.toContain(hint)
    expect(errors({ hint })).toContain('only rumors')
  })
})
