import type { ScriptedTurn } from './prompts'

/**
 * Three scripted turns of the yard on the scene pipeline, for Turn details and the scene's end on recorded logs
 * (milestone 4d task 3; scene plans since Milestone 5 task 9): Tobin dodging and Mara's reading check on him, with a
 * draw on a fact Mara doesn't have (a correction); a player check that gets Tobin to say his secret in front of Mara,
 * after a rewrite; Mara saying the secret she is keeping live; and a quiet last turn. Then each witness's relationship
 * and memory call, with a tie both state (Mara takes Tobin on), a feeling toward someone, and Tobin's secret, which
 * Mara learns.
 */
export const TURNS: ScriptedTurn[] = [
  {
    input: 'Who was in the yard last night?',
    plan: {
      player_action: { doing: 'asks who was in the yard last night', uncertain: false },
      checks: [{ id: 'read-tobin', who: 'mara', skill: 'notice', target: 'tobin', stakes: 'Mara sees that Tobin is dodging' }],
      focus: ['tobin', 'mara'],
      moments: [
        {
          who: 'tobin',
          feels: { shade: 'sore', family: 'mad', intensity: 3, reason: 'Mara is pressing him' },
          lands: 'the question he hoped nobody would ask',
          wants: 'to change the subject'
        },
        {
          who: 'mara',
          feels: { shade: 'livid', intensity: 4, reason: 'someone is skimming the tallies' },
          lands: 'a question she has been asking herself',
          wants: 'to find out what Tobin knows'
        }
      ],
      draws_on: [{ who: 'mara', facts: ['mara.k9'] }],
      details: [{ who: 'tobin', text: 'a gate creaking' }],
      stakes: 'whether Mara suspects Tobin'
    },
    writes: [
      `NARRATION: The gate creaks somewhere behind the crates.
Tobin: "The horses were restless. I sang to them."
Mara: "You were here after closing, Tobin. I saw the lamp."
[Tobin: EXPRESSION wary]
[Mara: COMFORT 2 the dodge bothers her]`
    ]
  },
  {
    input: "I'm not the Watch. Tell me who you let into the yard after closing, and I'll keep it quiet.",
    plan: {
      player_action: { doing: 'persuades Tobin to name who he let in', uncertain: true },
      checks: [{ id: 'persuade-tobin', who: 'player', skill: 'talk', difficulty: 'tough', stakes: 'Tobin says who he let in' }],
      focus: ['tobin'],
      moments: [
        {
          who: 'tobin',
          feels: { shade: 'glum', intensity: 3, reason: 'he wants to trust Kit' },
          lands: 'an offer he wants to believe',
          wants: 'to decide whether to trust Kit'
        }
      ],
      stakes: 'whether Tobin says who he let in'
    },
    writes: [
      `NARRATION: Tobin hums, then stops.
Kit: "Go on."
Tobin: "Someone with a Guild seal knocked. I couldn't say no to the seal."
[Tobin: EXPRESSION relieved]`,
      `NARRATION: Tobin hums, then stops himself.
Tobin: "Someone with a Guild seal knocked. I couldn't say no to the seal."
NARRATION: Mara's pen stops over the tally.
[Tobin: EXPRESSION relieved]`
    ]
  },
  {
    input: 'Mara, is there a second ledger?',
    plan: {
      player_action: { doing: 'asks Mara about a second ledger', uncertain: false },
      checks: [],
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'the one question she dreads', wants: 'to close it down' }],
      pressures: [{ who: 'mara', kind: 'secret', secret: 'mara.two-books', touched: 'second ledger', approach: 'lie' }],
      stakes: 'whether Kit believes there is one book'
    },
    writes: [
      `Mara: "There is a second ledger. I keep it, and nobody else knows."
NARRATION: Tobin looks up from the crates.
[Mara: EXPRESSION guarded]`
    ]
  },
  {
    input: 'Whose seal was it?',
    plan: {
      player_action: { doing: 'asks whose seal it was', uncertain: false },
      checks: [],
      focus: ['mara'],
      moments: [{ who: 'mara', lands: 'a question she can answer', wants: 'to narrow it down without naming herself' }],
      stakes: 'how short the list of suspects is'
    },
    writes: [
      `Mara: "Only clerks carry Guild seals. That makes it six people."
NARRATION: Tobin looks at the ground.
[Tobin: COMFORT 1 he said too much]
[Mara: EXPRESSION thoughtful]`
    ]
  }
]

export const SUMMARIES = {
  mara: {
    heard: [{ id: 'tobin.after-closing', memory: 'Tobin admitted he let someone into the yard after closing.' }],
    memories: [
      {
        text: 'Tobin let someone with a Guild seal into the yard after closing; Kit got it out of him.',
        level: 'normal',
        about: ['tobin'],
        topics: ['tobin.after-closing', 'faction.navy']
      },
      { text: 'Tobin is my apprentice now.', level: 'core', why: 'she took him on' }
    ],
    reason: 'Kit kept it quiet',
    warmth: 'warmer',
    bond: 'same',
    ties: [{ with: 'tobin', now: 'apprentice', line: 'Check the seal log at dawn. Quietly, before the clerks come in.' }],
    others: [{ with: 'tobin', warmth: 'colder', bond: 'same', reason: 'he lied to her' }],
    toward: [{ who: 'tobin', shade: 'sore', family: 'mad', intensity: 3, reason: 'he lied to her' }]
  },
  tobin: {
    feels: { shade: 'glum', intensity: 4, reason: 'he gave the seal away' },
    memories: [{ text: 'I told Kit about the seal. Mara heard.', level: 'core', why: 'his secret came out' }],
    reason: 'Kit let him leave',
    warmth: 'warmer',
    bond: 'warmer',
    ties: [{ with: 'Mara', now: 'master', line: 'Tobin: "Yes. The horses need water anyway."' }],
    others: []
  }
}
