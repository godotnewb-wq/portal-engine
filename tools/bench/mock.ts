import type { BenchLlm } from './run'

/**
 * A stand-in LLM for running the bench without a model: the director's reply is unreadable (so the game plans each
 * turn), and the writer voices whoever is in the moment. Each witness warms a little to the player, states no change
 * in what anyone is to them, and remembers one Normal moment about the player,
 * so a long multi-scene run has something to consolidate, and consolidation merges whatever it is given; the knowledge
 * audit confirms the bookkeeper's marks as proposed. Proves the
 * harness, not the prose.
 */
export function mockLlm(): BenchLlm {
  return {
    turn: {
      direct: async () => '(mock director: no plan)',
      write: async (prompt, onDelta) => {
        // The scene writer lists "- Ada: …" under "# What each person brings (…)". A heading is matched on its start.
        const section = (heading: string) => prompt.user.split(new RegExp(`^# ${heading}[^\\n]*\\n`, 'm'))[1]?.split('\n\n')[0] ?? ''
        const speakers = [...section('What each person brings').matchAll(/^- ([^:\s]+):/gm)].map((m) => m[1]!)
        const reply = ['NARRATION: The conduit buzzes overhead.', ...speakers.map((name) => `${name}: "Mock line from ${name}."`)].join(
          '\n'
        )
        onDelta(reply)
        return reply
      }
    },
    // The mock bookkeeper records nothing, so the harness runs the call and the records without a model.
    bookkeeper: { call: async () => JSON.stringify({ secrets: [], new: [], changed: '', moods: [], checks: [] }), waitMs: 30_000 },
    summarize: async (prompt) => {
      if (prompt.system.startsWith('You judge how one scene'))
        return JSON.stringify({
          reason: '',
          approval: 'unchanged',
          trust: 'unchanged',
          interest: 'a little more',
          others: [],
          toward: [],
          resolved: [],
          ties: []
        })
      // The knowledge audit (Milestone 6.6 task 6) confirms every proposed mark as said, and finds nothing else.
      if (prompt.system.startsWith('You check what one scene')) {
        const ids = [...prompt.user.matchAll(/^- \[(m\d+)\]/gm)].map((m) => m[1]!)
        const linked = prompt.user.match(/^Related entries requiring separate answers: (.+?)\. For EACH/m)?.[1]?.split(', ') ?? []
        return JSON.stringify({
          marks: ids.map((id) => ({ id, degree: 'said', words: '' })),
          missed: linked.map((entry) => ({ entry, degree: 'none' })),
          settled: []
        })
      }
      if (prompt.system.startsWith('You merge')) {
        const who = prompt.user.match(/^(\S+)'s memories/)?.[1] ?? 'Someone'
        return JSON.stringify({ text: `${who} remembers ${prompt.user.split('\n').length - 1} mock scenes as one.` })
      }
      const who = prompt.user.match(/^About (\S+)/)?.[1] ?? 'Someone'
      return JSON.stringify({
        memories: [{ text: `${who} remembers a mock scene.`, level: 'normal', why: '', about: ['player'] }],
        revisited: []
      })
    }
  }
}
