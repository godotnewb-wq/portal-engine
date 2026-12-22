import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import { createInitialState, startScene, type GameState } from '@engine/state'
import { applyRecords, checkBookkeeping, runTurn, type TurnLlm, type WrittenBookkeeping } from '@engine/scene'
import { content } from './support'

/**
 * Prompt growth over a long scene (Milestone 6.5 task 9, the prompt audit §5): 25 scripted turns at the Sump Lantern,
 * no model call. The scene runs past the three verbatim turns and the running summary's cap, changes who is in focus,
 * says card facts, makes an offer, repeats it, counters it and accepts it. Each prompt's sections are measured at
 * checkpoints, and what survived late in the scene (the terms, what the player has been told, the summary's reach) is
 * written out, so growth shows without a model run. The report is a file snapshot; a change to the prompts updates it.
 */
const PEOPLE = ['vex', 'brask', 'oria-senn', 'kesh'] as const
type Who = (typeof PEOPLE)[number]

interface Step {
  input: string
  who: Who
  line: string
  /** The bookkeeper's reply for the turn: facts said and terms. */
  books?: Partial<Pick<WrittenBookkeeping, 'facts' | 'terms'>>
}

const term = (kind: string, what: string, at: number | 'player', extra: object = {}) => ({
  kind,
  term: '',
  answers: '',
  what,
  at,
  words: what,
  ...(kind === 'offer' && { to: 'player' }),
  ...(kind === 'accept' && { scope: 'whole', pending: false }),
  ...extra
})

const STEPS: Step[] = [
  { input: 'Evening, all.', who: 'vex', line: 'You made it. Sit before someone takes the stool.' },
  {
    input: 'Oria, what is the job?',
    who: 'oria-senn',
    line: "A sealed case in Pump Station Nine's flooded lower level, before a rival crew gets it.",
    books: { facts: [{ id: 'knowledge.sealed-job.1', at: 1, words: "Pump Station Nine's flooded lower level" }] }
  },
  {
    input: 'What does it pay?',
    who: 'oria-senn',
    line: 'Forty cinders a head, half when the case is in your hands, half when it is in mine.',
    books: { terms: [term('offer', 'forty cinders a head, half when the case is in your hands, half when it is in mine', 1)] }
  },
  {
    input: 'Brask, when does the lower level flood?',
    who: 'brask',
    line: 'I service the skim pump up in the gallery. The lower level floods with the tide around midnight.',
    books: { facts: [{ id: 'knowledge.tide.1', at: 1, words: 'The lower level floods with the tide around midnight' }] }
  },
  { input: 'Vex, what do you think?', who: 'vex', line: "I think it's a wet night for forty." },
  {
    input: 'Oria, say the price again.',
    who: 'oria-senn',
    line: 'Forty a head. Half on the case, half on delivery.',
    // The bookkeeper identifies a restatement of the same price and conditions.
    books: { terms: [] }
  },
  {
    input: 'Make it sixty, half up front.',
    who: 'oria-senn',
    line: 'Sixty is a number I would have to send a boy for.',
    books: { terms: [term('counter', 'Make it sixty, half up front', 'player', { answers: 'term.1' })] }
  },
  {
    input: 'Kesh, you ride the Coil Line. Seen any crews?',
    who: 'kesh',
    line: 'Two Saints got off at the Foundry Stop an hour ago. That is all I saw.'
  },
  {
    input: 'Oria, meet me somewhere.',
    who: 'oria-senn',
    line: 'Fifty, half now. That I can do.',
    books: { terms: [term('counter', 'Fifty, half now', 1, { answers: 'term.2' })] }
  },
  {
    input: 'Brask, can the valves buy us time?',
    who: 'brask',
    line: 'If someone turns the big wheel-valves in the right order and the seals hold, about twenty minutes. I know the order.',
    books: { facts: [{ id: 'knowledge.sequence.1', at: 1, words: 'I know the order' }] }
  },
  {
    input: 'Vex, the back door. Where does it go?',
    who: 'vex',
    line: 'A maintenance stair nobody patrols. I have used it.',
    books: { facts: [{ id: 'knowledge.stairs-access.1', at: 1, words: 'A maintenance stair nobody patrols' }] }
  },
  {
    input: 'Fifty, half now. Deal, Oria.',
    who: 'oria-senn',
    line: 'Done.',
    books: { terms: [term('accept', 'Fifty, half now', 'player', { term: 'term.3', words: 'Fifty, half now. Deal, Oria.' })] }
  },
  { input: 'Kesh, when does the last car run?', who: 'kesh', line: 'Car 14 makes its last loop at half past one.' },
  {
    input: 'Oria, who else is looking for the case?',
    who: 'oria-senn',
    line: 'A rival crew has been asking about the same station.',
    books: { facts: [{ id: 'knowledge.crew.1', at: 1, words: 'A rival crew has been asking about the same station' }] }
  },
  {
    input: 'Brask, what about the seals?',
    who: 'brask',
    line: 'Three are bleeding Aether. Overdue.',
    books: { facts: [{ id: 'knowledge.stairs-seals.1', at: 1, words: 'Three are bleeding Aether' }] }
  },
  {
    input: 'Vex, can you get us past the Saints?',
    who: 'vex',
    line: 'Couriers on a run pass free at the landing. You two are my run.',
    books: { facts: [{ id: 'knowledge.courier-pass.1', at: 1, words: 'Couriers on a run pass free' }] }
  },
  { input: 'Oria, the half now. Put it on the table.', who: 'oria-senn', line: 'Twenty-five a head, counted. There.' },
  { input: 'Kesh, will you come with us?', who: 'kesh', line: 'No. I have a car to run.' },
  { input: 'Brask, are you in?', who: 'brask', line: 'I am in. Somebody has to turn the valves.' },
  { input: 'Vex, last chance to back out.', who: 'vex', line: 'And miss you drowning? No.' },
  { input: 'Oria, anything else we should know?', who: 'oria-senn', line: 'Only that the client is patient and I am not.' },
  { input: 'What time is it now?', who: 'kesh', line: 'Twenty past ten.' },
  { input: 'Brask, tools?', who: 'brask', line: 'In the cart by the door. I packed for wet.' },
  { input: 'Vex, lead the way.', who: 'vex', line: 'Stay close and keep your hands where the Saints can see them.' },
  { input: 'Oria, see you after.', who: 'oria-senn', line: 'With the case, or not at all.' }
]

const CHECKPOINTS = [1, 5, 10, 15, 20, 25]
const tok = (s: string) => Math.round(s.length / 4)
/** A prompt's sections by heading, with their size; the text before the first heading is "(top)". */
function sections(text: string): Map<string, number> {
  const out = new Map<string, number>()
  const parts = text.split(/^(# .*)$/m)
  out.set('(top)', tok(parts[0] ?? ''))
  for (let i = 1; i < parts.length; i += 2) out.set(parts[i]!.replace(/\s*\(.*$/, ''), tok(parts[i + 1] ?? ''))
  return out
}
const sectionText = (text: string, heading: string): string => {
  const at = text.indexOf(`\n${heading}`)
  if (at < 0) return ''
  const rest = text.slice(at + 1)
  const end = rest.indexOf('\n# ', 1)
  return end < 0 ? rest : rest.slice(0, end)
}

describe('prompt growth over a long scene (task 9)', () => {
  it('stays bounded over 25 turns, and keeps the terms and what the player was told', async () => {
    let state: GameState = startScene(
      content,
      createInitialState(content, 7),
      'sump-lantern',
      [...PEOPLE],
      undefined,
      content.manifest.start.setup
    )
    const seen: Record<number, { director: Prompt; writer: Prompt }> = {}
    for (const [i, step] of STEPS.entries()) {
      const n = i + 1
      const plan = {
        player_action: { doing: step.input, uncertain: false },
        checks: [],
        draws_on: step.books?.facts?.map((f) => ({ who: step.who, facts: [f.id] })) ?? [],
        focus: [step.who],
        moments: [{ who: step.who, lands: 'a plain question, answered plainly' }],
        pressures: [],
        walk_ons: [],
        avoid: [],
        time: 'a moment'
      }
      const reply = `${step.who === 'oria-senn' ? 'Oria' : step.who[0]!.toUpperCase() + step.who.slice(1)}: "${step.line}"`
      let director: Prompt | undefined
      let writer: Prompt | undefined
      const llm: TurnLlm = {
        async direct(prompt) {
          director = prompt
          return JSON.stringify(plan)
        },
        async write(prompt, onDelta) {
          writer ??= prompt
          onDelta(reply)
          return reply
        }
      }
      const before = state
      const out = await runTurn(content, state, step.input, llm, () => {}, { now: () => 0 })
      const raw: WrittenBookkeeping = {
        secrets: [],
        facts: [],
        terms: [],
        changed: '',
        moods: [],
        checks: [],
        places: [],
        haunts: [],
        private: [],
        history: [],
        ...step.books
      }
      const records = checkBookkeeping(content, before, { input: step.input, beats: out.beats, plan: out.plan }, raw)
      state = applyRecords(out.state, records)
      if (CHECKPOINTS.includes(n)) seen[n] = { director: director!, writer: writer! }
    }

    const rows = (role: 'director' | 'writer', part: 'system' | 'user') => {
      const all = CHECKPOINTS.map((n) => sections(seen[n]![role][part]))
      const heads = [...new Set(all.flatMap((m) => [...m.keys()]))]
      return [
        `| ${role} ${part} | ${CHECKPOINTS.map((n) => `turn ${n}`).join(' | ')} |`,
        `|---|${CHECKPOINTS.map(() => '---:').join('|')}|`,
        `| **total** | ${CHECKPOINTS.map((n) => tok(seen[n]![role][part])).join(' | ')} |`,
        ...heads.map((h) => `| ${h} | ${all.map((m) => m.get(h) ?? '').join(' | ')} |`)
      ]
    }
    const late = seen[25]!.writer.user
    const report = [
      '# Prompt growth over a 25-turn scene (Milestone 6.5 task 9)',
      '',
      'Scripted turns at the Sump Lantern, no model call. Tokens are characters ÷ 4. System prompts are measured as totals; user messages by section.',
      '',
      `Director system: ${CHECKPOINTS.map((n) => tok(seen[n]!.director.system)).join(', ')}. Writer system: ${CHECKPOINTS.map((n) => tok(seen[n]!.writer.system)).join(', ')}.`,
      '',
      ...rows('director', 'user'),
      '',
      ...rows('writer', 'user'),
      '',
      '## What the writer still has at turn 25',
      '',
      sectionText(late, '# Terms on the table'),
      '',
      sectionText(late, '# What the player has been told'),
      '',
      sectionText(late, '# Earlier in the scene'),
      '',
      '## What the director has to draw on at turn 25',
      '',
      sectionText(seen[25]!.director.user, '# Facts they could draw on'),
      ''
    ].join('\n')
    await expect(report).toMatchFileSnapshot('./__snapshots__/growth/long-scene.md')

    // Bounded: the late writer message is within half again of the turn-10 one, and the terms made early are all there.
    expect(tok(late)).toBeLessThan(tok(seen[10]!.writer.user) * 1.5)
    const terms = sectionText(late, '# Terms on the table')
    expect(terms).toContain("[term.1] Oria's offer to Rook: forty cinders a head")
    expect(terms).toContain("[term.2] Rook's counteroffer to Oria: Make it sixty, half up front. Countered by Oria")
    expect(terms).toContain("[term.3] Oria's counteroffer to Rook: Fifty, half now. Accepted by Rook.")
    expect(sectionText(late, '# Terms on the table').match(/\[term\./g)).toHaveLength(3)
    expect(sectionText(late, '# What the player has been told')).toContain(
      'The lower level at Pump Station Nine fills with the tide around midnight'
    )
  })
})
