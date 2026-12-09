import { describe, expect, it } from 'vitest'
import { createInitialState, startScene } from '@engine/state'
import { buildOpeningPrompt, ownedProblems, parseReply, sceneSpeakers } from '@engine/scene'
import { content } from './support'

// The 2026-11-24 play session: a mechanic said what a fixer's aim and a bartender's note held, as his own knowledge.
// Aims were removed in Milestone 6.5 task 3; what someone else knows is still theirs.
const bar = () => startScene(content, createInitialState(content, 5), 'sump-lantern', ['vex', 'brask', 'oria-senn', 'dunmar'])
const problems = (line: string) => {
  const state = bar()
  return ownedProblems(content, state, parseReply(line, sceneSpeakers(content, state)))
}

describe('what each person knows (2026-11-24 play)', () => {
  it('sends back what someone else knows said word for word, and lets its owner say it', () => {
    expect(problems('Brask: "Oria Senn pays her booth\'s tab on the first of every month, never late."')).toHaveLength(1)
    expect(problems('Dunmar: "Oria Senn pays her booth\'s tab on the first of every month, never late."')).toEqual([])
    expect(problems('Brask: "She always pays. Nobody says what for."')).toEqual([])
  })

  // 2026-12-08 replay: Vex wanting to know what was in Oria's case was sent back as saying what only Oria knew.
  it('lets someone ask about it, or say they want to know it', () => {
    const fact = 'on the first of every month, never late'
    expect(problems(`Brask: "Does she pay ${fact}?"`)).toEqual([])
    expect(problems(`Brask: "I'd like to know if she pays ${fact}."`)).toEqual([])
    expect(problems(`Brask: "We don't know whether she pays ${fact}."`)).toEqual([])
    expect(problems(`Brask: "She pays ${fact}. I've seen the slate."`)).toHaveLength(1)
    expect(problems(`Brask: "I know she pays ${fact}."`)).toHaveLength(1)
  })

  it('gives the opening a walk-on as anyone would see them', () => {
    expect(buildOpeningPrompt(content, bar()).user).toContain(
      '# Also around (not by name)\n- a card player at the next table: wiry goblin woman'
    )
  })
})
