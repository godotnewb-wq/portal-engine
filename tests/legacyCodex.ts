import { buildPack } from '@engine/pack'
import { readPackFiles } from '@platform/packs'
import { FIXTURE_DIR, yardScene } from './fixture'
export { yardScene }
// Older packs can still use codex selectors and secret pointers. Keep those parser and layer tests isolated from shipped content.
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
    },
    {
      path: 'factions/guild/second-ledger.md',
      text: '---\ntitle: The second ledger\nkind: faction\nkeywords: [second ledger]\nsummary: The Guild keeps a second set of books.\nknowledge: secret\nknown-by: [guild trusted+, character mara]\ncap: 2\n---\nA second ledger records what the yard really takes in. It is kept in the tally office, under the floor.\n'
    }
  ]
]
const result = buildPack({
  ...raw,
  // These three claims have exactly one home in the legacy input, too.
  facts: raw.facts
    ?.map((f) => ({ ...f, data: (f.data as { id: string }[]).filter((e) => !['tallies', 'back-door', 'two-books'].includes(e.id)) }))
    .filter((f) => f.data.length),
  codex: fixtureCodex(),
  characters: raw.characters.map((f) => {
    if (f.file !== 'mara.json') return f
    const data = f.data as { keeping: { entry: string }[] }
    const { entry, ...secret } = data.keeping[0]!
    return { ...f, data: { ...data, keeping: [], secrets: [{ ...secret, id: entry, codex: 'faction.guild.second-ledger' }] } }
  })
})
if (!result.ok) throw Error(result.problems.join('\n'))
export const fixture = result.pack
