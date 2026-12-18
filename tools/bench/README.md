# Scene test bench

A pack's fixed scenarios played through the real turn pipeline (director → rolls → writer → code checks → rewrite → the bookkeeper, with the same timeout as play (milestone 4c) → end-of-scene summaries), so a change to a prompt, the style guide, a character file or a model can be judged against the same scenes. Tuning character quality without this is guesswork.

## Running it

```
npm run bench                                   every scenario of the default pack (neonpunk-nights)
npm run bench -- --pack test-fixture            another pack: an id in packs/, or a path to a pack folder
npm run bench -- deception-caught three-way-argument   only these
npm run bench -- --label tighter-style-guide    name the run
npm run bench -- --no-summaries                 skip end-of-scene summaries (cheaper)
npm run bench -- --repeat 10                    play each scenario 10 times, seeds counting up from its own
npm run bench -- --set core                     the scenarios tagged with a set (Milestone 5: the core set of ten), and any named beside it
npm run bench -- --score                        run the AI scorer on the run when it finishes (see tools/logs)
npm run bench -- --scenario turn.json           a scenario file from elsewhere, e.g. made by npm run logs -- to-scenario
npm run bench -- --mock                         no LLM: checks the harness, not the prose
npm run bench -- --compare bench-output/<run A> bench-output/<run B>
npm run bench -- --compare <run A> <run B> --include-changed   compare plays whose scenario changed between the runs too, listed as such (Milestone 6.5)
npm run bench -- --fill bench-output/<run>      re-play the run's stopped plays into it, up to two tries each
```

Each run writes `bench-output/<time>-<label>/`:
- `report.md`: numbers per scenario (calls, rewrites, salvaged turns, fallback plans, corrections, latency), the run's metrics (milestone 2, B2: rewrite and salvage rates, speaking share, check variety, repetition, timings, flags and AI scores), a **Bookkeeper** table (milestone 4c: per scenario, turns recorded, failed and late calls, secrets that came out, leaks, guesses, talk around a secret (2026-11-19), unresolved cases, turns where one of the director's `change` and the bookkeeper's `changed` says something changed and the other doesn't, moods read another family or two steps from the director's `feels`, checks the prose didn't honor, refusals) and **Tokens by role** (tokens a turn for the director, writer, rewrite and bookkeeper, and a scene end for the relationship and memory calls, with the opening and consolidation per call; older runs show `summary` and `ties`; since task 8b, the input the provider served from its cache and the hit rate, "—" where the provider reports none), then every turn's plan, rolls, beats, rewrite fixes and records, and each character's memory and meter changes. The "Calls" column counts the turn's own calls; the bookkeeper's are in its table. `--compare` adds the AI scores (the mean over every score, then each item; higher is better), tokens by role over the matching plays for each run and, when either run has one, the Bookkeeper table. In the metrics table, Change is B minus A.
- `run.json`: the run's label, pack and version, prompt version, models and options, where each scenario's session is, and its `inputs` (milestone 3.6): the git commit and whether the checkout had uncommitted changes, a fingerprint of the loaded pack and of each scenario as played, each role's model settings without the key and with only the endpoint's host, and the cast's and walk-ons' display names.
- one session folder per scenario run (`<scenario>-<repeat>/`) in the play-log layout (`@platform/logs`): `session.json`, `turns.jsonl` (the turn traces), `calls.jsonl` and `prompts.jsonl` (every prompt in full and every raw reply), `scenes.jsonl`, `errors.jsonl`, `bookkeeping.jsonl` (each turn's bookkeeper, milestone 4c). `npm run logs` reads these the same way it reads play sessions.

Runs record the pack's id and version, the prompt version and their inputs. `--compare` writes `bench-output/compare-<time>.md`: what differs between the two runs' inputs, both runs' numbers, each metric's change over the scenario plays whose inputs match (same scenario, repeat and seed, and the same scenario content when both runs recorded it; ✓ better, ✗ worse), the plays left out and why, then each shared scenario turn by turn with the beats in two columns. Each run is named as it recorded, not from the pack loaded now. A run from before milestone 3.6 has no inputs: the comparison says so and matches it on scenario, repeat and seed alone. The prompt version hashes only fixed prompt text, so a change to how prompts are assembled per turn doesn't move it; compare the source commits too.

The Bookkeeper table and each turn's records read both plan shapes (Milestone 5 task 4): *Changed vs plan* sets the bookkeeper's `changed` against `situation`'s `change` or the scene plan's stakes; *Partly out* counts partial reveals; a scene turn lists the facts the player heard. A scene turn's plan reads as itself (`scenePlanLines`): moments, what pressed live, the pools, the stakes.

Options go after `--` (`npm run bench -- --score`). Without it npm keeps them for itself and the bench would play the defaults, so it stops and says which options npm took.

**Scenario fields from Milestone 5 task 7:** `sets` tags a scenario into named groups (`core`: the ten Q15 names for the pipeline comparison, chosen with `--set core`); `reloadAfter` lists turns of a scene after which the game is saved and reloaded mid-scene (on the first scene or any `later` one), recorded in the play's `reloads`. Neither changes a scenario's fingerprint unless `reloadAfter` is set, so older runs still compare. Tests pick scenarios by id, since a new one can sort first.

**Cutting in** (Milestone 5 task 8c): `interrupts` lists turns of a scene the player cuts in on, `{ "turn": 1, "after": 2 }`, on the first scene or any `later` one. The turn is applied again to the state before it with only its first `after` beats (`cutTurn`), its bookkeeper reads those, and the run's trace keeps the cut beats aside (`cutTrace`); the report lists them struck through. A turn with no more beats than that is read whole. An empty `interrupts` leaves the fingerprint as it was. `cut-in-crowded` (in the core set) cuts in after the second beat of a crowded first turn.

**Pipelines and stopped plays** (Milestone 5 plan, task 0b). Each run records its pipeline (`run.json`'s `options.pipeline`, each turn's `director.pipeline`, the report's first line): `scene`, the only one since task 9, when `--pipeline` went with `situation` (it is refused with a note); a run from before the choice counts as `situation`. A run on another pipeline is listed under what differs, and the plays are still compared, so a new run can be read against the closing comparison's `situation` run. A play that stopped partway (a provider error or timeout) is left out of the shared numbers on both sides, and the comparison lists it. Before comparing, re-play stopped plays with `--fill <run>`: each is played again with its own repeat and seed, up to two tries, into a new session folder (`<id>-<repeat>-fill<k>`) that takes its place in the run; the stopped folders stay, listed under `stopped` in `run.json` and in the report. `--fill` uses the mock for a mock run and the config's models otherwise, and refuses if the code, the pack's content, a stopped play's scenario, the prompt version, a role's model settings or the lore budgets changed since the run. A run scored with `--score` gets its re-played plays scored. A play still stopped after two tries stays out of comparisons on both sides.

Bench runs are logs like any other: `npm run logs -- transcript bench-output/<run>/<scenario>-1`, `npm run logs -- stats bench-output/<run>`, and `npm run logs -- flag …` to flag them.

## Models

The app's settings can't be reused (their keys are encrypted for the app only). Either:
- create `bench.config.json` in the repository root (git-ignored), the same shape as the app's settings:
  ```json
  {
    "director": { "baseUrl": "https://openrouter.ai/api/v1", "apiKey": "sk-…", "model": "…fast model…", "temperature": 0.3 },
    "writer":   { "baseUrl": "https://openrouter.ai/api/v1", "apiKey": "sk-…", "model": "…strong model…", "temperature": 0.8 },
    "summary":  { "baseUrl": "https://openrouter.ai/api/v1", "apiKey": "sk-…", "model": "…", "temperature": 0.2 },
    "scorer":   { "baseUrl": "https://openrouter.ai/api/v1", "apiKey": "sk-…", "model": "…", "temperature": 0.2 },
    "nsfw":     { "baseUrl": "", "model": "" }
  }
  ```
  (roles left without a model borrow the writer's), or
- set `BENCH_BASE_URL`, `BENCH_API_KEY`, `BENCH_MODEL` (writer), and optionally `BENCH_DIRECTOR_MODEL`, `BENCH_SUMMARY_MODEL`, `BENCH_SCORER_MODEL`, `BENCH_NSFW_MODEL`.

`--config <path>` points at another file.

**Lore budgets:** `bench.config.json` may also carry `"loreBudgets": { "sceneTokens": 1500, "triggeredTokens": 600 }`, the same field the app's Settings keep (`loreLines` went with the `situation` pipeline; a config that still has it is read without it). A field left out uses the pack's ruleset; a value out of bounds is clamped with a warning. They apply with `--mock` too. The report's first line and `--compare`'s headers say which budgets each run used, marking those the config set.

## Scenarios

Each pack keeps its own in `bench/*.json`:

| Field | |
|---|---|
| `id`, `title` | |
| `watchFor` | What the scenario tests and what a good run looks like; printed at the top of its section. |
| `location`, `cast` | Where, and who is present (ids from the pack). |
| `walkOns` | The first scene's walk-ons: all of the location's when left out, none with `[]` (the bar after closing). |
| `seed` | Dice seed. |
| `forceNatural` | Every check's die shows this number (e.g. 18 to make a check succeed, 3 to make it fail). |
| `meters`, `moods`, `comfort` | Starting feelings toward the player (in the ruleset's meters), moods and comfort, overriding the character files. A mood is a feeling in the ruleset's words (milestone 4b): `shade`, `family` when the shade has several, `intensity` 1–5, and optional `text` or `reason`. |
| `history` | Turns already played in the scene, verbatim (scenarios made from logs carry these). |
| `turns` | The player's lines, in order. |
| `expectedCheck` | Optional `turn` (1-based), `who`, and `skill`. Reports flag the scenario if that roll does not happen. |
| `expectedTies` | Optional list of `from`, `to` (a character or `"player"`), `has` and `lacks` (tag ids), read against the state the play ended on, after the player's answers (Milestone 5 plan, task 7). The report marks a play that misses one ("⚠ Expected tie missed", and what the tie holds) and notes when all are met; `run.json` keeps the results. |
| `summaries` | Run end-of-scene summaries (default true). |
| `start` | Run-only starting state for existing characters (milestone 4b): `ties` (`from`, `to` a character or `"player"`, `tags`, optional `note` and `meters`; `mirror`, default true, gives the other character each tag's counterpart), `aftermath` (`owner`, optional `toward`, a feeling in the ruleset's words with its intensity now, `reason`, `daysAgo`), `memories` (`owner`, `text`, `level`, optional `reason`, `place`, `about` (default the player), `focus`, `topics`, `daysAgo`), `secrets` (extra secrets per character for this run only: each `id`, `text`, `short`, `keywords`, a safe `topic` and the keeper's `tell`, with optional `revealWhen`, `disclose` and `pinned`; since Milestone 6.6 task 3 each becomes a pool entry `<keeper>-<id>` known to them alone and a keeping record after their own, checked by the pack's own rules) `lastSeen` (days since each last saw the player) and `facts` (secrets the player already knows, by keeper and secret id: an account in the pool, as the keeper's report). The clock starts as many days in as the oldest of these. |
| `setup` | The scene's setup (Milestone 6 task 3): `{ premise?, held? }`, or `"start"` for the pack's opening setup. Per-character aims were removed in Milestone 6.5 task 3; what a scenario needs goes in its premise. |
| `later` | Scenes after the first, in order (milestone 4b): each with `days` (Next days before it, default 1; 0 for the same evening), `location`, `cast`, optional `walkOns`, `moods`, `comfort`, and `turns`. Between scenes the bench does what play does: the summaries end the scene, the state is saved and reloaded, and each Next day runs the daily upkeep and then consolidation. A later scene may have a `setup` too. Scenes are logged as `<id>`, `<id>-s2`, …; `expectedCheck` and `history` belong to the first. |
| `answerTies` | `yes` (default) or `no`: how the player answers a tie change that needs their agreement. |

Neonpunk Nights ships `repair-with-brask` (a repair with Brask, a rank-3 mechanic, in the party: the check line should name him), `siblings-on-the-car` (a sister and brother who see each other differently), `deception-caught` and `deception-uncaught` (same opening, rolls forced high and low; compare them), `tense-negotiation`, `three-way-argument`, `warmth-gone-wrong`, and three tram scenes (`tram-stay-or-go`, `tram-small-talk`, `tram-attempt`). Neonpunk Nights also ships 13 lore scenarios (the eleven `lore-*` scenarios plus `secret-dormant` and `secret-touched`). Read each scenario’s `watchFor` notes when reviewing a real-model run. The report and comparison show each turn’s estimated lore tokens, budget reductions, and, in runs from before Milestone 5 task 9, the validated lore lines and lore corrections. Milestone 4b adds eight scenarios with several scenes or starting state: `grief-sunny` (a cheerful man the morning after a death, and four days on), `mask-strangers-then-trusted` (a heavy masker among strangers, then alone with someone she trusts), `forgotten-anniversary` (short with her spouse, an apology, a second slip), `tie-wedding` and `tie-breakup` (a tag that changes on screen), `secret-learned` (a codex secret learned, then recalled after a reload), `secret-dormancy` (a fourth secret off the sheet until its keyword), and `long-run-memories` (nine evenings over a month: old Core memories and consolidation). The report gives such a scenario a section per scene, with each night's consolidation and what every witness remembers and carries. The test fixture ships `who-was-here`.

**Milestone 6 (task 11).** A scenario can set the game's first day (`date`) and the first scene's time of day (`time`); a later scene can set its own `time` (that day, or the next if the clock is past it). Left out, the pack's start. The place and cast stay the scenario's own and bypass the schedules unless a scene sets `scheduled: true` (arrivals, warnings and departures, as in play). A scene can put people In the room (`inRoom`), and the starting state can add known places (`start.discovered`) and people already going along (`start.accompanying`). The set `m6` holds thirteen scenarios for the milestone: an hour against a moment, told then leaves, an arrival, the empty room, a move with one person following, crossing a tier, a natural close played past, a No to an arrangement, the same person at two haunts on two days, the bar in two periods, someone In the room drawn in, someone going along across a tier, and a walk-on remembered (`npm run bench -- --set m6`). The seven car scenarios hold car 14 still through their setup (task 5b).

**Milestone 6.5.** The `m65` set (`--set m65`) holds `walkout-insulted` and `walkout-warned`: someone outside the party has cause to walk out (insulted in public; warned they're in danger) and should, while the party stays (task 10). Scenarios that sent a party member off now send someone else: `lore-departure` is a Grid surveyor leaving, and `cut-in-crowded` lets Corvin go instead of Brask. `deception-caught` asks Vex on turn 2 whether she buys it, since a reader outside focus may keep what she saw to herself, and Oria tries again on turn 3. A scenario made from a logged turn knows the names the player had learned by then, from the history's lines and inputs (`scenarioState`), so replays rebuild the prompt as it was. The other notes follow the milestone: no aims, terms on the table, and people not spoken to sitting a turn out.

**Scene ends.** The report's *Scene ends* table gives the scene-end measures (scene end calls, Measures): how each scene ended, witnesses per scene, the share who would be quiet under Milestone 7's rule (counted only), the memory re-run rate, how often memories and meters disagree (a meter toward someone moved and no memory the call wrote names them; past 20% *(tune)* the report says the merged-call fallback applies), and the wait before the summary. "Settling…" shows only in play: `npm run logs -- scene-ends <sessions>` reads the same table from play logs, with it. Since Milestone 6.6 task 8 it also gives calls per scene end by role and, over the scenes with a knowledge audit: audits, failures and correction attempts; heard marks confirmed of those proposed and those the audit found missed (missed learning); entries admitted by how they came up and added to the pool by kind; shared history kept; rumors settled by the director and in passing; splits and revisions; refusals by kind (`limit` is the per-scene cap's overflow, `unauthorized` a gain nobody could have had, `held` a proposal held back as an ambiguous overlap with a secret); new entries held back; entries put to the audit and those its cap left out; comparisons missing from a first reply; accounts made; entries expired; the pool's size after a close (first, last, largest); and the game state's size after a close (UTF-8 bytes of its JSON, without the save file's wrapper).

**Knowledge in turns** (Milestone 6.6 task 8). Each person's list of facts to draw on before its cap, by source, per person-turn (as task 0's baseline counted it), what was offered, how often `scene.factPool` cut a list and by how much, how often `scene.outcomeFacts` cut the director's resolution, the passages only some heard, and the time to gather the director's material (lore, briefs, pools and the lookup, as task 0's baseline timed it). Under *Tokens by role*, input size by role in UTF-8 bytes of each call's system and user text, so a mock run measures it, with the calls the provider retried.
