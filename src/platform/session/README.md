# platform/session

One game being played (`GameSession`, Milestone 6 task 0b.7): the order of everything that happens between the player's choices, written once for the app, the bench and the screen preview. It imports no Electron; the LLM calls (`SessionLlm`, made fresh for each action so a change in Settings applies from the next), the saves (`SessionSaves`) and what is logged (`SessionHooks`) are passed in.

- **It holds the only real copy of the game state.** Whoever shows the game gets copies; the renderer never sends the state back.
- **Actions:**
  - `newGame(seed)`, `enterScene()` (a scene where the player is, with the party, anyone going along and whoever is scheduled there; Milestone 6 task 5), scenes opened by the session run the schedules (`scene.scheduled`, task 7); `travel(placeId)` (between scenes: the clock moves by the travel time and the player is there; refused during a scene), `beginScene(location, cast, id?)`, `open()` (the establishing shot; a failed opening is reported and the scene goes on without one);
  - `turn(input, { cut, emit, turn })`, `settle(turnId)`, `cut(after)`, `caughtUp()`;
  - `leaveScene()` (a scene with no turns, no calls), `judge()`, `answerTie(accepted)`, `endScene()`;
  - `nextDay()` (the upkeep, then consolidation; a failed merge is reported and the day goes on);
  - `save(slotId, name?)`, `load(slotId)` (refusing a save that doesn't fit the pack), `resume(state)`.
- **A turn is provisional** until the player moves past it (Milestone 5 task 8c). Reading it to its last beat (`settle`), the next turn, a save by hand or either half of the scene's end settle it whole and start its bookkeeper (milestone 4c), which runs while the player reads. A cut, sent with the next turn (`cut`) or made at once (`cut(after)`, the bench), applies the turn again to the state before it with only the beats kept, and its bookkeeper reads only those. The next turn, the scene's end and a save by hand wait for the bookkeeper and apply its records, telling the screen `catching-up` and `caught-up`.
- **Saves.** With `autosave`, every change is saved to the autosave slot, in order; the autosave keeps a turn the player hasn't finished reading as it stands, without starting its bookkeeper.
- **One request at a time:** a second while one runs is refused.
- Without a bookkeeper (`SessionLlm.bookkeeper` left out), turns keep the plan's records.

Milestone 6 adds its loop here. Travel is in (task 5): `endScene` travels the way after a scene that set off for another tier (`scene.departure`). Still to come: the place view, waiting, sleep and the settling flag of the scene's end (task 9).

**Depends on:** engine/core, engine/pack, engine/relationships, engine/rules, engine/scene, engine/state, platform/roles.
