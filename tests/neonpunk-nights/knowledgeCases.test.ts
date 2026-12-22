import { describe, expect, it } from 'vitest'
import { pool } from '@engine/knowledge'
import type { Pack } from '@engine/pack'
import { applyRecords, applyTurn, buildSceneDirectorPrompt, gatherScene, ownedProblems, parseReply } from '@engine/scene'
import { outcomeLookup } from '../../src/engine/scene/outcomes'
import {
  BookkeepingSchema,
  createInitialState,
  personalKnowledge,
  SAVE_VERSION,
  SaveFileSchema,
  startScene,
  type Beat,
  type GameState
} from '@engine/state'
import { applyAudit, auditKnowledge, buildAuditPrompt, readAudit, refusalKind, type AuditOutcome } from '@engine/relationships'
import { withKept } from '../fixture'
import { scenePlan, turnPlan } from '../scenePlan'
import { barScene, content } from './support'

// Milestone 6.6 task 9a: the plan's cases on the shipped pack that code decides, with the audit's reading given. What
// the director and writer do with them is the bench's (9b).

const say = (speaker: string, text: string): Beat => ({ kind: 'dialogue', speaker, text })
const narrate = (text: string): Beat => ({ kind: 'narration', text })
const at = (place: string, cast: string[], pack: Pack = content): GameState =>
  startScene(pack, createInitialState(pack, 1), place, cast, 'late')
const played = (state: GameState, beats: Beat[], input = 'Go on.', pack: Pack = content) =>
  applyRecords(
    applyTurn(pack, state, {
      id: `t${state.scene!.turns.length + 1}`,
      input,
      beats,
      plan: turnPlan(),
      tags: parseReply('', []).tags,
      dice: 1
    }),
    BookkeepingSchema.parse({ source: 'bookkeeper' })
  )
const outcome = (over: Partial<AuditOutcome>): AuditOutcome => ({ marks: [], settled: [], problems: [], ...over })
const between = (state: GameState): GameState => ({ ...state, scene: null })
const holds = (state: GameState, who: string, id: string) => personalKnowledge(content, state, who).find((k) => k.entry.id === id)

describe('the delayed crossing (plan: delayed crossing)', () => {
  const CROSS = 'We cross the lower level at three. Oria says it stays dry until dawn.'

  it('resolves a crossing at three by the midnight tide, conditions whole, whoever is there and whatever they know', () => {
    for (const cast of [['oria-senn'], ['vex']]) {
      const tide = outcomeLookup(content, at('pump-station-nine', cast), CROSS, new Set()).find((x) => x.entry?.id === 'tide')
      expect(tide).toMatchObject({ conditions: expect.stringContaining('including 03:00') })
    }
    // It reaches the director only: no one's facts to draw on carry the conditions.
    const g = gatherScene(content, at('pump-station-nine', ['oria-senn']), CROSS)
    expect(JSON.stringify(g.pools)).not.toContain('including 03:00')
    expect(buildSceneDirectorPrompt(content, at('pump-station-nine', ['oria-senn']), CROSS).user).toContain('including 03:00')
  })

  it('refuses her advice as a contradiction of the tide, not a secret, and teaches no one who was not there', () => {
    const state = played(at('sump-lantern', ['oria-senn', 'vex']), [
      say('oria-senn', 'The lower level stays dry until dawn. Cross at three.')
    ])
    const { refused, knowledge } = applyAudit(
      content,
      state,
      outcome({
        admissions: [
          {
            passage: 't1.1',
            text: 'The lower level of Pump Station Nine stays dry until dawn.',
            short: 'Dry until dawn',
            how: 'firsthand',
            support: ['tide'],
            ties: { people: [], places: ['pump-station-nine'], groups: [] },
            keywords: ['dry', 'dawn'],
            compared: ['tide', 'drain', 'upper'],
            conflicts: ['tide']
          }
        ]
      })
    )
    // A contradiction of the tide, never a secret: the station's name and its "lower level" are what everyone knows.
    expect(refused).toEqual([expect.stringContaining('contradicts tide')])
    expect(knowledge.accounts.some((a) => a.person === 'brask')).toBe(false)
  })
})

describe('the watered gin (issue 10)', () => {
  const input = 'Vex reports watered gin. I check whether Dunmar waters the cheap gin.'
  const report = 'Vex says the bartender waters the cheap gin.'
  const taste = 'The cheap gin tastes thin.'
  const leak = 'A leaking pipe alone diluted the cheap gin. Dunmar never added water.'
  const act = 'The recording shows Dunmar deliberately adding water to the cheap gin.'
  const reload = (state: GameState): GameState =>
    SaveFileSchema.parse(JSON.parse(JSON.stringify({ version: SAVE_VERSION, pack: content.manifest, savedAt: 'now', state }))).state
  const decide = (state: GameState, finding: string, reason: string) =>
    scenePlan(content, state, input, {
      player_action: { doing: 'investigates', uncertain: false },
      focus: ['vex'],
      moments: [{ who: 'vex', lands: 'watches', wants: '' }],
      settle: [{ rumor: 'rumor.gin', action: 'I check whether Dunmar waters the cheap gin.', finding, reason }]
    }).plan.settle

  it('keeps the original report source after a second teller, including after reload', () => {
    const state = played(barScene(), [say('vex', 'The bartender waters the cheap gin.'), say('brask', 'It tastes thin.')])
    // Even an overly broad second mark must not reassign the first report.
    const heard = applyAudit(
      content,
      state,
      outcome({ marks: ['t1.1', 't1.2'].map((passage) => ({ entry: 'gin', passage, degree: 'said', from: 'proposed' })) })
    )
    const saved = reload({ ...between(state), knowledge: heard.knowledge })
    expect(holds(saved, 'player', 'gin')).toMatchObject({ account: { basis: 'report', source: 'vex' }, say: report })
    expect(holds(saved, 'vex', 'gin')).toMatchObject({ account: { source: 'authored' }, say: report })
    expect(saved.knowledge.accounts.filter((x) => x.entry === 'gin' && x.person === 'player')).toMatchObject([{ source: 'vex' }])
    expect(pool(content.knowledge!, saved.knowledge).current.get('gin')?.settlement).toBeUndefined()
  })

  it('keeps a taste check without assigning the cause even when a matching rumor id was supplied', () => {
    for (const depends_on of ['rumor.gin', { rumor: 'rumor.gin', scope: 'effect', same_observation_possible: true }]) {
      const { plan } = scenePlan(content, barScene(), '"Dunmar, pour me a glass of the cheap gin. I want to taste it myself."', {
        player_action: { doing: 'tastes the gin', uncertain: true },
        focus: ['brask'],
        moments: [{ who: 'brask', lands: 'watches', wants: '' }],
        checks: [
          {
            id: 'c1',
            who: 'player',
            skill: 'perception',
            difficulty: 'moderate',
            stakes: 'Rook can tell from the taste whether the cheap gin is cut with water.',
            depends_on
          }
        ],
        settle: [{ rumor: 'rumor.gin', finding: 'as_claimed', reason: 'Dunmar cuts the pour.', check: 'c1' }]
      })
      expect(plan.checks[0]?.id).toBe('c1')
      expect(plan.settle).toBeUndefined()
    }
  })

  it('leaves a follow-up question open even if the director infers another cause', () => {
    const { plan, corrections } = scenePlan(content, barScene(), '"Dunmar, anything you want to say about the gin?"', {
      player_action: { doing: 'asks for comment', uncertain: false },
      focus: ['brask'],
      moments: [{ who: 'brask', lands: 'watches', wants: '' }],
      settle: [{ rumor: 'rumor.gin', finding: 'other_cause', reason: 'a drop fell from the pipe', check: '' }]
    })
    expect(plan.settle).toBeUndefined()
    expect(corrections).toContain('settling "rumor.gin": no current check or unquoted action cited')
  })

  it('does not settle responsibility on a taste alone even if the audit calls it confirmation', () => {
    const evidence =
      'You put the cinders down and drink. The gin goes down thin, and the back of it is plain water — cool, flat, no burn at all.'
    const answer = "The cheap gin is watered: Rook's pour went down thin with plain, cool water and no burn at all."
    const check = (shown: string, claim: string, scope: object) => {
      const scene = played(barScene(), [narrate(shown)], input)
      const read = readAudit(
        content,
        scene,
        JSON.stringify({ settled: [{ entry: 'gin', at: 't1.1', finding: 'as_claimed', answer: claim, ...scope }] })
      )
      const result = applyAudit(content, scene, read.outcome!)
      return pool(content.knowledge!, result.knowledge).current.get('gin')
    }
    for (const scope of [{}, { scope: 'effect', same_observation_possible: false }, { scope: 'claim', same_observation_possible: true }])
      expect(check(evidence, answer, scope)).toMatchObject({ kind: 'rumor', version: 1 })
    expect(check(act, act, { scope: 'claim', same_observation_possible: false })).toMatchObject({ kind: 'fact', version: 2 })
  })

  it.each(['effect_only', 'unknown'])('leaves the allegation open for %s at planning and close', (finding) => {
    const state = barScene()
    expect(decide(state, finding, taste)).toBeUndefined()
    const shown = played(state, [narrate(taste)], input)
    const read = readAudit(content, shown, JSON.stringify({ settled: [{ entry: 'gin', at: 't1.1', finding, answer: taste }] }))
    expect(read.problems).toEqual([])
    const result = applyAudit(content, shown, read.outcome!)
    expect(pool(content.knowledge!, result.knowledge).current.get('gin')).toMatchObject({ kind: 'rumor', version: 1 })
    expect(result.learned.some((a) => a.holds === 'answer')).toBe(false)
  })

  it.each([
    { finding: 'other_cause', answer: leak, result: 'disproved', kind: 'rumor' },
    { finding: 'as_claimed', answer: act, result: 'confirmed', kind: 'fact' }
  ])('keeps $result separate from what witnesses learned after reload', ({ finding, answer, result, kind }) => {
    const state = barScene()
    const settle = decide(state, finding, answer)
    expect(settle).toMatchObject([{ entry: 'gin', text: report, result }])
    for (const visible of [false, true]) {
      const scene = reload(
        applyRecords(
          applyTurn(content, state, {
            id: 't1',
            input,
            beats: [narrate(visible ? answer : taste)],
            plan: turnPlan({ settle }),
            tags: parseReply('', []).tags,
            dice: 1
          }),
          BookkeepingSchema.parse({ source: 'bookkeeper' })
        )
      )
      const evidence = {
        id: 's1',
        at: ['t1.1'],
        scope: 'claim',
        same_observation_possible: false,
        finding: visible ? finding : 'effect_only',
        answer: visible ? answer : taste,
        short: 'Dunmar added none.'
      }
      const read = readAudit(content, scene, JSON.stringify({ proof: [evidence] }))
      expect(read.problems).toEqual([])
      const applied = applyAudit(content, scene, read.outcome!)
      const after = reload({ ...between(scene), knowledge: applied.knowledge })
      const entry = pool(content.knowledge!, after.knowledge).current.get('gin')!
      expect(entry).toMatchObject({ kind, version: 2, settlement: { result } })
      expect(entry.settlement?.answer).toEqual(visible ? { text: answer, short: answer } : undefined)
      expect(holds(after, 'brask', 'gin')?.account.holds).toBe(visible ? 'answer' : undefined)
      if (!visible) expect(holds(after, 'vex', 'gin')?.account.meaning).toBe(report)
      const next = startScene(content, after, 'sump-lantern', ['brask', 'vex'], 'next')
      const same = outcomeLookup(content, next, 'Does the barkeep cut the bottom-shelf stuff?', new Set()).filter(
        (i) => i.entry?.id === 'gin'
      )
      expect(same).toHaveLength(1)
      expect(decide(next, 'as_claimed', 'repeated allegation')).toBeUndefined()
    }
  })
})

describe('the valves (plan: valves, a restricted example)', () => {
  it('gives the director the governing facts with a full brief and nobody present who knows them', () => {
    const tight: Pack = { ...content, ruleset: { ...content.ruleset, scene: { ...content.ruleset.scene, factPool: 1 } } }
    const state = at('pump-station-nine', ['vex'], tight)
    expect(holds(state, 'vex', 'drain')).toBeUndefined()
    const lookup = outcomeLookup(tight, state, 'Can we drain the lower level with the wheel-valves?', new Set())
    expect(lookup.map((x) => x.entry?.id)).toEqual(expect.arrayContaining(['tide', 'drain']))
    expect(lookup.find((x) => x.entry?.id === 'drain')?.text).toContain('only if the seals hold')
  })
})

describe('the revised tithe (plan: revisit the revised tithe through injected lore)', () => {
  it('gives the new landing to those who saw it and the director, and the old one only to those who knew it before', () => {
    let state = played(at('lower-stairs', ['vex']), [
      narrate('The Saints have moved their table: they now collect the tithe at the bottom landing.')
    ])
    state = {
      ...state,
      knowledge: applyAudit(
        content,
        state,
        outcome({
          changes: [
            {
              entry: 'tithe',
              passage: 't1.1',
              how: 'shown',
              text: 'The Drowned Saints collect the tithe from people using the lower stairs at the bottom landing.',
              short: 'The tithe at the bottom'
            }
          ]
        })
      ).knowledge
    }
    expect(pool(content.knowledge!, state.knowledge).current.get('tithe')?.version).toBe(2)
    expect(holds(state, 'vex', 'tithe')?.say).toContain('bottom landing')
    expect(holds(state, 'brask', 'tithe')?.say).toContain('halfway down')
    // At the bar, talk of the tithe brings it to each in the version they hold: Brask's marked out of date for the director.
    const bar = startScene(content, between(state), 'sump-lantern', ['vex', 'brask'], 'later')
    const prompt = buildSceneDirectorPrompt(content, bar, 'Are the Saints still taking the tithe on the stairs?').user
    expect(prompt).toContain('bottom landing')
    expect(prompt).toMatch(/halfway down\.? \(out of date/)
    // Back on the stairs, the director resolves by the new landing.
    const stairs = startScene(content, between(state), 'lower-stairs', ['brask'], 'later')
    expect(outcomeLookup(content, stairs, 'Where do they take the tithe?', new Set()).find((x) => x.entry?.id === 'tithe')?.text).toContain(
      'bottom landing'
    )
  })
})

describe('public place descriptions and secrets (issue 2; design §§8, 10)', () => {
  const station = () => at('pump-station-nine', ['brask', 'vex'])
  const admitAt = (state: GameState, ...admissions: { text: string; short?: string; how?: 'shown' | 'firsthand' }[]) =>
    applyAudit(
      content,
      state,
      outcome({
        admissions: admissions.map((a) => ({
          passage: 't1.1',
          text: a.text,
          short: a.short ?? a.text.split(' ').slice(0, 5).join(' '),
          how: a.how ?? 'shown',
          support: [],
          ties: { people: [], places: ['pump-station-nine'], groups: [] },
          keywords: [],
          compared: [],
          conflicts: []
        }))
      })
    )
  const shown = (text: string, state = station()) => played(state, [narrate(text)])
  const LADDER = 'A new ladder connects the lower level of Pump Station Nine to the roof.'

  // 6.6 diagnostic cases. Test admission and writer behavior independently of the overlap detector.
  async function reviewObservation(text: string, meaning: 'distinct' | 'full' | 'unsure', short = text) {
    const state = shown(text)
    const result = await auditKnowledge(content, state, async (prompt) => {
      const ids = [...prompt.user.matchAll(/^- \[([^\]]+)\] (?:secret|fact|rumor)\b/gm)].map((x) => x[1]!)
      const review = ids.map((entry) => ({ entry, meaning: entry === 'saw-the-flood' ? meaning : 'distinct' }))
      return JSON.stringify({
        new: [{ text, at: 't1.1', how: 'shown', short, ties: { places: ['pump-station-nine'] }, compared: ids, review }]
      })
    })
    return applyAudit(content, state, result.outcome)
  }

  it('compares remembered work with the teller’s secrets without assuming the event happened in the current room', () => {
    const words = "I've operated valves before for the skim pump crew."
    const state = played(station(), [say('brask', words)])
    state.scene!.turns[0]!.records!.history = [{ at: 1, by: 'brask', with: [], event: 'Brask worked for the crew.', words }]
    const line = buildAuditPrompt(content, state)
      .user.split('\n')
      .find((x) => x.includes('[h1]'))!
    expect(line).toContain('offer')
    expect(line).not.toContain('the-case')
    expect(line).not.toContain('saw-the-flood')
    const here = words + ' Right here.'
    const other = played(station(), [say('brask', here)])
    other.scene!.turns[0]!.records!.history = [{ at: 1, by: 'brask', with: [], event: 'Brask worked here.', words: here }]
    expect(
      buildAuditPrompt(content, other)
        .user.split('\n')
        .find((x) => x.includes('[h1]'))
    ).toContain('the-case')
  })

  it('12. admits an independently reviewed observation without requiring an explicit place name', async () => {
    const text = 'The water in the lower level now stands below the dried scum line.'
    const result = await reviewObservation(text, 'distinct')
    expect(result.knowledge.changes).toMatchObject([{ text }])
    expect((await reviewObservation(text, 'unsure')).knowledge.changes).toEqual([])
  })

  it.each(['distinct', 'full'])('keeps a first comparison (%s) when the correction supplies the missing ones', async (meaning) => {
    const text = 'The water in the lower level now stands below the dried scum line.'
    const state = shown(text)
    let first = ''
    let call = 0
    const trace = await auditKnowledge(content, state, async (prompt) => {
      if (++call === 1) return '{}'
      const ids = [...prompt.user.matchAll(/^- \[([^\]]+)\] (?:secret|fact|rumor)\b/gm)].map((x) => x[1]!)
      if (call === 2) {
        first = prompt.user.match(/^- \[([^\]]+)\] secret\b/m)![1]!
        return JSON.stringify({
          new: [
            { text, short: text, at: 't1.1', how: 'shown', ties: { places: ['pump-station-nine'] }, review: [{ entry: first, meaning }] }
          ]
        })
      }
      const repair = JSON.parse(prompt.user.split('[a1] t1.1 ')[1]!.split('\n')[0]!)
      const secrets = [...prompt.user.matchAll(/^- \[([^\]]+)\] secret\b/gm)].map((x) => x[1]!)
      expect(repair.needs_review.sort()).toEqual(secrets.filter((id) => id !== first).sort())
      const review = ids.filter((id) => id !== first || meaning === 'full').map((entry) => ({ entry, meaning: 'distinct' }))
      return JSON.stringify({ comparisons: [{ id: 'a1', compared: ids, review }] })
    })
    expect(call).toBe(3)
    expect(trace.outcome.deferred ?? []).toEqual([])
    const result = applyAudit(content, state, trace.outcome)
    expect(result.knowledge.changes.map((e) => e.text)).toEqual(meaning === 'distinct' ? [text] : [])
    if (meaning === 'full') expect(result.refused.join(' ')).toContain('secret')
  })

  it('keeps a valid place from a flat list and still requires its comparisons', () => {
    const text = 'The water in the lower level of Pump Station Nine now stands below the dried scum line.'
    const state = shown(text)
    const proposal = (ties: unknown) =>
      readAudit(
        content,
        state,
        JSON.stringify({ new: [{ at: 't1.1', text, short: 'Lower level water below the scum line', how: 'shown', ties }] })
      )
    const places = ['pump-station-nine', 'location.low-turns.ninth-turn.pump-station-nine']
    const flat = proposal([...places, 'unlisted-place'])
    const grouped = proposal({ places })
    expect(flat.outcome!.admissions![0]!.ties.places).toEqual(places)
    expect(flat.problems.join(' ')).toContain('unknown or ambiguous tie')
    expect(flat.missing).toEqual(grouped.missing)
    expect(flat.uncovered).toHaveLength(1)
  })

  it('13. protects the hidden act even when it is reworded', async () => {
    const text = 'Dunmar locked a pair of workers in when the water rose.'
    const result = await reviewObservation(text, 'full')
    const caption = await reviewObservation('A new barrier spans the flooded passage.', 'full', 'Dunmar trapped the workers.')
    expect(caption.knowledge.changes).toEqual([])
    expect(caption.refused.join(' ')).toContain('secret')
    expect(result.knowledge.changes).toEqual([])
    expect(result.refused.join(' ')).toContain('secret')
  })

  it('14. requires a contextual review of both topics even if they share no words', () => {
    const state = shown('The flood destroyed the winch.')
    const result = (topic: string, safe?: boolean) =>
      readAudit(
        content,
        state,
        JSON.stringify({
          split: [
            {
              at: 't1.1',
              entry: 'saw-the-flood',
              part: 'There was a flood.',
              rest: 'Two men were left below.',
              part_topic: 'an incident',
              rest_topic: topic,
              topics_safe: safe
            }
          ]
        }),
        ['saw-the-flood']
      )
    expect(result('an old regret', true).outcome!.splits).toHaveLength(1)
    for (const safe of [false, undefined]) {
      const read = result('trapping workers behind a barrier', safe)
      expect(read.outcome!.splits).toEqual([])
      expect(read.problems.join(' ')).toContain('deflection topics')
    }
  })

  it('15. a theory about a public place may be wrong', () => {
    const line = 'I think the sealed case on Pump Station Nine’s lower level is empty.'
    const reply = { ...parseReply('', []), beats: [say('vex', line)] }
    expect(ownedProblems(content, barScene(), reply).filter((x) => x.kind === 'unowned-fact')).toEqual([])
    const copied = 'The sealed case on Pump Station Nine’s lower level holds its original control core'
    for (const words of ['I think ' + copied.toLowerCase() + '.', copied + '?', 'Is the case empty? ' + copied + '.']) {
      const leak = { ...reply, beats: [say('vex', words)] }
      expect(ownedProblems(content, barScene(), leak).some((x) => x.kind === 'unowned-fact')).toBe(true)
    }
    for (const words of [
      'My bet is the case at Pump Station Nine is empty.',
      'My bet is the old core is in that case at Pump Station Nine.'
    ]) {
      expect(ownedProblems(content, barScene(), { ...reply, beats: [say('vex', words)] }).filter((x) => x.kind === 'unowned-fact')).toEqual(
        []
      )
    }
  })

  it('admits a lasting new fact about the place once, in either wording', () => {
    const state = shown(LADDER)
    const { refused, knowledge } = admitAt(
      state,
      { text: LADDER, short: 'A ladder to the roof' },
      { text: 'Pump Station Nine’s lower level has a new ladder to the roof.', short: 'New ladder to the roof' }
    )
    expect(knowledge.changes.filter((e) => e.origin === 'narration').map((e) => e.text)).toEqual([LADDER])
    expect(refused).toEqual([expect.stringContaining('already in the pool')])
    // Alone, the other wording is admitted too: the station's name doesn't make it the case or the job.
    const other = 'Pump Station Nine’s lower level has a new ladder.'
    expect(admitAt(shown(other), { text: other, short: 'A new ladder below' }).refused).toEqual([])
  })

  it('keeps the case’s contents and what they confer protected, place name or not', () => {
    const CORE = 'The missing control core was inside the sealed case all along.'
    expect(admitAt(shown(CORE), { text: CORE, short: 'The core was in the case' }).refused).toEqual([
      expect.stringContaining('it says a secret')
    ])
    // "Legal" is left once the station's name is set aside, and nothing open about the station says it.
    const LEGAL = 'The contents confer legal ownership of Pump Station Nine.'
    const legal = admitAt(shown(LEGAL), { text: LEGAL, short: 'Legal ownership of the station' })
    expect(legal.refused).toHaveLength(1)
    expect(['secret', 'held']).toContain(refusalKind(legal.refused[0]!))
    expect(legal.knowledge.changes).toEqual([])
    // What one person alone may know (the job, Oria's) is no public context: the sealed case stays the case's.
    const CREW = 'A rival crew searched the lower level of Pump Station Nine for the sealed case.'
    expect(admitAt(shown(CREW), { text: CREW, short: 'A crew searched for the case' }).refused).toEqual([
      expect.stringContaining('it says a secret')
    ])
  })

  it('holds back a new flood that only the secret’s words explain, and counts it', () => {
    const FLOOD = 'The lower level of Pump Station Nine flooded again.'
    const flood = admitAt(shown(FLOOD), { text: FLOOD, short: 'The station flooded again' })
    expect(flood.knowledge.changes).toEqual([])
    expect(flood.refused).toHaveLength(1)
    // Beyond the station's name and its lower level, "flooded" is the secret's word: held back as ambiguous, counted.
    expect(refusalKind(flood.refused[0]!)).toBe('held')
  })

  it('checks the short form, short secrets, split pieces and shared history alike, and leaves unrelated facts alone', () => {
    // The short form gives the secret away while the text doesn't.
    const short = admitAt(shown('Something was moved at Pump Station Nine.'), {
      text: 'Something was moved at Pump Station Nine.',
      short: 'Sealed case holds the control core'
    })
    expect(short.refused).toEqual([expect.stringContaining('it says a secret')])
    // A short secret said again, in full.
    const kept: Pack = withKept(content, 'dunmar', [
      { id: 'gin', text: 'Dunmar waters the gin.', short: 'Watered gin', topic: 'the bar stock', keywords: ['gin'] }
    ])
    const bar = played(
      at('sump-lantern', ['dunmar', 'vex'], kept),
      [narrate('Dunmar waters the gin again, when he thinks no one is looking.')],
      'Go on.',
      kept
    )
    expect(
      applyAudit(
        kept,
        bar,
        outcome({
          admissions: [
            {
              passage: 't1.1',
              text: 'Dunmar waters the gin.',
              short: 'Watered gin',
              how: 'shown',
              support: [],
              ties: { people: ['dunmar'], places: [], groups: [] },
              keywords: [],
              compared: [],
              conflicts: []
            }
          ]
        })
      ).refused
    ).toEqual([expect.stringContaining('it says a secret')])
    // A piece split from the case keeps its protection.
    const piece = station()
    const split: GameState = {
      ...piece,
      knowledge: {
        ...piece.knowledge,
        changes: [
          {
            ...content.knowledge!.find((e) => e.id === 'the-case')!,
            id: 'the-case~1',
            text: 'Someone pays well to retrieve a crate of old rune-keys from the station.',
            short: 'A paid retrieval of rune-keys',
            topic: 'some paid errand'
          }
        ]
      }
    }
    expect(
      admitAt(shown('Someone pays well to retrieve old rune-keys from the station.', split), {
        text: 'Someone pays well to retrieve old rune-keys from the station.'
      }).refused
    ).toEqual([expect.stringContaining('it says a secret')])
    // Shared history: the night of the first flood is Dunmar's secret; the catwalks where two met are not.
    const told = played(station(), [
      say('brask', 'Dunmar and I sealed the gallery door at Pump Station Nine the night the lower level first flooded.')
    ])
    const history = (event: string) =>
      applyAudit(content, told, outcome({ history: [{ passage: 't1.1', by: 'brask', participants: ['brask', 'dunmar'], event }] })).refused
    expect(history('Brask and Dunmar sealed the gallery door at Pump Station Nine the night the lower level first flooded.')).toEqual([
      expect.stringContaining('it says a secret')
    ])
    // Neither a secret nor the catwalks' own fact: the station's name and its public description set aside, they differ.
    expect(history('Brask and Dunmar met on the iron catwalks of Pump Station Nine.')).toEqual([])
    // Something about nothing kept.
    expect(
      admitAt(shown('Ilse sells noodles at the noodle counter.'), { text: 'Ilse sells noodles at the noodle counter.' }).refused
    ).toEqual([])
  })

  it('leaves the revision path as it was: a shown change to a place fact is not a new entry', () => {
    const state = shown('The upper galleries of Pump Station Nine are under water now.')
    const { refused, knowledge } = applyAudit(
      content,
      state,
      outcome({
        changes: [
          {
            entry: 'upper',
            passage: 't1.1',
            how: 'shown',
            text: 'Pump Station Nine’s upper galleries are under water now.',
            short: 'Galleries flooded'
          }
        ]
      })
    )
    expect(refused).toEqual([])
    expect(pool(content.knowledge!, knowledge).current.get('upper')?.version).toBe(2)
  })
})
