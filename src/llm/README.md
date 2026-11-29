# llm

Talks to any OpenAI-compatible chat completions endpoint. Knows nothing about games: no engine, pack or world.

The code is written from the behavior spec below (Milestone 6 task 0b.8): a change to how it behaves changes the spec first.

**Public API** (`@llm`)
- `chatCompletion(profile, input)`: one reply, optionally as JSON. `streamCompletion(profile, input, onDelta)`: a streamed reply.
- `complete(settings, role, input)` and `stream(...)`: the router (below).
- `listModels`, `RefusalError`, `isRefusalResponse`, `looksLikeRefusal`, `stripThinking`, `reportedTokens`, `reasoningStyleOf`, `requestFields`.
- `SettingsSchema` and friends (`profiles.ts`): the LLM profiles, their view without keys, and the updates and model-list requests the settings screen sends.

**Depends on:** nothing in this repository.
**Design:** `director writer.md` §3 (model roles).

## Behavior

**Profiles and roles** (`profiles.ts`). A profile is a connection to one endpoint: address, key, model, temperature, reply tokens, timeout (10–1800 s, 120 by default), instructions added to every system prompt, reasoning level and style, optional samplers, OpenRouter provider routing, and an optional limit on requests sent to its address at once. The roles are `director`, `writer`, `bookkeeper`, `summary` and `scorer`, plus `nsfw`, which only stands in when another declines. Each starts with its own temperature and reply tokens; the bookkeeper's timeout starts at 30 s, since the next turn waits for it. A profile is set up when it has an address and a model; a key is optional (local servers). A role that isn't set up borrows: the bookkeeper and the scorer the summary's profile if it is set up, and every role the writer's. Keys never leave the main process: the settings screen sees whether one is saved, and an update without a key keeps the saved one (an empty one clears it).

**A request** (`request.ts`). `POST <address>/chat/completions`, the address with trailing slashes dropped. JSON, with `Authorization: Bearer <key>` when there is a key. The body holds:
- the model and the messages, the system prompt first with the profile's instructions after a blank line;
- the temperature and the reply tokens (the call's own, else the profile's);
- `response_format: {type: json_object}` when JSON is asked for, and `stream: true` when streaming;
- each sampler that is set (`top_p`, `min_p`, `top_k`, `repetition_penalty`, `frequency_penalty`, `presence_penalty`), and nothing for one that isn't;
- reasoning, unless the level is `default`. OpenRouter takes `reasoning: {enabled: false}` or `{effort}`; a local server takes `chat_template_kwargs.enable_thinking`; any other takes `reasoning_effort`, `none` when off. With the style `auto`, the address decides: OpenRouter's host, a local or private address (or `.local`), or anything else;
- `provider: {order, ignore, allow_fallbacks: false}` with whichever of those the profile sets, for OpenRouter.

**Time and cancelling.** A request gives up after the profile's timeout (or the call's own) with "The LLM took too long to answer." A caller can cancel with a signal; the call then fails with the signal's reason, including while it waits its turn or waits to retry. An address that can't be reached fails with "Could not reach <url>: <cause>".

**Taking turns** (`gate.ts`). With a limit set, at most that many requests go to one address at once, shared by every profile that uses it; the rest wait in order. A request cancelled while waiting leaves the line.

**Failures.** A 4xx response is a refusal when its body names moderation, a content policy or filter, a safety block and the like (each provider has its own words), or when it is a 403 or 451 that doesn't blame the key, account, quota, billing, region or rate limit. A refusal is a `RefusalError` ("The LLM declined: …"). Any other failure is "The LLM request failed: <status> <text> <body>", with the body cut to 300 characters. An endpoint that turns down JSON mode (a 4xx that names `response_format` or JSON, and isn't a refusal) is asked again without it, and the call reports `jsonRetried`.

**Retries** (new in Milestone 6 task 0b.8; audit F1). A 408, 425, 429, 500, 502, 503 or 504, or an address that can't be reached, is tried again, up to twice. The wait is `Retry-After` when the response gives one (seconds or a date, at most 30 seconds), else 1 then 2 seconds, give or take a quarter. A timeout isn't retried: it has already taken the profile's whole wait. A stream is retried only before its first text arrives. Each retry is reported to the caller (`retries`) and goes into the call's trace.

**A reply.**
- It is a refusal when the finish reason (or OpenRouter's native one) is a content filter, safety, sensitive, prohibited content, blocklist, refusal, recitation or SPII stop; when the message carries a `refusal`; or when it is empty without having run out of tokens.
- An empty reply that ran out of tokens is "The LLM returned an empty reply."
- Otherwise it is the text, trimmed.
- Tokens are reported when the provider sends them: input, output, and cached input (`prompt_tokens_details.cached_tokens`, or DeepSeek's `prompt_cache_hit_tokens`).

**Streaming** (`stream.ts`). Server-sent events: each `data:` line is a chunk. Empty lines, `[DONE]` and lines that aren't JSON are skipped. Each chunk's text goes to `onDelta` as it comes. A refusal finish reason or a `refusal` in a chunk stops it with a `RefusalError`. A stream with no text at all is a refusal. Tokens are reported if a chunk carries them (asking for them breaks some providers). A stream cut off by the network fails as an unreachable address.

**Listing models** (`models.ts`). `GET <address>/models` with the key, given up after 15 seconds. The answer may be `{data: [{id}]}`, `{models: [...]}` or a bare list, of names or of objects with an `id` or `name`. The ids come back without repeats, sorted. Failures: "Listing models failed: <status> <text> <body>" (body cut to 200), "The endpoint did not return a list of models.", or an address that can't be reached or doesn't answer in time.

**A refusal in plain text** (`declines.ts`). Some models decline in an ordinary reply. Only its first 200 characters are read, with quoted speech taken out, so a character saying "I can't" isn't taken for the model. It counts when it reads like the model apologizing, saying it can't or won't go on, that it isn't comfortable, that it needs to stop or step out of the story, that it is an AI, or citing a content policy or its guidelines. What a model thought before answering (`<think>` or `<thinking>`) is left out first.

**Routing** (`routing.ts`). A role goes to its profile (or the one it borrows). Nothing set up fails with "No LLM is set up yet. Add an endpoint and model in Settings." A reply that declines, by error or in plain text, goes to the NSFW profile when it is set up and wasn't the one asked. If that declines too: "Both LLMs declined: <first>; <second>." With no NSFW profile: "The LLM declined to write this (<why>)." A streamed reply tells the caller to clear what it showed (`onRestart`) before the second profile streams. The result names the profile that answered and, when it stood in, why the first declined.
