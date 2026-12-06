# engine/rules

Story checks, read entirely from the pack's ruleset: attributes and their modifier formula, skills, rank caps by level, difficulty words and their targets, degree margins, criticals, advantage (never stacked; advantage and disadvantage cancel) and assists. The ruleset also holds the codex's tuning (`codex`: the entry word cap, the scene and triggered layers' token budgets; the lore lines a turn went with the `situation` pipeline in Milestone 5 task 9, and a ruleset or saved setting that still has `loreLines` loads without it). **Lore budgets** (`loreBudgets.ts`): the player may override the scene and triggered budgets in Settings, one set for every pack; `cleanLoreBudgets` keeps only numbers within `LORE_BUDGET_BOUNDS` (rounded and clamped, with warnings) and `loreBudgets(ruleset, overrides)` gives the budgets in effect and which were set.

**Public API** (`@engine/rules`)
- `RulesetSchema`, `Ruleset`, `rulesetProblems`, `skillById`, `difficultyDc`, `meterIds`, `neutralWord`, `PeopleRulesSchema`, `TiesRulesSchema`, `peopleProblems`, `GATED_ACTIONS`, `rungIndex` (the people and tie vocabularies, `people.ts`, including how feelings show, `people.visibility`, and how they are read, `people.reading`, aftermath numbers and the repeat rule, `people.aftermath`, and who notices absence, `people.absence`, milestone 4b; the clock: when the player wakes, `clock.morning`, and the director's duration words with their minutes, `clock.durations` (Milestone 6 task 2; shortest first, checked by `rulesetProblems`); tags with the player that need their agreement, `ties.agreement`; what each tag's other person is to the holder, `ties.tags[].means`, and the work tags that begin only when the work goes on, `ties.lasting`, Milestone 5; the cap on a masked Composure's extra reading step, `people.reading.harderUpTo`, Milestone 5); the `scene` pipeline's gathering numbers, `scene.factPool` and `scene.recentTurns` (Milestone 5 task 1, with defaults), and the director's concrete details a turn, `scene.details` (task 4, default 2), `bandWord` (a meter value's word band) and `meterWords` (a character's meters as prompts show them, in bands).
- `rollCheck(ruleset, stats, request, dice)`, `describeCheck`, `degreeOf`, `modifier`, `rankCap`, `rankOf`, `assistBonus` (the bonus for n helpers), `combineEdges`, `averageStats`.
- `StatBlockSchema`: attributes and skill ranks by the ruleset's ids.
- `LORE_BUDGET_FIELDS`, `LORE_BUDGET_BOUNDS`, `LoreBudgetOverridesSchema`, `cleanLoreBudgets`, `loreBudgets`, `LoreBudgets`.

**Resolution strategies** are named in code and chosen by the ruleset. There is one, `d20-vs-dc`. A pack wanting another core mechanic needs a new strategy here; packs never contain formulas.

**Depends on:** core.
**Design:** `core rules.md` (the first pack's ruleset), `architecture.md` §5.
**Tuning:** in each pack's `ruleset/ruleset.json`.
