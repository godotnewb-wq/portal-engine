import { describe, expect, it } from 'vitest'
import {
  buildRewritePrompt,
  buildSceneWriterPrompt,
  checkReply,
  finishedPart,
  parseReply,
  presentCast,
  resolvePlan,
  salvage,
  sceneSpeakers,
  settlePlan
} from '@engine/scene'
import { scenePlan } from '../scenePlan'
import { barScene, content } from './support'

const state = barScene(5)
const speakers = sceneSpeakers(content, state)
const INPUT = 'So, Oria, who is the client, really?'

const { plan } = scenePlan(content, state, INPUT, {
  player_action: { doing: 'asks Oria who the client is', uncertain: false },
  checks: [{ id: 'vex_empathy', who: 'vex', skill: 'empathy', target: 'oria-senn', stakes: 'Vex notices Oria is lying' }],
  focus: ['oria-senn', 'vex'],
  moments: [
    { who: 'oria-senn', lands: 'the one question she came to dodge', wants: 'to keep the client hidden' },
    { who: 'vex', lands: 'an answer too smooth', wants: 'to call out the lie if she catches it' }
  ],
  pressures: [{ who: 'oria-senn', kind: 'secret', secret: 'oria-senn.client-is-grid-corporation', touched: 'client', approach: 'lie' }],
  walk_ons: [{ id: 'card-player', line: 'slaps down a losing hand and swears' }],
  stakes: 'whether the crew takes the job on her word',
  avoid: ['darling, darling']
})
const scene = { alsoSpeaking: presentCast(state.scene!) }

/** The worked example's turn, as the writer should return it. */
const GOOD = `NARRATION: Water ticks from the cooled pipe onto the table edge, inches from your hand. Oria doesn't move her glass.
Oria: "A private collector, darling. Discreet, generous, and entirely uninterested in being named."
NARRATION: At the next table someone slaps down a losing hand. Brask flinches and turns his glass in a slow circle, ears flat.
Vex: "'Darling.' She only says that when she's lying."
[Vex: EXPRESSION smirk]
[Oria: EXPRESSION polite]
[Brask: COMFORT 2 too loud, doesn't like her]`

describe('parseReply', () => {
  it('reads beats and hidden tags, resolving first names to ids', () => {
    const parsed = parseReply(GOOD, speakers)
    expect(parsed.beats.map((b) => (b.kind === 'dialogue' ? b.speaker : 'narration'))).toEqual([
      'narration',
      'oria-senn',
      'narration',
      'vex'
    ])
    expect(parsed.beats[1]).toEqual({
      kind: 'dialogue',
      speaker: 'oria-senn',
      text: 'A private collector, darling. Discreet, generous, and entirely uninterested in being named.'
    })
    expect(parsed.tags.expressions).toEqual({ vex: 'smirk', 'oria-senn': 'polite' })
    expect(parsed.tags.comfort).toEqual({ brask: { level: 2, reason: "too loud, doesn't like her" } })
    expect(parsed.droppedTags).toEqual([])
  })

  it('reads bold names, unlabelled narration, a colon in narration, walk-ons, departures and the scene end', () => {
    const parsed = parseReply(
      '**Vex:** Let\'s go.\nThe card game collapses into shouting.\nOne rule down here: nobody asks.\nHollis: "Two cinders."\n[LEAVES: Brask]\n[END SCENE]\n[Ghost: MOOD sad]',
      speakers
    )
    expect(parsed.beats).toEqual([
      { kind: 'dialogue', speaker: 'vex', text: "Let's go." },
      { kind: 'narration', text: 'The card game collapses into shouting.' },
      { kind: 'narration', text: 'One rule down here: nobody asks.' },
      { kind: 'dialogue', speaker: 'card-player', text: 'Two cinders.' }
    ])
    expect(parsed.tags.leaves).toEqual(['brask'])
    expect(parsed.tags.ended).toBe(true)
    expect(parsed.droppedTags).toEqual(['[Ghost: MOOD sad]'])
  })

  // Lines from round 0 (session 2026-11-06_1718_808f) that mixed speech and action in one beat.
  it('splits a line that mixes speech and action into beats, in order, naming whoever acts', () => {
    const parsed = parseReply(
      [
        'Hollis: Wipes the table with her sleeve, erasing nothing. "Surveyors on the lower stairs again. Drink up before the grid does."',
        'Vex: "Say who\'s paying." She turns her cup a quarter turn. "Not what. Who."',
        'Oria: "Because you\'re discreet," she says, "and the work wants doing before dawn."',
        'Hollis: She sets three cards down before anyone asks.',
        'Vex: *scrambles up the wall*'
      ].join('\n'),
      speakers
    )
    expect(parsed.beats).toEqual([
      { kind: 'narration', text: 'Hollis wipes the table with her sleeve, erasing nothing.' },
      { kind: 'dialogue', speaker: 'card-player', text: 'Surveyors on the lower stairs again. Drink up before the grid does.' },
      { kind: 'dialogue', speaker: 'vex', text: "Say who's paying." },
      { kind: 'narration', text: 'Vex turns her cup a quarter turn.' },
      { kind: 'dialogue', speaker: 'vex', text: 'Not what. Who.' },
      { kind: 'dialogue', speaker: 'oria-senn', text: "Because you're discreet, and the work wants doing before dawn." },
      { kind: 'narration', text: 'Hollis sets three cards down before anyone asks.' },
      { kind: 'narration', text: 'Vex scrambles up the wall' }
    ])
    expect(parsed.lines).toEqual([1, 1, 2, 2, 2, 3, 4, 5])
    expect(parsed.reshaped).toEqual([1, 2, 4, 5])
  })

  it('leaves speech alone, quoted or not', () => {
    const parsed = parseReply(
      'Vex: "\'Darling.\' She only says that when she\'s lying."\nVex: Let\'s go.\nOria: "Thanks, darling."',
      speakers
    )
    expect(parsed.beats.every((b) => b.kind === 'dialogue')).toBe(true)
    expect(parsed.reshaped).toEqual([])
  })

  it('marks a name-like label nobody here answers to', () => {
    expect(parseReply('Marla: "Evening."', speakers).unknownSpeakers).toEqual(['Marla'])
  })

  it('only counts finished lines while streaming', () => {
    expect(finishedPart('NARRATION: one\nVex: two')).toBe('NARRATION: one')
    expect(finishedPart('NARRATION: one')).toBe('')
  })
})

describe('checkReply', () => {
  const kinds = (reply: string, input = INPUT) =>
    checkReply(parseReply(reply, speakers), plan, speakers, input, [], scene).map((p) => p.kind)

  it('passes the worked example', () => {
    expect(kinds(GOOD)).toEqual([])
  })

  it('lets anyone here speak, and catches a walk-on not brought in and someone who isn’t here', () => {
    expect(kinds(`${GOOD}\nBrask: "Can we go?"`)).toEqual([])
    expect(
      checkReply(parseReply(`${GOOD}\nHollis: "On the slate."`, speakers), { ...plan, walk_ons: [] }, speakers, INPUT, [], scene).map(
        (p) => p.kind
      )
    ).toEqual(['unplanned-speaker'])
    expect(kinds(`${GOOD}\nDunmar: "Last call."`)).toEqual(['unknown-speaker'])
    expect(kinds(`${GOOD}\nMarla: "Evening."`)).toEqual(['unknown-speaker'])
  })

  it('lets a planned walk-on speak', () => {
    expect(kinds(`${GOOD}\nHollis: "On the slate."`)).toEqual([])
  })

  it('catches speaking or acting for the player, unless the player said they did it', () => {
    expect(kinds(`${GOOD}\nRook: "Fine, I'll take it."`)).toEqual(['player-voice'])
    expect(kinds(`${GOOD}\nNARRATION: You tell her, "Fine, I'll take it."`)).toEqual(['player-voice'])
    expect(kinds(`${GOOD}\nNARRATION: You nod slowly and reach for the case.`)).toEqual(['player-action'])
    expect(kinds(`${GOOD}\nNARRATION: You nod slowly and reach for the case.`, 'I nod. "Who is it?"')).toEqual([])
    // A character telling the player what they do is just talk.
    expect(kinds(`${GOOD.replace("when she's lying", "when she's lying. You laugh, but I mean it")}`)).toEqual([])
  })

  // Session 2026-11-07_0039_e46a, t2b5 (flagged bad: "Action and Dialogue in the same beat").
  it('catches spoken words in narration, but not a single word being pointed at', () => {
    expect(
      kinds(
        `${GOOD}\nNARRATION: Brask doesn't look up from the pipe. "Flooded station means the whole lower stair's live with raw Aether."`
      )
    ).toEqual(['speech-in-narration'])
    expect(kinds(`${GOOD}\nNARRATION: At the word "surveyors", Brask turns his cup.`)).toEqual([])
  })

  it('catches overused phrases, the director’s avoid list, long beats and a scene that runs long', () => {
    expect(kinds(GOOD.replace('Water ticks', 'The air is thick. Water ticks'))).toEqual(['overused-phrase'])
    expect(kinds(GOOD.replace('A private collector, darling.', 'A private collector, darling, darling.'))).toEqual(['overused-phrase'])
    expect(kinds(`NARRATION: ${'word '.repeat(70)}`)).toEqual(['beat-length'])
    expect(kinds(Array.from({ length: 5 }, () => `NARRATION: ${'word '.repeat(50)}`).join('\n'))).toContain('scene-length')
  })
})

describe('salvage', () => {
  it('drops beats that speak for the player or come from someone who can’t speak here', () => {
    const parsed = parseReply(`${GOOD}\nDunmar: "Can we go?"\nRook: "Sure."`, speakers)
    const kept = salvage(parsed.beats, checkReply(parsed, plan, speakers, INPUT, [], scene))
    expect(kept.map((b) => (b.kind === 'dialogue' ? b.speaker : 'n'))).toEqual(['n', 'oria-senn', 'n', 'vex'])
  })
})

describe('the scene writer’s prompt', () => {
  const resolved = settlePlan(content, state, resolvePlan(content, state, plan).plan)
  const prompt = buildSceneWriterPrompt(content, state, resolved, INPUT)

  it('gives the writer only the voice cards of those in focus, and no secrets they aren’t told', () => {
    expect(prompt.system).toMatch(/## Oria's voice/)
    expect(prompt.system).toMatch(/## Vex's voice/)
    expect(prompt.system).not.toMatch(/## Brask's voice/)
    // Vex's own secret is not part of this turn.
    expect(prompt.system + prompt.user).not.toMatch(/running partner/)
    expect(prompt.user).toMatch(/Underneath, Oria is keeping something: The 'private client' is the Aether Grid Corporation/)
  })

  it('states the check result as what happens', () => {
    const degree = resolved.checks[0]!.result!.degree
    expect(prompt.user).toMatch(degree === 'failure' ? /Vex[^\n]*(doesn't|does not|fails|misses)/ : /Vex[^\n]*notices Oria is lying/)
  })

  it('carries who else is here and the walk-on, and ends on its instruction', () => {
    expect(prompt.user).toMatch(/# Also here [^\n]*\n- Brask\./)
    expect(prompt.user).toMatch(/Hollis[^\n]*slaps down a losing hand/)
  })

  it('builds the rewrite from the same prompt plus the draft and the fixes', () => {
    const rewrite = buildRewritePrompt(prompt, 'draft text', ['Remove beat 3.'])
    expect(rewrite.system).toBe(prompt.system)
    expect(rewrite.user).toMatch(/# Your draft\ndraft text[\s\S]*- Remove beat 3\./)
  })
})
