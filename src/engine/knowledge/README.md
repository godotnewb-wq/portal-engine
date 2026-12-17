# engine/knowledge

Milestone 6.6 Tasks 1 and 2. Read the knowledge pool design §§3–8, 10.1 and the bridge test in [scene](../scene/knowledge.test.ts).

- `EntrySchema` describes a version of a fact or rumor. Pack entries start at version 1. `pool` merges them with the save's changes by stable ID and exposes current entries and historical lookups. A retired ID masks its authored entry.
- `outcome` checks the current fact and optional schedule. `accountFor` reads one person's eligibility and retained learning. `disclosure` limits repeatable material to their account. Keeper entries remain withheld until the later disclosure integration.
- `PassageSchema` records the retained beat, audience and meaning received. `audit` accepts proposals against these records once per scene. The initial path accepts literal support, witnessed revisions and individually named recipients. It does not infer audience or verify paraphrases with a model.
- `@engine/state` owns game-specific access and attaches evidence to turns. The bridge tests supply synthetic entries and typed proposals in memory. The [pack builder](../pack/README.md) now loads authored entries from both packs. Named accounts can start with a report or a partial meaning. Eligibility restricts keeping without granting access. Automatic evidence collection, semantic coverage checks, expiry sweeps and the platform audit job belong to later tasks.
