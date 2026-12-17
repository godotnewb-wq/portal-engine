import { describe, expect, it } from 'vitest'
import { rulesetProblems, RulesetSchema } from '@engine/rules'
import { readPackFiles } from '@platform/packs'
import { fixture, FIXTURE_DIR } from '@tests/fixture'
import { authoredSecrets, buildPack, characterById, keptSecrets, packProblems, type PackFiles } from './content'
import { CharacterSchema } from '@engine/characters'
import { ENGINE_VERSION, satisfies } from './manifest'

/** The fixture pack's files again, as plain data, to break one thing at a time. */
function files(): PackFiles {
  return readPackFiles(FIXTURE_DIR).files
}
const problemsOf = (f: PackFiles) => {
  const built = buildPack(f)
  return built.ok ? [] : built.problems
}

describe('satisfies (engine version ranges)', () => {
  it('reads caret, comparator, exact and any ranges', () => {
    expect(satisfies('0.2.0', '^0.2.0')).toBe(true)
    expect(satisfies('0.3.0', '^0.2.0')).toBe(false)
    expect(satisfies('1.4.2', '^1.0.0')).toBe(true)
    expect(satisfies('2.0.0', '^1.0.0')).toBe(false)
    expect(satisfies('0.2.5', '>=0.2.0 <1.0.0')).toBe(true)
    expect(satisfies('1.0.0', '>=0.2.0 <1.0.0')).toBe(false)
    expect(satisfies('0.2.0', '0.2.0')).toBe(true)
    expect(satisfies('9.9.9', '*')).toBe(true)
    expect(satisfies(ENGINE_VERSION, fixture.manifest.engine)).toBe(true)
  })
})

describe('buildPack', () => {
  it('builds the fixture pack', () => {
    expect(buildPack(files()).ok).toBe(true)
  })

  it('names the file and field that doesn’t fit its schema, and keeps the manifest', () => {
    const f = files()
    f.characters[0]!.data = { ...(f.characters[0]!.data as object), voice: undefined }
    const built = buildPack(f)
    expect(built.ok).toBe(false)
    if (built.ok) return
    expect(built.problems).toContain('characters/mara.json: voice: Invalid input: expected object, received undefined')
    expect(built.manifest?.id).toBe('test-fixture')
  })

  it('checks content against the ruleset’s skills, attributes and meters, and the setting’s tiers, species and factions', () => {
    const f = files()
    const mara = f.characters.find((c) => c.file === 'mara.json')!.data as Record<string, unknown> & {
      stats: { skills: object; attributes: object }
    }
    mara['species'] = 'dragon'
    mara['faction'] = 'navy'
    mara['meters'] = { warmth: 10, bond: 8, lust: 1 }
    mara.stats.skills = { notice: 1, empathy: 1 }
    mara.stats.attributes = { brawn: 3, wits: 11 }
    ;(f.locations.find((l) => l.file === 'the-yard.json')!.data as { tier: string }).tier = 'middle'
    expect(problemsOf(f)).toEqual(
      expect.arrayContaining([
        'mara is of unknown species "dragon"',
        'mara belongs to unknown faction "navy"',
        'mara has unknown meter "lust"',
        'mara has unknown skill "empathy"',
        'mara has no "nerve" attribute',
        "mara's wits 11 is outside 1–10",
        'the-yard is in unknown tier "middle"'
      ])
    )
  })

  it('holds ranks to the ruleset’s cap for the level', () => {
    const f = files()
    ;(f.player as { stats: { skills: Record<string, number> } }).stats.skills = { talk: 2 }
    expect(problemsOf(f)).toContain("the player's talk rank 2 is above the cap for level 1")
  })

  it('refuses a pack for another engine, an opening scene that can’t start, and a missing primer', () => {
    const f = files()
    const start = (f.manifest as { start: object }).start
    f.manifest = { ...(f.manifest as object), engine: '^5.0.0', start: { ...start, location: 'nowhere', cast: ['ghost'] } }
    f.primer = ''
    expect(problemsOf(f)).toEqual(
      expect.arrayContaining([`pack.json: needs engine ^5.0.0; this is ${ENGINE_VERSION}`, 'setting/primer.md: missing or empty'])
    )
    const g = files()
    g.manifest = { ...(g.manifest as object), start: { ...start, location: 'nowhere', cast: ['ghost'] } }
    expect(problemsOf(g)).toEqual(
      expect.arrayContaining([
        'pack.json: the opening scene is at unknown location "nowhere"',
        'pack.json: the opening cast names unknown character "ghost"'
      ])
    )
  })

  it("needs the first day's date and the opening hour, and a date that exists", () => {
    const f = files()
    const start = (f.manifest as { start: object }).start
    f.manifest = { ...(f.manifest as object), start: { ...start, date: '2026-02-30', time: '25:00' } }
    expect(problemsOf(f)).toEqual(expect.arrayContaining(['pack.json: start.date: no such date', 'pack.json: start.time: a time is HH:MM']))
  })

  // Milestone 4a, task 3: the party is its own list, of Major Characters with stat blocks who open the game present.
  it('checks the starting party: Major Characters with stat blocks, in the opening cast, within the ruleset’s size', () => {
    const start = fixture.manifest.start
    const withStart = (s: Partial<typeof start>, ruleset = fixture.ruleset) =>
      packProblems({ ...fixture, ruleset, manifest: { ...fixture.manifest, start: { ...start, ...s } } })
    expect(withStart({})).toEqual([])
    expect(withStart({ party: ['tobin', 'ghost'] })).toEqual(
      expect.arrayContaining([
        'pack.json: party member "tobin" must be a Major Character',
        'pack.json: party member "tobin" needs a stat block',
        'pack.json: the starting party names unknown character "ghost"'
      ])
    )
    expect(withStart({ cast: ['tobin'] })).toEqual(expect.arrayContaining(['pack.json: party member "mara" must be in the opening cast']))
    expect(withStart({}, { ...fixture.ruleset, party: { max: 0 } })).toEqual(
      expect.arrayContaining(['pack.json: the starting party has 1 members; the ruleset allows 0'])
    )
  })

  it('finds problems inside a ruleset: references between its own lists', () => {
    const r = RulesetSchema.parse({ ...structuredClone(fixture.ruleset), assists: { ...fixture.ruleset.assists, bonus: [1, 2] } })
    r.skills.push({ id: 'cook', name: 'Cook', attribute: 'taste', description: '' })
    r.wordScale = r.wordScale.filter((w) => w.value !== 0)
    r.narration.departure = 'Someone leaves.'
    expect(rulesetProblems(r)).toEqual([
      'skill "cook" uses unknown attribute "taste"',
      'assists.bonus[0] is for no helpers and must be 0',
      'the word scale needs a word worth 0 (no change)',
      'narration.departure needs {name}, for who leaves'
    ])
  })

  it('reports duplicate ids and relations to nobody across files', () => {
    const mara = fixture.characters[0]!
    expect(
      packProblems({
        ...fixture,
        characters: [
          ...fixture.characters,
          mara,
          { ...mara, id: 'ghost', relations: [{ to: 'nobody', tags: [], note: 'x', meters: mara.meters }] }
        ]
      })
    ).toEqual(expect.arrayContaining(['character id "mara" is used twice', 'ghost has a relation to unknown character "nobody"']))
  })

  it('holds faction levels and rank titles to a faction, and stances to the pack’s stance words', () => {
    const tobin = fixture.characters.find((c) => c.id === 'tobin')!
    const setting = { ...fixture.setting, stances: [...fixture.setting.stances, { from: 'guild', toward: 'watch', stance: 'fond' }] }
    expect(
      packProblems({
        ...fixture,
        setting,
        characters: [
          ...fixture.characters.filter((c) => c !== tobin),
          { ...tobin, level: 'member', rank: undefined },
          { ...tobin, id: 'tam', faction: 'guild', level: undefined, rank: 'boss' }
        ]
      })
    ).toEqual(
      expect.arrayContaining([
        'tobin has a faction level but no faction',
        'tam has a rank title but no faction level',
        'setting/setting.json: the stance from "guild" toward "watch" is "fond", which isn\'t a stance word'
      ])
    )
    expect(packProblems({ ...fixture, vocabulary: { ...fixture.vocabulary, stanceWords: ['warm', 'cold'] } })).toContain(
      "setting/phrases.json: stanceWords needs exactly 5 words, warmest first, for the setting's stances"
    )
  })

  it('resolves a keeper’s secret from its pool entry, with their part and feelings (knowledge pool design §10.1)', () => {
    const mara = characterById(fixture, 'mara')!
    const [kept] = authoredSecrets(fixture, mara)
    expect(kept).toMatchObject({ id: 'two-books', keeper: 'mara', tell: 'Gives exact numbers', entry: { id: 'two-books', version: 1 } })
    expect(kept!.text).toBe(
      "Mara's part: she keeps the second ledger. A second ledger records what the yard really takes in. It is kept in the tally office, under the floor. How Mara feels about it: would rather lose her post than see it found."
    )
    // A secret is whatever version the pool has now; a retired entry keeps nothing.
    const revised = { ...kept!.entry, version: 2, text: 'The second ledger moved to the gatehouse.' }
    expect(keptSecrets(mara, (id) => (id === 'two-books' ? revised : undefined))[0]!.text).toContain(
      'The second ledger moved to the gatehouse.'
    )
    expect(keptSecrets(mara, () => undefined)).toEqual([])
    // A keeper with no part keeps the entry's text alone.
    expect(authoredSecrets(fixture, characterById(fixture, 'tobin')!)[0]!.text).toBe(
      fixture.knowledge!.find((e) => e.id === 'after-closing')!.text
    )
  })

  it('checks keeping records: the entry exists, the keeper knows it, one record per entry, a part with its feelings', () => {
    const mara = characterById(fixture, 'mara')!
    const tobin = characterById(fixture, 'tobin')!
    const keep = (entry: string) => ({ entry, tell: 'hums' })
    const characters = [
      { ...mara, keeping: [...mara.keeping, keep('nothing'), keep('two-books')] },
      { ...tobin, keeping: [...tobin.keeping, keep('two-books')] },
      ...fixture.characters.filter((c) => c.id !== 'mara' && c.id !== 'tobin')
    ]
    expect(packProblems({ ...fixture, characters })).toEqual(
      expect.arrayContaining([
        'mara duplicate secret id',
        'mara unknown or duplicate keeping reference nothing',
        'mara unknown or duplicate keeping reference two-books',
        'facts/two-books: keeper lacks access: tobin'
      ])
    )
    expect(CharacterSchema.shape.keeping.safeParse([{ entry: 'two-books', tell: 'hums', role: 'keeps it' }]).success).toBe(false)
  })
})
