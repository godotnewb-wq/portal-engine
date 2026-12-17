import { buildPack } from '@engine/pack'
import { readPackFiles } from '@platform/packs'
import { FIXTURE_DIR, yardScene } from './fixture'
export { yardScene }
// Older packs can still use codex circles selectors. Keep those parser and layer tests isolated from shipped content.
const raw = readPackFiles(FIXTURE_DIR).files
export const fixtureCodex = () => [
  ...raw.codex,
  ...[
    {
      path: 'factions/guild/tallies.md',
      text: "---\ntitle: How the tallies work\nkind: faction\nkeywords: [tallies, tally]\nsummary: The tallies are rounded in the Guild's favor.\nknowledge: circles\nalso: [occupation porter]\n---\nEvery tally is rounded up a crate or two. Porters see it at the gate; members are told to call it spoilage.\n"
    },
    {
      path: 'factions/guild/night-shift/back-door.md',
      text: '---\ntitle: The back door\nkind: faction\nkeywords: [back door]\nsummary: The Night Shift lets carts in through the back.\nknowledge: circles\n---\nThere is a back door to the yard that the Night Shift opens for a fee, and the gate clerk never logs it.\n'
    }
  ]
]
const result = buildPack({
  ...raw,
  // These two claims have exactly one home in the legacy input, too. Secrets are pool entries only (Milestone 6.6
  // task 3): the codex has no secret level, so the fixture's kept entries stay in the pool.
  facts: raw.facts
    ?.map((f) => ({ ...f, data: (f.data as { id: string }[]).filter((e) => !['tallies', 'back-door'].includes(e.id)) }))
    .filter((f) => f.data.length),
  codex: fixtureCodex()
})
if (!result.ok) throw Error(result.problems.join('\n'))
export const fixture = result.pack
