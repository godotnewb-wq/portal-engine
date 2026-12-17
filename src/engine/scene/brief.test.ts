import { describe, expect, it } from 'vitest'
import type { Pack } from '@engine/pack'
import type { GameState, Turn } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { contentWords, movedOn, selectDetails, topicWords } from './brief'
import { scenePlan } from '@tests/scenePlan'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { buildSceneWriterPrompt } from './sceneWriter'
import { speakerTies } from './writerParts'
import { type TurnPlan } from './planShape'
import { buildBriefs } from './sheets'
import { turnPlan } from '@tests/scenePlan'

// Director briefs (director writer §7, milestone 4a task 7): what every character present carries always, and what
// optional detail is chosen, by rule, for this turn.

const withBriefs = (over: Partial<Pack['ruleset']['briefs']>): Pack => ({
  ...fixture,
  ruleset: { ...fixture.ruleset, briefs: { ...fixture.ruleset.briefs, ...over } }
})
const turn = (over: Partial<Turn> = {}): Turn => ({
  id: 't1',
  player: 'Evening.',
  beats: [],
  checks: [],
  speakers: [],
  ...over
})
const withTurns = (state: GameState, ...turns: Turn[]): GameState => ({ ...state, scene: { ...state.scene!, turns } })
const ids = (state: GameState, input: string, content: Pack = fixture) => selectDetails(content, state, input).details.map((d) => d.id)

describe('the always-on brief', () => {
  it('names who they are, a cue, their nature and what they care about, and keeps optional detail out', () => {
    const { sheets } = buildBriefs(fixture, yardScene(), 'Evening.')
    const mara = sheets.mara!
    expect(mara).toContain('Who: ')
    expect(mara).toContain('Cue: ')
    expect(mara).toMatch(/Nature: .+/)
    expect(mara).toMatch(/Cares about: a ledger that balances/)
    // Aims were removed in Milestone 6.5 task 3.
    expect(mara).not.toContain('Wants now')
    // Nothing touches the yard, the guild or Tobin: no knowledge, goals or contradictions this turn.
    expect(mara).not.toContain('[knowledge.after-hours.1]')
    expect(mara).not.toContain("Become the Guild's chief clerk")
    expect(mara).not.toContain('Relevant now')
  })

  it('still shows every held secret, as a cue or in full', () => {
    const { sheets } = buildBriefs(fixture, yardScene(), 'Evening.')
    expect(sheets.mara).toMatch(/Secret \[mara\.two-books\]/)
    expect(sheets.tobin).toMatch(/Secret \[tobin\.after-closing\]/)
  })

  it('shows tags and meter bands toward the others here, and what the player is to them', () => {
    const { sheets } = buildBriefs(fixture, yardScene(), 'Evening.')
    expect(sheets.mara).toMatch(/Toward others here: Tobin: rival · /)
    expect(sheets.tobin).toMatch(/Toward the player: .* · employer: took him on for the night shift last month/)
  })

  it('gives a Major Character the close-ties line for people not here, leaving out private tags; never a Recurring one', () => {
    const alone = (state: GameState): GameState => ({ ...state, scene: { ...state.scene!, cast: ['mara'] } })
    expect(buildBriefs(fixture, alone(yardScene()), 'Evening.').sheets.mara).toContain('Close ties, not here: rival: Tobin')
    const hidden = yardScene()
    hidden.relations = hidden.relations.map((r) => ({ ...r, tags: r.tags.map((t) => ({ ...t, private: true })) }))
    expect(buildBriefs(fixture, alone(hidden), 'Evening.').sheets.mara).not.toContain('Close ties')
    expect(buildBriefs(fixture, yardScene(), 'Evening.').sheets.tobin).not.toContain('Close ties')
  })

  it('shows the director a private tag between people here, marked as private', () => {
    const hidden = yardScene()
    hidden.relations = hidden.relations.map((r) => ({ ...r, tags: r.tags.map((t) => ({ ...t, private: true })) }))
    expect(buildBriefs(fixture, hidden, 'Evening.').sheets.mara).toMatch(/Tobin: rival \(private\) · /)
  })

  it('records each character’s always-on cost in the trace', () => {
    const { trace } = buildBriefs(fixture, yardScene(), 'Evening.')
    expect(Object.keys(trace.recurring).sort()).toEqual(['mara', 'tobin'])
    expect(trace.recurring.mara).toBeGreaterThan(0)
  })
})

describe('choosing optional detail', () => {
  it('a name brings in what the person spoken to knows about them, not what everyone here does (task 7)', () => {
    const asked = selectDetails(fixture, yardScene(), 'Mara, where was Tobin last night?').details
    expect(asked.find((d) => d.id === 'knowledge.after-hours.1')).toMatchObject({
      owner: 'mara',
      rank: 'answer',
      trigger: expect.stringContaining('named: Tobin')
    })
    const toTobin = selectDetails(fixture, yardScene(), 'Tobin, where were you last night?').details
    expect(toTobin.find((d) => d.id === 'knowledge.after-hours.1')).toBeUndefined()
  })

  it('the player’s own words qualify a detail; a direct question outranks a passing mention', () => {
    const chosen = selectDetails(fixture, yardScene(), 'Who was in the yard after closing?').details
    expect(chosen[0]).toMatchObject({ id: 'knowledge.after-hours.1', rank: 'answer' })
  })

  it('brings in a history note when the pair both spoke last turn', () => {
    const state = withTurns(yardScene(), turn({ speakers: ['mara', 'tobin'] }))
    expect(selectDetails(fixture, state, 'Go on.').details.find((d) => d.id === 'note.mara.tobin')).toMatchObject({ rank: 'choice' })
  })

  it('a motive comes in when its holder is addressed', () => {
    expect(ids(yardScene(), 'Mara, a word.')).toContain('mara.motive1')
    expect(ids(yardScene(), 'A word, anyone.')).not.toContain('mara.motive1')
  })

  it('fits the shared budget, ranking first, and records what it cut', () => {
    const tight = withBriefs({ detailTokens: 16 })
    const { details, trace } = selectDetails(tight, yardScene(), 'Tobin, were you in the yard after closing?')
    expect(trace.used).toBeLessThanOrEqual(16)
    expect(details.map((d) => d.id)).toEqual(['knowledge.after-hours.1'])
    expect(trace.cut.map((c) => c.why)).toContain('budget')
    expect(trace.budget).toBe(16)
  })

  it('caps ties to people who aren’t here', () => {
    const alone: GameState = { ...yardScene(), scene: { ...yardScene().scene!, cast: ['mara'] } }
    expect(ids(alone, 'Is Tobin about?')).toContain('tie.mara.tobin')
    const capped = selectDetails(withBriefs({ absentPerCharacter: 0 }), alone, 'Is Tobin about?')
    expect(capped.details.map((d) => d.id)).not.toContain('tie.mara.tobin')
    expect(capped.trace.cut).toContainEqual(expect.objectContaining({ id: 'tie.mara.tobin', why: 'absent cap' }))
  })

  it('a tag word counts only when it belongs to someone: "your rival", not "a rival"', () => {
    const alone: GameState = { ...yardScene(), scene: { ...yardScene().scene!, cast: ['mara'] } }
    expect(
      selectDetails(fixture, alone, 'How is your rival these days?').details.find((d) => d.id === 'tie.mara.tobin')?.trigger
    ).toContain('said: rival')
    expect(ids(alone, 'Everyone needs a rival.')).not.toContain('tie.mara.tobin')
  })

  it('caps ties to people who aren’t here across the whole scene, too', () => {
    const alone: GameState = { ...yardScene(), scene: { ...yardScene().scene!, cast: ['mara'] } }
    const capped = selectDetails(withBriefs({ absentPerScene: 0 }), alone, 'Is Tobin about?')
    expect(capped.trace.cut).toContainEqual(expect.objectContaining({ id: 'tie.mara.tobin', why: 'absent cap' }))
  })

  it('brings in someone not here when the place is one of their haunts, as texture', () => {
    // Tobin, alone in the yard, with a tie to Mara, whose card puts her at the yard's tally desk.
    const state = yardScene()
    const alone: GameState = {
      ...state,
      relations: [
        ...state.relations,
        { from: 'tobin', to: 'mara', tags: [{ tag: 'foe' }], note: 'she counts his tallies twice', meters: { warmth: 0, bond: 0 } }
      ],
      scene: { ...state.scene!, cast: ['tobin'] }
    }
    expect(selectDetails(fixture, alone, 'Evening.').details.find((d) => d.id === 'tie.tobin.mara')).toMatchObject({
      rank: 'texture',
      trigger: 'a haunt of theirs'
    })
  })

  it('brings in someone not here who was named last turn', () => {
    const alone: GameState = withTurns(
      { ...yardScene(), scene: { ...yardScene().scene!, cast: ['mara'] } },
      turn({ player: 'Seen Tobin?', speakers: ['mara'] })
    )
    expect(selectDetails(fixture, alone, 'Go on.').details.find((d) => d.id === 'tie.mara.tobin')).toMatchObject({
      rank: 'choice',
      trigger: 'named last turn: Tobin'
    })
  })

  it('needs no model call and gives the same answer twice', () => {
    expect(ids(yardScene(), 'Tobin, where were you?')).toEqual(ids(yardScene(), 'Tobin, where were you?'))
  })
})

describe('fewer stray matches (task 7)', () => {
  const lastTurn = (player: string, line: string) =>
    turn({ player, beats: [{ kind: 'dialogue', speaker: 'mara', text: line }], speakers: ['mara'] })

  it('a gesture or the body carries no topic, and when the player quotes speech only the speech counts', () => {
    expect(topicWords('I raise an eyebrow and look at the gate.')).toEqual(new Set(['gate']))
    expect(topicWords('I lean on the counter. "Who was in the yard?"')).toEqual(new Set(['yard']))
  })

  it('once the player moves on, the last turn’s words bring nothing in; following up keeps them', () => {
    const state = withTurns(yardScene(), lastTurn('Anything odd tonight?', 'Someone was in the yard after closing.'))
    expect(movedOn(fixture, state, 'Mara, what do the crates cost?')).toBe(true)
    expect(
      selectDetails(fixture, state, 'Mara, what do the crates cost?').details.filter((d) => d.trigger.startsWith('last turn'))
    ).toEqual([])
    expect(movedOn(fixture, state, 'Go on.')).toBe(false)
    expect(movedOn(fixture, state, 'Who was in the yard?')).toBe(false)
    expect(movedOn(fixture, state, 'Mara, do you buy that?')).toBe(false)
  })

  it('a long-term goal comes in on what the player asks, never on a name it shares (task 2, question 1)', () => {
    const goals: Pack = {
      ...fixture,
      characters: fixture.characters.map((c) =>
        c.id === 'mara' ? { ...c, agenda: { ...c.agenda, longTerm: ['Get Tobin thrown out of the guild'] } } : c
      )
    }
    const goal = (input: string) => selectDetails(goals, yardScene(), input).details.find((d) => d.id === 'mara.goal1')
    expect(goal('Mara, which gate did Tobin use?')).toBeUndefined()
    expect(goal('Mara, will you help me get Tobin thrown out of the guild?')).toMatchObject({ rank: 'answer' })
  })
})

describe('the director prompt', () => {
  it('carries the briefs it was given', () => {
    const state = yardScene()
    const briefs = buildBriefs(fixture, state, 'Mara, where was Tobin?')
    const prompt = buildSceneDirectorPrompt(fixture, state, 'Mara, where was Tobin?', undefined, briefs)
    expect(prompt.system).toContain(briefs.sheets.mara!)
    expect(prompt.system).toContain('[knowledge.after-hours.1]')
  })

  it('a fact in one person’s brief can’t be drawn on by another', () => {
    const raw = {
      player_action: { doing: 'asks', uncertain: false },
      focus: ['tobin'],
      moments: [{ who: 'tobin', lands: 'a question', wants: 'to answer' }],
      draws_on: [{ who: 'tobin', facts: ['knowledge.after-hours.1'] }]
    }
    expect(scenePlan(fixture, yardScene(), 'Evening.', raw).corrections).toContain(
      'tobin can\'t draw on "knowledge.after-hours.1": not in their pool'
    )
  })
})

describe('the writer prompt', () => {
  /** These people in focus, each wanting the same; `keeps`: Mara keeping her ledger live. */
  const plan = (speakers: string[], keeps = false): TurnPlan =>
    scenePlan(fixture, yardScene(), keeps ? 'Is there a second ledger?' : 'Well?', {
      player_action: { doing: 'waits', uncertain: false },
      focus: speakers,
      moments: speakers.map((who) => ({ who, lands: 'a long silence', wants: 'to give the player a way out without saying so' })),
      ...(keeps && {
        pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'deflect' }]
      })
    }).plan

  it('gets the moment, the speakers’ portrayal and their ties in words', () => {
    const prompt = buildSceneWriterPrompt(fixture, yardScene(), plan(['mara', 'tobin']), 'Well?')
    expect(prompt.user).toContain('give the player a way out without saying so')
    expect(prompt.system).toContain(fixture.characters.find((c) => c.id === 'mara')!.portrait)
    expect(prompt.user).toContain('- Mara → Tobin: rival; has known him since the guild took him on')
    expect(prompt.user).toContain('- Tobin → you: employer; took him on for the night shift last month')
  })

  it('gives a silent bystander’s tie without the history note', () => {
    const one = turnPlan({ speakers: [{ id: 'mara', intent: '' }] })
    expect(speakerTies(fixture, yardScene(), one)).toEqual(['- Mara → Tobin: rival'])
  })

  it('never gets layer labels, meter bands, the director’s cue lines or a private tag', () => {
    const state = yardScene()
    const hidden: GameState = {
      ...state,
      relations: state.relations.map((r) => ({ ...r, tags: r.tags.map((t) => ({ ...t, private: true })) }))
    }
    const prompt = buildSceneWriterPrompt(fixture, hidden, plan(['mara', 'tobin']), 'Well?')
    const text = `${prompt.system}\n${prompt.user}`
    for (const label of ['Nature:', 'Cares about:', 'Cue:', 'Close ties', 'Relevant now', '(private)', 'rival'])
      expect(text).not.toContain(label)
    for (const m of fixture.ruleset.meters.list) expect(text).not.toContain(`${m.id}:`)
  })

  it('gets a secret only when someone in focus keeps it, and deflecting, only what it is about', () => {
    const text = (p: TurnPlan, input: string) => buildSceneWriterPrompt(fixture, yardScene(), p, input).user
    const secret = 'she keeps the second ledger'
    expect(text(plan(['mara']), 'Well?')).not.toContain('keeping something')
    // Milestone 6.5 revision, phase 2 (user, 2026-12-11): a deflected linked secret reaches the writer as its title.
    const kept = text(plan(['mara'], true), 'Is there a second ledger?')
    expect(kept).toContain('Underneath, Mara is keeping something about clerical duties, and knows what it is.')
    expect(kept).not.toContain(secret)
  })
})

describe('content words', () => {
  it('leaves out short and stop words and names, and roughly stems', () => {
    expect([...contentWords('Tobin was waiting in the yards after closing', new Set(['tobin']))].sort()).toEqual(['clos', 'wait', 'yard'])
    // Three-letter words count (2026-11-25 bench: "what's the job?" matched nothing, and the writer made a job up).
    expect([...contentWords("What's the job, and who's paying the fee?")].sort()).toEqual(['fee', 'job', 'paying'])
  })
})

describe('two characters at the same stages', () => {
  // npc design §13: two characters with the same layers must stay distinguishable. The stages are only a line of the
  // director's brief; the cue, what they care about in their own words and their voice are the card's own.
  const twin = { ...fixture.characters.find((c) => c.id === 'tobin')!, layers: fixture.characters.find((c) => c.id === 'mara')!.layers }
  const pack: Pack = { ...fixture, characters: fixture.characters.map((c) => (c.id === 'tobin' ? twin : c)) }

  it('get the same nature line and different briefs otherwise', () => {
    const { sheets } = buildBriefs(pack, yardScene(), 'Evening.')
    const line = (id: string, label: string) => sheets[id]!.split('\n').find((l) => l.startsWith(label))
    expect(line('mara', 'Nature:')).toBe(line('tobin', 'Nature:'))
    for (const label of ['Who:', 'Cue:', 'Lying tell:']) expect(line('mara', label)).not.toBe(line('tobin', label))
  })

  it('reach the writer through their own portraits and voices, never the stages', () => {
    const plan = scenePlan(pack, yardScene(), 'Well?', {
      focus: ['mara', 'tobin'],
      moments: [
        { who: 'mara', lands: 'x', wants: 'to answer' },
        { who: 'tobin', lands: 'x', wants: 'to answer' }
      ]
    }).plan
    const system = buildSceneWriterPrompt(pack, yardScene(), plan, 'Well?').system
    const mara = fixture.characters.find((c) => c.id === 'mara')!
    expect(system).toContain(mara.portrait)
    expect(system).toContain(twin.portrait)
    expect(system).toContain(`Vocabulary: ${mara.voice.vocabulary}`)
    expect(system).toContain(`Vocabulary: ${twin.voice.vocabulary}`)
    for (const stage of Object.values(mara.layers?.axes ?? {})) expect(system).not.toMatch(new RegExp(`\\b${stage}\\b`))
  })
})

// Milestone 6.5 revision, phase 4 (scored run 2026-12-12): reading a reference back to a secret, the director kept a
// fixer's secret about her client live for "is three hundred worth it to you?" and "anything else we should know?".
describe('the director’s reading of a reference back to a secret', () => {
  it('leaves out a question about the pay, the job or what to do next', () => {
    const p = buildSceneDirectorPrompt(fixture, yardScene(), 'Evening.')
    expect(p.system).toContain('not "How heavy is it?", and not a question about the pay, the job or what to do next)')
  })
})
