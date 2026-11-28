import { describe, expect, it } from 'vitest'
import { fixture, yardScene } from '@tests/fixture'
import { PIPELINE } from './pipeline'
import { runTurn, type TurnLlm } from './runTurn'

// Milestone 5 plan, task 9: `scene` is the only pipeline, and every turn still says which made it, so logs from
// before the change (all `situation`) stay readable side by side with new ones.
const llm: TurnLlm = {
  direct: async () => '(no plan)',
  write: async (_prompt, onDelta) => {
    onDelta('NARRATION: The yard is quiet.')
    return 'NARRATION: The yard is quiet.'
  }
}

describe('the pipeline', () => {
  it('is scene', () => {
    expect(PIPELINE).toBe('scene')
  })

  it('is recorded on every turn', async () => {
    expect((await runTurn(fixture, yardScene(5), 'Hello?', llm)).trace.director.pipeline).toBe('scene')
  })
})
