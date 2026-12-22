import { describe, expect, it } from 'vitest'
import { fixture } from '@tests/fixture'
import { EntrySchema, emptyKnowledge, emptyNotes, audit, accountFor, disclosure, pool, type Reader } from '@engine/knowledge'
import { knowerOf, type Pack } from '@engine/pack'
import { applySummaries, buildMemoryPrompt, buildRelationshipPrompt, transcript } from '@engine/relationships'
import {
  auditScene,
  createInitialState,
  joinScene,
  personalKnowledge,
  retainPassage,
  SaveFileSchema,
  SAVE_VERSION,
  startScene,
  stateProblems,
  TurnSchema,
  worldAnswers,
  type GameState
} from '@engine/state'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { buildSceneWriterPrompt } from './sceneWriter'
import { gatherScene } from './gather'
import { nowText } from './when'
import { RawScenePlanSchema, validateScenePlan, sceneView } from './scenePlan'

const place = fixture.manifest.start.location
const midnight = 'The bridge is closed from midnight to six.'
const changed = 'The bridge is closed from three to six.'
const advice = 'The bridge stays open all night.'
const hours = EntrySchema.parse({
  id: 'hours',
  version: 1,
  kind: 'fact',
  text: midnight,
  short: 'Midnight closure',
  origin: 'posted hours',
  ties: { places: [place] },
  audience: { people: ['mara'] },
  keywords: ['bridge'],
  window: { from: '00:00', to: '06:00' }
})
const pack: Pack = { ...fixture, knowledge: [hours] }
function open(cast: string[], id: string, base = createInitialState(pack, 1)) {
  return startScene(pack, { ...base, time: 120 }, place, cast, id)
}
function reload(state: GameState, content: Pack = pack) {
  const file = {
    version: SAVE_VERSION,
    state,
    pack: { id: pack.manifest.id, version: pack.manifest.version },
    savedAt: '2026-12-17T00:00:00Z'
  }
  expect(SaveFileSchema.safeParse({ ...file, version: 15 }).success).toBe(false)
  const saved = SaveFileSchema.parse(JSON.parse(JSON.stringify(file))).state
  expect(stateProblems(content, saved)).toEqual([])
  return saved
}

function deliver(state: GameState, id: string, speaker: string, words: string, audience: string[]) {
  const scene = state.scene!
  const beat = speaker === 'narration' ? { kind: 'narration', text: words } : { kind: 'dialogue', speaker, text: words }
  const turn = TurnSchema.parse({ id, player: 'I wait.', beats: [beat] })
  return retainPassage(
    { ...state, scene: { ...scene, turns: [...scene.turns, turn] } },
    {
      id,
      beat: 0,
      entry: 'hours',
      version: 1,
      provisional: false,
      audience,
      receipts: audience.map((person) => ({
        person,
        source: speaker,
        basis: speaker === 'narration' ? 'firsthand' : 'report',
        degree: 'said',
        meaning: words
      }))
    }
  )
}
const account = (s: GameState, id: string) => personalKnowledge(pack, s, id)[0]?.account
function writer(s: GameState, who: string) {
  const g = gatherScene(pack, s, 'When does the bridge close?')
  // Deliberately request both versions, even for a bystander. Only a permitted one can survive.
  const raw = RawScenePlanSchema.parse({
    focus: [who],
    moments: [{ who, lands: '', wants: 'to answer' }],
    draws_on: [{ who, facts: ['knowledge.hours.1', 'knowledge.hours.2'] }]
  })
  const { plan } = validateScenePlan(pack, s, raw, g, 'When does the bridge close?')
  const prompt = buildSceneWriterPrompt(pack, s, sceneView(plan), 'When does the bridge close?')
  // At 02:00 everyone gets the public clock relative to midnight. Check for a leak everywhere else.
  const clock = '# Now\n' + nowText(pack, s)
  expect(prompt.user).toContain(clock)
  return JSON.stringify({ ...prompt, user: prompt.user.replace(clock, '') })
}

describe('knowledge across a scene boundary', () => {
  it('keeps the reporter of an independently known fact local to the listener and version', () => {
    const s = open(['mara', 'tobin'], 'reported')
    s.knowledge.accounts.push({
      person: 'mara', entry: 'hours', version: 1, degree: 'said', basis: 'report', source: 'odo', meaning: midnight
    })
    const saved = reload(s)
    const note = 'Mara Quill heard this from Odo'
    expect(account(saved, 'mara')?.basis).toBe('firsthand')
    expect(buildSceneDirectorPrompt(pack, saved, 'When does the bridge close?').user).toContain(note)
    expect(writer(saved, 'mara')).toContain(note)
    expect(writer(saved, 'tobin')).not.toContain(note)
    const report = saved.knowledge.accounts[0]!
    report.degree = 'part'
    report.meaning = 'closed from midnight'
    const part = 'Mara Quill heard only this part from Odo: closed from midnight'
    const partial = reload(saved)
    expect(writer(partial, 'mara')).toContain(part)
    expect(writer(partial, 'tobin')).not.toContain(part)
    expect(buildSceneDirectorPrompt(pack, partial, 'When does the bridge close?').user).toContain(part)
    report.degree = 'mention'
    expect(writer(saved, 'mara')).not.toContain('from Odo')
    report.degree = 'said'
    report.meaning = advice
    expect(writer(saved, 'mara')).not.toContain(note)
    report.meaning = midnight
    report.version = 2
    expect(writer(saved, 'mara')).not.toContain(note)
  })

  it('keeps private advice private, resolves by the current schedule and remembers an absent adviser’s account', () => {
    let s = open(['mara', 'tobin'], 'first')
    expect(writer(s, 'mara')).toContain(midnight.slice(0, -1))
    s = reload(deliver(s, 'whisper', 'mara', midnight, ['player']))
    expect(s.knowledge.accounts).toEqual([])
    expect(account(s, 'player')).toMatchObject({ meaning: midnight, source: 'mara', basis: 'report' })
    expect(account(s, 'tobin')).toBeUndefined()
    expect(transcript(pack, s, 'mara')).toContain(midnight)
    expect(JSON.stringify(buildMemoryPrompt(pack, s, 'tobin'))).not.toContain('midnight')
    expect(JSON.stringify(buildRelationshipPrompt(pack, s, 'tobin'))).not.toContain('midnight')
    expect(writer(s, 'tobin')).not.toContain('midnight')
    s = joinScene(pack, s, 'odo')
    expect(account(s, 'odo')).toBeUndefined()
    expect(writer(s, 'odo')).not.toContain('midnight')
    expect(JSON.stringify(buildRelationshipPrompt(pack, s, 'odo'))).not.toContain('midnight')
    expect(JSON.stringify(buildMemoryPrompt(pack, s, 'odo'))).not.toContain('midnight')
    s = deliver(s, 'advice', 'odo', advice, ['player', 'tobin', 'mara'])
    expect(transcript(pack, s, 'tobin')).toContain(advice)
    expect(transcript(pack, s, 'odo')).not.toContain('midnight')
    expect(worldAnswers(pack, s)).toEqual([midnight])
    expect(buildSceneDirectorPrompt(pack, s, 'I cross the bridge.').user).toContain(
      'never grant a speaker knowledge from it)\n- [fact.hours] ' + midnight
    )
    const closed = auditScene(pack, s, [
      { kind: 'learn', evidence: 'whisper', person: 'player' },
      { kind: 'learn', evidence: 'whisper', person: 'tobin' },
      { kind: 'learn', evidence: 'advice', person: 'player' },
      { kind: 'revise', evidence: 'advice', value: { ...hours, version: 2, text: advice, origin: 'advice' } }
    ])
    expect(closed.refused).toEqual(['whisper', 'advice', 'advice'])
    expect(closed.state.knowledge.changes).toEqual([])
    expect(auditScene(pack, closed.state, []).state.knowledge).toBe(closed.state.knowledge)
    s = reload(applySummaries(pack, closed.state, []).state)
    expect(account(s, 'player')).toMatchObject({ meaning: midnight, basis: 'report' })
    expect(account(s, 'tobin')).toBeUndefined()
    expect(account(s, 'odo')).toBeUndefined()
    s = deliver(open(['tobin'], 'posted', s), 'sign', 'narration', changed, ['player', 'tobin'])
    const revision = {
      ...hours,
      version: 2,
      text: changed,
      short: 'Three to six',
      window: { from: '03:00', to: '06:00' },
      origin: 'sign',
      audience: { ...hours.audience, people: ['player', 'tobin'] }
    }
    const update = auditScene(pack, s, [{ kind: 'revise', evidence: 'sign', value: revision }])
    expect(update.refused).toEqual([])
    const saved = reload(applySummaries(pack, update.state, []).state)
    const away = open(['mara'], 'away', saved)
    const witness = open(['tobin'], 'present', saved)
    expect(worldAnswers(pack, away)).toEqual([])
    expect(worldAnswers(pack, { ...away, time: 180 })).toEqual([changed])
    expect(writer(away, 'mara')).toContain('midnight')
    expect(writer(away, 'mara')).not.toContain('three to six')
    expect(writer(witness, 'tobin')).toContain('three to six')
    expect(writer(witness, 'tobin')).not.toContain('midnight')
    expect(account(saved, 'player')?.version).toBe(2)
    expect(account(saved, 'odo')).toBeUndefined()
    const corrected = deliver(open(['mara', 'tobin'], 'correction', saved), 'new-time', 'tobin', changed, ['mara'])
    corrected.scene!.evidence.passages[0].version = 2
    const learned = auditScene(pack, corrected, [{ kind: 'learn', evidence: 'new-time', person: 'mara' }])
    expect(learned.refused).toEqual([])
    const again = reload(applySummaries(pack, learned.state, []).state)
    expect(account(again, 'mara')).toMatchObject({ meaning: changed, version: 2, source: 'tobin', basis: 'report' })
    expect(again.knowledge.accounts.filter((a) => a.person === 'mara')).toHaveLength(1)
    expect(pack.knowledge![0].text).toEqual(midnight)
  })
  it('does not teach a quoted rule when the speaker denies it', () => {
    const s = deliver(open(['mara'], 'denial'), 'denied', 'mara', 'It is false that: ' + midnight, ['player'])
    s.scene!.evidence.passages[0].receipts[0].meaning = midnight
    expect(account(s, 'player')).toBeUndefined()
    expect(auditScene(pack, s, [{ kind: 'learn', person: 'player', evidence: 'denied' }]).refused).toEqual(['denied'])
  })
  it('rejects revoked, provisional and absent evidence', () => {
    const s = deliver(open(['mara'], 'cut'), 'line', 'mara', midnight, ['player'])
    expect(() => deliver(s, 'late', 'mara', midnight, ['odo'])).toThrow()
    const learn = { kind: 'learn', evidence: 'line', person: 'player' } as const
    s.scene!.evidence.passages[0].provisional = true
    expect(auditScene(pack, s, [learn]).refused).toEqual(['line'])
    s.scene!.evidence.passages[0].provisional = false
    s.scene!.turns[0].beats = []
    expect(auditScene(pack, s, [learn]).refused).toEqual(['line'])
    expect(account(s, 'player')).toBeUndefined()
  })
  it('keeps attributed hearsay when a private settlement disproves the report', () => {
    const rumor = EntrySchema.parse({ ...hours, kind: 'rumor', origin: 'traveler', text: advice, short: 'Always open', window: undefined })
    const content = { ...pack, knowledge: [rumor] }
    let s = open(['tobin'], 'test')
    expect(worldAnswers(content, s)).toEqual([])
    s = deliver(s, 'notice', 'narration', midnight, ['tobin'])
    s.scene!.evidence.settlements.push({
      entry: 'hours',
      version: 1,
      scope: place,
      evidence: 'notice',
      result: 'disproved',
      reason: 'posted schedule'
    })
    s = reload(s, content)
    expect(worldAnswers(content, s)).toEqual([midnight])
    expect(personalKnowledge(content, s, 'mara')[0].account).toMatchObject({ meaning: advice, basis: 'report' })
    const settled = auditScene(content, s, [
      {
        kind: 'settle',
        scope: place,
        evidence: 'notice',
        value: {
          ...hours,
          origin: 'notice',
          version: 2,
          audience: { ...hours.audience, people: ['tobin'] }
        }
      }
    ])
    expect(settled.refused).toEqual([])
    const file = SaveFileSchema.parse(
      JSON.parse(
        JSON.stringify({
          version: SAVE_VERSION,
          pack: pack.manifest,
          savedAt: 'today',
          state: applySummaries(content, settled.state, []).state
        })
      )
    )
    expect(stateProblems(content, file.state)).toEqual([])
    expect(file.state.knowledge.changes[0].settlement?.result).toBe('disproved')
    expect(personalKnowledge(content, file.state, 'mara')[0].say).toBe('traveler reported: ' + advice)
    expect(personalKnowledge(content, file.state, 'tobin')[0].say).toBe(midnight)
    expect(personalKnowledge(content, file.state, 'player')).toEqual([])
  })
  it('admits a new observed fact once, preserving authored content and partial learning', () => {
    const fresh = { ...pack, knowledge: [] }
    const s = deliver(open(['mara'], 'new'), 'record', 'narration', midnight, ['player'])
    const result = auditScene(fresh, s, [
      { kind: 'add', evidence: 'record', value: { ...hours, origin: 'record', audience: { ...hours.audience, people: ['player'] } } }
    ])
    expect(result.refused).toEqual([])
    expect(worldAnswers(fresh, result.state)).toEqual([midnight])
    expect(personalKnowledge(fresh, result.state, 'mara')).toEqual([])
    const next = deliver(open(['mara', 'tobin'], 'partial'), 'fragment', 'mara', 'The bridge is closed', ['tobin'])
    next.scene!.evidence.passages[0].receipts[0].degree = 'part'
    const learned = auditScene(pack, next, [{ kind: 'learn', person: 'tobin', evidence: 'fragment' }])
    expect(learned.refused).toEqual([])
    expect(account(learned.state, 'tobin')).toMatchObject({ degree: 'part', meaning: 'The bridge is closed' })
    expect(writer(learned.state, 'tobin')).not.toContain('midnight')
  })
  it('keeps individual training after selector loss and separates temporary access, haunts and keeping', () => {
    const reader: Reader = { ...knowerOf(pack.characters[0]), haunts: [], occupation: 'pilot' }
    const e = EntrySchema.parse({ ...hours, audience: { groups: ['occupation pilot'], regulars: [place], present: [place] } })
    const save = emptyKnowledge()
    const get = () => accountFor(pack.setting, reader, e, save)
    expect(disclosure(get())).toBe(midnight)
    delete reader.occupation
    expect(get()).toBeUndefined()
    reader.here = place
    expect(get()).toBeDefined()
    delete reader.here
    expect(get()).toBeUndefined()
    reader.haunts = [place]
    expect(get()).toBeDefined()
    reader.haunts = []
    save.accounts.push({ entry: e.id, version: 1, person: reader.id, basis: 'training', degree: 'said', meaning: e.text, source: 'course' })
    expect(disclosure(get())).toBe(midnight)
    expect(disclosure(get(), [{ entry: e.id }])).toBeUndefined()
    expect(() => pool([e, e], save)).toThrow()
    expect(audit([e], save, 'empty', emptyNotes(), []).save.changes).toEqual([])
  })
})
