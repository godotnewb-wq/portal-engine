# engine/core

**Milestone 6.6 Task 9b.3 · 2026-12-20.** `citedSentence` returns the complete sentence around a unique citation. `addressedTo` resolves a direct address through the caller’s name resolver. Use these only for locating evidence and detecting conflicts with a proposed reading.

Small things every system uses: content ids, seeded dice, name matching, and the `Prompt` shape.

**Public API** (`@engine/core`): `IdSchema`; `dice(state)` (resumable seeded dice), `seedFrom`, `draws`, `seedOf`; `plainName`, `namesCharacter`, `resolveName`, `firstName`; `Prompt`; `LlmReply` (a reply's text, optionally with `CallMeta`: profile, model, tokens, a JSON-mode retry, a refusal switch), `replyText`, `replyMeta`; `CallTrace` and `traced` (runs one LLM call and records it, failed or not), `TracedError` (an error carrying the calls made before it); `keyWords`, `nameWords`, `sharedRun`, `wordsOf`, `stemWord` (`words.ts`, 2026-11-25: the words that carry what a text says, in order, for telling whether a line says a card's fact again in other words; "won't", "can't" and "shan't" split into whole words since 2026-12-07; the recitation check and the card's shape check use them).

**Evidence (6.6, 9b.1).** `passageText` normalizes quoted text for lookup. `quotedIn` checks ordered spans within a single retained passage. Neither grants knowledge or establishes intent. `amountsSupported` and `negated` flag contradictions for the system validating a proposal. The caller supplies the speaker, audience and full passage.

**Depends on:** nothing.
