import { describe, expect, it } from 'vitest'
import { canonNames, checkNames, codexWarnings, triggeredEntries, entryById, locationChain } from '@engine/codex'
import { packNames } from '@engine/scene'
import { authoredSecrets, characterById } from '@engine/pack'
import { content } from './support'

/** How the pack is written, checked here rather than in the engine (lore injection.md §2.1). */
describe('the Neonpunk Nights codex', () => {
  it('loads with no stance words in its prose', () => {
    expect(content.codex.length).toBeGreaterThan(50)
    expect(codexWarnings(content.codex, content.vocabulary)).toEqual([])
  })

  it('keeps names on concepts and historical statements in the pool', () => {
    expect(content.codex.filter((e) => ['history', 'background', 'current'].includes(e.kind) || e.knowledge !== 'common')).toEqual([])
    expect(entryById(content.codex, 'concept.stillness')?.label).toBe('The Stillness')
    expect(content.knowledge!.map((e) => e.id)).toEqual(expect.arrayContaining(['old-world', 'burn', 'stillness', 'galaxy']))
    expect(content.codex).toHaveLength(64)
  })

  it('names Faeworld, and leaves topics and the two plural categories unnamed (milestone 3.5, task 4)', () => {
    const list = canonNames(content.codex)
    expect(list).toContain('Faeworld')
    for (const not of [
      'Faeworld today',
      'Galactic society',
      'The old world',
      'The refugee networks',
      'The Low Turns syndicates',
      'the networks',
      'the syndicates'
    ])
      expect(list).not.toContain(not)
    // The categories still bring up their lore.
    const hit = (t: string) => triggeredEntries(content.codex, [t], []).map((e) => e.id)
    expect(hit('the syndicates own those stairs')).toContain('faction.low-turns-syndicates')
    expect(hit('ask the networks')).toContain('faction.refugee-networks')
  })

  it('has the Coil Line as a name of its own, which brings up its entry rather than car 14 (milestone 3.5, task 4)', () => {
    expect(canonNames(content.codex)).toContain('The Coil Line')
    const hit = triggeredEntries(content.codex, ['Is the Coil Line running tonight?'], []).map((e) => e.id)
    expect(hit).toContain('concept.the-coil-line')
    expect(hit).not.toContain('location.bulk.kilnworks.coil-line-car-14')
    expect(entryById(content.codex, 'location.bulk.kilnworks.coil-line-car-14')?.related).toContain('concept.the-coil-line')
  })

  it('says where in lore.md every entry comes from', () => {
    expect(content.codex.filter((e) => !e.source).map((e) => e.file)).toEqual([])
  })

  it('has the eight authored factions, the two named sub-groups and the four one-way stances', () => {
    const top = content.setting.factions.filter((f) => !f.parent).map((f) => f.id)
    expect(top).toEqual([
      'spire-council',
      'aether-grid-corporation',
      'phoenix-academy',
      'garden-guard',
      'off-world-houses',
      'refugee-networks',
      'low-turns-syndicates',
      'couriers'
    ])
    expect(content.setting.factions.filter((f) => f.parent).map((f) => `${f.id} < ${f.parent}`)).toEqual([
      'house-sarrant < off-world-houses',
      'drowned-saints < low-turns-syndicates'
    ])
    expect(content.setting.stances.map((s) => `${s.from} → ${s.toward}: ${s.stance}`)).toEqual([
      'garden-guard → aether-grid-corporation: enemy',
      'aether-grid-corporation → garden-guard: rival',
      'spire-council → low-turns-syndicates: enemy',
      'spire-council → off-world-houses: friendly'
    ])
    for (const id of top) expect(entryById(content.codex, `faction.${id}`)?.stage).toBeTruthy()
  })

  it('lays the sandbox out as the map tree: four regions and thirteen places, each with its scene file (Milestone 6 task 3)', () => {
    const at = (layer: number) => content.codex.filter((e) => e.kind === 'location' && e.layer === layer).map((e) => e.id)
    expect(at(1)).toHaveLength(5)
    expect(at(2).sort()).toEqual([
      'location.bulk.kilnworks',
      'location.bulk.wheel',
      'location.low-turns.ninth-turn',
      'location.low-turns.seep'
    ])
    expect(at(3)).toHaveLength(13)
    // Every place has its scene file, parented to its region.
    expect(content.locations.map((l) => `${l.parent}.${l.id}`).sort()).toEqual([...at(3)].sort())
    expect(locationChain(content.codex, 'location.low-turns.ninth-turn.sump-lantern').map((e) => e.title)).toEqual([
      'The Sump Lantern',
      'The Ninth Turn',
      'The Low Turns'
    ])
  })

  it('reserves reclamation and funding for the director and keeps the two routes to insider knowledge', () => {
    for (const id of ['reclamation', 'sarrant-money']) {
      expect(content.knowledge!.find((e) => e.id === id)).toMatchObject({
        topic: expect.any(String),
        audience: { common: false, people: [], groups: [], present: [], regulars: [] }
      })
    }
    expect(content.knowledge!.find((e) => e.id === 'priority')!.audience.groups).toEqual([
      'aether-grid-corporation member+',
      'occupation courier'
    ])
  })

  it('gives the cast their faction standing and work (decided 2026-11-08)', () => {
    const who = (id: string) => {
      const c = characterById(content, id)!
      return [c.faction, c.level, c.rank, c.occupation]
    }
    expect(who('vex')).toEqual(['couriers', 'member', 'sigil-runner', 'courier'])
    expect(who('teo-varrin')).toEqual(['aether-grid-corporation', 'member', 'line tech', 'line technician'])
    expect(who('kesh')).toEqual(['spire-council', 'member', 'conductor', 'conductor'])
    expect(who('brask')).toEqual([undefined, undefined, undefined, 'mechanic'])
    expect(who('oria-senn')).toEqual([undefined, undefined, undefined, 'fixer'])
    expect(who('jun-halloway')).toEqual([undefined, undefined, undefined, 'nurse'])
  })
})

describe('the Neonpunk Nights lore layers (the worked example, lore injection.md §12)', () => {
  it('at the Sump Lantern: the place, the Ninth Turn and the Low Turns, the Couriers for Vex, and the peoples present', async () => {
    const { createInitialState, startScene } = await import('@engine/state')
    const { turnLore } = await import('@engine/scene')
    const state = startScene(content, createInitialState(content, 1), 'sump-lantern', ['vex', 'brask', 'oria-senn'])
    const lore = turnLore(content, state, 'Is this job for the Grid Corporation, Oria?')
    const scene = lore.layers.scene.entries.map((e) => e.id)
    expect(scene.slice(0, 3)).toEqual(['location.low-turns.ninth-turn.sump-lantern', 'location.low-turns.ninth-turn', 'location.low-turns'])
    expect(scene).toEqual(expect.arrayContaining(['faction.couriers', 'species.deep-elf', 'species.goblin', 'species.light-elf']))
    const triggered = lore.layers.triggered.entries.map((e) => e.id)
    expect(triggered).toEqual(
      expect.arrayContaining(['faction.aether-grid-corporation', 'faction.aether-grid-corporation.apprenticeships'])
    )
    // Insider entries wait for the knowledge filter; the reclamation never comes this way.
    expect(triggered.filter((id) => /load-shedding|reclamation|view-of-others/.test(id))).toEqual([])
    expect(lore.stage.text).toContain('The Aether Grid Corporation is Spire City’s utility company')
    expect(lore.writerStage.text).toContain('the Grid')
  })
})

describe('the Neonpunk Nights knowledge filter', () => {
  const lore = async (location: string, cast: string[], input: string) => {
    const { createInitialState, startScene } = await import('@engine/state')
    const { turnLore } = await import('@engine/scene')
    return turnLore(content, startScene(content, createInitialState(content, 1), location, cast), input)
  }

  it('gives load shedding to Couriers and Grid staff, and internal attitudes only to staff', async () => {
    const { createInitialState, personalKnowledge } = await import('@engine/state')
    const ids = (person: string) => personalKnowledge(content, createInitialState(content, 1), person).map((x) => x.entry.id)
    expect(ids('vex')).toContain('priority')
    expect(ids('vex')).not.toContain('grid-attitudes')
    for (const who of ['brask', 'oria-senn', 'player']) expect(ids(who)).not.toContain('priority')
    expect(ids('teo-varrin')).toEqual(expect.arrayContaining(['priority', 'grid-attitudes']))
    for (const c of content.characters) expect(ids(c.id).filter((id) => ['reclamation', 'sarrant-money'].includes(id))).toEqual([])
  })

  it('gives the director the official stances among the factions in play, both ways where both exist', async () => {
    const l = await lore('coil-line-car-14', ['kesh', 'jun-halloway', 'teo-varrin'], 'Does the Garden Guard cut the lines?')
    // House Sarrant is in play through the Grid's linked entry; the Council's stance toward the Houses covers it.
    expect(l.layers.stances).toEqual([
      '- The Spire Council toward House Sarrant: friendly',
      '- The Aether Grid Corporation toward The Garden Guard: rival',
      '- The Garden Guard toward The Aether Grid Corporation: enemy'
    ])
  })
})

describe('the name check on Neonpunk prose', () => {
  const names = (text: string) =>
    checkNames(text, packNames(content)).map((f) => (f.kind === 'wrong-name' ? `${f.name} → ${f.canon[0]}` : `new: ${f.name}`))

  it('passes canon names, aliases, possessives and two names side by side', () => {
    expect(names('A Grid Corp van idled outside the Wheel Clinic while the Saints watched the Lower Stairs.')).toEqual([])
    expect(names("House Sarrant's people met the Wardens of the Ninth Turn at Pump Station Nine.")).toEqual([])
    expect(names('The Low Turns Ward Office was shut. Behind Kettle Court, Coil Line Car 14 waited.')).toEqual([])
    // Found in the milestone 3.5 baseline bench: the possessive used to split this canon name and flag it.
    expect(names("Close enough to Glassblowers' Row you'll pass it.")).toEqual([])
    expect(names('The Abbess sent word to the Korrath elders; nobody here studies the Aether Arts.')).toEqual([])
  })

  it('knows the names that only keywords used to supply, and drops keywords that were never names (milestone 3.5)', () => {
    expect(names('The Abess wants her tithe, and a Korath elder heard it.')).toEqual(['The Abess → The Abbess', 'Korath → The Korrath'])
    const index = packNames(content)
    for (const not of ['Grid bills', 'Aether sickness', 'the Wheel market']) expect(index.written).not.toContain(not)
  })

  it('gives the writer labels only: no topic titles (milestone 3.5)', () => {
    const list = canonNames(content.codex)
    expect(list).toEqual(expect.arrayContaining(['The Lattice', 'The Aether', 'Cinders', 'The Korrath', 'The Aether Arts', 'The Abbess']))
    for (const not of ['Aether in the body', 'Street slang', 'How each tier lives', 'Body augmentation']) expect(list).not.toContain(not)
  })

  it('catches group names made up from the plural categories’ words (milestone 3.5, task 4)', () => {
    expect(names('The Refugee Council sent food.')).toEqual(['new: The Refugee Council'])
    expect(names('A runner from the Ninth Turn Syndicate waited.')).not.toEqual([])
    expect(names('The refugee networks run the kitchens, and the syndicates run the stairs.')).toEqual([])
  })

  it('flags near misses with the right name, and new groups', () => {
    expect(names('Agents of the Grid Authority came for House Sarant.')).toEqual([
      'Grid Authority → The Aether Grid Corporation',
      'House Sarant → House Sarrant'
    ])
    expect(names('The Drowned Sinners and the Phoenix Collective both wanted it.')).toEqual([
      'The Drowned Sinners → The Drowned Saints',
      'Phoenix Collective → The Phoenix Academy'
    ])
    expect(names('A crew called the Rawdog Gang ran the stalls.')).toEqual(['new: Rawdog Gang'])
  })

  it('finds none in the pack’s own prose', () => {
    const prose = [...content.codex.flatMap((e) => [e.summary, e.full]), ...content.locations.map((l) => l.description)]
    expect(prose.flatMap(names)).toEqual([])
  })
})

describe('Oria’s secrets', () => {
  it('keeps the case separate from the identity of the client', () => {
    const oria = characterById(content, 'oria-senn')!
    const linked = authoredSecrets(content, oria).find((s) => s.id === 'the-case')!
    expect(linked.entry.id).toBe('the-case')
    expect(linked.text).toContain(content.knowledge!.find((e) => e.id === 'the-case')!.text)
    expect(linked.text).not.toMatch(/Grid|debt/)
    expect(oria.keeping.map((k) => k.entry)).toEqual(['client-is-grid-corporation', 'the-case'])
  })

  it('leaves the reclamation itself held by nobody', () => {
    expect(content.characters.flatMap((c) => c.keeping.map((k) => k.entry))).not.toContain('reclamation')
  })
})
