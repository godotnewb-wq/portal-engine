# Portal Engine

A game-agnostic engine for single-player LLM visual novel RPGs. The engine runs the gameplay: a director plans each turn, the game rolls the dice, a writer streams the prose as visual-novel beats, code checks catch what the LLM gets wrong, characters remember scenes and change how they feel, and games are saved. **Game packs** supply everything specific to one game: its ruleset, world, lore, characters, places, tone and art.

The first pack is **Neonpunk Nights**, a mature (M-rated) visual novel RPG set in Spire City (`packs/neonpunk-nights`). `packs/test-fixture` is a tiny pack with a deliberately different ruleset that the engine's tests run against.

Status: **Milestone 6 in progress** (documentation synchronized 2026-12-04 against `04e7b5d` on `milestone-6`). Tasks 0, 0b, 1–11 and 5b are implemented: the shared session controller, calendar/duration words, all 13 authored places, map/discovery, learned haunts, travel/accompanying characters, schedules and cast limits, timetabled vehicles, the place view/Wait/Sleep loop, one-wave scene-end calls with settling, and time/place logs. Task 11's model runs are complete; 886 tests were previously reported. Task 12 manual play, writer replay, drafted-content review, provider checks, audit S5/F3 disposition and final acceptance/CI evidence remain. S5's memory-module move and F3's parallel consolidation are not implemented. Milestone 5 closed at `a940105`; Milestones 1–5 are complete. Saves are version 13; earlier saves are refused. The Milestone 6 plan and Developer Handoff in `D:/RPG/RPG Game Docs` own current status and the remaining checklist.

## Running it

Node.js 22.12 or newer.

```
npm install        # also downloads Electron's app (postinstall)
npm run dev        # the app, with hot reload
```

The app opens on the **pack picker**. Choose a pack; set up your models under **Settings** (any OpenAI-compatible endpoint; only the scene writer is required).

On Windows, if PowerShell refuses to run `npm` ("running scripts is disabled on this system"), run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or use Command Prompt.

| Command | What it does |
|---|---|
| `npm run dev` | The app with hot reload |
| `npm run typecheck` | `tsc --noEmit` over everything |
| `npm test` | Vitest: engine tests (on the test fixture), pack tests, architecture checks |
| `npm run build` | Production build into `out/` |
| `npm run bench` | The scene test bench: a pack's scenarios through the real pipeline (`tools/bench/README.md`) |
| `npm run preview:scene` | The screens in a browser with a mock API and scripted turns, no Electron or LLM |
| `npm run logs` | Play logs and bench runs: transcripts, flags, stats, blind voice tests, scenarios from logged turns, AI scoring (`tools/logs/README.md`) |

## How it's organized

```
src/
  llm/         OpenAI-compatible client, router, streaming, refusal detection. Knows nothing about games.
  engine/      Pure TypeScript game systems, one folder each. No Electron, React or disk.
    core/  rules/  characters/  world/  pack/  codex/  time/  state/  memory/  relationships/  scene/  review/
  platform/    The only code touching disk: packs, saves, settings, logs; roles wires LLM profiles to the engine; session owns the app/bench/preview lifecycle.
  app/         Electron main, preload, React renderer. Shows state, forwards input.
packs/         Game packs (data only)
tools/         bench/, logs/, preview-scene/
tests/         Pack tests (tests/<pack>/), the shared fixture, architecture checks
```

Layers import downward only (llm → engine → platform → app), systems import each other only through their `index.ts`, and `src/` contains no pack's names. `tests/architecture.test.ts` checks all of this on every test run. Each system's folder has a README: what it does, its API, what it depends on and which design doc describes it.

## Packs

A pack is a folder of JSON and Markdown: no code. The engine validates it on load, and the picker shows what's wrong with a broken pack instead of hiding it. How to make one: `packs/README.md`.

Packs are found in three places: bundled with the app (`packs/` here), the user packs folder in app data (**Open packs folder** in the picker), and any extra folders listed in Settings. Each pack has its own saves.

## Data locations

Settings, saves and user packs live in the app-data folder, `Portal Engine` (Windows: `%APPDATA%\Portal Engine`; macOS: `~/Library/Application Support/Portal Engine`; Linux: `~/.config/Portal Engine`). Saves are under `saves/<pack-id>/`.

## License

Apache-2.0 (see `LICENSE` and `NOTICE.md`). Pack content may carry its own license, stated in its `pack.json`; the Neonpunk Nights pack's content is all rights reserved.
