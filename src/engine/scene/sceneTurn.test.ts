import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import type { GameState } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { runTurn, type TurnLlm } from './runTurn'
import { buildSceneWriterPrompt, checkEvent, keptAbout, ownedProblems, placeDetails, SCENE_FORMAT, SCENE_STYLE } from './sceneWriter'
import { settlePlan } from './plan'
import { scenePlan } from '@tests/scenePlan'
import { parseReply } from './beats'
import { checkReply, salvaged } from './checks'
import { sceneSpeakers } from './writerParts'
import { sceneView, sceneFallback } from './scenePlan'
import { gatherScene } from './gather'
import { applyRecords } from './turn'
import { RECENT_USE_TURNS, recentlyUsed } from './repeats'

// A turn made by the `scene` pipeline (Milestone 5 plan, task 3): the game-master director, the scene writer, and
// everything after them reading the scene plan through its view.

/** The yard with Tobin knowing Mara, so he could see through her. */
function yard(): GameState {
  const state = yardScene(13)
  state.relations = [
    ...state.relations,
    { from: 'tobin', to: 'mara', tags: [], note: 'has worked under her a year', meters: { warmth: 0, bond: 0 } }
  ]
  return state
}

const LEDGER = {
  player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
  checks: [{ id: 'read-mara', who: 'tobin', skill: 'notice', target: 'mara', stakes: 'Tobin sees the lie for what it is' }],
  focus: ['mara'],
  moments: [
    {
      who: 'mara',
      feels: { shade: 'glum', intensity: 3, reason: 'the question she dreads' },
      lands: 'the question she has no good answer to',
      wants: 'to close it down',
      pressure: 'keen'
    }
  ],
  pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', approach: 'lie' }],
  draws_on: [],
  stakes: 'whether Kit believes there is one book'
}

/** A scripted director and writer; `writes` are the writer's replies in order (a second is the rewrite). */
function scripted(plan: object | string, writes: string[]): TurnLlm & { prompts: Prompt[] } {
  const prompts: Prompt[] = []
  let n = 0
  return {
    prompts,
    direct: async (p) => (prompts.push(p), typeof plan === 'string' ? plan : JSON.stringify(plan)),
    write: async (p, onDelta) => {
      prompts.push(p)
      const text = writes[Math.min(n++, writes.length - 1)]!
      onDelta(text)
      return text
    }
  }
}

const SCENE = [
  'Mara: She closes the tally book. "One book, Kit. The Guild keeps one."',
  'Tobin: "Hm." He looks at the floor and says nothing more.',
  'NARRATION: The lamp over the gate ticks as it cools.',
  '[Mara: EXPRESSION guarded]',
  '[Tobin: EXPRESSION doubtful]'
].join('\n')

describe('a scene turn', () => {
  it('lets another holder answer the cited question in different words', async () => {
    const input = 'Tobin, did anybody stay late?'
    const id = 'knowledge.after-hours.1'
    const llm = scripted(
      {
        focus: ['tobin', 'mara'],
        moments: [
          { who: 'tobin', lands: 'asked about the shift' },
          { who: 'mara', lands: 'can answer' }
        ],
        draws_on: [{ who: 'mara', facts: [{ id, for: 'someone asks who stayed late', answers: input }] }]
      },
      ['Tobin: "Why?"\nMara: "Tobin stayed past the bell."']
    )
    const out = await runTurn(fixture, yardScene(), input, llm)
    expect(out.plan?.pools['mara']).toContainEqual(expect.objectContaining({ id }))
    expect(llm.prompts[1]!.user).toContain('Mara knows: Tobin was in the yard after closing.')
    expect(out.problems).toEqual([])
    expect(llm.prompts).toHaveLength(2)
  })
  it('plays end to end: the scene plan rides along, its view is applied, and the turn keeps what was live', async () => {
    const llm = scripted(LEDGER, [SCENE])
    const out = await runTurn(fixture, yard(), 'Is there a second ledger, Mara?', llm, () => {}, { forceNatural: 15 })
    expect(out.trace.director.pipeline).toBe('scene')
    expect(out.plan).toMatchObject({
      focus: ['mara'],
      pressures: [{ who: 'mara', kind: 'secret', ref: 'mara.two-books', approach: 'lie' }]
    })
    // The rolled check reached the scene plan too.
    expect(out.plan!.checks[0]!.result).toBeDefined()
    // A paragraph mixing action and speech is cut into beats; Tobin, present but not in focus, may speak.
    expect(out.beats.map((b) => b.kind)).toEqual(['narration', 'dialogue', 'dialogue', 'narration', 'narration'])
    expect(out.problems).toEqual([])
    const turn = out.state.scene!.turns.at(-1)!
    expect(turn.live).toEqual([{ who: 'mara', kind: 'secret', ref: 'mara.two-books' }])
    expect(turn.kept).toEqual(['mara.two-books'])
    expect(out.state.scene!.expressions).toMatchObject({ mara: 'guarded', tobin: 'doubtful' })
  })

  it('falls back to the game’s own plan on an unreadable reply, at no extra call', async () => {
    const out = await runTurn(fixture, yard(), 'Evening.', scripted('Sorry, no plan.', ['NARRATION: The yard is quiet.\nMara: "Evening."']))
    expect(out.fallback).toBe(true)
    expect(out.calls).toBe(2)
    expect(out.plan!.pressures).toEqual([])
  })

  it('sends back a speaker saying what only someone else knows, and repeats only from the third', async () => {
    // Tobin can't know it, and he says it in the secret's own words. A paraphrase gets past this check by design; the
    // bookkeeper records such a line as his claim after the turn (milestone 4c).
    const leak = 'Tobin: "A second ledger records what the yard really takes in, Kit."\nMara: "Tobin."'
    const llm = scripted({ ...LEDGER, checks: [] }, [leak, SCENE])
    const out = await runTurn(fixture, yard(), 'Is there a second ledger, Mara?', llm)
    expect(out.problems.map((p) => p.kind)).toContain('unowned-fact')
    expect(out.problems.find((p) => p.kind === 'unowned-fact')!.fix).toMatch(/^Beat 1: Tobin says what only Mara knows \("/)
    expect(out.calls).toBe(3)
  })
})

describe('the scene writer’s brief', () => {
  it('gives the moment, the undercurrent, the stakes and the rolls as events, and the format’s tag footer', async () => {
    const llm = scripted(LEDGER, [SCENE])
    await runTurn(fixture, yard(), 'Is there a second ledger, Mara?', llm, () => {}, { forceNatural: 2 })
    const writer = llm.prompts[1]!
    expect(writer.system).toMatch(/One scene, one story\. Everything the scene has established stays true/)
    expect(writer.system).toMatch(/Then the tags, one per line/)
    // Everyone present is portrayed; the people in the moment get their voice cards.
    expect(writer.system).toMatch(/## Mara\n[\s\S]*### Mara's voice/)
    expect(writer.system).toMatch(/## Tobin\n(?![\s\S]*### Tobin's voice)/)
    expect(writer.user).toMatch(
      /# What each person brings to this exchange \(one conversation, not a turn each; draw on it when the conversation reaches it\)\n- Mara: the question she has no good answer to\. You spoke to Mara, so Mara answers you first\. Right now Mara wants to close it down\./
    )
    expect(writer.user).toMatch(
      /Underneath, Mara is keeping something: [^\n]*\. Mara lies about it if it comes up, and never says the truth of it\./
    )
    expect(writer.user).toMatch(/# Also here \(not in this conversation: [^)]*\)\n- Tobin\./)
    const mara = fixture.characters.find((c) => c.id === 'mara')!
    expect(writer.system).toContain(mara.portrait)
    expect(writer.system).toContain(`Rhythm: ${mara.voice.rhythm}`)
    expect(writer.system).toContain(`Vocabulary: ${mara.voice.vocabulary}`)
    expect(writer.system).toContain(`How they change, only when they feel it now. Angry: ${mara.voice.shifts.angry}`)
    for (const sample of mara.voice.sampleLines) expect(writer.system).not.toContain(sample)
    // A kept secret is never what the turn turns on: code says so beside the stakes (2026-12-09).
    expect(writer.user).toContain(
      "# What's at stake\nwhether Kit believes there is one book\nMara keeps the secret underneath, whatever this turns on."
    )
    expect(writer.user).toContain(
      "# What the rolls decided (this happens; honor it)\n- Tobin fails to read Mara: Tobin takes Mara at face value, whatever Tobin suspected going in. Tobin doesn't remark on a dodge, a tell or a hidden reason, and doesn't press for one."
    )
    expect(writer.user).not.toContain('# The scene ends this turn')
    // What the director read the player as doing comes with their words (2026-11-25 play: a look around went unanswered).
    expect(writer.user).toContain(
      "# The player says or does\nIs there a second ledger, Mara?\nWhat they're doing: asks Mara about a second ledger."
    )
    expect(writer.user).toMatch(/Write the scene from where it stands: it answers everything the player just said and did/)
  })

  it('writes a natural close as a pause, with everyone still where they are (Milestone 6 task 9)', async () => {
    const llm = scripted({ ...LEDGER, checks: [], end_scene: true }, [SCENE])
    await runTurn(fixture, yard(), 'Goodnight, Mara.', llm)
    expect(llm.prompts[1]!.user).toContain(
      '# The moment is winding down\nLet it settle on a natural pause, with everyone still where they are. No one leaves unless the brief says so.'
    )
    expect(llm.prompts[1]!.system).not.toContain('[END SCENE]')
  })

  it('writes each roll as what happens', () => {
    const check = (degree: 'strong' | 'success' | 'cost' | 'failure') =>
      checkEvent(fixture, {
        id: 'c',
        who: 'player',
        skill: 'notice',
        difficulty: 'routine',
        stakes: 'you spot the loose board.',
        cost: 'Your boot knocks against it.',
        result: { degree } as never
      })
    expect(check('success')).toBe('- You spot the loose board.')
    expect(check('cost')).toBe('- You spot the loose board. Your boot knocks against it.')
    expect(check('failure')).toBe(
      '- You fail. This does not happen, not in part, not halfway, and not as a promise for later: You spot the loose board. Show the attempt not coming off.'
    )
    // A character's failed lie with no secret behind it: the card's way of lying shows (Milestone 6.5 task 4).
    const bluff = { id: 'b', who: 'tobin', skill: 'bluff', difficulty: 'routine', stakes: 'Tobin passes off the crate as his.' }
    expect(checkEvent(fixture, { ...bluff, result: { degree: 'failure' } as never })).toBe(
      "- Tobin fails: the lie doesn't hold. It comes out unconvincing, and the tell shows plainly: hums. Nobody remarks on it unless their check to read Tobin succeeded."
    )
    expect(checkEvent(fixture, { ...bluff, result: { degree: 'success' } as never })).toBe('- Tobin passes off the crate as his.')
    // A failed read: the reader takes the other at face value, and nobody hands the player what they missed.
    const read = { id: 'r', who: 'tobin', skill: 'notice', difficulty: 'routine', target: 'mara', stakes: 'Tobin notices Mara dodging.' }
    expect(checkEvent(fixture, { ...read, result: { degree: 'failure' } as never })).toBe(
      "- Tobin fails to read Mara: Tobin takes Mara at face value, whatever Tobin suspected going in. Tobin doesn't remark on a dodge, a tell or a hidden reason, and doesn't press for one."
    )
    expect(checkEvent(fixture, { ...read, who: 'player', result: { degree: 'failure' } as never })).toBe(
      '- You fail to read Mara: nothing in Mara gives away more than Mara means to, and nobody points out a dodge for you.'
    )
    expect(checkEvent(fixture, { ...read, result: { degree: 'success' } as never })).toBe('- Tobin notices Mara dodging.')
  })
})

describe('the scene writer’s checks (fixes from the first scored run)', () => {
  const state = yard()
  const speakers = sceneSpeakers(fixture, state)

  it('spells out a contraction or a possessive when an action cut from a line takes the speaker’s name', () => {
    const narration = (line: string) => parseReply(line, speakers).beats.find((b) => b.kind === 'narration')
    // From play (2026-11-24): "She's" became "Mara's at the near end", and "He's got" "Tobin's got".
    expect(narration('Mara: She\'s at the near end with a coin. "He says that to everyone."')).toEqual({
      kind: 'narration',
      text: 'Mara is at the near end with a coin.'
    })
    expect(narration('Tobin: He\'s got a washer going in his pocket. "That joint\'s weeping."')).toEqual({
      kind: 'narration',
      text: 'Tobin has got a washer going in his pocket.'
    })
    expect(narration('Tobin: He’d been watching the door. "Late."')).toEqual({
      kind: 'narration',
      text: 'Tobin had been watching the door.'
    })
    expect(narration('Mara: She\'d rather not. "No."')).toEqual({ kind: 'narration', text: 'Mara would rather not.' })
    expect(narration('Mara: She\'ll wait. "Fine."')).toEqual({ kind: 'narration', text: 'Mara will wait.' })
    expect(narration('Mara: Her coin walks a slow lap. "Go on."')).toEqual({ kind: 'narration', text: "Mara's coin walks a slow lap." })
    expect(narration('Mara: She sets the book down. "Go on."')).toEqual({ kind: 'narration', text: 'Mara sets the book down.' })
  })

  it('drops a speech tag and a bare pause, names an unnamed subject, and says who speaks in stage direction', () => {
    const beats = (line: string) => parseReply(line, speakers).beats
    // From the writer replay (2026-11-24): "<name> he says, mostly to himself.", "From her booth, without turning her head."
    expect(beats('Tobin: "Running warm," he says, mostly to himself. "It\'ll hold."')).toEqual([
      { kind: 'dialogue', speaker: 'tobin', text: "Running warm. It'll hold." }
    ])
    expect(beats('Mara: From her booth, without turning her head. "He won\'t."')[0]).toEqual({
      kind: 'narration',
      text: 'Mara speaks from her booth, without turning her head.'
    })
    expect(beats('Mara: From the back booth, she lifts her glass an inch. "It grows on you."')[0]).toEqual({
      kind: 'narration',
      text: 'From the back booth, Mara lifts her glass an inch.'
    })
    expect(beats('Tobin: "That\'s not a complaint." A beat. "It\'s a warning."')).toEqual([
      { kind: 'dialogue', speaker: 'tobin', text: "That's not a complaint. It's a warning." }
    ])
    expect(beats('NARRATION: A beat.\nNARRATION: The lamp hisses.')).toEqual([{ kind: 'narration', text: 'The lamp hisses.' }])
    // A clause with someone else in it isn't stage direction, and "says nothing" is something done.
    expect(beats('Mara: From the yard, a cart rattles past. "Late."')[0]).toEqual({
      kind: 'narration',
      text: 'From the yard, a cart rattles past.'
    })
    expect(beats('Mara: "Fine." She says nothing more.')[1]).toEqual({ kind: 'narration', text: 'Mara says nothing more.' })
  })

  it('reads a speaker who starts partway through a line', () => {
    const line = 'Tobin looks at his boots. Mara: "One book, Kit." She closes it.'
    expect(parseReply(line, speakers).beats).toEqual([
      { kind: 'narration', text: 'Tobin looks at his boots.' },
      { kind: 'dialogue', speaker: 'mara', text: 'One book, Kit.' },
      { kind: 'narration', text: 'Mara closes it.' }
    ])
    // A label that names no one here is ordinary prose.
    expect(parseReply('NARRATION: The sign is clear. Rule: no carts after dark.', speakers).beats).toHaveLength(1)
  })

  it('takes "[Name: WORD]" as what the face shows', () => {
    expect(parseReply('Mara: "Fine."\n[Mara: WARY]', speakers).tags.expressions).toEqual({ mara: 'wary' })
    expect(parseReply('Mara: "Fine."\n[Mara: WARY]', speakers).droppedTags).toEqual([])
  })

  it('measures a scene in words, not in the beats the cutter makes, and never cuts it', () => {
    const plan = sceneView(sceneFallback(fixture, state, gatherScene(fixture, state, 'Evening.')))
    const short = Array.from({ length: 8 }, (_, i) => `Mara: "Count ${i}." She ticks it.`).join('\n')
    const parsedShort = parseReply(short, speakers)
    expect(parsedShort.beats).toHaveLength(16)
    expect(checkReply(parsedShort, plan, speakers, 'Evening.', [], { alsoSpeaking: ['mara', 'tobin'] }).map((p) => p.kind)).not.toContain(
      'beat-count'
    )
    const long = Array.from({ length: 8 }, () => `Mara: "${'count it again and again '.repeat(6).trim()}."`).join('\n')
    const kinds = checkReply(parseReply(long, speakers), plan, speakers, 'Evening.', [], { alsoSpeaking: ['mara', 'tobin'] }).map(
      (p) => p.kind
    )
    expect(kinds).toContain('scene-length')
    expect(salvaged(16, [])).toHaveLength(16)
  })

  it('lets someone say what they know from lore, and passes over runs of everyday words', () => {
    const extra = (knowledge: string[]) => ({
      ...fixture,
      characters: fixture.characters.map((c) => (c.id === 'mara' ? { ...c, knowledge: [...c.knowledge, ...knowledge] } : c))
    })
    const said = (content: typeof fixture, line: string) =>
      ownedProblems(content, state, parseReply(line, sceneSpeakers(content, state))).map((p) => p.kind)
    // Tobin is a porter, and porters know how the tallies are rounded.
    const tallies = extra(['Every tally is rounded up a crate or two at the gate'])
    expect(said(tallies, 'Tobin: "Every tally is rounded up a crate or two."')).toEqual([])
    // Only Mara knows this one, and nothing open to Tobin says it.
    const gin = extra(['The night foreman drinks cheap gin behind the stables'])
    expect(said(gin, 'Tobin: "The night foreman drinks cheap gin, you know."')).toEqual(['unowned-fact'])
    expect(said(gin, 'Tobin: "It was in the yard after all, Kit."')).toEqual([])
  })
})

describe('the place’s details for the scene writer', () => {
  it('offers the place’s details, less any the last turns used', async () => {
    const state = yard()
    const llm = scripted(LEDGER, [SCENE])
    await runTurn(fixture, state, 'Is there a second ledger, Mara?', llm)
    expect(llm.prompts[1]!.user).toMatch(/# The place's details \(one when it changes what someone hears, notices or does\)\n- /)
    const texture = {
      sights: ['a lamp swinging over the scales', 'crates stacked to the rafters'],
      sounds: ['gulls over the water'],
      smells: ['tar']
    }
    const scene = {
      ...state.scene!,
      turns: [{ ...state.scene!.turns[0]!, beats: [{ kind: 'narration' as const, text: 'The lamp over the scales swings once.' }] }]
    }
    expect(placeDetails(texture, scene)).toEqual(['crates stacked to the rafters', 'gulls over the water', 'tar'])
  })
})

describe('what the player has heard, on the scene pipeline (task 4, Q12)', () => {
  const TALLIES = {
    player_action: { doing: 'asks how the tallies work', uncertain: false },
    focus: ['tobin'],
    moments: [{ who: 'tobin', lands: 'a question he can answer', wants: 'to explain', pressure: 'idle' }],
    draws_on: [{ who: 'tobin', facts: ['knowledge.tallies.1'] }],
    stakes: 'whether Kit learns how the tallies work'
  }
  const SAID = 'Tobin: "Every tally is rounded up a crate or two. Always has been."\n[Tobin: EXPRESSION frank]'

  it('a pool fact a line said is heard: it joins told, leaves the pool, and the writer lists it as told', async () => {
    const out = await runTurn(fixture, yardScene(13), 'How do the tallies work?', scripted(TALLIES, [SAID]))
    expect(out.state.scene!.told).not.toContain('knowledge.tallies.1')
    const confirmed = applyRecords(out.state, {
      ...out.state.scene!.turns.at(-1)!.records!,
      source: 'bookkeeper',
      unaudited: false
    })
    const scene = confirmed.scene!
    expect(scene.told).toContain('knowledge.tallies.1')
    expect(scene.turns.at(-1)!.toldFacts).toEqual(['knowledge.tallies.1'])
    expect((gatherScene(fixture, confirmed, 'How do the tallies work?').pools['tobin'] ?? []).map((f) => f.id)).not.toContain(
      'knowledge.tallies.1'
    )
    const next = scripted({ ...TALLIES, draws_on: [] }, ['Tobin: "Same as ever."'])
    await runTurn(fixture, confirmed, 'And the watch?', next)
    expect(next.prompts[1]!.user).toContain('# What the player has been told this scene\n- Every tally is rounded up a crate or two.')
    // Applying the same records again changes nothing.
    expect(applyRecords(confirmed, scene.turns.at(-1)!.records!)).toEqual(confirmed)
  })
})

describe('the director’s concrete details (task 4: a move’s `new`)', () => {
  const PRICE = {
    player_action: { doing: 'asks what the crates cost', uncertain: false },
    focus: ['mara'],
    moments: [{ who: 'mara', lands: 'a price question', wants: 'to quote it', pressure: 'idle' }],
    details: [
      { who: 'mara', text: 'two pennies a crate' },
      { who: 'tobin', text: 'the gate shuts at nine' },
      { who: 'mara', text: 'Tobin let someone in after closing' }
    ],
    stakes: 'whether Kit pays'
  }

  it('joins the person’s pool as a short fact, never a secret, and once said is common ground', async () => {
    const llm = scripted(PRICE, ['Mara: "Two pennies a crate, Kit. Take it or leave it."'])
    const out = await runTurn(fixture, yardScene(13), 'What do the crates cost?', llm)
    expect(out.plan!.pools['mara']).toEqual([{ id: 'detail.1.1', text: 'two pennies a crate', source: 'plan', unheard: true }])
    expect(out.trace.director.corrections).toEqual(
      expect.arrayContaining([
        'dropped the detail for "tobin": not in focus',
        'dropped mara\'s detail "Tobin let someone in after closing": it says a secret'
      ])
    )
    expect(llm.prompts[1]!.user).toContain('May draw on, if a line needs it: two pennies a crate.')
    expect(out.state.scene!.told).not.toContain('detail.1.1')
    const confirmed = applyRecords(out.state, {
      ...out.state.scene!.turns.at(-1)!.records!,
      source: 'bookkeeper',
      unaudited: false
    })
    expect(confirmed.scene!.told).toContain('detail.1.1')
  })
})

describe('gestures over the whole scene, on the scene pipeline (task 8)', () => {
  it('lists a gesture from three turns back, which the two-turn window lost', () => {
    const state = yardScene(13)
    const scene = state.scene!
    const old = (beats: { kind: 'narration'; text: string }[], n: number) => ({ ...scene.turns[0]!, id: `old-${n}`, beats })
    const turns = [
      old([{ kind: 'narration', text: 'Mara straightens her ledger.' }], 1),
      old([{ kind: 'narration', text: 'Tobin shrugs.' }], 2),
      old([{ kind: 'narration', text: 'The lamp hisses.' }], 3)
    ]
    const later = { ...scene, turns }
    expect(recentlyUsed(fixture, later)['mara']).toBeUndefined()
    expect(recentlyUsed(fixture, later, RECENT_USE_TURNS, later.turns.length)['mara']).toEqual({
      slang: [],
      gestures: ['straightens her ledger']
    })
  })
})

// Milestone 6.5 task 5 (2026-12-08): the writer's style after the guidance replay.
// Milestone 6.5 revision, phase 2 (decided with the user 2026-12-11): told to deflect with the whole entry in hand, a
// fixer named the case's contents in 1 of 3 drafts. Deflecting, the writer gets the safe topic of what is kept, for every
// secret since secrets became one kind (Milestone 6.6 task 3).
describe('what a kept secret gives the writer', () => {
  const secret = (who: string, ref: string, approach?: 'deflect' | 'lie' | 'partial truth') => ({
    who,
    kind: 'secret' as const,
    ref,
    text: 'the whole text',
    ...(approach && { approach })
  })

  it('uses the entry’s safe topic when a secret is deflected, the default approach, whoever keeps it', () => {
    const state = yardScene()
    expect(keptAbout(fixture, state, secret('mara', 'mara.two-books', 'deflect'))).toBe('clerical duties')
    expect(keptAbout(fixture, state, secret('mara', 'mara.two-books'))).toBe('clerical duties')
    expect(keptAbout(fixture, state, secret('tobin', 'tobin.after-closing'))).toBe('a private matter')
  })

  it('is the whole secret for a lie or a partial truth', () => {
    const state = yardScene()
    expect(keptAbout(fixture, state, secret('mara', 'mara.two-books', 'lie'))).toBeUndefined()
    expect(keptAbout(fixture, state, secret('mara', 'mara.two-books', 'partial truth'))).toBeUndefined()
  })
})

describe('the writer’s style', () => {
  it('starts from what each person chooses to do', () => {
    expect(SCENE_STYLE).toContain('For each person in the moment, two things: what they understood')
    expect(SCENE_STYLE).toContain('and what they choose to do about it')
    expect(SCENE_STYLE).toContain(
      '- Use a place detail when it changes what someone can hear, notice or do, and otherwise a small one now and then'
    )
    expect(SCENE_STYLE).not.toContain('give them an opening')
  })

  // Milestone 6.5 revision 1A (2026-12-11 play; findings §7 items 1, 4, 5): lines the player couldn't follow, answers
  // hinted at or dropped, a fact grown into another event, a standing detail read as a sign.
  it('puts a player who never saw the brief before the voice, and keeps what someone tells whole', () => {
    const clarity = SCENE_STYLE.indexOf('- Write for a player who has heard the conversation and never seen the brief')
    expect(clarity).toBeGreaterThan(-1)
    expect(SCENE_STYLE.indexOf('give a reply the words this speaker would use')).toBeGreaterThan(clarity)
    expect(SCENE_STYLE).toContain('- A question is answered, refused or dodged, and the player can tell which.')
    expect(SCENE_STYLE).toContain('What someone chooses to tell comes out whole')
    expect(SCENE_STYLE).toContain('never vaguer than what they mean to tell')
    expect(SCENE_STYLE).toContain('and why it matters to what is being said')
    // The examples that taught a hint in place of an answer are gone.
    expect(SCENE_STYLE).not.toContain("turn the other person's words back on them")
    expect(SCENE_STYLE).not.toContain("You paid. You didn't say.")
    expect(SCENE_STYLE).not.toContain("Ask her what day the rent's due")
    expect(SCENE_STYLE).not.toContain('Busy night, then')
    // An example with figures or terms is taken as tonight's (2026-12-11 replay: "double the usual rate, half tonight"
    // in 2 of 3 drafts of a fixer's job): the examples carry none.
    expect(SCENE_STYLE).not.toMatch(/usual rate|Half tonight/)
  })

  it('lets people tell their own past within what is established, and notice things only for a reason', () => {
    expect(SCENE_STYLE).not.toContain('What happened before tonight comes from their cards.')
    expect(SCENE_STYLE).toContain('A fact keeps its event: it can gain a detail, never become a different event.')
    expect(SCENE_STYLE).toContain('but not about what happened')
    expect(SCENE_STYLE).toContain('Someone notices a thing when they have a reason to')
    expect(SCENE_STYLE).toContain('means nothing on its own')
  })

  it('lets others present take part for a reason the scene shows, never for being within earshot', () => {
    expect(SCENE_FORMAT).toContain('Anyone else present takes part only for a reason the scene shows')
    expect(SCENE_FORMAT).toContain('Being within earshot is no reason to speak')
    expect(SCENE_FORMAT).not.toContain("they don't join it or add to it")
  })
})

// Milestone 6.5 task 5, after the second scored run (2026-12-09): fixes the writer's brief makes in code.
describe('the writer’s brief after task 5’s scored runs', () => {
  const plan = (over: Record<string, unknown> = {}) =>
    scenePlan(fixture, yard(), 'Mara, was anyone here after closing?', {
      player_action: { doing: 'asks Mara who was here after closing', uncertain: false },
      checks: [],
      focus: ['mara', 'tobin'],
      moments: [
        { who: 'mara', lands: 'a question she would rather not answer' },
        { who: 'tobin', lands: "he can hear Mara's voice going careful", wants: 'to back Kit' }
      ],
      ...over
    }).plan

  it('gives a failed reader nothing seen, whatever their moment said, and keeps what they want', () => {
    const p = plan({ checks: [{ id: 'read', who: 'tobin', skill: 'notice', target: 'mara', stakes: 'Tobin notices Mara dodging' }] })
    const failed = settlePlan(fixture, yard(), { ...p, checks: p.checks.map((c) => ({ ...c, result: { degree: 'failure' } as never })) })
    const user = buildSceneWriterPrompt(fixture, yard(), failed, 'Mara, was anyone here after closing?').user
    expect(user).toContain('- Tobin: watches Mara and finds nothing out of the ordinary. Right now Tobin wants to back Kit.')
    expect(user).not.toContain('going careful')
  })

  it('tells the writer what someone carries in from before the scene, without the numbers', () => {
    const state = yard()
    const carried = {
      ...state,
      aftermath: [
        {
          owner: 'mara',
          shade: 'sore',
          family: 'sad',
          intensity: 4,
          reason: 'the guild audited her books this morning',
          since: state.time,
          scene: 'earlier',
          fadedOn: Math.floor(state.time / 1440)
        }
      ]
    }
    const user = buildSceneWriterPrompt(fixture, carried, plan(), 'Mara, was anyone here after closing?').user
    expect(user).toContain("On Mara's mind from before this scene: the guild audited her books this morning.")
  })
})
