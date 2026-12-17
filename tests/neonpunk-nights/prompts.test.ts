import { describe, expect, it } from 'vitest'
import { createInitialState, startScene } from '@engine/state'
import { content } from './support'
import { playScene, type ScriptedTurn } from '../prompts'

/**
 * Prompt snapshots on Neonpunk Nights (milestone 3.6, task 2; the scene pipeline since Milestone 5 task 9): the Sump
 * Lantern with four of the cast, so three are in focus and one is only also here. Covers a lie with a reading check,
 * felt emotion that carries, shows as tells or breaks through, a reading check aimed at Brask whose difficulty the game
 * sets from his masking (milestone 4b), a detail of the place, a secret pressed live twice (aims removed in Milestone 6.5 task 3),
 * a second character keeping a secret, and the four end-of-scene summaries, with feelings toward someone (Oria's, at 2,
 * below the minimum and dropped) and Brask's
 * panic carried out as aftermath; Brask's summary lists more memories than his tier keeps, and Vex's is in the shape
 * from before milestone 4b (milestone 4b).
 */
const TURNS: ScriptedTurn[] = [
  {
    input: 'So, Oria, who is the client, really?',
    plan: {
      player_action: { doing: 'presses Oria about the client', uncertain: false },
      checks: [{ id: 'read-oria', who: 'vex', skill: 'empathy', target: 'oria-senn', stakes: 'Vex sees that Oria is lying' }],
      focus: ['oria-senn', 'vex', 'brask'],
      moments: [
        {
          who: 'oria-senn',
          feels: { shade: 'dread', intensity: 3, reason: 'the client must stay hidden' },
          lands: 'the one question she came to dodge',
          wants: 'to keep the client hidden',
          pressure: 'pressing'
        },
        {
          who: 'vex',
          feels: { shade: 'irritation', intensity: 2, reason: 'Oria is playing them' },
          // Task 9 (C5): a reader in focus may say what drew her attention, never what she finds, and wants nothing of watching.
          lands: 'Oria taking the question too easily, in the voice Vex has heard her use before'
        },
        {
          who: 'brask',
          feels: { shade: 'worry', intensity: 4, reason: 'the table is turning on itself' },
          lands: 'the table turning sharp',
          wants: 'to keep the peace'
        }
      ],
      pressures: [
        { who: 'oria-senn', kind: 'secret', secret: 'oria-senn.client-is-grid-corporation', touched: 'who is the client', approach: 'lie' }
      ],
      draws_on: [
        { who: 'vex', facts: [{ id: 'vex.k1', for: 'someone asks whether Oria can be believed' }] },
        { who: 'brask', facts: ['brask.k2'] }
      ],
      details: [{ who: 'brask', text: 'condensation dripping from an Aether-cooled pipe overhead' }],
      stakes: 'whether the table believes Oria',
      leaves: [],
      end_scene: false
    },
    writes: [
      `NARRATION: Water ticks from the cooled pipe onto the table's edge.
Oria: "A private collector, darling. One who pays triple."
Vex: "Triple. For a collector."
Brask: "Mind the pipe. It drips on whoever sits there."
NARRATION: Kesh keeps her eyes on the door.
[Oria: EXPRESSION smile]
[Vex: EXPRESSION smirk]
[Brask: COMFORT 2 too loud in here]`
    ]
  },
  {
    input: "Forget the client. What's in the sealed case?",
    plan: {
      player_action: { doing: 'asks what is in the case', uncertain: false },
      checks: [],
      focus: ['oria-senn', 'vex'],
      moments: [
        {
          who: 'oria-senn',
          feels: { shade: 'frustration', intensity: 3, reason: 'they keep asking about the case' },
          lands: "another question she won't answer",
          wants: 'to steer back to the fee',
          pressure: 'pressing'
        },
        { who: 'vex', lands: 'a dodge', wants: 'to make Oria answer' }
      ],
      pressures: [
        { who: 'oria-senn', kind: 'secret', secret: 'oria-senn.client-is-grid-corporation', touched: 'client', approach: 'deflect' }
      ],
      draws_on: [{ who: 'oria-senn', facts: ['knowledge.sealed-job.1'] }],
      stakes: 'whether Oria says what the case holds',
      leaves: [],
      end_scene: false
    },
    writes: [
      `Oria: "Something old from the pump station, retrieved before a rival crew gets to it. The contents are the client's business."
Vex: "And whose business is the client?"
NARRATION: Brask turns his glass in a slow circle. Kesh checks the time.
[Oria: MOOD irritated]`
    ]
  },
  {
    input: 'Fine. When do we go, and what does it pay?',
    plan: {
      player_action: { doing: 'asks when and for how much', uncertain: false },
      checks: [{ id: 'read-brask', who: 'vex', skill: 'empathy', target: 'brask', stakes: 'Vex sees how scared Brask really is' }],
      focus: ['oria-senn', 'brask'],
      moments: [
        {
          who: 'oria-senn',
          feels: { shade: 'relief', intensity: 3, reason: 'the deal is close' },
          lands: 'a yes, nearly',
          wants: 'to close the deal'
        },
        {
          who: 'brask',
          feels: { shade: 'panic', intensity: 5, reason: 'the lower level floods at midnight' },
          lands: 'a deadline he knows is wrong',
          wants: 'to raise the practical problem'
        }
      ],
      pressures: [],
      draws_on: [
        { who: 'oria-senn', facts: ['knowledge.job-pay.1', 'knowledge.crew.1'] },
        { who: 'brask', facts: ['knowledge.tide.1'] }
      ],
      stakes: 'whether the crew takes the job before midnight',
      leaves: [],
      end_scene: false
    },
    writes: [
      `Oria: "Before midnight. The lower level floods at high tide. Triple the usual rate."
Brask: "Three of the pumps down there are overdue for seals. If one goes, the water won't wait for midnight."
NARRATION: Vex counts something on her fingers.
[Oria: EXPRESSION satisfied]
[Brask: MOOD worried]`,
      `Oria: "Before midnight, before the water comes up. Triple the usual rate."
Brask: "Three of the pumps down there are overdue for seals. If one goes, the water won't wait for midnight."
NARRATION: Vex counts something on her fingers.
[Oria: EXPRESSION satisfied]`
    ]
  }
]

const SUMMARIES = {
  vex: {
    toward: [{ who: 'oria-senn', shade: 'contempt', intensity: 3, reason: 'she lied about the client again' }],
    memory: 'Oria lied about the client again, and Rook pushed her on it.',
    level: 'normal',
    reason: 'Rook backed her up',
    approval: 'a little more',
    trust: 'unchanged',
    interest: 'unchanged',
    others: [{ with: 'oria-senn', approval: 'less', trust: 'less', interest: 'unchanged', reason: 'she lied again' }]
  },
  brask: {
    memories: [
      { text: 'Oria offered Rook a flooded pump job with a midnight deadline.', level: 'normal' },
      { text: 'The lower level floods at midnight and nobody listened.', level: 'core', why: 'he was afraid for the job' },
      { text: 'Kesh left early.', level: 'fleeting' },
      { text: 'One too many.', level: 'fleeting' }
    ],
    reason: '',
    approval: 'unchanged',
    trust: 'unchanged',
    interest: 'unchanged',
    others: []
  },
  'oria-senn': {
    toward: [{ who: 'player', shade: 'resentment', intensity: 2, reason: 'Rook kept asking about the client' }],
    memory: 'Rook is asking about the client; I need to close this before Vex pushes harder.',
    level: 'normal',
    reason: 'Rook asked too many questions',
    approval: 'a little less',
    trust: 'unchanged',
    interest: 'unchanged',
    ties: [{ with: 'player', now: 'contractor', line: 'Before midnight. The lower level floods at high tide. Triple the usual rate.' }],
    others: []
  },
  kesh: 'Strangers in the bar talked about a job at a pump station.'
}

describe('prompt snapshots: Neonpunk Nights', () => {
  it('the crowded bar scene sends the same prompts and decides the same things', async () => {
    const start = startScene(
      content,
      createInitialState(content, 11),
      'sump-lantern',
      ['vex', 'brask', 'oria-senn', 'kesh'],
      undefined,
      content.manifest.start.setup
    )
    // The opening's setup (its premise), as a new game starts it.
    // Oria hires the player: an arrangement with the player, stated in her relationship call and asked of them before the memory calls.
    const played = await playScene(content, start, TURNS, SUMMARIES)
    await expect(played.prompts).toMatchFileSnapshot('./__snapshots__/prompts/bar.scene.prompts.txt')
    await expect(played.record).toMatchFileSnapshot('./__snapshots__/prompts/bar.scene.record.txt')
  })
})
