# engine/world

Places and the setting they belong to. A location has a tier, a description, a texture card (sights, sounds, smells, slang, lately) the director picks details from, walk-on scene cards and extras. The setting names the world and lists its tiers, species (with drawable traits and a placeholder color), factions and currency. Factions can be sub-groups of another (`parent`; membership rolls up one level lower, capped at trusted: `parentLevel`), and the setting holds the official **stances** between factions: one way, sparse, in the pack's stance words, on five engine levels. Standing in a faction is one of four engine levels (`FACTION_LEVELS`: affiliated, member, trusted, leadership). A location's optional `parent` names its codex region, so it knows its whole map chain. The setting's `calendar` lists the pack's dated events (Milestone 6 task 1), in `engine/time`'s `CalendarEventSchema`.

**Public API** (`@engine/world`): `LocationSchema`, `SceneCardSchema`, `TextureCardSchema`, `textureAt`, `SceneSetupSchema`, `SettingSchema`, `settingProblems`, `tierById`, `speciesById`, `factionById`, `factionChain`, `FACTION_LEVELS`, `FactionLevelSchema`, `levelRank`, `parentLevel`, `STANCE_LEVEL_COUNT`.

**Depends on:** core, time (the calendar event schema).
**Texture by period** (Milestone 6 task 3; time and travel §2): a texture card's optional `byPeriod` adds sights, sounds and smells for some periods of the day (a card game late in the evening, deliveries in the morning). `textureAt(texture, time)` gives the card's details with the current period's added, and the director, the writer's place details and the opening all read it, so a place sounds different at noon and at midnight.

**Scene setups** (Milestone 6 task 3): `SceneSetupSchema` is what one authored scene needs beyond the cards: an optional `premise` (the situation, a sentence or two) and an optional `held` (a place that moves, held still). Per-character `aims` were removed in Milestone 6.5 task 3; what one scene needs goes in its premise. The pack's opening has one (`start.setup`), and so does each bench scenario.

**Design:** `architecture.md` §5 (setting), `director writer.md` §8 (texture cards).

**Places that move** (`route.ts`, Milestone 6 task 5b; time and travel §3): a scene file's optional `route` (stops by scene file id, each with the minutes it `wait`s there and the minutes to the `next` stop, looping back to the first; service `hours` as a window; the stop it `rests` at outside them). `routeAt` gives where it is at a game time, from the clock alone: at a stop (doors open, or shut while resting) or between two. A scene setup's `held` keeps it where it is for that scene (`heldPosition`). `routeProblems` checks its stops and where it rests.
