# platform/settings

Settings on disk: the six LLM profiles (director, writer, bookkeeper, summary, scorer and refusal fallback), with API keys encrypted by Electron's safeStorage when available; the extra folders to look for packs in, whether play is logged, and the **lore budgets** the player set over every pack's defaults (`getLoreBudgets`, `setLoreBudgets`: cleaned by `@engine/rules`' `cleanLoreBudgets`, so only numbers within the bounds are kept). The turn pipeline choice Milestone 5 tested with (`getPipeline`, `setPipeline`) went with the `situation` pipeline in task 9; a settings file that still has the field is read without it.

**Public API** (`@platform/settings`): `SettingsStore`, `KeyCipher`. **Depends on:** llm, engine/rules, engine/scene.
